import { signal, type Provider, type WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { InMemorySetStore, InMemoryTuneMemoryStore, createRow, createSet } from '@sidablist/tunes';
import type { TuneReference } from '@sidablist/tunes';
import { ALERT_SERVICE, FILE_CONTENT_SERVICE, type Device } from '@teensyrom-nx/domain';
import { DeviceStore } from '../../../device/device-store';
import { PressOrigin } from '../../bench/press-origin';
import { DeckBindings } from '../../deck-bindings';
import { DeckService } from '../../deck.service';
import { DeckHost } from '../../host/deck-host';
import { DjStore, EMPTY_DECK_LOOPS } from '../../dj-store';
import { MidiSettingsPersistence } from '../../midi-settings-persistence';
import { MixerService } from '../../mixer.service';
import {
  DJ_LIBRARY_STATE_REPOSITORY,
  MIDI_ACCESS,
  MIDI_INPUT,
  MIDI_SETTINGS_REPOSITORY,
  PITCH_BEND_CENTRE,
  SET_STORE,
  TUNE_INSERTER,
  BEAT_GRID_STORE,
  TUNE_MEMORY_STORE,
  TUNE_RESOLVER,
} from '../../ports';
import type {
  IMidiAccess,
  MidiAccessState,
  MidiPermission,
  MidiPortOption,
  MidiSettingsRecord,
} from '../../ports';
import type { Slot } from '../../slot';
import { ENGINE_TEST_PROVIDERS } from '../../testing/deck-runtime-fakes';
import { FakeDeckHost } from '../../testing/fake-deck-host';
import { MappableControls } from '../mappable-controls';
import { FakeMidiInput } from './fake-midi-input';
import type { MidiSource, SourceEvent } from '../mapping.models';
import { MidiControllers } from '../midi-controllers';
import { MidiInputRouter } from '../midi-input-router';
import { MidiLearn } from '../midi-learn';
import { MidiMappingEngine } from '../midi-mapping-engine';
import { MidiMappingStore } from '../midi-mapping-store';
import { MidiMappings } from '../midi-mappings';
import { EMPTY_BEAT_GRID_STORE } from '../../grid/testing/empty-beat-grid-store';

export const EMPTY_SETTINGS: MidiSettingsRecord = {
  controllers: [],
  mappings: [],
  deckBindings: [],
  deckSettings: [],
  send: { lookaheadMs: 15, senderEnabled: true },
};

const TUNE: TuneReference = {
  identity: { sidHash: 'hash-1', subtune: 1 },
  title: 'Test Tune',
  author: 'Test Author',
  released: '2024 Test',
  subtuneCount: 3,
  byteLength: 1234,
};

export interface MappingHarness {
  readonly djStore: InstanceType<typeof DjStore>;
  readonly mappingStore: InstanceType<typeof MidiMappingStore>;
  readonly controls: MappableControls;
  readonly engine: MidiMappingEngine;
  readonly mappings: MidiMappings;
  readonly deckService: DeckService;
  readonly mixerService: MixerService;
  readonly persistence: MidiSettingsPersistence;
  readonly controllers: MidiControllers;
  readonly learn: MidiLearn;
  readonly router: MidiInputRouter;
  readonly midiInput: FakeMidiInput;
  readonly accessState: WritableSignal<MidiAccessState>;
  readonly requestAccess: ReturnType<typeof vi.fn>;
  /** The host the services press into: what reaches it is kept, and nothing plays. */
  readonly host: FakeDeckHost;
  /** What `TUNE_RESOLVER.resolve` answers; unset it answers nothing. */
  readonly resolve: ReturnType<typeof vi.fn>;
  readonly alerts: { warning: ReturnType<typeof vi.fn>; error: ReturnType<typeof vi.fn> };
  readonly repository: { load: ReturnType<typeof vi.fn>; save: ReturnType<typeof vi.fn> };
  /** Puts a tune on the slot at a settled status, which is what makes its controls live. */
  makeShapeable(slot: Slot): void;
  /** Gives the slot `count` cue markers (ids `marker-0`…), with the one at `selectedIndex`
   *  selected, or none when it is null. The harness loads no tune into the engine, so a marker
   *  cannot be captured through `addMarker`. */
  seedMarkers(slot: Slot, count: number, selectedIndex?: number | null): void;
  /** Makes a current set of `count` rows (ids `row-0`…) with the one at `selectedIndex` selected, or
   *  none when it is null. */
  seedSetRows(count: number, selectedIndex?: number | null): void;
}

/**
 * The mapping TestBed: the real stores, services, engine and mappable controls over the real
 * host's collaborators, with fakes at the ports — the settings repository, MIDI access, the alert
 * service and the tune sources — and a fake host in place of the DJ package: a spec asserts on what
 * reaches it. `DeckBindings` is the one non-port fake: nothing here binds a cartridge.
 */
export function setUpMappingHarness(
  settings: MidiSettingsRecord = EMPTY_SETTINGS,
  providers: Provider[] = []
): MappingHarness {
  const repository = {
    load: vi.fn().mockResolvedValue(settings),
    save: vi.fn().mockResolvedValue(undefined),
  };
  const midiInput = new FakeMidiInput();
  const alerts = { warning: vi.fn(), error: vi.fn() };
  const accessState = signal<MidiAccessState>('granted');
  const requestAccess = vi.fn(async (): Promise<void> => accessState.set('granted'));
  const midiAccess: IMidiAccess = {
    accessState,
    ports: signal<readonly MidiPortOption[]>([]),
    lastError: signal<string | null>(null),
    queryPermission: (): Promise<MidiPermission> => Promise.resolve('granted'),
    requestAccess,
    holderOf: (): string | null => null,
    claim: (): boolean => true,
    release: (): void => undefined,
    outputPortFor: () => null,
  };
  const resolve = vi.fn();

  TestBed.configureTestingModule({
    providers: [
      { provide: MIDI_SETTINGS_REPOSITORY, useValue: repository },
      { provide: ALERT_SERVICE, useValue: alerts },
      {
        provide: DeckBindings,
        useValue: { hydrate: vi.fn(), bindDevice: vi.fn(), enableMidi: vi.fn(), identify: vi.fn() },
      },
      ...ENGINE_TEST_PROVIDERS,
      { provide: DeckHost, useFactory: () => host },
      { provide: MIDI_ACCESS, useValue: midiAccess },
      { provide: MIDI_INPUT, useValue: midiInput },
      { provide: FILE_CONTENT_SERVICE, useValue: { getFileContent: vi.fn() } },
      { provide: TUNE_INSERTER, useValue: { insert: vi.fn() } },
      { provide: TUNE_RESOLVER, useValue: { resolve } },
      { provide: SET_STORE, useFactory: () => new InMemorySetStore() },
      { provide: TUNE_MEMORY_STORE, useFactory: () => new InMemoryTuneMemoryStore() },
      { provide: BEAT_GRID_STORE, useValue: EMPTY_BEAT_GRID_STORE },
      {
        provide: DJ_LIBRARY_STATE_REPOSITORY,
        useValue: { load: vi.fn().mockResolvedValue(null), save: vi.fn().mockResolvedValue(undefined) },
      },
      { provide: DeviceStore, useValue: { usableDevices: signal<Device[]>([]) } },
      ...providers,
    ],
  });

  const djStore = TestBed.inject(DjStore);
  const host = new FakeDeckHost(djStore, TestBed.inject(PressOrigin));
  return {
    djStore,
    mappingStore: TestBed.inject(MidiMappingStore),
    controls: TestBed.inject(MappableControls),
    engine: TestBed.inject(MidiMappingEngine),
    mappings: TestBed.inject(MidiMappings),
    deckService: TestBed.inject(DeckService),
    mixerService: TestBed.inject(MixerService),
    persistence: TestBed.inject(MidiSettingsPersistence),
    controllers: TestBed.inject(MidiControllers),
    learn: TestBed.inject(MidiLearn),
    router: TestBed.inject(MidiInputRouter),
    midiInput,
    accessState,
    requestAccess,
    host,
    resolve,
    alerts,
    repository,
    makeShapeable: (slot) => {
      djStore.setDeckLoaded({ slot, reference: TUNE });
      djStore.setDeckStatus({ slot, status: 'paused' });
    },
    seedSetRows: (count, selectedIndex = 0) => {
      const rows = Array.from({ length: count }, (_, index) =>
        createRow({
          id: `row-${index}`,
          tune: {
            sidHash: `hash-${index}`,
            title: `Tune ${index}`,
            author: 'Author',
            released: '',
            subtuneCount: 1,
            byteLength: 1,
          },
          memory: null,
          startSubtune: 1,
        })
      );
      const set = {
        ...createSet({ id: 'set-1', placeholder: 'Set 1', now: '2026-01-01T00:00:00.000Z' }),
        rows,
      };
      djStore.setSetsLibrary({ summaries: [], current: set });
      djStore.putOpenSet({ set });
      djStore.selectSetRow({ rowId: rows[selectedIndex ?? -1]?.id ?? null, turned: false });
    },
    seedMarkers: (slot, count, selectedIndex = 0) => {
      const markers = Array.from({ length: count }, (_, index) => ({
        id: `marker-${index}`,
        name: null,
        start: { frame: index * 100, offsetFrames: 0 },
        end: null,
        voices: [],
        settings: null,
        ownSettings: false,
        wraps: false,
        ready: true,
      }));
      djStore.setDeckLoops({
        slot,
        loops: {
          ...EMPTY_DECK_LOOPS,
          markers,
          selectedId: markers[selectedIndex ?? -1]?.id ?? null,
        },
      });
    },
  };
}

export const LAUNCH_CONTROL = 'launch-control';

export function ccSource(number: number, channel = 1, controllerId = LAUNCH_CONTROL): MidiSource {
  return { controllerId, channel, kind: 'cc', number };
}

export function noteSource(number: number, channel = 1, controllerId = LAUNCH_CONTROL): MidiSource {
  return { controllerId, channel, kind: 'note', number };
}

/** A CC message; it reads as a key down from 64 up. */
export function cc(
  number: number,
  value: number,
  channel = 1,
  controllerId = LAUNCH_CONTROL,
  timeStampMs = 0
): SourceEvent {
  return { ...ccSource(number, channel, controllerId), value, pressed: value >= 64, timeStampMs };
}

/** A note message; velocity 0 is the release. */
export function note(
  number: number,
  velocity: number,
  channel = 1,
  controllerId = LAUNCH_CONTROL,
  timeStampMs = 0
): SourceEvent {
  return {
    ...noteSource(number, channel, controllerId),
    value: velocity,
    pressed: velocity > 0,
    timeStampMs,
  };
}

export function pitchBendSource(channel = 1, controllerId = LAUNCH_CONTROL): MidiSource {
  return { controllerId, channel, kind: 'pitch-bend', number: 0 };
}

/** A pitch bend message (0–16383); it reads as a finger down anywhere but centre. */
export function pitchBend(
  value: number,
  timeStampMs = 0,
  channel = 1,
  controllerId = LAUNCH_CONTROL
): SourceEvent {
  return {
    ...pitchBendSource(channel, controllerId),
    value,
    pressed: value !== PITCH_BEND_CENTRE,
    timeStampMs,
  };
}
