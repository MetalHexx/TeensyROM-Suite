import { WritableStateSource } from '@ngrx/signals';
import { createAction } from '@teensyrom-nx/utils';
import { updateState } from '../../with-devtools';
import { DeviceState } from '../device-store';

type SignalStore<T> = {
  [K in keyof T]: () => T[K];
};

export function dismissIndexRun(
  store: SignalStore<DeviceState> & WritableStateSource<DeviceState>
) {
  return {
    /** Clears the index run. A run still in progress is left alone: only a finished run can be dismissed. */
    dismissIndexRun: (): void => {
      if (store.indexRun()?.report === null) {
        return;
      }
      updateState(store, createAction('dismiss-index-run'), { indexRun: null });
    },
  };
}
