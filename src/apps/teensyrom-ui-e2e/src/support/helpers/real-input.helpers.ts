/// <reference types="cypress" />

/**
 * Real touches and key presses, sent through the browser's own input pipeline. Unlike events made in
 * the page, they bring the browser's default actions with them: a tap's click, a button's click on
 * Enter or Space. Needs a Chromium browser, as Cypress's default Electron is.
 */

const KEYS = {
  Enter: { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' },
  Space: { key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' },
  Tab: { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 },
} as const;

function cdp(command: string, params: object): Promise<unknown> {
  return Cypress.automation('remote:debugger:protocol', { command, params });
}

/** Makes the page a touch screen, or stops. Turn it off again: it outlives the test. */
export function setTouchEmulation(enabled: boolean): void {
  cy.then(() =>
    cdp(
      'Emulation.setTouchEmulationEnabled',
      enabled ? { enabled, maxTouchPoints: 1 } : { enabled }
    )
  );
}

/** Waits until the element has stopped moving, and stopped scrolling, for a few frames. */
export function waitUntilStill(selector: string): void {
  cy.get(selector).then(
    ($element) =>
      new Cypress.Promise<void>((resolve) => {
        const element = $element[0];
        const view = element.ownerDocument.defaultView as Window;
        let last = '';
        let unchanged = 0;
        const look = () => {
          const { x, y, width, height } = element.getBoundingClientRect();
          const now = [x, y, width, height, element.scrollTop].join();
          unchanged = now === last ? unchanged + 1 : 0;
          last = now;
          if (unchanged < 10) view.requestAnimationFrame(look);
          else resolve();
        };
        look();
      })
  );
}

/** Taps the middle of the element with a finger, once it is still: the tap goes to a point. */
export function realTap(selector: string): void {
  waitUntilStill(selector);
  cy.get(selector)
    .should('be.visible')
    .then(($element) => {
      // The app runs in a frame of the runner's page, scaled to fit it.
      const frame = window.parent.document.querySelector('iframe.aut-iframe') as HTMLIFrameElement;
      const frameBox = frame.getBoundingClientRect();
      const scale = frameBox.width / frame.offsetWidth;
      const box = $element[0].getBoundingClientRect();
      const point = {
        x: frameBox.x + (box.x + box.width / 2) * scale,
        y: frameBox.y + (box.y + box.height / 2) * scale,
      };

      return cdp('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] }).then(
        () => cdp('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      );
    });
}

/** Focuses the element and presses the key on it. */
export function realPress(selector: string, name: keyof typeof KEYS): void {
  cy.get(selector).focus();
  cy.then(() =>
    cdp('Input.dispatchKeyEvent', { type: 'keyDown', ...KEYS[name] }).then(() =>
      cdp('Input.dispatchKeyEvent', { type: 'keyUp', ...KEYS[name] })
    )
  );
}
