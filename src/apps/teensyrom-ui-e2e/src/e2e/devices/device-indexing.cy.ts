/// <reference types="cypress" />

/**
 * Device Storage Indexing E2E Tests
 *
 * Test suite for storage indexing operations including single device USB/SD indexing,
 * Index All batch operations, the indexing dialog (running, clean, skipped, failed and busy results), error handling,
 * and multi-device integration scenarios.
 *
 * @see INDEXING_E2E_PLAN.md for detailed test specifications
 * @see E2E_TESTS.md for architecture and patterns
 */

import {
  interceptFindDevices,
  waitForFindDevices,
} from '../../support/interceptors/findDevices.interceptors';
import {
  deviceWithAvailableStorage,
  deviceWithUnavailableUsbStorage,
  allStorageUnavailable,
  multipleDevicesForIndexing,
  threeDevicesFullIndexing,
  noDevicesForIndexing,
} from '../../support/test-data/fixtures/indexing.fixture';
import {
  setupIndexingScenario,
  buildIndexAllRows,
  verifyIndexingDialogTitle,
  verifyIndexingDialogClosed,
  clickIndexingDialogClose,
  clickStorageIndexButton,
  clickIndexAllButton,
  waitForIndexingComplete,
} from '../../support/helpers/indexing.helpers';
import {
  INDEXING_INTERCEPT_ALIASES,
  failedReply,
  indexedWithSkipsReply,
} from '../../support/interceptors/indexStorage.interceptors';
import {
  deviceBusyReply,
  deviceBusyWithIndexReply,
  indexAllReply,
} from '../../support/interceptors/indexAllStorage.interceptors';
import {
  IndexOutcome,
  IndexSkipKind,
  TeensyStorageType,
} from '@teensyrom-nx/data-access/api-client';
import {
  STORAGE_INDEX_BUTTON_SELECTORS,
  DEVICE_TOOLBAR_SELECTORS,
  INDEXING_DIALOG_SELECTORS,
} from '../../support/constants/selector.constants';
import {
  ALERT_SEVERITY,
  clearAllAlerts,
  verifyAlertMessage,
  verifyAlertSeverity,
  verifyAlertVisible,
} from '../../support/helpers/alert.helpers';
import { navigateToDeviceView } from './test-helpers';

// =============================================================================
// SINGLE DEVICE STORAGE INDEXING
// =============================================================================

