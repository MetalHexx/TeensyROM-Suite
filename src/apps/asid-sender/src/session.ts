import { milliseconds } from '@sidablist/core';
import type { HeavyWork } from '@sidablist/dj';
import type { PortLike } from '@sidablist/dj/browser';
import {
  ASID_SENDER_IDENTITY,
  ASID_SENDER_PROTOCOL_VERSION,
  fromSharedTime,
  isAppToSender,
  isTeensyRomToken,
  toSharedTime,
  type SenderToApp,
} from '@teensyrom-nx/asid-sender-protocol';
import { createSenderLog, DjHost } from './dj-host';
import { createSenderWake, type SenderWake } from './dj-wake';
import { MidiOutputs, type MidiAccessLike } from './midi-outputs';
import { ReleaseQueue } from './release-queue';
import { SelfTest } from './self-test';
import { TimingRecord } from './timing-record';
import { Waiter, type AlarmClock } from './waiter';
import { WakeMargin } from './wake-margin';

export interface SessionDeps {
  /** The connected channel's port. */
  readonly port: { postMessage(message: SenderToApp): void };
  now(): number;
  readonly timeOrigin: number;
  /** Uniform in [0, 1). */
  random(): number;
  readonly alarm: AlarmClock;
  /** One more turn through the page's own `MessageChannel`; its delivery is `onTurn`. */
  postTurn(): void;
  /** One more self-test turn through the page's own `MessageChannel`; its delivery is `onTick`. */
  postTick(): void;
  requestMidiAccess(): Promise<MidiAccessLike>;
  watchMidiPermission(listener: (state: string) => void): void;
  visibility(): 'visible' | 'hidden';
}

/**
 * One connection from the app: answers its messages, holds and sends its packets and wakes on time, hosts the
 * DJ package's decks on this thread (`serveDj`), and keeps the sender's own timing record. The page feeds it
 * what it hears: the app's messages (`onMessage`), turns, the alarm worker's replies and visibility changes.
 */
export class Session {
  private readonly queue = new ReleaseQueue();
  private readonly margin = new WakeMargin();
  private readonly timing: TimingRecord;
  private readonly midi: MidiOutputs;
  private readonly waiter: Waiter;
  private readonly selfTest: SelfTest;
  private readonly host: DjHost;
  private readonly djWake: SenderWake;
  private listedTokens = new Set<string>();
  private alarmFailed = false;

  constructor(private readonly deps: SessionDeps) {
    const { port } = deps;
    this.timing = new TimingRecord(deps.now(), deps.visibility(), this.margin.marginMs);
    this.midi = new MidiOutputs({
      requestAccess: () => deps.requestMidiAccess(),
      watchPermission: (listener) => deps.watchMidiPermission(listener),
      post: (message) => {
        port.postMessage(message);
        if (message.k === 'outputs') {
          this.onOutputs(message.tokens);
        }
      },
      now: () => deps.now(),
    });
    this.waiter = new Waiter(this.queue, this.margin, {
      now: () => deps.now(),
      random: () => deps.random(),
      alarm: deps.alarm,
      postTurn: () => deps.postTurn(),
      release: (held, nowMs) => {
        const result = this.midi.send(held.token, held.bytes);
        if (result === 'sent') {
          this.timing.sent(held.token, held, nowMs);
        } else if (result === 'failed') {
          this.timing.failedSend(held.token, nowMs);
        } else {
          this.timing.dropped(held.token, nowMs);
        }
      },
      wake: (id, askedAtMs, nowMs) =>
        port.postMessage({
          k: 'wake',
          id,
          at: toSharedTime(askedAtMs, deps.timeOrigin),
          t: toSharedTime(nowMs, deps.timeOrigin),
        }),
      recordWake: (latenessMs, nowMs, probe) => {
        this.timing.wake(latenessMs, nowMs, probe);
        this.timing.margin(this.margin.marginMs);
      },
    });
    const log = createSenderLog((message) => port.postMessage(message));
    this.host = new DjHost({
      queue: this.queue,
      now: () => deps.now(),
      timeOrigin: deps.timeOrigin,
      noteActivity: () => this.waiter.noteActivity(deps.now()),
      log,
    });
    this.djWake = createSenderWake(this.waiter, () => deps.now(), log);
    this.selfTest = new SelfTest({
      now: () => deps.now(),
      timeOrigin: deps.timeOrigin,
      postTick: () => deps.postTick(),
    });
  }

