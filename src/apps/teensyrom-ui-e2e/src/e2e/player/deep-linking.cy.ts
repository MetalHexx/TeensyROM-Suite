import type MockFilesystem from '../../support/test-data/mock-filesystem/mock-filesystem';
import {
  createMockFilesystem,
  generateFileItem,
} from '../../support/test-data/generators/storage.generators';
import { singleDevice } from '../../support/test-data/fixtures';
import { interceptFindDevices } from '../../support/interceptors/findDevices.interceptors';
import {
  interceptGetDirectory,
  waitForGetDirectory,
} from '../../support/interceptors/getDirectory.interceptors';
import {
  interceptLaunchFile,
  waitForLaunchFile,
} from '../../support/interceptors/launchFile.interceptors';
import {
  interceptLaunchRandom,
  waitForLaunchRandom,
} from '../../support/interceptors/launchRandom.interceptors';
import {
  DIRECTORY_FILES_SELECTORS,
  PLAYER_TOOLBAR_SELECTORS,
} from '../../support/constants/selector.constants';
import { VIEWPORT, TIMEOUTS, MOCK_SEEDS } from '../../support/constants/test.constants';
import {
  TeensyStorageType,
  TEST_PATHS,
  TEST_FILES,
} from '../../support/constants/storage.constants';
import {
  navigateToPlayer,
  waitForDirectoryFilesToBeVisible,
  waitForFileInfoToAppear,
  verifyFileInDirectory,
  expectNoFileLaunched,
  expectFileIsLaunched,
  expectPlayerToolbarVisible,
  expectUrlContainsParams,
  clickNextButton,
  clickRandomButton,
  doubleClickFileInDirectory,
  goBack,
  goForward,
  verifyAlertVisible,
  verifyAlertMessage,
  verifyAlertSeverity,
  ALERT_SEVERITY,
} from './test-helpers';

