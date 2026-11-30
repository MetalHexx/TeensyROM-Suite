import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HOLD_RELEASED, SETTING } from '@sidablist/dj';
import { HOME_DECK_PANEL } from '../dj-store';
import { createDeskFixture } from '../testing/desk-fixture';
import type { RigDesk } from '../testing/dj-desk-rig';
import { DeckHost } from './deck-host';
import { DeckShaping } from './deck-shaping';
import { DeckTempo } from './deck-tempo';

vi.mock('@teensyrom-nx/utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@teensyrom-nx/utils')>();
  return { ...actual, logWarn: vi.fn(), logError: vi.fn(), logInfo: vi.fn() };
});

describe('DeckShaping', () => {
  let fixture: ReturnType<typeof createDeskFixture>;
  let shaping: DeckShaping;
  let desk: RigDesk;

  beforeEach(async () => {
    fixture = createDeskFixture();
    shaping = TestBed.inject(DeckShaping);
    desk = await fixture.playTune();
  });

  afterEach(() => {
    TestBed.inject(DeckHost).ngOnDestroy();
  });

  const panel = () => fixture.store.panel().A;

  /** What the deck reports as off home in the settings in play. */
  function reported(): readonly { setting: number; value: number }[] {
    return desk.reportsOf('picture').at(-1)?.settings.main ?? [];
  }

  async function settle(): Promise<void> {
    await fixture.run(40);
  }

  describe('knobs', () => {
    it('sends each knob as its numbered setting, by the library table and not by position', async () => {
      shaping.setVoiceKnob('A', 1, 'coarse', 7);
      shaping.setVoiceKnob('A', 2, 'fine', 12.5);
      shaping.setVoiceKnob('A', 0, 'pulseWidth', 100);
      shaping.setVoiceKnob('A', 0, 'attack', 3);
      shaping.setVoiceKnob('A', 0, 'decay', -2);
      shaping.setVoiceKnob('A', 1, 'sustain', 4);
      shaping.setVoiceKnob('A', 2, 'release', 5);
      shaping.setFilterKnob('A', 'cutoff', 300);
      shaping.setFilterKnob('A', 'resonance', -6);
      shaping.setKeySemitones('A', 3);

      expect(desk.commandsOf('setting').map((c) => [c.setting, c.value])).toEqual([
        [SETTING.VOICE_2_COARSE, 7],
        [SETTING.VOICE_3_FINE, 12.5],
        [SETTING.VOICE_1_PULSE_WIDTH_OFFSET, 100],
        [SETTING.VOICE_1_ATTACK_OFFSET, 3],
        [SETTING.VOICE_1_DECAY_OFFSET, -2],
        [SETTING.VOICE_2_SUSTAIN_OFFSET, 4],
        [SETTING.VOICE_3_RELEASE_OFFSET, 5],
        [SETTING.CUTOFF_OFFSET, 300],
        [SETTING.RESONANCE_OFFSET, -6],
        [SETTING.KEY, 3],
      ]);
      await settle();
      expect(reported()).toEqual(
        expect.arrayContaining([
          { setting: SETTING.VOICE_2_COARSE, value: 7 },
          { setting: SETTING.VOICE_3_FINE, value: 12.5 },
          { setting: SETTING.CUTOFF_OFFSET, value: 300 },
          { setting: SETTING.KEY, value: 3 },
        ])
      );
    });

    it('bounds each knob to its range and snaps the stepped ones, in the panel and on the wire', () => {
      shaping.setVoiceKnob('A', 0, 'coarse', 500);
      shaping.setVoiceKnob('A', 0, 'fine', -80.5);
      shaping.setVoiceKnob('A', 0, 'attack', 2.6);
      shaping.setKeySemitones('A', 40);
      shaping.setFilterKnob('A', 'cutoff', -9999);

      expect(panel().voices[0]).toMatchObject({ coarse: 96, fine: -50, attack: 3 });
      expect(panel().keySemitones).toBe(12);
      expect(panel().cutoff).toBe(-2047);
      expect(desk.commandsOf('setting').map((c) => c.value)).toEqual([96, -50, 3, 12, -2047]);
    });

    it('sends one setting for every change of a swept knob', () => {
      for (const value of [10, 20, 30, 40]) {
        shaping.setFilterKnob('A', 'cutoff', value);
      }

      expect(desk.commandsOf('setting').map((c) => c.value)).toEqual([10, 20, 30, 40]);
    });

    it('ignores a value that is not a number and a voice that does not exist', () => {
      expect(shaping.setVoiceKnob('A', 0, 'coarse', Number.NaN)).toBe(false);
      expect(shaping.setVoiceKnob('A', 3, 'coarse', 1)).toBe(false);

      expect(desk.commandsOf('setting')).toHaveLength(0);
    });
  });

  describe('locks', () => {
    it('locks a waveform, moves the lock to another, and hands it back on a repeat press', async () => {
      shaping.pressWaveform('A', 1, 'pulse');
      shaping.pressWaveform('A', 1, 'noise');
      shaping.pressWaveform('A', 1, 'noise');

      expect(desk.commandsOf('setting').map((c) => c.value)).toEqual([4, 8, HOLD_RELEASED]);
      expect(desk.commandsOf('setting')[0].setting).toBe(SETTING.VOICE_2_WAVEFORM_HOLD);
      expect(panel().voices[1].waveformLock).toBeNull();
    });

    it('sets a controller choice on and off, releasing only the choice that is held', () => {
      shaping.setWaveformLocked('A', 0, 'sawtooth', true);
      shaping.setWaveformLocked('A', 0, 'triangle', false);
      expect(panel().voices[0].waveformLock).toBe('sawtooth');

      shaping.setWaveformLocked('A', 0, 'sawtooth', false);
      expect(panel().voices[0].waveformLock).toBeNull();
      expect(desk.commandsOf('setting').map((c) => c.value)).toEqual([2, HOLD_RELEASED]);
    });

    it('locks the filter mode the same way', async () => {
      shaping.pressFilterMode('A', 'band-pass');
      await settle();
      expect(panel().filterModeLock).toBe('band-pass');
      expect(reported()).toContainEqual({ setting: SETTING.FILTER_TYPE_HOLD, value: 2 });

      shaping.setFilterModeLocked('A', 'low-pass', false);
      expect(panel().filterModeLock).toBe('band-pass');
      shaping.pressFilterMode('A', 'band-pass');
      expect(panel().filterModeLock).toBeNull();
    });

    it('locks a switch to the opposite of the tune and learns the lock from the deck', async () => {
      shaping.pressSwitch('A', 0, 'ring');
      await settle();

      expect(desk.commandsOf('flip-lock')).toEqual([
        expect.objectContaining({ setting: SETTING.VOICE_1_RING_MOD_HOLD }),
      ]);
      expect(panel().voices[0].ringLock).toBe(true);

      shaping.pressSwitch('A', 0, 'ring');
      await settle();
      expect(panel().voices[0].ringLock).toBeNull();
    });

    it('sets a switch lock on and off from a controller, leaving a held lock as it is', async () => {
      shaping.setSwitchLocked('A', 1, 'sync', true);
      shaping.setSwitchLocked('A', 1, 'sync', true);
      await settle();
      expect(panel().voices[1].syncLock).toBe(true);

      shaping.setSwitchLocked('A', 1, 'sync', false);
      await settle();
      expect(panel().voices[1].syncLock).toBeNull();
      expect(desk.commandsOf('flip-lock').map((c) => c.lock)).toEqual([true, true, false]);
    });
  });

  describe('mutes and voice holds', () => {
    it('latches a mute through its setting and shows it from the deck', async () => {
      shaping.setVoiceMuted('A', 2, true);
      await settle();

      expect(desk.commandsOf('setting')[0]).toMatchObject({
        setting: SETTING.VOICE_3_MUTE,
        value: 1,
      });
      expect(fixture.store.decks().A.voices[2].muted).toBe(true);

      shaping.setVoiceMuted('A', 2, false);
      await settle();
      expect(fixture.store.decks().A.voices[2].muted).toBe(false);
    });

    it('holds a voice while the key is down and sends the release even when the deck is not shapeable', async () => {
      shaping.setVoiceHeld('A', 0, true);
      expect(fixture.store.decks().A.voices[0].held).toBe(true);

      fixture.store.setDeckSwitching({ slot: 'A', switching: true });
      expect(shaping.setVoiceHeld('A', 1, true)).toBe(false);
      expect(shaping.setVoiceHeld('A', 0, false)).toBe(true);

      expect(desk.commandsOf('voice-hold').map((c) => [c.voice, c.held])).toEqual([
        [0, true],
        [0, false],
      ]);
      expect(fixture.store.decks().A.voices[0].held).toBe(false);
    });
  });

  describe('panic', () => {
    it('puts the whole panel home in one message and leaves speed and mutes alone', async () => {
      shaping.setVoiceKnob('A', 0, 'coarse', 5);
      shaping.setFilterKnob('A', 'resonance', 7);
      shaping.setKeySemitones('A', -4);
      shaping.pressWaveform('A', 2, 'pulse');
      shaping.pressSwitch('A', 1, 'filter');
      shaping.setVoiceMuted('A', 1, true);
      TestBed.inject(DeckTempo).setFader('A', 1.3);
      await settle();

      shaping.panic('A');
      await settle();

      expect(fixture.store.panel().A).toEqual(HOME_DECK_PANEL);
      const [panic] = desk.commandsOf('settings');
      expect(panic.settingsIn).toBe('main');
      expect(panic.changes.map((c) => c.setting)).toEqual(
        expect.arrayContaining([
          SETTING.VOICE_1_COARSE,
          SETTING.RESONANCE_OFFSET,
          SETTING.KEY,
          SETTING.VOICE_3_WAVEFORM_HOLD,
          SETTING.VOICE_2_FILTERED_HOLD,
          SETTING.FILTER_TYPE_HOLD,
        ])
      );
      expect(panic.changes.some((c) => c.setting === SETTING.VOICE_2_MUTE)).toBe(false);
      expect(reported()).toEqual([{ setting: SETTING.VOICE_2_MUTE, value: 1 }]);
      expect(fixture.store.decks().A.faderSpeed).toBeCloseTo(1.3);
    });

    it('is accepted when the deck is not shapeable', () => {
      fixture.store.setDeckSwitching({ slot: 'A', switching: true });

      expect(shaping.panic('A')).toBe(true);
      expect(desk.commandsOf('settings')).toHaveLength(1);
    });
  });

  it('refuses presses while nothing shapeable is loaded, and sends nothing', () => {
    fixture.store.setDeckSwitching({ slot: 'A', switching: true });
    const sent = desk.sent.length;

    expect(shaping.setVoiceKnob('A', 0, 'coarse', 1)).toBe(false);
    expect(shaping.setFilterKnob('A', 'cutoff', 1)).toBe(false);
    expect(shaping.setKeySemitones('A', 1)).toBe(false);
    expect(shaping.pressWaveform('A', 0, 'pulse')).toBe(false);
    expect(shaping.pressSwitch('A', 0, 'ring')).toBe(false);
    expect(shaping.setVoiceMuted('A', 0, true)).toBe(false);

    expect(desk.sent).toHaveLength(sent);
    expect(panel()).toEqual(HOME_DECK_PANEL);
  });

  it('brings back with a tune only the panel, the mutes and the kept speed', async () => {
    shaping.setVoiceHeld('A', 1, true);
    await settle();

    const loading = fixture.host.load('A', fixture.source);
    fixture.store.setDeckPanel({ slot: 'A', patch: { cutoff: 40 } });
    fixture.store.setDeckEngineControls({
      slot: 'A',
      speed: 1,
      faderSpeed: 1,
      nudging: false,
      nudgeHeld: { up: false, down: false },
      varispeed: false,
      voices: [
        { muted: true, held: false },
        { muted: false, held: false },
        { muted: false, held: false },
      ],
    });
    await loading;
    await fixture.run(300);

    const [, load] = desk.commandsOf('load');
    expect(load.settings).toEqual([
      { setting: SETTING.VOICE_1_MUTE, value: 1 },
      { setting: SETTING.CUTOFF_OFFSET, value: 40 },
    ]);
    expect(reported()).toEqual(load.settings);
    expect(fixture.store.decks().A.voices.map((voice) => voice.held)).toEqual([
      false,
      false,
      false,
    ]);
  });
});