describe('Device Storage Indexing - Single Device', () => {
  describe('Storage Availability and Button State', () => {
    it('Should display index button for available USB storage', () => {
      interceptFindDevices({ fixture: deviceWithAvailableStorage });
      setupIndexingScenario(deviceWithAvailableStorage, { delay: 500 });
      navigateToDeviceView();
      waitForFindDevices();

      cy.get(STORAGE_INDEX_BUTTON_SELECTORS.usb).should('be.visible').and('not.be.disabled');
    });

    it('Should display index button for available SD storage', () => {
      interceptFindDevices({ fixture: deviceWithUnavailableUsbStorage });
      setupIndexingScenario(deviceWithUnavailableUsbStorage, { delay: 500 });
      navigateToDeviceView();
      waitForFindDevices();

      cy.get(STORAGE_INDEX_BUTTON_SELECTORS.sd).should('be.visible');
      cy.get(STORAGE_INDEX_BUTTON_SELECTORS.usb).should('be.visible');
    });

    it('Should display storage index buttons when storage unavailable', () => {
      interceptFindDevices({ fixture: allStorageUnavailable });
      setupIndexingScenario(allStorageUnavailable, { delay: 500 });
      navigateToDeviceView();
      waitForFindDevices();

      cy.get(STORAGE_INDEX_BUTTON_SELECTORS.usb).should('be.visible');
      cy.get(STORAGE_INDEX_BUTTON_SELECTORS.sd).should('be.visible');
    });
  });

  describe('Indexing Dialog', () => {
    it('Should show a running dialog with no buttons while indexing USB storage', () => {
      interceptFindDevices({ fixture: deviceWithAvailableStorage });
      setupIndexingScenario(deviceWithAvailableStorage, { delay: 2000 });
      navigateToDeviceView();
      waitForFindDevices();

      clickStorageIndexButton('usb');
      verifyIndexingDialogTitle('Indexing Storage');
      cy.get(INDEXING_DIALOG_SELECTORS.close).should('not.exist');

      const deviceId = deviceWithAvailableStorage.devices[0].deviceId;
      waitForIndexingComplete(deviceId, TeensyStorageType.Usb);
    });

    it('Should show a running dialog with no buttons while indexing SD storage', () => {
      interceptFindDevices({ fixture: deviceWithAvailableStorage });
      setupIndexingScenario(deviceWithAvailableStorage, { delay: 2000 });
      navigateToDeviceView();
      waitForFindDevices();

      clickStorageIndexButton('sd');
      verifyIndexingDialogTitle('Indexing Storage');
      cy.get(INDEXING_DIALOG_SELECTORS.close).should('not.exist');

      const deviceId = deviceWithAvailableStorage.devices[0].deviceId;
      waitForIndexingComplete(deviceId, TeensyStorageType.Sd);
    });

    it('Should close a clean result by itself without a click', () => {
      interceptFindDevices({ fixture: deviceWithAvailableStorage });
      setupIndexingScenario(deviceWithAvailableStorage, { delay: 500 });
      navigateToDeviceView();
      waitForFindDevices();

      clickStorageIndexButton('usb');
      verifyIndexingDialogTitle('Indexing Complete');
      cy.get(INDEXING_DIALOG_SELECTORS.close).should('not.exist');
      verifyIndexingDialogClosed(3000);
    });

    it('Should keep a result with skips open until Close is clicked', () => {
      interceptFindDevices({ fixture: deviceWithAvailableStorage });
      setupIndexingScenario(deviceWithAvailableStorage, {
        delay: 500,
        storageReply: indexedWithSkipsReply(),
      });
      navigateToDeviceView();
      waitForFindDevices();

      clickStorageIndexButton('usb');
      verifyIndexingDialogTitle('Indexing Complete');
      cy.get(INDEXING_DIALOG_SELECTORS.skipped).should('contain.text', 'Broken Folder');
      cy.get(INDEXING_DIALOG_SELECTORS.logs).should('contain.text', 'Logs-2026-12-04_01-30-16.txt');

      // Well past the 2 s a clean result takes to close itself
      // eslint-disable-next-line cypress/no-unnecessary-waiting -- proves the dialog stays open past its 2 s self-close timer
      cy.wait(3000);
      cy.get(INDEXING_DIALOG_SELECTORS.container).should('exist');

      clickIndexingDialogClose();
      verifyIndexingDialogClosed();
    });

    it('Should close a result with skips on Escape', () => {
      interceptFindDevices({ fixture: deviceWithAvailableStorage });
      setupIndexingScenario(deviceWithAvailableStorage, {
        delay: 500,
        storageReply: indexedWithSkipsReply(),
      });
      navigateToDeviceView();
      waitForFindDevices();

      clickStorageIndexButton('sd');
      verifyIndexingDialogTitle('Indexing Complete');

      cy.get('body').type('{esc}');
      verifyIndexingDialogClosed();
    });

    it('Should show the cause and the Logs row when indexing fails', () => {
      interceptFindDevices({ fixture: deviceWithAvailableStorage });
      setupIndexingScenario(deviceWithAvailableStorage, {
        delay: 500,
        storageReply: failedReply('Lost connection to the device.'),
      });
      navigateToDeviceView();
      waitForFindDevices();

      clickStorageIndexButton('usb');
      verifyIndexingDialogTitle('Indexing Failed');
      cy.get(INDEXING_DIALOG_SELECTORS.banner).should(
        'contain.text',
        'Lost connection to the device.'
      );
      cy.get(INDEXING_DIALOG_SELECTORS.logs).should('contain.text', 'Logs-2026-12-04_01-30-16.txt');

      clickIndexingDialogClose();
      verifyIndexingDialogClosed();
    });

    it('Should warn and open no indexing dialog when the device is busy with a transfer', () => {
      interceptFindDevices({ fixture: deviceWithAvailableStorage });
      const deviceId = deviceWithAvailableStorage.devices[0].deviceId;
      setupIndexingScenario(deviceWithAvailableStorage, {
        delay: 200,
        storageReply: deviceBusyReply(deviceId),
      });
      navigateToDeviceView();
      waitForFindDevices();

      clickStorageIndexButton('usb');
      // Still inside the 200 ms the refusal takes: a dialog opened for the run would already show
      // eslint-disable-next-line cypress/no-unnecessary-waiting -- proves no dialog opens inside the 200 ms the stubbed refusal takes
      cy.wait(100);
      verifyIndexingDialogClosed(100);
      waitForIndexingComplete(deviceId, TeensyStorageType.Usb);

      verifyAlertVisible();
      verifyAlertSeverity(ALERT_SEVERITY.WARNING);
      verifyAlertMessage('Device is busy with a transfer.');
      verifyIndexingDialogClosed(1000);
    });

    it('Should warn and open no indexing dialog when the device is busy indexing', () => {
      interceptFindDevices({ fixture: deviceWithAvailableStorage });
      const deviceId = deviceWithAvailableStorage.devices[0].deviceId;
      setupIndexingScenario(deviceWithAvailableStorage, {
        delay: 200,
        storageReply: deviceBusyWithIndexReply(deviceId, 'TR-LEFT'),
      });
      navigateToDeviceView();
      waitForFindDevices();

      clickStorageIndexButton('usb');
      // Still inside the 200 ms the refusal takes: a dialog opened for the run would already show
      // eslint-disable-next-line cypress/no-unnecessary-waiting -- proves no dialog opens inside the 200 ms the stubbed refusal takes
      cy.wait(100);
      verifyIndexingDialogClosed(100);
      waitForIndexingComplete(deviceId, TeensyStorageType.Usb);

      verifyAlertVisible();
      verifyAlertSeverity(ALERT_SEVERITY.WARNING);
      verifyAlertMessage('TR-LEFT is busy indexing.');
      verifyIndexingDialogClosed(1000);
    });

    it('Should allow a new index after a failed one', () => {
      interceptFindDevices({ fixture: deviceWithAvailableStorage });
      setupIndexingScenario(deviceWithAvailableStorage, {
        delay: 300,
        storageReply: failedReply(),
      });
      navigateToDeviceView();
      waitForFindDevices();

      clickStorageIndexButton('sd');
      verifyIndexingDialogTitle('Indexing Failed');
      clickIndexingDialogClose();
      verifyIndexingDialogClosed();

      setupIndexingScenario(deviceWithAvailableStorage, { delay: 300 });
      // Startup toasts can still be covering the storage buttons
      clearAllAlerts();
      clickStorageIndexButton('sd');
      verifyIndexingDialogTitle('Indexing Complete');
      verifyIndexingDialogClosed(3000);
    });
  });
});

