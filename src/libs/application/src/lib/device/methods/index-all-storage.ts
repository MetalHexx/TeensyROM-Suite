import { inject } from '@angular/core';
import { WritableStateSource } from '@ngrx/signals';
import {
  IStorageService,
  DEVICE_STORAGE_SERVICE,
  DeviceState as DeviceConnectionState,
  StorageType,
} from '@teensyrom-nx/domain';
import { DeviceState } from '../device-store';
import { IndexRunTarget } from '../index-run';
import { IndexRunSession } from '../own-index-runs';
import { runLocalIndex } from './run-local-index';

type SignalStore<T> = {
  [K in keyof T]: () => T[K];
};

/** The usable devices with at least one available storage, each with its available storages in SD, USB order. */
function indexAllTargets(devices: DeviceState['devices']): IndexRunTarget[] {
  return devices
    .filter((device) => device.isEnabled && device.deviceState !== DeviceConnectionState.ConnectionLost)
    .map((device) => ({
      deviceId: device.deviceId,
      deviceName: device.name,
      storageTypes: [
        device.sdStorage?.available ? StorageType.Sd : null,
        device.usbStorage?.available ? StorageType.Usb : null,
      ].filter((type): type is StorageType => type !== null),
    }))
    .filter((target) => target.storageTypes.length > 0);
}

export function indexAllStorage(
  store: SignalStore<DeviceState> & WritableStateSource<DeviceState>,
  session: IndexRunSession,
  storageService: IStorageService = inject(DEVICE_STORAGE_SERVICE)
) {
  return {
    /**
     * Indexes every available storage on every usable device and holds the run in the queue of index
     * runs until it is dismissed. Each storage's `indexExists` follows its own outcome
     * in the engine's report; a failure raised on the web side leaves them untouched.
     */
    indexStorageAllStorage: async (): Promise<void> => {
      await runLocalIndex(store, session, {
        action: 'index-all-storage',
        scope: 'all',
        targets: indexAllTargets(store.devices()),
        startingPath: null,
        setsIndexed: true,
        request: (clientRunId) => storageService.indexAll(clientRunId),
      });
    },
  };
}
