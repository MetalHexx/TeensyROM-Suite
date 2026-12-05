import { inject } from '@angular/core';
import { WritableStateSource } from '@ngrx/signals';
import {
  IStorageService,
  DEVICE_STORAGE_SERVICE,
  IndexOutcome,
  StorageType,
} from '@teensyrom-nx/domain';
import { map } from 'rxjs';
import { DeviceState } from '../device-store';
import { IndexRunSession } from '../own-index-runs';
import { runLocalIndex } from './run-local-index';

type SignalStore<T> = {
  [K in keyof T]: () => T[K];
};

/** True when the index covers the whole storage: no starting path, or the root. */
function isFullIndex(startingPath?: string): boolean {
  return !startingPath || startingPath === '/';
}

export function indexStorage(
  store: SignalStore<DeviceState> & WritableStateSource<DeviceState>,
  session: IndexRunSession,
  storageService: IStorageService = inject(DEVICE_STORAGE_SERVICE)
) {
  return {
    /**
     * Indexes a device's storage, or only the folder at `startingPath` and everything below it, and
     * holds the run in the queue of index runs until it is dismissed. Marks the storage as indexed (`indexExists`)
     * from the engine's outcome only for a full index, since a partial one leaves the rest of the storage as
     * it was. A failure raised on the web side (the engine never answered) leaves it untouched.
     *
     * @returns `true` when the storage was indexed (skipped items allowed); `false` when it was
     *   stopped, failed, busy or the device was busy with a transfer or an index.
     */
    indexStorage: async (
      deviceId: string,
      storageType: StorageType,
      startingPath?: string
    ): Promise<boolean> => {
      const fullIndex = isFullIndex(startingPath);
      const deviceName = store.devices().find((d) => d.deviceId === deviceId)?.name ?? '';

      const report = await runLocalIndex(store, session, {
        action: 'index-storage',
        scope: 'storage',
        targets: [{ deviceId, deviceName, storageTypes: [storageType] }],
        startingPath: fullIndex ? null : (startingPath ?? null),
        setsIndexed: fullIndex,
        request: (clientRunId) =>
          storageService.index(deviceId, storageType, startingPath, clientRunId).pipe(
            map((result) => ({
              ...result,
              storages: result.storages.map((row) => ({ ...row, deviceName })),
            }))
          ),
      });

      const outcome = report?.storages[0]?.outcome;
      return outcome === IndexOutcome.Indexed || outcome === IndexOutcome.IndexedWithSkips;
    },
  };
}
