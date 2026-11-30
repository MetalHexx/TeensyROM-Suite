import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SETTING } from '@sidablist/dj';
import type { LoopMarker, LoopPositionsStore, TuneIdentity } from '@sidablist/tunes';
import { HOME_DECK_PANEL } from '../dj-store';
import { encodeMixerSettings } from '../loops/marker-settings-codec';
import { createDeskFixture } from '../testing/desk-fixture';
import type { RigDesk } from '../testing/dj-desk-rig';
import { DeckHost } from './deck-host';
import { DeckMarkers, type MarkerHolding } from './deck-markers';
import { DeckShaping } from './deck-shaping';

vi.mock('@teensyrom-nx/utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@teensyrom-nx/utils')>();
  return { ...actual, logWarn: vi.fn(), logError: vi.fn(), logInfo: vi.fn() };
});

const GRID = { beatFrames: 20, beatOneFrame: 0, startFrame: 0, endFrame: null };
const IDENTITY: TuneIdentity = { sidHash: 'hash-a', subtune: 1 };
const SLOW = 30_000;

function marker(id: string, start: number, end: number | null, more: Partial<LoopMarker> = {}) {
  return {
    id,
    start: { frame: start, offsetFrames: 0 },
    end: end === null ? null : { frame: end, offsetFrames: 0 },
    voices: [0, 1, 2],
    ...more,
  } satisfies LoopMarker;
}

/** A beat-long loop, a cue, and a second beat-long loop. */
const LOOP = marker('loop', 100, 120);
const CUE = marker('cue', 400, null);
const OTHER = marker('other', 300, 320);

/** A row's marker list kept in memory. */
interface MemoryPositions extends LoopPositionsStore {
  saved: readonly LoopMarker[];
}

function memoryPositions(initial: readonly LoopMarker[]): MemoryPositions {
  const positions: MemoryPositions = {
    saved: initial,
    load: async () => [...positions.saved],
    save: async (_identity, next) => {
      positions.saved = next;
    },
  };
  return positions;
}

function holdingOf(positions: LoopPositionsStore, placementKey = 'set:row'): MarkerHolding {
  return { placementKey, identity: IDENTITY, positions };
}

