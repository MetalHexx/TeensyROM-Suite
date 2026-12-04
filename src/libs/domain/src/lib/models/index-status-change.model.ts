import { StorageType } from './storage-type.enum';

/** A pushed change to whether a device's storage has an index. */
export interface IndexStatusChange {
  deviceId: string;
  storageType: StorageType;
  indexed: boolean;
}
