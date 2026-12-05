import { TestBed } from '@angular/core/testing';
import { DeviceStore } from './device-store';
import {
  DEVICE_STORAGE_SERVICE,
  DEVICE_SERVICE,
  IStorageService,
  IDeviceService,
  ICrtStorage,
  CRT_STORAGE,
  DeviceBusyError,
  IndexOutcome,
  IndexReport,
  IndexSkipKind,
  StorageIndexOutcome,
} from '@teensyrom-nx/domain';
import { of, throwError, Subject } from 'rxjs';
import {
  StorageType,
  Device,
  DeviceState,
  DeviceMachine,
  DeviceVideoStandard,
  DeviceHardwareVariant,
} from '@teensyrom-nx/domain';
import { PLAYER_CONTEXT, type IPlayerContext } from '../player/player-context.interface';

import { describe, it, expect, beforeEach, vi } from 'vitest';

/**
 * A small stub rather than the full `createMockPlayerContext` - `application` may not depend
 * on `testing-app-mocks`, and `resetAllDevices` only ever calls `reflectDeviceReset`.
 */
const createMockPlayerContext = (): IPlayerContext =>
  ({
    reflectDeviceReset: vi.fn(),
  } as unknown as IPlayerContext);

const createMockCrtStorage = (): Partial<ICrtStorage> => ({
  clearDevice: vi.fn(),
});

const createIndexTestDevice = (deviceId: string, overrides?: Partial<Device>): Device => ({
  deviceId,
  comPort: 'COM3',
  name: `Test Device ${deviceId}`,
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
  usbStorage: { deviceId, type: StorageType.Usb, available: true, indexExists: false },
  sdStorage: { deviceId, type: StorageType.Sd, available: true, indexExists: false },
  ...overrides,
});

const outcomeRow = (
  deviceId: string,
  storageType: StorageType,
  outcome: IndexOutcome,
  overrides?: Partial<StorageIndexOutcome>
): StorageIndexOutcome => ({
  deviceId,
  deviceName: '',
  storageType,
  outcome,
  cause: null,
  skipped: [],
  ...overrides,
});

const reportOf = (...storages: StorageIndexOutcome[]): IndexReport => ({
  storages,
  logFilePath: 'C:/logs/index.log',
});

