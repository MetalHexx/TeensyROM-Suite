/// <reference types="cypress" />

/** Clears the DJ bindings database before each test so a port bound by one spec never leaks its
 *  selection into the next — bindings persist across page loads by design. */
export function clearDjBindingsDatabase(): void {
  cy.window().then(
    (win) =>
      new Cypress.Promise<void>((resolve) => {
        const request = win.indexedDB.deleteDatabase('teensyrom-dj');
        request.onsuccess = request.onerror = request.onblocked = () => resolve();
      })
  );
}
