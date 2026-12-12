import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PITCH_BEND_CENTRE, PITCH_BEND_MAX } from '../ports';
import { createDeskFixture } from '../testing/desk-fixture';
import type { RigDesk } from '../testing/dj-desk-rig';
import { DeckHandHost, type HandTarget } from './deck-hand-host';
import { DeckHost } from './deck-host';

vi.mock('@teensyrom-nx/utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@teensyrom-nx/utils')>();
  return { ...actual, logWarn: vi.fn(), logError: vi.fn(), logInfo: vi.fn() };
});

const REACH = 1;
const GRIP = 0.25;

describe('DeckHandHost', () => {
  let fixture: ReturnType<typeof createDeskFixture>;
  let hand: HandTarget;
  let hands: DeckHandHost;
  let desk: RigDesk;
  let clock: number;

  beforeEach(async () => {
    fixture = createDeskFixture();
    hands = TestBed.inject(DeckHandHost);
    hand = hands.handFor('A');
    desk = await fixture.playTune();
    clock = 5000;
  });

  afterEach(() => {
    TestBed.inject(DeckHost).ngOnDestroy();
  });

  /** One strip message, 10 ms after the last. */
  function strip(value: number): void {
    clock += 10;
    hand.strip(value, clock, REACH, GRIP);
  }

  const deck = () => fixture.store.decks().A;

  it('puts the record under the finger on touch and lets it go on a return to centre', async () => {
    strip(PITCH_BEND_CENTRE + 2000);
    await fixture.run(30);
    expect(deck().handHeld).toBe(true);
    expect(deck().varispeed).toBe(true);

    strip(PITCH_BEND_CENTRE);
    await fixture.run(30);
    expect(deck().handHeld).toBe(false);
  });

  it('moves the record by the strip distance through the reach, in play calls', () => {
    strip(PITCH_BEND_CENTRE + 1000);
    strip(PITCH_BEND_CENTRE + 5000);

    const [touch] = desk.commandsOf('hand-touch');
    const [move] = desk.commandsOf('hand-move');
    const callsPerCount = (REACH * 1e6) / (deck().playCallIntervalUs ?? 1) / PITCH_BEND_MAX;
    expect(touch.atMs).toBe(5010);
    expect(move.atMs).toBe(5020);
    expect(move.travelFrames).toBeCloseTo(4000 * callsPerCount, 6);
  });

  it('follows the finger: the position goes where the strip puts it', async () => {
    await fixture.run(10);
    strip(PITCH_BEND_CENTRE + 100);
    await fixture.run(20);
    const before = fixture.host.latestUpdate('A')?.position ?? 0;

    strip(PITCH_BEND_CENTRE + 100 + 8000);
    await fixture.run(60);

    const callsPerCount = (REACH * 1e6) / (deck().playCallIntervalUs ?? 1) / PITCH_BEND_MAX;
    const moved = (fixture.host.latestUpdate('A')?.position ?? 0) - before;
    expect(moved).toBeGreaterThan(8000 * callsPerCount * 0.9);
  });

  it('sends no move for a finger resting within the still band', () => {
    strip(PITCH_BEND_CENTRE + 1000);
    strip(PITCH_BEND_CENTRE + 1010);
    strip(PITCH_BEND_CENTRE + 990);

    expect(desk.commandsOf('hand-move')).toHaveLength(0);
  });

  it('lifts with the strip grip, and the record settles back to the deck speed', async () => {
    strip(PITCH_BEND_CENTRE + 1000);
    strip(PITCH_BEND_CENTRE + 6000);
    await fixture.run(30);
    strip(PITCH_BEND_CENTRE);

    expect(desk.commandsOf('hand-lift')).toEqual([
      expect.objectContaining({ deck: 'A', atMs: 5030, gripSeconds: GRIP }),
    ]);
    await fixture.run(2000);
    expect(deck().varispeed).toBe(false);
    expect(deck().status).toBe('playing');
  });

  it('leaves the store at the playhead a hand let go of on a paused deck', async () => {
    fixture.host.pause('A');
    await fixture.run(60);
    expect(deck().status).toBe('paused');
    const pausedAt = fixture.store.positions().A;

    strip(PITCH_BEND_CENTRE + 100);
    await fixture.run(20);
    strip(PITCH_BEND_CENTRE + 100 + 8000);
    await fixture.run(60);
    strip(PITCH_BEND_CENTRE);
    await fixture.run(2000);

    const held = fixture.host.latestUpdate('A')?.position ?? 0;
    expect(deck()).toMatchObject({ status: 'paused', varispeed: false });
    expect(held).not.toBe(pausedAt);
    expect(fixture.store.positions().A).toBe(held);
  });

  it('lifts a finger whose strip went away', () => {
    strip(PITCH_BEND_CENTRE + 1000);

    hand.lose();

    expect(desk.commandsOf('hand-lift')).toHaveLength(1);
  });

  it('never gates a lift', async () => {
    strip(PITCH_BEND_CENTRE + 1000);
    fixture.store.setDeckBusy({ slot: 'A', busy: true });
    fixture.store.setDeckSwitching({ slot: 'A', switching: true });

    strip(PITCH_BEND_CENTRE);

    expect(desk.commandsOf('hand-lift')).toHaveLength(1);
  });

  it('ignores a touch while the deck is busy until the strip returns to centre', () => {
    fixture.store.setDeckBusy({ slot: 'A', busy: true });
    strip(PITCH_BEND_CENTRE + 1000);
    fixture.store.setDeckBusy({ slot: 'A', busy: false });
    strip(PITCH_BEND_CENTRE + 3000);
    expect(desk.commandsOf('hand-touch')).toHaveLength(0);

    strip(PITCH_BEND_CENTRE);
    strip(PITCH_BEND_CENTRE + 1000);

    expect(desk.commandsOf('hand-touch')).toHaveLength(1);
  });

  it('lets go with no throw on a stop and ignores the strip until it is centred', async () => {
    strip(PITCH_BEND_CENTRE + 1000);
    await fixture.run(30);

    fixture.host.stop('A');
    await fixture.run(30);
    expect(deck().handHeld).toBe(false);

    strip(PITCH_BEND_CENTRE + 4000);
    strip(PITCH_BEND_CENTRE);
    expect(desk.commandsOf('hand-move')).toHaveLength(0);
    expect(desk.commandsOf('hand-lift')).toHaveLength(0);

    strip(PITCH_BEND_CENTRE + 500);
    expect(desk.commandsOf('hand-touch')).toHaveLength(2);
  });

  it('gives each deck its own hand', () => {
    expect(hands.handFor('A')).not.toBe(hands.handFor('B'));
    expect(hands.handFor('A')).toBe(hand);
  });
});