describe('DeviceStore - index runs', () => {
  let store: InstanceType<typeof DeviceStore>;
  let mockStorageService: { index: ReturnType<typeof vi.fn>; indexAll: ReturnType<typeof vi.fn> };
  let mockDeviceService: IDeviceService;

  const loadDevices = async (...devices: Device[]) => {
    mockDeviceService.findDevices = vi.fn().mockReturnValue(of(devices));
    await store.findDevices();
  };
  const isIndexing = () => store.indexRun()?.report === null;
  const sdIndexed = (deviceId: string) =>
    store.devices().find((d) => d.deviceId === deviceId)?.sdStorage?.indexExists;
  const usbIndexed = (deviceId: string) =>
    store.devices().find((d) => d.deviceId === deviceId)?.usbStorage?.indexExists;

  beforeEach(() => {
    mockStorageService = { index: vi.fn(), indexAll: vi.fn() };
    mockDeviceService = {
      findDevices: vi.fn().mockReturnValue(of([])),
      resetDevice: vi.fn().mockReturnValue(of(void 0)),
      pingDevice: vi.fn().mockReturnValue(of(void 0)),
      reconnectDevice: vi.fn().mockReturnValue(of({} as Device)),
      forgetDevice: vi.fn().mockReturnValue(of(void 0)),
      renameDevice: vi.fn().mockReturnValue(of({} as Device)),
      launchAsidPlayer: vi.fn(),
    };

    TestBed.configureTestingModule({
      providers: [
        DeviceStore,
        { provide: DEVICE_SERVICE, useValue: mockDeviceService },
        { provide: DEVICE_STORAGE_SERVICE, useValue: mockStorageService },
        { provide: PLAYER_CONTEXT, useValue: createMockPlayerContext() },
        { provide: CRT_STORAGE, useValue: createMockCrtStorage() },
      ],
    });

    store = TestBed.inject(DeviceStore);
  });

  describe('indexStorage', () => {
    beforeEach(async () => {
      await loadDevices(createIndexTestDevice('device-1'), createIndexTestDevice('device-2'));
    });

    it('holds a run with one target while the index runs, then the finished report', async () => {
      const pending = new Subject<IndexReport>();
      mockStorageService.index.mockReturnValue(pending);

      const done = store.indexStorage('device-1', StorageType.Sd);

      const running = store.indexRun();
      expect(isIndexing()).toBe(true);
      expect(running).toMatchObject({
        scope: 'storage',
        startingPath: null,
        finishedAt: null,
        report: null,
        targets: [
          { deviceId: 'device-1', deviceName: 'Test Device device-1', storageTypes: [StorageType.Sd] },
        ],
      });

      pending.next(reportOf(outcomeRow('device-1', StorageType.Sd, IndexOutcome.Indexed)));
      pending.complete();

      expect(await done).toBe(true);
      const finished = store.indexRun();
      expect(isIndexing()).toBe(false);
      expect(finished?.finishedAt).not.toBeNull();
      expect(finished?.report?.logFilePath).toBe('C:/logs/index.log');
      expect(finished?.report?.storages[0].deviceName).toBe('Test Device device-1');
    });

    it('marks the storage indexed, and only that one, when it is indexed', async () => {
      mockStorageService.index.mockReturnValue(
        of(reportOf(outcomeRow('device-1', StorageType.Usb, IndexOutcome.Indexed)))
      );

      expect(await store.indexStorage('device-1', StorageType.Usb)).toBe(true);

      expect(usbIndexed('device-1')).toBe(true);
      expect(sdIndexed('device-1')).toBe(false);
      expect(usbIndexed('device-2')).toBe(false);
    });

    it('returns true and marks it indexed when it finished with skipped items', async () => {
      mockStorageService.index.mockReturnValue(
        of(
          reportOf(
            outcomeRow('device-1', StorageType.Sd, IndexOutcome.IndexedWithSkips, {
              skipped: [{ path: '/bad', kind: IndexSkipKind.Folder, reason: 'unreadable' }],
            })
          )
        )
      );

      expect(await store.indexStorage('device-1', StorageType.Sd)).toBe(true);

      expect(sdIndexed('device-1')).toBe(true);
      expect(store.indexRun()?.report?.storages[0].skipped).toHaveLength(1);
    });

    it.each([IndexOutcome.Stopped, IndexOutcome.Failed])(
      'returns false and clears the indexed state when the outcome is %s',
      async (outcome) => {
        await loadDevices(
          createIndexTestDevice('device-1', {
            sdStorage: {
              deviceId: 'device-1',
              type: StorageType.Sd,
              available: true,
              indexExists: true,
            },
          })
        );
        mockStorageService.index.mockReturnValue(
          of(reportOf(outcomeRow('device-1', StorageType.Sd, outcome, { cause: 'unplugged' })))
        );

        expect(await store.indexStorage('device-1', StorageType.Sd)).toBe(false);

        expect(sdIndexed('device-1')).toBe(false);
        expect(store.indexRun()?.report?.storages[0]).toMatchObject({ outcome, cause: 'unplugged' });
        expect(store.error()).toBeNull();
      }
    );

    it('leaves the indexed state alone for a busy outcome', async () => {
      await loadDevices(
        createIndexTestDevice('device-1', {
          sdStorage: {
            deviceId: 'device-1',
            type: StorageType.Sd,
            available: true,
            indexExists: true,
          },
        })
      );
      mockStorageService.index.mockReturnValue(
        of(reportOf(outcomeRow('device-1', StorageType.Sd, IndexOutcome.Busy)))
      );

      expect(await store.indexStorage('device-1', StorageType.Sd)).toBe(false);

      expect(sdIndexed('device-1')).toBe(true);
    });

    it('records the folder of a folder index and leaves the indexed state alone', async () => {
      mockStorageService.index.mockReturnValue(
        of(reportOf(outcomeRow('device-1', StorageType.Sd, IndexOutcome.Indexed)))
      );

      expect(await store.indexStorage('device-1', StorageType.Sd, '/games/')).toBe(true);

      expect(mockStorageService.index).toHaveBeenCalledWith(
        'device-1',
        StorageType.Sd,
        '/games/',
        expect.any(String)
      );
      expect(store.indexRun()?.startingPath).toBe('/games/');
      expect(sdIndexed('device-1')).toBe(false);
    });

    it('does not clear the indexed state when a folder index fails', async () => {
      await loadDevices(
        createIndexTestDevice('device-1', {
          sdStorage: {
            deviceId: 'device-1',
            type: StorageType.Sd,
            available: true,
            indexExists: true,
          },
        })
      );
      mockStorageService.index.mockReturnValue(
        of(reportOf(outcomeRow('device-1', StorageType.Sd, IndexOutcome.Failed)))
      );

      expect(await store.indexStorage('device-1', StorageType.Sd, '/games/')).toBe(false);

      expect(sdIndexed('device-1')).toBe(true);
    });

    it('treats the root path as a whole-storage index', async () => {
      mockStorageService.index.mockReturnValue(
        of(reportOf(outcomeRow('device-1', StorageType.Sd, IndexOutcome.Indexed)))
      );

      await store.indexStorage('device-1', StorageType.Sd, '/');

      expect(store.indexRun()?.startingPath).toBeNull();
      expect(sdIndexed('device-1')).toBe(true);
    });

    it('leaves no run when the device is busy with a transfer', async () => {
      mockStorageService.index.mockReturnValue(
        throwError(() => new DeviceBusyError('device-1', 'job-1', 'Busy with a transfer.'))
      );

      expect(await store.indexStorage('device-1', StorageType.Sd)).toBe(false);

      expect(store.indexRun()).toBeNull();
      expect(isIndexing()).toBe(false);
      expect(store.error()).toBeNull();
    });

    it('leaves a storage indexed when the request fails before the engine answers', async () => {
      await loadDevices(
        createIndexTestDevice('device-1', {
          sdStorage: { deviceId: 'device-1', type: StorageType.Sd, available: true, indexExists: true },
        })
      );
      mockStorageService.index.mockReturnValue(throwError(() => new Error('Network down.')));

      expect(await store.indexStorage('device-1', StorageType.Sd)).toBe(false);

      expect(store.indexRun()?.report?.storages[0].outcome).toBe(IndexOutcome.Failed);
      expect(sdIndexed('device-1')).toBe(true);
    });

    it('stores a failed report with the error message on any other error', async () => {
      mockStorageService.index.mockReturnValue(
        throwError(() => new Error('Could not reach Trom API to index storage.'))
      );

      expect(await store.indexStorage('device-1', StorageType.Sd)).toBe(false);

      expect(store.indexRun()?.report).toEqual({
        storages: [
          {
            deviceId: 'device-1',
            deviceName: 'Test Device device-1',
            storageType: StorageType.Sd,
            outcome: IndexOutcome.Failed,
            cause: 'Could not reach Trom API to index storage.',
            skipped: [],
          },
        ],
        logFilePath: null,
      });
      expect(sdIndexed('device-1')).toBe(false);
      expect(store.error()).toBeNull();
    });
  });

  describe('indexStorageAllStorage', () => {
    it('targets the usable devices with available storage, in SD then USB order', async () => {
      await loadDevices(
        createIndexTestDevice('device-1'),
        createIndexTestDevice('device-2', {
          sdStorage: { deviceId: 'device-2', type: StorageType.Sd, available: false, indexExists: false },
        }),
        createIndexTestDevice('disabled', { isEnabled: false }),
        createIndexTestDevice('lost', { deviceState: DeviceState.ConnectionLost }),
        createIndexTestDevice('empty', { sdStorage: undefined, usbStorage: undefined })
      );
      const pending = new Subject<IndexReport>();
      mockStorageService.indexAll.mockReturnValue(pending);

      const done = store.indexStorageAllStorage();

      expect(isIndexing()).toBe(true);
      expect(store.indexRun()?.scope).toBe('all');
      expect(store.indexRun()?.targets).toEqual([
        {
          deviceId: 'device-1',
          deviceName: 'Test Device device-1',
          storageTypes: [StorageType.Sd, StorageType.Usb],
        },
        { deviceId: 'device-2', deviceName: 'Test Device device-2', storageTypes: [StorageType.Usb] },
      ]);

      pending.next(reportOf());
      pending.complete();
      await done;
      expect(isIndexing()).toBe(false);
    });

    it('sets each storage indexed state from its own outcome', async () => {
      await loadDevices(createIndexTestDevice('device-1'), createIndexTestDevice('device-2'));
      store.applyIndexStatus({ deviceId: 'device-2', storageType: StorageType.Usb, indexed: true });
      mockStorageService.indexAll.mockReturnValue(
        of(
          reportOf(
            outcomeRow('device-1', StorageType.Sd, IndexOutcome.Indexed, { deviceName: 'Alpha' }),
            outcomeRow('device-1', StorageType.Usb, IndexOutcome.Failed, { deviceName: 'Alpha', cause: 'boom' }),
            outcomeRow('device-2', StorageType.Sd, IndexOutcome.IndexedWithSkips),
            outcomeRow('device-2', StorageType.Usb, IndexOutcome.Busy)
          )
        )
      );

      await store.indexStorageAllStorage();

      expect(sdIndexed('device-1')).toBe(true);
      expect(usbIndexed('device-1')).toBe(false);
      expect(sdIndexed('device-2')).toBe(true);
      expect(usbIndexed('device-2')).toBe(true);
      expect(store.indexRun()?.report?.storages).toHaveLength(4);
      expect(store.indexRun()?.finishedAt).not.toBeNull();
    });

    it('stores a Failed row per target storage when the request fails', async () => {
      await loadDevices(createIndexTestDevice('device-1'));
      mockStorageService.indexAll.mockReturnValue(
        throwError(() => new Error('Could not reach Trom API to index storage.'))
      );

      await store.indexStorageAllStorage();

      const rows = store.indexRun()?.report?.storages ?? [];
      expect(rows.map((r) => [r.storageType, r.outcome, r.cause])).toEqual([
        [StorageType.Sd, IndexOutcome.Failed, 'Could not reach Trom API to index storage.'],
        [StorageType.Usb, IndexOutcome.Failed, 'Could not reach Trom API to index storage.'],
      ]);
      expect(sdIndexed('device-1')).toBe(false);
      expect(store.error()).toBeNull();
    });

    it('leaves a storage indexed when the request fails before the engine answers', async () => {
      await loadDevices(
        createIndexTestDevice('device-1', {
          sdStorage: { deviceId: 'device-1', type: StorageType.Sd, available: true, indexExists: true },
        })
      );
      mockStorageService.indexAll.mockReturnValue(throwError(() => new Error('Network down.')));

      await store.indexStorageAllStorage();

      expect(store.indexRun()?.report?.storages[0].outcome).toBe(IndexOutcome.Failed);
      expect(sdIndexed('device-1')).toBe(true);
    });

    it('leaves no run when a device is busy with a transfer', async () => {
      await loadDevices(createIndexTestDevice('device-1'));
      mockStorageService.indexAll.mockReturnValue(
        throwError(() => new DeviceBusyError('device-1', null, 'Busy with a transfer.'))
      );

      await store.indexStorageAllStorage();

      expect(store.indexRun()).toBeNull();
    });
  });

  describe('dismissIndexRun', () => {
    beforeEach(async () => {
      await loadDevices(createIndexTestDevice('device-1'));
    });

    it('clears a finished run', async () => {
      mockStorageService.index.mockReturnValue(
        of(reportOf(outcomeRow('device-1', StorageType.Sd, IndexOutcome.Indexed)))
      );
      await store.indexStorage('device-1', StorageType.Sd);

      store.dismissIndexRun();

      expect(store.indexRun()).toBeNull();
    });

    it('does not clear a run that is still in progress', () => {
      mockStorageService.index.mockReturnValue(new Subject<IndexReport>());
      void store.indexStorage('device-1', StorageType.Sd);

      store.dismissIndexRun();

      expect(isIndexing()).toBe(true);
    });
  });
});

