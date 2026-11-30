import { inject } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SETTING } from '@sidablist/dj';
import type { TuneReference } from '@sidablist/tunes';
import { PressOrigin } from './bench/press-origin';
import { DjStore } from './dj-store';
import { DeckHost } from './host/deck-host';
import { MixerService } from './mixer.service';
import { ENGINE_TEST_PROVIDERS } from './testing/deck-runtime-fakes';
import { FakeDeckHost } from './testing/fake-deck-host';

vi.mock('@teensyrom-nx/utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@teensyrom-nx/utils')>();
  return { ...actual, logWarn: vi.fn() };
});

const TUNE: TuneReference = {
  identity: { sidHash: 'hash-1', subtune: 1 },
  title: 'Tune',
  author: 'Author',
  released: '2024',
  subtuneCount: 1,
  byteLength: 10,
};

describe('MixerService', () => {
  let service: MixerService;
  let store: InstanceType<typeof DjStore>;
  let host: FakeDeckHost;

  beforeEach(() => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        ...ENGINE_TEST_PROVIDERS,
        {
          provide: DeckHost,
          useFactory: () => {
            host = new FakeDeckHost(inject(DjStore), inject(PressOrigin));
            return host;
          },
        },
      ],
    });
    store = TestBed.inject(DjStore);
    service = TestBed.inject(MixerService);
  });

  function settle(slot: 'A' | 'B'): void {
    store.setDeckLoaded({ slot, reference: TUNE });
    store.setDeckStatus({ slot, status: 'playing' });
  }

  describe('a deck with a tune on it', () => {
    beforeEach(() => settle('A'));

    it('bounds a knob, keeps it on the panel and sends it as its setting', () => {
      service.setVoiceKnob('A', 1, 'coarse', 200);
      service.setFilterKnob('A', 'cutoff', 300);

      expect(store.deckPanel('A')().voices[1].coarse).toBe(96);
      expect(store.deckPanel('A')().cutoff).toBe(300);
      expect(host.pressesOf('setting')).toEqual([
        expect.objectContaining({ deck: 'A', setting: SETTING.VOICE_2_COARSE, value: 96 }),
        expect.objectContaining({ deck: 'A', setting: SETTING.CUTOFF_OFFSET, value: 300 }),
      ]);
    });

    it('rounds the key to a semitone within an octave of the tune', () => {
      service.setKeySemitones('A', 30);

      expect(store.deckPanel('A')().keySemitones).toBe(12);
      expect(host.pressesOf('setting')).toEqual([
        expect.objectContaining({ setting: SETTING.KEY, value: 12 }),
      ]);
    });

    it('locks a waveform on a press and hands it back on the next', () => {
      service.pressWaveform('A', 0, 'sawtooth');
      expect(store.deckPanel('A')().voices[0].waveformLock).toBe('sawtooth');

      service.pressWaveform('A', 0, 'sawtooth');
      expect(store.deckPanel('A')().voices[0].waveformLock).toBeNull();
      expect(host.pressesOf('setting')).toHaveLength(2);
    });

    it('leaves a lock on a switch to the deck, which decides it against the tune', () => {
      service.pressSwitch('A', 2, 'ring');
      service.setSwitchLocked('A', 2, 'sync', false);

      expect(host.pressesOf('flip-lock')).toEqual([
        expect.objectContaining({ setting: SETTING.VOICE_3_RING_MOD_HOLD }),
        expect.objectContaining({ setting: SETTING.VOICE_3_SYNC_HOLD, lock: false }),
      ]);
    });

    it('ignores a voice that is not there and a value that is not a number', () => {
      service.setVoiceKnob('A', 3, 'coarse', 1);
      service.setVoiceKnob('A', 0, 'coarse', Number.NaN);
      service.setFilterKnob('A', 'resonance', Number.POSITIVE_INFINITY);

      expect(host.presses).toEqual([]);
    });

    it('puts the whole panel home on panic, sent as one change', () => {
      service.setFilterKnob('A', 'cutoff', 300);
      host.presses.length = 0;

      service.panic('A');

      expect(store.deckPanel('A')().cutoff).toBe(0);
      expect(host.pressesOf('settings')).toHaveLength(1);
    });
  });

  describe('a deck with nothing loaded', () => {
    it('refuses every panel control', () => {
      service.setVoiceKnob('B', 0, 'attack', 5);
      service.setFilterKnob('B', 'cutoff', 5);
      service.setKeySemitones('B', 1);
      service.pressWaveform('B', 0, 'sawtooth');
      service.pressFilterMode('B', 'low-pass');
      service.pressSwitch('B', 0, 'sync');

      expect(host.presses).toEqual([]);
      expect(store.deckPanel('B')().cutoff).toBe(0);
    });

    it('still accepts panic', () => {
      service.panic('B');

      expect(host.pressesOf('settings')).toHaveLength(1);
    });
  });

  it('keeps the key display format, which never reaches a deck', () => {
    service.setKeyDisplayFormat('camelot');

    expect(store.keyDisplayFormat()).toBe('camelot');
    expect(host.presses).toEqual([]);
  });
});
