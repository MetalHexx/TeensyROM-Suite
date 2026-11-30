import { createAsidSink, type AsidSink, type MidiOutputPort } from '@sidablist/asid';
import { SID_REGISTER_COUNT } from '@sidablist/core';
import type { EngineLog, SidModel, SidSink, TimeSource } from '@sidablist/core';
import { createDj } from '@sidablist/dj';
import type { DeckId, DeckPicture, Dj, DjInbound, DjReport, HeavyWork, Wake } from '@sidablist/dj';
import {
  createBrowserHeavyWork,
  createBrowserTime,
  createBrowserWake,
} from '@sidablist/dj/browser';
import {
  MIXER_SCHEDULE_AHEAD_MS,
  type DeckOutputRequest,
  type DjDesk,
  type IMidiAccess,
} from '@teensyrom-nx/application';

export interface InProcessDeskOptions {
  readonly midiAccess: IMidiAccess;
  readonly fetchTune: (tune: string) => Promise<Uint8Array>;
  readonly log: EngineLog;
  readonly time: TimeSource;
  readonly wake: Wake;
  readonly heavyWork: HeavyWork;
}

/** The time, wake and heavy work of the mixer page itself: its clock, a silent audio graph that
 *  keeps beating on a hidden page, and the replay and scan workers. */
export function browserDeskPlugs(
  log: EngineLog
): Pick<InProcessDeskOptions, 'time' | 'wake' | 'heavyWork'> {
  const replay = (): Worker =>
    new Worker(new URL('../workers/core-replay.worker', import.meta.url), { type: 'module' });
  const scan = (): Worker =>
    new Worker(new URL('../workers/analysis-scan.worker', import.meta.url), { type: 'module' });
  return {
    time: createBrowserTime(),
    wake: createBrowserWake({ source: 'audio', log }),
    heavyWork: createBrowserHeavyWork({ replay, prepare: replay, scan }),
  };
}

/** A sink that passes everything to `inner` and tells `onBegin` the chip model each run begins
 *  with: the ASID sink does not expose one, and a deck moved to a new port while paused needs it. */
class ModelRecordingSink implements SidSink {
  constructor(
    private readonly inner: SidSink,
    private readonly onBegin: (model: SidModel) => void
  ) {}

  get capabilities(): SidSink['capabilities'] {
    return this.inner.capabilities;
  }

  begin(tune: { readonly chipModel: SidModel }): void {
    this.onBegin(tune.chipModel);
    this.inner.begin(tune);
  }

  end(): void {
    this.inner.end();
  }

  deliver(...args: Parameters<SidSink['deliver']>): void {
    this.inner.deliver(...args);
  }

  deliverNow(...args: Parameters<SidSink['deliverNow']>): void {
    this.inner.deliverNow(...args);
  }

  retime(...args: Parameters<SidSink['retime']>): void {
    this.inner.retime(...args);
  }

  reset(): void {
    this.inner.reset();
  }

  readAt(): ReturnType<SidSink['readAt']> {
    return this.inner.readAt();
  }

  passedCount(): number {
    return this.inner.passedCount();
  }

  replaceFrom(fromCount: number): number {
    return this.inner.replaceFrom(fromCount);
  }
}

interface DeckOutputState {
  readonly port: MidiOutputPort;
  readonly asid: AsidSink;
  readonly sink: SidSink;
}

/**
 * The desk for the in-process placement: the package runs on the mixer page, called directly, with
 * nothing converted. Each deck plays through an ASID sink on its cartridge's MIDI output.
 *
 * A new port gets a new sink; the same port keeps its sink and passes the package only the
 * lookahead and clock that changed. A deck that is playing or paused when it gets a new sink also
 * gets the registers it last sent, since the package restores a switched-in sink only with what
 * changes after it; a paused deck is also begun, as the sink would not have heard its start.
 *
 * Calls go straight to the package, so an output waits for its deck to be added.
 */
class InProcessDesk implements DjDesk {
  readonly placement = 'in-process';

  private readonly dj: Dj;
  private readonly listeners = new Set<(report: DjReport) => void>();
  private readonly added = new Set<DeckId>();
  private readonly latest = new Map<DeckId, DeckOutputRequest>();
  private readonly outputs = new Map<DeckId, DeckOutputState>();
  private readonly chipModels = new Map<DeckId, SidModel>();
  private readonly transports = new Map<DeckId, DeckPicture['transport']>();
  /** The deck whose register image the desk itself has asked for, so its answer is not passed on. */
  private imageFor: DeckId | null = null;