describe('DeviceStore - resetAllDevices and pingAllDevices', () => {
  let store: InstanceType<typeof DeviceStore>;
  let mockDeviceService: IDeviceService;
  let mockPlayerContext: IPlayerContext;

  const createMockDevice = (deviceId: string): Device => ({
    deviceId,
    comPort: 'COM3',
    name: `Test Device ${deviceId}`,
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
    usbStorage: { deviceId, type: StorageType.Usb, available: true, indexExists: false },
    sdStorage: { deviceId, type: StorageType.Sd, available: true, indexExists: false },
  });

  beforeEach(() => {
    mockDeviceService = {
      findDevices: vi.fn().mockReturnValue(of([])),
      resetDevice: vi.fn().mockReturnValue(of(void 0)),
      pingDevice: vi.fn().mockReturnValue(of(void 0)),
      reconnectDevice: vi.fn().mockReturnValue(of({} as Device)),
      forgetDevice: vi.fn().mockReturnValue(of(void 0)),
      renameDevice: vi.fn().mockReturnValue(of({} as Device)),
      launchAsidPlayer: vi.fn(),
    };
    mockPlayerContext = createMockPlayerContext();

    TestBed.configureTestingModule({
      providers: [
        DeviceStore,
        { provide: DEVICE_SERVICE, useValue: mockDeviceService },
        {
          provide: DEVICE_STORAGE_SERVICE,
          useValue: {
            index: vi.fn(),
            getDirectory: vi.fn(),
            indexAll: vi.fn(),
            search: vi.fn(),
            saveFavorite: vi.fn(),
            removeFavorite: vi.fn(),
            getFavorites: vi.fn(),
          } as unknown as IStorageService,
        },
        { provide: PLAYER_CONTEXT, useValue: mockPlayerContext },
        { provide: CRT_STORAGE, useValue: createMockCrtStorage() },
      ],
    });

    store = TestBed.inject(DeviceStore);
  });

  describe('resetAllDevices', () => {
    it('reflects every device into the player when all resets succeed', async () => {
      const device1 = createMockDevice('device-1');
      const device2 = createMockDevice('device-2');
      mockDeviceService.findDevices = vi.fn().mockReturnValue(of([device1, device2]));
      await store.findDevices();

      await store.resetAllDevices();

      expect(mockDeviceService.resetDevice).toHaveBeenCalledWith('device-1');
      expect(mockDeviceService.resetDevice).toHaveBeenCalledWith('device-2');
      expect(mockPlayerContext.reflectDeviceReset).toHaveBeenCalledWith('device-1');
      expect(mockPlayerContext.reflectDeviceReset).toHaveBeenCalledWith('device-2');
    });

    it('reflects only the device whose reset succeeded, and still resolves, when the other fails', async () => {
      const device1 = createMockDevice('device-1');
      const device2 = createMockDevice('device-2');
      mockDeviceService.findDevices = vi.fn().mockReturnValue(of([device1, device2]));
      await store.findDevices();

      mockDeviceService.resetDevice = vi.fn((deviceId: string) =>
        deviceId === 'device-1' ? throwError(() => new Error('Failed to reset device')) : of(void 0)
      );

      await expect(store.resetAllDevices()).resolves.toBeUndefined();

      expect(mockPlayerContext.reflectDeviceReset).not.toHaveBeenCalledWith('device-1');
      expect(mockPlayerContext.reflectDeviceReset).toHaveBeenCalledWith('device-2');
    });

    it('skips offline devices', async () => {
      const online = createMockDevice('device-1');
      const offline = { ...createMockDevice('device-2'), deviceState: DeviceState.ConnectionLost };
      mockDeviceService.findDevices = vi.fn().mockReturnValue(of([online, offline]));
      await store.findDevices();

      await store.resetAllDevices();

      expect(mockDeviceService.resetDevice).toHaveBeenCalledWith('device-1');
      expect(mockDeviceService.resetDevice).not.toHaveBeenCalledWith('device-2');
    });
  });

  describe('pingAllDevices', () => {
    it('resolves even when one device fails to ping', async () => {
      const device1 = createMockDevice('device-1');
      const device2 = createMockDevice('device-2');
      mockDeviceService.findDevices = vi.fn().mockReturnValue(of([device1, device2]));
      await store.findDevices();

      mockDeviceService.pingDevice = vi.fn((deviceId: string) =>
        deviceId === 'device-1' ? throwError(() => new Error('Failed to ping device')) : of(void 0)
      );

      await expect(store.pingAllDevices()).resolves.toBeUndefined();

      expect(mockDeviceService.pingDevice).toHaveBeenCalledWith('device-1');
      expect(mockDeviceService.pingDevice).toHaveBeenCalledWith('device-2');
    });

    it('skips offline devices', async () => {
      const online = createMockDevice('device-1');
      const offline = { ...createMockDevice('device-2'), deviceState: DeviceState.ConnectionLost };
      mockDeviceService.findDevices = vi.fn().mockReturnValue(of([online, offline]));
      await store.findDevices();

      await store.pingAllDevices();

      expect(mockDeviceService.pingDevice).toHaveBeenCalledWith('device-1');
      expect(mockDeviceService.pingDevice).not.toHaveBeenCalledWith('device-2');
    });
  });
});

