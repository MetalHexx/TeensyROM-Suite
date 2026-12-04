import { Device, StorageType } from '@teensyrom-nx/domain';

/**
 * Returns a new device list in which the given device's storage of `storageType` has `indexExists`
 * set to `indexed`. Other devices, the device's other storage, and a missing storage object are
 * left as they are.
 */
export function setStorageIndexed(
  devices: Device[],
  deviceId: string,
  storageType: StorageType,
  indexed: boolean
): Device[] {
  return devices.map((device) => {
    if (device.deviceId !== deviceId) {
      return device;
    }

    if (storageType === StorageType.Sd) {
      return {
        ...device,
        sdStorage: device.sdStorage
          ? { ...device.sdStorage, indexExists: indexed }
          : device.sdStorage,
      };
    }

    return {
      ...device,
      usbStorage: device.usbStorage
        ? { ...device.usbStorage, indexExists: indexed }
        : device.usbStorage,
    };
  });
}
