import { defineConfig } from 'vitest/config';
import config from './app.config.json';
import pkg from './package.json';
// @ts-ignore -- node built-in; the repo has no @types/node and adding one is a new dependency
import { execSync } from 'node:child_process';

// The build stamp shown in the game for UAT: v<version>.<deploy run number> · <commit>. CI sets GITHUB_RUN_NUMBER and GITHUB_SHA.
const sha = (process.env.GITHUB_SHA || (() => { try { return execSync('git rev-parse HEAD').toString(); } catch { return ''; } })()).trim().slice(0, 7);
const run = process.env.GITHUB_RUN_NUMBER;
const stamp = `v${pkg.version}${run ? '.' + run : '-dev'}${sha ? ' · ' + sha : ''}`;

// Friends build: served at /<id>/ on the shared hostname. Play build: bundled into the app, relative paths.
const play = process.env.VITE_TARGET === 'play';

export default defineConfig({
  // VITE_INSPECT: the character inspector (web/inspect/), a diagnostic tool set only by build:pages (J's testing site).
  // Defined here as a constant, so the friends and Play bundles drop it entirely.
  define: { 'import.meta.env.VITE_BUILD': JSON.stringify(stamp), 'import.meta.env.VITE_INSPECT': JSON.stringify(process.env.VITE_INSPECT === '1' ? '1' : '') },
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