describe('DeviceStore - usableDevices and hasEnabledDevices', () => {
  let store: InstanceType<typeof DeviceStore>;
  let mockDeviceService: IDeviceService;

  const createMockDevice = (deviceId: string, overrides: Partial<Device> = {}): Device => ({
    deviceId,
    comPort: 'COM3',
    name: `Test Device ${deviceId}`,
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
    usbStorage: { deviceId, type: StorageType.Usb, available: true, indexExists: false },
    sdStorage: { deviceId, type: StorageType.Sd, available: true, indexExists: false },
    ...overrides,
  });

  beforeEach(() => {
    mockDeviceService = {
      findDevices: vi.fn().mockReturnValue(of([])),
      resetDevice: vi.fn().mockReturnValue(of(void 0)),
      pingDevice: vi.fn().mockReturnValue(of(void 0)),
      reconnectDevice: vi.fn().mockReturnValue(of({} as Device)),
      forgetDevice: vi.fn().mockReturnValue(of(void 0)),
      renameDevice: vi.fn().mockReturnValue(of({} as Device)),
      launchAsidPlayer: vi.fn(),
    };

    TestBed.configureTestingModule({
      providers: [
        DeviceStore,
        { provide: DEVICE_SERVICE, useValue: mockDeviceService },
        {
          provide: DEVICE_STORAGE_SERVICE,
          useValue: {
            index: vi.fn(),
            getDirectory: vi.fn(),
            indexAll: vi.fn(),
            search: vi.fn(),
            saveFavorite: vi.fn(),
            removeFavorite: vi.fn(),
            getFavorites: vi.fn(),
          } as unknown as IStorageService,
        },
        { provide: PLAYER_CONTEXT, useValue: createMockPlayerContext() },
        { provide: CRT_STORAGE, useValue: createMockCrtStorage() },
      ],
    });

    store = TestBed.inject(DeviceStore);
  });

  it('excludes offline devices from usableDevices', async () => {
    const online = createMockDevice('device-1');
    const offline = createMockDevice('device-2', { deviceState: DeviceState.ConnectionLost });
    mockDeviceService.findDevices = vi.fn().mockReturnValue(of([online, offline]));
    await store.findDevices();

    expect(store.usableDevices().map((d) => d.deviceId)).toEqual(['device-1']);
  });

  it('excludes disabled devices from usableDevices', async () => {
    const enabled = createMockDevice('device-1');
    const disabled = createMockDevice('device-2', { isEnabled: false });
    mockDeviceService.findDevices = vi.fn().mockReturnValue(of([enabled, disabled]));
    await store.findDevices();

    expect(store.usableDevices().map((d) => d.deviceId)).toEqual(['device-1']);
  });

  it('reflects usableDevices in hasEnabledDevices', async () => {
    const offline = createMockDevice('device-1', { deviceState: DeviceState.ConnectionLost });
    mockDeviceService.findDevices = vi.fn().mockReturnValue(of([offline]));
    await store.findDevices();

    expect(store.hasEnabledDevices()).toBe(false);
  });
});

