// The drop-in street's asset folder: everything the page asks for is there, it stays inside its size budget,
// every asset is credited, and the casting is stable.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, statSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { lookFor, LOOKS } from '../web/street_cast.js';

const DIR = new URL('../public/street/', import.meta.url).pathname;
const BUDGET_MB = 52; // J raised it from 50 on 2026-12-02 for the designer's morphs and fits (they load only when the designer opens)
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
    for (const clip of ['walk', 'walk2', 'idle', 'talk', 'run']) assert.ok(meta.clips[clip], `${c} has ${clip}`);
    assert.ok(meta.clips.walk2.speed > 0.3 && meta.clips.walk2.speed < 2, `${c} walks at a human pace`);
    assert.ok(meta.clips.run.speed > 2 && meta.clips.run.speed < 4.5, `${c} runs at a jog-to-run pace`);
    assert.ok((gltf.animations ?? []).some((a) => a.name === 'run'), `${c} has a 'run' animation`);
  }
});

// the animals (the cart's horse, web/street_horse.js): CC0, no textures, the clips the gaits play, small
const HORSE_KB = 400; // the trimmed, quantized horse (.gltf + .bin + its phone .s.gltf) is about 340 KB
test('the animals are there, play their gaits, need no WebAssembly and stay small', () => {
  assert.deepEqual(manifest.animals, ['horse']);
  for (const a of manifest.animals) {
    const dir = join(DIR, 'animals', a), g = join(dir, `${a}.gltf`); assert.ok(existsSync(g), a);
    const gltf = JSON.parse(readFileSync(g, 'utf8'));
    for (const ext of ['EXT_meshopt_compression', 'KHR_draco_mesh_compression']) assert.ok(!(gltf.extensionsUsed ?? []).includes(ext), `${a} uses ${ext}`);
    assert.ok(!(gltf.images ?? []).length, `${a} has images`);
    for (const b of gltf.buffers) assert.ok(b.uri && !b.uri.startsWith('data:') && existsSync(join(dir, b.uri)), `${a}: ${b.uri}`);
    for (const clip of ['walk', 'idle']) assert.ok(gltf.animations.some((x) => x.name === clip), `${a} has ${clip}`);
    assert.equal(gltf.skins?.length, 1, `${a} is rigged`);
    const kb = walk(dir).reduce((s, f) => s + statSync(f).size, 0) / 1e3; assert.ok(kb < HORSE_KB, `${a} is ${kb.toFixed(0)} KB, over ${HORSE_KB}`);
  }
});

test(`the asset folder stays under ${BUDGET_MB} MB`, () => {
  const bytes = walk(DIR).reduce((s, f) => s + statSync(f).size, 0);
  assert.ok(bytes < BUDGET_MB * 1e6, `${(bytes / 1e6).toFixed(1)} MB`);
});

test('every asset is credited', () => {
  for (const name of [...manifest.tex, ...manifest.props, ...manifest.animals]) assert.ok(credits.includes(name), `${name} missing from CREDITS.md`);
  assert.match(credits, /Quaternius \(CC0\)/);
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

// Phones load a pre-scaled copy of every texture (tools/street/phone_assets.py), so they never decode the full-size art.
test('the phone set is complete and small', () => {
  const dims = (f) => { const b = readFileSync(f); // JPEG SOF or WebP VP8/VP8L/VP8X header -> [w, h]
    if (b[0] === 0xff) { for (let i = 2; i < b.length;) { const m = b[i + 1], L = b.readUInt16BE(i + 2); if (m >= 0xc0 && m <= 0xc3) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)]; i += 2 + L; } }
    const k = b.toString('ascii', 12, 16);
    if (k === 'VP8 ') return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
    if (k === 'VP8L') { const v = b.readUInt32LE(21); return [(v & 0x3fff) + 1, ((v >> 14) & 0x3fff) + 1]; }
    if (k === 'VP8X') return [1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3)];
    return [0, 0]; };
  const small = (f, max) => { assert.ok(existsSync(f), f); const [w, h] = dims(f); assert.ok(w > 0 && Math.max(w, h) <= max, `${f} is ${w}x${h}, over ${max}`); };
  for (const t of manifest.tex) for (const m of ['diff', 'nor', 'arm']) small(join(DIR, 'tex', t, 's', `${m}.jpg`), 512);
  const gltfs = [...manifest.props.map((p) => join(DIR, 'models', p, `${p}_1k.s.gltf`)), ...manifest.people.map((p) => join(DIR, 'people', p, `${p}.s.gltf`)), ...manifest.animals.map((p) => join(DIR, 'animals', p, `${p}.s.gltf`))];
  for (const g of gltfs) {
    assert.ok(existsSync(g), g); const j = JSON.parse(readFileSync(g, 'utf8')); const base = join(g, '..');
    for (const b of j.buffers || []) assert.ok(existsSync(join(base, b.uri)), `${g}: ${b.uri}`);
    for (const im of j.images || []) small(join(base, im.uri), 256);
  }
});
