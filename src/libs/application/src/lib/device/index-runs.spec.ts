import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { Subject, of, throwError } from 'rxjs';
import {
  ALERT_SERVICE,
  CRT_STORAGE,
  DEVICE_SERVICE,
  DEVICE_STORAGE_SERVICE,
  Device,
  DeviceBusyError,
  DeviceHardwareVariant,
  DeviceMachine,
  DeviceState,
  DeviceVideoStandard,
  INDEX_HUB_SERVICE,
  IndexOutcome,
  IndexReport,
  IndexRunAnnouncement,
  IndexRunCompletion,
  StorageIndexOutcome,
  StorageType,
} from '@teensyrom-nx/domain';
import { PLAYER_CONTEXT } from '../player/player-context.interface';
import { DeviceStore } from './device-store';
import { IndexStatusTracker, OBSERVED_RUN_RECHECK_MS } from './index-status-tracker';

const SD = StorageType.Sd;
const USB = StorageType.Usb;

const createDevice = (deviceId: string, overrides: Partial<Device> = {}): Device => ({
  deviceId,
  comPort: 'COM3',
  name: `TR-${deviceId}`,
  fwVersion: '1.0.0',
  machine: DeviceMachine.C64,
  videoStandard: DeviceVideoStandard.Ntsc,
  todClockHz: null,
  hardwareVariant: DeviceHardwareVariant.TeensyRom,
  isCompatible: true,
  isConnected: true,
  deviceState: DeviceState.Connected,
  isEnabled: true,
  ipAddress: undefined,
  tcpPort: undefined,
  usbStorage: { deviceId, type: USB, available: true, indexExists: true },
  sdStorage: { deviceId, type: SD, available: true, indexExists: true },
  ...overrides,
});

const row = (
  deviceId: string,
  storageType: StorageType,
  outcome: IndexOutcome,
  cause: string | null = null
): StorageIndexOutcome => ({
  deviceId,
  deviceName: `TR-${deviceId}`,
  storageType,
  outcome,
  cause,
  skipped: [],
});

const reportOf = (logFilePath: string | null, ...storages: StorageIndexOutcome[]): IndexReport => ({
  storages,
  logFilePath,
});

const announce = (
  runId: string,
  deviceId: string,
  overrides: Partial<IndexRunAnnouncement> = {}
): IndexRunAnnouncement => ({
  runId,
  clientRunId: null,
  scope: 'Storage',
  startedAt: Date.now(),
  targets: [{ deviceId, deviceName: `TR-${deviceId}`, storageTypes: [SD] }],
  ...overrides,
});

const finish = (
  runId: string,
  rows: StorageIndexOutcome[],
  overrides: Partial<IndexRunCompletion> = {}
): IndexRunCompletion => ({
  runId,
  clientRunId: null,
  scope: 'Storage',
  report: reportOf(`C:/logs/${runId}.log`, ...rows),
  ...overrides,
});

