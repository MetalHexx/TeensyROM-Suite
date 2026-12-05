/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Indexing E2E Test Helpers
 *
 * Reusable Cypress commands and helpers for indexing test suites.
 * These helpers compose Cypress commands, interceptor setup, and test fixtures.
 *
 * Imported dependencies:
 * - Interceptors: `indexStorage.interceptors.ts` (interceptIndexStorage, interceptIndexAllStorage)
 * - Selectors: `selector.constants.ts` (STORAGE_INDEX_BUTTON_SELECTORS, INDEXING_DIALOG_SELECTORS)
 * - Storage Type / Outcome: `@teensyrom-nx/data-access/api-client`
 */

import {
  IndexOutcome,
  TeensyStorageType,
  type IndexStorageResult,
} from '@teensyrom-nx/data-access/api-client';
import {
  STORAGE_INDEX_BUTTON_SELECTORS,
  INDEXING_DIALOG_SELECTORS,
} from '../constants/selector.constants';
import {
  interceptIndexStorage,
  interceptIndexAllStorage,
  INDEXING_INTERCEPT_ALIASES,
} from '../interceptors/indexStorage.interceptors';
import { indexAllReply, type IndexReply } from '../interceptors/indexAllStorage.interceptors';

/** Options for {@link setupIndexingScenario}. */
export interface IndexingScenarioOptions {
  /** Simulated network delay in milliseconds for every index reply */
  delay?: number;
  /** What the single-storage endpoint replies with (default: a clean 200 `Indexed`) */
  storageReply?: IndexReply;
  /** What the Index All endpoint replies with (default: every available storage `Indexed`) */
  indexAllReply?: IndexReply;
}

/**
 * One clean `Indexed` row per available storage in the fixture, in device order (SD, then USB).
 * `overrides[i]` replaces fields of row `i`, to make some rows skipped, failed or busy.
 */
export function buildIndexAllRows(
  fixture: { devices: readonly any[] },
  overrides: Partial<IndexStorageResult>[] = []
): IndexStorageResult[] {
  const rows: IndexStorageResult[] = [];
  fixture.devices.forEach((device: any) => {
    (
      [
        [device.sdStorage, TeensyStorageType.Sd],
        [device.usbStorage, TeensyStorageType.Usb],
      ] as const
    ).forEach(([storage, storageType]) => {
      if (storage?.available) {
        rows.push({
          deviceId: device.deviceId,
          deviceName: device.name,
          storageType,
          outcome: IndexOutcome.Indexed,
          cause: null,
          skipped: [],
          ...overrides[rows.length],
        });
      }
    });
  });
  return rows;
}

/**
 * Setup complete indexing scenario with devices and interceptors
 *
 * Prepares indexing interceptors for storage operations.
 * Call this to setup interceptors before navigating or during test setup.
 *
 * @param fixture Device fixture data - should have shape { devices: [...] }
 * @param options Delay and typed replies for the single-storage and Index All endpoints
 *
 * @example
 * // Clean results after a 500 ms delay
 * setupIndexingScenario(deviceWithAvailableStorage, { delay: 500 });
 *
 * // A storage that fails
 * setupIndexingScenario(deviceWithAvailableStorage, { storageReply: failedReply() });
 */
export function setupIndexingScenario(
  fixture: { devices: readonly any[] },
  options: IndexingScenarioOptions = {}
) {
  fixture.devices.forEach((device: any) => {
    const deviceId = device.deviceId as string;

    (
      [
        [device.sdStorage, 'SD'],
        [device.usbStorage, 'USB'],
      ] as const
    ).forEach(([storage, storageType]) => {
      if (storage?.available) {
        interceptIndexStorage({
          deviceId,
          storageType,
          reply: options.storageReply,
          responseDelayMs: options.delay,
          customAlias: INDEXING_INTERCEPT_ALIASES.byDeviceAndType(deviceId, storageType),
        });
      }
    });
  });

  interceptIndexAllStorage({
    reply: options.indexAllReply ?? indexAllReply(buildIndexAllRows(fixture)),
    responseDelayMs: options.delay,
  });
}

/**
 * Verify the indexing dialog is open with the given title
 *
 * @param title Expected dialog title, e.g. "Indexing Storage" while running or "Indexing Complete"
 * @param timeout Optional timeout for the dialog to show that title (default: 4000ms)
 */
export function verifyIndexingDialogTitle(
  title: string,
  timeout = 4000
): Cypress.Chainable<JQuery<HTMLElement>> {
  return cy.get(INDEXING_DIALOG_SELECTORS.title, { timeout }).should('have.text', title);
}

/**
 * Verify the indexing dialog is gone
 *
 * @param timeout Optional timeout for the dialog to close (default: 3000ms)
 */
export function verifyIndexingDialogClosed(timeout = 3000): Cypress.Chainable<JQuery<HTMLElement>> {
  return cy.get(INDEXING_DIALOG_SELECTORS.container, { timeout }).should('not.exist');
}

/** Click the indexing dialog's Close button. */
export function clickIndexingDialogClose(): Cypress.Chainable<JQuery<HTMLElement>> {
  return cy.get(INDEXING_DIALOG_SELECTORS.close).click();
}

