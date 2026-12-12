import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { SETTING } from '@sidablist/dj';
import type { DeckPicture, DeckUpdate } from '@sidablist/dj';
import type { Playable, TuneReference } from '@sidablist/tunes';
import { StorageType } from '@teensyrom-nx/domain';
import { HOME_DECK_PANEL, MAX_LIVE_LOOP_BEATS } from './dj-store';
import { LIVE_PAINT_CLOCK } from './live-paint-clock';
import { encodeRowSettings } from './loops/row-settings-codec';
import {
  EMPTY_SETTINGS,
  setUpMappingHarness,
  type MappingHarness,
} from './mapping/testing/mapping-harness';
import { PlayheadPainter } from './playhead-painter';
import { DjSets } from './sets/dj-sets';
import { SidPanelPainter } from './sid-panel-painter';
import { SidWaveFeed } from './sid-wave-feed';
import type { LoadSource } from './load-source';
import type { Slot } from './slot';

vi.mock('@teensyrom-nx/utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@teensyrom-nx/utils')>();
  return { ...actual, logWarn: vi.fn(), logError: vi.fn() };
});

const SOURCE: LoadSource = {
  deviceId: '1111',
  storageType: StorageType.Sd,
  path: '/music/new.sid',
  fileName: 'new.sid',
};

function reference(sidHash: string): TuneReference {
  return {
    identity: { sidHash, subtune: 1 },
    title: sidHash,
    author: 'Author',
    released: '2024',
    subtuneCount: 3,
    byteLength: 10,
  };
}

const playableOf = (tune: TuneReference): Playable => ({ reference: tune }) as unknown as Playable;

