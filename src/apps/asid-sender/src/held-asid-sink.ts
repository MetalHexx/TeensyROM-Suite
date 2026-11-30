import { fromSharedTime } from '@teensyrom-nx/asid-sender-protocol';
import {
  buildSidDataPacket,
  buildSidTypePacket,
  buildStartPacket,
  buildStopPacket,
} from '@sidablist/asid';
import { milliseconds } from '@sidablist/core';
import type {
  FarEndConsumption,
  Frames,
  Microseconds,
  Milliseconds,
  SidFrame,
  SidModel,
  SidSink,
  SinkCapabilities,
} from '@sidablist/core';
import type { ReleaseQueue } from './release-queue';

const CHIP_INDEX = 0;

/** The packets that open a run on a cartridge, in order: the chip's type, then start. */
export function buildBeginPackets(chipModel: SidModel): Uint8Array[] {
  return [buildSidTypePacket(CHIP_INDEX, chipModel === 'mos8580'), buildStartPacket()];
}

export interface HeldAsidSinkDeps {
  /** Unique per sink, e.g. `${deck}@${token ?? ''}`. */
  readonly lane: string;
  /** The one cartridge this sink plays to, fixed for its life; null sends nowhere. */
  readonly token: string | null;
  readonly queue: Pick<ReleaseQueue, 'enqueue' | 'dropFrom' | 'released' | 'resetLane'>;
  /** The sender page's performance.now(). */
  readonly now: () => number;
  /** The sender page's performance.timeOrigin. */
  readonly timeOrigin: number;
  readonly lookaheadMs: () => number;
  /** Lets the Waiter wake for a new head of the queue. */
  readonly noteActivity: () => void;
  /** Tells the host which chip the deck's tune wants, for a resync. */
  readonly onBegin?: (chipModel: SidModel) => void;
}

/**
 * An ASID sink that holds its frames in the sender's release queue instead of handing them to MIDI
 * ahead of time, so the package can replace the ones not yet released. Each frame is numbered in the
 * sink's lane; `passedCount` is how many the queue has handed out, which can no longer be taken back.
 *
 * Inside the sender the package's clock is the shared clock, so a frame's due time is converted to
 * the queue's own page clock when it is enqueued. A sink with no token plays to nowhere: its frames
 * count as passed at once.
 */
export function createHeldAsidSink(deps: HeldAsidSinkDeps): SidSink {
  const { lane, token, queue } = deps;
  const capabilities: SinkCapabilities = {
    perWriteOffsets: false,
    cancellation: true,
    get scheduleAheadMs(): Milliseconds {
      return milliseconds(deps.lookaheadMs());
    },
    preservesWriteOrder: false,
  };
  /** `deliver` calls since the last `begin` or `reset`; the numbered packets handed to the queue. */
  let delivered = 0;

  const passedCount = (): number => (token === null ? delivered : queue.released(lane));

  function enqueue(
    bytes: Uint8Array,
    dueMs: number | null,
    numbered?: { readonly id: string; readonly count: number }
  ): void {
    if (token === null) {
      return;
    }
    queue.enqueue(token, bytes, dueMs, deps.now(), numbered);
    deps.noteActivity();
  }

  function dropHeld(fromCount: number): void {
    if (token !== null) {
      queue.dropFrom(lane, fromCount);
    }
  }

  return {
    get capabilities(): SinkCapabilities {
      return capabilities;
    },

    begin({ chipModel }): void {
      delivered = 0;
      if (token !== null) {
        queue.resetLane(lane);
      }
      for (const bytes of buildBeginPackets(chipModel)) {
        enqueue(bytes, null);
      }
      deps.onBegin?.(chipModel);
    },

    end(): void {
      dropHeld(0);
      delivered = passedCount();
      enqueue(buildStopPacket(), null);
    },

    deliver(
      frame: SidFrame,
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      frameNumber: Frames,
      dueAtMs: Milliseconds,
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      catchUpClamped: boolean
    ): void {
      const count = delivered++;
      enqueue(buildSidDataPacket(frame), fromSharedTime(dueAtMs, deps.timeOrigin), {
        id: lane,
        count,
      });
    },

    deliverNow(frame: SidFrame): void {
      enqueue(buildSidDataPacket(frame), null);
    },

    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    retime(intervalUs: Microseconds): void {
      // Frames carry their own due times; a tempo change reaches this sink as replaced frames.
    },

    reset(): void {
      if (token !== null) {
        queue.resetLane(lane);
      }
      delivered = 0;
    },

    readAt(): FarEndConsumption {
      return { kind: 'unknown', inFlight: delivered - passedCount() };
    },

    passedCount,

    replaceFrom(fromCount: number): number {
      dropHeld(fromCount);
      delivered = Math.min(Math.max(fromCount, passedCount()), delivered);
      return delivered;
    },
  };
}
