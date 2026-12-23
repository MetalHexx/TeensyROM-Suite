/// <reference types="cypress" />

/**
 * Device Power E2E Tests
 *
 * The power button disables and enables an online device, and reconnects an offline one.
 * Disabling is a choice that lives only in the page, so it sends no request and cannot fail.
 */

import {
  navigateToDeviceView,
  clickPowerButton,
  getDeviceCard,
  verifyEnabled,
  verifyDisabled,
  verifyOffline,
  verifyReconnectFinished,
  DEVICE_CARD_SELECTORS,
  DEVICE_TOOLBAR_SELECTORS,
} from './test-helpers';
import {
  interceptFindDevices,
  waitForFindDevices,
} from '../../support/interceptors/findDevices.interceptors';
import {
  interceptReconnectDevice,
  waitForReconnectDevice,
  RECONNECT_DEVICE_ENDPOINT,
} from '../../support/interceptors/reconnectDevice.interceptors';
import {
  ALERT_SEVERITY,
  verifyAlertMessage,
  verifyAlertSeverity,
} from '../../support/helpers/alert.helpers';
import { singleDevice, disconnectedDevice } from '../../support/test-data/fixtures';

const ACTION_BUTTONS = [
  DEVICE_TOOLBAR_SELECTORS.indexAllButton,
  DEVICE_TOOLBAR_SELECTORS.resetButton,
  DEVICE_TOOLBAR_SELECTORS.pingButton,
];

function verifyActionButtons(state: 'be.enabled' | 'be.disabled'): void {
  ACTION_BUTTONS.forEach((button) => cy.get(button).should(state));
}

function verifyNoReconnectRequest(): void {
  cy.get(`@${RECONNECT_DEVICE_ENDPOINT.alias}.all`).should('have.length', 0);
}

describe('Device Power', () => {
  describe('Disable and Enable', () => {
    beforeEach(() => {
      interceptFindDevices({ fixture: singleDevice });
      interceptReconnectDevice();
      navigateToDeviceView();
      waitForFindDevices();
      verifyEnabled(0);
      verifyActionButtons('be.enabled');
    });

    it('should disable the device and its toolbar actions without a request', () => {
      clickPowerButton(0);

      verifyDisabled(0);
      verifyActionButtons('be.disabled');
      verifyNoReconnectRequest();
    });

    it('should restore the device and its toolbar actions when enabled again', () => {
      clickPowerButton(0);
      verifyDisabled(0);

      clickPowerButton(0);

      verifyEnabled(0);
      verifyActionButtons('be.enabled');
      verifyNoReconnectRequest();
    });
  });

  describe('Reconnect', () => {
    const { deviceId } = disconnectedDevice.devices[0];

    beforeEach(() => {
      interceptFindDevices({ fixture: disconnectedDevice });
      navigateToDeviceView();
      waitForFindDevices();
      verifyOffline(0);
    });

    it('should show progress while reconnecting, then enable the device', () => {
      interceptReconnectDevice({ responseDelayMs: 1000 });
      // The app re-reads the list after a reconnect and trusts it
      interceptFindDevices({ fixture: singleDevice });

      clickPowerButton(0);

      getDeviceCard(0).find(DEVICE_CARD_SELECTORS.powerButton).find('button').should('be.disabled');
      getDeviceCard(0)
        .find(DEVICE_CARD_SELECTORS.offlineLabel)
        .should('contain.text', 'Reconnecting…');

      waitForReconnectDevice()
        .its('request.url')
        .should('include', `/api/devices/${deviceId}/reconnect`);
      waitForFindDevices();
      verifyReconnectFinished(0);

      verifyEnabled(0);
      cy.get(DEVICE_CARD_SELECTORS.offlineLabel).should('not.exist');
    });

    it('should alert and stay offline when the reconnect fails, then recover on a retry', () => {
      const errorTitle = 'TeensyROM did not answer.';
      interceptReconnectDevice({ errorMode: true, statusCode: 502, errorMessage: errorTitle });

      clickPowerButton(0);
      waitForReconnectDevice();
      waitForFindDevices();
      verifyReconnectFinished(0);

      verifyAlertMessage(errorTitle);
      verifyAlertSeverity(ALERT_SEVERITY.ERROR);
      verifyOffline(0);

      interceptReconnectDevice();
      interceptFindDevices({ fixture: singleDevice });
      clickPowerButton(0);
      waitForReconnectDevice();
      waitForFindDevices();
      verifyReconnectFinished(0);

      verifyEnabled(0);
    });
  });
});
