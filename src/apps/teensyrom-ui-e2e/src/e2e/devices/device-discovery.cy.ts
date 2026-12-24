/// <reference types="cypress" />

import {
  navigateToDeviceView,
  verifyEmptyState,
  verifyLoadingState,
  verifyDeviceCount,
  verifyDeviceIdentity,
  verifyFullDeviceInfo,
  verifyEnabled,
  verifyOffline,
  getDeviceCard,
  DEVICE_VIEW_SELECTORS,
  DEVICE_CARD_SELECTORS,
} from './test-helpers';
import {
  interceptFindDevices,
  interceptFindDevicesWithDelay,
  waitForFindDevices,
} from '../../support/interceptors/findDevices.interceptors';
import {
  singleDevice,
  noDevices,
  disconnectedDevice,
  unavailableStorageDevice,
} from '../../support/test-data/fixtures';
import { generateDevice } from '../../support/test-data/generators/device.generators';

describe('Device Discovery E2E Tests', () => {
  // =========================================================================
  // TAGGED FIRMWARE
  // =========================================================================
  describe('Tagged Firmware', () => {
    // The longest tag the firmware's 40-column banner allows, in its widest letter.
    const fwVersion = `0.9-${'W'.repeat(24)}*`;

    // 1280 is the narrowest width with two fact columns; 375 is a phone.
    [1280, 375].forEach((width) => {
      it(`should show a long tagged version in full, inside its column, at ${width}px`, () => {
        cy.viewport(width, 800);
        interceptFindDevices({ fixture: { devices: [generateDevice({ fwVersion })] } });
        navigateToDeviceView();
        waitForFindDevices();

        getDeviceCard(0).within(() => {
          cy.get(DEVICE_CARD_SELECTORS.firmwareLabel)
            .should('contain.text', `Firmware: ${fwVersion}`)
            .then(($label) => {
              // The label's own box always fills its column, so measure the text inside it.
              const text = $label.find('.icon-label-text')[0];
              const column = $label[0].parentElement!.getBoundingClientRect();

              expect(text.scrollWidth, 'text is not clipped').to.be.at.most(text.clientWidth + 1);
              expect(
                text.getBoundingClientRect().right,
                'text stays inside its column'
              ).to.be.at.most(column.right + 1);
            });
        });
      });
    });
  });

  // =========================================================================
  // SINGLE DEVICE DISCOVERY
  // =========================================================================
  describe('Single Device Discovery', () => {
    beforeEach(() => {
      interceptFindDevices({ fixture: singleDevice });
      navigateToDeviceView();
      waitForFindDevices();
    });

    it('should display single device card', () => {
      verifyDeviceCount(1);
      cy.get(DEVICE_CARD_SELECTORS.card).should('be.visible');
    });

    it('should display device name', () => {
      verifyFullDeviceInfo(0);
      cy.get(DEVICE_CARD_SELECTORS.idLabel).should('exist');
    });

    it('should display device port', () => {
      getDeviceCard(0).within(() => {
        cy.get(DEVICE_CARD_SELECTORS.portLabel).should('contain.text', 'Port:');
      });
    });

    it('should display firmware version', () => {
      getDeviceCard(0).within(() => {
        cy.get(DEVICE_CARD_SELECTORS.firmwareLabel).should('contain.text', 'Firmware:');
      });
    });

    it('should display storage information', () => {
      getDeviceCard(0).within(() => {
        cy.get(DEVICE_CARD_SELECTORS.usbStorageStatus).should('be.visible');
        cy.get(DEVICE_CARD_SELECTORS.sdStorageStatus).should('be.visible');
      });
    });
  });

  // =========================================================================
  // NO DEVICES (EMPTY STATE)
  // =========================================================================
  describe('No Devices (Empty State)', () => {
    beforeEach(() => {
      interceptFindDevices({ fixture: noDevices });
      navigateToDeviceView();
      waitForFindDevices();
    });

    it('should display empty state message', () => {
      verifyEmptyState();
      cy.get(DEVICE_VIEW_SELECTORS.emptyStateMessage).should('contain.text', 'No devices found');
    });

    it('should not render device cards', () => {
      cy.get(DEVICE_CARD_SELECTORS.card).should('not.exist');
    });

    it('should display empty state container', () => {
      cy.get(DEVICE_VIEW_SELECTORS.deviceList).should('be.visible');
    });

    it('should not show loading indicator', () => {
      cy.get(DEVICE_VIEW_SELECTORS.loadingIndicator).should('not.exist');
    });
  });

  // =========================================================================
  // DISCONNECTED DEVICE
  // =========================================================================
  describe('Disconnected Device', () => {
    beforeEach(() => {
      interceptFindDevices({ fixture: disconnectedDevice });
      navigateToDeviceView();
      waitForFindDevices();
    });

    it('should display disconnected device card', () => {
      verifyDeviceCount(1);
      cy.get(DEVICE_CARD_SELECTORS.card).should('be.visible');
    });

    it('should apply offline styling', () => {
      verifyOffline(0);
    });

    it('should preserve device information', () => {
      verifyDeviceIdentity(0);
    });

    it('should show power button for reconnect', () => {
      getDeviceCard(0).find(DEVICE_CARD_SELECTORS.powerButton).should('be.visible');
    });
  });

  // =========================================================================
  // UNAVAILABLE STORAGE
  // =========================================================================
  describe('Unavailable Storage', () => {
    beforeEach(() => {
      interceptFindDevices({ fixture: unavailableStorageDevice });
      navigateToDeviceView();
      waitForFindDevices();
    });

    it('should display device card', () => {
      verifyDeviceCount(1);
    });

    it('should not apply offline styling', () => {
      verifyEnabled(0);
    });

    it('should display storage status indicators', () => {
      getDeviceCard(0).within(() => {
        cy.get(DEVICE_CARD_SELECTORS.usbStorageStatus).should('be.visible');
        cy.get(DEVICE_CARD_SELECTORS.sdStorageStatus).should('be.visible');
      });
    });

    it('should show all device information', () => {
      verifyFullDeviceInfo(0);
    });
  });

  // =========================================================================
  // LOADING STATES
  // =========================================================================
  describe('Loading States', () => {
    it('should show loading indicator during API call', () => {
      interceptFindDevicesWithDelay(500, singleDevice);

      navigateToDeviceView();

      verifyLoadingState();
    });

    it('should remove loading indicator after response', () => {
      interceptFindDevices({ fixture: singleDevice });
      navigateToDeviceView();
      waitForFindDevices();

      cy.get(DEVICE_VIEW_SELECTORS.loadingIndicator).should('not.exist');
    });

    it('should not show devices while loading', () => {
      interceptFindDevicesWithDelay(800, singleDevice);

      navigateToDeviceView();

      cy.get(DEVICE_VIEW_SELECTORS.loadingIndicator).should('be.visible');
    });

    it('should transition from loading to content', () => {
      interceptFindDevicesWithDelay(500, singleDevice);

      navigateToDeviceView();

      verifyLoadingState();

      waitForFindDevices();

      cy.get(DEVICE_VIEW_SELECTORS.loadingIndicator).should('not.exist');
      verifyDeviceCount(1);
    });
  });

  // =========================================================================
  // ERROR HANDLING
  // =========================================================================
  describe('Error Handling', () => {
    it('should display error state on API failure', () => {
      interceptFindDevices({ errorMode: true });
      navigateToDeviceView();
      waitForFindDevices();

      cy.get(DEVICE_VIEW_SELECTORS.deviceList).should('be.visible');
      cy.get(DEVICE_CARD_SELECTORS.card).should('not.exist');
    });

    it('should not show loading after error', () => {
      interceptFindDevices({ errorMode: true });
      navigateToDeviceView();
      waitForFindDevices();

      cy.get(DEVICE_VIEW_SELECTORS.loadingIndicator).should('not.exist');
    });

    it('should handle gracefully with no crash', () => {
      interceptFindDevices({ errorMode: true });
      navigateToDeviceView();
      waitForFindDevices();

      cy.get(DEVICE_VIEW_SELECTORS.container).should('be.visible');
    });

    it('should clear device list on error', () => {
      interceptFindDevices({ errorMode: true });
      navigateToDeviceView();
      waitForFindDevices();

      cy.get(DEVICE_CARD_SELECTORS.card).should('not.exist');
    });
  });
});
