import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { vi } from 'vitest';
import type { DetectedBeatGrid } from '@sidablist/analysis';
import type { Playable, TuneIdentity, TuneReference } from '@sidablist/tunes';
import { FILE_CONTENT_SERVICE, StorageType, type Device } from '@teensyrom-nx/domain';
import { DeviceStore } from '../../device/device-store';
import { DeckHost } from '../host/deck-host';
import { DJ_DESK_FACTORY, type DeskPlacement } from '../host/dj-desk';
import { DjStore } from '../dj-store';
import { MidiSettingsPersistence } from '../midi-settings-persistence';
import type { LoadSource } from '../load-source';
import {
  ASID_SENDER_LINK,
  BEAT_GRID_STORE,
  ENGINE_LOG,
  ENGINE_TIME,
  MIDI_ACCESS,
  TUNE_INSERTER,
  TUNE_RESOLVER,
  type TuneBeatGrids,
} from '../ports';
import type { SenderHealthState } from '../sender/sender-health';
import { SenderSupervisor } from '../sender/sender-supervisor';
import {
  fakeMidiAccess,
  FakeSenderLink,
  recordingPort,
  SID_MODEL_6581,
  sidBytes,
  WRITING_TUNE,
} from './deck-runtime-fakes';
import { FakeTime, ManualWake, RigDesk } from './dj-desk-rig';

const SOURCE: LoadSource = {
  deviceId: '1111',
  storageType: StorageType.Sd,
  path: '/music/tune.sid',
  fileName: 'tune.sid',
};

const SUBTUNES = 3;

/** What a fixture's tune and scan hold beyond the defaults. */
export interface DeskFixtureOptions {
  /** The beat grid the tune's scan found; none by default. */
  readonly beatGrid?: DetectedBeatGrid;
  /** The tune's machine code: the default writes one SID register every frame. */
  readonly payload?: readonly number[];
}

function tuneBytes(payload: readonly number[]): Uint8Array {
  const bytes = sidBytes(SID_MODEL_6581, payload);
  new DataView(bytes.buffer).setUint16(0x0e, SUBTUNES, false);
  return bytes;
}

function playableOf(identity: TuneIdentity, options: DeskFixtureOptions): Playable {
  const payload = options.payload ?? WRITING_TUNE;
  const reference: TuneReference = {
    identity,
    title: `Tune ${identity.sidHash}`,
    author: 'Author',
    released: '2024',
    subtuneCount: SUBTUNES,
    byteLength: tuneBytes(payload).length,
  };
  return {
    reference,
    bytes: tuneBytes(payload),
    index: {
      loopStartFrame: null,
      loopPeriodFrames: null,
      endedAtFrame: null,
      beatGrid: options.beatGrid ?? null,
      tonic: null,
      mode: null,
      camelot: null,
    },
  } as unknown as Playable;
}

/** The host over the real in-process desk, with a tune that writes a SID register every frame and a
 *  wake the spec fires by hand. Call it inside a spec that mocks `@teensyrom-nx/utils`. */
export function createDeskFixture(
  sender: SenderHealthState = 'unavailable',
  options: DeskFixtureOptions = {}
) {
  TestBed.resetTestingModule();
  const time = new FakeTime();
  const wake = new ManualWake();
  const log = { warn: vi.fn(), error: vi.fn() };
  const midi = fakeMidiAccess((id) => (id === 'port-1' ? recordingPort('port-1') : null), []);
  midi.accessState.set('granted');
  let desk: RigDesk | null = null;
  const factory = (
    placement: DeskPlacement,
    fetchTune: (tune: string) => Promise<Uint8Array>
  ): RigDesk => {
    desk = new RigDesk(
      placement,
      { time, wake, log, portFor: (id) => midi.outputPortFor(id) },
      fetchTune
    );
    return desk;
  };

  const beatGrids = {
    load: vi.fn(async (): Promise<TuneBeatGrids | null> => null),
    save: vi.fn(async (_grids: TuneBeatGrids): Promise<void> => undefined),
  };

  TestBed.configureTestingModule({
    providers: [
      DeckHost,
      DjStore,
      { provide: MIDI_ACCESS, useValue: midi },
      { provide: SenderSupervisor, useValue: { state: signal(sender) } },
      { provide: ASID_SENDER_LINK, useValue: new FakeSenderLink() },
      { provide: DeviceStore, useValue: { devices: signal<Device[]>([]) } },
      { provide: ENGINE_TIME, useValue: time },
      { provide: ENGINE_LOG, useValue: log },
      { provide: DJ_DESK_FACTORY, useValue: factory },
      {
        provide: FILE_CONTENT_SERVICE,
        useValue: {
          getFileContent: vi.fn(() =>
            of({
              bytes: tuneBytes(options.payload ?? WRITING_TUNE).buffer,
              byteLength: 0,
              fileName: 'tune.sid',
            })
          ),
        },
      },
      {
        provide: TUNE_INSERTER,
        useValue: {
          insert: vi.fn(
            async (): Promise<TuneReference> =>
              playableOf({ sidHash: 'hash-a', subtune: 1 }, options).reference
          ),
        },
      },
      {
        provide: TUNE_RESOLVER,
        useValue: { resolve: vi.fn(async (id: TuneIdentity) => playableOf(id, options)) },
      },
      { provide: MidiSettingsPersistence, useValue: { scheduleSave: vi.fn() } },
      { provide: BEAT_GRID_STORE, useValue: beatGrids },
    ],
  });

  const store = TestBed.inject(DjStore);
  const host = TestBed.inject(DeckHost);

  const flush = (): Promise<void> => new Promise((done) => setTimeout(done, 0));

  /** Lets promises settle, then runs the package's wake for `ms` of fake time in 5 ms steps. */
  async function run(ms: number): Promise<void> {
    await flush();
    for (let elapsed = 0; elapsed < ms; elapsed += 5) {
      time.ms += 5;
      wake.fire();
      await flush();
    }
  }

  /** Starts the host, loads a tune on `slot` and plays it until the deck reports playing. */
  async function playTune(slot: 'A' | 'B' = 'A'): Promise<RigDesk> {
    host.start();
    for (let pass = 0; pass < 3; pass++) {
      TestBed.flushEffects();
    }
    await host.load(slot, SOURCE);
    await run(300);
    if (desk === null) {
      throw new Error('the host made no desk');
    }
    return desk;
  }

  return { store, host, time, run, playTune, beatGrids, source: SOURCE };
}
