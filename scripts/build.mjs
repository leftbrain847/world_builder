// Bundle the mold, the lens and the UI into one self-contained HTML file.
//   dist/index.html    full page (GitHub Pages, opening locally)
//   dist/fragment.html body-only page for hosts that wrap it in their own skeleton
// With --snapshot YYYY-MM-DD it also freezes the day's build into snapshots/.
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';

const out = await build({ entryPoints: ['web/app.js'], bundle: true, format: 'iife', write: false, target: 'es2022', legalComments: 'none' });
const js = out.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const shell = readFileSync('web/shell.html', 'utf8');
const fragment = `${shell}\n<script>\n${js}</script>\n`;
const page = `<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n${fragment.replace('</style>', 'body{margin:0}\n</style>')}\n</head>\n</html>\n`;
mkdirSync('dist', { recursive: true });
writeFileSync('dist/fragment.html', fragment);
writeFileSync('dist/index.html', page);
const i = process.argv.indexOf('--snapshot');
if (i > 0) {
  const day = process.argv[i + 1];
  mkdirSync('snapshots', { recursive: true });
  copyFileSync('dist/index.html', `snapshots/${day} - World Builder.html`);
  console.log(`snapshot: snapshots/${day} - World Builder.html`);
}
console.log(`built dist/index.html (${Math.round(page.length / 1024)} KB)`);