describe('DeckService', () => {
  let h: MappingHarness;
  let sets: DjSets;

  beforeEach(() => {
    TestBed.resetTestingModule();
    h = setUpMappingHarness();
    sets = TestBed.inject(DjSets);
  });

  /** A deck that holds row `index` of the current set, at `status`, with a tune of it loaded. */
  function holdRow(index: number, status: 'playing' | 'paused' | 'stopped' = 'playing'): void {
    h.seedSetRows(3);
    const holding = sets.holdingFor('set-1', `row-${index}`);
    if (holding === null) {
      throw new Error('no such row');
    }
    sets.hold('A', holding);
    h.djStore.setDeckLoaded({ slot: 'A', reference: reference(`hash-${index}`) });
    h.djStore.setDeckStatus({ slot: 'A', status });
  }

  describe('the transport', () => {
    it('plays a paused or stopped deck, and pauses a playing one', async () => {
      h.makeShapeable('A');
      await h.deckService.togglePlayPause('A');
      expect(h.host.play).toHaveBeenCalledWith('A');

      h.djStore.setDeckStatus({ slot: 'A', status: 'playing' });
      await h.deckService.togglePlayPause('A');
      expect(h.host.pause).toHaveBeenCalledWith('A');
    });

    it('does nothing to a deck that is busy or has nothing loaded', async () => {
      await h.deckService.togglePlayPause('B');
      h.djStore.setDeckStatus({ slot: 'A', status: 'paused' });
      h.djStore.setDeckBusy({ slot: 'A', busy: true });
      await h.deckService.togglePlayPause('A');
      h.deckService.stop('A');
      await h.deckService.seek('A', 50);

      expect(h.host.play).not.toHaveBeenCalled();
      expect(h.host.pause).not.toHaveBeenCalled();
      expect(h.host.stop).not.toHaveBeenCalled();
      expect(h.host.seekAndLand).not.toHaveBeenCalled();
    });

    it('stops a playing or paused deck only', () => {
      h.djStore.setDeckStatus({ slot: 'A', status: 'stopped' });
      h.deckService.stop('A');
      expect(h.host.stop).not.toHaveBeenCalled();

      h.djStore.setDeckStatus({ slot: 'A', status: 'paused' });
      h.deckService.stop('A');
      expect(h.host.stop).toHaveBeenCalledWith('A');
    });

    it('seeks a settled deck by a percent of the tune', async () => {
      h.makeShapeable('A');

      await h.deckService.seek('A', 30);

      expect(h.host.seekAndLand).toHaveBeenCalledWith('A', 30);
    });

    it('settles a seek only once the host says the playhead has landed', async () => {
      h.makeShapeable('A');
      let land: () => void = () => undefined;
      h.host.seekAndLand.mockImplementationOnce(
        () => new Promise<void>((resolve) => (land = resolve))
      );
      let settled = false;

      const seeking = h.deckService.seek('A', 30).then(() => (settled = true));
      await Promise.resolve();
      expect(settled).toBe(false);

      land();
      await seeking;
      expect(settled).toBe(true);
    });

    it('reads the playhead from the deck’s latest update, else the store’s sample', () => {
      h.djStore.setDeckStructure({
        slot: 'A',
        structure: { loopStartFrame: null, loopPeriodFrames: null, endedAtFrame: null },
        lengthFrames: 400,
      });
      h.djStore.samplePosition({ slot: 'A', positionFrames: 100 });
      expect(h.deckService.playheadPercent('A')).toBe(25);

      h.host.updates.A = { position: 300 } as DeckUpdate;
      expect(h.deckService.playheadPercent('A')).toBe(75);
    });

    it('says the record is ready once the deck’s picture says so', () => {
      expect(h.deckService.recordReady('A')).toBe(false);

      h.host.emit({
        kind: 'picture',
        deck: 'A',
        tune: { recordReady: true },
        settings: { main: [], loop: null },
        settingsInPlay: 'main',
        hand: 'up',
      } as unknown as DeckPicture);
      expect(h.deckService.recordReady('A')).toBe(true);
      expect(h.deckService.recordReady('B')).toBe(false);
    });

    it('shows a cartridge its deck’s name', () => {
      h.deckService.identify('B');

      expect(h.host.identify).toHaveBeenCalledWith('B');
    });
  });

  describe('loading a row', () => {
    it('puts the deck on the row first and hands the host the tune it last played', async () => {
      h.seedSetRows(2);

      await h.deckService.loadRow('A', 'set-1', 'row-1');

      expect(h.host.tuneLoads).toHaveLength(1);
      expect(h.host.tuneLoads[0]).toMatchObject({
        slot: 'A',
        identity: { sidHash: 'hash-1', subtune: 1 },
        source: null,
      });
      expect(h.djStore.sets.holdings().A).toMatchObject({ setId: 'set-1', rowId: 'row-1' });
    });

    it('refuses a row that is not open, and a set with no such row', async () => {
      h.seedSetRows(1);

      await h.deckService.loadRow('A', 'set-1', 'missing');
      await h.deckService.loadSetRow('A', 'missing');

      expect(h.host.tuneLoads).toEqual([]);
    });

    it('loads the selected row, and the row before and after the one a deck holds', async () => {
      h.seedSetRows(3, 2);
      await h.deckService.loadSelected('A');
      expect(h.host.tuneLoads.at(-1)?.identity.sidHash).toBe('hash-2');

      holdRow(1);
      await h.deckService.nextRow('A');
      expect(h.host.tuneLoads.at(-1)?.identity.sidHash).toBe('hash-2');
      await h.deckService.previousRow('A');
      expect(h.host.tuneLoads.at(-1)?.identity.sidHash).toBe('hash-1');
    });

    it('does not step off either end of the set', async () => {
      holdRow(0);
      await h.deckService.previousRow('A');
      expect(h.host.tuneLoads).toEqual([]);

      h.djStore.setDeckHolding({ slot: 'A', holding: sets.holdingFor('set-1', 'row-2') });
      await h.deckService.nextRow('A');
      expect(h.host.tuneLoads).toEqual([]);
    });

    it('lands what the row kept in the store before the host sends the tune', async () => {
      h.seedSetRows(2);
      const holding = sets.holdingFor('set-1', 'row-1');
      if (holding === null) {
        throw new Error('no such row');
      }
      sets.saveSubtuneSettings(
        holding,
        encodeRowSettings({
          mixer: { panel: { ...HOME_DECK_PANEL, cutoff: 40 }, mutes: [false, true, false] },
          speed: 1.25,
        })
      );

      await h.deckService.loadRow('A', 'set-1', 'row-1');

      const deck = h.djStore.decks().A;
      expect(h.djStore.panel().A.cutoff).toBe(40);
      expect(deck.voices.map((voice) => voice.muted)).toEqual([false, true, false]);
      expect(deck.faderSpeed).toBe(1.25);
    });

    it('marks the row available and attaches its markers just before the tune is sent', async () => {
      h.seedSetRows(2);
      h.djStore.setRowPrep({ rowId: 'row-1', prep: { phase: 'unavailable', reason: 'gone' } });
      await h.deckService.loadRow('A', 'set-1', 'row-1');

      await h.host.tuneLoads[0].hooks.beforeSend?.(playableOf(reference('hash-1')));

      expect(h.djStore.sets.prep()['row-1']).toBeUndefined();
      expect(h.host.pressesOf('targets')).toEqual([
        expect.objectContaining({ deck: 'A', frames: [] }),
      ]);
    });

    it('marks the row unavailable when the host could not bring its tune back', async () => {
      h.seedSetRows(2);
      await h.deckService.loadRow('A', 'set-1', 'row-1');

      h.host.tuneLoads[0].hooks.onUnavailable?.('new.sid is not cached');

      expect(h.djStore.sets.prep()['row-1']).toEqual({
        phase: 'unavailable',
        reason: 'new.sid is not cached',
      });
    });
  });

  describe('a SID dropped from the listing', () => {
    it('joins the current set once the host knows the file, and plays the row’s own subtune', async () => {
      h.seedSetRows(1);
      await h.deckService.load('A', SOURCE);
      expect(h.host.loads).toHaveLength(1);

      const chosen = await h.host.loads[0].hooks.chooseTune?.(reference('hash-new'));

      const held = h.djStore.sets.holdings().A;
      expect(held?.sidHash).toBe('hash-new');
      expect(chosen).toEqual({ sidHash: 'hash-new', subtune: 1 });
      const current = h.djStore.sets.open()[h.djStore.sets.currentSetId() ?? ''];
      expect(current.rows.map((row) => row.tune.sidHash)).toContain('hash-new');
    });

    it('takes no row when a newer load overtook it while it was joining', async () => {
      h.seedSetRows(1);
      const first = h.deckService.load('A', SOURCE);
      await first;
      const overtaken = h.host.loads[0].hooks.chooseTune?.(reference('hash-new'));
      await h.deckService.load('A', { ...SOURCE, path: '/music/other.sid' });

      const chosen = await overtaken;

      expect(chosen).toEqual({ sidHash: 'hash-new', subtune: 1 });
      expect(h.djStore.sets.holdings().A).toBeNull();
    });
  });

  describe('a subtune switch', () => {
    it('is refused while the deck is busy, holds no row, or has nothing loaded', async () => {
      await h.deckService.selectSubtune('A', 2);
      h.makeShapeable('A');
      await h.deckService.selectSubtune('A', 2);
      h.djStore.setDeckBusy({ slot: 'A', busy: true });
      holdRow(0);
      await h.deckService.selectSubtune('A', 2);

      expect(h.host.subtunes).toEqual([]);
    });

    it('records the subtune as the row’s last and has the host switch to it, held to the tune’s range', async () => {
      holdRow(0, 'paused');
      h.djStore.setDeckLoaded({ slot: 'A', reference: reference('hash-0') });

      await h.deckService.nextSubtune('A');
      await h.deckService.selectSubtune('A', 99);

      expect(h.host.subtunes.map((entry) => entry.subtune)).toEqual([2, 3]);
    });
  });

  describe('the rest of the commands', () => {
    it('sends the speed fader and a nudge to the deck as commands', () => {
      h.makeShapeable('A');

      h.deckService.setSpeed('A', 1.2);
      h.deckService.setNudge('A', 'up', true, 0.05);
      h.deckService.setNudge('A', 'up', false);

      expect(h.host.pressesOf('speed')).toEqual([
        expect.objectContaining({ deck: 'A', value: expect.closeTo(1.2) }),
      ]);
      expect(h.host.pressesOf('nudge').map((press) => press.amount)).toEqual([0.05, 0]);
    });

    it('sends a voice mute as the voice’s setting, and refuses it on a deck with no tune', () => {
      h.deckService.setVoiceMuted('B', 0, true);
      expect(h.host.presses).toEqual([]);

      h.makeShapeable('A');
      h.deckService.setVoiceMuted('A', 1, true);

      expect(h.host.pressesOf('setting')).toEqual([
        expect.objectContaining({ setting: SETTING.VOICE_2_MUTE, value: 1 }),
      ]);
    });

    it('saves slip with the controller settings and sends it', () => {
      const scheduleSave = vi.spyOn(h.persistence, 'scheduleSave');

      h.deckService.setSlip('A', false);

      expect(h.djStore.decks().A.slip).toBe(false);
      expect(scheduleSave).toHaveBeenCalled();
      expect(h.host.pressesOf('slip')).toEqual([expect.objectContaining({ deck: 'A', on: false })]);
    });

    it('keeps the live loop size at most the most a loop may be, and saves it', () => {
      const scheduleSave = vi.spyOn(h.persistence, 'scheduleSave');

      h.deckService.setLiveLoopBeats('A', 1000);

      expect(h.djStore.decks().A.liveLoopBeats).toBeLessThanOrEqual(MAX_LIVE_LOOP_BEATS);
      expect(scheduleSave).toHaveBeenCalled();
    });

    it('seeds slip and the live loop size from the saved settings, writing nothing back', async () => {
      TestBed.resetTestingModule();
      h = setUpMappingHarness({
        controllers: [],
        mappings: [],
        deckBindings: [],
        deckSettings: [{ slot: 'B', slip: false, liveLoopBeats: 8 }],
        send: { lookaheadMs: 15, senderEnabled: true },
      });

      await h.deckService.hydrate();

      expect(h.djStore.decks().B.slip).toBe(false);
      expect(h.djStore.decks().B.liveLoopBeats).toBe(8);
      expect(h.djStore.decks().A.slip).toBe(true);
      expect(h.repository.save).not.toHaveBeenCalled();
    });

    it('hands a binding to the bindings and a hand to the host’s hand', () => {
      h.deckService.bindDevice('A', '1111');

      expect(h.deckService.hand('A')).toBe(h.deckService.hand('A'));
      expect(h.deckService.hand('A')).not.toBe(h.deckService.hand('B'));
    });
  });
});

