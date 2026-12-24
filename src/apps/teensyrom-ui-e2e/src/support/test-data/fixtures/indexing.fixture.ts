/**
 * Indexing Test Fixtures
 *
 * Pre-built device scenarios specifically designed for storage indexing E2E tests.
 * These fixtures vary storage availability states to test different indexing scenarios.
 *
 * @see E2E_TESTS.md for test architecture and patterns
 * @see E2E_FIXTURES.md for general fixture documentation
 */
import { DeviceState, TeensyStorageType } from '@teensyrom-nx/data-access/api-client';
import { faker } from '../faker-config';
import { generateCartStorage, generateDevice } from '../generators/device.generators';
import type { MockDeviceFixture } from './fixture.types';

/**
 * Single connected device with both USB and SD storage available.
 *
 * **Scenario**: Device ready for indexing all storage types.
 * Perfect for testing single-device indexing workflows.
 *
 * **Device Properties**:
 * - Connected: ✅
 * - USB Storage: Available ✅
 * - SD Storage: Available ✅
 *
 * **Use Cases**:
 * - Single storage indexing (USB or SD)
 * - Button state verification
 * - Busy dialog display
 * - Error handling on single device
 *
 * @example
 * ```typescript
 * cy.intercept('GET', '/devices', singleDeviceForIndexing);
 * ```
 */
export const deviceWithAvailableStorage: MockDeviceFixture = (() => {
  faker.seed(54321);
  const device = generateDevice({
    isConnected: true,
    deviceState: DeviceState.Connected,
  });
  return {
    devices: [
      {
        ...device,
        sdStorage: generateCartStorage({
          deviceId: device.deviceId,
          type: TeensyStorageType.Sd,
          available: true,
        }),
        usbStorage: generateCartStorage({
          deviceId: device.deviceId,
          type: TeensyStorageType.Usb,
          available: true,
        }),
      },
    ],
  };
})();

/**
 * Single connected device with USB storage unavailable, SD available.
 *
 * **Scenario**: Mixed storage availability for testing selective indexing.
 *
 * **Device Properties**:
 * - Connected: ✅
 * - USB Storage: Unavailable ❌
 * - SD Storage: Available ✅
 *
 * **Use Cases**:
 * - Test disabled USB index button
 * - Test enabled SD index button
 * - Test partial storage availability scenarios
 *
 * @example
 * ```typescript
 * cy.intercept('GET', '/devices', deviceWithUnavailableUsbStorage);
 * ```
 */
export const deviceWithUnavailableUsbStorage: MockDeviceFixture = (() => {
  faker.seed(54322);
  const device = generateDevice({
    isConnected: true,
    deviceState: DeviceState.Connected,
  });
  return {
    devices: [
      {
        ...device,
        sdStorage: generateCartStorage({
          deviceId: device.deviceId,
          type: TeensyStorageType.Sd,
          available: true,
        }),
        usbStorage: generateCartStorage({
          deviceId: device.deviceId,
          type: TeensyStorageType.Usb,
          available: false,
        }),
      },
    ],
  };
})();

/**
 * Single connected device with both USB and SD storage unavailable.
 *
 * **Scenario**: No indexable storage available on device.
 *
 * **Device Properties**:
 * - Connected: ✅
 * - USB Storage: Unavailable ❌
 * - SD Storage: Unavailable ❌
 *
 * **Use Cases**:
 * - Test both index buttons disabled
 * - Test "no storage available" scenarios
 * - Verify UI doesn't allow indexing when storage unavailable
 *
 * @example
 * ```typescript
 * cy.intercept('GET', '/devices', allStorageUnavailable);
 * ```
 */
export const allStorageUnavailable: MockDeviceFixture = (() => {
  faker.seed(54324);
  const device = generateDevice({
    isConnected: true,
    deviceState: DeviceState.Connected,
  });
  return {
    devices: [
      {
        ...device,
        sdStorage: generateCartStorage({
          deviceId: device.deviceId,
          type: TeensyStorageType.Sd,
          available: false,
        }),
        usbStorage: generateCartStorage({
          deviceId: device.deviceId,
          type: TeensyStorageType.Usb,
          available: false,
        }),
      },
    ],
  };
})();

/**
 * No devices connected.
 *
 * **Scenario**: Empty device list for testing "Index All" button disabled state.
 *
 * **Use Cases**:
 * - Test "Index All" button disabled when no devices
 * - Test empty state UI
 * - Verify button remains disabled until devices connect
 *
 * @example
 * ```typescript
 * cy.intercept('GET', '/devices', noDevicesForIndexing);
 * ```
 */
export const noDevicesForIndexing: MockDeviceFixture = {
  devices: [],
};
