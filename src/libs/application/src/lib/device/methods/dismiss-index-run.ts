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
    /**
     * Clears the head group of index runs, so the next queued group, if any, shows. A group still in
     * progress is left alone: only a finished one can be dismissed.
     */
    dismissIndexRun: (): void => {
      const head = store.indexRuns()[0];
      if (!head || head.report === null) {
        return;
      }
      updateState(store, createAction('dismiss-index-run'), (state) => ({
        indexRuns: state.indexRuns.slice(1),
      }));
    },
  };
}
