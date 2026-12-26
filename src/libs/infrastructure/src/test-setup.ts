import '@angular/compiler';
import '@analogjs/vitest-angular/setup-snapshots';
import { provideCheckNoChangesConfig } from '@angular/core';
import { setupTestBed } from '@analogjs/vitest-angular/setup-testbed';

// Polyfills for MSW v2 - web streams are not available in jsdom
if (!globalThis.TransformStream) {
  const { TransformStream } = await import('node:stream/web');
  globalThis.TransformStream = TransformStream as unknown as typeof globalThis.TransformStream;
}

if (!globalThis.WritableStream) {
  const { WritableStream } = await import('node:stream/web');
  globalThis.WritableStream = WritableStream as unknown as typeof globalThis.WritableStream;
}

if (!globalThis.ReadableStream) {
  const { ReadableStream } = await import('node:stream/web');
  globalThis.ReadableStream = ReadableStream as unknown as typeof globalThis.ReadableStream;
}

// Exhaustive: also fails when an OnPush component shows a value that changed without telling Angular.
setupTestBed({ providers: [provideCheckNoChangesConfig({ exhaustive: true })] });
