import { defineConfig } from 'vitest/config';
import config from './app.config.json';

// Friends build: served at /<id>/ on the shared hostname. Play build: bundled into the app, relative paths.
const play = process.env.VITE_TARGET === 'play';

export default defineConfig({
  // vitest runs the TypeScript app tests; the sim's own tests run under node --test (tests/*.test.mjs)
  test: { include: ['test/**/*.test.ts'] },
  base: play ? './' : `/${config.id}/`,
  // public/ holds the street view's assets, which only the hosted build serves; the Play bundle stays small and offline
  publicDir: play ? false : 'public',
  build: {
    outDir: play ? 'dist/play' : 'dist/friends',
    emptyOutDir: true,
    // The host's CSP forbids inline scripts and styles; keep every asset a separate file.
    assetsInlineLimit: 0,
    // Vite's preload polyfill calls fetch(); every target browser supports modulepreload natively.
    modulePreload: { polyfill: false },
  },
});