describe('DeviceStore - reconnectDevice', () => {
  let store: InstanceType<typeof DeviceStore>;
  let mockDeviceService: IDeviceService;

  const createMockDevice = (deviceId: string, overrides: Partial<Device> = {}): Device => ({
    deviceId,
    comPort: 'COM3',
    name: `Test Device ${deviceId}`,
    fwVersion: '1.0.0',
    machine: DeviceMachine.C64,
    videoStandard: DeviceVideoStandard.Ntsc,
    todClockHz: null,
    hardwareVariant: DeviceHardwareVariant.TeensyRom,
    isCompatible: true,
    isConnected: true,
    deviceState: DeviceState.ConnectionLost,
    isEnabled: true,
    ipAddress: undefined,
    tcpPort: undefined,
    usbStorage: { deviceId, type: StorageType.Usb, available: true, indexExists: false },
    sdStorage: { deviceId, type: StorageType.Sd, available: true, indexExists: false },
    ...overrides,
  });

  beforeEach(() => {
    mockDeviceService = {
      findDevices: vi.fn().mockReturnValue(of([])),
      resetDevice: vi.fn().mockReturnValue(of(void 0)),
      pingDevice: vi.fn().mockReturnValue(of(void 0)),
      reconnectDevice: vi.fn().mockReturnValue(of({} as Device)),
      forgetDevice: vi.fn().mockReturnValue(of(void 0)),
      renameDevice: vi.fn().mockReturnValue(of({} as Device)),
      launchAsidPlayer: vi.fn(),
    };

    TestBed.configureTestingModule({
      providers: [
        DeviceStore,
        { provide: DEVICE_SERVICE, useValue: mockDeviceService },
        {
          provide: DEVICE_STORAGE_SERVICE,
          useValue: {
            index: vi.fn(),
            getDirectory: vi.fn(),
            indexAll: vi.fn(),
            search: vi.fn(),
            saveFavorite: vi.fn(),
            removeFavorite: vi.fn(),
            getFavorites: vi.fn(),
          } as unknown as IStorageService,
        },
        { provide: PLAYER_CONTEXT, useValue: createMockPlayerContext() },
        { provide: CRT_STORAGE, useValue: createMockCrtStorage() },
      ],
    });

    store = TestBed.inject(DeviceStore);
  });

  it('tracks the id as reconnecting while in flight, and clears it once done', async () => {
    const offline = createMockDevice('device-1');
    mockDeviceService.findDevices = vi.fn().mockReturnValue(of([offline]));
    await store.findDevices();

    const reconnectSubject = new Subject<Device>();
    mockDeviceService.reconnectDevice = vi.fn().mockReturnValue(reconnectSubject.asObservable());

    const reconnectPromise = store.reconnectDevice('device-1');
    expect(store.reconnectingDeviceIds()).toEqual(['device-1']);

    reconnectSubject.next(createMockDevice('device-1', { deviceState: DeviceState.Connected }));
    reconnectSubject.complete();
    await reconnectPromise;

    expect(store.reconnectingDeviceIds()).toEqual([]);
  });

  it('replaces the device with the reconnected one, keeping its current isEnabled, and merges the refreshed list', async () => {
    const offline = createMockDevice('device-1', { isEnabled: false });
    const other = createMockDevice('device-2', { deviceState: DeviceState.Connected });
    mockDeviceService.findDevices = vi.fn().mockReturnValue(of([offline, other]));
    await store.findDevices();

    const reconnected = createMockDevice('device-1', {
      deviceState: DeviceState.Connected,
      comPort: 'COM9',
    });
    mockDeviceService.reconnectDevice = vi.fn().mockReturnValue(of(reconnected));

    const updatedOther = createMockDevice('device-2', {
      deviceState: DeviceState.Connected,
      fwVersion: '2.0.0',
    });
    mockDeviceService.findDevices = vi.fn().mockReturnValue(of([reconnected, updatedOther]));

    await store.reconnectDevice('device-1');

    const devices = store.devices();
    const reconnectedDevice = devices.find((d) => d.deviceId === 'device-1');
    const otherDevice = devices.find((d) => d.deviceId === 'device-2');

    expect(reconnectedDevice?.comPort).toBe('COM9');
    expect(reconnectedDevice?.deviceState).toBe(DeviceState.Connected);
    expect(reconnectedDevice?.isEnabled).toBe(false);
    expect(otherDevice?.fwVersion).toBe('2.0.0');
    expect(otherDevice?.isEnabled).toBe(true);
  });

  it('leaves the device as it was, and still clears the reconnecting id, when the reconnect call fails', async () => {
    const offline = createMockDevice('device-1');
    mockDeviceService.findDevices = vi.fn().mockReturnValue(of([offline]));
    await store.findDevices();

    mockDeviceService.reconnectDevice = vi
      .fn()
      .mockReturnValue(throwError(() => new Error('Failed to reconnect device')));
    mockDeviceService.findDevices = vi.fn().mockReturnValue(of([offline]));

    await store.reconnectDevice('device-1');

    const device = store.devices().find((d) => d.deviceId === 'device-1');
    expect(device?.deviceState).toBe(DeviceState.ConnectionLost);
    expect(store.reconnectingDeviceIds()).toEqual([]);
  });

  it('clears the reconnecting id even when the refresh read fails', async () => {
    const offline = createMockDevice('device-1');
    mockDeviceService.findDevices = vi.fn().mockReturnValue(of([offline]));
    await store.findDevices();

    const reconnected = createMockDevice('device-1', { deviceState: DeviceState.Connected });
    mockDeviceService.reconnectDevice = vi.fn().mockReturnValue(of(reconnected));
    mockDeviceService.findDevices = vi
      .fn()
      .mockReturnValue(throwError(() => new Error('refresh failed')));

    await store.reconnectDevice('device-1');

    expect(store.reconnectingDeviceIds()).toEqual([]);
  });
});

