// Export fixture type interface
export type { MockDeviceFixture } from './fixture.types';

// Export all device fixtures
export {
  disconnectedDevice,
  noDevices,
  singleDevice,
  unavailableStorageDevice,
} from './devices.fixture';

// Export indexing-specific fixtures
export {
  deviceWithAvailableStorage,
  deviceWithUnavailableUsbStorage,
  allStorageUnavailable,
  noDevicesForIndexing,
} from './indexing.fixture';
