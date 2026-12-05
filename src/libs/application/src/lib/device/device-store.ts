import { inject, computed } from '@angular/core';
import { signalStore, withMethods, withState, withComputed } from '@ngrx/signals';
import { withDevtools } from '../with-devtools';
import {
  Device,
  DEVICE_SERVICE,
  IDeviceService,
  CRT_STORAGE,
  ICrtStorage,
  DEVICE_STORAGE_SERVICE,
  IStorageService,
  DeviceState as DeviceConnectionState,
} from '@teensyrom-nx/domain';
import {
  findDevices,
  enableDevice,
  disableDevice,
  reconnectDevice,
  forgetDevice,
  renameDevice,
} from './methods/index';
import { indexStorage } from './methods/index-storage';
import { indexAllStorage } from './methods/index-all-storage';
import { dismissIndexRun } from './methods/dismiss-index-run';
import { IndexRun } from './index-run';
import { IndexRunSession } from './own-index-runs';
import { observeIndexRuns } from './methods/observe-index-runs';
import { resetAllDevices } from './methods/reset-all-devices';
import { pingAllDevices } from './methods/ping-devices';
import { applyIndexStatus } from './methods/apply-index-status';
import { refreshDevices } from './methods/refresh-devices';

export type DeviceState = {
  devices: Device[];
  hasInitialised: boolean;
  isLoading: boolean;
  /** The queue of index dialog groups; the head is the one on screen. */
  indexRuns: IndexRun[];
  error: string | null;
  reconnectingDeviceIds: string[];
};

const initialState: DeviceState = {
  devices: [],
  hasInitialised: false,
  isLoading: true,
  indexRuns: [],
  error: null,
  reconnectingDeviceIds: [],
};

export const DeviceStore = signalStore(
  { providedIn: 'root' },
  withDevtools('devices'),
  withState(initialState),
  withComputed((store) => {
    const usableDevices = computed(() =>
      store
        .devices()
        .filter(
          (device) => device.isEnabled && device.deviceState !== DeviceConnectionState.ConnectionLost
        )
    );

    return {
      usableDevices,
      hasEnabledDevices: computed(() => usableDevices().length > 0),
      /** The group of index runs on screen: the head of the queue, or null when there is none. */
      indexRun: computed(() => store.indexRuns()[0] ?? null),
    };
  }),
  withMethods(
    (
      store,
      deviceService: IDeviceService = inject(DEVICE_SERVICE),
      storageService: IStorageService = inject(DEVICE_STORAGE_SERVICE),
      crtStorage: ICrtStorage = inject(CRT_STORAGE)
    ) => {
      const indexRunSession = new IndexRunSession();
      return {
        ...findDevices(store, deviceService),
        ...enableDevice(store),
        ...disableDevice(store),
        ...reconnectDevice(store, deviceService),
        ...forgetDevice(store, deviceService, crtStorage),
        ...renameDevice(store, deviceService),
        ...indexStorage(store, indexRunSession, storageService),
        ...indexAllStorage(store, indexRunSession, storageService),
        ...observeIndexRuns(store, indexRunSession),
        ...dismissIndexRun(store),
        ...resetAllDevices(store, deviceService),
        ...pingAllDevices(store, deviceService),
        ...applyIndexStatus(store),
        ...refreshDevices(store, deviceService),
      };
    }
  )
);
