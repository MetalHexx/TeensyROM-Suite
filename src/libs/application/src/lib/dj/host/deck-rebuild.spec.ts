import { signal, type WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildStopPacket } from '@sidablist/asid';
import type { DeckPicture } from '@sidablist/dj';
import type { Playable, TuneIdentity, TuneReference } from '@sidablist/tunes';
import {
  ALERT_SERVICE,
  FILE_CONTENT_SERVICE,
  StorageType,
  type Device,
  type IAlertService,
} from '@teensyrom-nx/domain';
import { logWarn } from '@teensyrom-nx/utils';
import { DeviceStore } from '../../device/device-store';
import { PressOrigin } from '../bench/press-origin';
import { DjStore } from '../dj-store';
import type { LoadSource } from '../load-source';
import {
  ASID_SENDER_LINK,
  BEAT_GRID_STORE,
  ENGINE_LOG,
  ENGINE_TIME,
  MIDI_ACCESS,
  TUNE_INSERTER,
  TUNE_RESOLVER,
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
  type FakeMidiAccess,
  type RecordingPort,
} from '../testing/deck-runtime-fakes';
import { FakeTime, ManualWake, RigDesk } from '../testing/dj-desk-rig';
import { DeckHost } from './deck-host';
import { backMessage, lostOf } from './deck-rebuild';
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
const GRID = { beatFrames: 20, beatOneFrame: 4, startFrame: 0, endFrame: null };
const SUBTUNES = 3;

function tuneBytes(): Uint8Array {
  const bytes = sidBytes(SID_MODEL_6581, WRITING_TUNE);
  new DataView(bytes.buffer).setUint16(0x0e, SUBTUNES, false);
  return bytes;
}

function playableOf(identity: TuneIdentity): Playable {
  const reference: TuneReference = {
    identity,
    title: `Tune ${identity.sidHash}`,
    author: 'Author',
    released: '2024',
    subtuneCount: SUBTUNES,
    byteLength: tuneBytes().length,
  };
  return {
    reference,
    bytes: tuneBytes(),
    index: {
      loopStartFrame: null,
      loopPeriodFrames: null,
      endedAtFrame: null,
      beatGrid: GRID,
      tonic: null,
      mode: null,
      camelot: null,
    },
  } as unknown as Playable;
}

const PORTS = [
  { id: 'port-1', name: 'TeensyROM-1111', manufacturer: 'Acme' },
  { id: 'port-2', name: 'TeensyROM-2222', manufacturer: 'Acme' },
];