  /** Says hello at once, then starts MIDI; resolves when MIDI has said `ready`. */
  start(): Promise<void> {
    this.post({
      k: 'hello',
      identity: ASID_SENDER_IDENTITY,
      version: ASID_SENDER_PROTOCOL_VERSION,
    });
    return this.midi.start();
  }

  /**
   * Serves the DJ package's decks on `port`, the carry that came with the connect. Commands arrive
   * only here; the package runs on shared time, wakes on this sender's scheduler and does its heavy work in `heavyWork`.
   */
  serveDj(port: PortLike, heavyWork: HeavyWork): void {
    this.host.serve(port, {
      time: { now: () => milliseconds(toSharedTime(this.deps.now(), this.deps.timeOrigin)) },
      wake: this.djWake,
      heavyWork,
    });
  }

  onMessage(data: unknown): void {
    if (!isAppToSender(data)) {
      this.dropInvalid(data);
      return;
    }
    switch (data.k) {
      case 'packet':
        this.onPacket(data.token, data.bytes, data.due);
        break;
      case 'ping':
        if (!this.alarmFailed) {
          this.post({ k: 'pong', seq: data.seq });
        }
        this.timing.ping(this.deps.now());
        break;
      case 'test-arm':
        this.selfTest.arm();
        this.post({ k: 'test-armed', id: data.id });
        break;
      case 'test-end':
        this.post({
          k: 'test-result',
          id: data.id,
          turns: this.selfTest.end(data.holdStart, data.holdEnd),
        });
        break;
      case 'timing':
        this.post({ k: 'timing', id: data.id, report: this.timing.report(this.deps.now()) });
        break;
      case 'timing-clear':
        this.timing.clear(this.deps.now());
        break;
      case 'wake-at':
        this.waiter.arm(data.id, fromSharedTime(data.at, this.deps.timeOrigin));
        break;
      case 'wake-cancel':
        this.waiter.cancel(data.id);
        break;
      case 'deck-output':
        this.host.setDeckOutput(data.deck, data.token, data.lookaheadMs, data.targetClockHz);
        break;
      case 'deck-text':
        this.host.setDeckText(data.deck, data.text);
        break;
    }
  }

  onTurn(): void {
    this.waiter.onTurn();
  }

  onTick(): void {
    this.selfTest.onTick();
  }

  onAlarm(id: number): void {
    this.waiter.onAlarm(id);
  }

  onProbe(seq: number): void {
    this.waiter.onProbe(seq);
  }

  /**
   * The alarm worker failed to load or died. Nothing held would ever leave on time, but this page's
   * main thread still runs and would keep answering pings, so the app would trust a sender that
   * silently holds every frame. Stop answering: the app sees a sender that has stopped, tears it
   * down and sends from the mixer, then retries. The package's wake stops too: its decks would
   * render ahead into a queue that never releases on time.
   */
  onAlarmFailed(): void {
    this.alarmFailed = true;
    this.djWake.stop();
  }

  onVisibility(state: 'visible' | 'hidden'): void {
    this.timing.visibilityChanged(state, this.deps.now());
  }

  /** The sender's MIDI lists these cartridges now; a deck playing to one that is new to the list is brought up to date on it. */
  private onOutputs(tokens: readonly string[]): void {
    const added = tokens.filter((token) => !this.listedTokens.has(token));
    this.listedTokens = new Set(tokens);
    if (added.length > 0) {
      this.host.onListed(added);
    }
  }

  private onPacket(token: string, bytes: Uint8Array, due: number | null): void {
    if (!this.midi.lists(token)) {
      this.timing.dropped(token, this.deps.now());
      return;
    }
    this.waiter.submit(
      token,
      bytes,
      due === null ? null : fromSharedTime(due, this.deps.timeOrigin)
    );
  }

  /** An invalid packet is counted against its cartridge when it names one; anything else is ignored. */
  private dropInvalid(data: unknown): void {
    if (typeof data !== 'object' || data === null) {
      return;
    }
    const { k, token } = data as { k?: unknown; token?: unknown };
    if (k === 'packet' && isTeensyRomToken(token)) {
      this.timing.dropped(token, this.deps.now());
    }
  }

  private post(message: SenderToApp): void {
    this.deps.port.postMessage(message);
  }
}
