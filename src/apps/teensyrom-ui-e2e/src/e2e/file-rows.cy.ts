/**
 * A file looks the same, and can be selected, in every list: the Player's folder, search results and
 * play history, the DJ Mixer's folder and search results, and File Transfer's.
 */
import { FileItemType } from '@teensyrom-nx/data-access/api-client';
import { APP_ROUTES } from '../support/constants/app-routes.constants';
import { PLAYER_TOOLBAR_SELECTORS } from '../support/constants/selector.constants';
import { TeensyStorageType } from '../support/constants/storage.constants';
import { TIMEOUTS } from '../support/constants/test.constants';
import { clearDjBindingsDatabase } from '../support/dj-mixer.helpers';
import { realTap, setTouchEmulation, waitUntilStill } from '../support/helpers/real-input.helpers';
import { interceptFindDevices } from '../support/interceptors/findDevices.interceptors';
import { interceptGetDirectory } from '../support/interceptors/getDirectory.interceptors';
import { interceptLaunchFile } from '../support/interceptors/launchFile.interceptors';
import { interceptSearch } from '../support/interceptors/search.interceptors';
import { singleDevice } from '../support/test-data/fixtures';
import { generateFileItem } from '../support/test-data/generators/storage.generators';
import MockFilesystem from '../support/test-data/mock-filesystem/mock-filesystem';
import { navigateToPlayer } from './player/test-helpers';

const wait = { timeout: TIMEOUTS.DEFAULT };

/** Tall enough for the DJ Mixer to have room for its list below the decks. */
const DESKTOP = [1920, 1080] as const;
/** A phone. */
const NARROW = [390, 844] as const;

const DEEP = `/MUSICIANS/${'a_folder_with_a_very_long_name_'.repeat(3)}/the_nearest_folder`;
const LONG = `${'Extended_Loader_Theme_Remix_'.repeat(8)}.sid`;
const SHORT = 'Monty.sid';
const BROKEN = 'Broken.sid';
const SEARCH_BOX = 'input[aria-label="Search"]:visible';
const JUMP = 'button[aria-label="Go to containing folder"]';

function filesIn(parentPath: string) {
  return [LONG, SHORT, BROKEN].map((name) =>
    generateFileItem({
      name,
      title: name,
      parentPath,
      size: 7413,
      type: FileItemType.Song,
      isCompatible: name !== BROKEN,
    })
  );
}

/** At the top of the card, for the folder listings. */
const rootFiles = filesIn('/');
/** Far down, for the lists that show a file's folder. As the API sends it: it ends in `/`. */
const deepFiles = filesIn(`${DEEP}/`);

function filesystem(): MockFilesystem {
  const mock = new MockFilesystem();
  mock.addDirectory('/', { path: '/', files: rootFiles, subdirectories: ['MUSICIANS'] });
  mock.addDirectory('/MUSICIANS', {
    path: '/MUSICIANS',
    files: [generateFileItem({ name: 'Inside.sid', parentPath: '/MUSICIANS/' })],
    subdirectories: [],
  });
  mock.addDirectory(DEEP, { path: DEEP, files: deepFiles, subdirectories: [] });
  return mock;
}

interface FileList {
  name: string;
  /** The element that holds the rows and clips them. */
  list: string;
  row: (name: string) => string;
  /** Whether rows show their file's folder and a button to go there. */
  showsFolder: boolean;
  open: () => void;
}

const device = singleDevice.devices[0].deviceId;

function openPlayer(path: string, file?: string): void {
  navigateToPlayer({ device, storage: TeensyStorageType.Sd, path, file });
}

function search(): void {
  cy.get(SEARCH_BOX, wait).type('tune{enter}');
}

function inToolbar(label: string): void {
  cy.get(`${PLAYER_TOOLBAR_SELECTORS.toolbar}:visible [aria-label="${label}"]`).click();
}

/** The cards above the list take their room a moment after the page does, moving every row. */
function openFileTransfer(): void {
  cy.visit(APP_ROUTES.fileTransfer);
  cy.get('lib-transfers-card', wait).should(($card) => {
    expect($card[0].offsetHeight, 'height of the cards above the list').to.be.greaterThan(0);
  });
}

const playerRow = (list: string, folder: string) => (name: string) =>
  `${list} [data-item-path="${`${folder}/${name}`.replace('//', '/')}"]`;

