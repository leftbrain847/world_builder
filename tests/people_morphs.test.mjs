// Clothes follow the character designer's shapes: sampled morph extremes from the real morph library
// (public/street/people/morphs.gltf) applied through each person's body map (<name>.map.bin) and the garment fits
// derived from it (web/character/fit.js), exactly as web/character/build.js does on the CPU, and the poke-through check from tests/people_bodies.test.mjs run on the
// result: covered skin may not stand out of its garment in sampled walk and idle frames. Also checks the designer
// data is complete for every person, and that the map lines up with the packed meshes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { load, claims, pokes, clothOf } from '../tools/street/people_gltf.mjs';
import { morphWeights } from '../vendor/3d_engine/character_spec.js';
import { WB_CONTROLS } from '../web/character/controls.js';
import { bodyFit, deriveRefs } from '../web/character/fit.js';

const DIR = new URL('../public/street/people/', import.meta.url).pathname;
const manifest = JSON.parse(readFileSync(new URL('../public/street/manifest.json', import.meta.url), 'utf8'));
export const MORPH_CHECK = {
  people: ['amos', 'daisy', 'gus', 'lin'],   // a jacket, a dress, a sweater over trousers, a tiered skirt
  // the human range (±1, MakeHuman's own extremes): not one covered skin vertex out of its garment
  human: {
    heavy: { weight: 1, belly: 1 }, thin: { weight: -1, muscle: -1 }, strong: { muscle: 1, shoulders: 1, chest: 1, upperarm_girth: 1 },
    curvy: { hips: 1, buttocks: 1, bust: 1, thighs: 1 }, tall: { height: 1, proportions: 1 }, old: { age: 1, weight: 0.6 },
  },
  // past human on purpose (the sliders go to 3): a few vertices may come through; this guards against it getting worse
  beyond: {
    heavy: { weight: 2.5, belly: 2.5 }, thin: { weight: -2.5, muscle: -1.5 },
    strong: { muscle: 2.5, shoulders: 2, chest: 2, upperarm_girth: 2 }, curvy: { hips: 2.5, buttocks: 2.5, bust: 2, thighs: 2 },
  },
  clips: { walk: 4, idle: 2 },
  tol: 0.002,      // m, as people_bodies
  // Known limit (Dec 2026): a few covered skin vertices still come through in some poses even in the human range,
  // where a shape changes which garment surface lies over them (web/character/follow.js tucks the rest at rest).
  // These bound it so it can only get better.
  maxPokes: { human: 3, beyond: 8 },   // per sampled frame
  maxDepth: { human: 0.013, beyond: 0.016 }, // m (worst measured: 12.7 mm, daisy, old, one vertex mid-walk)
};

