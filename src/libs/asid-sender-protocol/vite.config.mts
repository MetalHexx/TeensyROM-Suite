/// <reference types='vitest' />
import { defineConfig } from 'vite';

export default defineConfig(() => ({
  resolve: {
    tsconfigPaths: true,
  },
  root: import.meta.dirname,
  cacheDir: '../../node_modules/.vite/libs/asid-sender-protocol',
  plugins: [],
  test: {
    watch: false,
    globals: true,
    environment: 'node',
    include: ['{src,tests}/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}'],
    reporters: [
      'default',
      ['json', { outputFile: '../../.test-timings/asid-sender-protocol.json' }],
    ],
    testTimeout: 10000,
    hookTimeout: 10000,
    coverage: {
      reportsDirectory: '../../coverage/libs/asid-sender-protocol',
      provider: 'v8' as const,
    },
  },
}));
