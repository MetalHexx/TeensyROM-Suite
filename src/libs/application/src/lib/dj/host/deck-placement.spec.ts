import { signal, type WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LogType, logInfo } from '@teensyrom-nx/utils';
import { DjStore } from '../dj-store';
import { ASID_SENDER_LINK, MIDI_ACCESS, type MidiAccessState } from '../ports';
import { START_GRACE_MS, type SenderHealthState } from '../sender/sender-health';
import { SenderSupervisor } from '../sender/sender-supervisor';
import { FakeSenderLink } from '../testing/deck-runtime-fakes';
import { DeckPlacement } from './deck-placement';

vi.mock('@teensyrom-nx/utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@teensyrom-nx/utils')>();
  return { ...actual, logInfo: vi.fn() };
});

describe('DeckPlacement', () => {
  let access: WritableSignal<MidiAccessState>;
  let sender: WritableSignal<SenderHealthState>;
  let store: InstanceType<typeof DjStore>;
  let placement: DeckPlacement;

  function configure(withLink = true): void {
    TestBed.resetTestingModule();
    access = signal<MidiAccessState>('idle');
    sender = signal<SenderHealthState>('idle');
    TestBed.configureTestingModule({
      providers: [
        DeckPlacement,
        DjStore,
        { provide: MIDI_ACCESS, useValue: { accessState: access } },
        { provide: SenderSupervisor, useValue: { state: sender } },
        ...(withLink ? [{ provide: ASID_SENDER_LINK, useValue: new FakeSenderLink() }] : []),
      ],
    });
    store = TestBed.inject(DjStore);
    placement = TestBed.inject(DeckPlacement);
    placement.start();
    TestBed.flushEffects();
  }

  function settle(): void {
    TestBed.flushEffects();
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(logInfo).mockClear();
    configure();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('waits while MIDI has not been granted or refused', () => {
    access.set('requesting');
    sender.set('up');
    settle();

    expect(placement.placement()).toBeNull();
  });

  it.each<MidiAccessState>(['denied', 'unsupported'])(
    'runs the decks in-process at once when MIDI is %s',
    (state) => {
      access.set(state);
      settle();

      expect(placement.placement()).toBe('in-process');
    }
  );

  it('runs the decks on the sender when MIDI is granted and the sender is up', () => {
    access.set('granted');
    sender.set('up');
    settle();

    expect(placement.placement()).toBe('sender');
  });

  it('runs the decks in-process when the DJ has the timing helper switched off', () => {
    store.setSendSettings({ senderEnabled: false });
    access.set('granted');
    sender.set('up');
    settle();

    expect(placement.placement()).toBe('in-process');
  });

  it.each<SenderHealthState>(['unavailable', 'off', 'parked'])(
    'runs the decks in-process at once when the sender is %s',
    (state) => {
      access.set('granted');
      sender.set(state);
      settle();

      expect(placement.placement()).toBe('in-process');
    }
  );

  it('runs the decks in-process when there is no sender link at all', () => {
    configure(false);
    access.set('granted');
    sender.set('up');
    settle();

    expect(placement.placement()).toBe('in-process');
  });

  it('waits for a sender that is still coming up, and takes it once it is up inside the start window', () => {
    access.set('granted');
    sender.set('opening');
    settle();
    vi.advanceTimersByTime(START_GRACE_MS - 1);
    expect(placement.placement()).toBeNull();

    sender.set('up');
    settle();

    expect(placement.placement()).toBe('sender');
  });

  it('runs the decks in-process when the sender is not up by the end of the start window, and never moves them', () => {
    access.set('granted');
    sender.set('opening');
    settle();

    vi.advanceTimersByTime(START_GRACE_MS);
    expect(placement.placement()).toBe('in-process');

    sender.set('up');
    settle();
    expect(placement.placement()).toBe('in-process');
  });

  it('logs a change of the timing helper switch after the decision, and leaves the decks where they are', () => {
    access.set('granted');
    sender.set('up');
    settle();
    vi.mocked(logInfo).mockClear();

    store.setSendSettings({ senderEnabled: false });
    settle();

    expect(placement.placement()).toBe('sender');
    expect(logInfo).toHaveBeenCalledWith(LogType.Midi, expect.stringContaining('next start'));
  });

  describe('the helper under decks placed on it', () => {
    beforeEach(() => {
      access.set('granted');
      sender.set('up');
      settle();
    });

    it('is down from the failure until the sender is up again, through every reopen', () => {
      expect(placement.helper()).toBe('up');

      sender.set('down');
      settle();
      expect(placement.helper()).toBe('down');

      sender.set('opening');
      settle();
      expect(placement.helper()).toBe('down');

      sender.set('up');
      settle();
      expect(placement.helper()).toBe('up');
    });

    it('stays up for decks that run on this page, whatever the sender does', () => {
      configure();
      access.set('granted');
      sender.set('unavailable');
      settle();

      sender.set('up');
      settle();
      sender.set('down');
      settle();

      expect(placement.placement()).toBe('in-process');
      expect(placement.helper()).toBe('up');
    });
  });
});
