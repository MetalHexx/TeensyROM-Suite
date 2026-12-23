/// <reference types='vitest' />
import { resolve } from 'node:path';
import { defineConfig, searchForWorkspaceRoot } from 'vite';
import { nxReadySignal } from '@nx/vite/plugins/nx-ready-signal.plugin';

export default defineConfig(() => ({
  resolve: {
    tsconfigPaths: true,
  },
  root: import.meta.dirname,
  base: './',
  cacheDir: '../../node_modules/.vite/apps/asid-sender',
  plugins: [nxReadySignal()],
  build: {
    outDir: '../../dist/apps/asid-sender',
    emptyOutDir: true,
  },
  server: {
    fs: {
      // @sidablist/* resolve to the sibling SIDablist repo, outside the workspace root vite serves by default.
      allow: [
        searchForWorkspaceRoot(import.meta.dirname),
        resolve(import.meta.dirname, '../../../../SIDablist'),
      ],
    },
  },
  worker: {
    format: 'es' as const,
  },
  test: {
    watch: false,
    globals: true,
    environment: 'node',
    include: ['{src,tests}/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}'],
    reporters: ['default', ['json', { outputFile: '../../.test-timings/asid-sender.json' }]],
    testTimeout: 10000,
    hookTimeout: 10000,
    coverage: {
      reportsDirectory: '../../coverage/apps/asid-sender',
      provider: 'v8' as const,
    },
  },
}));