// =============================================================================
// INDEX ALL / BATCH INDEXING
// =============================================================================

describe('Device Storage Indexing - Index All', () => {
  describe('Index All Button State', () => {
    it('Should disable Index All button when no devices connected', () => {
      interceptFindDevices({ fixture: noDevicesForIndexing });
      setupIndexingScenario(noDevicesForIndexing, { delay: 500 });
      navigateToDeviceView();
      waitForFindDevices();

      cy.get(DEVICE_TOOLBAR_SELECTORS.indexAllButton).should('be.disabled');
    });

    it('Should enable Index All button when devices connected', () => {
      interceptFindDevices({ fixture: multipleDevicesForIndexing });
      setupIndexingScenario(multipleDevicesForIndexing, { delay: 500 });
      navigateToDeviceView();
      waitForFindDevices();

      cy.get(DEVICE_TOOLBAR_SELECTORS.indexAllButton).should('not.be.disabled');
    });
  });

  describe('Index All Operation', () => {
    it('Should show a running dialog, then close a clean result by itself', () => {
      interceptFindDevices({ fixture: threeDevicesFullIndexing });
      setupIndexingScenario(threeDevicesFullIndexing, { delay: 2000 });
      navigateToDeviceView();
      waitForFindDevices();

      clickIndexAllButton();
      verifyIndexingDialogTitle('Indexing All Storage');
      cy.get(INDEXING_DIALOG_SELECTORS.close).should('not.exist');

      waitForIndexingComplete(INDEXING_INTERCEPT_ALIASES.INDEX_ALL_STORAGE);
      verifyIndexingDialogTitle('Indexing Complete');
      verifyIndexingDialogClosed(3000);
    });

    it('Should show the tally and device groups for a mixed result until Close is clicked', () => {
      interceptFindDevices({ fixture: multipleDevicesForIndexing });
      // Rows in device order: device 1 SD, device 1 USB, device 2 SD
      const rows = buildIndexAllRows(multipleDevicesForIndexing, [
        {
          outcome: IndexOutcome.IndexedWithSkips,
          skipped: [
            {
              path: '/GAMES/Broken Folder',
              kind: IndexSkipKind.Folder,
              reason: 'Could not be read',
            },
          ],
        },
        {},
        { outcome: IndexOutcome.Failed, cause: 'Lost connection to the device.' },
      ]);
      setupIndexingScenario(multipleDevicesForIndexing, {
        delay: 500,
        indexAllReply: indexAllReply(rows),
      });
      navigateToDeviceView();
      waitForFindDevices();

      clickIndexAllButton();
      verifyIndexingDialogTitle('Indexing Incomplete');
      cy.get(INDEXING_DIALOG_SELECTORS.banner).should('contain.text', '2 of 3 storage indexed');
      cy.get(INDEXING_DIALOG_SELECTORS.groups).within(() => {
        multipleDevicesForIndexing.devices.forEach((device) => {
          cy.contains('h3', device.name).should('exist');
        });
        cy.contains('Not indexed · Lost connection to the device').should('exist');
      });
      cy.get(INDEXING_DIALOG_SELECTORS.logs).should('contain.text', 'Logs-2026-12-04_01-30-16.txt');

      // eslint-disable-next-line cypress/no-unnecessary-waiting -- proves the dialog stays open past its 2 s self-close timer
      cy.wait(3000);
      cy.get(INDEXING_DIALOG_SELECTORS.container).should('exist');

      clickIndexingDialogClose();
      verifyIndexingDialogClosed();
    });

    it('Should warn and open no indexing dialog when a device is busy with a transfer', () => {
      interceptFindDevices({ fixture: multipleDevicesForIndexing });
      setupIndexingScenario(multipleDevicesForIndexing, {
        delay: 200,
        indexAllReply: deviceBusyReply(multipleDevicesForIndexing.devices[0].deviceId),
      });
      navigateToDeviceView();
      waitForFindDevices();

      clickIndexAllButton();
      // Still inside the 200 ms the refusal takes: a dialog opened for the run would already show
      // eslint-disable-next-line cypress/no-unnecessary-waiting -- proves no dialog opens inside the 200 ms the stubbed refusal takes
      cy.wait(100);
      verifyIndexingDialogClosed(100);
      waitForIndexingComplete(INDEXING_INTERCEPT_ALIASES.INDEX_ALL_STORAGE);

      verifyAlertVisible();
      verifyAlertSeverity(ALERT_SEVERITY.WARNING);
      verifyAlertMessage('Device is busy with a transfer.');
      verifyIndexingDialogClosed(1000);
    });
  });
});

// =============================================================================
// MULTI-DEVICE INTEGRATION
// =============================================================================

describe('Device Storage Indexing - Multi-Device Integration', () => {
  describe('Device Independence', () => {
    it('Should display correct storage status for each device independently', () => {
      interceptFindDevices({ fixture: multipleDevicesForIndexing });
      setupIndexingScenario(multipleDevicesForIndexing, { delay: 500 });
      navigateToDeviceView();
      waitForFindDevices();

      cy.get(STORAGE_INDEX_BUTTON_SELECTORS.usb).should('have.length', 2);
      cy.get(STORAGE_INDEX_BUTTON_SELECTORS.sd).should('have.length', 2);
    });
  });
});
