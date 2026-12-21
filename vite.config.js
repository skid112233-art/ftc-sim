// Vite config. The Mac app build (ELECTRON_BUILD=1) goes to dist-app/ and does
// NOT copy public/ (that would duplicate ~1 GB of CAD on every launch);
// the app serves public/models straight from disk instead.
import { defineConfig } from 'vite';

const forApp = process.env.ELECTRON_BUILD === '1';

export default defineConfig({
  build: {
    outDir: forApp ? 'dist-app' : 'dist',
    copyPublicDir: !forApp,
    chunkSizeWarningLimit: 2000,
  },
});