describe('Deep Linking', () => {
  let filesystem: MockFilesystem;
  let testDeviceId: string;

  beforeEach(() => {
    cy.viewport(VIEWPORT.STANDARD.width, VIEWPORT.STANDARD.height);

    filesystem = createMockFilesystem(MOCK_SEEDS.DEFAULT);
    testDeviceId = singleDevice.devices[0].deviceId;

    interceptFindDevices({ fixture: singleDevice });
    interceptGetDirectory({ filesystem });
    interceptLaunchFile({ filesystem });
  });

  describe('Route Resolution & Navigation', () => {
    it('navigates to directory without launching file', () => {
      navigateToPlayer({
        device: testDeviceId,
        storage: TeensyStorageType.Sd,
        path: TEST_PATHS.GAMES,
      });

      cy.get(DIRECTORY_FILES_SELECTORS.directoryFilesContainer, {
        timeout: TIMEOUTS.DEFAULT,
      }).should('exist');

      cy.get(DIRECTORY_FILES_SELECTORS.fileListItemsByPrefix(TEST_PATHS.GAMES + '/'), {
        timeout: TIMEOUTS.DEFAULT,
      })
        .first()
        .should('be.visible');

      verifyFileInDirectory(TEST_FILES.GAMES.PAC_MAN.filePath, true);
      verifyFileInDirectory(TEST_FILES.GAMES.DONKEY_KONG.filePath, true);

      expectNoFileLaunched();

      expectUrlContainsParams({
        device: testDeviceId,
        storage: TeensyStorageType.Sd,
        path: TEST_PATHS.GAMES,
      });
    });

    it('auto-launches file when file parameter provided', () => {
      interceptLaunchFile({ filesystem });
      interceptGetDirectory({ filesystem });

      navigateToPlayer({
        device: testDeviceId,
        storage: TeensyStorageType.Sd,
        path: TEST_PATHS.GAMES,
        file: TEST_FILES.GAMES.PAC_MAN.fileName,
      });

      waitForGetDirectory();

      expectFileIsLaunched(TEST_FILES.GAMES.PAC_MAN.title);
      expectPlayerToolbarVisible();

      expectUrlContainsParams({
        device: testDeviceId,
        storage: TeensyStorageType.Sd,
        path: TEST_PATHS.GAMES,
        file: TEST_FILES.GAMES.PAC_MAN.fileName,
      });
    });

    it('auto-launches a file whose name holds an apostrophe, an exclamation mark and brackets', () => {
      const fileName = "Who's Next! [Demo] (J1).crt";
      const title = "Who's Next!";
      const gamesDirectory = filesystem.getDirectory(TEST_PATHS.GAMES).storageItem;

      filesystem.addDirectory(TEST_PATHS.GAMES, {
        path: TEST_PATHS.GAMES,
        files: [
          ...(gamesDirectory.files ?? []),
          generateFileItem({
            name: fileName,
            title,
            path: `${TEST_PATHS.GAMES}/${fileName}`,
            parentPath: TEST_PATHS.GAMES,
          }),
        ],
        subdirectories: gamesDirectory.directories.map((directory) => directory.name),
      });

      navigateToPlayer({
        device: testDeviceId,
        storage: TeensyStorageType.Sd,
        path: TEST_PATHS.GAMES,
        file: fileName,
      });

      waitForGetDirectory();
      waitForLaunchFile();
      expectFileIsLaunched(title);

      expectUrlContainsParams({
        device: testDeviceId,
        storage: TeensyStorageType.Sd,
        path: TEST_PATHS.GAMES,
        file: fileName,
      });
    });

    it('displays default view when no parameters provided', () => {
      navigateToPlayer();

      cy.get(DIRECTORY_FILES_SELECTORS.directoryFilesContainer, {
        timeout: TIMEOUTS.DEFAULT,
      }).should('exist');

      expectNoFileLaunched();

      cy.location('search').should('eq', '');
    });
  });

  describe('URL Updates on User Actions', () => {
    it('updates URL when file double-clicked in directory', () => {
      interceptLaunchFile({ filesystem });
      interceptGetDirectory({ filesystem });

      // Start by navigating to a directory (no file launched initially)
      navigateToPlayer({
        device: testDeviceId,
        storage: TeensyStorageType.Sd,
        path: TEST_PATHS.GAMES,
      });

      waitForDirectoryFilesToBeVisible(TEST_PATHS.GAMES + '/');

      verifyFileInDirectory(TEST_FILES.GAMES.PAC_MAN.filePath, true);

      doubleClickFileInDirectory(TEST_FILES.GAMES.PAC_MAN.filePath);
      waitForLaunchFile();

      expectUrlContainsParams(
        { file: TEST_FILES.GAMES.PAC_MAN.fileName },
        { timeout: TIMEOUTS.DEFAULT }
      );

      waitForFileInfoToAppear();
      expectFileIsLaunched(TEST_FILES.GAMES.PAC_MAN.title);

      expectUrlContainsParams(
        {
          device: testDeviceId,
          storage: TeensyStorageType.Sd,
          path: TEST_PATHS.GAMES,
          file: TEST_FILES.GAMES.PAC_MAN.fileName,
        },
        { timeout: TIMEOUTS.DEFAULT }
      );
    });

    it('updates URL when next file button clicked', () => {
      interceptLaunchFile({ filesystem });
      interceptGetDirectory({ filesystem });

      navigateToPlayer({
        device: testDeviceId,
        storage: TeensyStorageType.Sd,
        path: TEST_PATHS.GAMES,
        file: TEST_FILES.GAMES.PAC_MAN.fileName,
      });

      waitForGetDirectory();

      clickNextButton();
      waitForFileInfoToAppear();

      expectUrlContainsParams({
        device: testDeviceId,
        storage: TeensyStorageType.Sd,
        path: TEST_PATHS.GAMES,
      });

      cy.location('search').should((search) => {
        expect(search).to.include('file=');
        expect(search).to.not.include('Pac-Man');
      });

      // Navigate back
      goBack();

      expectUrlContainsParams({
        device: testDeviceId,
        storage: TeensyStorageType.Sd,
        path: TEST_PATHS.GAMES,
        file: TEST_FILES.GAMES.PAC_MAN.fileName,
      });
    });

    it('updates URL when random file button clicked', () => {
      interceptLaunchRandom();

      navigateToPlayer();

      clickRandomButton();

      waitForLaunchRandom();

      cy.location('search').should((search) => {
        expect(search).to.include('file=');
      });
    });
  });

  describe('Browser History Navigation', () => {
    it('relaunches files when navigating back and forward', () => {
      const gamesDirectory = filesystem.getDirectory(TEST_PATHS.GAMES);
      const donkeyKongFile = gamesDirectory.storageItem.files?.find(
        (f) => f.name === TEST_FILES.GAMES.DONKEY_KONG.fileName
      );

      interceptLaunchFile({ filesystem });
      interceptLaunchRandom({ selectedFile: donkeyKongFile });
      interceptGetDirectory({ filesystem });

      navigateToPlayer({
        device: testDeviceId,
        storage: TeensyStorageType.Sd,
        path: TEST_PATHS.GAMES,
        file: TEST_FILES.GAMES.PAC_MAN.fileName,
      });

      waitForGetDirectory();
      waitForLaunchFile();
      expectFileIsLaunched(TEST_FILES.GAMES.PAC_MAN.title);

      clickRandomButton();
      waitForLaunchRandom();

      cy.get(PLAYER_TOOLBAR_SELECTORS.currentFileInfo, { timeout: 10000 })
        .should('be.visible')
        .and('contain.text', TEST_FILES.GAMES.DONKEY_KONG.title);

      expectUrlContainsParams(
        {
          device: testDeviceId,
          storage: TeensyStorageType.Sd,
          path: TEST_PATHS.GAMES,
          file: TEST_FILES.GAMES.DONKEY_KONG.fileName,
        },
        { timeout: 10000 }
      );

      goBack();

      waitForLaunchFile();

      cy.get(PLAYER_TOOLBAR_SELECTORS.currentFileInfo, { timeout: 10000 })
        .should('be.visible')
        .and('contain.text', TEST_FILES.GAMES.PAC_MAN.title);

      expectUrlContainsParams(
        {
          device: testDeviceId,
          storage: TeensyStorageType.Sd,
          path: TEST_PATHS.GAMES,
          file: TEST_FILES.GAMES.PAC_MAN.fileName,
        },
        { timeout: 10000 }
      );

      goForward();

      waitForLaunchFile();

      cy.get(PLAYER_TOOLBAR_SELECTORS.currentFileInfo, { timeout: 10000 })
        .should('be.visible')
        .and('contain.text', TEST_FILES.GAMES.DONKEY_KONG.title);

      expectUrlContainsParams(
        {
          device: testDeviceId,
          storage: TeensyStorageType.Sd,
          path: TEST_PATHS.GAMES,
          file: TEST_FILES.GAMES.DONKEY_KONG.fileName,
        },
        { timeout: 10000 }
      );
    });
  });

  describe('Deep Linking Error Handling', () => {
    it('displays warning alert when file parameter does not match any file in directory', () => {
      const missingFile = 'MissingFile.sid';

      navigateToPlayer({
        device: testDeviceId,
        storage: TeensyStorageType.Sd,
        path: TEST_PATHS.GAMES,
        file: missingFile,
      });

      verifyAlertVisible();
      verifyAlertMessage(`File "${missingFile}" not found in directory "${TEST_PATHS.GAMES}"`);
      verifyAlertSeverity(ALERT_SEVERITY.WARNING);

      expectNoFileLaunched();
    });

    it('displays warning alert when directory path is invalid', () => {
      const invalidPath = '/invalid/path';
      const requestedFile = 'GhostsAndGoblins.crt';

      interceptGetDirectory({ errorMode: true });

      navigateToPlayer({
        device: testDeviceId,
        storage: TeensyStorageType.Sd,
        path: invalidPath,
        file: requestedFile,
      });

      verifyAlertVisible();
      verifyAlertMessage(`Directory "${invalidPath}" could not be loaded or has no files`);
      verifyAlertSeverity(ALERT_SEVERITY.WARNING);
    });
  });
});
