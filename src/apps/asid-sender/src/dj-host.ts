import { buildDisplayCharsPacket } from '@sidablist/asid';
import type { EngineLog, SidFrame, SidModel, SidSink, TimeSource } from '@sidablist/core';
import {
  createDj,
  validateInbound,
  type DeckId,
  type DeckPicture,
  type DeckRegisters,
  type Dj,
  type DjReport,
  type HeavyWork,
  type Wake,
} from '@sidablist/dj';
import { serveDj, type PortLike } from '@sidablist/dj/browser';
import {
  MAX_DJ_LOG_CHARS,
  MIN_DECK_LOOKAHEAD_MS,
  type SenderToApp,
} from '@teensyrom-nx/asid-sender-protocol';
import { buildBeginPackets, createHeldAsidSink } from './held-asid-sink';
import type { ReleaseQueue } from './release-queue';

const LOG_PREFIX = '[asid-sender dj]';

/**
 * The package's log inside the sender: every line goes to the page as a `dj-log` (its engine log
 * shows it) and to this page's own console.
 */
export function createSenderLog(post: (message: SenderToApp) => void): EngineLog {
  const emit = (level: 'warn' | 'error', message: string): void => {
    if (level === 'warn') {
      console.warn(`${LOG_PREFIX} ${message}`);
    } else {
      console.error(`${LOG_PREFIX} ${message}`);
    }
    post({ k: 'dj-log', level, message: message.slice(0, MAX_DJ_LOG_CHARS) });
  };
  return {
    warn: (message) => emit('warn', message),
    error: (message) => emit('error', message),
  };
}

export interface DjHostDeps {
  readonly queue: Pick<ReleaseQueue, 'enqueue' | 'dropFrom' | 'released' | 'resetLane'>;
  /** The sender page's performance.now(). */
  readonly now: () => number;
  /** The sender page's performance.timeOrigin. */
  readonly timeOrigin: number;
  /** Lets the Waiter wake for a new head of the queue. */
  readonly noteActivity: () => void;
  readonly log: EngineLog;
}

/** What the page last named for a deck, as `deck-output` carries it. */
interface NamedOutput {
  readonly token: string | null;
  readonly lookaheadMs: number;
  readonly targetClockHz: number | null;
}

interface AppliedOutput extends NamedOutput {
  readonly sink: SidSink;
}

interface DeckRecord {
  readonly id: DeckId;
  /** Whether the package has the deck: `add-deck` has gone through and `remove-deck` has not. */
  exists: boolean;
  output: NamedOutput | null;
  /** What the package was last given. */
  applied: AppliedOutput | null;
  readonly sinks: Map<string | null, { readonly sink: SidSink; readonly lane: string }>;
  transport: DeckPicture['transport'] | null;
  /** The chip the deck's tune wants, from the last `begin` on any of its sinks. */
  chipModel: SidModel | null;
  /** `registers` requests the host has made that no report has answered yet. */
  awaitingRegisters: number;
}

const isRunning = (transport: DeckRecord['transport']): boolean =>
  transport === 'playing' || transport === 'paused';

/** The deck and kind of a well-formed `add-deck` or `remove-deck`; null for any other message, valid or not. */
function deckLifecycle(
  message: unknown
): { readonly kind: 'add-deck' | 'remove-deck'; readonly deck: DeckId } | null {
  if (typeof message !== 'object' || message === null) {
    return null;
  }
  const { kind } = message as { kind?: unknown };
  if (kind !== 'add-deck' && kind !== 'remove-deck') {
    return null;
  }
  const verdict = validateInbound(message);
  return verdict.ok &&
    (verdict.message.kind === 'add-deck' || verdict.message.kind === 'remove-deck')
    ? { kind: verdict.message.kind, deck: verdict.message.deck }
    : null;
}

/** Every register at the value given, as a frame. */
function registerImage(values: Uint8Array): SidFrame {
  const registers = new Uint8Array(values.length);
  for (let register = 0; register < registers.length; register++) {
    registers[register] = register;
  }
  return { count: values.length, registers, values, offsetsUs: new Int32Array(values.length) };
}

/**
 * The DJ package's host inside the sender. It owns each deck's output: one held sink per deck and
 * cartridge, made the first time the page names the pair, handed to the package only when something
 * about the deck's output changed. It carries the two things the package's switch does not:
 *
 * - a deck switched to another cartridge, or to one the sender's MIDI lists only now, is brought up
 *   to date on it: the chip's type and start where the package sent none, then a register image;
 * - a deck's display text goes to its cartridge.
 *
 * It learns each deck's transport from the `picture` reports it forwards to the page.
 */
export class DjHost {
  private readonly decks = new Map<DeckId, DeckRecord>();
  private dj: Dj | null = null;

  constructor(private readonly deps: DjHostDeps) {}

  /**
   * Builds the package's DJ and serves it on `port`. `wake`, `time` and `heavyWork` stay on this
   * side of the carry; the tune fetches and the reports cross it.
   */
  serve(
    port: PortLike,
    plugs: { readonly time: TimeSource; readonly wake: Wake; readonly heavyWork: HeavyWork }
  ): void {
    serveDj(
      port,
      (served) =>
        this.adopt(
          createDj({
            ...plugs,
            fetchTune: served.fetchTune,
            report: (report) => this.onReport(report, served.report),
            log: this.deps.log,
          })
        ),
      { log: this.deps.log }
    );
  }

