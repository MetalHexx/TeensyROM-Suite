import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDeskFixture } from '../testing/desk-fixture';
import type { RigDesk } from '../testing/dj-desk-rig';
import { DeckGridHost, TAP_IDLE_MS } from './deck-grid-host';
import { DeckHost } from './deck-host';

vi.mock('@teensyrom-nx/utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@teensyrom-nx/utils')>();
  return { ...actual, logWarn: vi.fn(), logError: vi.fn(), logInfo: vi.fn() };
});

/** `INC $1020; LDA $1020; LSR x2; AND #1; ORA #$10; STA $D404`: voice 1's gate follows bit 2 of a
 *  frame counter, so a note starts every 8 frames, at entries 3, 11, 19... */
const GATED_TUNE = [
  0x60, 0xea, 0xea, 0xee, 0x20, 0x10, 0xad, 0x20, 0x10, 0x4a, 0x4a, 0x29, 0x01, 0x09, 0x10, 0x8d,
  0x04, 0xd4, 0x60,
];
const NOTE_STARTS = [27, 35, 43, 51];
const SLOW = 30_000;

describe('DeckGridHost', () => {
  let fixture: ReturnType<typeof createDeskFixture>;
  let grids: DeckGridHost;
  let desk: RigDesk;
  /** When each frame the deck delivered fell due, by the playhead it carried. */
  const dueAt = new Map<number, number>();

  beforeEach(async () => {
    dueAt.clear();
    fixture = createDeskFixture('unavailable', { payload: GATED_TUNE });
    grids = TestBed.inject(DeckGridHost);
    desk = await fixture.playTune('A');
    while ((fixture.host.latestUpdate('A')?.position ?? 0) < 55) {
      await fixture.run(5);
      const update = fixture.host.latestUpdate('A');
      if (update !== null) {
        dueAt.set(update.position, update.dueAtMs);
      }
    }
  }, 60_000);

  afterEach(() => {
    vi.useRealTimers();
    TestBed.inject(DeckHost).ngOnDestroy();
  });

  const gridOf = (slot: 'A' | 'B') => fixture.store.decks()[slot].beatGrid;

  /** The host time the frame that delivered `position` fell due. */
  function timeOf(position: number): number {
    const due = dueAt.get(position);
    if (due === undefined) {
      throw new Error(`no frame delivered position ${position}`);
    }
    return due;
  }

  /** Taps the note starts, with the timers faked so a run's idle time can pass. */
  function tapRun(slot: 'A' | 'B' = 'A', starts = NOTE_STARTS): void {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    for (const start of starts) {
      grids.tap(slot, timeOf(start));
    }
  }

  it(
    'fits a grid from the fourth tap and plays on it',
    () => {
      expect(gridOf('A')).toBeNull();

      tapRun();

      expect(desk.commandsOf('tap')).toHaveLength(4);
      expect(gridOf('A')).toMatchObject({ beatFrames: 8, source: 'tap', startFrame: 0 });
      expect(fixture.store.decks().A.tapping).toBe(true);
    },
    SLOW
  );

  it(
    'ends the run after two seconds without a tap',
    () => {
      tapRun();
      vi.advanceTimersByTime(TAP_IDLE_MS - 1);
      expect(desk.commandsOf('tap-end')).toHaveLength(0);

      vi.advanceTimersByTime(1);

      expect(desk.commandsOf('tap-end')).toHaveLength(1);
      expect(fixture.store.decks().A.tapping).toBe(false);
    },
    SLOW
  );

  it(
    'starts a new run for a tap that comes after the idle time, ending the old one first',
    () => {
      tapRun('A', NOTE_STARTS.slice(0, 2));

      grids.tap('A', timeOf(NOTE_STARTS[2]) + TAP_IDLE_MS);

      expect(desk.commandsOf('tap-end')).toHaveLength(1);
      expect(desk.commandsOf('tap')).toHaveLength(3);
      expect(fixture.store.decks().A.tapping).toBe(true);
    },
    SLOW
  );

  it(
    'saves a tapped grid for its tune and subtune',
    async () => {
      tapRun();
      vi.useRealTimers();
      await fixture.run(20);

      expect(fixture.beatGrids.save).toHaveBeenCalledTimes(1);
      expect(fixture.beatGrids.save).toHaveBeenCalledWith({
        sidHash: 'hash-a',
        subtunes: [{ subtune: 1, beatFrames: 8, beatOneFrame: gridOf('A')!.beatOneFrame }],
        updated: expect.any(String),
      });
    },
    SLOW
  );

  it(
    'keeps the grids of the tune its other subtunes have when it saves',
    async () => {
      fixture.beatGrids.load.mockResolvedValue({
        sidHash: 'hash-a',
        subtunes: [{ subtune: 2, beatFrames: 20, beatOneFrame: 3 }],
        updated: 'earlier',
      });

      tapRun();
      vi.useRealTimers();
      await fixture.run(20);

      expect(fixture.beatGrids.save.mock.calls[0][0].subtunes).toEqual([
        { subtune: 2, beatFrames: 20, beatOneFrame: 3 },
        expect.objectContaining({ subtune: 1, beatFrames: 8 }),
      ]);
    },
    SLOW
  );

  it(
    'shares the tapped grid with the other deck on the same tune, and not back',
    async () => {
      await fixture.playTune('B');
      expect(gridOf('B')).toBeNull();

      tapRun();
      vi.useRealTimers();
      await fixture.run(40);

      expect(desk.commandsOf('grid')).toEqual([
        expect.objectContaining({
          deck: 'B',
          grid: { beatFrames: 8, beatOneFrame: gridOf('A')!.beatOneFrame },
        }),
      ]);
      expect(gridOf('B')).toMatchObject({
        beatFrames: 8,
        beatOneFrame: gridOf('A')!.beatOneFrame,
      });
      expect(desk.reportsOf('grid-fitted').map((fitted) => [fitted.deck, fitted.taps])).toEqual([
        ['A', 4],
        ['B', 0],
      ]);
      expect(fixture.beatGrids.save).toHaveBeenCalledTimes(1);
    },
    SLOW
  );

  it(
    'does not share it with a deck on another subtune',
    async () => {
      await fixture.playTune('B');
      await fixture.host.nextSubtune('B');
      await fixture.run(300);

      tapRun();
      vi.useRealTimers();
      await fixture.run(40);

      expect(desk.commandsOf('grid')).toHaveLength(0);
    },
    SLOW
  );

  it(
    'refuses a tap on a deck that is not playing',
    async () => {
      fixture.host.pause('A');
      await fixture.run(40);

      expect(grids.tap('A', 1)).toBe(false);
      expect(desk.commandsOf('tap')).toHaveLength(0);
    },
    SLOW
  );
});
