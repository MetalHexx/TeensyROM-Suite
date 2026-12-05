import { inject } from '@angular/core';
import { WritableStateSource } from '@ngrx/signals';
import {
  IStorageService,
  DEVICE_STORAGE_SERVICE,
  DeviceBusyError,
  IndexOutcome,
  IndexReport,
  StorageType,
} from '@teensyrom-nx/domain';
import { createAction } from '@teensyrom-nx/utils';
import { firstValueFrom } from 'rxjs';
import { updateState } from '../../with-devtools';
import { DeviceState } from '../device-store';
import { IndexRun } from '../index-run';
import { applyIndexOutcomes, failedReport } from './index-run-state';

type SignalStore<T> = {
  [K in keyof T]: () => T[K];
};

/** True when the index covers the whole storage: no starting path, or the root. */
function isFullIndex(startingPath?: string): boolean {
  return !startingPath || startingPath === '/';
}

export function indexStorage(
  store: SignalStore<DeviceState> & WritableStateSource<DeviceState>,
  storageService: IStorageService = inject(DEVICE_STORAGE_SERVICE)
) {
  return {
    /**
     * Indexes a device's storage, or only the folder at `startingPath` and everything below it, and
     * holds the run in `indexRun` until it is dismissed. Marks the storage as indexed (`indexExists`)
     * from the engine's outcome only for a full index, since a partial one leaves the rest of the storage as
     * it was. A failure raised on the web side (the engine never answered) leaves it untouched.
     *
     * @returns `true` when the storage was indexed (skipped items allowed); `false` when it was
     *   stopped, failed, busy or the device was busy with a transfer.
     */
    indexStorage: async (
      deviceId: string,
      storageType: StorageType,
      startingPath?: string
    ): Promise<boolean> => {
      const fullIndex = isFullIndex(startingPath);
      const deviceName = store.devices().find((d) => d.deviceId === deviceId)?.name ?? '';
      const target = { deviceId, deviceName, storageTypes: [storageType] };
      const run: IndexRun = {
        scope: 'storage',
        targets: [target],
        startingPath: fullIndex ? null : (startingPath ?? null),
        startedAt: Date.now(),
        finishedAt: null,
        report: null,
      };
      updateState(store, createAction('index-storage-start'), { indexRun: run });

      let report: IndexReport;
      let fromEngine = true;
      try {
        const result = await firstValueFrom(
          storageService.index(deviceId, storageType, startingPath)
        );
        report = { ...result, storages: result.storages.map((row) => ({ ...row, deviceName })) };
      } catch (error) {
        if (error instanceof DeviceBusyError) {
          updateState(store, createAction('index-storage-busy'), { indexRun: null });
          return false;
        }
        fromEngine = false;
        report = failedReport([target], error instanceof Error ? error.message : String(error));
      }

      updateState(store, createAction('index-storage-finish'), (state) => ({
        indexRun: { ...run, report, finishedAt: Date.now() },
        devices: fullIndex && fromEngine ? applyIndexOutcomes(state.devices, report.storages) : state.devices,
      }));

      const outcome = report.storages[0]?.outcome;
      return outcome === IndexOutcome.Indexed || outcome === IndexOutcome.IndexedWithSkips;
    },
  };
}