  /**
   * Takes the package's DJ and returns the one to serve: it sees every `add-deck` and `remove-deck`
   * on its way in, so an output named before its deck exists is applied once the deck does.
   */
  adopt(dj: Dj): Dj {
    this.dj = dj;
    return {
      send: (message) => {
        const lifecycle = deckLifecycle(message);
        if (lifecycle?.kind === 'add-deck') {
          this.record(lifecycle.deck).exists = true;
          dj.send(message);
          this.apply(this.record(lifecycle.deck));
        } else if (lifecycle?.kind === 'remove-deck') {
          dj.send(message);
          this.forget(lifecycle.deck);
        } else {
          dj.send(message);
        }
      },
      setOutput: (deck, output) => dj.setOutput(deck, output),
      dispose: () => dj.dispose(),
    };
  }

  /** Receives every report the package makes; passes each to the page unchanged. */
  onReport(report: DjReport, forward: (report: DjReport) => void): void {
    forward(report);
    if (report.kind === 'picture') {
      const record = this.decks.get(report.deck);
      if (record !== undefined) {
        record.transport = report.transport;
      }
    } else if (report.kind === 'registers') {
      this.onRegisters(report);
    }
  }

  /**
   * The page points a deck's output at a cartridge. Only a change reaches the package: another
   * cartridge switches sinks, another lookahead or clock keeps the sink, and the same output does nothing.
   */
  setDeckOutput(
    deck: DeckId,
    token: string | null,
    lookaheadMs: number,
    targetClockHz: number | null
  ): void {
    const record = this.record(deck);
    record.output = { token, lookaheadMs, targetClockHz };
    this.apply(record);
  }

  /** Puts `text` on the display of the deck's cartridge, now. */
  setDeckText(deck: DeckId, text: string): void {
    const token = this.decks.get(deck)?.output?.token;
    if (token === undefined || token === null) {
      return;
    }
    this.deps.queue.enqueue(token, buildDisplayCharsPacket(text), null, this.deps.now());
    this.deps.noteActivity();
  }

  /**
   * The sender's MIDI lists these cartridges now. Packets for one it did not list were dropped, so a
   * running deck on it may have lost its chip type, its start and its registers: send them again.
   *
   * The chip type and start go straight to the cartridge, not through the deck's sink: a sink's `begin`
   * restarts its count of passed frames, which the deck is counting from.
   */
  onListed(tokens: readonly string[]): void {
    for (const record of this.decks.values()) {
      const token = record.applied?.token;
      if (
        token !== undefined &&
        token !== null &&
        tokens.includes(token) &&
        isRunning(record.transport) &&
        record.chipModel !== null
      ) {
        for (const bytes of buildBeginPackets(record.chipModel)) {
          this.deps.queue.enqueue(token, bytes, null, this.deps.now());
        }
        this.deps.noteActivity();
        this.requestRegisters(record);
      }
    }
  }

  private record(deck: DeckId): DeckRecord {
    let record = this.decks.get(deck);
    if (record === undefined) {
      record = {
        id: deck,
        exists: false,
        output: null,
        applied: null,
        sinks: new Map(),
        transport: null,
        chipModel: null,
        awaitingRegisters: 0,
      };
      this.decks.set(deck, record);
    }
    return record;
  }

  private forget(deck: DeckId): void {
    const record = this.decks.get(deck);
    if (record === undefined) {
      return;
    }
    for (const { lane } of record.sinks.values()) {
      this.deps.queue.resetLane(lane);
    }
    this.decks.delete(deck);
  }

  private sinkFor(record: DeckRecord, token: string | null): SidSink {
    let held = record.sinks.get(token);
    if (held === undefined) {
      const lane = `${record.id}@${token ?? ''}`;
      held = {
        lane,
        sink: createHeldAsidSink({
          lane,
          token,
          queue: this.deps.queue,
          now: this.deps.now,
          timeOrigin: this.deps.timeOrigin,
          lookaheadMs: () => record.output?.lookaheadMs ?? MIN_DECK_LOOKAHEAD_MS,
          noteActivity: this.deps.noteActivity,
          onBegin: (chipModel) => {
            record.chipModel = chipModel;
          },
        }),
      };
      record.sinks.set(token, held);
    }
    return held.sink;
  }

  /** Gives the package the deck's output when it differs from the one it has. */
  private apply(record: DeckRecord): void {
    const { output, applied } = record;
    if (this.dj === null || !record.exists || output === null) {
      return;
    }
    const switched = applied === null || applied.token !== output.token;
    if (
      !switched &&
      applied.lookaheadMs === output.lookaheadMs &&
      applied.targetClockHz === output.targetClockHz
    ) {
      return;
    }

    const sink = switched ? this.sinkFor(record, output.token) : applied.sink;
    const transport = record.transport;
    record.applied = { ...output, sink };
    this.dj.setOutput(record.id, {
      sink,
      targetClockHz: output.targetClockHz,
      lookaheadMs: output.lookaheadMs,
    });
    if (switched && isRunning(transport)) {
      this.catchUp(record, sink, transport === 'paused');
    }
  }

  /**
   * The package's switch begins a playing deck's new sink, which sends the chip type and start but
   * no registers; a paused deck's new sink it does not begin at all. Brings the new cartridge up to
   * date: begin the sink when the package did not, then ask for the register image to send it.
   */
  private catchUp(record: DeckRecord, sink: SidSink, begin: boolean): void {
    if (begin) {
      if (record.chipModel === null) {
        return;
      }
      sink.begin({ chipModel: record.chipModel });
    }
    this.requestRegisters(record);
  }

  private requestRegisters(record: DeckRecord): void {
    record.awaitingRegisters++;
    this.dj?.send({ kind: 'registers', deck: record.id });
  }

  private onRegisters(report: DeckRegisters): void {
    const record = this.decks.get(report.deck);
    if (record === undefined || record.awaitingRegisters === 0) {
      return;
    }
    record.awaitingRegisters--;
    if (record.applied !== null && isRunning(record.transport)) {
      record.applied.sink.deliverNow(registerImage(report.sent));
    }
  }
}