  constructor(private readonly options: InProcessDeskOptions) {
    this.dj = createDj({
      time: options.time,
      wake: options.wake,
      heavyWork: options.heavyWork,
      fetchTune: options.fetchTune,
      report: (report) => this.receive(report),
      log: options.log,
    });
  }

  send(message: DjInbound): void {
    this.dj.send(message);
    if (message.kind === 'add-deck') {
      this.added.add(message.deck);
      const output = this.latest.get(message.deck);
      if (output !== undefined) {
        this.apply(message.deck, output);
      }
    } else if (message.kind === 'remove-deck') {
      this.added.delete(message.deck);
      this.latest.delete(message.deck);
      this.outputs.delete(message.deck);
      this.chipModels.delete(message.deck);
      this.transports.delete(message.deck);
    }
  }

  onReport(listener: (report: DjReport) => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  setOutput(deck: DeckId, output: DeckOutputRequest): void {
    this.latest.set(deck, output);
    if (this.added.has(deck)) {
      this.apply(deck, output);
    }
  }

  showText(deck: DeckId, text: string): void {
    const output = this.outputs.get(deck);
    if (output === undefined) {
      this.options.log.warn(`dj desk: deck ${deck} has no cartridge to show text on`);
      return;
    }
    output.asid.showText(text);
  }

  dispose(): void {
    this.listeners.clear();
    this.dj.dispose();
    this.options.heavyWork.scanner.dispose();
  }

  /** What the package reports: the desk keeps each deck's transport, takes the register image it
   *  asked for, and passes the rest on. */
  private receive(report: DjReport): void {
    if (report.kind === 'picture') {
      this.transports.set(report.deck, report.transport);
    } else if (report.kind === 'registers' && this.imageFor === report.deck) {
      this.deliverImage(report.deck, report.sent);
      return;
    }
    for (const listener of [...this.listeners]) {
      listener(report);
    }
  }

  private apply(deck: DeckId, request: DeckOutputRequest): void {
    const port =
      request.cartridge === null
        ? null
        : this.options.midiAccess.outputPortFor(request.cartridge.portId);
    const current = this.outputs.get(deck);

    if (port === null) {
      if (current !== undefined) {
        this.outputs.delete(deck);
        this.dj.setOutput(deck, null);
      }
      return;
    }

    const output = current?.port === port ? current : this.sinkFor(deck, port);
    this.dj.setOutput(deck, {
      sink: output.sink,
      targetClockHz: request.targetClockHz,
      lookaheadMs: request.lookaheadMs,
    });
    if (output !== current) {
      this.resync(deck, output.sink);
    }
  }

  private sinkFor(deck: DeckId, port: MidiOutputPort): DeckOutputState {
    const asid = createAsidSink(port, {
      time: this.options.time,
      scheduleAheadMs: MIXER_SCHEDULE_AHEAD_MS,
      log: this.options.log,
    });
    const output: DeckOutputState = {
      port,
      asid,
      sink: new ModelRecordingSink(asid, (model) => this.chipModels.set(deck, model)),
    };
    this.outputs.set(deck, output);
    return output;
  }

  /** Brings the cartridge behind a new sink in step with a deck that is playing or paused. */
  private resync(deck: DeckId, sink: SidSink): void {
    const transport = this.transports.get(deck);
    if (transport !== 'playing' && transport !== 'paused') {
      return;
    }
    const model = this.chipModels.get(deck);
    if (transport === 'paused' && model !== undefined) {
      sink.begin({ chipModel: model });
    }
    this.imageFor = deck;
    try {
      this.dj.send({ kind: 'registers', deck });
    } finally {
      this.imageFor = null;
    }
  }

  private deliverImage(deck: DeckId, sent: Uint8Array): void {
    const sink = this.outputs.get(deck)?.sink;
    sink?.deliverNow({
      count: SID_REGISTER_COUNT,
      registers: Uint8Array.from({ length: SID_REGISTER_COUNT }, (_, register) => register),
      values: sent,
      offsetsUs: new Int32Array(SID_REGISTER_COUNT),
    });
  }
}

export function createInProcessDesk(options: InProcessDeskOptions): DjDesk {
  return new InProcessDesk(options);
}