describe('DeviceStore - index runs seen on the hub', () => {
  let store: InstanceType<typeof DeviceStore>;
  let tracker: IndexStatusTracker;
  let changes$: Subject<never>;
  let reconnected$: Subject<void>;
  let runStarted$: Subject<IndexRunAnnouncement>;
  let runFinished$: Subject<IndexRunCompletion>;
  let connectionLost$: Subject<void>;
  let getActiveRuns: ReturnType<typeof vi.fn>;
  let storage: { index: ReturnType<typeof vi.fn>; indexAll: ReturnType<typeof vi.fn> };
  let alerts: { success: ReturnType<typeof vi.fn>; warning: ReturnType<typeof vi.fn> };

  const runs = () => store.indexRuns();
  /** Whether the re-query timer has stopped: no further question to the hub however long it waits. */
  const stopsAsking = async () => {
    const asked = getActiveRuns.mock.calls.length;
    await vi.advanceTimersByTimeAsync(OBSERVED_RUN_RECHECK_MS * 3);
    return getActiveRuns.mock.calls.length === asked;
  };
  const head = () => store.indexRun();
  const sdIndexed = (deviceId: string) =>
    store.devices().find((d) => d.deviceId === deviceId)?.sdStorage?.indexExists;
  const usbIndexed = (deviceId: string) =>
    store.devices().find((d) => d.deviceId === deviceId)?.usbStorage?.indexExists;
  const outcomesOf = (run: ReturnType<typeof head>) =>
    run?.report?.storages.map((r) => [r.deviceId, r.storageType, r.outcome]);

  /** Starts a local whole-storage index whose request stays out until the test settles it. */
  const startLocalIndex = (deviceId: string, storageType: StorageType = SD) => {
    const request = new Subject<IndexReport>();
    storage.index.mockReturnValueOnce(request);
    const done = store.indexStorage(deviceId, storageType);
    const clientRunId = storage.index.mock.calls.at(-1)?.[3] as string;
    return { request, done, clientRunId };
  };

  const startLocalIndexAll = () => {
    const request = new Subject<IndexReport>();
    storage.indexAll.mockReturnValueOnce(request);
    const done = store.indexStorageAllStorage();
    const clientRunId = storage.indexAll.mock.calls.at(-1)?.[0] as string;
    return { request, done, clientRunId };
  };

  beforeEach(async () => {
    vi.useFakeTimers();
    changes$ = new Subject();
    reconnected$ = new Subject();
    runStarted$ = new Subject();
    runFinished$ = new Subject();
    connectionLost$ = new Subject();
    getActiveRuns = vi.fn().mockResolvedValue([]);
    storage = { index: vi.fn(), indexAll: vi.fn() };
    alerts = { success: vi.fn(), warning: vi.fn() };
    const findDevices = vi
      .fn()
      .mockReturnValue(of([createDevice('1'), createDevice('2'), createDevice('3')]));

    TestBed.configureTestingModule({
      providers: [
        { provide: DEVICE_SERVICE, useValue: { findDevices } },
        { provide: DEVICE_STORAGE_SERVICE, useValue: storage },
        { provide: PLAYER_CONTEXT, useValue: {} },
        { provide: CRT_STORAGE, useValue: {} },
        { provide: ALERT_SERVICE, useValue: alerts },
        {
          provide: INDEX_HUB_SERVICE,
          useValue: {
            connect: vi.fn().mockResolvedValue(undefined),
            disconnect: vi.fn().mockResolvedValue(undefined),
            changes$,
            reconnected$,
            runStarted$,
            runFinished$,
            connectionLost$,
            getActiveRuns,
          },
        },
      ],
    });

    store = TestBed.inject(DeviceStore);
    tracker = TestBed.inject(IndexStatusTracker);
    await store.findDevices();
    await tracker.start();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('a run started elsewhere', () => {
    it('shows a running group with the device subtitle, then its result when it finishes', () => {
      runStarted$.next(announce('run-1', '1'));

      expect(head()).toMatchObject({
        scope: 'storage',
        report: null,
        finishedAt: null,
        targets: [{ deviceId: '1', deviceName: 'TR-1', storageTypes: [SD] }],
      });

      runFinished$.next(finish('run-1', [row('1', SD, IndexOutcome.Indexed)]));

      expect(head()?.finishedAt).not.toBeNull();
      expect(outcomesOf(head())).toEqual([['1', SD, IndexOutcome.Indexed]]);
      expect(head()?.report?.logFilePath).toBe('C:/logs/run-1.log');
    });

    it('does not apply the indexed rule, which the status push owns', () => {
      runStarted$.next(announce('run-1', '1'));

      runFinished$.next(finish('run-1', [row('1', SD, IndexOutcome.Failed, 'boom')]));

      expect(sdIndexed('1')).toBe(true);
    });

    it('ignores an announcement of a run it already shows', () => {
      runStarted$.next(announce('run-1', '1'));
      runStarted$.next(announce('run-1', '1'));

      expect(head()?.parts).toHaveLength(1);
    });

    it('holds two runs on two devices in one group until both have finished', () => {
      runStarted$.next(announce('run-1', '1'));
      runStarted$.next(announce('run-2', '2'));

      expect(runs()).toHaveLength(1);
      expect(head()).toMatchObject({
        scope: 'all',
        targets: [
          { deviceId: '1', storageTypes: [SD] },
          { deviceId: '2', storageTypes: [SD] },
        ],
      });

      runFinished$.next(finish('run-2', [row('2', SD, IndexOutcome.Indexed)]));
      expect(head()?.report).toBeNull();

      runFinished$.next(finish('run-1', [row('1', SD, IndexOutcome.Indexed)]));
      expect(outcomesOf(head())).toEqual([
        ['1', SD, IndexOutcome.Indexed],
        ['2', SD, IndexOutcome.Indexed],
      ]);
      expect(head()?.report?.logFilePath).toBe('C:/logs/run-1.log');
    });

    it('starts the group at its earliest run, never after now', () => {
      vi.setSystemTime(new Date('2026-12-05T10:00:00Z'));
      const now = Date.now();

      runStarted$.next(announce('run-1', '1', { startedAt: now - 5000 }));
      runStarted$.next(announce('run-2', '2', { startedAt: now + 60_000 }));

      expect(head()?.startedAt).toBe(now - 5000);
      expect(head()?.parts[1].startedAt).toBe(now);
    });

    it('makes a run that starts while a result is showing wait behind it', () => {
      runStarted$.next(announce('run-1', '1'));
      runFinished$.next(finish('run-1', [row('1', SD, IndexOutcome.Indexed)]));

      runStarted$.next(announce('run-2', '2'));

      expect(runs()).toHaveLength(2);
      expect(head()?.report).not.toBeNull();

      store.dismissIndexRun();

      expect(head()).toMatchObject({ report: null, targets: [{ deviceId: '2' }] });
    });

    it('opens the result of a run it never saw start', () => {
      runFinished$.next(
        finish(
          'run-9',
          [row('1', SD, IndexOutcome.Indexed), row('1', USB, IndexOutcome.Failed, 'boom')],
          { scope: 'All' }
        )
      );

      expect(head()).toMatchObject({
        scope: 'all',
        targets: [{ deviceId: '1', storageTypes: [SD, USB] }],
      });
      expect(outcomesOf(head())).toEqual([
        ['1', SD, IndexOutcome.Indexed],
        ['1', USB, IndexOutcome.Failed],
      ]);
    });

    it('does not dismiss a group that is still running', () => {
      runStarted$.next(announce('run-1', '1'));

      store.dismissIndexRun();

      expect(runs()).toHaveLength(1);
    });
  });

  describe('combining the parts of a group', () => {
    const joinAll = () => {
      runStarted$.next(announce('run-1', '1'));
      runStarted$.next(
        announce('run-2', '1', {
          scope: 'All',
          targets: [{ deviceId: '1', deviceName: 'TR-1', storageTypes: [SD, USB] }],
        })
      );
    };

    it.each([
      ['the storage run finishing last', ['run-2', 'run-1'], IndexOutcome.Indexed],
      ['the all run finishing last', ['run-1', 'run-2'], IndexOutcome.Stopped],
    ])('keeps the later of two real rows for a storage: %s', (_name, order, expected) => {
      joinAll();
      const finishes: Record<string, IndexRunCompletion> = {
        'run-1': finish('run-1', [row('1', SD, IndexOutcome.Indexed)]),
        'run-2': finish(
          'run-2',
          [row('1', SD, IndexOutcome.Stopped), row('1', USB, IndexOutcome.Indexed)],
          { scope: 'All' }
        ),
      };

      order.forEach((runId) => runFinished$.next(finishes[runId]));

      expect(outcomesOf(head())).toEqual([
        ['1', SD, expected],
        ['1', USB, IndexOutcome.Indexed],
      ]);
    });

    it.each([
      ['before', ['run-2', 'run-1']],
      ['after', ['run-1', 'run-2']],
    ])('lets a real row beat a Busy row whichever finishes %s it', (_name, order) => {
      joinAll();
      const finishes: Record<string, IndexRunCompletion> = {
        'run-1': finish('run-1', [row('1', SD, IndexOutcome.Indexed)]),
        'run-2': finish(
          'run-2',
          [
            row('1', SD, IndexOutcome.Busy, 'Busy with another index.'),
            row('1', USB, IndexOutcome.NotStarted),
          ],
          { scope: 'All' }
        ),
      };

      order.forEach((runId) => runFinished$.next(finishes[runId]));

      expect(outcomesOf(head())).toEqual([
        ['1', SD, IndexOutcome.Indexed],
        ['1', USB, IndexOutcome.NotStarted],
      ]);
    });
  });

  describe('a run this page asked for', () => {
    it('is not added again by its echo or by a reconnect listing it', async () => {
      const { clientRunId } = startLocalIndex('1');

      runStarted$.next(announce('run-1', '1', { clientRunId }));
      getActiveRuns.mockResolvedValue([announce('run-1', '1', { clientRunId })]);
      reconnected$.next();
      await vi.advanceTimersByTimeAsync(0);

      expect(runs()).toHaveLength(1);
      expect(head()?.parts).toHaveLength(1);
      expect(head()?.parts[0]).toMatchObject({ local: true, runId: 'run-1', status: 'waiting' });
    });

    it('opens no second result when its request answers before its finish', async () => {
      const { request, done, clientRunId } = startLocalIndex('1');
      runStarted$.next(announce('run-1', '1', { clientRunId }));

      request.next(reportOf('C:/logs/own.log', row('1', SD, IndexOutcome.Indexed)));
      request.complete();
      expect(await done).toBe(true);
      runFinished$.next(finish('run-1', [row('1', SD, IndexOutcome.Indexed)], { clientRunId }));

      expect(runs()).toHaveLength(1);
      expect(head()?.report?.logFilePath).toBe('C:/logs/own.log');

      store.dismissIndexRun();
      runFinished$.next(finish('run-1', [row('1', SD, IndexOutcome.Indexed)], { clientRunId }));
      runStarted$.next(announce('run-1', '1', { clientRunId }));

      expect(runs()).toEqual([]);
    });

    it('keeps a finish that arrives while its request is out, without applying it', async () => {
      const { request, done, clientRunId } = startLocalIndex('1');
      runStarted$.next(announce('run-1', '1', { clientRunId }));

      runFinished$.next(finish('run-1', [row('1', SD, IndexOutcome.Failed, 'x')], { clientRunId }));

      expect(head()?.report).toBeNull();
      expect(sdIndexed('1')).toBe(true);

      request.next(reportOf(null, row('1', SD, IndexOutcome.Indexed)));
      request.complete();
      await done;
      expect(outcomesOf(head())).toEqual([['1', SD, IndexOutcome.Indexed]]);
    });

    it('completes from the finish when its request fails after the finish arrived', async () => {
      const { request, done, clientRunId } = startLocalIndex('1');
      runStarted$.next(announce('run-1', '1', { clientRunId }));
      runFinished$.next(finish('run-1', [row('1', SD, IndexOutcome.Indexed)], { clientRunId }));

      request.error(new Error('Network down.'));

      expect(await done).toBe(true);
      expect(outcomesOf(head())).toEqual([['1', SD, IndexOutcome.Indexed]]);
      expect(head()?.report?.logFilePath).toBe('C:/logs/run-1.log');
    });

    it('waits for the finish when its request fails after the echo and before the finish', async () => {
      const { request, done, clientRunId } = startLocalIndex('1');
      runStarted$.next(announce('run-1', '1', { clientRunId }));

      request.error(new Error('Network down.'));

      expect(await done).toBe(false);
      expect(head()?.report).toBeNull();
      expect(head()?.parts[0].status).toBe('watched');

      runFinished$.next(finish('run-1', [row('1', SD, IndexOutcome.Indexed)], { clientRunId }));

      expect(outcomesOf(head())).toEqual([['1', SD, IndexOutcome.Indexed]]);
      expect(runs()).toHaveLength(1);
    });

    it('is cleared by the connection drop when its request fails after the echo and the engine stops', async () => {
      const { request, done, clientRunId } = startLocalIndex('1');
      runStarted$.next(announce('run-1', '1', { clientRunId }));
      request.error(new Error('Network down.'));
      await done;

      connectionLost$.next();

      expect(runs()).toEqual([]);
    });

    it('is cleared by the re-query when its request fails after the echo and the engine stops', async () => {
      const { request, done, clientRunId } = startLocalIndex('1');
      runStarted$.next(announce('run-1', '1', { clientRunId }));
      request.error(new Error('Network down.'));
      await done;
      expect(head()?.parts[0].status).toBe('watched');

      await vi.advanceTimersByTimeAsync(OBSERVED_RUN_RECHECK_MS);

      expect(runs()).toEqual([]);
      expect(await stopsAsking()).toBe(true);
    });

    it('is removed at once when its request fails after the hub connection was lost', async () => {
      const { request, done, clientRunId } = startLocalIndex('1');
      runStarted$.next(announce('run-1', '1', { clientRunId }));
      connectionLost$.next();
      expect(head()?.parts[0].status).toBe('waiting');

      request.error(new Error('Network down.'));

      expect(await done).toBe(false);
      expect(runs()).toEqual([]);
    });

    it('fails as before when its request fails with no sign of the engine', async () => {
      const { request, done } = startLocalIndex('1');

      request.error(new Error('Could not reach Trom API to index storage.'));

      expect(await done).toBe(false);
      expect(head()?.report?.storages[0]).toMatchObject({
        outcome: IndexOutcome.Failed,
        cause: 'Could not reach Trom API to index storage.',
      });
      expect(sdIndexed('1')).toBe(true);
    });

    it('is shown again, as a run to watch, when a failed request with no echo is listed as active', async () => {
      const { request, done, clientRunId } = startLocalIndex('1');
      request.error(new Error('Network down.'));
      await done;
      store.dismissIndexRun();
      expect(runs()).toEqual([]);

      getActiveRuns.mockResolvedValue([announce('run-1', '1', { clientRunId })]);
      reconnected$.next();
      await vi.advanceTimersByTimeAsync(0);

      expect(head()).toMatchObject({ report: null });
      expect(head()?.parts[0]).toMatchObject({ local: false, status: 'watched', runId: 'run-1' });

      runFinished$.next(finish('run-1', [row('1', SD, IndexOutcome.Indexed)], { clientRunId }));

      expect(outcomesOf(head())).toEqual([['1', SD, IndexOutcome.Indexed]]);
    });

    it('removes only its part when the device is busy, and leaves the others running', async () => {
      runStarted$.next(announce('run-1', '1'));
      storage.index.mockReturnValueOnce(
        throwError(() => new DeviceBusyError('2', null, 'TR-2 is busy indexing.', 'index'))
      );

      expect(await store.indexStorage('2', SD)).toBe(false);

      expect(runs()).toHaveLength(1);
      expect(head()).toMatchObject({ report: null, targets: [{ deviceId: '1' }] });
      expect(head()?.parts).toHaveLength(1);
    });

    it('removes its group when the device is busy and it was the only part', async () => {
      storage.index.mockReturnValueOnce(
        throwError(() => new DeviceBusyError('2', null, 'TR-2 is busy indexing.', 'index'))
      );

      await store.indexStorage('2', SD);

      expect(runs()).toEqual([]);
    });

    it('finalises the group when a busy refusal leaves only finished parts', async () => {
      runStarted$.next(announce('run-1', '1'));
      const request = new Subject<IndexReport>();
      storage.index.mockReturnValueOnce(request);
      const done = store.indexStorage('2', SD);
      runFinished$.next(finish('run-1', [row('1', SD, IndexOutcome.Indexed)]));
      expect(head()?.report).toBeNull();

      request.error(new DeviceBusyError('2', null, 'TR-2 is busy indexing.', 'index'));
      await done;

      expect(outcomesOf(head())).toEqual([['1', SD, IndexOutcome.Indexed]]);
      expect(head()?.finishedAt).not.toBeNull();
    });

    it('joins a run watched elsewhere and shows both in one result', async () => {
      runStarted$.next(announce('run-1', '1'));
      const { request, done } = startLocalIndex('2');
      expect(runs()).toHaveLength(1);
      expect(head()?.parts).toHaveLength(2);

      request.next(reportOf('C:/logs/own.log', row('2', SD, IndexOutcome.Indexed)));
      request.complete();
      await done;
      expect(head()?.report).toBeNull();

      runFinished$.next(finish('run-1', [row('1', SD, IndexOutcome.Indexed)]));

      expect(outcomesOf(head())).toEqual([
        ['1', SD, IndexOutcome.Indexed],
        ['2', SD, IndexOutcome.Indexed],
      ]);
    });

    it('sets each storage indexed state from its outcome, an interrupted storage cleared and a never-started one left', async () => {
      const { request, done } = startLocalIndexAll();

      request.next(
        reportOf(
          'C:/logs/all.log',
          row('1', SD, IndexOutcome.Interrupted, 'Stopped because the device was reset'),
          row('1', USB, IndexOutcome.NotStarted, 'Device was reset'),
          row('2', SD, IndexOutcome.Indexed),
          row('2', USB, IndexOutcome.Busy)
        )
      );
      request.complete();
      await done;

      expect(sdIndexed('1')).toBe(false);
      expect(usbIndexed('1')).toBe(true);
      expect(sdIndexed('2')).toBe(true);
      expect(usbIndexed('2')).toBe(true);
    });
  });

  describe('keeping watched runs honest', () => {
    it('drops the watched runs when the connection is lost', () => {
      runStarted$.next(announce('run-1', '1'));
      runStarted$.next(announce('run-2', '2'));

      connectionLost$.next();

      expect(runs()).toEqual([]);
    });

    it('keeps a finished part and finalises its group when the connection is lost', () => {
      runStarted$.next(announce('run-1', '1'));
      runStarted$.next(announce('run-2', '2'));
      runFinished$.next(finish('run-1', [row('1', SD, IndexOutcome.Indexed)]));

      connectionLost$.next();

      expect(runs()).toHaveLength(1);
      expect(outcomesOf(head())).toEqual([['1', SD, IndexOutcome.Indexed]]);
    });

    it('restores a run that is still active once the connection returns', async () => {
      runStarted$.next(announce('run-1', '1'));
      connectionLost$.next();
      expect(runs()).toEqual([]);

      getActiveRuns.mockResolvedValue([announce('run-1', '1')]);
      reconnected$.next();
      await vi.advanceTimersByTimeAsync(0);

      expect(head()).toMatchObject({ report: null, targets: [{ deviceId: '1' }] });
    });

    it('drops a watched run the hub no longer lists, and keeps the ones it does', async () => {
      runStarted$.next(announce('run-1', '1'));
      runStarted$.next(announce('run-2', '2'));
      getActiveRuns.mockResolvedValue([announce('run-1', '1')]);

      reconnected$.next();
      await vi.advanceTimersByTimeAsync(0);

      expect(head()?.parts.map((p) => p.runId)).toEqual(['run-1']);
    });

    it('never drops a run announced while the question was out', async () => {
      runStarted$.next(announce('run-1', '1'));
      let answer!: (runs: IndexRunAnnouncement[]) => void;
      getActiveRuns.mockReturnValue(new Promise((resolve) => (answer = resolve)));

      reconnected$.next();
      await vi.advanceTimersByTimeAsync(0);
      runStarted$.next(announce('run-2', '2'));
      answer([]);
      await vi.advanceTimersByTimeAsync(0);

      expect(head()?.parts.map((p) => p.runId)).toEqual(['run-2']);
    });

    it('leaves the runs as they are when the question fails', async () => {
      runStarted$.next(announce('run-1', '1'));
      getActiveRuns.mockRejectedValue(new Error('hub down'));

      await vi.advanceTimersByTimeAsync(OBSERVED_RUN_RECHECK_MS);

      expect(head()?.parts.map((p) => p.runId)).toEqual(['run-1']);
    });

    it('ignores an answer that arrives after the connection was lost', async () => {
      let answer!: (runs: IndexRunAnnouncement[]) => void;
      getActiveRuns.mockReturnValue(new Promise((resolve) => (answer = resolve)));
      reconnected$.next();
      await vi.advanceTimersByTimeAsync(0);

      connectionLost$.next();
      answer([announce('run-1', '1')]);
      await vi.advanceTimersByTimeAsync(0);

      expect(runs()).toEqual([]);
    });

    it('clears a run whose finish was lost without any disconnect, at the next re-query', async () => {
      runStarted$.next(announce('run-1', '1'));

      await vi.advanceTimersByTimeAsync(OBSERVED_RUN_RECHECK_MS - 1);
      expect(runs()).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);

      expect(runs()).toEqual([]);
      expect(await stopsAsking()).toBe(true);
    });

    it('finalises a group when the re-query removes its last running part', async () => {
      runStarted$.next(announce('run-1', '1'));
      runStarted$.next(announce('run-2', '2'));
      runFinished$.next(finish('run-1', [row('1', SD, IndexOutcome.Indexed)]));

      await vi.advanceTimersByTimeAsync(OBSERVED_RUN_RECHECK_MS);

      expect(runs()).toHaveLength(1);
      expect(outcomesOf(head())).toEqual([['1', SD, IndexOutcome.Indexed]]);
    });

    it('removes a group when the re-query removes its only part', async () => {
      runStarted$.next(announce('run-1', '1'));
      runFinished$.next(finish('run-1', [row('1', SD, IndexOutcome.Indexed)]));
      store.dismissIndexRun();
      runStarted$.next(announce('run-2', '2'));

      await vi.advanceTimersByTimeAsync(OBSERVED_RUN_RECHECK_MS);

      expect(runs()).toEqual([]);
    });

    it('asks which runs are active after the first connect, picking up a run in flight', async () => {
      TestBed.resetTestingModule();
      getActiveRuns.mockResolvedValue([announce('run-1', '1', { scope: 'All' })]);
      TestBed.configureTestingModule({
        providers: [
          { provide: DEVICE_SERVICE, useValue: { findDevices: vi.fn().mockReturnValue(of([])) } },
          { provide: DEVICE_STORAGE_SERVICE, useValue: storage },
          { provide: PLAYER_CONTEXT, useValue: {} },
          { provide: CRT_STORAGE, useValue: {} },
          { provide: ALERT_SERVICE, useValue: alerts },
          {
            provide: INDEX_HUB_SERVICE,
            useValue: {
              connect: vi.fn().mockResolvedValue(undefined),
              disconnect: vi.fn(),
              changes$,
              reconnected$,
              runStarted$,
              runFinished$,
              connectionLost$,
              getActiveRuns,
            },
          },
        ],
      });
      const freshStore = TestBed.inject(DeviceStore);

      await TestBed.inject(IndexStatusTracker).start();

      expect(freshStore.indexRun()).toMatchObject({ scope: 'all', report: null });
    });
  });
});