describe('DeviceStore - forgetDevice', () => {
  let store: InstanceType<typeof DeviceStore>;
  let mockDeviceService: IDeviceService;
  let mockCrtStorage: Partial<ICrtStorage>;

  const createMockDevice = (deviceId: string, overrides: Partial<Device> = {}): Device => ({
    deviceId,
    comPort: 'COM3',
    name: `Test Device ${deviceId}`,
    fwVersion: '1.0.0',
    machine: DeviceMachine.C64,
    videoStandard: DeviceVideoStandard.Ntsc,
    todClockHz: null,
    hardwareVariant: DeviceHardwareVariant.TeensyRom,
    isCompatible: true,
    isConnected: true,
    deviceState: DeviceState.ConnectionLost,
    isEnabled: true,
    ipAddress: undefined,
    tcpPort: undefined,
    usbStorage: { deviceId, type: StorageType.Usb, available: true, indexExists: false },
    sdStorage: { deviceId, type: StorageType.Sd, available: true, indexExists: false },
    ...overrides,
  });

  beforeEach(() => {
    mockDeviceService = {
      findDevices: vi.fn().mockReturnValue(of([])),
      resetDevice: vi.fn().mockReturnValue(of(void 0)),
      pingDevice: vi.fn().mockReturnValue(of(void 0)),
      reconnectDevice: vi.fn().mockReturnValue(of({} as Device)),
      forgetDevice: vi.fn().mockReturnValue(of(void 0)),
      renameDevice: vi.fn().mockReturnValue(of({} as Device)),
      launchAsidPlayer: vi.fn(),
    };

    mockCrtStorage = createMockCrtStorage();

    TestBed.configureTestingModule({
      providers: [
        DeviceStore,
        { provide: DEVICE_SERVICE, useValue: mockDeviceService },
        {
          provide: DEVICE_STORAGE_SERVICE,
          useValue: {
            index: vi.fn(),
            getDirectory: vi.fn(),
            indexAll: vi.fn(),
            search: vi.fn(),
            saveFavorite: vi.fn(),
            removeFavorite: vi.fn(),
            getFavorites: vi.fn(),
          } as unknown as IStorageService,
        },
        { provide: PLAYER_CONTEXT, useValue: createMockPlayerContext() },
        { provide: CRT_STORAGE, useValue: mockCrtStorage },
      ],
    });

    store = TestBed.inject(DeviceStore);
  });

  it('removes the device from devices on success', async () => {
    const offline = createMockDevice('device-1');
    mockDeviceService.findDevices = vi.fn().mockReturnValue(of([offline]));
    await store.findDevices();

    await store.forgetDevice('device-1');

    expect(store.devices()).toEqual([]);
  });

  it('leaves the device in place on failure', async () => {
    const offline = createMockDevice('device-1');
    mockDeviceService.findDevices = vi.fn().mockReturnValue(of([offline]));
    await store.findDevices();

    mockDeviceService.forgetDevice = vi
      .fn()
      .mockReturnValue(throwError(() => new Error('Failed to forget device')));

    await store.forgetDevice('device-1');

    expect(store.devices().map((d) => d.deviceId)).toEqual(['device-1']);
  });

  it('clears the CRT settings for that device after a successful forget', async () => {
    const offline = createMockDevice('device-1');
    mockDeviceService.findDevices = vi.fn().mockReturnValue(of([offline]));
    await store.findDevices();

    await store.forgetDevice('device-1');

    expect(mockCrtStorage.clearDevice).toHaveBeenCalledTimes(1);
    expect(mockCrtStorage.clearDevice).toHaveBeenCalledWith('device-1');
  });

  it('keeps the CRT settings when the forget fails', async () => {
    const offline = createMockDevice('device-1');
    mockDeviceService.findDevices = vi.fn().mockReturnValue(of([offline]));
    await store.findDevices();

    mockDeviceService.forgetDevice = vi
      .fn()
      .mockReturnValue(throwError(() => new Error('Failed to forget device')));

    await store.forgetDevice('device-1');

    expect(mockCrtStorage.clearDevice).not.toHaveBeenCalled();
  });
});

