import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ASID_SENDER_IDENTITY,
  ASID_SENDER_PROTOCOL_VERSION,
} from '@teensyrom-nx/asid-sender-protocol';
import { ALERT_SERVICE, type IAlertService } from '@teensyrom-nx/domain';
import { DeckPlacement } from '../host/deck-placement';
import { ASID_SENDER_LINK, MIDI_ACCESS, MIDI_SETTINGS_REPOSITORY } from '../ports';
import type { IMidiSettingsRepository, SendSettingsRecord } from '../ports';
import { DjStore } from '../dj-store';
import { MidiSettingsPersistence } from '../midi-settings-persistence';
import {
  ENGINE_TEST_PROVIDERS,
  FakeSenderLink,
  fakeMidiAccess,
} from '../testing/deck-runtime-fakes';
import {
  SENDER_LOOKAHEAD_CEILING_MS,
  SENDER_LOOKAHEAD_FLOOR_MS,
  SENDER_SCHEDULE_AHEAD_MS,
} from './deck-send-route';
import { SenderSupervisor } from './sender-supervisor';
import { START_GRACE_MS, TICK_MS } from './sender-health';

describe('SenderSupervisor', () => {
  let supervisor: SenderSupervisor;
  let link: FakeSenderLink;
  let alertService: { warning: ReturnType<typeof vi.fn>; info: ReturnType<typeof vi.fn> };
  let nowMs: number;
  let savedSend: SendSettingsRecord;
  let holdLoad: Promise<void> | null;
  let repository: IMidiSettingsRepository;
  let placement: ReturnType<typeof signal<'sender' | 'in-process' | null>>;

  const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve));

  beforeEach(() => {
    nowMs = 100_000;
    vi.spyOn(performance, 'now').mockImplementation(() => nowMs);
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    link = new FakeSenderLink([]);
    alertService = { warning: vi.fn(), info: vi.fn() };
    savedSend = { lookaheadMs: SENDER_SCHEDULE_AHEAD_MS, senderEnabled: true };
    holdLoad = null;
    placement = signal(null);
    repository = {
      load: async () => {
        await holdLoad;
        return {
          controllers: [],
          mappings: [],
          deckBindings: [],
          deckSettings: [],
          send: savedSend,
        };
      },
      save: async () => undefined,
    };

    TestBed.configureTestingModule({
      providers: [
        { provide: MIDI_SETTINGS_REPOSITORY, useValue: repository },
        { provide: ASID_SENDER_LINK, useValue: link },
        { provide: ALERT_SERVICE, useValue: alertService as unknown as IAlertService },
        ...ENGINE_TEST_PROVIDERS,
        { provide: DeckPlacement, useValue: { placement: placement.asReadonly() } },
        { provide: MIDI_ACCESS, useValue: fakeMidiAccess(() => null, []) },
      ],
    });
    supervisor = TestBed.inject(SenderSupervisor);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** Starts the supervisor, lets the saved settings land, then runs the grant effect. */
  async function startSettled(): Promise<void> {
    supervisor.start();
    await settle();
    TestBed.flushEffects();
  }

  /** The link tick and the sender's answer to it, once every 250 ms for `ms`. */
  function elapse(ms: number): void {
    for (let elapsed = 0; elapsed < ms; elapsed += TICK_MS) {
      nowMs += TICK_MS;
      link.emit({ kind: 'tick' });
      link.emit({ kind: 'pong' });
    }
  }

  function frameLoads(tokens: readonly string[] = ['1234', '5678']): void {
    link.emit({ kind: 'loaded' });
    link.emit({
      kind: 'hello',
      identity: ASID_SENDER_IDENTITY,
      version: ASID_SENDER_PROTOCOL_VERSION,
    });
    link.emit({ kind: 'outputs', tokens });
    link.emit({ kind: 'ready', midi: true });
  }

  /** Starts the supervisor and brings the sender up through its own-thread test. */
  async function bringUp(): Promise<void> {
    await startSettled();
    frameLoads();
    elapse(TICK_MS);
    link.settleSelfTest('passed');
    await settle();
  }

  function fail(): void {
    link.emit({ kind: 'fault', fault: 'midi-lost', detail: 'unplugged' });
  }

  describe('starting', () => {
    it('opens the frame once MIDI is granted, and only once however often it is started', async () => {
      supervisor.start();
      supervisor.start();
      await settle();
      TestBed.flushEffects();
      TestBed.flushEffects();

      expect(link.starts).toBe(1);
      expect(link.opens).toBe(1);
      expect(supervisor.state()).toBe('opening');
    });

    it('opens nothing until MIDI is granted', async () => {
      const access = TestBed.inject(MIDI_ACCESS) as ReturnType<typeof fakeMidiAccess>;
      access.accessState.set('requesting');

      await startSettled();
      expect(link.opens).toBe(0);
      expect(supervisor.state()).toBe('idle');

      access.accessState.set('granted');
      TestBed.flushEffects();
      expect(link.opens).toBe(1);
    });
  });

  describe('coming up and going down', () => {
    it('comes up through its own-thread test and leaves the decks where the placement put them', async () => {
      await bringUp();

      expect(supervisor.state()).toBe('up');
      expect(link.closes).toBe(0);
    });

    it('takes the cartridges the sender lists as its own business, whatever it lists', async () => {
      await bringUp();

      expect(() => link.emit({ kind: 'outputs', tokens: ['9999'] })).not.toThrow();
      expect(supervisor.state()).toBe('up');
    });

    it('closes the frame when the sender fails, and still opens it again to retry', async () => {
      await bringUp();

      fail();

      expect(supervisor.state()).toBe('down');
      expect(link.closes).toBe(1);

      elapse(5000);
      expect(link.opens).toBeGreaterThan(1);
    });

    it('still gets through the failure when closing the frame throws', async () => {
      await bringUp();
      vi.spyOn(link, 'close').mockImplementation(() => {
        throw new Error('frame already gone');
      });

      expect(() => fail()).not.toThrow();
      expect(supervisor.state()).toBe('down');
    });

    it('breaks on purpose the way a real failure does', async () => {
      await bringUp();

      supervisor.breakOnPurpose();

      expect(supervisor.state()).toBe('down');
      expect(link.closes).toBe(1);
    });

    it('holds off the own-thread test while a deck plays, reading it from the store', async () => {
      const store = TestBed.inject(DjStore);
      await startSettled();
      store.setDeckStatus({ slot: 'A', status: 'playing' });
      frameLoads();
      elapse(TICK_MS);
      expect(link.canHold).toHaveLength(0);

      store.setDeckStatus({ slot: 'A', status: 'stopped' });
      elapse(TICK_MS);

      expect(link.canHold).toHaveLength(1);
      expect(link.canHold[0]()).toBe(true);
    });
  });

  describe('the alerts', () => {
    it('tells a helper session the decks are silent as soon as the helper fails, grace or not', async () => {
      await bringUp();
      placement.set('sender');

      fail();

      expect(alertService.warning).toHaveBeenCalledExactlyOnceWith(
        expect.stringContaining('decks are silent')
      );
      expect(alertService.info).not.toHaveBeenCalled();
    });

    it('says once that the helper has not come back, after the failure and five failed retries', async () => {
      await bringUp();
      placement.set('sender');

      fail();
      elapse(25_000);
      expect(alertService.warning).toHaveBeenCalledTimes(1);

      elapse(120_000);
      expect(alertService.warning).toHaveBeenCalledTimes(2);
      expect(alertService.warning).toHaveBeenLastCalledWith(
        expect.stringContaining('has not come back')
      );
      elapse(120_000);
      expect(alertService.warning).toHaveBeenCalledTimes(2);
      expect(alertService.info).not.toHaveBeenCalled();
    });

    it('counts the failures again once the helper has been up', async () => {
      await bringUp();
      placement.set('sender');
      fail();
      elapse(1000);
      frameLoads();
      expect(supervisor.state()).toBe('up');

      fail();

      expect(alertService.warning).toHaveBeenCalledTimes(2);
    });

    it('stays quiet about a helper that fails or comes up late under decks on this page', async () => {
      await startSettled();
      placement.set('in-process');
      elapse(START_GRACE_MS + 20_000);
      while (supervisor.state() !== 'opening') {
        elapse(TICK_MS);
      }

      frameLoads();
      elapse(TICK_MS);
      link.settleSelfTest('passed');
      await settle();
      expect(supervisor.state()).toBe('up');
      fail();

      expect(alertService.warning).not.toHaveBeenCalled();
      expect(alertService.info).not.toHaveBeenCalled();
    });

    it('warns that the helper is not available when the own-thread test fails', async () => {
      await startSettled();
      frameLoads();
      elapse(TICK_MS);

      link.settleSelfTest('failed');
      await settle();

      expect(link.closes).toBe(1);
      expect(alertService.warning).toHaveBeenCalledExactlyOnceWith(
        "Timing helper isn't available here. Playing with standard timing."
      );
    });
  });

  describe('the saved settings', () => {
    it('opens nothing before the settings land, however early MIDI is granted', async () => {
      let release: () => void = () => undefined;
      holdLoad = new Promise<void>((resolve) => (release = resolve));

      supervisor.start();
      await settle();
      TestBed.flushEffects();
      expect(link.opens).toBe(0);
      expect(supervisor.state()).toBe('idle');

      release();
      await settle();
      TestBed.flushEffects();
      expect(link.opens).toBe(1);
    });

    it('takes the saved lookahead into the store, where the host reads it', async () => {
      savedSend = { lookaheadMs: SENDER_LOOKAHEAD_CEILING_MS, senderEnabled: true };

      await startSettled();

      expect(supervisor.settings().lookaheadMs).toBe(SENDER_LOOKAHEAD_CEILING_MS);
    });

    it('clamps a saved lookahead outside the range', async () => {
      savedSend = { lookaheadMs: SENDER_LOOKAHEAD_FLOOR_MS - 10, senderEnabled: true };

      await startSettled();

      expect(supervisor.settings().lookaheadMs).toBe(SENDER_LOOKAHEAD_FLOOR_MS);
    });

    it('never opens when the saved switch is off, and reads off before and after the grant', async () => {
      savedSend = { lookaheadMs: SENDER_SCHEDULE_AHEAD_MS, senderEnabled: false };
      const access = TestBed.inject(MIDI_ACCESS) as ReturnType<typeof fakeMidiAccess>;
      access.accessState.set('requesting');

      supervisor.start();
      await settle();
      TestBed.flushEffects();
      expect(supervisor.state()).toBe('off');

      access.accessState.set('granted');
      TestBed.flushEffects();
      elapse(5000);

      expect(supervisor.state()).toBe('off');
      expect(link.opens).toBe(0);
      expect(link.starts).toBe(0);
      expect(supervisor.settings().senderEnabled).toBe(false);
      expect(alertService.warning).not.toHaveBeenCalled();
    });

    it('does not save what it just loaded', async () => {
      const scheduleSave = vi.spyOn(TestBed.inject(MidiSettingsPersistence), 'scheduleSave');

      await startSettled();

      expect(scheduleSave).not.toHaveBeenCalled();
    });
  });

  describe('setLookahead', () => {
    let scheduleSave: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
      scheduleSave = vi
        .spyOn(TestBed.inject(MidiSettingsPersistence), 'scheduleSave')
        .mockImplementation(() => undefined);
    });

    it('lands in the store, where the host keeps every deck output at it, and is saved', async () => {
      await startSettled();

      supervisor.setLookahead(25);

      expect(supervisor.settings().lookaheadMs).toBe(25);
      expect(scheduleSave).toHaveBeenCalledTimes(1);
    });

    it('clamps to the floor and the ceiling', async () => {
      await startSettled();

      supervisor.setLookahead(SENDER_LOOKAHEAD_FLOOR_MS - 1);
      expect(supervisor.settings().lookaheadMs).toBe(SENDER_LOOKAHEAD_FLOOR_MS);

      supervisor.setLookahead(SENDER_LOOKAHEAD_CEILING_MS + 1);
      expect(supervisor.settings().lookaheadMs).toBe(SENDER_LOOKAHEAD_CEILING_MS);
    });
  });

  describe('setEnabled', () => {
    let scheduleSave: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
      scheduleSave = vi
        .spyOn(TestBed.inject(MidiSettingsPersistence), 'scheduleSave')
        .mockImplementation(() => undefined);
    });

    describe('before the decks are placed', () => {
      it('off closes the sender and is saved', async () => {
        await bringUp();

        supervisor.setEnabled(false);

        expect(supervisor.state()).toBe('off');
        expect(link.closes).toBe(1);
        expect(supervisor.settings().senderEnabled).toBe(false);
        expect(scheduleSave).toHaveBeenCalledTimes(1);
        expect(alertService.warning).not.toHaveBeenCalled();
      });

      it('on opens it again', async () => {
        await bringUp();
        supervisor.setEnabled(false);

        supervisor.setEnabled(true);
        expect(supervisor.state()).toBe('opening');
        expect(link.opens).toBe(2);
        frameLoads();
        elapse(TICK_MS);
        await settle();

        expect(supervisor.state()).toBe('up');
        expect(supervisor.settings().senderEnabled).toBe(true);
        expect(scheduleSave).toHaveBeenCalledTimes(2);
      });
    });

    describe('once the decks are placed', () => {
      it.each(['sender', 'in-process'] as const)(
        'off with the decks running %s is only saved: nothing is closed, nothing alerts',
        async (where) => {
          await bringUp();
          placement.set(where);

          supervisor.setEnabled(false);

          expect(supervisor.state()).toBe('up');
          expect(link.closes).toBe(0);
          expect(supervisor.settings().senderEnabled).toBe(false);
          expect(scheduleSave).toHaveBeenCalledTimes(1);
          expect(alertService.warning).not.toHaveBeenCalled();
        }
      );

      it('on is only saved, too', async () => {
        await bringUp();
        placement.set('sender');
        supervisor.setEnabled(false);

        supervisor.setEnabled(true);

        expect(link.opens).toBe(1);
        expect(supervisor.settings().senderEnabled).toBe(true);
        expect(scheduleSave).toHaveBeenCalledTimes(2);
      });
    });
  });
});

describe('SenderSupervisor with no link', () => {
  it('does nothing when started', () => {
    TestBed.configureTestingModule({
      providers: [
        { provide: MIDI_SETTINGS_REPOSITORY, useValue: {} },
        { provide: ALERT_SERVICE, useValue: { warning: vi.fn(), info: vi.fn() } },
        { provide: MIDI_ACCESS, useValue: fakeMidiAccess(() => null) },
        ...ENGINE_TEST_PROVIDERS,
      ],
    });
    const supervisor = TestBed.inject(SenderSupervisor);

    supervisor.start();
    TestBed.flushEffects();

    expect(supervisor.state()).toBe('idle');
  });
});
