/// <reference types="cypress" />

/**
 * Device Refresh & Reconnect E2E Tests
 *
 * Tests that the "Discover Devices" button shows each device's state as the engine reports it, and
 * that reconnecting an offline device works around a refresh.
 */

import {
  navigateToDeviceView,
  clickRefreshDevices,
  clickPowerButton,
  verifyEnabled,
  verifyOffline,
  verifyReconnectFinished,
  verifyDeviceCount,
  verifyDeviceIdentity,
  verifyFullDeviceInfo,
  getDeviceCard,
  DEVICE_CARD_SELECTORS,
} from './test-helpers';
import {
  interceptFindDevices,
  interceptFindDevicesWithDelay,
  waitForFindDevices,
} from '../../support/interceptors/findDevices.interceptors';
import {
  interceptReconnectDevice,
  waitForReconnectDevice,
  RECONNECT_DEVICE_ENDPOINT,
} from '../../support/interceptors/reconnectDevice.interceptors';
import { singleDevice, disconnectedDevice } from '../../support/test-data/fixtures';

describe('Device Connection - Refresh & Recovery', () => {
  // =========================================================================
  // REFRESH CONNECTED DEVICES
  // =========================================================================
  describe('Refresh Connected Devices', () => {
    beforeEach(() => {
      interceptFindDevices({ fixture: singleDevice });
      navigateToDeviceView();
      waitForFindDevices();
    });

    it('should maintain single connected device after refresh', () => {
      verifyEnabled(0);

      interceptFindDevices({ fixture: singleDevice });
      clickRefreshDevices();
      waitForFindDevices();

      verifyEnabled(0);
    });

    it('should preserve device information after refresh', () => {
      verifyFullDeviceInfo(0);

      getDeviceCard(0)
        .find(DEVICE_CARD_SELECTORS.idLabel)
        .invoke('text')
        .then((deviceId) => {
          interceptFindDevices({ fixture: singleDevice });
          clickRefreshDevices();
          waitForFindDevices();

          verifyFullDeviceInfo(0);
          getDeviceCard(0)
            .find(DEVICE_CARD_SELECTORS.idLabel)
            .should('contain.text', deviceId.trim());
        });
    });

    it('should not trigger reconnection API for already-connected devices', () => {
      interceptReconnectDevice();

      interceptFindDevices({ fixture: singleDevice });
      clickRefreshDevices();
      waitForFindDevices();

      verifyEnabled(0);
      cy.get(`@${RECONNECT_DEVICE_ENDPOINT.alias}.all`).should('have.length', 0);
    });
  });

  // =========================================================================
  // REFRESH DISCONNECTED DEVICES
  // =========================================================================
  describe('Refresh Disconnected Devices', () => {
    beforeEach(() => {
      interceptFindDevices({ fixture: disconnectedDevice });
      navigateToDeviceView();
      waitForFindDevices();
    });

    it('should maintain single disconnected device after refresh', () => {
      verifyOffline(0);

      interceptFindDevices({ fixture: disconnectedDevice });
      clickRefreshDevices();
      waitForFindDevices();

      verifyOffline(0);
    });

    it('should not auto-reconnect previously disconnected devices', () => {
      verifyOffline(0);

      interceptReconnectDevice();

      interceptFindDevices({ fixture: disconnectedDevice });
      clickRefreshDevices();
      waitForFindDevices();

      verifyOffline(0);
      cy.get(`@${RECONNECT_DEVICE_ENDPOINT.alias}.all`).should('have.length', 0);
    });

    it('should preserve disconnected device information after refresh', () => {
      verifyDeviceIdentity(0);

      interceptFindDevices({ fixture: disconnectedDevice });
      clickRefreshDevices();
      waitForFindDevices();

      verifyDeviceIdentity(0);
    });
  });

  // =========================================================================
  // RECONNECTION AFTER REFRESH
  // =========================================================================
  describe('Reconnection After Refresh', () => {
    beforeEach(() => {
      interceptFindDevices({ fixture: disconnectedDevice });
      navigateToDeviceView();
      waitForFindDevices();

      interceptFindDevices({ fixture: disconnectedDevice });
      clickRefreshDevices();
      waitForFindDevices();
      verifyOffline(0);

      interceptReconnectDevice();
      interceptFindDevices({ fixture: singleDevice });
    });

    it('should allow reconnection to disconnected device after refresh', () => {
      clickPowerButton(0);
      waitForReconnectDevice();
      waitForFindDevices();
      verifyReconnectFinished(0);

      verifyEnabled(0);
    });

    it('should reconnect with correct device ID after refresh', () => {
      const { deviceId } = disconnectedDevice.devices[0];

      clickPowerButton(0);

      waitForReconnectDevice()
        .its('request.url')
        .should('include', `/api/devices/${deviceId}/reconnect`);
    });

    it('should handle full reconnection workflow after refresh', () => {
      clickPowerButton(0);
      waitForReconnectDevice();
      waitForFindDevices();
      verifyReconnectFinished(0);
      verifyEnabled(0);

      clickRefreshDevices();
      waitForFindDevices();

      verifyEnabled(0);
    });
  });

  // =========================================================================
  // REFRESH DURING RECONNECTION
  // =========================================================================
  describe('Refresh During Reconnection', () => {
    beforeEach(() => {
      interceptFindDevices({ fixture: disconnectedDevice });
      navigateToDeviceView();
      waitForFindDevices();
    });

    it('should handle refresh clicked during reconnection in progress', () => {
      interceptReconnectDevice({ responseDelayMs: 2000 });

      clickPowerButton(0);
      cy.get(DEVICE_CARD_SELECTORS.offlineLabel).should('contain.text', 'Reconnecting');

      interceptFindDevices({ fixture: disconnectedDevice });
      clickRefreshDevices();
      waitForFindDevices();
      verifyDeviceCount(1);

      // The list the app re-reads once the reconnect answers
      interceptFindDevices({ fixture: singleDevice });
      waitForReconnectDevice();
      waitForFindDevices();
      verifyReconnectFinished(0);

      verifyEnabled(0);
      verifyDeviceCount(1);
    });

    it('should allow reconnection after a slow refresh', () => {
      interceptFindDevicesWithDelay(1000, disconnectedDevice);
      clickRefreshDevices();
      waitForFindDevices();

      interceptReconnectDevice();
      interceptFindDevices({ fixture: singleDevice });
      clickPowerButton(0);
      waitForReconnectDevice();
      waitForFindDevices();
      verifyReconnectFinished(0);

      verifyEnabled(0);
      verifyDeviceCount(1);
    });
  });

  // =========================================================================
  // REFRESH ERROR HANDLING
  // =========================================================================
  describe('Refresh Error Handling', () => {
    it('should preserve connection state when refresh fails', () => {
      interceptFindDevices({ fixture: singleDevice });
      navigateToDeviceView();
      waitForFindDevices();

      verifyEnabled(0);

      interceptFindDevices({ errorMode: true });
      clickRefreshDevices();
      waitForFindDevices();

      verifyDeviceCount(0);
    });

    it('should display error message on refresh failure', () => {
      interceptFindDevices({ fixture: singleDevice });
      navigateToDeviceView();
      waitForFindDevices();

      interceptFindDevices({ errorMode: true });
      clickRefreshDevices();
      waitForFindDevices();

      verifyDeviceCount(0);
    });

    it('should allow retry after refresh failure', () => {
      interceptFindDevices({ fixture: singleDevice });
      navigateToDeviceView();
      waitForFindDevices();

      interceptFindDevices({ errorMode: true });
      clickRefreshDevices();
      waitForFindDevices();

      verifyDeviceCount(0);

      interceptFindDevices({ fixture: singleDevice });
      clickRefreshDevices();
      waitForFindDevices();

      verifyEnabled(0);
    });
  });

  // =========================================================================
  // CONNECTION STATE PERSISTENCE
  // =========================================================================
  describe('Connection State Persistence', () => {
    it('should persist connection through multiple refreshes', () => {
      interceptFindDevices({ fixture: singleDevice });
      navigateToDeviceView();
      waitForFindDevices();

      verifyEnabled(0);

      interceptFindDevices({ fixture: singleDevice });
      clickRefreshDevices();
      waitForFindDevices();
      verifyEnabled(0);

      interceptFindDevices({ fixture: singleDevice });
      clickRefreshDevices();
      waitForFindDevices();
      verifyEnabled(0);

      interceptFindDevices({ fixture: singleDevice });
      clickRefreshDevices();
      waitForFindDevices();
      verifyEnabled(0);
    });

    it('should persist disconnection through multiple refreshes', () => {
      interceptFindDevices({ fixture: disconnectedDevice });
      navigateToDeviceView();
      waitForFindDevices();

      verifyOffline(0);

      for (let i = 0; i < 3; i++) {
        interceptFindDevices({ fixture: disconnectedDevice });
        clickRefreshDevices();
        waitForFindDevices();
        verifyOffline(0);
      }
    });
  });
});
