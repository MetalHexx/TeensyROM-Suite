import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LoopMarker, LoopPositionsStore, TuneIdentity } from '@sidablist/tunes';
import { MidiSettingsPersistence } from '../midi-settings-persistence';
import { createDeskFixture } from '../testing/desk-fixture';
import type { RigDesk } from '../testing/dj-desk-rig';
import { DeckHost } from './deck-host';
import { DeckLive } from './deck-live';
import { DeckMarkers } from './deck-markers';

vi.mock('@teensyrom-nx/utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@teensyrom-nx/utils')>();
  return { ...actual, logWarn: vi.fn(), logError: vi.fn(), logInfo: vi.fn() };
});

const GRID = { beatFrames: 20, beatOneFrame: 0, startFrame: 0, endFrame: null };
const IDENTITY: TuneIdentity = { sidHash: 'hash-a', subtune: 1 };
const SLOW = 30_000;

const LOOP: LoopMarker = {
  id: 'loop',
  start: { frame: 100, offsetFrames: 0 },
  end: { frame: 120, offsetFrames: 0 },
  voices: [0, 1, 2],
};

function positionsOf(list: readonly LoopMarker[]): LoopPositionsStore {
  return { load: async () => [...list], save: async () => undefined };
}

describe('DeckLive', () => {
  let fixture: ReturnType<typeof createDeskFixture>;
  let live: DeckLive;
  let markers: DeckMarkers;
  let desk: RigDesk;

  beforeEach(async () => {
    fixture = createDeskFixture('unavailable', { beatGrid: GRID });
    live = TestBed.inject(DeckLive);
    markers = TestBed.inject(DeckMarkers);
    desk = await fixture.playTune();
    await markers.attach('A', {
      placementKey: 'set:row',
      identity: IDENTITY,
      positions: positionsOf([LOOP]),
    });
    live.setBeats('A', 1);
    await fixture.run(100);
  });

  afterEach(() => {
    TestBed.inject(DeckHost).ngOnDestroy();
  });

  const loops = () => fixture.store.loops().A;
  const update = () => fixture.host.latestUpdate('A');
  const position = () => update()?.position ?? 0;
  const picture = () =>
    desk
      .reportsOf('picture')
      .filter((report) => report.deck === 'A')
      .at(-1);

  /** Runs until the playhead satisfies `at`, a frame at a time. */
  async function until(at: () => boolean, ms = 4000): Promise<void> {
    for (let waited = 0; waited < ms && !at(); waited += 5) {
      await fixture.run(5);
    }
    expect(at()).toBe(true);
  }

  async function runLoop(): Promise<void> {
    markers.fire('A', 'loop');
    await until(() => loops().runningId === 'loop');
  }

  describe('the live loop', () => {
    it(
      'starts on the last grid line one frame past the playhead',
      async () => {
        await until(() => position() % 20 === 18);
        const before = position();
        live.toggle('A');
        await fixture.run(20);
        expect(loops().live).toMatchObject({ startFrame: before - 18, endFrame: before + 2 });
        live.toggle('A');
        await fixture.run(40);
        expect(loops().live).toBeNull();

        await until(() => position() % 20 === 19);
        const at = position();
        live.toggle('A');
        await fixture.run(20);

        expect(picture()?.loop?.startFrame).toBe(at + 1);
        expect(loops().live).toMatchObject({ startFrame: at + 1, endFrame: at + 21 });
      },
      SLOW
    );

    it(
      'lands a shrink at once only while the playhead is two frames or more short of the new end',
      async () => {
        live.setBeats('A', 2);
        await until(() => position() % 20 === 5);
        live.toggle('A');
        await fixture.run(20);
        const start = loops().live!.startFrame;
        expect(loops().live!.endFrame).toBe(start + 40);

        await until(() => (position() - start) % 40 === 18);
        live.setBeats('A', 1);
        await fixture.run(20);
        expect(loops().live).toMatchObject({ endFrame: start + 20, pendingEndFrame: null });

        live.setBeats('A', 2);
        await fixture.run(20);
        expect(loops().live).toMatchObject({ endFrame: start + 40 });
        await until(() => (position() - start) % 40 === 19);
        live.setBeats('A', 1);
        await fixture.run(20);
        expect(loops().live).toMatchObject({ endFrame: start + 40, pendingEndFrame: start + 20 });

        await until(() => loops().live?.pendingEndFrame === null);
        expect(loops().live?.endFrame).toBe(start + 20);
      },
      SLOW
    );

    it(
      'puts the marker underneath back, on the count slip kept, when it ends',
      async () => {
        await runLoop();
        live.toggle('A');
        await fixture.run(20);
        expect(loops().live).not.toBeNull();
        expect(loops().runningId).toBeNull();

        await until(() => (update()?.slipPosition ?? 0) % 20 === 10);
        const lands = update()!.slipPosition!;
        live.end('A');
        await fixture.run(20);

        expect(loops().live).toBeNull();
        expect(loops().runningId).toBe('loop');
        expect(picture()?.loop).toMatchObject({ startFrame: 100, endFrame: 120, live: false });
        expect(Math.abs(position() - lands)).toBeLessThanOrEqual(2);
      },
      SLOW
    );

    it(
      'is taken by Add as a loop that keeps running in its place',
      async () => {
        live.toggle('A');
        await fixture.run(20);
        const { startFrame, endFrame } = loops().live!;

        markers.add('A');
        await fixture.run(40);

        const added = loops().markers.at(-1)!;
        expect(added).toMatchObject({
          wraps: true,
          start: { frame: startFrame },
          end: { frame: endFrame },
        });
        expect(loops().selectedId).toBe(added.id);
        expect(loops().live).toBeNull();
        expect(loops().runningId).toBe(added.id);
        expect(desk.commandsOf('live-loop-adopt')).toHaveLength(1);
        expect(picture()?.loop).toMatchObject({ live: false, startFrame, endFrame });
      },
      SLOW
    );

    it(
      'ends with the marker underneath when the loop is stopped',
      async () => {
        await runLoop();
        live.toggle('A');
        await fixture.run(20);

        markers.stopLoop('A');
        await fixture.run(40);

        expect(loops().live).toBeNull();
        expect(loops().runningId).toBeNull();
        expect(picture()?.loop).toBeNull();
      },
      SLOW
    );

    it(
      'is refused on a deck that is not playing or has no grid',
      async () => {
        fixture.host.pause('A');
        await fixture.run(40);
        const sent = desk.sent.length;
        expect(live.toggle('A')).toBe(false);
        expect(desk.sent).toHaveLength(sent);
      },
      SLOW
    );
  });

  describe('its size', () => {
    it(
      'is kept in beats, sent in frames on the grid, and a running loop follows',
      async () => {
        live.setBeats('A', 2);
        expect(desk.commandsOf('live-loop-size').at(-1)?.lengthFrames).toBe(40);
        expect(fixture.store.decks().A.liveLoopBeats).toBe(2);
        expect(TestBed.inject(MidiSettingsPersistence).scheduleSave).toHaveBeenCalled();

        live.toggle('A');
        await fixture.run(20);
        live.setBeats('A', 4);
        await fixture.run(20);
        expect(loops().live!.endFrame - loops().live!.startFrame).toBe(80);
      },
      SLOW
    );

    it('steps one rung of the ladder and stops at its ends', () => {
      live.setBeats('A', 1);
      expect(live.step('A', 'double')).toBe(true);
      expect(fixture.store.decks().A.liveLoopBeats).toBe(2);
      expect(live.step('A', 'halve')).toBe(true);
      live.setBeats('A', 1 / 16);
      expect(live.step('A', 'halve')).toBe(false);
    });

    it('is capped at 128 beats', () => {
      live.setBeats('A', 500);
      expect(fixture.store.decks().A.liveLoopBeats).toBe(128);
    });
  });

  describe('slip', () => {
    it(
      'shows where the deck would land while a loop runs, and ends with no landing when it goes off',
      async () => {
        await runLoop();
        await fixture.run(60);
        expect(update()?.slipPosition).not.toBeNull();

        live.setSlip('A', false);
        await fixture.run(40);

        expect(desk.commandsOf('slip').at(-1)).toMatchObject({ deck: 'A', on: false });
        expect(fixture.store.decks().A.slip).toBe(false);
        expect(update()?.slipPosition).toBeNull();
        expect(loops().runningId).toBe('loop');
        expect(TestBed.inject(MidiSettingsPersistence).scheduleSave).toHaveBeenCalled();
      },
      SLOW
    );
  });
});
