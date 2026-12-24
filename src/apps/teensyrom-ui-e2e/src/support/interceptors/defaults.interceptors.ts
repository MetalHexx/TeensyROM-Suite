/// <reference types="cypress" />

import { noDevices } from '../test-data/fixtures';
import { interceptDjLibrary } from './djLibrary.interceptors';
import { interceptFindDevices } from './findDevices.interceptors';
import { interceptGetDirectory } from './getDirectory.interceptors';
import { interceptGetSettings } from './getSettings.interceptors';
import { interceptMidiSettings } from './midiSettings.interceptors';

/**
 * The replies every test starts with: a complete, quiet engine with no devices. Cypress uses the
 * most recently defined matching intercept, so anything a spec defines later wins.
 */
export function interceptDefaults(): void {
  // Must stay first, so it only catches what nothing else mocks. The static server forwards an
  // unknown request to itself in a loop until it fails, so none may reach it.
  cy.intercept('/api/**', { statusCode: 404, body: '' });
  // Held open, so the live-update hubs stay "connecting" with no alert and no retry loop.
  cy.intercept('POST', '/api/*Hub/negotiate*', { statusCode: 503, delay: 600000 });

  interceptGetSettings();
  interceptMidiSettings();
  interceptDjLibrary();
  interceptFindDevices({ fixture: noDevices });
  interceptGetDirectory();
}
