/// <reference types='vitest' />
import { defineConfig } from 'vite';

export default defineConfig(() => ({
  resolve: {
    tsconfigPaths: true,
  },
  root: import.meta.dirname,
  cacheDir: '../../node_modules/.vite/libs/utils',
  plugins: [],
  test: {
    watch: false,
    globals: true,
    environment: 'node',
    include: ['{src,tests}/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}'],
    reporters: ['default', ['json', { outputFile: '../../.test-timings/utils.json' }]],
    // 2000ms flaked on loaded CI runners: a different TestBed spec timed out each run, at ~1s on an
    // idle machine. See dj-mixer.
    testTimeout: 10000,
    hookTimeout: 10000,
    onConsoleLog(log) {
      if (log.includes('Could not parse CSS stylesheet')) {
        return false;
      }
    },
    coverage: {
      reportsDirectory: '../../coverage/libs/utils',
      provider: 'v8' as const,
    },
  },
}));
