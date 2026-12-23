// ***********************************************************
// This example support/e2e.ts is processed and
// loaded automatically before your test files.
//
// This is a great place to put global configuration and
// behavior that modifies Cypress.
//
// You can change the location of this file or turn off
// automatically serving support files with the
// 'supportFile' configuration option.
//
// You can read more here:
// https://on.cypress.io/configuration
// ***********************************************************

// Import commands.ts using ES2015 syntax:
import './commands';

// Register mochawesome reporter for JSON test reports
import 'cypress-mochawesome-reporter/register';

import { interceptDefaults } from './interceptors/defaults.interceptors';

beforeEach(() => {
  interceptDefaults();
});

// The app connects to MIDI at start-up when the browser already allows it, as Cypress's does, and
// alerts on a machine with no MIDI system. A plain override, so that specs remain free to stub.
Cypress.on('window:before:load', (win) => {
  const permissions = win.navigator.permissions;
  if (!permissions) {
    return;
  }

  const query = permissions.query.bind(permissions);
  permissions.query = (descriptor) =>
    (descriptor.name as string) === 'midi'
      ? Promise.resolve({ state: 'prompt' } as PermissionStatus)
      : query(descriptor);
});
