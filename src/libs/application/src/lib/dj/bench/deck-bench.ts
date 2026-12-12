import { isDevMode } from '@angular/core';
import { SETTING } from '@sidablist/dj';
import type { DeckCommand, DeckPicture, DjReport } from '@sidablist/dj';
import type { TimeSource } from '@sidablist/core';
import { Histogram } from '@teensyrom-nx/asid-sender-protocol';
import type { DeckHost } from '../host/deck-host';
import { clampLookaheadMs } from '../sender/deck-send-route';
import { DECK_SLOTS, type Slot } from '../slot';
import { DeliveryProbe, type LagTimelineRow } from './delivery-probe';
import { PressProbe, type PressKind } from './press-probe';

/** What the bench needs of the host: its reports and presses, a way to ask a deck for its picture,
 *  and the lookahead it tries. */
export type DeckBenchHost = Pick<
  DeckHost,
  'onReport' | 'onPress' | 'request' | 'placementOf' | 'outputOf' | 'tryLookahead'
>;

export interface DeckBenchDeps {
  readonly host: DeckBenchHost;
  /** The page's clock, which the package's times are on in both placements. */
  readonly time: TimeSource;
  /** Whether a deck is loading: it is not described then, since its picture would only be held
   *  until the load lands. */
  readonly loading: (slot: Slot) => boolean;
}

/** How often each deck is asked for its picture, so `report()` reads figures at most this old. */
export const BENCH_DESCRIBE_EVERY_MS = 250;

const HELP = `djBench — deck timing bench (dev builds only)
  djBench.report()               timing per playing deck since the last reset, read from the DJ package's reports; lagMs is the page lateness of each deck update (its arrival against the time it fell due, plus the lookahead the sink adds, so it measures hand-off to the page, whole stretch); presses is press-to-landing per kind (play, stop, pause, jump for a hot cue, play-now for a jump, tempo, mute, knob for the tune-shaping settings, hand-touch, hand-move, hand-lift) and pooled (all), the package's own wait from the press to the frame it landed on, timed from a controller message's arrival (counted as fromController) or else from the press, with noFrame and superseded always 0 (a press that lands is always counted); tick is where the decks run ('sender' in the timing helper, 'audio' on this page) and wake: the page's own lateness, mixerLateMs (a deck update's arrival after it fell due), with guardRearms, early and senderLateMs 0 (the sender's own wake readings are in djBench.sender()); clock.lateCallbacks and player.lateFrames are the picture's late frames, clock.worstGapMs the longest gap between two updates; timing is the picture's timing (rewinds, lastRewindMs, worstRewindMs, lateFrames, worstLateMs, framesDelivered), at most 250 ms old
  djBench.lagTimeline()          per deck, one row per closed 10 s since the reset: { atS, frames, p99Ms, maxMs }; finds where a stall landed
  djBench.reset()                clears the delivery probes, the press probes, the lateness readings and the long-task count; with the sender, also its timing record
  djBench.lookahead(ms)          sets the lookahead of both decks' outputs (15 to 40 ms) and then resets every reading; not saved
  djBench.sender()               Promise: the sender's path, health, margin, wake lateness and per-deck timing (empty decks with no cartridge)
  key b                          with nothing focused: breaks the sender on purpose (the self-heal drill); djBench.sender() shows the path and state
  djBench.waves(false|true)      the whole waveform feature off (the baseline) or on, with the hand-off timed
  djBench.history(on)            only the deck's delivery history, on both decks (64) or off; use with waves(false)
  djBench.waveReport()           Promise: feed counters (paints, entries, dropped, pool misses, hand-off ms) and the worker's draws`;

/** The press kind a command is timed as, or null for one the bench does not time. */
function pressKindOf(command: DeckCommand): PressKind | null {
  switch (command.kind) {
    case 'play':
    case 'pause':
    case 'stop':
    case 'hand-touch':
    case 'hand-move':
    case 'hand-lift':
      return command.kind;
    case 'hot-cue':
      return 'jump';
    case 'jump':
      return 'play-now';
    case 'speed':
    case 'speed-jump':
    case 'nudge':
      return 'tempo';
    case 'setting':
      return command.setting === SETTING.VOICE_1_MUTE ||
        command.setting === SETTING.VOICE_2_MUTE ||
        command.setting === SETTING.VOICE_3_MUTE
        ? 'mute'
        : 'knob';
    case 'settings':
    case 'flip-lock':
      return 'knob';
    default:
      return null;
  }
}

