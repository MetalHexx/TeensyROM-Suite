import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SETTING } from '@sidablist/dj';
import type { DeckEvent, DeckPicture, DeckUpdate } from '@sidablist/dj';
import { logWarn } from '@teensyrom-nx/utils';
import { DjStore, EMPTY_DECK_LOOPS, type DeckLoopMarker } from '../dj-store';
import { DeckReports } from './deck-reports';

vi.mock('@teensyrom-nx/utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@teensyrom-nx/utils')>();
  return { ...actual, logWarn: vi.fn(), logError: vi.fn(), logInfo: vi.fn() };
});

function picture(patch: Partial<DeckPicture> = {}): DeckPicture {
  return {
    kind: 'picture',
    deck: 'A',
    transport: 'playing',
    tune: { tune: 'hash', subtune: 2, subtuneCount: 4, lengthFrames: 3000, recordReady: true },
    tempo: { speed: 1, nudge: 0, jump: 0, effective: 1 },
    repeat: true,
    loop: null,
    queued: null,
    waiting: null,
    pendingBounds: null,
    liveLoop: null,
    liveLoopSize: null,
    slip: { on: true, departed: false },
    hand: 'up',
    settingsInPlay: 'main',
    settings: { main: [], loop: null },
    readyFrames: [],
    grid: null,
    rate: { exactCallsPerFrame: 1, nominalIntervalUs: 20000 },
    output: null,
    timing: {
      framesDelivered: 0,
      lateFrames: 0,
      worstLateMs: 0,
      rewinds: 0,
      rewoundFrames: 0,
      lastRewindMs: 0,
      worstRewindMs: 0,
      ringShort: 0,
      frontierLandings: 0,
    },
    error: null,
    ...patch,
  };
}

function marker(id: string, start: number, end: number | null): DeckLoopMarker {
  return {
    id,
    name: null,
    start: { frame: start, offsetFrames: 0 },
    end: end === null ? null : { frame: end, offsetFrames: 0 },
    voices: [],
    ready: true,
    settings: null,
    ownSettings: false,
    wraps: false,
  };
}