describe('DeviceStore - renameDevice', () => {
  let store: InstanceType<typeof DeviceStore>;
  let mockDeviceService: IDeviceService;

  const createMockDevice = (deviceId: string, overrides: Partial<Device> = {}): Device => ({
    deviceId,
    comPort: 'COM3',
    name: `Test Device ${deviceId}`,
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
    usbStorage: { deviceId, type: StorageType.Usb, available: true, indexExists: false },
    sdStorage: { deviceId, type: StorageType.Sd, available: true, indexExists: false },
    ...overrides,
  });

  beforeEach(() => {
    mockDeviceService = {
      findDevices: vi.fn().mockReturnValue(of([])),
      resetDevice: vi.fn().mockReturnValue(of(void 0)),
      pingDevice: vi.fn().mockReturnValue(of(void 0)),
      reconnectDevice: vi.fn().mockReturnValue(of({} as Device)),
      forgetDevice: vi.fn().mockReturnValue(of(void 0)),
      renameDevice: vi.fn().mockReturnValue(of({} as Device)),
      launchAsidPlayer: vi.fn(),
    };

    TestBed.configureTestingModule({
      providers: [
        DeviceStore,
        { provide: DEVICE_SERVICE, useValue: mockDeviceService },
        {
          provide: DEVICE_STORAGE_SERVICE,
          useValue: {
            index: vi.fn(),
            getDirectory: vi.fn(),
            indexAll: vi.fn(),
            search: vi.fn(),
            saveFavorite: vi.fn(),
            removeFavorite: vi.fn(),
            getFavorites: vi.fn(),
          } as unknown as IStorageService,
        },
        { provide: PLAYER_CONTEXT, useValue: createMockPlayerContext() },
        { provide: CRT_STORAGE, useValue: createMockCrtStorage() },
      ],
    });

    store = TestBed.inject(DeviceStore);
  });

  async function loadDevices(...devices: Device[]): Promise<void> {
    mockDeviceService.findDevices = vi.fn().mockReturnValue(of(devices));
    await store.findDevices();
  }

  it('renames only the targeted device, keeps its isEnabled, and resolves true', async () => {
    await loadDevices(createMockDevice('device-1'), createMockDevice('device-2'));
    await store.disableDevice('device-1');
    mockDeviceService.renameDevice = vi
      .fn()
      .mockReturnValue(of(createMockDevice('device-1', { name: 'Living Room' })));

    const result = await store.renameDevice('device-1', 'Living Room');

    expect(result).toBe(true);
    expect(mockDeviceService.renameDevice).toHaveBeenCalledWith('device-1', 'Living Room');
    const [renamed, untouched] = store.devices();
    expect(renamed.name).toBe('Living Room');
    expect(renamed.isEnabled).toBe(false);
    expect(untouched.name).toBe('Test Device device-2');
  });

  it('resolves false and leaves the state untouched when the API call fails', async () => {
    await loadDevices(createMockDevice('device-1'));
    const before = store.devices();
    mockDeviceService.renameDevice = vi
      .fn()
      .mockReturnValue(throwError(() => new Error('Failed to rename device')));

    const result = await store.renameDevice('device-1', 'Living Room');

    expect(result).toBe(false);
    expect(store.devices()).toBe(before);
    expect(store.devices()[0].name).toBe('Test Device device-1');
  });

  it('keeps the new name through a reconnect refresh, because the API now owns it', async () => {
    await loadDevices(createMockDevice('device-1'));
    const renamed = createMockDevice('device-1', { name: 'Living Room' });
    mockDeviceService.renameDevice = vi.fn().mockReturnValue(of(renamed));
    await store.renameDevice('device-1', 'Living Room');

    mockDeviceService.reconnectDevice = vi.fn().mockReturnValue(of(renamed));
    mockDeviceService.findDevices = vi.fn().mockReturnValue(of([renamed]));
    await store.reconnectDevice('device-1');

    expect(store.devices()[0].name).toBe('Living Room');
  });
});

