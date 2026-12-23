/**
 * Device Fixture Validation Tests
 *
 * Validates that device fixtures maintain structural integrity, type safety,
 * and determinism. These tests ensure fixtures produce consistent, valid data
 * for E2E tests.
 */
import { describe, it, expect } from 'vitest';
import { DeviceState } from '@teensyrom-nx/data-access/api-client';
import type { MockDeviceFixture } from './fixture.types';
import { generateDevice } from '../generators/device.generators';
import {
  singleDevice,
  noDevices,
  disconnectedDevice,
  unavailableStorageDevice,
} from './devices.fixture';

describe('MockDeviceFixture Type', () => {
  describe('Type Safety', () => {
    it('should accept fixture with empty devices array', () => {
      const fixture: MockDeviceFixture = {
        devices: [],
      };

      expect(fixture.devices).toHaveLength(0);
    });

    it('should accept fixture with single device', () => {
      const device = generateDevice();
      const fixture: MockDeviceFixture = {
        devices: [device],
      };

      expect(fixture.devices).toHaveLength(1);
      expect(fixture.devices[0]).toEqual(device);
    });

    it('should accept fixture with multiple devices', () => {
      const devices = [generateDevice(), generateDevice(), generateDevice()];
      const fixture: MockDeviceFixture = {
        devices,
      };

      expect(fixture.devices).toHaveLength(3);
    });

    it('should enforce readonly constraint on devices array', () => {
      const fixture: MockDeviceFixture = {
        devices: [generateDevice()],
      };

      // TypeScript should prevent mutation
      // @ts-expect-error - readonly array cannot be mutated
      fixture.devices.push(generateDevice());
    });
  });

  describe('CartDto Structure Validation', () => {
    it('should validate device has all required properties', () => {
      const device = generateDevice();
      const fixture: MockDeviceFixture = {
        devices: [device],
      };

      const validDevice = fixture.devices[0];
      expect(validDevice).toHaveProperty('deviceId');
      expect(validDevice).toHaveProperty('isConnected');
      expect(validDevice).toHaveProperty('deviceState');
      expect(validDevice).toHaveProperty('comPort');
      expect(validDevice).toHaveProperty('name');
      expect(validDevice).toHaveProperty('fwVersion');
      expect(validDevice).toHaveProperty('isCompatible');
      expect(validDevice).toHaveProperty('sdStorage');
      expect(validDevice).toHaveProperty('usbStorage');
    });

    it('should validate deviceState uses enum values', () => {
      const validStates = Object.values(DeviceState);
      const device = generateDevice();
      const fixture: MockDeviceFixture = {
        devices: [device],
      };

      expect(validStates).toContain(fixture.devices[0].deviceState);
    });

    it('should validate storage objects have required structure', () => {
      const device = generateDevice();
      const fixture: MockDeviceFixture = {
        devices: [device],
      };

      const { sdStorage, usbStorage } = fixture.devices[0];

      // Validate SD storage
      expect(sdStorage).toHaveProperty('deviceId');
      expect(sdStorage).toHaveProperty('type');
      expect(sdStorage).toHaveProperty('available');

      // Validate USB storage
      expect(usbStorage).toHaveProperty('deviceId');
      expect(usbStorage).toHaveProperty('type');
      expect(usbStorage).toHaveProperty('available');
    });
  });
});

describe('singleDevice Fixture', () => {
  describe('Structure Validation', () => {
    it('should match MockDeviceFixture interface', () => {
      expect(singleDevice).toHaveProperty('devices');
      expect(Array.isArray(singleDevice.devices)).toBe(true);
    });

    it('should contain exactly 1 device', () => {
      expect(singleDevice.devices).toHaveLength(1);
    });
  });

  describe('Device Properties', () => {
    it('should have connected device', () => {
      const device = singleDevice.devices[0];
      expect(device.isConnected).toBe(true);
    });

    it('should have Connected device state', () => {
      const device = singleDevice.devices[0];
      expect(device.deviceState).toBe(DeviceState.Connected);
    });

    it('should be compatible', () => {
      const device = singleDevice.devices[0];
      expect(device.isCompatible).toBe(true);
    });

    it('should have available SD storage', () => {
      const device = singleDevice.devices[0];
      expect(device.sdStorage.available).toBe(true);
    });

    it('should have available USB storage', () => {
      const device = singleDevice.devices[0];
      expect(device.usbStorage.available).toBe(true);
    });

    it('should have valid deviceId', () => {
      const device = singleDevice.devices[0];
      expect(device.deviceId).toBeTruthy();
      expect(typeof device.deviceId).toBe('string');
    });

    it('should have valid COM port', () => {
      const device = singleDevice.devices[0];
      expect(device.comPort).toBeTruthy();
      expect(device.comPort).toMatch(/^COM\d+$/);
    });

    it('should have valid device name', () => {
      const device = singleDevice.devices[0];
      expect(device.name).toBeTruthy();
      expect(device.name).toMatch(/^TR-\d+$/);
    });

    it('should have valid firmware version', () => {
      const device = singleDevice.devices[0];
      expect(device.fwVersion).toBeTruthy();
      expect(device.fwVersion).toMatch(/^\d+\.\d+\.\d+$/);
    });
  });

  describe('Determinism', () => {
    it('should produce identical data across multiple references', () => {
      // Access the fixture multiple times
      const firstAccess = singleDevice.devices[0];
      const secondAccess = singleDevice.devices[0];

      expect(firstAccess).toEqual(secondAccess);
      expect(firstAccess.deviceId).toBe(secondAccess.deviceId);
      expect(firstAccess.name).toBe(secondAccess.name);
      expect(firstAccess.comPort).toBe(secondAccess.comPort);
    });
  });
});

