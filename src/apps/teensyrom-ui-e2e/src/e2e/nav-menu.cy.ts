/**
 * The side menu opens and closes only with its button, stays that way across a reload, and names its
 * icons in tooltips whenever their labels are hidden.
 */
import { APP_ROUTES } from '../support/constants/app-routes.constants';
import { interceptFindDevices } from '../support/interceptors/findDevices.interceptors';
import { singleDevice } from '../support/test-data/fixtures';

const RAIL = 'lib-nav-rail .nav-rail';
const TOGGLE = 'lib-nav-rail .nav-rail__toggle button';
const ITEM = 'lib-nav-rail .nav-rail-item[aria-label="Settings"]';
const TOOLTIP = '.lib-tooltip--visible';

const CLOSED_WIDTH = '56px';
const OPEN_WIDTH = '200px';
/** Frames watched after the menu appears: about twice as long as it takes to open. */
const FRAMES = 30;

/** Records the menu's width from the moment it appears on the page, one reading a frame. */
function recordMenuWidths(win: Cypress.AUTWindow, widths: string[]): void {
  const observer = new win.MutationObserver(() => {
    const rail = win.document.querySelector('.nav-rail');
    if (!rail) return;

    observer.disconnect();
    const read = () => {
      widths.push(win.getComputedStyle(rail).width);
      if (widths.length < FRAMES) win.requestAnimationFrame(read);
    };
    read();
  });
  observer.observe(win.document, { childList: true, subtree: true });
}

function visitWithMenuSaved(open: boolean): void {
  cy.visit(APP_ROUTES.devices, {
    onBeforeLoad: (win) =>
      win.localStorage.setItem('user-preferences', JSON.stringify({ navMenuOpen: open })),
  });
}

describe('Side menu', () => {
  beforeEach(() => {
    cy.viewport(1920, 1080);
    interceptFindDevices({ fixture: singleDevice });
  });

  it('starts closed, opens with its button, and is open as soon as it appears after a reload', () => {
    cy.visit(APP_ROUTES.devices);

    cy.get(RAIL).should('have.css', 'width', CLOSED_WIDTH);
    cy.get(TOGGLE)
      .should('have.attr', 'aria-label', 'Open menu')
      .and('have.attr', 'aria-expanded', 'false')
      .click();
    cy.get(RAIL).should('have.css', 'width', OPEN_WIDTH);
    cy.get(TOGGLE)
      .should('have.attr', 'aria-label', 'Close menu')
      .and('have.attr', 'aria-expanded', 'true');

    const widths: string[] = [];
    // cy.on is not a queued command: attached here, it would watch the first visit, not the reload.
    cy.then(() => {
      cy.on('window:before:load', (win) => recordMenuWidths(win, widths));
    });
    cy.reload();

    cy.wrap(widths).should('have.length', FRAMES);
    cy.wrap(widths).should((seen) => expect([...new Set(seen)]).to.deep.equal([OPEN_WIDTH]));
  });

  it('is left as it is by the pointer and by choosing an item', () => {
    visitWithMenuSaved(true);

    cy.get(RAIL).trigger('mouseenter');
    cy.get(RAIL).trigger('mouseleave');
    cy.get(ITEM).click();
    cy.location('pathname').should('contain', 'settings');
    cy.get(RAIL).should('have.css', 'width', OPEN_WIDTH);

    cy.get(TOGGLE).click();
    cy.get(RAIL).should('have.css', 'width', CLOSED_WIDTH);
    cy.get(ITEM).trigger('mouseenter');
    // eslint-disable-next-line cypress/no-unnecessary-waiting -- nothing should happen, so only time shows it
    cy.wait(1000);
    cy.get(RAIL).should('have.css', 'width', CLOSED_WIDTH);
  });

  it('names a closed menu item in a tooltip, and not an open one', () => {
    cy.visit(APP_ROUTES.devices);

    cy.get(ITEM).trigger('mouseenter');
    cy.get(TOOLTIP).should('have.text', 'Settings');
    cy.get(ITEM).trigger('mouseleave');
    cy.get(TOOLTIP).should('not.exist');

    cy.get(TOGGLE).click();
    cy.get(TOGGLE).trigger('mouseleave');
    cy.get(ITEM).trigger('mouseenter');
    // eslint-disable-next-line cypress/no-unnecessary-waiting -- nothing should happen, so only time shows it
    cy.wait(1000);
    cy.get(TOOLTIP).should('not.exist');
  });

  it('says what its button will do next, though the pointer stays on it', () => {
    cy.visit(APP_ROUTES.devices);

    cy.get(TOGGLE).trigger('mouseenter');
    cy.get(TOOLTIP).should('have.text', 'Open menu');
    cy.get(TOGGLE).click();
    cy.get(TOOLTIP).should('have.length', 1).and('have.text', 'Close menu');
  });

  it('is icons only with tooltips and no button at tablet width, even when saved open', () => {
    cy.viewport(1024, 768);
    visitWithMenuSaved(true);

    cy.get(RAIL).should('have.css', 'width', CLOSED_WIDTH);
    cy.get(TOGGLE).should('not.be.visible');
    cy.get(ITEM).trigger('mouseenter');
    cy.get(TOOLTIP).should('have.text', 'Settings');
  });
});
