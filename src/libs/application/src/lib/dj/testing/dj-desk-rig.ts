import { createAsidSink, type AsidSink, type MidiOutputPort } from '@sidablist/asid';
import { milliseconds, type EngineLog, type TimeSource } from '@sidablist/core';
import { createDj, createInlineHeavyWork } from '@sidablist/dj';
import type { Dj, DjInbound, DjReport, Wake } from '@sidablist/dj';
import type { DeckOutputRequest, DeskPlacement, DjDesk } from '../host/dj-desk';

/** Time that moves when a spec says so. */
export class FakeTime implements TimeSource {
  ms = 1000;

  now(): ReturnType<TimeSource['now']> {
    return milliseconds(this.ms);
  }
}

/** A wake the spec fires by hand. */
export class ManualWake implements Wake {
  private callback: (() => void) | null = null;

  start(_periodUs: number, onWake: () => void): void {
    this.callback = onWake;
  }

  stop(): void {
    this.callback = null;
  }

  fire(): void {
    this.callback?.();
  }
}

export interface DeskRigPlugs {
  readonly time: FakeTime;
  readonly wake: ManualWake;
  readonly log: EngineLog;
  /** The MIDI output of a port id, as `IMidiAccess.outputPortFor` gives it. */
  readonly portFor: (portId: string) => MidiOutputPort | null;
}

/**
 * A desk over the real DJ package, as a spec supplies it through `DJ_DESK_FACTORY`: inline heavy
 * work, a manual wake and a fake time. Records what the host sends it. It stands in for the
 * infrastructure's placements, so its outputs are the plain part of theirs: a new port gets a new
 * sink, and the same port keeps its sink.
 */
export class RigDesk implements DjDesk {
  readonly sent: DjInbound[] = [];
  readonly outputs: { readonly deck: string; readonly request: DeckOutputRequest }[] = [];
  readonly texts: { readonly deck: string; readonly text: string }[] = [];
  readonly sinks = new Map<string, { readonly portId: string; readonly sink: AsidSink }>();
  readonly reports: DjReport[] = [];
  disposed = false;

  private readonly dj: Dj;
  private readonly listeners = new Set<(report: DjReport) => void>();
  private readonly added = new Set<string>();
  private readonly latest = new Map<string, DeckOutputRequest>();

  constructor(
    readonly placement: DeskPlacement,
    private readonly plugs: DeskRigPlugs,
    fetchTune: (tune: string) => Promise<Uint8Array>
  ) {
    this.dj = createDj({
      time: plugs.time,
      wake: plugs.wake,
      heavyWork: createInlineHeavyWork(),
      fetchTune,
      report: (report) => {
        this.reports.push(report);
        for (const listener of [...this.listeners]) {
          listener(report);
        }
      },
      log: plugs.log,
    });
  }

  send(message: DjInbound): void {
    this.sent.push(message);
    this.dj.send(message);
    if (message.kind === 'add-deck') {
      this.added.add(message.deck);
      const output = this.latest.get(message.deck);
      if (output !== undefined) {
        this.apply(message.deck, output);
      }
    }
  }

  onReport(listener: (report: DjReport) => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  setOutput(deck: string, request: DeckOutputRequest): void {
    this.outputs.push({ deck, request });
    this.latest.set(deck, request);
    if (this.added.has(deck)) {
      this.apply(deck, request);
    }
  }

  showText(deck: string, text: string): void {
    this.texts.push({ deck, text });
    this.sinks.get(deck)?.sink.showText(text);
  }

  dispose(): void {
    this.disposed = true;
    this.dj.dispose();
  }

  /** Hands the listeners a report as the package would have, for a spec that scripts the order
   *  reports arrive in. */
  emit(report: DjReport): void {
    this.reports.push(report);
    for (const listener of [...this.listeners]) {
      listener(report);
    }
  }

  /** The reports of one kind, oldest first. */
  reportsOf<K extends DjReport['kind']>(kind: K): Extract<DjReport, { kind: K }>[] {
    return this.reports.filter(
      (report): report is Extract<DjReport, { kind: K }> => report.kind === kind
    );
  }

  /** The commands of one kind the host sent, oldest first. */
  commandsOf<K extends DjInbound['kind']>(kind: K): Extract<DjInbound, { kind: K }>[] {
    return this.sent.filter(
      (message): message is Extract<DjInbound, { kind: K }> => message.kind === kind
    );
  }

  private apply(deck: string, request: DeckOutputRequest): void {
    const port = request.cartridge === null ? null : this.plugs.portFor(request.cartridge.portId);
    if (request.cartridge === null || port === null) {
      this.sinks.delete(deck);
      this.dj.setOutput(deck, null);
      return;
    }
    const held = this.sinks.get(deck);
    const sink =
      held !== undefined && held.portId === request.cartridge.portId
        ? held.sink
        : createAsidSink(port, {
            time: this.plugs.time,
            scheduleAheadMs: milliseconds(0),
            log: this.plugs.log,
          });
    this.sinks.set(deck, { portId: request.cartridge.portId, sink });
    this.dj.setOutput(deck, {
      sink,
      targetClockHz: request.targetClockHz,
      lookaheadMs: request.lookaheadMs,
    });
  }
}