describe('DeviceStore - applyIndexStatus and refreshDevices', () => {
  let store: InstanceType<typeof DeviceStore>;
  let mockDeviceService: IDeviceService;

  const createMockDevice = (deviceId: string, overrides: Partial<Device> = {}): Device => ({
    deviceId,
    comPort: 'COM3',
    name: `Test Device ${deviceId}`,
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
    usbStorage: { deviceId, type: StorageType.Usb, available: true, indexExists: false },
    sdStorage: { deviceId, type: StorageType.Sd, available: true, indexExists: false },
    ...overrides,
  });

  beforeEach(() => {
    mockDeviceService = {
      findDevices: vi.fn().mockReturnValue(of([])),
      resetDevice: vi.fn(),
      pingDevice: vi.fn(),
      reconnectDevice: vi.fn(),
      forgetDevice: vi.fn(),
      renameDevice: vi.fn(),
      launchAsidPlayer: vi.fn(),
    };

    TestBed.configureTestingModule({
      providers: [
        DeviceStore,
        { provide: DEVICE_SERVICE, useValue: mockDeviceService },
        { provide: DEVICE_STORAGE_SERVICE, useValue: {} as IStorageService },
        { provide: PLAYER_CONTEXT, useValue: createMockPlayerContext() },
        { provide: CRT_STORAGE, useValue: createMockCrtStorage() },
      ],
    });

    store = TestBed.inject(DeviceStore);
  });

  async function loadDevices(...devices: Device[]): Promise<void> {
    mockDeviceService.findDevices = vi.fn().mockReturnValue(of(devices));
    await store.findDevices();
  }

  describe('applyIndexStatus', () => {
    it('sets only the matching device and storage', async () => {
      await loadDevices(createMockDevice('device-1'), createMockDevice('device-2'));

      store.applyIndexStatus({ deviceId: 'device-1', storageType: StorageType.Sd, indexed: true });

      const [first, second] = store.devices();
      expect(first.sdStorage.indexExists).toBe(true);
      expect(first.usbStorage.indexExists).toBe(false);
      expect(second.sdStorage.indexExists).toBe(false);
      expect(second.usbStorage.indexExists).toBe(false);
    });

    it('clears indexExists when the index is gone', async () => {
      await loadDevices(
        createMockDevice('device-1', {
          usbStorage: {
            deviceId: 'device-1',
            type: StorageType.Usb,
            available: true,
            indexExists: true,
          },
        })
      );

      store.applyIndexStatus({
        deviceId: 'device-1',
        storageType: StorageType.Usb,
        indexed: false,
      });

      expect(store.devices()[0].usbStorage.indexExists).toBe(false);
    });

    it('ignores an unknown device', async () => {
      await loadDevices(createMockDevice('device-1'));
      const before = store.devices();

      store.applyIndexStatus({ deviceId: 'nope', storageType: StorageType.Sd, indexed: true });

      expect(store.devices()).toEqual(before);
    });
  });

  describe('refreshDevices', () => {
    it('merges the latest list, keeping isEnabled for known devices and adding new ones', async () => {
      await loadDevices(createMockDevice('device-1'), createMockDevice('device-2'));
      await store.disableDevice('device-1');
      mockDeviceService.findDevices = vi
        .fn()
        .mockReturnValue(of([createMockDevice('device-1'), createMockDevice('device-3')]));

      await store.refreshDevices();

      expect(store.devices().map((d) => [d.deviceId, d.isEnabled])).toEqual([
        ['device-1', false],
        ['device-3', true],
      ]);
    });

    it('leaves devices and isLoading untouched when the read fails', async () => {
      await loadDevices(createMockDevice('device-1'));
      const before = store.devices();
      mockDeviceService.findDevices = vi.fn().mockReturnValue(throwError(() => new Error('down')));

      await store.refreshDevices();

      expect(store.devices()).toBe(before);
      expect(store.isLoading()).toBe(false);
    });
  });
});
