/**
 * A Player search result shows its folder and has a button that goes there. The button does only that,
 * by mouse, touch and keyboard, here and in the DJ Mixer.
 */
import { FileItemType } from '@teensyrom-nx/data-access/api-client';
import { APP_ROUTES } from '../../support/constants/app-routes.constants';
import { PLAYER_TOOLBAR_SELECTORS } from '../../support/constants/selector.constants';
import { TeensyStorageType } from '../../support/constants/storage.constants';
import { TIMEOUTS, VIEWPORT } from '../../support/constants/test.constants';
import { clearDjBindingsDatabase } from '../../support/dj-mixer.helpers';
import {
  realPress,
  realTap,
  setTouchEmulation,
  waitUntilStill,
} from '../../support/helpers/real-input.helpers';
import { interceptFindDevices } from '../../support/interceptors/findDevices.interceptors';
import { interceptGetDirectory } from '../../support/interceptors/getDirectory.interceptors';
import { interceptLaunchFile } from '../../support/interceptors/launchFile.interceptors';
import { interceptSearch } from '../../support/interceptors/search.interceptors';
import { singleDevice } from '../../support/test-data/fixtures';
import { generateFileItem } from '../../support/test-data/generators/storage.generators';
import MockFilesystem from '../../support/test-data/mock-filesystem/mock-filesystem';
import { navigateToPlayer } from './test-helpers';

const wait = { timeout: TIMEOUTS.DEFAULT };

const PLAYER_LIST = 'lib-directory-files cdk-virtual-scroll-viewport';
const SEARCH_BOX = 'input[aria-label="Search"]:visible';
const JUMP = 'button[aria-label="Go to containing folder"]';

function filesIn(folder: string, prefix: string, count: number) {
  return Array.from({ length: count }, (_, index) => {
    const title = `${prefix} ${String(index).padStart(3, '0')}`;
    return generateFileItem({
      name: `${title}.sid`,
      title,
      // As the API sends it: a folder path ends in `/`.
      parentPath: `${folder}/`,
      type: FileItemType.Song,
    });
  });
}

/** Far enough down its folder that the list has to scroll to show it. */
const music = filesIn('/music', 'Tune', 60);
const wanted = music[50];
const games = filesIn('/games', 'Game', 5);

function filesystem(): MockFilesystem {
  const mock = new MockFilesystem();
  mock.addDirectory('/', { path: '/', files: [], subdirectories: ['games', 'music'] });
  mock.addDirectory('/games', { path: '/games', files: games, subdirectories: [] });
  mock.addDirectory('/music', { path: '/music', files: music, subdirectories: [] });
  return mock;
}

function row(list: string, path: string): string {
  return `${list} [data-item-path="${path}"]`;
}

const result = row('lib-search-results', wanted.path);

function expectInView(path: string): void {
  cy.get(PLAYER_LIST, wait).should(($list) => {
    const box = $list[0].getBoundingClientRect();
    const found = $list[0].querySelector(`[data-item-path="${path}"]`);

    expect(found, `row for ${path}`).to.not.equal(null);
    const foundBox = (found as Element).getBoundingClientRect();
    expect(foundBox.top, 'top of the row').to.be.at.least(box.top - 1);
    expect(foundBox.bottom, 'bottom of the row').to.be.at.most(box.bottom + 1);
  });
}

/** The element is wholly in view: nothing that scrolls or clips it hides any of it. */
function expectOnScreen(selector: string): void {
  cy.get(selector).should(($element) => {
    const element = $element[0];
    const view = element.ownerDocument.defaultView as Window;
    const box = element.getBoundingClientRect();
    const middle = box.x + box.width / 2;

    for (const y of [box.top + 2, box.bottom - 2]) {
      const hit = view.document.elementFromPoint(middle, y);
      expect(element.contains(hit), `row visible at ${Math.round(y)}px`).to.equal(true);
    }
  });
}

function search(first = wanted.path): void {
  cy.get(SEARCH_BOX).type('tune{enter}');
  cy.get(row('lib-search-results', first), wait).should('be.visible');
}

