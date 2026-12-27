import '@angular/compiler';
import '@analogjs/vitest-angular/setup-snapshots';
import { provideCheckNoChangesConfig } from '@angular/core';
import { setupTestBed } from '@analogjs/vitest-angular/setup-testbed';

// Exhaustive: also fails when an OnPush component shows a value that changed without telling Angular.
setupTestBed({ providers: [provideCheckNoChangesConfig({ exhaustive: true })] });