/** What the bench keeps of one deck. */
interface DeckReading {
  readonly probe: DeliveryProbe;
  readonly presses: PressProbe;
  /** How late each update reached the page after it fell due. */
  readonly lateness: Histogram;
  picture: DeckPicture | null;
  lastArrivalMs: number | null;
  worstGapMs: number;
}

function newReading(): DeckReading {
  return {
    probe: new DeliveryProbe(),
    presses: new PressProbe(),
    lateness: new Histogram(),
    picture: null,
    lastArrivalMs: null,
    worstGapMs: 0,
  };
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Puts `djBench` on the window: a console handle onto each deck's delivery and press readings, built
 * from what the DJ package reports. Bench tooling for finding where delivery jitter comes from —
 * dev builds only, and nothing in the application calls it but the host. Returns the way to take it
 * down again.
 *
 * What each reading now measures:
 * - `lagMs`, `missedWindowPct`, `spacing` and `lagTimeline` come from each deck `update`: the time
 *   it reached the page against its `dueAtMs` (the lookahead added back, since the sink stamps it
 *   that far ahead), and the spacing of the due times the package asked for.
 * - `presses` are the `waitMs` the package gives on each `landed` report, by the command's kind.
 *   Where a controller message caused the press (`PressOrigin`), it counts as `fromController`.
 * - `clock` and `player` come from the picture: its late frames, and the longest gap between two
 *   updates on the page. `timing` is the picture's own `timing`.
 * - `tick.source` is the placement (`'sender'` or `'audio'`); `tick.wake.mixerLateMs` is the page's
 *   update lateness, and the sender's own wake readings are in `sender()`.
 *
 * The package pushes a picture only when something other than `timing`, `output` and `rate`
 * changes, so each deck is asked to `describe` itself on `reset()`, on `report()` and, from the
 * first of those on, every `BENCH_DESCRIBE_EVERY_MS` (a deck that is loading waits for its load).
 * `report()` stays synchronous and returns the latest picture's figures, at most that old.
 */
export function installDeckBench(deps: DeckBenchDeps): () => void {
  const { host, time, loading } = deps;
  const readings: Record<Slot, DeckReading> = { A: newReading(), B: newReading() };
  const fromController = new Set<string>();

  let longTasks = 0;
  let longestTaskMs = 0;
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        longTasks++;
        longestTaskMs = Math.max(longestTaskMs, entry.duration);
      }
    }).observe({ type: 'longtask' });
  } catch {
    // No long-task timing in this browser; the count stays at zero.
  }

  const slotOf = (deck: string): Slot | undefined => DECK_SLOTS.find((slot) => slot === deck);

  const describe = (): void => {
    if (host.placementOf() === null) {
      return;
    }
    for (const slot of DECK_SLOTS) {
      if (!loading(slot)) {
        host.request({ kind: 'describe', deck: slot });
      }
    }
  };

  const onReport = (report: DjReport): void => {
    const slot = slotOf(report.deck);
    if (slot === undefined) {
      return;
    }
    const reading = readings[slot];
    switch (report.kind) {
      case 'update': {
        const nowMs = Number(time.now());
        const lookaheadMs = reading.picture?.output?.lookaheadMs ?? host.outputOf(slot)?.lookaheadMs ?? 0;
        reading.probe.setScheduleAhead(lookaheadMs);
        reading.probe.record(report.dueAtMs + lookaheadMs, nowMs);
        reading.lateness.add(nowMs - report.dueAtMs);
        if (reading.lastArrivalMs !== null) {
          reading.worstGapMs = Math.max(reading.worstGapMs, nowMs - reading.lastArrivalMs);
        }
        reading.lastArrivalMs = nowMs;
        return;
      }
      case 'picture':
        reading.picture = report;
        return;
      case 'landed': {
        const kind = pressKindOf(report.command);
        if (kind === null || report.waitMs === null) {
          return;
        }
        const key = `${slot}:${report.command.kind}:${report.command.pressedAtMs}`;
        const controller = fromController.delete(key);
        reading.presses.landed(kind, report.waitMs, controller);
        return;
      }
      default:
        return;
    }
  };

  const onPress = (command: DeckCommand, controller: boolean): void => {
    if (controller && command.pressedAtMs !== undefined) {
      if (fromController.size > 256) {
        fromController.clear();
      }
      fromController.add(`${command.deck}:${command.kind}:${command.pressedAtMs}`);
    }
  };

  const stopReports = host.onReport(onReport);
  const stopPresses = host.onPress(onPress);
  let describeTimer: ReturnType<typeof setInterval> | null = null;
  /** Starts keeping the pictures fresh the first time a bench command is used; a page whose bench
   *  nobody reads is not asked for pictures it does not need. */
  const inUse = (): void => {
    describeTimer ??= setInterval(describe, BENCH_DESCRIBE_EVERY_MS);
  };

  const reset = (): void => {
    inUse();
    for (const reading of Object.values(readings)) {
      reading.probe.reset();
      reading.presses.reset();
      reading.lateness.reset();
      reading.lastArrivalMs = null;
      reading.worstGapMs = 0;
    }
    longTasks = 0;
    longestTaskMs = 0;
    describe();
  };

  const bench = {
    help(): void {
      // eslint-disable-next-line no-console -- the bench is a console tool; printing is its output
      console.log(HELP);
    },

    report(): unknown {
      inUse();
      describe();
      const result = {
        devMode: isDevMode(),
        reduxDevtools: '__REDUX_DEVTOOLS_EXTENSION__' in window,
        longTasks: { count: longTasks, longestMs: Math.round(longestTaskMs) },
        decks: Object.fromEntries(
          DECK_SLOTS.map((slot) => {
            const reading = readings[slot];
            const { picture } = reading;
            const summary = reading.probe.summarize(
              picture?.rate === null || picture === null
                ? 0
                : picture.rate.nominalIntervalUs / 1000
            );
            if (summary.frames === 0) {
              return [slot, null] as const;
            }
            const timing = picture?.timing ?? null;
            return [
              slot,
              {
                scheduleAheadMs: picture?.output?.lookaheadMs ?? host.outputOf(slot)?.lookaheadMs ?? 0,
                ...summary,
                presses: reading.presses.read(),
                tick: {
                  source: host.placementOf() === 'sender' ? 'sender' : 'audio',
                  wake: {
                    wakes: 0,
                    early: 0,
                    guardRearms: 0,
                    senderLateMs: { count: 0, p50: 0, p99: 0, max: 0 },
                    mixerLateMs: {
                      count: reading.lateness.count,
                      p50: round(reading.lateness.percentile(0.5)),
                      p99: round(reading.lateness.percentile(0.99)),
                      max: round(reading.lateness.max),
                    },
                  },
                },
                clock: {
                  jitterMs: 0,
                  worstGapMs: round(reading.worstGapMs),
                  lateCallbacks: timing?.lateFrames ?? 0,
                },
                player: {
                  lateFrames: timing?.lateFrames ?? 0,
                  meanLagMs: round(reading.lateness.count === 0 ? 0 : reading.lateness.percentile(0.5)),
                  worstLagMs: round(timing?.worstLateMs ?? 0),
                },
                timing,
              },
            ] as const;
          }).filter(([, deck]) => deck !== null)
        ),
      };
      // eslint-disable-next-line no-console -- the bench is a console tool; printing is its output
      console.log(JSON.stringify(result, null, 2));
      return result;
    },

    lagTimeline(): Record<Slot, LagTimelineRow[]> {
      inUse();
      const result = Object.fromEntries(
        DECK_SLOTS.map((slot) => [slot, readings[slot].probe.lagTimeline()] as const)
      ) as Record<Slot, LagTimelineRow[]>;
      // eslint-disable-next-line no-console -- the bench is a console tool; printing is its output
      console.log(JSON.stringify(result, null, 2));
      return result;
    },

    reset,

    lookahead(ms: number): number[] {
      host.tryLookahead(ms);
      const effective = DECK_SLOTS.map(() => clampLookaheadMs(ms));
      reset();
      return effective;
    },
  };

  const handle = globalThis as { djBench?: typeof bench };
  handle.djBench = bench;

  return () => {
    if (describeTimer !== null) {
      clearInterval(describeTimer);
    }
    stopReports();
    stopPresses();
    if (handle.djBench === bench) {
      delete handle.djBench;
    }
  };
}
