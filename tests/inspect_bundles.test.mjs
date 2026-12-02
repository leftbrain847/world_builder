// The character inspector (web/inspect/) is a diagnostic tool: only the GitHub Pages testing build may carry it. The
// character designer (web/character/) is a player feature: it ships in every game build (friends, Play, Pages) and
// in the demo. Builds each target once with its own package.json command (the env it sets, the config it names) into
// a temp folder and checks both. In the Play bundle the designer carries no asset loader (no network code: the
// Play guard, scripts/check-play-bundle.mjs, runs here too).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const scripts = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).scripts;
// text only the inspector module and its stylesheet contain (web/inspect/inspector.js INSPECTOR_MARK, its dialog label, its panel class)
const MARKS = ['wb-character-inspector', 'Character inspector', 'insp-panel'];
// text only the designer module and its stylesheet contain (web/character/designer.js DESIGNER_MARK, its dialog label, its panel class)
const DMARKS = ['wb-character-designer', 'Character designer', 'dz-panel'];
// the play guard's tripwire (scripts/check-play-bundle.mjs FORBIDDEN)
const NET = ['/api/', 'WebSocket', 'fetch(', 'XMLHttpRequest', 'sendBeacon', 'EventSource', 'import("http', 'http://', 'https://'];
const TARGETS = { friends: 'build', play: 'build:play', demo: 'build:demo', pages: 'build:pages' };

/** The script's own vite build command (with any env it sets), its output sent to out. Steps after it (checks, inlining) are left off. */
function viteCommand(name, out) {
  const cmd = scripts[name].split('&&')[0].trim();
  assert.match(cmd, /(^|\s)vite build(\s|$)/, `${name} builds with vite`);
  return `${cmd.replace(/\s--outDir\s+\S+/, '')} --outDir ${JSON.stringify(out)} --emptyOutDir --logLevel error`;
}
/** Every built text file (scripts, styles, pages), not the copied street assets. */
function texts(dir) {
  const out = [];
  const walk = (d) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) { if (f !== 'street') walk(p); } else if (['.js', '.css', '.html'].includes(extname(f))) out.push(p); } };
  walk(dir); return out;
}

const found = {}, designer = {}, net = {};
let tmp = null;
before(() => {
  tmp = mkdtempSync(join(tmpdir(), 'wb-bundles-'));
  for (const [target, script] of Object.entries(TARGETS)) {
    const out = join(tmp, target);
    execSync(viteCommand(script, out), { cwd: ROOT, stdio: 'pipe', env: { ...process.env, PATH: `${join(ROOT, 'node_modules', '.bin')}:${process.env.PATH}`, VITE_INSPECT: '', VITE_TARGET: '' } });
    const files = texts(out), all = files.map((f) => readFileSync(f, 'utf8'));
    assert.ok(files.some((f) => f.endsWith('.js') || f.endsWith('.html')), `${target} built something`);
    found[target] = MARKS.filter((m) => all.some((t) => t.includes(m)));
    designer[target] = DMARKS.filter((m) => all.some((t) => t.includes(m)));
    net[target] = NET.filter((m) => all.some((t) => t.includes(m)));
  }
}, { timeout: 300000 });
after(() => { if (tmp) rmSync(tmp, { recursive: true, force: true }); });

test('the character inspector ships in the Pages build only', () => {
  assert.deepEqual(found.pages, MARKS, 'the Pages build carries the inspector');
  for (const t of ['friends', 'play', 'demo']) assert.deepEqual(found[t], [], `the ${t} build has no inspector code`);
});

test('the character designer ships in the friends, Play and Pages builds (and the demo), with no network code in Play', () => {
  for (const t of ['friends', 'play', 'pages', 'demo']) assert.deepEqual(designer[t], DMARKS, `the ${t} build carries the designer`);
  assert.deepEqual(net.play, [], 'the Play bundle has no network code');
});
