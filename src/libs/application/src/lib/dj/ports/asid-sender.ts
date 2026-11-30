import { InjectionToken } from '@angular/core';
import type { SenderTimingReport } from '@teensyrom-nx/asid-sender-protocol';

export type AsidSenderEvent =
  | { readonly kind: 'tick' } // the link's steady ticker, every `SENDER_TICK_MS` (250 ms), connected or not, running with the page hidden
  | { readonly kind: 'loaded' } // the frame fired load (whatever page it loaded)
  | { readonly kind: 'hello'; readonly identity: string; readonly version: number } // the sender's answer to connect, at once
  | { readonly kind: 'ready'; readonly midi: boolean; readonly error?: string } // the sender's MIDI start-up has resolved
  | { readonly kind: 'outputs'; readonly tokens: readonly string[] }
  | { readonly kind: 'pong' }
  | {
      readonly kind: 'fault';
      readonly fault: 'midi-lost' | 'send-failed';
      readonly token?: string;
      readonly detail: string;
    };

export type SelfTestResult = 'passed' | 'failed' | 'aborted';

/** One wake alarm on the sender's loop, armed for a time on this page's clock. */
export interface SenderWakeAlarm {
  /** Arms or re-arms (replacing) for `atMs` on this page's performance.now() clock. Dropped with no frame connected. */
  arm(atMs: number): void;
  cancel(): void;
}

/**
 * The page's link to the timing helper: the hidden frame that owns its own MIDI access and sends the
 * decks' packets from a thread the mixer's work cannot stall. The application layer decides when to
 * use it; the link only carries events up and packets down.
 */
export interface IAsidSenderLink {
  /** The sender's URL for this page, or null when this address has no other local name. */
  senderUrl(): string | null;
  /** Starts the steady ticker once and sends every event to `listener`; a second call changes nothing. */
  start(listener: (event: AsidSenderEvent) => void): void;
  /** Adds the frame and connects to it, closing any frame already open first. */
  open(): void;
  /** Removes the frame and closes the channel at once; nothing it held can leave afterwards. Idempotent. */
  close(): void;
  /** One packet for the cartridge named by `deviceToken`. `dueAtMs` is on this page's performance.now() clock;
   *  omitted means now. Dropped when no frame is connected. Never transfers or keeps `bytes`. */
  send(deviceToken: string, bytes: Uint8Array, dueAtMs?: number): void;
  /** This connection's end of the DJ package's carry; null when not connected. A new one after every open(). */
  djPort(): MessagePort | null;
  /** Points hosted deck `deck`'s output at the cartridge named by `token` (null: none), with its lookahead and the
   *  target's clock rate. Dropped when no frame is connected. */
  sendDeckOutput(
    deck: string,
    token: string | null,
    lookaheadMs: number,
    targetClockHz: number | null
  ): void;
  /** Text for hosted deck `deck`'s cartridge display. Dropped when no frame is connected. */
  sendDeckText(deck: string, text: string): void;
  /** The sender's relayed DJ log lines. Returns an unsubscribe. */
  onDjLog(listener: (level: 'warn' | 'error', message: string) => void): () => void;
  /** The own-thread test; `canHold` is asked right before each hold, and false aborts. */
  selfTest(canHold: () => boolean): Promise<SelfTestResult>;
  /** Dev bench: the sender's timing record, or null with no reply in 3 s. */
  readTiming(): Promise<SenderTimingReport | null>;
  /** Dev bench: clears the sender's timing record. */
  clearTiming(): void;
  /** A wake alarm on the sender's loop. `onWake` gets the time asked and the time the sender sent it, converted to this
   *  page's clock, and this page's now. It runs outside Angular's zone. `onBeat` runs on every beat of the steady ticker.
   *  At most `MAX_WAKE_ALARMS` per link; a further call throws a RangeError. */
  wakeAlarm(
    onWake: (askedAtMs: number, sentAtMs: number, nowMs: number) => void,
    onBeat: (nowMs: number) => void
  ): SenderWakeAlarm;
}

export const ASID_SENDER_LINK = new InjectionToken<IAsidSenderLink>('ASID_SENDER_LINK');