describe('noDevices Fixture', () => {
  describe('Structure Validation', () => {
    it('should match MockDeviceFixture interface', () => {
      expect(noDevices).toHaveProperty('devices');
      expect(Array.isArray(noDevices.devices)).toBe(true);
    });

    it('should contain empty array', () => {
      expect(noDevices.devices).toHaveLength(0);
    });

    it('should be properly typed as CartDto array', () => {
      // TypeScript compilation validates this
      const fixture: MockDeviceFixture = noDevices;
      expect(fixture.devices).toEqual([]);
    });
  });
});

describe('disconnectedDevice Fixture', () => {
  describe('Structure Validation', () => {
    it('should match MockDeviceFixture interface', () => {
      expect(disconnectedDevice).toHaveProperty('devices');
      expect(Array.isArray(disconnectedDevice.devices)).toBe(true);
    });

    it('should contain exactly 1 device', () => {
      expect(disconnectedDevice.devices).toHaveLength(1);
    });
  });

  describe('Connection State', () => {
    it('should have disconnected device', () => {
      const device = disconnectedDevice.devices[0];
      expect(device.isConnected).toBe(false);
    });

    it('should have ConnectionLost device state', () => {
      const device = disconnectedDevice.devices[0];
      expect(device.deviceState).toBe(DeviceState.ConnectionLost);
    });
  });

  describe('Previous Connection Data', () => {
    it('should have valid COM port from previous connection', () => {
      const device = disconnectedDevice.devices[0];
      expect(device.comPort).toBeTruthy();
      expect(device.comPort).toMatch(/^COM\d+$/);
    });

    it('should have valid device name', () => {
      const device = disconnectedDevice.devices[0];
      expect(device.name).toBeTruthy();
      expect(device.name).toMatch(/^TR-\d+$/);
    });

    it('should have valid firmware version', () => {
      const device = disconnectedDevice.devices[0];
      expect(device.fwVersion).toBeTruthy();
      expect(device.fwVersion).toMatch(/^\d+\.\d+\.\d+$/);
    });

    it('should still have storage objects', () => {
      const device = disconnectedDevice.devices[0];
      expect(device.sdStorage).toBeTruthy();
      expect(device.usbStorage).toBeTruthy();
    });
  });
});

describe('unavailableStorageDevice Fixture', () => {
  describe('Structure Validation', () => {
    it('should match MockDeviceFixture interface', () => {
      expect(unavailableStorageDevice).toHaveProperty('devices');
      expect(Array.isArray(unavailableStorageDevice.devices)).toBe(true);
    });

    it('should contain exactly 1 device', () => {
      expect(unavailableStorageDevice.devices).toHaveLength(1);
    });
  });

  describe('Connection State', () => {
    it('should have connected device', () => {
      const device = unavailableStorageDevice.devices[0];
      expect(device.isConnected).toBe(true);
    });

    it('should have Connected device state', () => {
      const device = unavailableStorageDevice.devices[0];
      expect(device.deviceState).toBe(DeviceState.Connected);
    });

    it('should be compatible', () => {
      const device = unavailableStorageDevice.devices[0];
      expect(device.isCompatible).toBe(true);
    });
  });

  describe('Storage Availability', () => {
    it('should have unavailable SD storage', () => {
      const device = unavailableStorageDevice.devices[0];
      expect(device.sdStorage.available).toBe(false);
    });

    it('should have unavailable USB storage', () => {
      const device = unavailableStorageDevice.devices[0];
      expect(device.usbStorage.available).toBe(false);
    });

    it('should have valid storage objects with deviceId and type', () => {
      const device = unavailableStorageDevice.devices[0];
      expect(device.sdStorage.deviceId).toBeTruthy();
      expect(device.sdStorage.type).toBeTruthy();
      expect(device.usbStorage.deviceId).toBeTruthy();
      expect(device.usbStorage.type).toBeTruthy();
    });
  });
});