const LISTS: FileList[] = [
  {
    name: "the Player's folder",
    list: 'lib-directory-files cdk-virtual-scroll-viewport',
    row: playerRow('lib-directory-files', '/'),
    showsFolder: false,
    open: () => openPlayer('/'),
  },
  {
    name: "the Player's search results",
    list: 'lib-search-results .search-results-list',
    row: playerRow('lib-search-results', DEEP),
    showsFolder: true,
    open: () => {
      openPlayer('/');
      cy.get(playerRow('lib-directory-files', '/')(SHORT), wait).should('be.visible');
      search();
    },
  },
  {
    name: 'play history',
    list: 'lib-play-history .history-list',
    row: (name) => `lib-play-history .history-list-item:has([title="${name}"])`,
    showsFolder: true,
    // Two launches from the deep folder: one long name, one short.
    open: () => {
      openPlayer(DEEP, SHORT);
      // A second launch is refused while the first is still loading.
      cy.get(playerRow('lib-directory-files', DEEP)(SHORT), wait).should(
        'have.attr',
        'data-is-playing',
        'true'
      );
      cy.get(`${playerRow('lib-directory-files', DEEP)(LONG)} lib-storage-item`, wait).dblclick();
      cy.get('@launchFile.all').should('have.length', 2);
      inToolbar('Toggle Play History');
    },
  },
  {
    name: "the DJ Mixer's folder",
    list: 'lib-dj-directory-listing cdk-virtual-scroll-viewport',
    row: playerRow('lib-dj-directory-listing', '/'),
    showsFolder: false,
    open: () => cy.visit(APP_ROUTES.djMixer),
  },
  {
    name: "the DJ Mixer's search results",
    list: 'lib-dj-directory-listing cdk-virtual-scroll-viewport',
    row: playerRow('lib-dj-directory-listing', DEEP),
    showsFolder: true,
    open: () => {
      cy.visit(APP_ROUTES.djMixer);
      search();
    },
  },
  {
    name: "File Transfer's folder",
    list: 'lib-transfer-directory-listing cdk-virtual-scroll-viewport',
    row: playerRow('lib-transfer-directory-listing', '/'),
    showsFolder: false,
    open: () => openFileTransfer(),
  },
  {
    name: "File Transfer's search results",
    list: 'lib-transfer-directory-listing cdk-virtual-scroll-viewport',
    row: playerRow('lib-transfer-directory-listing', DEEP),
    showsFolder: true,
    open: () => {
      openFileTransfer();
      search();
    },
  },
];

function mock(): void {
  const files = filesystem();
  interceptFindDevices({ fixture: singleDevice });
  interceptGetDirectory({ filesystem: files });
  interceptLaunchFile({ filesystem: files });
  interceptSearch({ files: deepFiles });
}

/** Opens the list and waits for its rows to be there and to have stopped moving. */
function open(list: FileList): void {
  list.open();
  cy.get(list.row(LONG), wait).should('be.visible');
  waitUntilStill(list.row(LONG));
}

function textOf(element: Element, selector: string): string | undefined {
  return element.querySelector(selector)?.textContent?.trim();
}

/** The row is inside its list, and so is its button: nothing is pushed out of sight. */
function expectRowFits(list: FileList, name: string): void {
  // On a phone the Player's list starts below the fold, and a deferred button waits to be in view.
  cy.get(list.row(name)).scrollIntoView();
  cy.get(list.row(name)).should(($row) => {
    const box = $row[0].ownerDocument.querySelector(list.list)!.getBoundingClientRect();
    const row = $row[0].getBoundingClientRect();
    expect(row.left, 'left edge of the row').to.be.at.least(box.left - 1);
    expect(row.right, 'right edge of the row').to.be.at.most(box.right + 1);

    if (list.showsFolder) {
      const button = $row[0].querySelector(JUMP);
      expect(button, 'folder button').to.not.equal(null);
      expect(button!.getBoundingClientRect().right, 'right edge of the button').to.be.at.most(
        box.right + 1
      );
    }
  });
}

/** The path gives way first, and loses its start rather than its end. */
function expectPathCutFromTheFront(row: string): void {
  cy.get(`${row} .icon-label-text`).should(($name) => {
    expect($name[0].scrollWidth, 'a short name stays whole').to.be.at.most($name[0].clientWidth);
  });
  cy.get(`${row} .file-path`).should(($path) => {
    const path = $path[0];
    const text = path.querySelector('bdi')!.firstChild as Text;
    const box = path.getBoundingClientRect();
    const characterBox = (index: number) => {
      const range = path.ownerDocument.createRange();
      range.setStart(text, index);
      range.setEnd(text, index + 1);
      return range.getBoundingClientRect();
    };

    expect(path.scrollWidth, 'the path is cut short').to.be.greaterThan(path.clientWidth);
    const last = characterBox(text.data.length - 1);
    expect(last.right, 'end of the path, right').to.be.at.most(box.right + 1);
    expect(last.left, 'end of the path, left').to.be.at.least(box.left - 1);
    expect(characterBox(0).right, 'start of the path, out of sight').to.be.at.most(box.left + 1);
  });
}

