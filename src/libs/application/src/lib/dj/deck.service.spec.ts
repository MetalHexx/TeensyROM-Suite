import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SETTING } from '@sidablist/dj';
import type { DeckPicture, DeckUpdate } from '@sidablist/dj';
import type { Playable, TuneReference } from '@sidablist/tunes';
import { StorageType } from '@teensyrom-nx/domain';
import { HOME_DECK_PANEL, MAX_LIVE_LOOP_BEATS } from './dj-store';
import { encodeRowSettings } from './loops/row-settings-codec';
import { setUpMappingHarness, type MappingHarness } from './mapping/testing/mapping-harness';
import { DjSets } from './sets/dj-sets';
import type { LoadSource } from './load-source';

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
      expect(h.host.seek).not.toHaveBeenCalled();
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

      expect(h.host.seek).toHaveBeenCalledWith('A', 30);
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
