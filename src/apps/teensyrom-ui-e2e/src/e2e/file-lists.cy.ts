/**
 * The long file lists draw only the rows near what is in view. These tests cover what leaves such a
 * list with blank space: being taken off the page and brought back, and being told the wrong row height.
 */
import { FileItemType } from '@teensyrom-nx/data-access/api-client';
import { APP_ROUTES } from '../support/constants/app-routes.constants';
import { PLAYER_TOOLBAR_SELECTORS } from '../support/constants/selector.constants';
import { TeensyStorageType } from '../support/constants/storage.constants';
import { TIMEOUTS, VIEWPORT } from '../support/constants/test.constants';
import { clearDjBindingsDatabase } from '../support/dj-mixer.helpers';
import { interceptFindDevices } from '../support/interceptors/findDevices.interceptors';
import { interceptGetDirectory } from '../support/interceptors/getDirectory.interceptors';
import { interceptLaunchFile } from '../support/interceptors/launchFile.interceptors';
import {
  interceptLaunchRandom,
  waitForLaunchRandom,
} from '../support/interceptors/launchRandom.interceptors';
import { interceptSearch } from '../support/interceptors/search.interceptors';
import { singleDevice } from '../support/test-data/fixtures';
import { generateFileItem } from '../support/test-data/generators/storage.generators';
import MockFilesystem from '../support/test-data/mock-filesystem/mock-filesystem';
import { navigateToPlayer } from './player/test-helpers';

/** Enough files for every list to have far more rows than it can show. */
const FILE_COUNT = 100;
const SCROLLED_TO = 1000;
const STEP_PX = 40;
const STEPS = 20;

const PLAYER_LIST = 'lib-directory-files cdk-virtual-scroll-viewport';
const DJ_LIST = 'lib-dj-directory-listing cdk-virtual-scroll-viewport';
const TRANSFER_LIST = 'lib-transfer-directory-listing cdk-virtual-scroll-viewport';
const ROW = '[data-item-path]';

const wait = { timeout: TIMEOUTS.DEFAULT };

function filesIn(folder: string, extension: string, type: FileItemType) {
  return Array.from({ length: FILE_COUNT }, (_, index) => {
    const title = `Tune ${String(index).padStart(3, '0')}`;
    return generateFileItem({ name: `${title}.${extension}`, title, parentPath: folder, type });
  });
}

function filesystemWith(folders: Record<string, ReturnType<typeof filesIn>>): MockFilesystem {
  const filesystem = new MockFilesystem();
  const subdirectories = Object.keys(folders)
    .filter((path) => path !== '/')
    .map((path) => path.slice(1));

  filesystem.addDirectory('/', { path: '/', files: folders['/'] ?? [], subdirectories });
  for (const [path, files] of Object.entries(folders)) {
    if (path !== '/') filesystem.addDirectory(path, { path, files, subdirectories: [] });
  }
  return filesystem;
}

/** Fails while part of the list in view has no row drawn in it. Not for the very end of a list. */
function expectRowsToFillTheList($list: JQuery<HTMLElement>): void {
  const box = $list[0].getBoundingClientRect();
  const rows = $list[0].querySelectorAll(ROW);

  expect(rows.length, 'rows drawn').to.be.greaterThan(0);
  expect(rows[0].getBoundingClientRect().top, 'top of the first row drawn').to.be.at.most(
    box.top + 1
  );
  expect(
    rows[rows.length - 1].getBoundingClientRect().bottom,
    'bottom of the last row drawn'
  ).to.be.at.least(box.bottom - 1);
}

function expectRowInView($list: JQuery<HTMLElement>, path: string): void {
  const box = $list[0].getBoundingClientRect();
  const row = $list[0].querySelector(`[data-item-path="${path}"]`);

  expect(row, `row for ${path}`).to.not.equal(null);
  const rowBox = (row as Element).getBoundingClientRect();
  expect(rowBox.top, 'top of the row').to.be.at.least(box.top - 1);
  expect(rowBox.bottom, 'bottom of the row').to.be.at.most(box.bottom + 1);
}

