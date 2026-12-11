import { signal, type WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NTSC_PHI2_HZ, PAL_PHI2_HZ } from '@sidablist/core';
import type { Playable, TuneIdentity, TuneReference } from '@sidablist/tunes';
import {
  DeviceVideoStandard,
  FILE_CONTENT_SERVICE,
  StorageType,
  type Device,
} from '@teensyrom-nx/domain';
import { logError, logWarn } from '@teensyrom-nx/utils';
import { DeviceStore } from '../../device/device-store';
import { PressOrigin } from '../bench/press-origin';
import { DjStore } from '../dj-store';
import {
  BEAT_GRID_STORE,
  ENGINE_LOG,
  ENGINE_TIME,
  MIDI_ACCESS,
  TUNE_INSERTER,
  TUNE_RESOLVER,
  type MidiAccessState,
} from '../ports';
import type { LoadSource } from '../load-source';
import type { SenderHealthState } from '../sender/sender-health';
import { SenderSupervisor } from '../sender/sender-supervisor';
import { ASID_SENDER_LINK } from '../ports';
import {
  fakeMidiAccess,
  FakeSenderLink,
  recordingPort,
  SID_MODEL_6581,
  WRITING_TUNE,
  sidBytes,
  type FakeMidiAccess,
  type RecordingPort,
} from '../testing/deck-runtime-fakes';
import { FakeTime, ManualWake, RigDesk } from '../testing/dj-desk-rig';
import { DeckHost } from './deck-host';
import { DJ_DESK_FACTORY, type DeskPlacement } from './dj-desk';

vi.mock('@teensyrom-nx/utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@teensyrom-nx/utils')>();
  return { ...actual, logWarn: vi.fn(), logError: vi.fn(), logInfo: vi.fn() };
});

const SOURCE: LoadSource = {
  deviceId: '1111',
  storageType: StorageType.Sd,
  path: '/music/tune.sid',
  fileName: 'tune.sid',
};

const SUBTUNES = 3;

/** A tune with `SUBTUNES` subtunes, whose play call writes a SID register every frame. */
function tuneBytes(): Uint8Array {
  const bytes = sidBytes(SID_MODEL_6581, WRITING_TUNE);
  new DataView(bytes.buffer).setUint16(0x0e, SUBTUNES, false);
  return bytes;
}

function referenceOf(hash: string, subtune = 1): TuneReference {
  return {
    identity: { sidHash: hash, subtune },
    title: `Tune ${hash}`,
    author: 'Author',
    released: '2024',
    subtuneCount: SUBTUNES,
    byteLength: tuneBytes().length,
  };
}

function playableOf(identity: TuneIdentity): Playable {
  return {
    reference: referenceOf(identity.sidHash, identity.subtune),
    bytes: tuneBytes(),
    index: {
      loopStartFrame: null,
      loopPeriodFrames: null,
      endedAtFrame: null,
      beatGrid: null,
      tonic: null,
      mode: null,
      camelot: null,
    },
  } as unknown as Playable;
}

const PORT_NAME = { id: 'port-1', name: 'TeensyROM-1111', manufacturer: 'Acme' };

function device(videoStandard?: DeviceVideoStandard): Device {
  return { deviceId: '1111', name: 'TR-1111', videoStandard } as Device;
}

