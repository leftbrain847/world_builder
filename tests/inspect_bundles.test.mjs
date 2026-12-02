// The character inspector (web/inspect/) is a diagnostic tool: only the GitHub Pages testing build may carry it.
// Builds each target with its own package.json command (the env it sets, the config it names) into a temp folder,
// and checks the inspector's code is in the Pages bundle and in no other: friends, Play, demo.
import { test } from 'node:test';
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

test('the character inspector ships in the Pages build only', { timeout: 300000 }, () => {
  const tmp = mkdtempSync(join(tmpdir(), 'wb-inspect-'));
  try {
    const found = {};
    for (const [target, script] of Object.entries(TARGETS)) {
      const out = join(tmp, target);
      execSync(viteCommand(script, out), { cwd: ROOT, stdio: 'pipe', env: { ...process.env, PATH: `${join(ROOT, 'node_modules', '.bin')}:${process.env.PATH}`, VITE_INSPECT: '', VITE_TARGET: '' } });
      const files = texts(out);
      assert.ok(files.some((f) => f.endsWith('.js') || f.endsWith('.html')), `${target} built something`);
      found[target] = MARKS.filter((m) => files.some((f) => readFileSync(f, 'utf8').includes(m)));
    }
    assert.deepEqual(found.pages, MARKS, 'the Pages build carries the inspector');
    for (const t of ['friends', 'play', 'demo']) assert.deepEqual(found[t], [], `the ${t} build has no inspector code`);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
});
