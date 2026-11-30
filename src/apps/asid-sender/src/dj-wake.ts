import type { Wake } from '@sidablist/dj';
import type { WakeReadings } from '@sidablist/dj/browser';
import type { EngineLog } from '@sidablist/core';

/** The sender's scheduler, as the package's wake needs it. */
export interface BeatScheduler {
  /** Calls `onBeat` every `periodMs` on the sender's own scheduler, replacing a beat running. */
  startBeat(periodMs: number, onBeat: () => void): void;
  stopBeat(): void;
}

/** The package's wake, with what it has measured. */
export type SenderWake = Wake & { readonly readings: WakeReadings };

class Readings implements WakeReadings {
  wakes = 0;
  worstGapMs = 0;
  lateWakes = 0;
  private gapTotalMs = 0;
  private gaps = 0;
  private lastMs: number | null = null;

  get meanGapMs(): number {
    return this.gaps > 0 ? this.gapTotalMs / this.gaps : 0;
  }

  /** Counts a beat at `nowMs`; a gap is measured only against a beat since the last `restart`. */
  beat(nowMs: number, periodMs: number): void {
    this.wakes++;
    if (this.lastMs !== null) {
      const gapMs = nowMs - this.lastMs;
      this.gaps++;
      this.gapTotalMs += gapMs;
      this.worstGapMs = Math.max(this.worstGapMs, gapMs);
      if (gapMs > 2 * periodMs) {
        this.lateWakes++;
      }
    }
    this.lastMs = nowMs;
  }

  restart(): void {
    this.lastMs = null;
  }

  reset(): void {
    this.wakes = 0;
    this.worstGapMs = 0;
    this.lateWakes = 0;
    this.gapTotalMs = 0;
    this.gaps = 0;
    this.lastMs = null;
  }
}

/**
 * The DJ package's wake on the sender's own scheduler: its beat shares the release queue's alarm
 * worker and spin/sleep margin, and each beat comes after the due packets have gone. A beat that
 * throws is logged and does not stop the next. `now` is the sender's own clock, for the readings.
 */
export function createSenderWake(
  scheduler: BeatScheduler,
  now: () => number,
  log: EngineLog
): SenderWake {
  const readings = new Readings();
  return {
    readings,
    start(periodUs: number, onWake: () => void): void {
      if (!Number.isFinite(periodUs) || periodUs <= 0) {
        log.error(`wake: refused a period of ${periodUs} microseconds`);
        return;
      }
      const periodMs = periodUs / 1000;
      readings.restart();
      scheduler.startBeat(periodMs, () => {
        readings.beat(now(), periodMs);
        try {
          onWake();
        } catch (error) {
          log.error(
            `wake: a beat threw: ${error instanceof Error ? error.message : String(error)}`
          );
        }
      });
    },
    stop(): void {
      scheduler.stopBeat();
    },
  };
}
