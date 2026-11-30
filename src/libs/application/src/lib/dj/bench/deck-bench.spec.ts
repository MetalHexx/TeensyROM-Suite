import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { milliseconds } from '@sidablist/core';
import { SETTING } from '@sidablist/dj';
import type { DeckCommand, DeckPicture, DjReport } from '@sidablist/dj';
import { BENCH_DESCRIBE_EVERY_MS, installDeckBench } from './deck-bench';
import { PressOrigin } from './press-origin';
import { FakeDeckHost } from '../testing/fake-deck-host';

interface DeckReading {
  timing: { lateFrames: number };
  tick: { source: string };
  presses: {
    byKind: Record<string, { count: number; max: number }>;
    all: { count: number };
    fromController: number;
  };
}

interface Reading {
  decks: Record<string, DeckReading>;
  longTasks: unknown;
  devMode: boolean;
}

interface BenchHandle {
  report(): Reading;
  reset(): void;
  lagTimeline(): Record<string, { atS: number; frames: number }[]>;
  lookahead(ms: number): number[];
  help(): void;
}

const timing = {
  framesDelivered: 500,
  lateFrames: 3,
  worstLateMs: 7.5,
  rewinds: 2,
  rewoundFrames: 40,
  lastRewindMs: 4.2,
  worstRewindMs: 9.1,
  ringShort: 0,
  frontierLandings: 0,
};

function picture(): DeckPicture {
  return {
    kind: 'picture',
    deck: 'A',
    rate: { exactCallsPerFrame: 1, nominalIntervalUs: 20_000 },
    output: { lookaheadMs: 15, heldFrames: 0, ringSlots: 8, ringBytes: 0 },
    timing,
  } as unknown as DeckPicture;
}