/** Lets the list redraw after a scroll: it does so on the next animation frame. */
function nextFrames(): void {
  cy.window().then(
    (win) =>
      new Cypress.Promise<void>((resolve) =>
        win.requestAnimationFrame(() => win.requestAnimationFrame(() => resolve()))
      )
  );
}

function scrollTo(list: string, top: number): void {
  cy.get(list).then(($list) => {
    $list[0].scrollTop = top;
  });
  nextFrames();
  cy.get(list).should(expectRowsToFillTheList);
}

function scrollInSteps(list: string): void {
  for (let step = 0; step < STEPS; step++) {
    cy.get(list).then(($list) => {
      $list[0].scrollTop += STEP_PX;
    });
    nextFrames();
    cy.get(list).should(expectRowsToFillTheList);
  }
}

function expectFilledAt(list: string, top: number): void {
  cy.get(list, wait).should(($list) => {
    expect($list[0].scrollTop, 'scroll position').to.be.closeTo(top, 1);
    expectRowsToFillTheList($list);
  });
}

/** The height the list was told its rows are must be the height they are drawn at. */
function expectListAsTallAsItsRows(list: string, lastPath: string): void {
  cy.get(`${list} ${ROW}`)
    .first()
    .then(($row) => {
      // The computed height, so that an entry animation's scaling does not skew it.
      const row = $row[0];
      const height = parseFloat(row.ownerDocument.defaultView?.getComputedStyle(row).height ?? '');
      cy.get(list).should(($list) => {
        expect(
          $list[0].scrollHeight,
          `height of ${FILE_COUNT} rows ${height}px tall`
        ).to.be.closeTo(height * FILE_COUNT, 1);
      });
    });

  cy.get(list).should(($list) => {
    // Scrolled again on each try: the page above the list may still be taking its room, which
    // shortens the list and leaves a scroll made before then short of the end.
    $list[0].scrollTop = $list[0].scrollHeight;
    const rows = $list[0].querySelectorAll(ROW);
    const last = rows[rows.length - 1];
    expect(last.getAttribute('data-item-path'), 'last row drawn').to.equal(lastPath);
    expect(last.getBoundingClientRect().bottom, 'bottom of the last row').to.be.closeTo(
      $list[0].getBoundingClientRect().bottom,
      1
    );
  });
}

function search(): void {
  cy.get('input[aria-label="Search"]').type('tune{enter}');
}

function clearSearch(): void {
  cy.get('button[aria-label="Clear search"]').click();
}

