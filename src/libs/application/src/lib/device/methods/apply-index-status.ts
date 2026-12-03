import { WritableStateSource } from '@ngrx/signals';
import { IndexStatusChange } from '@teensyrom-nx/domain';
import { createAction } from '@teensyrom-nx/utils';
import { updateState } from '../../with-devtools';
import { DeviceState } from '../device-store';
import { setStorageIndexed } from './storage-index-state';

type SignalStore<T> = {
  [K in keyof T]: () => T[K];
};

export function applyIndexStatus(
  store: SignalStore<DeviceState> & WritableStateSource<DeviceState>
) {
  return {
    /** Applies an index status pushed by the engine to the matching device's storage. An unknown device is ignored. */
    applyIndexStatus: (change: IndexStatusChange): void => {
      const actionMessage = createAction('apply-index-status');

      updateState(store, actionMessage, (state) => ({
        devices: setStorageIndexed(
          state.devices,
          change.deviceId,
          change.storageType,
          change.indexed
        ),
      }));
    },
  };
}
