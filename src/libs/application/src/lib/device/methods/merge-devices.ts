import { Device } from '@teensyrom-nx/domain';

/**
 * Returns the `latest` device list with each device's `isEnabled` carried over from `current`.
 * `isEnabled` is a UI choice the API's records don't hold, so a plain replace would reset every
 * device to enabled. A device that isn't in `current` keeps the value `latest` gave it.
 */
export function mergeKeepingEnabled(current: Device[], latest: Device[]): Device[] {
  const enabledById = new Map(current.map((device) => [device.deviceId, device.isEnabled]));

  return latest.map((device) => ({
    ...device,
    isEnabled: enabledById.get(device.deviceId) ?? device.isEnabled,
  }));
}
