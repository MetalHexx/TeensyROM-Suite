import { APP_ROUTES } from '../../support/constants/app-routes.constants';
import { singleDevice } from '../../support/test-data/fixtures/devices.fixture';
import { generateFileItem } from '../../support/test-data/generators/storage.generators';
import { interceptFindDevices } from '../../support/interceptors/findDevices.interceptors';
import { setupGetDirectoryWithFiles } from '../../support/interceptors/getDirectory.interceptors';

describe('DJ Mixer — Browse', () => {
  beforeEach(() => {
    interceptFindDevices({ fixture: singleDevice });
  });

  it("shows the first device's first available storage in the listing by default", () => {
    const files = [generateFileItem({ name: 'song.sid', path: '/song.sid' })];
    setupGetDirectoryWithFiles(files);
    cy.visit(APP_ROUTES.djMixer);

    cy.get('.breadcrumb-chips .breadcrumb-chip').first().should('contain.text', 'SD Card');
    cy.get('[data-item-path="/song.sid"]').should('exist');
  });
});