/** The folder is on screen, the search is gone, and nothing was launched by getting there. */
function expectFolderShown(): void {
  // Its first file: nothing is playing, so the list is at its top.
  cy.get(row(PLAYER_LIST, music[0].path), wait).should('be.visible');
  cy.get('lib-search-results [data-item-path]').should('not.exist');
  cy.get(SEARCH_BOX).should('have.value', '');
  cy.get('@launchFile.all').should('have.length', 0);
}

describe('Go to a search result folder', () => {
  beforeEach(() => {
    cy.viewport(VIEWPORT.STANDARD.width, VIEWPORT.STANDARD.height);
    const mock = filesystem();
    interceptFindDevices({ fixture: singleDevice });
    interceptGetDirectory({ filesystem: mock });
    interceptLaunchFile({ filesystem: mock });
    interceptSearch({ files: [wanted, ...games] });
  });

  function openPlayer(path: string, file?: string): void {
    navigateToPlayer({
      device: singleDevice.devices[0].deviceId,
      storage: TeensyStorageType.Sd,
      path,
      file,
    });
    cy.get(`${PLAYER_LIST} [data-item-path^="${path.replace(/\/$/, '')}/"]`, wait).should('exist');
  }

  it('shows the folder path and goes to the folder, and Back returns to the one before', () => {
    openPlayer('/games');
    search();
    cy.get(`${result} .result-path`).should('have.text', '/music/');

    cy.get(`${result} ${JUMP}`).click();

    expectFolderShown();

    cy.get('button[aria-label="Previous directory in your navigation history"]:visible').click();
    cy.get(row(PLAYER_LIST, games[0].path), wait).should('be.visible');
    cy.get('lib-search-results [data-item-path]').should('not.exist');
  });

  it('scrolls to the playing file in the folder that was already shown', () => {
    openPlayer('/music/', wanted.name);
    expectInView(wanted.path);
    waitUntilStill(PLAYER_LIST); // Let the first scroll finish before moving the list away.
    cy.get(PLAYER_LIST).then(($list) => {
      $list[0].scrollTop = 0;
    });
    search();

    cy.get(`${result} ${JUMP}`).click();

    expectInView(wanted.path);
    cy.get(row(PLAYER_LIST, wanted.path)).should('have.attr', 'data-is-playing', 'true');
  });

  it('keeps playing, and highlights the playing file, when coming from another folder', () => {
    openPlayer('/music', wanted.name);
    expectInView(wanted.path);
    cy.get('button[aria-label="Go to parent directory of the current directory"]:visible').click();
    cy.get(row(PLAYER_LIST, '/games'), wait).should('be.visible');
    search();

    cy.get(`${result} ${JUMP}`).click();

    expectInView(wanted.path);
    cy.get(row(PLAYER_LIST, wanted.path)).should('have.attr', 'data-is-playing', 'true');
    cy.get(PLAYER_TOOLBAR_SELECTORS.currentFileInfo).should('contain.text', wanted.title);
    cy.get('@launchFile.all').should('have.length', 1);
  });

  it('puts the folder on screen when play history was open before the search', () => {
    openPlayer('/music', wanted.name);
    cy.get(
      `${PLAYER_TOOLBAR_SELECTORS.toolbar}:visible [aria-label="Toggle Play History"]`
    ).click();
    cy.get(PLAYER_LIST, wait).should('not.exist');
    search();

    cy.get(`${result} ${JUMP}`).click();

    expectInView(wanted.path);
  });

  it('finds the playing result far down a long list of rows of differing heights', () => {
    // Every fourth name is long enough to wrap at tablet width, so the rows are not all one height.
    const many = Array.from({ length: 300 }, (_, index) => {
      const long = index % 4 === 0 ? ' with a very long subtitle that has to wrap'.repeat(3) : '';
      const title = `Tune ${String(index).padStart(3, '0')}${long}`;
      return generateFileItem({
        name: `${title}.sid`,
        title,
        parentPath: '/music/',
        type: FileItemType.Song,
      });
    });
    const playing = row('lib-search-results', many[222].path);
    interceptSearch({ files: many });
    cy.viewport(1000, 800);
    openPlayer('/games');
    search(many[0].path);
    // The card scales up as it arrives, and a scroll measured while it does falls short.
    waitUntilStill(row('lib-search-results', many[0].path));
    // A row makes its button when it comes into view, in the room already held for it.
    cy.get(`${playing} ${JUMP}`).should('not.exist');
    cy.get(`${playing} lib-storage-item`)
      .invoke('outerHeight')
      .then((height) => {
        cy.get(`${playing} lib-storage-item`).scrollIntoView();
        cy.get(`${playing} ${JUMP}`).should('exist');
        cy.get(`${playing} lib-storage-item`).invoke('outerHeight').should('equal', height);
      });
    // So Tab from a row reaches its button, however far down the row is.
    realPress(`${playing} lib-storage-item`, 'Tab');
    cy.get(`${playing} ${JUMP}`).should('have.focus');
    cy.get(`${playing} lib-storage-item`).dblclick();
    cy.get('@launchFile.all').should('have.length', 1);

    // Leaving and coming back rebuilds the list at its top, with the result still playing.
    cy.get('lib-nav-rail .nav-rail-item[aria-label="Devices"]').click();
    cy.location('pathname').should('contain', 'devices');
    cy.get('lib-nav-rail .nav-rail-item[aria-label="Player"]').click();

    cy.get(playing, wait).should('have.attr', 'data-is-playing', 'true');
    expectOnScreen(playing);
  });

  it('keeps a long unbroken name clear of the button at phone width', () => {
    const long = generateFileItem({
      name: 'International_Karate_Plus_Extended_Loader_Theme.sid',
      parentPath: '/music/',
      type: FileItemType.Song,
    });
    interceptSearch({ files: [long] });
    cy.viewport(390, 844);
    openPlayer('/games');
    search(long.path);

    cy.get(row('lib-search-results', long.path)).should(($row) => {
      const name = $row[0].querySelector('.icon-label-text') as Element;
      const button = $row[0].querySelector(JUMP) as Element;
      expect(name.getBoundingClientRect().right, 'right edge of the name').to.be.at.most(
        button.getBoundingClientRect().left
      );
    });
  });

  for (const key of ['Enter', 'Space'] as const) {
    it(`goes to the folder, and launches nothing, with ${key} on the button`, () => {
      openPlayer('/games');
      search();

      realPress(`${result} ${JUMP}`, key);

      expectFolderShown();
    });
  }

  describe('on a touch screen', () => {
    beforeEach(() => {
      setTouchEmulation(true);
      openPlayer('/games');
      search();
    });

    afterEach(() => {
      setTouchEmulation(false);
    });

    it('goes to the folder, and launches nothing, with a tap on the button', () => {
      realTap(`${result} ${JUMP}`);

      expectFolderShown();
    });

    it('still launches a result tapped anywhere else', () => {
      realTap(`${result} lib-icon-label`);

      cy.get('@launchFile.all').should('have.length', 1);
      cy.get(result).should('be.visible');
    });
  });
});

describe('DJ Mixer folder button on a touch screen', () => {
  const LIST = 'lib-dj-directory-listing';

  beforeEach(() => {
    cy.viewport(1920, 1080);
    clearDjBindingsDatabase();
    interceptFindDevices({ fixture: singleDevice });
    interceptGetDirectory({ filesystem: filesystem() });
    interceptSearch({ files: [wanted] });
    setTouchEmulation(true);
    cy.visit(APP_ROUTES.djMixer);
    cy.get(SEARCH_BOX, wait).type('tune{enter}');
    cy.get(row(LIST, wanted.path), wait).should('be.visible');
  });

  afterEach(() => {
    setTouchEmulation(false);
  });

  it('goes to the folder with a tap', () => {
    realTap(`${row(LIST, wanted.path)} ${JUMP}`);

    cy.get(row(LIST, music[0].path), wait).should('be.visible');
    cy.get(SEARCH_BOX).should('have.value', '');
  });
});