/**
 * Verify storage index button enable/disable state
 *
 * Checks if USB or SD storage index button is enabled or disabled.
 * Useful for verifying button state during and after indexing operations.
 *
 * @param storageType Storage type: 'usb' or 'sd'
 * @param shouldBeDisabled If true, button should be disabled; if false, should be enabled
 * @returns Cypress chainable for command chaining
 *
 * @example
 * verifyStorageIndexButtonState('usb', false); // USB button should be enabled
 * verifyStorageIndexButtonState('sd', true);   // SD button should be disabled during indexing
 */
export function verifyStorageIndexButtonState(
  storageType: 'usb' | 'sd',
  shouldBeDisabled: boolean
): Cypress.Chainable<JQuery<HTMLElement>> {
  const selector = STORAGE_INDEX_BUTTON_SELECTORS.byType(storageType);
  const expectation = shouldBeDisabled ? 'be.disabled' : 'not.be.disabled';

  return cy.get(selector).should(expectation);
}

/**
 * Click storage index button to trigger indexing
 *
 * Clicks the USB or SD storage index button.
 * Typically followed by waitForIndexingComplete() to track the API call.
 *
 * @param storageType Storage type: 'usb' or 'sd'
 * @returns Cypress chainable for command chaining
 *
 * @example
 * clickStorageIndexButton('usb');
 * clickStorageIndexButton('sd');
 */
export function clickStorageIndexButton(
  storageType: 'usb' | 'sd'
): Cypress.Chainable<JQuery<HTMLElement>> {
  const selector = STORAGE_INDEX_BUTTON_SELECTORS.byType(storageType);
  return cy.get(selector).click();
}

/**
 * Click Index All button to trigger batch indexing
 *
 * Clicks the toolbar's "Index All" button to start indexing all connected devices.
 * Typically followed by waitForIndexingComplete() to track the API call.
 *
 * @returns Cypress chainable for command chaining
 *
 * @example
 * clickIndexAllButton();
 */
export function clickIndexAllButton(): Cypress.Chainable<JQuery<HTMLElement>> {
  return cy.get('[data-testid="toolbar-button-index-all"] button').click();
}

/**
 * Wait for indexing API call to complete
 *
 * Waits for a specific indexing operation API call using Cypress cy.wait().
 * Validates the interceptor alias to ensure the call was made and completes.
 *
 * @param deviceIdOrAlias Device ID for single-device indexing, or INDEXING_INTERCEPT_ALIASES constant for Index All
 * @param storageType Optional storage type for single-device operations ('USB' or 'SD')
 * @param timeout Optional timeout for API response (default: 10000ms)
 * @returns Cypress chainable with intercept response
 *
 * @example
 * // Wait for single device USB indexing
 * waitForIndexingComplete('device-id-123', 'USB');
 *
 * // Wait for Index All operation
 * waitForIndexingComplete(INDEXING_INTERCEPT_ALIASES.INDEX_ALL_STORAGE);
 *
 * // Wait with custom timeout
 * waitForIndexingComplete('device-id-123', 'SD', 15000);
 */
export function waitForIndexingComplete(
  deviceIdOrAlias: string,
  storageType?: 'USB' | 'SD',
  timeout = 10000
): Cypress.Chainable<any> {
  // Determine alias based on parameters
  let alias: string;

  if (storageType) {
    // Single device operation
    alias = INDEXING_INTERCEPT_ALIASES.byDeviceAndType(deviceIdOrAlias, storageType);
  } else {
    // Assume it's already an alias (e.g., INDEX_ALL_STORAGE)
    alias = deviceIdOrAlias;
  }

  return cy.wait(`@${alias}`, { timeout });
}

/**
 * Verify indexing API call was made
 *
 * Asserts that a specific indexing operation API call was made.
 * Useful for verification after async operations complete.
 *
 * @param deviceId Device ID for the indexing operation
 * @param storageType Storage type ('USB' or 'SD')
 * @returns Cypress chainable for command chaining
 *
 * @example
 * clickStorageIndexButton('usb');
 * waitForIndexingComplete('device-id-123', 'USB');
 * verifyIndexingCallMade('device-id-123', 'USB'); // Optional verification
 */
export function verifyIndexingCallMade(
  deviceId: string,
  storageType: 'USB' | 'SD'
): Cypress.Chainable<any> {
  const alias = INDEXING_INTERCEPT_ALIASES.byDeviceAndType(deviceId, storageType);
  return cy.get(`@${alias}`).should('exist') as any;
}

/**
 * Verify Index All call was made
 *
 * Asserts that the Index All batch operation API call was made.
 *
 * @returns Cypress chainable for command chaining
 *
 * @example
 * clickIndexAllButton();
 * waitForIndexingComplete(INDEXING_INTERCEPT_ALIASES.INDEX_ALL_STORAGE);
 * verifyIndexAllCallMade();
 */
export function verifyIndexAllCallMade(): Cypress.Chainable<any> {
  return cy.get(`@${INDEXING_INTERCEPT_ALIASES.INDEX_ALL_STORAGE}`).should('exist') as any;
}