describe('DeckService paint loop', () => {
  let h: MappingHarness;
  let pending: Map<number, FrameRequestCallback>;
  let nextFrameId: number;
  let loopNowMs: number;
  let hidden = false;
  let panelSpy: MockInstance<SidPanelPainter['paint']>;
  let playheadSpy: MockInstance<PlayheadPainter['paint']>;
  let waveSpy: MockInstance<SidWaveFeed['paint']>;

  const paintsOf = (spy: MockInstance<(slot: Slot) => void>, slot: Slot): number =>
    spy.mock.calls.filter(([painted]) => painted === slot).length;

  function setPosition(slot: Slot, position: number, slipPosition: number | null = null): void {
    h.host.updates[slot] = {
      kind: 'update',
      deck: slot,
      streamFrame: 0,
      dueAtMs: 0,
      intervalUs: 20000,
      position,
      lapProgress: null,
      slipPosition,
    };
  }

  function putOn(slot: Slot, status: 'playing' | 'paused'): void {
    h.makeShapeable(slot);
    h.djStore.setDeckStatus({ slot, status });
    TestBed.flushEffects();
  }

  /** The time of the `n`th frame of a 60 Hz display. */
  const frameAt = (n: number): number => 1000 + (n * 1000) / 60;

  /** Runs the callbacks that are due now as the `n`th frame of a 60 Hz display, with the loop's
   *  clock at that frame's time; any a callback schedules wait for the next call. */
  function runFrame(n = 0): void {
    loopNowMs = frameAt(n);
    const due = [...pending.values()];
    pending.clear();
    for (const callback of due) {
      callback(frameAt(n));
    }
  }

  function setHidden(value: boolean): void {
    hidden = value;
    document.dispatchEvent(new Event('visibilitychange'));
  }

  /** Lets the loop's sleep between frames run out, so it asks for its next frame. */
  const wake = (): void => void vi.runOnlyPendingTimers();

  beforeEach(() => {
    TestBed.resetTestingModule();
    pending = new Map();
    nextFrameId = 1;
    loopNowMs = 0;
    hidden = false;
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback): number => {
      pending.set(nextFrameId, callback);
      return nextFrameId++;
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number): void => {
      pending.delete(id);
    });
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });

    h = setUpMappingHarness(EMPTY_SETTINGS, [
      { provide: LIVE_PAINT_CLOCK, useValue: () => loopNowMs },
    ]);
    panelSpy = vi.spyOn(TestBed.inject(SidPanelPainter), 'paint');
    playheadSpy = vi.spyOn(TestBed.inject(PlayheadPainter), 'paint');
    waveSpy = vi.spyOn(TestBed.inject(SidWaveFeed), 'paint');
    setPosition('A', 5);
    putOn('A', 'playing');
    panelSpy.mockClear();
    playheadSpy.mockClear();
    waveSpy.mockClear();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    delete (document as { hidden?: boolean }).hidden;
  });

  it('paints only when the latest update’s position moved, and always comes back for another frame', () => {
    runFrame(0);
    expect(paintsOf(panelSpy, 'A')).toBe(1);
    wake();
    expect(pending.size).toBe(1);

    runFrame(2);
    expect(paintsOf(panelSpy, 'A')).toBe(1);
    wake();
    expect(pending.size).toBe(1);

    setPosition('A', 6);
    runFrame(4);
    expect(paintsOf(panelSpy, 'A')).toBe(2);
    expect(paintsOf(playheadSpy, 'A')).toBe(2);
  });

  it('feeds the waveforms on every due frame of a moving deck, even when the position did not move', () => {
    runFrame(0);
    wake();
    runFrame(2);
    wake();
    runFrame(4);

    expect(paintsOf(panelSpy, 'A')).toBe(1);
    expect(paintsOf(waveSpy, 'A')).toBe(3);
  });

  it('moves the slip’s second playhead on frames where the position did not move, and hides it when the departure ends', () => {
    h.djStore.setDeckPicture({ slot: 'A', patch: { lengthFrames: 1000 } });
    const setLiveReturnPosition = vi.fn();
    const unused = vi.fn();
    TestBed.inject(PlayheadPainter).attach('A', {
      transport: {
        setLivePosition: unused,
        setLiveReturnPosition,
        setLiveElapsed: unused,
        setLiveFrame: unused,
      },
      loops: { setLiveProgress: unused },
      speed: { setLiveBpm: unused },
    });
    playheadSpy.mockClear();

    setPosition('A', 5, 600);
    runFrame(0);
    expect(setLiveReturnPosition).toHaveBeenLastCalledWith(60);

    setPosition('A', 5, 640);
    wake();
    runFrame(2);
    expect(setLiveReturnPosition).toHaveBeenLastCalledWith(64);

    setPosition('A', 5, null);
    wake();
    runFrame(4);
    expect(setLiveReturnPosition).toHaveBeenLastCalledWith(null);
    expect(paintsOf(playheadSpy, 'A')).toBe(1);
  });

  it('sleeps between the frames it paints on rather than asking for every display frame', () => {
    runFrame(0);

    expect(pending.size).toBe(0);
    expect(vi.getTimerCount()).toBe(1);

    wake();
    expect(pending.size).toBe(1);
  });

  it('asks for the very next frame when the one it woke to is too early to paint on, and paints that', () => {
    runFrame(0);
    wake();
    setPosition('A', 6);

    runFrame(1);
    expect(paintsOf(panelSpy, 'A')).toBe(1);
    expect(pending.size).toBe(1);
    expect(vi.getTimerCount()).toBe(0);

    runFrame(2);
    expect(paintsOf(panelSpy, 'A')).toBe(2);
    expect(paintsOf(playheadSpy, 'A')).toBe(2);
  });

  it('paints both decks in the same frame, and never writes the playhead into the store', () => {
    putOn('B', 'playing');
    setPosition('B', 5);
    runFrame(0);
    panelSpy.mockClear();
    playheadSpy.mockClear();
    const sample = vi.spyOn(h.djStore, 'samplePosition');

    setPosition('A', 6);
    setPosition('B', 6);
    wake();
    runFrame(2);

    expect(panelSpy.mock.calls.map(([slot]) => slot)).toEqual(['A', 'B']);
    expect(playheadSpy.mock.calls.map(([slot]) => slot)).toEqual(['A', 'B']);
    expect(sample).not.toHaveBeenCalled();
  });

  describe('a deck that is not playing', () => {
    beforeEach(() => {
      h.djStore.setDeckStatus({ slot: 'A', status: 'paused' });
      TestBed.flushEffects();
      // The painters' own one-shot paints for the status change run here; the loop's must not.
      runFrame(0);
      panelSpy.mockClear();
      playheadSpy.mockClear();
      waveSpy.mockClear();
    });

    it('is neither painted nor fed to the waveforms, and the loop asks for no more frames', () => {
      setPosition('A', 9);
      wake();
      runFrame(2);

      expect(paintsOf(panelSpy, 'A')).toBe(0);
      expect(paintsOf(playheadSpy, 'A')).toBe(0);
      expect(paintsOf(waveSpy, 'A')).toBe(0);
      expect(pending.size).toBe(0);
    });

    it('is polled while a hand holds the record, and left alone again when it lets go', () => {
      h.djStore.setDeckPicture({ slot: 'A', patch: { varispeed: true } });
      TestBed.flushEffects();
      // The loop's first frame, and the painters' one-shot paints for the hand landing.
      runFrame(2);
      panelSpy.mockClear();
      setPosition('A', 9);
      wake();
      runFrame(4);
      expect(paintsOf(panelSpy, 'A')).toBe(1);
      wake();
      expect(pending.size).toBe(1);

      h.djStore.setDeckPicture({ slot: 'A', patch: { varispeed: false } });
      TestBed.flushEffects();
      // The loop's frame is cancelled; what is left is each painter's one-shot repaint of where the
      // hand let go, which schedules nothing after it.
      setPosition('A', 10);
      runFrame(6);
      expect(paintsOf(panelSpy, 'A')).toBe(2);
      expect(pending.size).toBe(0);
    });
  });

  it('does not paint while the document is hidden, and resumes when it is shown', () => {
    setHidden(true);
    setPosition('A', 9);
    runFrame(0);
    expect(paintsOf(panelSpy, 'A')).toBe(0);

    setHidden(false);
    runFrame(2);
    expect(paintsOf(panelSpy, 'A')).toBe(1);
  });

  it('keeps the loop going, and the other deck painting, when a paint throws', () => {
    putOn('B', 'playing');
    setPosition('B', 5);
    runFrame(0);
    wake();
    panelSpy.mockClear();
    panelSpy.mockImplementation((slot) => {
      if (slot === 'A') {
        throw new Error('boom');
      }
    });
    setPosition('A', 6);
    setPosition('B', 6);

    expect(() => runFrame(2)).toThrow('boom');

    expect(paintsOf(panelSpy, 'B')).toBe(1);
    wake();
    expect(pending.size).toBe(1);
  });
});
