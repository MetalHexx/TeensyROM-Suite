import { inject } from '@angular/core';
import { WritableStateSource } from '@ngrx/signals';
import { IDeviceService, DEVICE_SERVICE } from '@teensyrom-nx/domain';
import { createAction, logError } from '@teensyrom-nx/utils';
import { firstValueFrom } from 'rxjs';
import { updateState } from '../../with-devtools';
import { DeviceState } from '../device-store';

type SignalStore<T> = {
  [K in keyof T]: () => T[K];
};

export function refreshDevices(
  store: SignalStore<DeviceState> & WritableStateSource<DeviceState>,
  deviceService: IDeviceService = inject(DEVICE_SERVICE)
) {
  return {
    /**
     * Re-reads the records-only device list and merges it into state, keeping each known device's
     * `isEnabled`. Unlike `findDevices` it never touches `isLoading` and, on failure, leaves
     * `devices` as it was.
     */
    refreshDevices: async (): Promise<void> => {
      try {
        const latest = await firstValueFrom(deviceService.findDevices(false));

        updateState(store, createAction('refresh-devices'), (state) => {
          const enabledById = new Map(
            state.devices.map((device) => [device.deviceId, device.isEnabled])
          );
          return {
            devices: latest.map((device) => ({
              ...device,
              isEnabled: enabledById.get(device.deviceId) ?? device.isEnabled,
            })),
          };
        });
      } catch (error) {
        logError('DeviceStore: Failed to refresh devices', error);
      }
    },
  };
}