describe('DeckMarkers', () => {
  let fixture: ReturnType<typeof createDeskFixture>;
  let markers: DeckMarkers;
  let desk: RigDesk;
  let positions: MemoryPositions;

  async function setUp(list: readonly LoopMarker[] = [LOOP, CUE, OTHER]): Promise<void> {
    fixture = createDeskFixture('unavailable', { beatGrid: GRID });
    markers = TestBed.inject(DeckMarkers);
    desk = await fixture.playTune();
    positions = memoryPositions(list);
    await markers.attach('A', holdingOf(positions));
    await fixture.run(100);
  }

  beforeEach(() => setUp());

  afterEach(() => {
    TestBed.inject(DeckHost).ngOnDestroy();
  });

  const loops = () => fixture.store.loops().A;
  const position = () => fixture.host.latestUpdate('A')?.position ?? 0;
  const pictures = () => desk.reportsOf('picture').filter((picture) => picture.deck === 'A');
  const picture = () => pictures().at(-1);
  const ids = () => loops().markers.map((entry) => entry.id);

  async function until(done: () => boolean, ms = 1500): Promise<void> {
    for (let waited = 0; waited < ms && !done(); waited += 20) {
      await fixture.run(20);
    }
    expect(done()).toBe(true);
  }

  async function runLoop(): Promise<void> {
    markers.fire('A', 'loop');
    await until(() => loops().runningId === 'loop');
  }

  describe('firing', () => {
    it(
      'declares every start, then fires, lets go and starts a stopped deck',
      async () => {
        expect(desk.commandsOf('targets').at(-1)?.frames).toEqual([100, 300, 400]);
        expect(loops().markers.every((entry) => entry.ready)).toBe(true);

        await runLoop();
        expect(desk.commandsOf('hot-cue')).toHaveLength(1);
        markers.fire('A', 'loop');
        await until(() => loops().runningId === null);

        fixture.host.stop('A');
        await fixture.run(60);
        expect(fixture.store.decks().A.status).toBe('stopped');
        markers.fire('A', 'cue');
        await until(() => fixture.store.decks().A.status === 'playing');
        await until(() => position() >= 400);
      },
      SLOW
    );

    it(
      'lets a marker whose start is not ready wait, and lands it when it is',
      async () => {
        markers.add('A');
        const added = loops().selectedId;
        expect(loops().markers.find((entry) => entry.id === added)?.ready).toBe(false);

        markers.fire('A');
        await until(() => desk.reportsOf('jump-landed').length > 0);
        expect(desk.reportsOf('jump-landed')[0].via).toBe('ready');
      },
      SLOW
    );

    it(
      'plays a marker now without waiting for the pass, and restarts the one running',
      async () => {
        await runLoop();
        markers.playNow('A', 'cue');
        await until(() => position() >= 400, 400);
        expect(loops().queuedId).toBeNull();
        expect(desk.commandsOf('jump')).toHaveLength(1);

        markers.playNow('A', 'loop');
        await until(() => loops().runningId === 'loop');
        markers.playNow('A', 'loop');
        await fixture.run(40);
        expect(loops().runningId).toBe('loop');
        expect(position()).toBeLessThan(125);
      },
      SLOW
    );

    it(
      'stops the loop where the playhead is',
      async () => {
        await runLoop();
        markers.fire('A', 'cue');
        await fixture.run(40);
        expect(loops().queuedId).toBe('cue');

        markers.stopLoop('A');
        await until(() => loops().runningId === null && loops().queuedId === null);
        await fixture.run(100);
        expect(picture()?.loop).toBeNull();
        expect(position()).toBeLessThan(200);
      },
      SLOW
    );
  });

  describe('cues fired in a loop', () => {
    it(
      'wait for the end of the pass',
      async () => {
        await runLoop();

        markers.fire('A', 'cue');
        await fixture.run(40);
        expect(loops().queuedId).toBe('cue');
        expect(position()).toBeLessThan(125);

        await until(() => desk.reportsOf('jump-landed').length > 0);
        expect(desk.reportsOf('jump-landed')[0]).toMatchObject({
          via: 'pass-end',
          startFrame: 400,
        });
        expect(position()).toBeGreaterThanOrEqual(400);
        expect(loops().runningId).toBeNull();
      },
      SLOW
    );

    it(
      'queue again, not cancel, when the marker queued changes',
      async () => {
        await runLoop();
        markers.fire('A', 'other');
        await fixture.run(40);
        expect(loops().queuedId).toBe('other');

        markers.select('A', 'other');
        markers.resize('A', 'double');
        await fixture.run(40);

        expect(desk.commandsOf('jump').at(-1)).toMatchObject({
          target: { startFrame: 300, endFrame: 340 },
          when: { at: 'pass-end' },
        });
        expect(loops().queuedId).toBe('other');
      },
      SLOW
    );

    it(
      'give the selection to the marker that lands unless the DJ moved it meanwhile',
      async () => {
        await runLoop();
        markers.fire('A', 'cue');
        await fixture.run(40);
        markers.select('A', 'other');
        await until(() => desk.reportsOf('jump-landed').length > 0);
        expect(loops().selectedId).toBe('other');
        expect(loops().selectionMovedWhileQueued).toBe(false);
      },
      SLOW
    );

    it(
      'take the selection when nothing moved it',
      async () => {
        await runLoop();
        markers.fire('A', 'cue');
        await fixture.run(40);
        fixture.store.setLoopSelection({
          slot: 'A',
          selectedId: 'other',
          selectionMovedWhileQueued: false,
        });

        await until(() => desk.reportsOf('jump-landed').length > 0);

        expect(loops().selectedId).toBe('cue');
      },
      SLOW
    );
  });

  describe('an edit to the running loop', () => {
    it(
      'waits for the end of the pass',
      async () => {
        await runLoop();

        markers.select('A', 'loop');
        markers.resize('A', 'double');
        await fixture.run(40);

        expect(desk.commandsOf('loop-bounds').at(-1)).toMatchObject({
          startFrame: 100,
          endFrame: 140,
        });
        expect(loops().runningBounds).toMatchObject({ start: 100, end: 120 });
        expect(picture()?.pendingBounds).toEqual({ startFrame: 100, endFrame: 140 });

        await until(() => loops().runningBounds?.end === 140);
        expect(picture()?.pendingBounds).toBeNull();
      },
      SLOW
    );

    it(
      'is cancelled by an edit back to the bounds playing',
      async () => {
        await runLoop();
        markers.select('A', 'loop');
        markers.resize('A', 'double');
        await fixture.run(40);
        expect(picture()?.pendingBounds).not.toBeNull();

        markers.resize('A', 'halve');
        await fixture.run(40);

        expect(picture()?.pendingBounds).toBeNull();
        expect(loops().runningBounds).toMatchObject({ start: 100, end: 120 });
      },
      SLOW
    );

    it(
      'does not wait for WRAP',
      async () => {
        await runLoop();
        markers.select('A', 'loop');
        markers.resize('A', 'double');
        await fixture.run(20);

        markers.toggleWrap('A');
        await fixture.run(40);

        expect(desk.commandsOf('loop-wraps')).toEqual([expect.objectContaining({ wraps: true })]);
        expect(picture()?.loop?.wraps).toBe(true);
        expect(picture()?.pendingBounds).toEqual({ startFrame: 100, endFrame: 140 });
      },
      SLOW
    );

    it(
      'does not wait for NO END',
      async () => {
        await runLoop();
        markers.select('A', 'loop');

        markers.clearEnd('A');
        await fixture.run(40);

        expect(desk.commandsOf('let-go')).toHaveLength(1);
        expect(loops().runningId).toBeNull();
        expect(picture()?.loop).toBeNull();
      },
      SLOW
    );

    it(
      'does not wait for a delete, and the selection moves to the marker that took its place',
      async () => {
        await runLoop();
        markers.select('A', 'loop');

        markers.remove('A');
        await fixture.run(40);

        expect(desk.commandsOf('let-go')).toHaveLength(1);
        expect(picture()?.loop).toBeNull();
        expect(ids()).toEqual(['cue', 'other']);
        expect(loops().selectedId).toBe('cue');
        expect(positions.saved.map((saved) => saved.id)).toEqual(['cue', 'other']);
      },
      SLOW
    );
  });

  describe("a marker's own settings", () => {
    const own = marker('own', 200, 220, {
      wraps: true,
      usesOwnSettings: true,
      settings: encodeMixerSettings({
        panel: { ...HOME_DECK_PANEL, cutoff: 7 },
        mutes: [false, true, false],
      }),
    });

    beforeEach(async () => {
      TestBed.inject(DeckHost).ngOnDestroy();
      await setUp([LOOP, own]);
    });

    it(
      'go in with the jump, are in play while it runs, and the main ones come back at its let-go',
      async () => {
        markers.fire('A', 'own');
        expect(desk.commandsOf('hot-cue')[0].target).toMatchObject({
          wraps: true,
          settings: expect.arrayContaining([
            { setting: SETTING.CUTOFF_OFFSET, value: 7 },
            { setting: SETTING.VOICE_2_MUTE, value: 1 },
          ]),
        });
        await until(() => loops().settingsInPlayId === 'own');
        await fixture.run(40);
        expect(fixture.store.panel().A.cutoff).toBe(7);
        expect(fixture.store.decks().A.voices[1].muted).toBe(true);
        expect(loops().mainSettings?.panel.cutoff).toBe(0);

        markers.fire('A', 'own');
        await until(() => loops().settingsInPlayId === null);
        expect(fixture.store.panel().A.cutoff).toBe(0);
        expect(fixture.store.decks().A.voices[1].muted).toBe(false);
        expect(loops().mainSettings).toBeNull();
      },
      SLOW
    );

    it(
      'take the panel edits made while they play, and the row keeps the main ones',
      async () => {
        markers.fire('A', 'own');
        await until(() => loops().settingsInPlayId === 'own');
        await fixture.run(40);

        TestBed.inject(DeckShaping).setFilterKnob('A', 'cutoff', 3);
        await until(
          () => loops().markers.find((entry) => entry.id === 'own')?.settings?.panel.cutoff === 3
        );
        expect(loops().mainSettings?.panel.cutoff).toBe(0);
        expect(positions.saved.find((saved) => saved.id === 'own')?.settings).toMatchObject({
          panel: { cutoff: 3 },
        });
      },
      SLOW
    );

    it(
      'are a shared marker once GBL latches, which puts the main ones back at once',
      async () => {
        markers.fire('A', 'own');
        await until(() => loops().settingsInPlayId === 'own');
        await fixture.run(40);
        markers.select('A', 'own');

        markers.toggleGlobal('A');
        await fixture.run(40);

        expect(loops().markers.find((entry) => entry.id === 'own')?.ownSettings).toBe(false);
        expect(fixture.store.panel().A.cutoff).toBe(0);
        expect(fixture.store.decks().A.voices[1].muted).toBe(false);
        expect(desk.commandsOf('settings')).toHaveLength(1);
      },
      SLOW
    );
  });

  describe('the list', () => {
    it(
      'adds a cue on the nearest beat, selects it and saves the list',
      async () => {
        await fixture.run(100);
        const before = ids().length;

        markers.add('A');

        expect(ids()).toHaveLength(before + 1);
        const added = loops().markers.at(-1);
        expect((added?.start.frame ?? 1) % 20).toBe(0);
        expect(added?.end).toBeNull();
        expect(loops().selectedId).toBe(added?.id);
        expect(positions.saved).toHaveLength(before + 1);
        expect(desk.commandsOf('targets').at(-1)?.frames).toContain(added?.start.frame);
      },
      SLOW
    );

    it(
      'duplicates the selected marker after itself, and the role of the one running moves to the copy',
      async () => {
        await runLoop();
        markers.select('A', 'loop');
        const commands = desk.sent.length;

        markers.duplicate('A');
        await fixture.run(40);

        const copy = loops().markers[1];
        expect(copy).toMatchObject({ name: 'Loop 1 copy', start: LOOP.start, end: LOOP.end });
        expect(loops().selectedId).toBe(copy.id);
        expect(loops().runningId).toBe(copy.id);
        const sent = desk.sent.slice(commands).map((message) => message.kind);
        expect(sent).not.toContain('loop-bounds');
        expect(sent).not.toContain('hot-cue');
        expect(sent).not.toContain('let-go');
      },
      SLOW
    );

    it('names a marker, cleaned and capped, and an empty name returns it to its place', async () => {
      markers.rename('A', 'cue', '  Drop\u0007 \u0000now  ');
      expect(loops().markers[1].name).toBe('Drop now');
      markers.rename('A', 'cue', 'x'.repeat(60));
      expect(loops().markers[1].name).toHaveLength(48);
      markers.rename('A', 'cue', '   ');
      expect(loops().markers[1].name).toBeNull();
      expect(positions.saved[1].name).toBeUndefined();
    });

    it('selects by one place at a time, stopping at the ends', () => {
      markers.moveSelection('A', 1);
      expect(loops().selectedId).toBe('cue');
      markers.moveSelection('A', 5);
      expect(loops().selectedId).toBe('other');
      markers.selectAt('A', -3);
      expect(loops().selectedId).toBe('loop');
    });

    it(
      'refuses an add at 128 markers',
      async () => {
        TestBed.inject(DeckHost).ngOnDestroy();
        await setUp(Array.from({ length: 128 }, (_, i) => marker(`m${i}`, 100 + i * 20, null)));
        const commands = desk.sent.length;

        markers.add('A');

        expect(ids()).toHaveLength(128);
        expect(desk.sent).toHaveLength(commands);
      },
      SLOW
    );

    it(
      'captures the playhead for a cue off the grid, and adds it where the deck captured',
      async () => {
        TestBed.inject(DeckHost).ngOnDestroy();
        fixture = createDeskFixture();
        markers = TestBed.inject(DeckMarkers);
        desk = await fixture.playTune();
        await markers.attach('A', holdingOf(memoryPositions([])));
        await fixture.run(100);

        markers.add('A');
        await until(() => ids().length === 1);

        const added = loops().markers.at(0)!;
        expect(desk.commandsOf('capture')).toHaveLength(1);
        expect(desk.reportsOf('captured')[0].position).toBe(added.start.frame);
        expect(loops().selectedId).toBe(added.id);
      },
      SLOW
    );
  });

  describe('editing on the grid', () => {
    const edited = () => loops().markers.find((entry) => entry.id === 'loop');
    const bounds = () => [edited()?.start.frame, edited()?.end?.frame];

    beforeEach(() => {
      markers.select('A', 'loop');
    });

    it('halves, doubles, sizes and steps the length from the loop start', () => {
      markers.resize('A', 'double');
      expect(bounds()).toEqual([100, 140]);
      markers.resize('A', 'halve');
      markers.resize('A', 'halve');
      expect(bounds()).toEqual([100, 110]);
      markers.setLength('A', 4);
      expect(bounds()).toEqual([100, 180]);
      markers.stepLength('A', -1);
      expect(bounds()).toEqual([100, 160]);
    });

    it('moves start and end together by the Move step, and by a frame', () => {
      markers.setMoveStep('A', 2);
      markers.moveLoop('A', 1);
      expect(bounds()).toEqual([140, 160]);

      markers.setMoveStep('A', 'frame');
      markers.moveLoop('A', -1);
      expect(edited()?.start).toEqual({ frame: 140, offsetFrames: -1 });
      expect(edited()?.end).toEqual({ frame: 160, offsetFrames: -1 });
    });

    it('turns a loop into a cue with NO END', () => {
      markers.clearEnd('A');
      expect(edited()?.end).toBeNull();
    });

    it('refuses an edge before the start of the tune', () => {
      markers.setMoveStep('A', 16);
      markers.moveLoop('A', -1);
      expect(bounds()).toEqual([100, 120]);
    });
  });

  describe('two decks on one row', () => {
    beforeEach(async () => {
      await fixture.playTune('B');
      await markers.attach('B', holdingOf(positions));
      await fixture.run(100);
    });

    const second = () => fixture.store.loops().B;

    it(
      'share the markers, each taking readiness and selection from its own deck',
      async () => {
        markers.select('B', 'other');
        markers.rename('A', 'cue', 'Hook');
        markers.add('A');
        await fixture.run(60);

        expect(second().markers.map((entry) => entry.id)).toEqual(ids());
        expect(second().markers[1].name).toBe('Hook');
        expect(second().selectedId).toBe('other');
        expect(loops().selectedId).toBe(ids().at(-1));
        expect(
          desk
            .commandsOf('targets')
            .filter((command) => command.deck === 'B')
            .at(-1)?.frames
        ).toContain(loops().markers.at(-1)?.start.frame);
      },
      SLOW
    );

    it(
      'hold an edit to the running loop for the end of its own pass',
      async () => {
        markers.fire('B', 'loop');
        await until(() => second().runningId === 'loop');

        markers.select('A', 'loop');
        markers.resize('A', 'double');
        await fixture.run(40);

        expect(
          desk.commandsOf('loop-bounds').filter((command) => command.deck === 'B')
        ).toHaveLength(1);
        expect(second().runningBounds).toMatchObject({ start: 100, end: 120 });
        await until(() => second().runningBounds?.end === 140);
      },
      SLOW
    );

    it('stay apart when the rows differ', async () => {
      await markers.attach('B', holdingOf(memoryPositions([CUE]), 'set:other'));

      markers.rename('A', 'cue', 'Hook');

      expect(second().markers).toHaveLength(1);
      expect(second().markers[0].name).toBeNull();
    });
  });
});
