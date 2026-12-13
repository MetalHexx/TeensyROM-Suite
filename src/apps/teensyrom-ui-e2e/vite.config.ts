import { defineConfig } from 'vite';
import { nxReadySignal } from '@nx/vite/plugins/nx-ready-signal.plugin';

export default defineConfig(() => ({
  resolve: {
    tsconfigPaths: true,
  },
  root: __dirname,
  cacheDir: '../../node_modules/.vite/apps/teensyrom-ui-e2e',
  plugins: [nxReadySignal()],
  test: {
    watch: false,
    globals: true,
    environment: 'node',
    include: ['src/support/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}'],
    reporters: ['default'],
    coverage: {
      reportsDirectory: '../../coverage/apps/teensyrom-ui-e2e',
      provider: 'v8' as const,
    },
  },
}));
