import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { Subject, of, throwError } from 'rxjs';
import {
  ALERT_SERVICE,
  CRT_STORAGE,
  DEVICE_SERVICE,
  DEVICE_STORAGE_SERVICE,
  Device,
  DeviceHardwareVariant,
  DeviceMachine,
  DeviceState,
  DeviceVideoStandard,
  INDEX_HUB_SERVICE,
  IndexStatusChange,
  StorageType,
} from '@teensyrom-nx/domain';
import { PLAYER_CONTEXT } from '../player/player-context.interface';
import { DeviceStore } from './device-store';
import { IndexStatusTracker } from './index-status-tracker';

const createDevice = (deviceId: string, overrides: Partial<Device> = {}): Device => ({
  deviceId,
  comPort: 'COM3',
  name: 'TR-1',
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

const sdIndexed = (indexed: boolean): IndexStatusChange => ({
  deviceId: 'device-1',
  storageType: StorageType.Sd,
  indexed,
});

describe('IndexStatusTracker', () => {
  let tracker: IndexStatusTracker;
  let store: InstanceType<typeof DeviceStore>;
  let changes$: Subject<IndexStatusChange>;
  let reconnected$: Subject<void>;
  let hub: { connect: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> };
  let alerts: { success: ReturnType<typeof vi.fn>; warning: ReturnType<typeof vi.fn> };
  let findDevices: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    changes$ = new Subject();
    reconnected$ = new Subject();
    hub = {
      connect: vi.fn().mockResolvedValue(undefined),
      disconnect: vi.fn().mockResolvedValue(undefined),
    };
    alerts = { success: vi.fn(), warning: vi.fn() };
    findDevices = vi.fn().mockReturnValue(of([createDevice('device-1')]));

    TestBed.configureTestingModule({
      providers: [
        { provide: DEVICE_SERVICE, useValue: { findDevices } },
        { provide: DEVICE_STORAGE_SERVICE, useValue: {} },
        { provide: PLAYER_CONTEXT, useValue: {} },
        { provide: CRT_STORAGE, useValue: {} },
        {
          provide: INDEX_HUB_SERVICE,
          useValue: {
            ...hub,
            changes$,
            reconnected$,
            runStarted$: new Subject(),
            runFinished$: new Subject(),
            connectionLost$: new Subject(),
            getActiveRuns: vi.fn().mockResolvedValue([]),
          },
        },
        { provide: ALERT_SERVICE, useValue: alerts },
      ],
    });

    store = TestBed.inject(DeviceStore);
    tracker = TestBed.inject(IndexStatusTracker);
    await store.findDevices();
    findDevices.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('connects once even when started twice', async () => {
    await tracker.start();
    await tracker.start();

    expect(hub.connect).toHaveBeenCalledTimes(1);
  });

  it('applies a push to the store and shows one success alert naming the device', async () => {
    await tracker.start();

    changes$.next(sdIndexed(true));

    expect(store.devices()[0].sdStorage.indexExists).toBe(true);
    expect(alerts.success).toHaveBeenCalledTimes(1);
    expect(alerts.success).toHaveBeenCalledWith("TR-1's SD storage is indexed");
    expect(alerts.warning).not.toHaveBeenCalled();
  });

  it('names the USB storage in the alert', async () => {
    await tracker.start();

    changes$.next({ deviceId: 'device-1', storageType: StorageType.Usb, indexed: true });

    expect(alerts.success).toHaveBeenCalledWith("TR-1's USB storage is indexed");
  });

  it('clears indexExists without an alert when the index is gone', async () => {
    await tracker.start();
    changes$.next(sdIndexed(true));
    alerts.success.mockClear();

    changes$.next(sdIndexed(false));

    expect(store.devices()[0].sdStorage.indexExists).toBe(false);
    expect(alerts.success).not.toHaveBeenCalled();
    expect(alerts.warning).not.toHaveBeenCalled();
  });

  it('does not double-handle a push when started twice', async () => {
    await tracker.start();
    await tracker.start();

    changes$.next(sdIndexed(true));

    expect(alerts.success).toHaveBeenCalledTimes(1);
  });

  describe('reconnect', () => {
    it('refetches devices without touching isLoading', async () => {
      await tracker.start();

      reconnected$.next();
      await vi.waitFor(() => expect(findDevices).toHaveBeenCalledWith(false));

      expect(findDevices).toHaveBeenCalledTimes(1);
      expect(store.isLoading()).toBe(false);
    });

    it('keeps a device the user disabled disabled', async () => {
      await tracker.start();
      await store.disableDevice('device-1');

      reconnected$.next();
      await vi.waitFor(() => expect(findDevices).toHaveBeenCalledTimes(1));
      await Promise.resolve();

      expect(store.devices()[0].isEnabled).toBe(false);
    });

    it('leaves devices intact when the refetch fails', async () => {
      await tracker.start();
      const before = store.devices();
      findDevices.mockReturnValue(throwError(() => new Error('down')));

      reconnected$.next();
      await vi.waitFor(() => expect(findDevices).toHaveBeenCalledTimes(1));
      await Promise.resolve();

      expect(store.devices()).toBe(before);
      expect(store.isLoading()).toBe(false);
    });
  });

  describe('first connect fails', () => {
    it('retries after the retry delay and refetches devices once the retry succeeds', async () => {
      vi.useFakeTimers();
      hub.connect.mockRejectedValueOnce(new Error('engine down'));

      await tracker.start();
      expect(hub.connect).toHaveBeenCalledTimes(1);
      expect(findDevices).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(10_000);

      expect(hub.connect).toHaveBeenCalledTimes(2);
      expect(findDevices).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(60_000);
      expect(hub.connect).toHaveBeenCalledTimes(2);
      expect(findDevices).toHaveBeenCalledTimes(1);
    });

    it('keeps retrying while the hub stays unreachable, without starting a second loop', async () => {
      vi.useFakeTimers();
      hub.connect.mockRejectedValue(new Error('engine down'));

      await tracker.start();
      await tracker.start();
      await vi.advanceTimersByTimeAsync(10_000);
      await vi.advanceTimersByTimeAsync(10_000);

      expect(hub.connect).toHaveBeenCalledTimes(3);
      expect(findDevices).not.toHaveBeenCalled();
    });
  });
});
