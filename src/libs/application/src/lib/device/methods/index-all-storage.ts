import { inject } from '@angular/core';
import { WritableStateSource } from '@ngrx/signals';
import {
  IStorageService,
  DEVICE_STORAGE_SERVICE,
  DeviceBusyError,
  DeviceState as DeviceConnectionState,
  IndexReport,
  StorageType,
} from '@teensyrom-nx/domain';
import { createAction } from '@teensyrom-nx/utils';
import { firstValueFrom } from 'rxjs';
import { updateState } from '../../with-devtools';
import { DeviceState } from '../device-store';
import { IndexRun, IndexRunTarget } from '../index-run';
import { applyIndexOutcomes, failedReport } from './index-run-state';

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
  storageService: IStorageService = inject(DEVICE_STORAGE_SERVICE)
) {
  return {
    /**
     * Indexes every available storage on every usable device and holds the run in `indexRun` until it
     * is dismissed. Each storage's `indexExists` follows its own outcome
     * in the engine's report; a failure raised on the web side leaves them untouched.
     */
    indexStorageAllStorage: async (): Promise<void> => {
      const targets = indexAllTargets(store.devices());
      const run: IndexRun = {
        scope: 'all',
        targets,
        startingPath: null,
        startedAt: Date.now(),
        finishedAt: null,
        report: null,
      };
      updateState(store, createAction('index-all-storage-start'), { indexRun: run });

      let report: IndexReport;
      let fromEngine = true;
      try {
        report = await firstValueFrom(storageService.indexAll());
      } catch (error) {
        if (error instanceof DeviceBusyError) {
          updateState(store, createAction('index-all-storage-busy'), { indexRun: null });
          return;
        }
        fromEngine = false;
        report = failedReport(targets, error instanceof Error ? error.message : String(error));
      }

      updateState(store, createAction('index-all-storage-finish'), (state) => ({
        indexRun: { ...run, report, finishedAt: Date.now() },
        devices: fromEngine ? applyIndexOutcomes(state.devices, report.storages) : state.devices,
      }));
    },
  };
}