describe('djBench', () => {
  let host: FakeDeckHost;
  let nowMs: number;
  let uninstall: () => void;
  let loading: Record<string, boolean>;
  let origin: PressOrigin;

  const bench = (): BenchHandle => (globalThis as unknown as { djBench: BenchHandle }).djBench;
  const describes = (): number => host.requests.filter((r) => r.kind === 'describe').length;

  /** `count` updates of deck A, due 20 ms apart, each reaching the page `lateMs` after it was due. */
  function updates(count: number, lateMs: number, from = 0): void {
    for (let i = from; i < from + count; i++) {
      const dueAtMs = 1000 + i * 20;
      nowMs = dueAtMs + lateMs;
      host.emit({
        kind: 'update',
        deck: 'A',
        streamFrame: i,
        dueAtMs,
        intervalUs: 20_000,
        position: i,
        lapProgress: null,
        slipPosition: null,
      });
    }
  }

  function landed(command: DeckCommand, waitMs: number | null): DjReport {
    return {
      kind: 'landed',
      deck: command.deck,
      command,
      fixed: { at: 'frame', frame: 1 },
      frame: 1,
      waitMs,
    } as DjReport;
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    origin = new PressOrigin();
    host = new FakeDeckHost(undefined, origin);
    nowMs = 0;
    loading = {};
    uninstall = installDeckBench({
      host: host as never,
      time: { now: () => milliseconds(nowMs) },
      loading: (slot) => loading[slot] === true,
    });
  });

  afterEach(() => {
    uninstall();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('puts the handle on the window and takes it off again', () => {
    expect(Object.keys(bench())).toEqual(
      expect.arrayContaining(['help', 'report', 'lagTimeline', 'reset', 'lookahead'])
    );

    uninstall();
    expect((globalThis as { djBench?: unknown }).djBench).toBeUndefined();
    uninstall = installDeckBench({
      host: host as never,
      time: { now: () => milliseconds(nowMs) },
      loading: () => false,
    });
  });

  describe('report', () => {
    beforeEach(() => {
      host.emit(picture());
      updates(60, 3);
    });

    it('leaves a deck out until it has delivered frames', () => {
      expect(Object.keys(bench().report().decks)).toEqual(['A']);
    });

    it('carries the readings the scripted baseline reads', () => {
      const deck = bench().report().decks['A'];

      expect(deck).toMatchObject({
        frames: 60,
        intervalMs: 20,
        scheduleAheadMs: 15,
        lagMs: { p99: expect.closeTo(3, 0), max: expect.closeTo(3, 0) },
        missedWindowPct: expect.any(Number),
        spacing: { collapsedPct: expect.any(Number), onGridPct: expect.any(Number) },
        clock: { lateCallbacks: 3, worstGapMs: expect.closeTo(20, 0) },
        player: { lateFrames: 3 },
        tick: {
          source: 'audio',
          wake: {
            guardRearms: 0,
            early: 0,
            senderLateMs: { p99: 0 },
            mixerLateMs: { p99: expect.closeTo(3, 0), max: expect.closeTo(3, 0) },
          },
        },
        presses: { byKind: {}, noFrame: 0, superseded: 0, fromController: 0 },
      });
    });

    it('carries the picture’s timing for the rewind measurement', () => {
      expect(bench().report().decks['A'].timing).toEqual(timing);
    });

    it('names the sender as the tick source once the decks run there', () => {
      host.placementOf = () => 'sender';

      expect(bench().report().decks['A'].tick.source).toBe('sender');
    });

    it('keeps the long-task count and the dev mode flag', () => {
      const reading = bench().report();

      expect(reading.longTasks).toEqual({ count: 0, longestMs: 0 });
      expect(reading.devMode).toBe(true);
    });

    it('times the presses the package landed, by the command’s kind', () => {
      const mute: DeckCommand = {
        kind: 'setting',
        deck: 'A',
        setting: SETTING.VOICE_2_MUTE,
        value: 1,
        pressedAtMs: 5,
      };
      host.press({ kind: 'play', deck: 'A', pressedAtMs: 1 });
      host.emit(landed({ kind: 'play', deck: 'A', pressedAtMs: 1 }, 10));
      host.emit(landed(mute, 20));
      host.emit(landed({ kind: 'hot-cue', deck: 'A', target: { startFrame: 0, endFrame: null } }, 30));
      host.emit(landed({ kind: 'jump', deck: 'A', target: { startFrame: 0, endFrame: null } }, 40));
      host.emit(landed({ kind: 'speed', deck: 'A', value: 1.1 }, 50));
      host.emit(landed({ kind: 'play', deck: 'A' }, null));

      const { byKind, all } = bench().report().decks['A'].presses;

      expect(Object.keys(byKind).sort()).toEqual(['jump', 'mute', 'play', 'play-now', 'tempo']);
      expect(byKind['play']).toMatchObject({ count: 1, max: 10 });
      expect(byKind['tempo']).toMatchObject({ count: 1, max: 50 });
      expect(all.count).toBe(5);
    });

    it('counts a press as from a controller when the press origin bracket was open', () => {
      vi.advanceTimersByTime(10);
      origin.begin(1);
      host.press({ kind: 'pause', deck: 'A' });
      origin.end();
      host.press({ kind: 'pause', deck: 'A' });
      host.presses.forEach((press) => host.emit(landed(press, 8)));

      const { presses } = bench().report().decks['A'];

      expect(presses.fromController).toBe(1);
      expect(presses.byKind['pause'].count).toBe(2);
    });
  });

  describe('keeping the readings fresh', () => {
    it('asks every deck for its picture on report and on reset', () => {
      bench().report();
      expect(describes()).toBe(2);

      bench().reset();
      expect(describes()).toBe(4);
    });

    it('asks again every 250 ms once the bench has been used, and not before', () => {
      vi.advanceTimersByTime(BENCH_DESCRIBE_EVERY_MS * 3);
      expect(describes()).toBe(0);

      bench().report();
      host.requests.length = 0;
      vi.advanceTimersByTime(BENCH_DESCRIBE_EVERY_MS * 2);

      expect(describes()).toBe(4);
    });

    it('leaves a deck that is loading alone, since its picture would only be held', () => {
      loading['A'] = true;

      bench().report();

      expect(host.requests).toEqual([{ kind: 'describe', deck: 'B' }]);
    });

    it('returns the latest picture’s figures without waiting for the answer', () => {
      host.emit(picture());
      updates(10, 1);
      host.emit({ ...picture(), timing: { ...timing, lateFrames: 9 } } as DeckPicture);

      expect(bench().report().decks['A'].timing.lateFrames).toBe(9);
    });
  });

  describe('reset', () => {
    it('clears the lateness, the frames and the presses', () => {
      host.emit(picture());
      updates(20, 2);
      host.emit(landed({ kind: 'stop', deck: 'A' }, 5));

      bench().reset();

      expect(bench().report().decks).toEqual({});
      expect(bench().lagTimeline()['A']).toEqual([]);
    });
  });

  describe('lookahead', () => {
    it('tries the value through the host, held to the allowed range, and resets', () => {
      host.tryLookahead = vi.fn();
      host.emit(picture());
      updates(5, 1);

      const effective = bench().lookahead(100);

      expect(host.tryLookahead).toHaveBeenCalledWith(100);
      expect(effective).toEqual([40, 40]);
      expect(bench().report().decks).toEqual({});
    });
  });

  it('tells what each command does', () => {
    bench().help();

    expect(vi.mocked(console.log).mock.calls.at(-1)?.[0]).toContain('djBench.report()');
  });
});