describe('DeckHost', () => {
  let store: InstanceType<typeof DjStore>;
  let host: DeckHost;
  let midi: FakeMidiAccess;
  let senderState: WritableSignal<SenderHealthState>;
  let devices: WritableSignal<Device[]>;
  let port: RecordingPort;
  let desk: RigDesk | null;
  let factory: ReturnType<typeof vi.fn>;
  let time: FakeTime;
  let wake: ManualWake;
  let log: { warn: ReturnType<typeof vi.fn>; error: ReturnType<typeof vi.fn> };
  let resolve: ReturnType<typeof vi.fn>;
  let insert: ReturnType<typeof vi.fn>;
  let hashOfNextDrop: string;

  function configure(options: { access?: MidiAccessState; sender?: SenderHealthState } = {}): void {
    TestBed.resetTestingModule();
    desk = null;
    hashOfNextDrop = 'hash-a';
    time = new FakeTime();
    wake = new ManualWake();
    log = { warn: vi.fn(), error: vi.fn() };
    port = recordingPort('port-1');
    midi = fakeMidiAccess((id) => (id === 'port-1' ? port : null), [PORT_NAME]);
    midi.accessState.set(options.access ?? 'granted');
    senderState = signal<SenderHealthState>(options.sender ?? 'unavailable');
    devices = signal<Device[]>([device()]);
    resolve = vi.fn(async (identity: TuneIdentity) => playableOf(identity));
    insert = vi.fn(async () => referenceOf(hashOfNextDrop));
    factory = vi.fn(
      (placement: DeskPlacement, fetchTune: (tune: string) => Promise<Uint8Array>) => {
        desk = new RigDesk(
          placement,
          { time, wake, log, portFor: (id) => midi.outputPortFor(id) },
          fetchTune
        );
        return desk;
      }
    );

    TestBed.configureTestingModule({
      providers: [
        DeckHost,
        DjStore,
        { provide: MIDI_ACCESS, useValue: midi },
        { provide: SenderSupervisor, useValue: { state: senderState } },
        { provide: ASID_SENDER_LINK, useValue: new FakeSenderLink() },
        { provide: DeviceStore, useValue: { devices } },
        { provide: ENGINE_TIME, useValue: time },
        { provide: ENGINE_LOG, useValue: log },
        { provide: DJ_DESK_FACTORY, useValue: factory },
        {
          provide: FILE_CONTENT_SERVICE,
          useValue: {
            getFileContent: vi.fn(() =>
              of({ bytes: tuneBytes().buffer, byteLength: 0, fileName: 'tune.sid' })
            ),
          },
        },
        { provide: TUNE_INSERTER, useValue: { insert } },
        { provide: TUNE_RESOLVER, useValue: { resolve } },
        { provide: BEAT_GRID_STORE, useValue: { load: vi.fn(async () => null), save: vi.fn() } },
      ],
    });
    store = TestBed.inject(DjStore);
    host = TestBed.inject(DeckHost);
  }

  /** Starts the host and lets the placement and the desk it makes settle. */
  function start(): RigDesk {
    host.start();
    for (let pass = 0; pass < 3; pass++) {
      TestBed.flushEffects();
    }
    if (desk === null) {
      throw new Error('the host made no desk');
    }
    return desk;
  }

  function settleEffects(): void {
    for (let pass = 0; pass < 3; pass++) {
      TestBed.flushEffects();
    }
  }

  /** Lets promises settle, then runs the package's wake for `ms` of fake time in 5 ms steps. */
  async function run(ms: number): Promise<void> {
    await flush();
    for (let elapsed = 0; elapsed < ms; elapsed += 5) {
      time.ms += 5;
      wake.fire();
      await flush();
    }
  }

  async function flush(): Promise<void> {
    await new Promise((done) => setTimeout(done, 0));
  }

  /** The latest output the desk was given for `deck`. */
  function lastOutput(deck: string) {
    return desk?.outputs.filter((output) => output.deck === deck).at(-1)?.request;
  }

  async function playTune(): Promise<RigDesk> {
    const started = start();
    await host.load('A', SOURCE);
    await run(200);
    return started;
  }

  beforeEach(() => {
    configure();
  });

  afterEach(() => {
    TestBed.inject(DeckHost).ngOnDestroy();
    vi.mocked(logWarn).mockClear();
    vi.mocked(logError).mockClear();
  });

  describe('starting', () => {
    it('adds decks A and B and asks for their pictures', () => {
      const started = start();

      expect(started.commandsOf('add-deck').map((c) => c.deck)).toEqual(['A', 'B']);
      expect(started.commandsOf('describe').map((c) => c.deck)).toEqual(['A', 'B']);
      expect(new Set(started.reportsOf('picture').map((p) => p.deck))).toEqual(new Set(['A', 'B']));
    });

    it.each<[SenderHealthState, DeskPlacement]>([
      ['up', 'sender'],
      ['unavailable', 'in-process'],
      ['off', 'in-process'],
    ])('makes the desk for the placement the sender state %s gives', (state, expected) => {
      configure({ sender: state });
      start();

      expect(factory).toHaveBeenCalledOnce();
      expect(factory.mock.calls[0][0]).toBe(expected);
    });

    it('makes no desk until MIDI has been granted or refused', () => {
      configure({ access: 'requesting' });
      host.start();
      settleEffects();
      expect(factory).not.toHaveBeenCalled();

      midi.accessState.set('denied');
      settleEffects();

      expect(factory.mock.calls[0][0]).toBe('in-process');
    });
  });

  describe('loading a tune', () => {
    it('sends one load command and shows the tune playing once the package reports it loaded', async () => {
      const started = start();

      const loading = host.load('A', SOURCE);
      expect(store.decks().A.status).toBe('loading');
      await loading;
      expect(started.commandsOf('load')).toHaveLength(1);
      expect(started.commandsOf('load')[0]).toMatchObject({
        deck: 'A',
        tune: 'hash-a',
        subtune: 1,
        ends: 'playing',
      });
      expect(store.decks().A.status).toBe('loading');

      await run(200);

      expect(store.decks().A.status).toBe('playing');
      expect(store.decks().A.loaded?.identity.sidHash).toBe('hash-a');
      expect(store.decks().A.subtuneCount).toBe(SUBTUNES);
      expect(store.decks().A.busy).toBe(false);
    });

    it('shows a failed load as failed, with the reason', async () => {
      start();
      insert.mockRejectedValueOnce(new Error('not a SID file'));

      await host.load('A', SOURCE);

      expect(store.decks().A.status).toBe('failed');
      expect(store.decks().A.error).toBe('not a SID file');
      expect(store.decks().A.busy).toBe(false);
      expect(desk?.commandsOf('load')).toHaveLength(0);
    });

    it('shows a load the package could not make as failed', async () => {
      const started = start();
      resolve.mockImplementationOnce(async (identity: TuneIdentity) => ({
        ...playableOf(identity),
        bytes: Uint8Array.of(1, 2, 3),
      }));

      await host.load('A', SOURCE);
      await run(50);

      expect(started.reportsOf('load-failed')).toHaveLength(1);
      expect(store.decks().A.status).toBe('failed');
    });

    it('lets a newer load overtake one still waiting, keeping only the newer one', async () => {
      const started = start();
      let release: (playable: Playable) => void = () => undefined;
      resolve.mockImplementationOnce(() => new Promise<Playable>((done) => (release = done)));
      const first = host.load('A', SOURCE);
      await flush();

      hashOfNextDrop = 'hash-b';
      await host.load('A', { ...SOURCE, path: '/music/other.sid' });
      release(playableOf({ sidHash: 'hash-a', subtune: 1 }));
      await first;
      await run(200);

      expect(started.commandsOf('load').map((c) => c.tune)).toEqual(['hash-b']);
      expect(store.decks().A.loaded?.identity.sidHash).toBe('hash-b');
      expect(store.decks().A.status).toBe('playing');
    });

    it('carries the panel, the mutes, the kept speed and the grid the deck has', async () => {
      const started = start();
      const loading = host.load('A', SOURCE);
      store.setDeckPanel({ slot: 'A', patch: { cutoff: 25 } });
      store.setDeckEngineControls({
        slot: 'A',
        speed: 1.2,
        faderSpeed: 1.2,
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

      const [load] = started.commandsOf('load');
      expect(load.speed).toBe(1.2);
      expect(load.settings).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ value: 25 }),
          expect.objectContaining({ value: 1 }),
        ])
      );
    });
  });

  describe('loading for a set row', () => {
    const ROW_TUNE: TuneIdentity = { sidHash: 'hash-a', subtune: 2 };

    it('plays the identity it is given, not the file start subtune, and lets the caller write the load first', async () => {
      const started = start();
      const beforeSend = vi.fn(async () => {
        store.setDeckEngineControls({
          slot: 'A',
          speed: 1.25,
          faderSpeed: 1.25,
          nudging: false,
          nudgeHeld: { up: false, down: false },
          varispeed: false,
          voices: store.decks().A.voices,
        });
      });

      await host.loadTune('A', ROW_TUNE, null, { beforeSend });

      expect(beforeSend).toHaveBeenCalledTimes(1);
      expect(started.commandsOf('load')[0]).toMatchObject({
        deck: 'A',
        tune: 'hash-a',
        subtune: 2,
        speed: 1.25,
      });
    });

    it('fetches the file only when the cache no longer holds the tune, and plays what it brings back', async () => {
      const started = start();
      resolve.mockImplementationOnce(async () => null);
      TestBed.inject(DeviceStore).usableDevices = signal<Device[]>([device()]) as never;

      await host.loadTune('A', ROW_TUNE, SOURCE, {});

      expect(insert).toHaveBeenCalledTimes(1);
      expect(started.commandsOf('load')).toHaveLength(1);
    });

    it.each([
      ['where it was found is unknown', null, 'is not cached and where it was found is unknown'],
      ['the device is not connected', { ...SOURCE, deviceId: '9999' }, 'is not connected'],
    ])('says the tune is unavailable when %s', async (_why, source, reason) => {
      start();
      const onUnavailable = vi.fn();
      resolve.mockImplementationOnce(async () => null);
      TestBed.inject(DeviceStore).usableDevices = signal<Device[]>([device()]) as never;

      await host.loadTune('A', ROW_TUNE, source, { onUnavailable });

      expect(onUnavailable).toHaveBeenCalledWith(expect.stringContaining(reason));
      expect(store.decks().A.status).toBe('failed');
      expect(desk?.commandsOf('load')).toHaveLength(0);
    });

    it('says the tune is unavailable when the file has changed since it was added', async () => {
      start();
      const onUnavailable = vi.fn();
      resolve.mockImplementationOnce(async () => null);
      hashOfNextDrop = 'hash-other';
      TestBed.inject(DeviceStore).usableDevices = signal<Device[]>([device()]) as never;

      await host.loadTune('A', ROW_TUNE, SOURCE, { onUnavailable });

      expect(onUnavailable).toHaveBeenCalledWith(expect.stringContaining('has changed since'));
    });

    it('does not report an ordinary failure as an unavailable tune', async () => {
      start();
      const onUnavailable = vi.fn();
      resolve.mockRejectedValueOnce(new Error('scan failed'));

      await host.loadTune('A', ROW_TUNE, SOURCE, { onUnavailable });

      expect(onUnavailable).not.toHaveBeenCalled();
      expect(store.decks().A.error).toBe('scan failed');
    });

    it('lets a drop pick which subtune of the file plays', async () => {
      const started = start();

      await host.load('A', SOURCE, {
        chooseTune: async (reference) => ({ ...reference.identity, subtune: 3 }),
      });

      expect(started.commandsOf('load')[0]).toMatchObject({ tune: 'hash-a', subtune: 3 });
    });

    it('leaves a load overtaken while its caller was choosing unsent', async () => {
      const started = start();
      let release: (identity: TuneIdentity) => void = () => undefined;
      const choosing = host.load('A', SOURCE, {
        chooseTune: () => new Promise<TuneIdentity>((resolveChoice) => (release = resolveChoice)),
      });
      await flush();

      await host.load('A', SOURCE);
      release({ sidHash: 'hash-a', subtune: 3 });
      await choosing;

      expect(started.commandsOf('load')).toHaveLength(1);
      expect(started.commandsOf('load')[0].subtune).toBe(1);
    });

    it('brings a listing file reference in for a set row, and analyses a tune by identity', async () => {
      start();

      expect((await host.fetchReference(SOURCE)).identity.sidHash).toBe('hash-a');
      expect(insert).toHaveBeenCalledTimes(1);
      await host.fetchReference(SOURCE);
      expect(insert).toHaveBeenCalledTimes(1);

      const onScanStart = vi.fn();
      expect((await host.analyze(ROW_TUNE, onScanStart)).reference.identity).toEqual(ROW_TUNE);
      resolve.mockResolvedValueOnce(null);
      await expect(host.analyze(ROW_TUNE, onScanStart)).rejects.toThrow('no longer available');
    });
  });

  describe('requests and observers', () => {
    it('sends a request to the desk as it is, and drops it without a warning while there is none', () => {
      expect(host.request({ kind: 'describe', deck: 'A' })).toBe(false);
      expect(logWarn).not.toHaveBeenCalled();

      const started = start();
      expect(host.request({ kind: 'keep-deliveries', deck: 'A', capacity: 64 })).toBe(true);

      expect(started.sent.at(-1)).toEqual({ kind: 'keep-deliveries', deck: 'A', capacity: 64 });
    });

    it('tells an observer each press, stamped, and whether a controller caused it', () => {
      start();
      const seen: [string, number | undefined, boolean][] = [];
      const stop = host.onPress((command, fromController) =>
        seen.push([command.kind, command.pressedAtMs, fromController])
      );
      const origin = TestBed.inject(PressOrigin);

      host.play('A');
      origin.begin(1);
      host.pause('A');
      origin.end();
      stop();
      host.stop('A');

      expect(seen).toEqual([
        ['play', time.ms, false],
        ['pause', 1, true],
      ]);
    });

    it('points every deck at a lookahead the bench tries, held to the range, and back at the saved one', () => {
      start();

      host.tryLookahead(100);
      settleEffects();
      expect(lastOutput('A')?.lookaheadMs).toBe(40);
      expect(lastOutput('B')?.lookaheadMs).toBe(40);

      host.tryLookahead(null);
      settleEffects();
      expect(lastOutput('A')?.lookaheadMs).toBe(store.send.lookaheadMs());
    });

    it('says where the decks run and what each is pointed at', () => {
      expect(host.placementOf()).toBeNull();
      start();

      expect(host.placementOf()).toBe('in-process');
      expect(host.outputOf('A')?.lookaheadMs).toBe(store.send.lookaheadMs());
    });
  });

  describe('before the placement is decided', () => {
    beforeEach(() => {
      configure({ access: 'requesting' });
      host.start();
      settleEffects();
    });

    it('holds the load until the desk exists, and shows it loading meanwhile', async () => {
      await host.load('A', SOURCE);
      expect(store.decks().A.status).toBe('loading');
      expect(factory).not.toHaveBeenCalled();

      midi.accessState.set('granted');
      settleEffects();

      expect(desk?.commandsOf('load')).toHaveLength(1);
      await run(200);
      expect(store.decks().A.status).toBe('playing');
    });

    it('holds only the latest load request of a deck', async () => {
      await host.load('A', SOURCE);
      hashOfNextDrop = 'hash-b';
      await host.load('A', { ...SOURCE, path: '/music/other.sid' });

      midi.accessState.set('granted');
      settleEffects();

      expect(desk?.commandsOf('load').map((c) => c.tune)).toEqual(['hash-b']);
    });

    it('drops a press and logs it', () => {
      expect(host.play('A')).toBe(false);

      midi.accessState.set('granted');
      settleEffects();

      expect(logWarn).toHaveBeenCalledWith(expect.stringContaining('play'));
      expect(desk?.commandsOf('play')).toHaveLength(0);
    });

    it('holds the latest output of a deck and sends it with the desk', () => {
      store.setBinding({
        slot: 'A',
        binding: {
          device: { id: '1111', name: 'TR-1111' },
          portId: 'port-1',
          present: true,
          error: null,
        },
      });
      settleEffects();

      midi.accessState.set('granted');
      settleEffects();

      expect(lastOutput('A')?.cartridge).toEqual({ portId: 'port-1', token: '1111' });
    });
  });

  describe('transport', () => {
    it('plays, pauses and stops a loaded deck, stamping each press', async () => {
      const started = await playTune();

      host.pause('A', 1234);
      await run(50);
      expect(store.decks().A.status).toBe('paused');

      host.play('A');
      await run(50);
      expect(store.decks().A.status).toBe('playing');

      host.stop('A');
      await run(50);
      expect(store.decks().A.status).toBe('stopped');

      expect(started.commandsOf('pause')[0].pressedAtMs).toBe(1234);
      expect(started.commandsOf('play')[0].pressedAtMs).toBeTypeOf('number');
    });

    it('seeks to a share of the tune length', async () => {
      const started = await playTune();
      store.setDeckPicture({ slot: 'A', patch: { lengthFrames: 2000 } });

      void host.seekAndLand('A', 25);

      expect(started.commandsOf('seek')[0].frame).toBe(500);
    });

    describe('seeking until it lands', () => {
      /** Settles when `seekAndLand` does; `position` is the playhead the screen paints from then. */
      function watchSeek(percent: number): {
        settled: () => boolean;
        position: () => number | null;
      } {
        let settled = false;
        let position: number | null = null;
        void host.seekAndLand('A', percent).then(() => {
          settled = true;
          position = host.latestUpdate('A')?.position ?? null;
        });
        return { settled: () => settled, position: () => position };
      }

      /** Binds deck A to the cartridge's port, so it plays through the real ASID sink on the
       *  recording port, as it does with a cartridge. Like the sink a deck has with no output, that
       *  sink holds no frames, so the package reports events at once in either case. */
      function bindDeckA(): void {
        store.setBinding({
          slot: 'A',
          binding: {
            device: { id: '1111', name: 'TR-1111' },
            portId: 'port-1',
            present: true,
            error: null,
          },
        });
      }

      /** Runs the wake until `seek` settles, or `steps` of 5 ms are used up. */
      async function runUntilSettled(seek: { settled: () => boolean }, steps = 600): Promise<void> {
        for (let step = 0; step < steps && !seek.settled(); step++) {
          time.ms += 5;
          wake.fire();
          await flush();
        }
      }

      /** The disposers `host.onReport` hands out from now on, each wrapped to count its calls. */
      function watchDisposers(): ReturnType<typeof vi.fn>[] {
        const disposers: ReturnType<typeof vi.fn>[] = [];
        const onReport = host.onReport.bind(host);
        vi.spyOn(host, 'onReport').mockImplementation((listener) => {
          const dispose = vi.fn(onReport(listener));
          disposers.push(dispose);
          return dispose;
        });
        return disposers;
      }

      it.each([
        ['with no cartridge bound', false],
        ['with a cartridge bound', true],
      ])(
        'holds until the playhead is at a target whose image is not held yet, %s',
        async (_name, bound) => {
          if (bound) {
            bindDeckA();
          }
          const started = await playTune();
          store.setDeckPicture({ slot: 'A', patch: { lengthFrames: 2000 } });
          const before = host.latestUpdate('A')?.position ?? 0;

          const seek = watchSeek(25);
          await runUntilSettled(seek);

          expect(started.commandsOf('seek')[0].frame).toBe(500);
          expect(seek.settled()).toBe(true);
          // The deck waited for the image: it reports a landing for the seek only once it is built.
          expect(started.reportsOf('jump-landed').map((e) => e.startFrame)).toContain(500);
          expect(started.reportsOf('picture').at(-1)?.waiting).toBeNull();
          // What the screen paints from is at the target, not where the deck was.
          expect(before).toBeLessThan(500);
          expect(seek.position()).toBeGreaterThanOrEqual(500);
        }
      );

      it('holds until the playhead is back at an earlier target', async () => {
        await playTune();
        store.setDeckPicture({ slot: 'A', patch: { lengthFrames: 2000 } });
        await run(300);
        const before = host.latestUpdate('A')?.position ?? 0;
        expect(before).toBeGreaterThan(20);

        const seek = watchSeek(0);
        await runUntilSettled(seek);

        expect(seek.settled()).toBe(true);
        expect(seek.position()).toBeLessThan(before);
      });

      it('holds until the playhead is at a target the deck holds the image of', async () => {
        const started = await playTune();
        host.press({ kind: 'targets', frames: [500], deck: 'A' });
        await run(300);
        // After the run: a picture the targets change brings sets the tune's own length again.
        store.setDeckPicture({ slot: 'A', patch: { lengthFrames: 2000 } });
        const from = started.reports.length;

        const seek = watchSeek(25);
        await runUntilSettled(seek);

        const after = started.reports.slice(from);
        expect(started.commandsOf('seek')[0].frame).toBe(500);
        expect(seek.settled()).toBe(true);
        // It landed with the press, with no wait for an image.
        expect(after.filter((r) => r.kind === 'picture' && r.waiting !== null)).toHaveLength(0);
        expect(after.filter((r) => r.kind === 'jump-landed')).toHaveLength(0);
        expect(seek.position()).toBeGreaterThanOrEqual(500);
      });

      it('settles for a paused deck with the playhead sampled at the target', async () => {
        const started = await playTune();
        host.pause('A');
        await run(50);
        store.setDeckPicture({ slot: 'A', patch: { lengthFrames: 2000 } });

        const seek = watchSeek(50);
        await runUntilSettled(seek);

        expect(started.commandsOf('seek')[0].frame).toBe(1000);
        expect(seek.settled()).toBe(true);
        expect(store.positions.A()).toBe(1000);
      });

      it("settles for a stopped deck on the package's report of the seek, not the timeout", async () => {
        const started = await playTune();
        host.stop('A');
        await run(50);
        expect(store.decks().A.status).toBe('stopped');
        store.setDeckPicture({ slot: 'A', patch: { lengthFrames: 2000 } });

        const seek = watchSeek(50);
        await runUntilSettled(seek, 20);

        expect(started.commandsOf('seek')[0].frame).toBe(1000);
        expect(started.reportsOf('landed').map((report) => report.command.kind)).toContain('seek');
        expect(seek.settled()).toBe(true);
      });

      it('waits out the timeout for a seek the package refuses, and says nothing of it', async () => {
        const started = start();
        store.setDeckPicture({ slot: 'A', patch: { lengthFrames: 2000 } });
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        try {
          // The deck holds no tune, so the package refuses the press and reports nothing.
          const seek = watchSeek(25);
          await vi.advanceTimersByTimeAsync(4999);

          expect(started.commandsOf('seek')).toHaveLength(1);
          expect(
            started.reportsOf('landed').filter((report) => report.command.kind === 'seek')
          ).toHaveLength(0);
          expect(seek.settled()).toBe(false);

          await vi.advanceTimersByTimeAsync(1);
          expect(seek.settled()).toBe(true);
        } finally {
          vi.useRealTimers();
        }
      });

      it('settles when the deck is paused while its target still waits for the image', async () => {
        const started = await playTune();
        store.setDeckPicture({ slot: 'A', patch: { lengthFrames: 2000 } });

        const seek = watchSeek(25);
        host.pause('A');
        await runUntilSettled(seek);

        // A paused deck never builds the wait, so settling cannot rest on the picture showing none.
        expect(started.reportsOf('picture').at(-1)?.waiting).not.toBeNull();
        expect(store.decks().A.status).toBe('paused');
        expect(seek.settled()).toBe(true);
      });

      it('settles at once when the seek is refused, with no desk or no tune length', async () => {
        store.setDeckPicture({ slot: 'A', patch: { lengthFrames: 2000 } });
        await expect(host.seekAndLand('A', 50)).resolves.toBeUndefined();
        expect(desk).toBeNull();

        const started = start();
        await expect(host.seekAndLand('B', 50)).resolves.toBeUndefined();
        expect(started.commandsOf('seek')).toHaveLength(0);
      });

      it('gives up after five seconds when the package reports nothing more', async () => {
        await playTune();
        store.setDeckPicture({ slot: 'A', patch: { lengthFrames: 2000 } });
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        try {
          // The wake is never fired, so the target's image is never built and the deck never lands.
          const seek = watchSeek(25);

          await vi.advanceTimersByTimeAsync(4999);
          expect(seek.settled()).toBe(false);

          await vi.advanceTimersByTimeAsync(1);
          expect(seek.settled()).toBe(true);
        } finally {
          vi.useRealTimers();
        }
      });

      it('stops listening to reports once it has settled', async () => {
        await playTune();
        store.setDeckPicture({ slot: 'A', patch: { lengthFrames: 2000 } });
        const disposers = watchDisposers();

        const seek = watchSeek(25);
        expect(disposers).toHaveLength(1);
        expect(disposers[0]).not.toHaveBeenCalled();
        await runUntilSettled(seek);

        expect(seek.settled()).toBe(true);
        expect(disposers[0]).toHaveBeenCalledTimes(1);
      });

      it('stops listening, and says so, when the press itself fails', async () => {
        await playTune();
        store.setDeckPicture({ slot: 'A', patch: { lengthFrames: 2000 } });
        host.onPress(() => {
          throw new Error('observer failed');
        });
        const disposers = watchDisposers();

        await expect(host.seekAndLand('A', 25)).rejects.toThrow('observer failed');

        expect(disposers).toHaveLength(1);
        expect(disposers[0]).toHaveBeenCalledTimes(1);
      });

      describe('in the order the reports arrive', () => {
        let started: RigDesk;
        let seek: { settled: () => boolean };

        /** A report of deck A like the package's latest, changed as `patch` says. */
        function pictureWith(patch: { transport: 'playing' | 'paused'; waiting: boolean }) {
          const latest = started
            .reportsOf('picture')
            .filter((p) => p.deck === 'A')
            .at(-1);
          if (latest === undefined) {
            throw new Error('the deck has reported no picture');
          }
          return {
            ...latest,
            transport: patch.transport,
            waiting: patch.waiting ? { startFrame: 500, endFrame: null } : null,
          };
        }

        function updateAt(position: number) {
          const latest = started
            .reportsOf('update')
            .filter((u) => u.deck === 'A')
            .at(-1);
          if (latest === undefined) {
            throw new Error('the deck has reported no update');
          }
          return { ...latest, position };
        }

        function landedSeek() {
          const command = { kind: 'seek', deck: 'A', frame: 500 } as const;
          return {
            kind: 'landed',
            deck: 'A',
            command,
            fixed: { at: 'frame', frame: 0 },
            frame: 0,
            waitMs: null,
          } as const;
        }

        /** Hands the host `report` and says whether `seekAndLand` has settled after it. */
        async function settledAfter(report: Parameters<RigDesk['emit']>[0]): Promise<boolean> {
          started.emit(report);
          await flush();
          return seek.settled();
        }

        beforeEach(async () => {
          started = await playTune();
          store.setDeckPicture({ slot: 'A', patch: { lengthFrames: 2000 } });
          // The package takes the seek, but says nothing: the reports are scripted below.
          const send = started.send.bind(started);
          vi.spyOn(started, 'send').mockImplementation((message) => {
            if (message.kind !== 'seek') {
              send(message);
            }
          });
          seek = watchSeek(25);
        });

        it('settles on the first update after the picture stops showing a wait, landed first', async () => {
          expect(await settledAfter(landedSeek())).toBe(false);
          expect(await settledAfter(pictureWith({ transport: 'playing', waiting: true }))).toBe(
            false
          );
          expect(await settledAfter(updateAt(12))).toBe(false);
          expect(await settledAfter(pictureWith({ transport: 'playing', waiting: false }))).toBe(
            false
          );
          expect(await settledAfter(updateAt(500))).toBe(true);
        });

        it('settles on the same update when the picture showing the wait came before landed', async () => {
          expect(await settledAfter(pictureWith({ transport: 'playing', waiting: true }))).toBe(
            false
          );
          expect(await settledAfter(landedSeek())).toBe(false);
          expect(await settledAfter(updateAt(12))).toBe(false);
          expect(await settledAfter(pictureWith({ transport: 'playing', waiting: false }))).toBe(
            false
          );
          expect(await settledAfter(updateAt(500))).toBe(true);
        });

        it('does not settle on an update at the target that came before the wait was cleared', async () => {
          expect(await settledAfter(landedSeek())).toBe(false);
          expect(await settledAfter(pictureWith({ transport: 'playing', waiting: true }))).toBe(
            false
          );
          expect(await settledAfter(updateAt(500))).toBe(false);
          expect(await settledAfter(pictureWith({ transport: 'playing', waiting: false }))).toBe(
            false
          );
          expect(await settledAfter(updateAt(501))).toBe(true);
        });

        it('settles on the picture of a deck paused while the wait stood', async () => {
          expect(await settledAfter(landedSeek())).toBe(false);
          expect(await settledAfter(pictureWith({ transport: 'playing', waiting: true }))).toBe(
            false
          );
          expect(await settledAfter(pictureWith({ transport: 'paused', waiting: true }))).toBe(
            true
          );
        });
      });
    });

    it('switches subtune as a load of the same tune, ending as the deck stood', async () => {
      const started = await playTune();

      await host.nextSubtune('A');
      await run(100);

      const loads = started.commandsOf('load');
      expect(loads.map((c) => [c.tune, c.subtune, c.ends])).toEqual([
        ['hash-a', 1, 'playing'],
        ['hash-a', 2, 'playing'],
      ]);
      expect(store.decks().A.subtune).toBe(2);
    });

    it('holds a paused deck at the start of the new subtune', async () => {
      const started = await playTune();
      host.pause('A');
      await run(50);

      await host.selectSubtune('A', 3);
      await run(100);

      expect(started.commandsOf('load').at(-1)).toMatchObject({ subtune: 3, ends: 'paused' });
      expect(store.decks().A.status).toBe('paused');
    });

    it('logs the package refusing a press', async () => {
      start();

      host.play('A');

      expect(log.warn).toHaveBeenCalledWith(expect.stringContaining('refused play'));
    });
  });

  describe('outputs', () => {
    function bind(present = true): void {
      store.setBinding({
        slot: 'A',
        binding: {
          device: { id: '1111', name: 'TR-1111' },
          portId: present ? 'port-1' : null,
          present,
          error: null,
        },
      });
      settleEffects();
    }

    it('points a deck at the cartridge bound to it, with the saved lookahead', () => {
      start();

      bind();

      expect(lastOutput('A')).toEqual({
        cartridge: { portId: 'port-1', token: '1111' },
        lookaheadMs: 15,
        targetClockHz: null,
      });
    });

    it('gives a deck no cartridge until a port exists', () => {
      const started = start();

      expect(
        started.outputs.filter((o) => o.deck === 'A').every((o) => o.request.cartridge === null)
      ).toBe(true);
    });

    it.each([
      [DeviceVideoStandard.Pal, PAL_PHI2_HZ],
      [DeviceVideoStandard.Ntsc, NTSC_PHI2_HZ],
    ])('plays to the clock of a %s machine', (standard, hz) => {
      start();
      devices.set([device(standard)]);
      bind();

      expect(lastOutput('A')?.targetClockHz).toBe(hz);
    });

    it('moves the output to a new lookahead and keeps the cartridge', () => {
      start();
      bind();

      store.setSendSettings({ lookaheadMs: 30 });
      settleEffects();

      expect(lastOutput('A')).toMatchObject({
        cartridge: { portId: 'port-1' },
        lookaheadMs: 30,
      });
    });

    it('sends nothing when an output has not changed', () => {
      const started = start();
      bind();
      const count = started.outputs.length;

      store.setSendSettings({ lookaheadMs: 15 });
      bind();

      expect(started.outputs).toHaveLength(count);
    });

    it('takes the cartridge off while its port is absent, and names it again when it returns', async () => {
      const started = await playTune();
      bind();
      const sink = started.sinks.get('A')?.sink;

      bind(false);
      expect(lastOutput('A')?.cartridge).toBeNull();

      bind(true);
      expect(lastOutput('A')?.cartridge).toEqual({ portId: 'port-1', token: '1111' });
      expect(started.sinks.get('A')?.sink).not.toBe(sink);
    });

    it('shows the deck name on its cartridge display', () => {
      const started = start();
      bind();

      host.identify('A');

      expect(started.texts).toEqual([{ deck: 'A', text: 'DECK A' }]);
    });
  });

  describe('reports', () => {
    it('keeps a fault in a listener from reaching the package', async () => {
      start();
      host.onReport(() => {
        throw new Error('listener broke');
      });

      expect(() => desk?.send({ kind: 'describe', deck: 'A' })).not.toThrow();

      expect(logError).toHaveBeenCalledWith(expect.stringContaining('listener broke'));
    });

    it('keeps the latest update of a playing deck in place, out of the store', async () => {
      await playTune();

      const first = host.latestUpdate('A');
      await run(50);

      expect(first).not.toBeNull();
      expect(host.latestUpdate('A')).toBe(first);
      expect(first?.streamFrame).toBeGreaterThan(0);
    });

    it('lets a listener leave while it is called without skipping the next one', () => {
      start();
      const seen: string[] = [];
      const leave = host.onReport(() => {
        seen.push('first');
        leave();
      });
      host.onReport(() => seen.push('second'));

      desk?.send({ kind: 'describe', deck: 'A' });
      desk?.send({ kind: 'describe', deck: 'A' });

      expect(seen.slice(0, 2)).toEqual(['first', 'second']);
      expect(seen.filter((entry) => entry === 'first')).toHaveLength(1);
      expect(seen.filter((entry) => entry === 'second').length).toBeGreaterThan(1);
    });

    it('hands every report to a listener once the store has taken it', async () => {
      const kinds: string[] = [];
      start();
      host.onReport((report) => kinds.push(report.kind));

      await host.load('A', SOURCE);
      await run(100);

      expect(kinds).toEqual(expect.arrayContaining(['picture', 'update', 'loaded']));
    });
  });
});
