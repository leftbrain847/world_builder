// The character designer's morphs on the CPU, for node tools and tests: the morph library (people/morphs.gltf), a
// person's body map, the garment fits derived from it (web/character/fit.js) and per-mesh deltas for a design's
// values, as web/character/build.js computes them in the page.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { morphWeights } from '../../vendor/3d_engine/character_spec.js';
import { WB_CONTROLS } from '../../web/character/controls.js';
import { bodyFit, deriveRefs } from '../../web/character/fit.js';

export function library(DIR) {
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
export function maps(DIR, name) {
  const meta = JSON.parse(readFileSync(join(DIR, `${name}.json`), 'utf8')), b = readFileSync(join(DIR, name, `${name}.map.bin`)), out = {};
  for (const t of meta.map) {
    const at = (o, n, T) => new T(b.buffer.slice(b.byteOffset + o, b.byteOffset + o + n * T.BYTES_PER_ELEMENT));
    if (t.kind === 1) { out[t.mesh] = { kind: 1, idx: at(t.offset, t.count, Uint16Array) }; continue; }
    const q = at(t.offset + t.count * 6, t.count * 2, Int8Array), w = new Float32Array(t.count * 3);
    for (let v = 0; v < t.count; v++) { const a = q[v * 2] / t.q, c = q[v * 2 + 1] / t.q; w[v * 3] = a; w[v * 3 + 1] = c; w[v * 3 + 2] = 1 - a - c; }
    out[t.mesh] = { kind: 3, k: 3, refs: at(t.offset, t.count * 3, Uint16Array), w };
  }
  return { meta, out };
}
/** Every mesh's fit: the shipped maps, and for any mesh without one a fit derived from the body at rest (as build.js). */
export function fits(lib, m, body, shipped = null) {
  const rest = m.pose(null, 0, true), fit = bodyFit(Float32Array.from(rest.body), body.idx, lib.canon, lib.count), out = { body };
  for (const k of Object.keys(m.meshes)) if (k !== 'body') out[k] = shipped?.[k] || deriveRefs(Float32Array.from(rest[k]), fit);
  return out;
}
/** Per-mesh model-space deltas for a design's values, as build.js computes them. */
export function deltas(lib, map, values) {
  const D = new Float64Array(lib.count * 3);
  for (const [n, x] of morphWeights({ values }, WB_CONTROLS)) { const t = lib.targets.get(n); if (!t) continue; for (let k = 0; k < t.idx.length; k++) for (let r = 0; r < 3; r++) D[t.idx[k] * 3 + r] += x * t.d[k * 3 + r]; }
  const out = {};
  for (const [mesh, m] of Object.entries(map)) {
    const n = m.kind === 1 ? m.idx.length : m.refs.length / (m.k || 3), d = new Float64Array(n * 3);
    for (let i = 0; i < n; i++) {
      if (m.kind === 1) for (let r = 0; r < 3; r++) d[i * 3 + r] = D[m.idx[i] * 3 + r];
      else { const K = m.k || 3; for (let j = 0; j < K; j++) { const w = m.w[i * K + j]; if (w) for (let r = 0; r < 3; r++) d[i * 3 + r] += w * D[m.refs[i * K + j] * 3 + r]; } }
    }
    out[mesh] = d;
  }
  return out;
}

