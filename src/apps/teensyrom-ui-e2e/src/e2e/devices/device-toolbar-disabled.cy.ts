/// <reference types="cypress" />

/**
 * Device Toolbar Button Disabled State Tests
 *
 * TDD Test Suite: Verify that action buttons are disabled when no connected devices are available.
 *
 * Scenarios:
 * 1. No devices connected (empty devices array)
 * 2. All devices offline
 * 3. At least one device connected and enabled
 *
 * The Discover Devices button should remain always enabled in all scenarios.
 */

import {
  navigateToDeviceView,
  DEVICE_CARD_SELECTORS,
  clickPowerButton,
  verifyDisabled,
  verifyEnabled,
  verifyReconnectFinished,
  DEVICE_TOOLBAR_SELECTORS,
} from './test-helpers';
import {
  interceptFindDevices,
  waitForFindDevices,
} from '../../support/interceptors/findDevices.interceptors';
import {
  interceptReconnectDevice,
  waitForReconnectDevice,
} from '../../support/interceptors/reconnectDevice.interceptors';
import { singleDevice, noDevices, disconnectedDevice } from '../../support/test-data/fixtures';

describe('Device Toolbar Button Disabled State', () => {
  // =========================================================================
  // NO DEVICES (EMPTY STATE)
  // =========================================================================
  describe('No Devices Connected - Empty State', () => {
    beforeEach(() => {
      interceptFindDevices({ fixture: noDevices });
      navigateToDeviceView();
      waitForFindDevices();
    });

    it('should disable Index All button when no devices exist', () => {
      cy.get(DEVICE_TOOLBAR_SELECTORS.indexAllButton).should('be.disabled');
    });

    it('should disable Reset Devices button when no devices exist', () => {
      cy.get(DEVICE_TOOLBAR_SELECTORS.resetButton).should('be.disabled');
    });

    it('should disable Ping Devices button when no devices exist', () => {
      cy.get(DEVICE_TOOLBAR_SELECTORS.pingButton).should('be.disabled');
    });

    it('should keep Discover Devices button enabled when no devices exist', () => {
      cy.get(DEVICE_TOOLBAR_SELECTORS.refreshButton).should('not.be.disabled');
    });
  });

  // =========================================================================
  // ALL DEVICES DISCONNECTED
  // =========================================================================
  describe('All Devices Disconnected', () => {
    beforeEach(() => {
      interceptFindDevices({ fixture: disconnectedDevice });
      navigateToDeviceView();
      waitForFindDevices();
    });

    it('should disable Index All button when all devices are disconnected', () => {
      cy.get(DEVICE_TOOLBAR_SELECTORS.indexAllButton).should('be.disabled');
    });

    it('should disable Reset Devices button when all devices are disconnected', () => {
      cy.get(DEVICE_TOOLBAR_SELECTORS.resetButton).should('be.disabled');
    });

    it('should disable Ping Devices button when all devices are disconnected', () => {
      cy.get(DEVICE_TOOLBAR_SELECTORS.pingButton).should('be.disabled');
    });

    it('should keep Discover Devices button enabled when all devices are disconnected', () => {
      cy.get(DEVICE_TOOLBAR_SELECTORS.refreshButton).should('not.be.disabled');
    });
  });

  // =========================================================================
  // AT LEAST ONE DEVICE CONNECTED
  // =========================================================================
  describe('At Least One Device Connected', () => {
    beforeEach(() => {
      interceptFindDevices({ fixture: singleDevice });
      navigateToDeviceView();
      waitForFindDevices();
    });

    it('should enable Index All button when at least one device is connected', () => {
      cy.get(DEVICE_TOOLBAR_SELECTORS.indexAllButton).should('not.be.disabled');
    });

    it('should enable Reset Devices button when at least one device is connected', () => {
      cy.get(DEVICE_TOOLBAR_SELECTORS.resetButton).should('not.be.disabled');
    });

    it('should enable Ping Devices button when at least one device is connected', () => {
      cy.get(DEVICE_TOOLBAR_SELECTORS.pingButton).should('not.be.disabled');
    });

    it('should keep Discover Devices button enabled when at least one device is connected', () => {
      cy.get(DEVICE_TOOLBAR_SELECTORS.refreshButton).should('not.be.disabled');
    });

    it('should display the connected device card', () => {
      cy.get(DEVICE_CARD_SELECTORS.card).should('have.length', 1);
    });
  });

  // =========================================================================
  // BUTTON ACCESSIBILITY AND VISIBILITY
  // =========================================================================
  describe('Button Accessibility and Visibility', () => {
    beforeEach(() => {
      interceptFindDevices({ fixture: noDevices });
      navigateToDeviceView();
      waitForFindDevices();
    });

    it('should render toolbar with all four buttons visible', () => {
      cy.get(DEVICE_TOOLBAR_SELECTORS.container).should('be.visible');
      cy.get(DEVICE_TOOLBAR_SELECTORS.indexAllButton).should('be.visible');
      cy.get(DEVICE_TOOLBAR_SELECTORS.refreshButton).should('be.visible');
      cy.get(DEVICE_TOOLBAR_SELECTORS.resetButton).should('be.visible');
      cy.get(DEVICE_TOOLBAR_SELECTORS.pingButton).should('be.visible');
    });

    it('should have proper button labels for disabled action buttons', () => {
      cy.get(DEVICE_TOOLBAR_SELECTORS.indexAllContainer).should('contain.text', 'Index All');
      cy.get(DEVICE_TOOLBAR_SELECTORS.resetContainer).should('contain.text', 'Reset Devices');
      cy.get(DEVICE_TOOLBAR_SELECTORS.pingContainer).should('contain.text', 'Ping Devices');
    });

    it('should have proper button label for always-enabled Discover button', () => {
      cy.get(DEVICE_TOOLBAR_SELECTORS.refreshContainer).should('contain.text', 'Discover Devices');
    });
  });

  // =========================================================================
  // FUNCTIONAL WORKFLOW - DEVICE STATE CHANGES
  // =========================================================================
  describe('Functional Workflow: Reconnect, then Disable', () => {
    beforeEach(() => {
      interceptFindDevices({ fixture: disconnectedDevice });
      interceptReconnectDevice();

      navigateToDeviceView();
      waitForFindDevices();
      // The list the app re-reads after the reconnect
      interceptFindDevices({ fixture: singleDevice });
    });

    function reconnect(): void {
      clickPowerButton(0);
      waitForReconnectDevice();
      waitForFindDevices();
      verifyReconnectFinished(0);
      verifyEnabled(0);
    }

    function disable(): void {
      clickPowerButton(0);
      verifyDisabled(0);
    }

    it('should start with action buttons disabled when device is offline', () => {
      cy.get(DEVICE_TOOLBAR_SELECTORS.indexAllButton).should('be.disabled');
      cy.get(DEVICE_TOOLBAR_SELECTORS.resetButton).should('be.disabled');
      cy.get(DEVICE_TOOLBAR_SELECTORS.pingButton).should('be.disabled');
    });

    it('should enable action buttons after reconnecting a device via power button', () => {
      cy.get(DEVICE_TOOLBAR_SELECTORS.indexAllButton).should('be.disabled');

      reconnect();

      cy.get(DEVICE_TOOLBAR_SELECTORS.indexAllButton).should('not.be.disabled');
      cy.get(DEVICE_TOOLBAR_SELECTORS.resetButton).should('not.be.disabled');
      cy.get(DEVICE_TOOLBAR_SELECTORS.pingButton).should('not.be.disabled');
    });

    it('should disable action buttons after disabling the reconnected device', () => {
      reconnect();
      cy.get(DEVICE_TOOLBAR_SELECTORS.indexAllButton).should('not.be.disabled');

      disable();

      cy.get(DEVICE_TOOLBAR_SELECTORS.indexAllButton).should('be.disabled');
      cy.get(DEVICE_TOOLBAR_SELECTORS.resetButton).should('be.disabled');
      cy.get(DEVICE_TOOLBAR_SELECTORS.pingButton).should('be.disabled');
    });

    it('should keep Discover Devices button enabled throughout the workflow', () => {
      cy.get(DEVICE_TOOLBAR_SELECTORS.refreshButton).should('not.be.disabled');

      reconnect();
      cy.get(DEVICE_TOOLBAR_SELECTORS.refreshButton).should('not.be.disabled');

      disable();
      cy.get(DEVICE_TOOLBAR_SELECTORS.refreshButton).should('not.be.disabled');
    });
  });
});