describe('File lists', () => {
  describe('the player', () => {
    const big = filesIn('/big', 'crt', FileItemType.Game);
    const other = filesIn('/other', 'crt', FileItemType.Game);

    beforeEach(() => {
      cy.viewport(VIEWPORT.STANDARD.width, VIEWPORT.STANDARD.height);
      const filesystem = filesystemWith({ '/big': big, '/other': other });
      interceptFindDevices({ fixture: singleDevice });
      interceptGetDirectory({ filesystem });
      interceptLaunchFile({ filesystem });
      interceptSearch({ files: big.slice(0, 5) });
    });

    function openBigFolder(file?: string): void {
      navigateToPlayer({
        device: singleDevice.devices[0].deviceId,
        storage: TeensyStorageType.Sd,
        path: '/big',
        file,
      });
      cy.get(`${PLAYER_LIST} [data-item-path="/big/Tune 000.crt"]`, wait).should('be.visible');
    }

    function clickInToolbar(target: string): void {
      cy.get(`${PLAYER_TOOLBAR_SELECTORS.toolbar}:visible ${target}`).click();
    }

    /** Puts play history over the list, then starts the given file with Next in shuffle mode. */
    function startFileWhileCovered(file: (typeof big)[number]): void {
      interceptLaunchRandom({ selectedFile: file });
      openBigFolder('Tune 000.crt');
      clickInToolbar('[aria-label="Toggle Shuffle Mode"]');
      clickInToolbar('[aria-label="Toggle Play History"]');
      cy.get(PLAYER_LIST, wait).should('not.exist');

      clickInToolbar(PLAYER_TOOLBAR_SELECTORS.nextButton);
      waitForLaunchRandom();
      cy.get(PLAYER_TOOLBAR_SELECTORS.currentFileInfo).should('contain.text', file.title);
    }

    it('stays filled when a new file starts while play history covers it', () => {
      // The folder tree is only shown on a wide screen.
      cy.viewport(1920, 1080);
      startFileWhileCovered(other[70]);

      cy.get('[aria-label="Toggle SD Storage"]').click();
      cy.get('[role="treeitem"][aria-label="big"]').click();

      cy.get(`${PLAYER_LIST} [data-item-path="/big/Tune 000.crt"]`, wait).should('be.visible');
      scrollInSteps(PLAYER_LIST);
    });

    it('shows the new file when it started while the list was covered', () => {
      startFileWhileCovered(big[80]);

      clickInToolbar('[aria-label="Toggle Play History"]');

      cy.get(PLAYER_LIST, wait).should(($list) => {
        expectRowInView($list, '/big/Tune 080.crt');
        expectRowsToFillTheList($list);
      });
    });

    it('comes back filled, where it was left, after a search', () => {
      openBigFolder();
      scrollTo(PLAYER_LIST, SCROLLED_TO);

      search();
      cy.get(PLAYER_LIST, wait).should('not.exist');
      clearSearch();

      expectFilledAt(PLAYER_LIST, SCROLLED_TO);
    });

    it('stays filled after the window is resized during a search', () => {
      openBigFolder();
      search();
      cy.get(PLAYER_LIST, wait).should('not.exist');

      cy.viewport(VIEWPORT.STANDARD.width, VIEWPORT.STANDARD.height + 200);
      nextFrames();
      clearSearch();

      cy.get(PLAYER_LIST, wait).should(expectRowsToFillTheList);
      scrollInSteps(PLAYER_LIST);
    });

    it('is as tall as its rows', () => {
      openBigFolder();

      expectListAsTallAsItsRows(PLAYER_LIST, '/big/Tune 099.crt');
    });
  });

  describe('the DJ mixer', () => {
    const songs = filesIn('/', 'sid', FileItemType.Song);

    beforeEach(() => {
      cy.viewport(1920, 1080);
      clearDjBindingsDatabase();
      interceptFindDevices({ fixture: singleDevice });
      interceptGetDirectory({ filesystem: filesystemWith({ '/': songs }) });
      interceptSearch({ files: songs });
      cy.visit(APP_ROUTES.djMixer);
      cy.get(`${DJ_LIST} [data-item-path="/Tune 000.sid"]`, wait).should('be.visible');
    });

    it('comes back filled, where it was left, after the browser is hidden', () => {
      scrollTo(DJ_LIST, SCROLLED_TO);

      cy.get('button[aria-label="Hide the browser"]').click();
      cy.get(DJ_LIST, wait).should('not.exist');
      cy.viewport(1920, 1200);
      nextFrames();
      cy.get('button[aria-label="Show the browser"]').click();

      expectFilledAt(DJ_LIST, SCROLLED_TO);
    });

    it('is as tall as its rows', () => {
      expectListAsTallAsItsRows(DJ_LIST, '/Tune 099.sid');
    });

    it('is as tall as its search results', () => {
      search();
      cy.get(`${DJ_LIST} lib-storage-item-actions button`, wait).should('exist');

      expectListAsTallAsItsRows(DJ_LIST, '/Tune 099.sid');
    });
  });

  describe('file transfer', () => {
    const songs = filesIn('/', 'sid', FileItemType.Song);

    beforeEach(() => {
      cy.viewport(1920, 1080);
      interceptFindDevices({ fixture: singleDevice });
      interceptGetDirectory({ filesystem: filesystemWith({ '/': songs }) });
      interceptSearch({ files: songs });
      cy.visit(APP_ROUTES.fileTransfer);
      cy.get(`${TRANSFER_LIST} [data-item-path="/Tune 000.sid"]`, wait).should('be.visible');
    });

    it('is as tall as its rows', () => {
      expectListAsTallAsItsRows(TRANSFER_LIST, '/Tune 099.sid');
    });

    it('is as tall as its search results', () => {
      search();
      cy.get(`${TRANSFER_LIST} lib-storage-item-actions button`, wait).should('exist');

      expectListAsTallAsItsRows(TRANSFER_LIST, '/Tune 099.sid');
    });
  });
});
