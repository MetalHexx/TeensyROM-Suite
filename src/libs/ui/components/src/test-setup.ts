import '@angular/compiler';
import '@analogjs/vitest-angular/setup-snapshots';
import { provideCheckNoChangesConfig } from '@angular/core';
import { setupTestBed } from '@analogjs/vitest-angular/setup-testbed';

// Mock ResizeObserver for tests - not available in jsdom
global.ResizeObserver = class ResizeObserver {
  observe() {
    // No-op for test environment
  }
  unobserve() {
    // No-op for test environment
  }
  disconnect() {
    // No-op for test environment
  }
};

// Exhaustive: also fails when an OnPush component shows a value that changed without telling Angular.
setupTestBed({ providers: [provideCheckNoChangesConfig({ exhaustive: true })] });
