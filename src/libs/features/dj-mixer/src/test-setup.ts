import '@angular/compiler';
import '@analogjs/vitest-angular/setup-snapshots';
import { provideCheckNoChangesConfig } from '@angular/core';
import { setupTestBed } from '@analogjs/vitest-angular/setup-testbed';
import { webcrypto } from 'node:crypto';

global.ResizeObserver = class ResizeObserver {
  // eslint-disable-next-line @typescript-eslint/no-empty-function
  observe() {}
  // eslint-disable-next-line @typescript-eslint/no-empty-function
  unobserve() {}
  // eslint-disable-next-line @typescript-eslint/no-empty-function
  disconnect() {}
};

// Polyfill Web Crypto API for tests running in jsdom, which lacks crypto.subtle
if (!globalThis.crypto?.subtle) {
  Object.defineProperty(globalThis, 'crypto', { value: webcrypto });
}

// Exhaustive: also fails when an OnPush component shows a value that changed without telling Angular.
setupTestBed({ providers: [provideCheckNoChangesConfig({ exhaustive: true })] });
