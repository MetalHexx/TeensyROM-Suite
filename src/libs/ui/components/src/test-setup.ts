import '@analogjs/vitest-angular/setup-zone';

import {
  BrowserDynamicTestingModule,
  platformBrowserDynamicTesting,
} from '@angular/platform-browser-dynamic/testing';
import { NgModule, provideZoneChangeDetection } from '@angular/core';
import { getTestBed } from '@angular/core/testing';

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

@NgModule({ providers: [provideZoneChangeDetection()] })
export class ZoneChangeDetectionModule {}

getTestBed().initTestEnvironment(
  [ZoneChangeDetectionModule, BrowserDynamicTestingModule],
  platformBrowserDynamicTesting()
);