describe('DeckReports', () => {
  let reports: DeckReports;
  let store: InstanceType<typeof DjStore>;

  beforeEach(() => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [DeckReports, DjStore] });
    reports = TestBed.inject(DeckReports);
    store = TestBed.inject(DjStore);
    vi.mocked(logWarn).mockClear();
  });

  describe('a picture', () => {
    it('lands the transport, the tune facts, the tempo, slip, the grid and the play-call interval', () => {
      reports.apply(
        picture({
          transport: 'paused',
          tempo: { speed: 1.1, nudge: -0.02, jump: 0.1, effective: 1.18 },
          slip: { on: false, departed: false },
          grid: { beatFrames: 12, beatOneFrame: 3 },
        })
      );

      const deck = store.decks().A;
      expect(deck).toMatchObject({
        status: 'paused',
        subtune: 2,
        subtuneCount: 4,
        lengthFrames: 3000,
        speed: 1.18,
        nudging: true,
        nudgeHeld: { up: false, down: true },
        slip: false,
        playCallIntervalUs: 20000,
      });
      expect(deck.faderSpeed).toBeCloseTo(1.2);
      expect(deck.beatGrid).toMatchObject({ beatFrames: 12, beatOneFrame: 3 });
    });

    it('reads the latched mutes from the settings in play, and the hand from where it is', () => {
      reports.apply(
        picture({
          hand: 'down',
          settings: { main: [{ setting: SETTING.VOICE_2_MUTE, value: 1 }], loop: null },
        })
      );

      expect(store.decks().A.voices.map((voice) => voice.muted)).toEqual([false, true, false]);
      expect(store.decks().A).toMatchObject({ handHeld: true, varispeed: true });
    });

    it('shows a failed deck with the error the package gives', () => {
      reports.apply(picture({ transport: 'failed', error: 'bad tune' }));

      expect(store.decks().A).toMatchObject({ status: 'failed', error: 'bad tune' });
    });

    it('names the marker whose bounds the running loop and the waiting jump have', () => {
      store.setDeckLoops({
        slot: 'A',
        loops: {
          ...EMPTY_DECK_LOOPS,
          markers: [marker('one', 100, 200), marker('two', 400, 500.5), marker('cue', 900, null)],
        },
      });

      reports.apply(
        picture({
          loop: { startFrame: 400, endFrame: 500.5, wraps: false, live: false },
          waiting: { startFrame: 900, endFrame: null },
          settingsInPlay: 'loop',
        })
      );

      expect(store.loops().A).toMatchObject({
        runningId: 'two',
        queuedId: 'cue',
        settingsInPlayId: 'two',
        runningBounds: { start: 400, end: 500.5 },
        live: null,
      });
    });

    it('lands a live loop apart from the marker loops', () => {
      reports.apply(
        picture({
          loop: { startFrame: 64, endFrame: 128, wraps: false, live: true },
          liveLoop: { lengthFrames: 64, pendingEndFrame: 96, overLoop: false },
        })
      );

      expect(store.loops().A.live).toEqual({ startFrame: 64, endFrame: 128, pendingEndFrame: 96 });
      expect(store.loops().A.runningBounds).toBeNull();
    });
  });

  describe('a load the deck is waiting on', () => {
    beforeEach(() => {
      store.setDeckStatus({ slot: 'A', status: 'loading' });
      reports.loadStarted('A');
    });

    it('keeps the deck loading while pictures of the old tune arrive, and lands the latest on loaded', () => {
      reports.loadSent('A', 'hash', 2);
      reports.apply(picture({ transport: 'stopped' }));
      reports.apply(picture({ transport: 'playing' }));
      expect(store.decks().A.status).toBe('loading');

      reports.apply({
        kind: 'loaded',
        deck: 'A',
        tune: 'hash',
        subtune: 2,
        subtuneCount: 4,
        frame: 0,
      });

      expect(store.decks().A.status).toBe('playing');
      expect(store.decks().A.busy).toBe(false);
    });

    it('ignores a loaded or failed event of a load that was overtaken', () => {
      reports.loadSent('A', 'newer', 1);

      reports.apply({
        kind: 'loaded',
        deck: 'A',
        tune: 'older',
        subtune: 1,
        subtuneCount: 1,
        frame: 0,
      });
      reports.apply({ kind: 'load-failed', deck: 'A', tune: 'older', reason: 'gone' });

      expect(store.decks().A.status).toBe('loading');
    });

    it('shows the load failed when the package says so', () => {
      reports.loadSent('A', 'hash', 1);

      reports.apply({ kind: 'load-failed', deck: 'A', tune: 'hash', reason: 'bad header' });

      expect(store.decks().A).toMatchObject({ status: 'failed', error: 'bad header', busy: false });
    });

    it('keeps a deck whose host half failed at failed, whatever pictures follow', () => {
      reports.loadFailed('A', 'fetch failed');

      reports.apply(picture({ transport: 'stopped' }));

      expect(store.decks().A).toMatchObject({ status: 'failed', error: 'fetch failed' });
    });
  });

  describe('events', () => {
    it('samples the playhead where a seek or a jump landed it', () => {
      const landed: DeckEvent = {
        kind: 'landed',
        deck: 'A',
        command: { kind: 'seek', deck: 'A', frame: 700 },
        fixed: { at: 'frame', frame: 10 },
        frame: 10,
        waitMs: 2,
      };
      reports.apply(landed);
      expect(store.positions().A).toBe(700);

      reports.apply({
        kind: 'jump-landed',
        deck: 'A',
        frame: 12,
        via: 'ready',
        startFrame: 320,
        endFrame: null,
      });
      expect(store.positions().A).toBe(320);
    });

    it('samples the playhead from the latest update when a hand lets go of a paused deck', () => {
      reports.apply(picture({ transport: 'paused', hand: 'down' }));
      reports.apply({
        kind: 'update',
        deck: 'A',
        streamFrame: 9,
        dueAtMs: 10,
        intervalUs: 20000,
        position: 640,
        lapProgress: null,
        slipPosition: null,
      });
      expect(store.positions().A).not.toBe(640);

      reports.apply(picture({ transport: 'paused', hand: 'up' }));

      expect(store.positions().A).toBe(640);
    });

    it('logs a settings change that was dropped', () => {
      reports.apply({
        kind: 'landed',
        deck: 'A',
        command: { kind: 'settings', deck: 'A', settingsIn: 'loop', changes: [] },
        fixed: { at: 'frame', frame: 1 },
        frame: 1,
        waitMs: null,
        dropped: true,
      });

      expect(logWarn).toHaveBeenCalledWith(expect.stringContaining('dropped'));
    });

    it('shows a grid the package fitted from taps as tapped', () => {
      reports.apply({
        kind: 'grid-fitted',
        deck: 'A',
        frame: 100,
        grid: { beatFrames: 25, beatOneFrame: 4 },
        taps: 5,
      });

      expect(store.decks().A.beatGrid).toMatchObject({ beatFrames: 25, source: 'tap' });
    });
  });

  describe('updates', () => {
    it('keeps one object per deck, written in place', () => {
      const update = (streamFrame: number, position: number): DeckUpdate => ({
        kind: 'update',
        deck: 'A',
        streamFrame,
        dueAtMs: 10,
        intervalUs: 20000,
        position,
        lapProgress: null,
        slipPosition: null,
      });

      reports.apply(update(1, 1));
      const first = reports.latestUpdate('A');
      reports.apply(update(2, 2.5));

      expect(reports.latestUpdate('A')).toBe(first);
      expect(first).toMatchObject({ streamFrame: 2, position: 2.5 });
    });

    it('leaves a deck the package does not know of alone', () => {
      reports.apply(picture({ deck: 'Z' }));

      expect(store.decks().A.status).toBe('empty');
    });
  });
});