describe('File rows', () => {
  beforeEach(() => {
    clearDjBindingsDatabase();
    mock();
  });

  for (const list of LISTS) {
    describe(`in ${list.name}`, () => {
      it('show the same parts, on one line each', () => {
        cy.viewport(...DESKTOP);
        open(list);

        for (const name of [LONG, SHORT]) {
          cy.get(list.row(name)).should(($row) => {
            const row = $row[0];
            expect(textOf(row, 'lib-styled-icon mat-icon'), 'type icon').to.equal('music_note');
            expect(textOf(row, '.icon-label-text'), 'name').to.equal(name);
            expect(textOf(row, '.actions-label'), 'size').to.match(/7\.2 KB$/);
            expect(textOf(row, '.storage-type-icon'), 'storage').to.equal('sd_card');
            expect(!!row.querySelector('.file-path'), 'path').to.equal(list.showsFolder);
          });
          cy.get(`${list.row(name)} ${JUMP}`).should(list.showsFolder ? 'exist' : 'not.exist');
          // The computed height, so that an entry animation's scaling does not skew it.
          cy.get(`${list.row(name)} lib-storage-item`).should('have.css', 'height', '40px');
        }
      });

      it('keep within the list when the window is narrow', () => {
        // Opened wide and then narrowed: a phone's toolbar has no button for play history.
        cy.viewport(...DESKTOP);
        open(list);
        cy.viewport(...NARROW);
        waitUntilStill(list.row(LONG));

        cy.get(`${list.row(LONG)} .icon-label-text`).should(($name) => {
          expect($name[0].scrollWidth, 'the name is cut short').to.be.greaterThan(
            $name[0].clientWidth
          );
        });
        expectRowFits(list, LONG);
        expectRowFits(list, SHORT);
        if (list.showsFolder) expectPathCutFromTheFront(list.row(SHORT));
      });

      it('are selected by a click', () => {
        cy.viewport(...DESKTOP);
        open(list);
        cy.get(`${list.row(LONG)} lib-storage-item`).should('not.have.class', 'selected');

        cy.get(`${list.row(LONG)} .icon-label-text`).click();

        cy.get(`${list.row(LONG)} lib-storage-item`).should('have.class', 'selected');
      });

      it('are selected by a tap', () => {
        cy.viewport(...DESKTOP);
        setTouchEmulation(true);
        open(list);

        realTap(`${list.row(LONG)} .icon-label-text`);

        cy.get(`${list.row(LONG)} lib-storage-item`).should('have.class', 'selected');
      });
    });
  }

  afterEach(() => {
    setTouchEmulation(false);
  });

  it('marks a file the hardware cannot run', () => {
    cy.viewport(...DESKTOP);
    for (const list of LISTS.filter(({ name }) => name !== 'play history')) {
      open(list);
      cy.get(`${list.row(BROKEN)} .incompatible-icon`).should('be.visible');
      cy.get(`${list.row(SHORT)} .incompatible-icon`).should('not.exist');
    }
  });

  it('goes from play history to the folder of a file, launching nothing', () => {
    const history = LISTS.find(({ name }) => name === 'play history')!;
    cy.viewport(...DESKTOP);
    open(history);

    cy.get(`${history.row(SHORT)} ${JUMP}`).click();

    cy.get('lib-play-history .history-list').should('not.exist');
    cy.get(playerRow('lib-directory-files', DEEP)(SHORT), wait).should('be.visible');
    cy.get('@launchFile.all').should('have.length', 2);
  });

  // A browser follows a tap with no click of its own, so the row must not be left ignoring one.
  it('answers the mouse at once after a finger', () => {
    const list = LISTS.find(({ name }) => name === "the DJ Mixer's folder")!;
    cy.viewport(...DESKTOP);
    setTouchEmulation(true);
    open(list);
    realTap(`${list.row(LONG)} .icon-label-text`);
    cy.get(`${list.row(SHORT)} .icon-label-text`).click();
    cy.get(`${list.row(SHORT)} lib-storage-item`).should('have.class', 'selected');

    cy.get(`${list.row(LONG)} .icon-label-text`).click();

    cy.get(`${list.row(LONG)} lib-storage-item`).should('have.class', 'selected');
  });

  it('opens a DJ Mixer folder with a tap', () => {
    cy.viewport(...DESKTOP);
    setTouchEmulation(true);
    cy.visit(APP_ROUTES.djMixer);
    const row = playerRow('lib-dj-directory-listing', '/')('MUSICIANS');
    cy.get(row, wait).should('be.visible');

    realTap(`${row} .icon-label-text`);

    cy.get(playerRow('lib-dj-directory-listing', '/MUSICIANS')('Inside.sid'), wait).should(
      'be.visible'
    );
  });
});