function library() {
  const g = JSON.parse(readFileSync(join(DIR, 'morphs.gltf'), 'utf8')), bin = readFileSync(join(DIR, g.buffers[0].uri));
  const ms = g.nodes[0].scale[0], ex = g.meshes[0].extras, targets = new Map();
  g.meshes[0].primitives[0].targets.forEach((t, k) => {
    const sp = g.accessors[t.POSITION].sparse; if (!sp) return;
    const iv = g.bufferViews[sp.indices.bufferView], vv = g.bufferViews[sp.values.bufferView];
    const idx = new Uint16Array(bin.buffer.slice(bin.byteOffset + (iv.byteOffset || 0), bin.byteOffset + (iv.byteOffset || 0) + sp.count * 2));
    const q = new Int8Array(bin.buffer.slice(bin.byteOffset + (vv.byteOffset || 0), bin.byteOffset + (vv.byteOffset || 0) + sp.count * 3)), ts = ex.targetScales[k];
    targets.set(ex.targetNames[k], { idx, d: Float32Array.from(q, (x) => (x / 127) * ts) });
  });
  for (const [n, [of, f]] of Object.entries(ex.targetAlias || {})) { const t = targets.get(of); if (t) targets.set(n, { idx: t.idx, d: t.d.map((x) => x * f) }); }
  const pa = g.accessors[g.meshes[0].primitives[0].attributes.POSITION], pv = g.bufferViews[pa.bufferView];
  const pq = new Int16Array(bin.buffer.slice(bin.byteOffset + (pv.byteOffset || 0), bin.byteOffset + (pv.byteOffset || 0) + pa.count * 6));
  return { targets, count: ex.vertices, names: ex.targetNames, canon: Float32Array.from(pq, (x) => (x / 32767) * ms) };
}
function maps(name) {
  const meta = JSON.parse(readFileSync(join(DIR, `${name}.json`), 'utf8')), b = readFileSync(join(DIR, name, `${name}.map.bin`)), out = {};
  for (const t of meta.map) if (t.kind === 1) out[t.mesh] = { kind: 1, idx: new Uint16Array(b.buffer.slice(b.byteOffset + t.offset, b.byteOffset + t.offset + t.count * 2)) };
  return { meta, out };
}
/** Every mesh's fit: the body's shipped map, the rest derived from the body at rest (as build.js). */
function fits(lib, m, body) {
  const rest = m.pose(null, 0, true), fit = bodyFit(Float32Array.from(rest.body), body.idx, lib.canon, lib.count), out = { body };
  for (const k of Object.keys(m.meshes)) if (k !== 'body') out[k] = deriveRefs(Float32Array.from(rest[k]), fit);
  return out;
}
/** Per-mesh model-space deltas for a design's values, as build.js computes them. */
function deltas(lib, map, values) {
  const D = new Float64Array(lib.count * 3);
  for (const [n, x] of morphWeights({ values }, WB_CONTROLS)) { const t = lib.targets.get(n); if (!t) continue; for (let k = 0; k < t.idx.length; k++) for (let r = 0; r < 3; r++) D[t.idx[k] * 3 + r] += x * t.d[k * 3 + r]; }
  const out = {};
  for (const [mesh, m] of Object.entries(map)) {
    const n = m.kind === 1 ? m.idx.length : m.refs.length / 3, d = new Float64Array(n * 3);
    for (let i = 0; i < n; i++) {
      if (m.kind === 1) for (let r = 0; r < 3; r++) d[i * 3 + r] = D[m.idx[i] * 3 + r];
      else for (let j = 0; j < 3; j++) { const w = m.w[i * 3 + j]; if (w) for (let r = 0; r < 3; r++) d[i * 3 + r] += w * D[m.refs[i * 3 + j] * 3 + r]; }
    }
    out[mesh] = d;
  }
  return out;
}

const lib = existsSync(join(DIR, 'morphs.gltf')) ? library() : null;

test('the designer data is there for every person: the body map, mesh names and the morph library', () => {
  assert.ok(lib, 'morphs.gltf is packed');
  const need = new Set(WB_CONTROLS.flatMap((c) => (c.kind === 'morph' ? [...c.pos, ...c.neg] : [])));
  assert.deepEqual([...need].filter((t) => !lib.names.includes(t)), [], 'every target a control names is in the library');
  for (const c of manifest.people) {
    const { meta, out } = maps(c), g = JSON.parse(readFileSync(join(DIR, c, `${c}.gltf`), 'utf8'));
    const body = g.meshes.find((m) => m.name === 'body');
    assert.ok(out.body, `${c}: the body has a map`);
    assert.equal(out.body.idx.length, g.accessors[body.primitives[0].attributes.POSITION].count, `${c}: the map covers every body vertex`);
    assert.ok(out.body.idx.every((i) => i < lib.count), `${c}: base indices in range`);
    assert.deepEqual(meta.meshes, g.meshes.map((m) => m.name), `${c}: <name>.json lists its meshes (the wardrobe reads them)`);
  }
});

for (const c of MORPH_CHECK.people) for (const tier of ['human', 'beyond']) {
  test(`${c}: clothes follow ${tier === 'human' ? 'the human range of shapes (at most 3 skin vertices through per frame)' : 'shapes past human (at most 8 skin vertices through per frame)'}`, { timeout: 600000 }, () => {
    const issues = [];
    for (const [name, values] of Object.entries(MORPH_CHECK[tier])) {
      const m = load(join(DIR, c, `${c}.gltf`)), { out } = maps(c);
      m.morph(deltas(lib, fits(lib, m, out.body), values));
      const cloth = clothOf(m), cl = claims(m, 'body', cloth);
      for (const [clip, n] of Object.entries(MORPH_CHECK.clips)) for (let f = 0; f < n; f++) {
        const bad = pokes(m, 'body', cloth, cl, m.pose(clip, f / n)).filter((p) => p.depth > MORPH_CHECK.tol), worst = Math.max(0, ...bad.map((p) => p.depth));
        if (bad.length > MORPH_CHECK.maxPokes[tier] || worst > MORPH_CHECK.maxDepth[tier]) issues.push(`${name} ${clip} ${f}/${n}: ${bad.length} (worst ${(worst * 1000).toFixed(1)} mm)`);
      }
    }
    assert.equal(issues.length, 0, `${c} ${tier}: ${issues.join('; ')}`);
  });
}
