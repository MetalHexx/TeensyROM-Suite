import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDeskFixture } from '../testing/desk-fixture';
import type { RigDesk } from '../testing/dj-desk-rig';
import { DeckHost } from './deck-host';
import { DeckTempo } from './deck-tempo';

vi.mock('@teensyrom-nx/utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@teensyrom-nx/utils')>();
  return { ...actual, logWarn: vi.fn(), logError: vi.fn(), logInfo: vi.fn() };
});

describe('DeckTempo', () => {
  let fixture: ReturnType<typeof createDeskFixture>;
  let tempo: DeckTempo;
  let desk: RigDesk;

  beforeEach(async () => {
    fixture = createDeskFixture();
    tempo = TestBed.inject(DeckTempo);
    desk = await fixture.playTune();
  });

  afterEach(() => {
    TestBed.inject(DeckHost).ngOnDestroy();
  });

  const deck = () => fixture.store.decks().A;

  it('puts the deck at the fader value within 0.5x to 1.5x', async () => {
    tempo.setFader('A', 1.25);
    await fixture.run(30);
    expect(deck().speed).toBeCloseTo(1.25);

    tempo.setFader('A', 3);
    await fixture.run(30);
    expect(deck().faderSpeed).toBe(1.5);

    tempo.setFader('A', 0);
    await fixture.run(30);
    expect(deck().faderSpeed).toBe(0.5);
  });

  it('ignores a fader value that is not a number', () => {
    const before = desk.commandsOf('speed').length;

    expect(tempo.setFader('A', Number.NaN)).toBe(false);

    expect(desk.commandsOf('speed')).toHaveLength(before);
  });

  it('moves the fader a full step for a fast click and a fine step for a slow one', async () => {
    tempo.turnSpeed('A', 1, 1000);
    tempo.turnSpeed('A', 1, 1020);
    await fixture.run(30);
    expect(deck().faderSpeed).toBeCloseTo(1 + 0.0001 + 0.01, 5);

    tempo.turnSpeed('A', 1, 2000);
    await fixture.run(30);
    expect(deck().faderSpeed).toBeCloseTo(1.0101 + 0.0001, 5);
  });

  describe('speed jumps', () => {
    it('opens an excursion by 50%, ignores the same side again and gives the fader back from the other', async () => {
      tempo.setFader('A', 1.2);
      tempo.jumpSpeed('A', 'up');
      tempo.jumpSpeed('A', 'up');
      await fixture.run(30);

      expect(desk.commandsOf('speed-jump')).toHaveLength(1);
      expect(deck().faderSpeed).toBeCloseTo(1.7);
      expect(deck().speed).toBeCloseTo(1.7);

      tempo.jumpSpeed('A', 'down');
      await fixture.run(30);
      expect(deck().faderSpeed).toBe(1.2);
      expect(deck().speed).toBe(1.2);
    });

    it('goes to 1.0x on Home with no excursion open, and back from one with it open', async () => {
      tempo.setFader('A', 0.8);
      tempo.jumpSpeed('A', 'home');
      await fixture.run(30);
      expect(deck().faderSpeed).toBe(1);

      tempo.jumpSpeed('A', 'down');
      await fixture.run(30);
      expect(deck().speed).toBeCloseTo(0.5);
      tempo.jumpSpeed('A', 'home');
      await fixture.run(30);
      expect(deck().speed).toBe(1);
    });

    it('keeps an excursion open while the fader moves and still gives back the value it remembered', async () => {
      tempo.setFader('A', 1);
      tempo.jumpSpeed('A', 'up');
      tempo.setFader('A', 1.1);
      await fixture.run(30);
      expect(deck().faderSpeed).toBeCloseTo(1.1);
      expect(tempo.keptSpeed('A')).toBe(1);

      tempo.jumpSpeed('A', 'down');
      await fixture.run(30);
      expect(deck().faderSpeed).toBe(1);
      expect(deck().speed).toBe(1);
    });

    it('holds the jump within 0.3x to 1.7x', async () => {
      tempo.setFader('A', 1.5);
      tempo.jumpSpeed('A', 'up');
      await fixture.run(30);

      expect(deck().speed).toBeCloseTo(1.7);
    });
  });

  describe('nudges', () => {
    it('adds the held amount to the fader and takes it away on release', async () => {
      tempo.setFader('A', 1.1);
      tempo.setNudge('A', 'up', true, 0.2);
      await fixture.run(30);
      expect(deck().speed).toBeCloseTo(1.3);
      expect(deck().nudgeHeld).toEqual({ up: true, down: false });

      tempo.setNudge('A', 'up', false);
      await fixture.run(30);
      expect(deck().speed).toBe(1.1);
      expect(desk.commandsOf('nudge').at(-1)?.amount).toBe(0);
    });

    it('replaces a held pad rather than stacking, and nets both pads when both are held', async () => {
      tempo.setNudge('A', 'up', true, 0.1);
      tempo.setNudge('A', 'up', true, 0.05);
      await fixture.run(30);
      expect(deck().speed).toBeCloseTo(1.05);

      tempo.setNudge('A', 'down', true, 0.2);
      await fixture.run(30);
      expect(deck().speed).toBeCloseTo(0.85);

      tempo.setNudge('A', 'down', false);
      await fixture.run(30);
      expect(deck().speed).toBeCloseTo(1.05);
    });

    it('lets a release through once the deck is no longer shapeable', async () => {
      tempo.setNudge('A', 'down', true);
      await fixture.run(30);
      fixture.store.setDeckSwitching({ slot: 'A', switching: true });

      expect(tempo.setNudge('A', 'down', true)).toBe(false);
      expect(tempo.setNudge('A', 'down', false)).toBe(true);
      await fixture.run(30);

      expect(deck().speed).toBe(1);
      expect(desk.commandsOf('nudge').at(-1)?.amount).toBe(0);
    });
  });

  it('refuses presses while nothing shapeable is loaded, and sends nothing', () => {
    fixture.store.setDeckSwitching({ slot: 'A', switching: true });
    const sent = desk.sent.length;

    expect(tempo.setFader('A', 1.2)).toBe(false);
    expect(tempo.jumpSpeed('A', 'up')).toBe(false);
    expect(tempo.turnSpeed('A', 1, 5)).toBe(false);
    expect(tempo.setNudge('A', 'up', true)).toBe(false);

    expect(desk.sent).toHaveLength(sent);
  });

  it('comes back with a tune at the speed the load carries, with no jump and no nudge', async () => {
    tempo.setFader('A', 0.9);
    tempo.jumpSpeed('A', 'up');
    tempo.setNudge('A', 'up', true);
    await fixture.run(30);
    expect(tempo.keptSpeed('A')).toBe(0.9);

    const loading = fixture.host.load('A', fixture.source);
    fixture.store.setDeckEngineControls({
      slot: 'A',
      speed: 1.3,
      faderSpeed: 1.3,
      nudging: false,
      nudgeHeld: { up: false, down: false },
      varispeed: false,
      voices: deck().voices,
    });
    await loading;
    await fixture.run(300);

    expect(desk.commandsOf('load').at(-1)?.speed).toBe(1.3);
    expect(deck().speed).toBeCloseTo(1.3);
    expect(deck().nudging).toBe(false);
    expect(tempo.keptSpeed('A')).toBe(1.3);

    tempo.jumpSpeed('A', 'up');
    await fixture.run(30);
    tempo.jumpSpeed('A', 'down');
    await fixture.run(30);
    expect(deck().faderSpeed).toBe(1.3);
  });
});
