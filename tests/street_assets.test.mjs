// The drop-in street's asset folder: everything the page asks for is there, it stays inside its size budget,
// every asset is credited, and the casting is stable.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, statSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { lookFor, LOOKS } from '../web/street_cast.js';

const DIR = new URL('../public/street/', import.meta.url).pathname;
const BUDGET_MB = 50;
const manifest = JSON.parse(readFileSync(join(DIR, 'manifest.json'), 'utf8'));
const credits = readFileSync(join(DIR, 'CREDITS.md'), 'utf8');

function walk(d) { return readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)])); }

test('every file the street loads exists', () => {
  assert.ok(existsSync(join(DIR, manifest.sky)));
  for (const t of manifest.tex) for (const m of ['diff', 'nor', 'arm']) assert.ok(existsSync(join(DIR, 'tex', t, `${m}.jpg`)), `${t}/${m}`);
  for (const p of manifest.props) {
    const g = join(DIR, 'models', p, `${p}_1k.gltf`); assert.ok(existsSync(g), p);
    const gltf = JSON.parse(readFileSync(g, 'utf8'));
    for (const u of [...(gltf.buffers ?? []), ...(gltf.images ?? [])].map((x) => x.uri).filter(Boolean)) assert.ok(existsSync(join(DIR, 'models', p, u)), `${p}: ${u}`);
  }
  for (const c of manifest.people) {
    const g = join(DIR, 'people', c, `${c}.gltf`); assert.ok(existsSync(g), c);
    const gltf = JSON.parse(readFileSync(g, 'utf8'));
    // the host CSP has no 'wasm-unsafe-eval' and no blob:, so no meshopt/draco and no images embedded in buffers
    for (const ext of ['EXT_meshopt_compression', 'KHR_draco_mesh_compression']) assert.ok(!(gltf.extensionsUsed ?? []).includes(ext), `${c} uses ${ext}`);
    for (const im of gltf.images ?? []) { assert.ok(im.uri && !im.uri.startsWith('data:'), `${c} has an embedded image`); assert.ok(existsSync(join(DIR, 'people', c, im.uri)), `${c}: ${im.uri}`); }
    const meta = JSON.parse(readFileSync(join(DIR, 'people', `${c}.json`), 'utf8'));
    for (const clip of ['walk', 'walk2', 'idle', 'talk']) assert.ok(meta.clips[clip], `${c} has ${clip}`);
    assert.ok(meta.clips.walk2.speed > 0.3 && meta.clips.walk2.speed < 2, `${c} walks at a human pace`);
  }
});

test(`the asset folder stays under ${BUDGET_MB} MB`, () => {
  const bytes = walk(DIR).reduce((s, f) => s + statSync(f).size, 0);
  assert.ok(bytes < BUDGET_MB * 1e6, `${(bytes / 1e6).toFixed(1)} MB`);
});

test('every asset is credited', () => {
  for (const name of [...manifest.tex, ...manifest.props]) assert.ok(credits.includes(name), `${name} missing from CREDITS.md`);
  const cast = readFileSync(new URL('../tools/street/cast.py', import.meta.url), 'utf8');
  for (const m of cast.matchAll(/(?:W|HAIR)\('([a-z0-9_]+\/)[a-z]+\/([A-Za-z0-9_-]+)\//g)) assert.ok(credits.includes(m[1] + m[2]), `${m[1]}${m[2]} missing from CREDITS.md`);
  assert.match(credits, /mocap\.cs\.cmu\.edu/);
});

test('casting is stable and only uses shipped models', () => {
  const avail = manifest.people;
  for (const pool of [...Object.values(LOOKS.f), ...Object.values(LOOKS.m)]) for (const m of pool) assert.ok(avail.includes(m), `${m} is not shipped`);
  const b = { id: 42, name: 'Clara Hale', age: 24 };
  assert.equal(lookFor(b, avail), lookFor({ ...b }, avail));
  assert.ok(LOOKS.f.young.includes(lookFor(b, avail)));
  assert.ok(LOOKS.m.old.includes(lookFor({ id: 3, name: 'Silas Webb', age: 71 }, avail)));
});
