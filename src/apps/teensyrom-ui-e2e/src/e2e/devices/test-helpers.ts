/// <reference types="cypress" />

export {
  BUSY_DIALOG_SELECTORS,
  DEVICE_CARD_SELECTORS,
  DEVICE_TOOLBAR_SELECTORS,
  DEVICE_VIEW_SELECTORS,
  BUTTON_SELECTORS,
  ICON_CLASSES,
  CSS_CLASSES,
  DOM_ATTRIBUTES,
  CONSTANTS,
} from '../../support/constants/selector.constants';

import {
  DEVICE_CARD_SELECTORS,
  DEVICE_VIEW_SELECTORS,
  CONSTANTS,
  DOM_ATTRIBUTES,
  CSS_CLASSES,
  ICON_CLASSES,
} from '../../support/constants/selector.constants';
import { APP_ROUTES } from '../../support/constants/app-routes.constants';

/**
 * Navigate to the device view page with cleared storage
 */
export function navigateToDeviceView(): Cypress.Chainable<Cypress.AUTWindow> {
  return cy.visit(APP_ROUTES.devices, {
    onBeforeLoad: (win) => {
      win.localStorage.clear();
      win.sessionStorage.clear();
    },
  });
}

/**
 * Get device card element by index
 */
export function getDeviceCard(index: number): Cypress.Chainable<JQuery<HTMLElement>> {
  return cy.get(DEVICE_CARD_SELECTORS.card).eq(index);
}

/**
 * Verify device card is visible at specified index
 */
export function expectDeviceCardVisible(index: number): void {
  getDeviceCard(index).should('be.visible');
}

/**
 * Verify device count matches expected
 */
export function verifyDeviceCount(count: number): void {
  cy.get(DEVICE_VIEW_SELECTORS.deviceList).within(() => {
    if (count === 0) {
      cy.get(DEVICE_CARD_SELECTORS.card).should('not.exist');
    } else {
      cy.get(DEVICE_CARD_SELECTORS.card).should('have.length', count);
    }
  });
}

/**
 * Verify empty state is displayed
 */
export function verifyEmptyState(): void {
  cy.get(DEVICE_VIEW_SELECTORS.deviceList).within(() => {
    cy.get(DEVICE_VIEW_SELECTORS.emptyStateMessage).should('be.visible');
    cy.get(DEVICE_CARD_SELECTORS.card).should('not.exist');
  });
}

/**
 * Verify loading state is displayed via bootstrap busy dialog
 */
export function verifyLoadingState(timeout = 4000): void {
  cy.get(DEVICE_VIEW_SELECTORS.loadingIndicator, { timeout }).should('be.visible');
}

/**
 * Verify storage status for a device
 */
export function verifyStorageStatus(options: {
  deviceIndex: number;
  storageType: 'usb' | 'sd';
  available: boolean;
}): void {
  const { deviceIndex, storageType, available } = options;
  const selector =
    storageType === 'usb'
      ? DEVICE_CARD_SELECTORS.usbStorageStatus
      : DEVICE_CARD_SELECTORS.sdStorageStatus;

  getDeviceCard(deviceIndex)
    .find(selector)
    .should('be.visible')
    .within(() => {
      if (available) {
        cy.get(`[${DOM_ATTRIBUTES.DATA_TESTID}]`).should('not.have.class', CSS_CLASSES.UNAVAILABLE);
      } else {
        cy.get(`[${DOM_ATTRIBUTES.DATA_TESTID}]`).should('have.class', CSS_CLASSES.UNAVAILABLE);
      }
    });
}

/**
 * Verify the information a card keeps whether or not its device is online
 */
export function verifyDeviceIdentity(deviceIndex: number): void {
  getDeviceCard(deviceIndex)
    .find(DEVICE_CARD_SELECTORS.deviceInfo)
    .within(() => {
      cy.get(DEVICE_CARD_SELECTORS.idLabel).should('be.visible');
      cy.get(DEVICE_CARD_SELECTORS.firmwareLabel).should('be.visible');
      cy.get(DEVICE_CARD_SELECTORS.compatibleLabel).should('be.visible');
    });
}

/**
 * Verify all the information an online card shows
 */
export function verifyFullDeviceInfo(deviceIndex: number): void {
  verifyDeviceIdentity(deviceIndex);
  getDeviceCard(deviceIndex).find(DEVICE_CARD_SELECTORS.portLabel).should('be.visible');
}

/**
 * Verify error message is displayed in the page
 */
export function verifyErrorMessage(): void {
  cy.get(DOM_ATTRIBUTES.BODY_TAG).should(($body) => {
    const hasErrorText = $body.text().toLowerCase().includes(CONSTANTS.ERROR_TEXT);
    const hasErrorElement =
      $body.find(`[role="${DOM_ATTRIBUTES.ROLE_ALERT}"]`).length > 0 ||
      $body.find(`.${CSS_CLASSES.ERROR_MESSAGE}`).length > 0 ||
      $body.find(`[${DOM_ATTRIBUTES.DATA_TESTID}*="${CONSTANTS.ERROR_TEXT}"]`).length > 0;

    // eslint-disable-next-line @typescript-eslint/no-unused-expressions
    expect(hasErrorText || hasErrorElement).to.be.true;
  });
}

/**
 * Click discover devices button (performs full network scan)
 */
export function clickRefreshDevices(): void {
  cy.contains('Discover Devices').click();
}

/**
 * Click power button for device at specified index
 */
export function clickPowerButton(deviceIndex: number): void {
  getDeviceCard(deviceIndex).find(DEVICE_CARD_SELECTORS.powerButton).click();
}

/**
 * Verify a started reconnect has finished. Its power button stays disabled until the app has applied
 * the device list it re-reads, so only then is the card's state final.
 */
export function verifyReconnectFinished(deviceIndex: number): void {
  getDeviceCard(deviceIndex)
    .find(DEVICE_CARD_SELECTORS.powerButton)
    .find('button')
    .should('be.enabled');
}

/**
 * Verify device is enabled: online, not dimmed, with a highlighted power button
 */
export function verifyEnabled(deviceIndex: number): void {
  verifyCardState(deviceIndex, { dimmed: false, offline: false, icon: ICON_CLASSES.highlighted });
}

/**
 * Verify device is disabled: online but dimmed, with a normal power button
 */
export function verifyDisabled(deviceIndex: number): void {
  verifyCardState(deviceIndex, { dimmed: true, offline: false, icon: ICON_CLASSES.normal });
}

/**
 * Verify device is offline: not dimmed, marked offline in place of its port, with a normal power
 * button
 */
export function verifyOffline(deviceIndex: number): void {
  verifyCardState(deviceIndex, { dimmed: false, offline: true, icon: ICON_CLASSES.normal });
  getDeviceCard(deviceIndex)
    .find(DEVICE_CARD_SELECTORS.offlineLabel)
    .should('contain.text', 'Offline');
  getDeviceCard(deviceIndex).find(DEVICE_CARD_SELECTORS.portLabel).should('not.exist');
}

function verifyCardState(
  deviceIndex: number,
  expected: { dimmed: boolean; offline: boolean; icon: string }
): void {
  getDeviceCard(deviceIndex).should(
    expected.dimmed ? 'have.class' : 'not.have.class',
    CSS_CLASSES.DIMMED
  );
  getDeviceCard(deviceIndex)
    .find('mat-card')
    .should(expected.offline ? 'have.class' : 'not.have.class', CSS_CLASSES.OFFLINE);
  getDeviceCard(deviceIndex)
    .find(DEVICE_CARD_SELECTORS.powerButtonIcon)
    .should('have.class', expected.icon);
}