describe('rebuilding the decks when the timing helper fails', () => {
  let store: InstanceType<typeof DjStore>;
  let host: DeckHost;
  let midi: FakeMidiAccess;
  let helper: WritableSignal<SenderHealthState>;
  let pagePorts: Record<string, RecordingPort>;
  let alerts: { info: ReturnType<typeof vi.fn>; warning: ReturnType<typeof vi.fn> };
  let desks: RigDesk[];
  let time: FakeTime;
  let wake: ManualWake;
  let hashOfNextDrop: string;
  /** Tunes the desks wait on before they read them: a heavy load that lands after a light one. */
  let heldTunes: Map<string, Promise<void>>;

  function configure(sender: SenderHealthState): void {
    TestBed.resetTestingModule();
    desks = [];
    hashOfNextDrop = 'hash-a';
    time = new FakeTime();
    wake = new ManualWake();
    const log = { warn: vi.fn(), error: vi.fn() };
    pagePorts = { 'port-1': recordingPort('port-1'), 'port-2': recordingPort('port-2') };
    const coverPorts: Record<string, RecordingPort> = {
      'port-1': recordingPort('port-1'),
      'port-2': recordingPort('port-2'),
    };
    midi = fakeMidiAccess((id) => pagePorts[id] ?? null, PORTS);
    helper = signal<SenderHealthState>(sender);
    alerts = { info: vi.fn(), warning: vi.fn() };
    heldTunes = new Map();
    const factory = (
      placement: DeskPlacement,
      fetchTune: (tune: string) => Promise<Uint8Array>
    ): RigDesk => {
      const created = new RigDesk(
        placement,
        {
          time,
          wake,
          log,
          portFor: (id) =>
            (placement === 'sender' ? coverPorts[id] : midi.outputPortFor(id)) ?? null,
        },
        async (tune) => {
          await heldTunes.get(tune);
          return fetchTune(tune);
        }
      );
      desks.push(created);
      return created;
    };

    TestBed.configureTestingModule({
      providers: [
        DeckHost,
        DjStore,
        PressOrigin,
        { provide: MIDI_ACCESS, useValue: midi },
        { provide: SenderSupervisor, useValue: { state: helper } },
        { provide: ASID_SENDER_LINK, useValue: new FakeSenderLink() },
        { provide: DeviceStore, useValue: { devices: signal<Device[]>([]) } },
        { provide: ENGINE_TIME, useValue: time },
        { provide: ENGINE_LOG, useValue: log },
        { provide: DJ_DESK_FACTORY, useValue: factory },
        { provide: ALERT_SERVICE, useValue: alerts as unknown as IAlertService },
        {
          provide: FILE_CONTENT_SERVICE,
          useValue: {
            getFileContent: vi.fn(() =>
              of({ bytes: tuneBytes().buffer, byteLength: 0, fileName: 'tune.sid' })
            ),
          },
        },
        {
          provide: TUNE_INSERTER,
          useValue: {
            insert: vi.fn(
              async () => playableOf({ sidHash: hashOfNextDrop, subtune: 1 }).reference
            ),
          },
        },
        {
          provide: TUNE_RESOLVER,
          useValue: { resolve: vi.fn(async (identity: TuneIdentity) => playableOf(identity)) },
        },
        { provide: BEAT_GRID_STORE, useValue: { load: vi.fn(async () => null), save: vi.fn() } },
      ],
    });
    store = TestBed.inject(DjStore);
    host = TestBed.inject(DeckHost);
  }

  function settleEffects(): void {
    for (let pass = 0; pass < 4; pass++) {
      TestBed.flushEffects();
    }
  }

  async function flush(): Promise<void> {
    await new Promise((done) => setTimeout(done, 0));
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

  function bind(slot: 'A' | 'B', portId: string, deviceId: string): void {
    store.setBinding({
      slot,
      binding: {
        device: { id: deviceId, name: `TR-${deviceId}` },
        portId,
        present: true,
        error: null,
      },
    });
  }

  /** Two decks playing on a helper session, each bound to its own cartridge. */
  async function playBoth(): Promise<RigDesk> {
    host.start();
    bind('A', 'port-1', '1111');
    bind('B', 'port-2', '2222');
    settleEffects();
    await host.load('A', SOURCE);
    hashOfNextDrop = 'hash-b';
    await host.load('B', SOURCE);
    await run(300);
    return desks[0];
  }

  const commandsOn = (desk: RigDesk, deck: string) =>
    desk.sent.filter((message) => message.deck === deck && message.kind !== 'describe');

  beforeEach(() => {
    configure('up');
  });

  afterEach(() => {
    TestBed.inject(DeckHost).ngOnDestroy();
    vi.mocked(logWarn).mockClear();
  });

  it('silences each cartridge once through the page, then puts the decks back as they were', async () => {
    const first = await playBoth();
    host.press({ kind: 'speed', deck: 'A', value: 1.1 });
    host.press({ kind: 'speed-jump', deck: 'A', amount: 0.05 });
    host.press({ kind: 'nudge', deck: 'A', amount: 0.02 });
    host.request({ kind: 'keep-deliveries', deck: 'A', capacity: 64 });
    store.setDeckPanel({ slot: 'A', patch: { cutoff: 25 } });
    await run(100);
    first.send({ kind: 'describe', deck: 'A' });
    first.send({ kind: 'describe', deck: 'B' });
    await run(5);
    const heldAt = host.latestUpdate('A')?.position ?? 0;
    expect(heldAt).toBeGreaterThan(0);
    expect(store.decks().A.status).toBe('playing');

    helper.set('down');
    settleEffects();

    expect(first.disposed).toBe(true);
    expect(pagePorts['port-1'].sent).toEqual([buildStopPacket()]);
    expect(pagePorts['port-2'].sent).toEqual([buildStopPacket()]);
    expect(host.pause('A')).toBe(false);
    expect(vi.mocked(logWarn)).toHaveBeenCalledWith(expect.stringContaining('pause'));

    helper.set('opening');
    settleEffects();
    helper.set('up');
    settleEffects();
    await run(300);

    const second = desks[1];
    expect(second.placement).toBe('sender');
    expect(commandsOn(second, 'A').map((message) => message.kind)).toEqual([
      'add-deck',
      'load',
      'seek',
      'speed',
      'speed-jump',
      'slip',
      'live-loop-size',
      'keep-deliveries',
      'play',
    ]);
    expect(commandsOn(second, 'A')).toMatchObject([
      {},
      {
        tune: 'hash-a',
        subtune: 1,
        ends: 'paused',
        grid: { beatFrames: 20, beatOneFrame: 4 },
        settings: expect.arrayContaining([expect.objectContaining({ value: 25 })]),
      },
      { frame: Math.round(heldAt) },
      { value: 1.1 },
      { amount: 0.05 },
      { on: true },
      { lengthFrames: expect.any(Number) },
      { capacity: 64 },
      {},
    ]);
    expect(commandsOn(second, 'B').map((message) => message.kind)).toContain('play');
    expect(
      second
        .reportsOf('loaded')
        .map((report) => report.deck)
        .sort()
    ).toEqual(['A', 'B']);
    expect(store.decks().A.status).toBe('playing');
    expect(store.decks().B.status).toBe('playing');
    expect(pagePorts['port-1'].sent).toEqual([buildStopPacket()]);
    expect(alerts.info.mock.calls.map(([text]) => text)).toEqual([
      expect.stringMatching(/^Deck A is back\..*nudge/),
      'Deck B is back.',
    ]);
  });

  it('rebuilds a load made while there was no desk as a fresh load from its start', async () => {
    const first = await playBoth();
    host.press({ kind: 'speed', deck: 'B', value: 1.2 });
    await run(50);
    first.send({ kind: 'describe', deck: 'B' });
    await run(5);

    helper.set('down');
    settleEffects();
    hashOfNextDrop = 'hash-c';
    await host.load('B', { ...SOURCE, path: '/music/other.sid' });
    helper.set('up');
    settleEffects();
    await run(300);

    const second = desks[1];
    const rebuiltB = commandsOn(second, 'B');
    expect(rebuiltB.map((message) => message.kind)).not.toContain('seek');
    expect(rebuiltB.map((message) => message.kind)).not.toContain('speed');
    expect(rebuiltB.map((message) => message.kind)).not.toContain('play');
    expect(rebuiltB.find((message) => message.kind === 'load')).toMatchObject({
      tune: 'hash-c',
      ends: 'playing',
    });
    expect(commandsOn(second, 'A').map((message) => message.kind)).toContain('seek');
    expect(store.decks().B.loaded?.identity.sidHash).toBe('hash-c');
    expect(store.decks().B.status).toBe('playing');
    expect(alerts.info).toHaveBeenCalledWith('Deck B is back.');
  });

  it('starts over with a new desk when the helper fails again while the decks are rebuilt', async () => {
    const first = await playBoth();
    first.send({ kind: 'describe', deck: 'A' });
    await run(5);

    helper.set('down');
    settleEffects();
    helper.set('up');
    settleEffects();
    helper.set('down');
    settleEffects();

    expect(desks[1].disposed).toBe(true);
    expect(pagePorts['port-1'].sent).toHaveLength(2);
    helper.set('up');
    settleEffects();
    await run(300);

    expect(desks).toHaveLength(3);
    expect(commandsOn(desks[2], 'A').map((message) => message.kind)).toContain('play');
    expect(alerts.info).toHaveBeenCalledTimes(2);
  });

  it('puts a paused deck back at the playhead the DJ left it on, not where it was paused', async () => {
    const first = await playBoth();
    first.send({ kind: 'describe', deck: 'A' });
    await run(5);
    expect(host.pause('A')).toBe(true);
    await run(50);
    const pausedAt = store.positions.A();
    host.press({ kind: 'seek', deck: 'A', frame: 180 });
    await run(50);
    expect(store.positions.A()).toBe(180);
    expect(pausedAt).not.toBe(180);
    expect(store.decks().A.status).toBe('paused');

    helper.set('down');
    settleEffects();
    helper.set('up');
    settleEffects();
    await run(300);

    const rebuiltA = commandsOn(desks[1], 'A');
    expect(rebuiltA.find((message) => message.kind === 'seek')).toMatchObject({ frame: 180 });
    expect(rebuiltA.map((message) => message.kind)).not.toContain('play');
    expect(store.decks().A.status).toBe('paused');
  });

  it('keeps a load made while the decks were down when a second failure cuts the rebuild short', async () => {
    const first = await playBoth();
    first.send({ kind: 'describe', deck: 'B' });
    await run(5);

    helper.set('down');
    settleEffects();
    hashOfNextDrop = 'hash-c';
    await host.load('B', { ...SOURCE, path: '/music/other.sid' });
    helper.set('up');
    settleEffects();
    helper.set('down');
    settleEffects();
    helper.set('up');
    settleEffects();
    await run(300);

    expect(desks).toHaveLength(3);
    expect(commandsOn(desks[2], 'B').find((message) => message.kind === 'load')).toMatchObject({
      tune: 'hash-c',
      ends: 'playing',
    });
    expect(store.decks().B.loaded?.identity.sidHash).toBe('hash-c');
    expect(store.decks().B.status).toBe('playing');
  });

  it('keeps a load made while the decks were down when the helper fails again after that deck landed it', async () => {
    const first = await playBoth();
    first.send({ kind: 'describe', deck: 'B' });
    await run(5);

    helper.set('down');
    settleEffects();
    hashOfNextDrop = 'hash-c';
    await host.load('B', { ...SOURCE, path: '/music/other.sid' });
    let release!: () => void;
    heldTunes.set('hash-a', new Promise<void>((done) => (release = done)));
    helper.set('up');
    settleEffects();
    await run(100);

    expect(desks[1].reportsOf('loaded').map((report) => report.deck)).toEqual(['B']);
    expect(alerts.info).not.toHaveBeenCalled();

    helper.set('down');
    settleEffects();
    release();
    helper.set('up');
    settleEffects();
    await run(300);

    expect(desks).toHaveLength(3);
    expect(commandsOn(desks[2], 'B').find((message) => message.kind === 'load')).toMatchObject({
      tune: 'hash-c',
      ends: 'playing',
    });
    expect(store.decks().B.loaded?.identity.sidHash).toBe('hash-c');
    expect(store.decks().B.status).toBe('playing');
  });

  it('leaves decks that run on this page alone when the helper fails', async () => {
    configure('unavailable');
    host.start();
    bind('A', 'port-1', '1111');
    settleEffects();
    await host.load('A', SOURCE);
    await run(300);

    helper.set('up');
    settleEffects();
    helper.set('down');
    settleEffects();
    helper.set('up');
    settleEffects();
    await run(100);

    expect(desks).toHaveLength(1);
    expect(desks[0].disposed).toBe(false);
    expect(store.decks().A.status).toBe('playing');
    expect(pagePorts['port-1'].sent).not.toContainEqual(buildStopPacket());
    expect(alerts.info).not.toHaveBeenCalled();
  });

  describe('what a deck lost', () => {
    const base = {
      kind: 'picture',
      deck: 'A',
      tempo: { speed: 1, nudge: 0, jump: 0, effective: 1 },
      loop: null,
      queued: null,
      waiting: null,
      liveLoop: null,
      slip: { on: true, departed: false },
      hand: 'up',
    } as unknown as DeckPicture;

    it('names only what was in flight, in the order a DJ thinks of it', () => {
      const picture = {
        ...base,
        loop: { startFrame: 10, endFrame: 20, wraps: false, live: false },
        slip: { on: true, departed: true },
        queued: { startFrame: 5, endFrame: null },
        hand: 'down',
        tempo: { speed: 1, nudge: -0.02, jump: 0, effective: 0.98 },
      } as DeckPicture;

      expect(lostOf(picture)).toEqual(['running loop', 'slip', 'queued jump', 'hand', 'nudge']);
      expect(lostOf(base)).toEqual([]);
      expect(lostOf(null)).toEqual([]);
    });

    it('says a deck is back, and what it lost only when it lost something', () => {
      expect(backMessage({ slot: 'B', lost: [] })).toBe('Deck B is back.');
      expect(backMessage({ slot: 'A', lost: ['running loop', 'slip'] })).toBe(
        'Deck A is back. It lost its running loop and slip.'
      );
    });
  });
});
