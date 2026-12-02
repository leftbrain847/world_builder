// Packed townsfolk glTF, read without Blender or three: quantized accessors, node animation sampled and skinned on the
// CPU, the outfit shrink masks applied as fitBody does. Used by tests/people_bodies.test.mjs and speck_push.mjs.
//
// Poke-through, as measured here: a point of a source mesh (skin, or an inner garment at the waist) that a target
// garment covers at rest (a ray along the point's normal meets the garment's outside within `reach`), and that in a
// sampled frame has cloth of that garment just behind it (within `behind`, facing the same way) and none in front of
// it (within `front`): it stands out of the cloth there. Points within `edge` of a garment's opening (collar, cuff,
// hem: edges used by one triangle) are not checked, since skin there is meant to show when it moves out.
import { tuckSkin } from '../../web/character/follow.js';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const POKE = {
  cloth: /^(suit|shirt|shoes|hat)/, // garments skin can poke through (a hat's crown dips onto the scalp)
  back: 0.02,    // m: rays start this far inside the point, so a point already a little out of the cloth is still claimed
  reach: 0.03,   // m: a garment covers a point when its surface is within this along the point's normal
  cos: 0.3,      // and faces the same way (so a bare arm is not claimed by the torso it hangs beside)
  edge: 0.02,    // m: points this close to a garment opening are not checked
  tucked: 0.025, // m: unless another garment lies this close to that opening (it is tucked under it)
  behind: 0.015, // m: cloth this close behind a point...
  front: 0.08,   // m: ...with no cloth this far in front of it means the point stands out of the cloth
  cell: 0.03,    // m: spatial hash cell
};

const SIZE = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 }, NORM = { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 };
const COUNT = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
function reader(g, bin) {
  const dv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  const get = { 5120: (o) => dv.getInt8(o), 5121: (o) => dv.getUint8(o), 5122: (o) => dv.getInt16(o, true), 5123: (o) => dv.getUint16(o, true), 5125: (o) => dv.getUint32(o, true), 5126: (o) => dv.getFloat32(o, true) };
  return (i) => {
    const a = g.accessors[i], v = g.bufferViews[a.bufferView], n = COUNT[a.type], cs = SIZE[a.componentType], f = get[a.componentType];
    const stride = v.byteStride || n * cs, base = (v.byteOffset || 0) + (a.byteOffset || 0), out = new Float64Array(a.count * n);
    for (let k = 0; k < a.count; k++) for (let c = 0; c < n; c++) { const x = f(base + k * stride + c * cs); out[k * n + c] = a.normalized ? Math.max(x / NORM[a.componentType], -1) : x; }
    return { data: out, n, count: a.count, at: (k, c) => base + k * stride + c * cs, type: a.componentType };
  };
}
const mul = (A, B) => { const C = new Float64Array(16); for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { let s = 0; for (let k = 0; k < 4; k++) s += A[k * 4 + j] * B[i * 4 + k]; C[i * 4 + j] = s; } return C; };
function trs(t, r, s) {
  const [x, y, z, w] = r, [sx, sy, sz] = s;
  return Float64Array.from([(1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0, 2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
    2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0, ...t, 1]);
}

/** A packed person: meshes with skin data, pose(clip, frac, raw) -> world positions per mesh (raw = without the
 * shrink mask), clip durations, and the body's mask (get/set per vertex and channel, save()). */
export function load(file) {
  const g = JSON.parse(readFileSync(file, 'utf8')), binFile = join(file, '..', g.buffers[0].uri), bin = readFileSync(binFile), read = reader(g, bin);
  const parent = []; g.nodes.forEach((nd, i) => (nd.children || []).forEach((c) => { parent[c] = i; }));
  const rest = g.nodes.map((nd) => ({ t: nd.translation || [0, 0, 0], r: nd.rotation || [0, 0, 0, 1], s: nd.scale || [1, 1, 1] }));
  const meshes = {};
  g.nodes.forEach((nd, ni) => {
    if (nd.mesh == null) return;
    const pr = g.meshes[nd.mesh].primitives[0], sk = nd.skin != null ? g.skins[nd.skin] : null;
    const m = meshes[nd.name] = { ni, extras: nd.extras || {}, P: read(pr.attributes.POSITION), idx: read(pr.indices).data, skin: sk && { joints: sk.joints, ibm: read(sk.inverseBindMatrices).data, J: read(pr.attributes.JOINTS_0).data, W: read(pr.attributes.WEIGHTS_0).data } };
    m.count = m.P.count; m.P0 = m.P.data;
    if (pr.attributes._SHRINK != null) m.shrink = { acc: read(pr.attributes._SHRINK), N: read(pr.attributes.NORMAL).data, chans: String(nd.extras?.shrink_channels || '').split(','), scale: nd.extras?.shrink_scale || 0 };
    if (m.skin) { m.bone = new Array(m.count); for (let v = 0; v < m.count; v++) { let b = -1; for (let k = 0; k < 4; k++) if (m.skin.W[v * 4 + k] > b) { b = m.skin.W[v * 4 + k]; m.bone[v] = g.nodes[sk.joints[m.skin.J[v * 4 + k]]].name; } } }
  });
  const W0 = (i) => (parent[i] == null ? trs(rest[i].t, rest[i].r, rest[i].s) : mul(W0(parent[i]), trs(rest[i].t, rest[i].r, rest[i].s)));
  // the shipped outfit's skin fit, as the game's fitBody applies it: max over worn garments, metres along the normal,
  // converted to the mesh's quantized units by the rest skinning transform's (uniform) scale
  function fit(m) {
    const sh = m.shrink, S = sh.acc.data, on = sh.chans.map((c, i) => (meshes[c] ? i : -1)).filter((i) => i >= 0);
    const D = mul(W0(m.skin.joints[0]), m.skin.ibm.slice(0, 16)), k = Math.hypot(D[0], D[1], D[2]), P = Float64Array.from(m.P0);
    // as fitBody: normalized (quantized) positions clamp to [-1, 1] instead of wrapping
    const lim = g.accessors[g.meshes[g.nodes[m.ni].mesh].primitives[0].attributes.POSITION].normalized ? 1 : Infinity;
    for (let v = 0; v < m.count; v++) {
      let s = 0; for (const c of on) s = Math.max(s, S[v * 4 + c]); s *= sh.scale / k;
      if (m.follow) s += m.follow[v] / k; // the designer's shapes: skin tucked back under its garment (web/character/follow.js)
      for (let r = 0; r < 3; r++) P[v * 3 + r] = Math.max(-lim, Math.min(lim, P[v * 3 + r] - sh.N[v * 3 + r] * s));
    }
    m.P = { ...m.P, data: P }; m.fitted = on.length; m.on = on;
    m.sunk = (v) => Math.max(0, ...on.map((c) => S[v * 4 + c])) * sh.scale;
  }
  for (const m of Object.values(meshes)) if (m.shrink && m.skin) fit(m);
  const anims = Object.fromEntries((g.animations || []).map((a) => [a.name, a.channels.map((c) => {
    const s = a.samplers[c.sampler]; return { node: c.target.node, path: c.target.path, t: read(s.input).data, v: read(s.output) };
  })]));
  const duration = Object.fromEntries(Object.entries(anims).map(([k, ch]) => [k, Math.max(...ch.map((c) => c.t[c.t.length - 1]))]));
  function pose(clip, frac, raw) {
    const L = rest.map((x) => ({ ...x }));
    if (clip) {
      const ch = anims[clip], time = frac * duration[clip];
      for (const c of ch) {
        let k = 0; while (k < c.t.length - 2 && c.t[k + 1] <= time) k++;
        const u = c.t.length > 1 ? Math.min(1, Math.max(0, (time - c.t[k]) / (c.t[k + 1] - c.t[k] || 1))) : 0, n = c.v.n;
        const a = c.v.data.slice(k * n, k * n + n), b = c.v.data.slice(Math.min(k + 1, c.t.length - 1) * n, Math.min(k + 1, c.t.length - 1) * n + n);
        let out;
        if (c.path === 'rotation') { const d = a.reduce((s, x, i) => s + x * b[i], 0) < 0 ? -1 : 1; out = Array.from(a, (x, i) => x * (1 - u) + d * b[i] * u); const l = Math.hypot(...out); out = out.map((x) => x / l); }
        else out = Array.from(a, (x, i) => x * (1 - u) + b[i] * u);
        L[c.node][c.path === 'translation' ? 't' : c.path === 'rotation' ? 'r' : 's'] = out;
      }
    }
    const world = []; const W = (i) => world[i] || (world[i] = parent[i] == null ? trs(L[i].t, L[i].r, L[i].s) : mul(W(parent[i]), trs(L[i].t, L[i].r, L[i].s)));
    const out = {};
    for (const [name, m] of Object.entries(meshes)) {
      const pos = new Float64Array(m.count * 3), P = raw ? m.P0 : m.P.data;
      const jm = m.skin && m.skin.joints.map((j, k) => mul(W(j), m.skin.ibm.slice(k * 16, k * 16 + 16)));
      for (let v = 0; v < m.count; v++) {
        let M = m.skin ? new Float64Array(16) : W(m.ni);
        if (m.skin) for (let k = 0; k < 4; k++) { const w = m.skin.W[v * 4 + k]; if (w) { const q = jm[m.skin.J[v * 4 + k]]; for (let e = 0; e < 16; e++) M[e] += w * q[e]; } }
        const x = P[v * 3], y = P[v * 3 + 1], z = P[v * 3 + 2];
        for (let r = 0; r < 3; r++) pos[v * 3 + r] = M[r] * x + M[4 + r] * y + M[8 + r] * z + M[12 + r];
      }
      out[name] = pos;
    }
    return out;
  }
  /** The body's mask in metres for vertex v, channel c; set() rewrites the 8-bit value (refit with refit()). */
  const mask = {
    get: (v, c) => meshes.body.shrink.acc.data[v * 4 + c] * meshes.body.shrink.scale,
    set: (v, c, metres) => { const sh = meshes.body.shrink, q = Math.min(255, Math.max(0, Math.round(metres / sh.scale * 255))); sh.acc.data[v * 4 + c] = q / 255; bin[sh.acc.at(v, c)] = q; },
    refit: () => fit(meshes.body),
    save: () => writeFileSync(binFile, bin),
  };
  /** Move vertex v of a garment `metres` inward along its own normal, in the packed positions (quantized or not). */
  mask.nudge = (name, v, metres) => {
    const m = meshes[name], N = read(g.meshes[g.nodes[m.ni].mesh].primitives[0].attributes.NORMAL).data;
    const D = m.skin ? mul(W0(m.skin.joints[0]), m.skin.ibm.slice(0, 16)) : W0(m.ni), k = Math.hypot(D[0], D[1], D[2]), a = m.P;
    const n = [N[v * 3], N[v * 3 + 1], N[v * 3 + 2]], l = Math.hypot(...n) || 1, dv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
    for (let r = 0; r < 3; r++) {
      const x = a.data[v * 3 + r] - n[r] / l * metres / k, o = a.at(v, r), t = a.type, nz = g.accessors[g.meshes[g.nodes[m.ni].mesh].primitives[0].attributes.POSITION].normalized;
      if (t === 5126) { dv.setFloat32(o, x, true); a.data[v * 3 + r] = x; continue; }
      const lo = { 5120: -127, 5121: 0, 5122: -32767, 5123: 0 }[t], hi = { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 }[t], q = Math.max(lo, Math.min(hi, Math.round(nz ? x * NORM[t] : x))); ({ 5120: () => dv.setInt8(o, q), 5121: () => dv.setUint8(o, q), 5122: () => dv.setInt16(o, q, true), 5123: () => dv.setUint16(o, q, true) })[t]();
      a.data[v * 3 + r] = nz ? q / NORM[t] : q;
    }
  };
  /** Shape the person: deltas { mesh: Float64Array of model-space metres per vertex } added to the raw positions (the
   * character designer's morphs, see tests/people_morphs.test.mjs); the body's outfit mask is applied again after. */
  function morph(deltas) {
    for (const [name, d] of Object.entries(deltas)) {
      const m = meshes[name]; if (!m) continue;
      const D = m.skin ? mul(W0(m.skin.joints[0]), m.skin.ibm.slice(0, 16)) : W0(m.ni), L = inv3([D[0], D[1], D[2], D[4], D[5], D[6], D[8], D[9], D[10]]), P = Float64Array.from(m.P0);
      for (let v = 0; v < m.count; v++) { const x = d[v * 3], y = d[v * 3 + 1], z = d[v * 3 + 2]; for (let r = 0; r < 3; r++) P[v * 3 + r] += L[r] * x + L[3 + r] * y + L[6 + r] * z; }
      m.P0 = P; m.P = { ...m.P, data: Float64Array.from(P) };
    }
    // as build.js: covered skin the shape pushed past its garment tucks back under it, measured at rest
    const body = meshes.body;
    if (body?.shrink) {
      body.follow = null; fit(body);
      const rest = pose(null, 0, true), geo = (n) => ({ P: rest[n], N: vnorm(rest[n], meshes[n].idx), index: meshes[n].idx });
      body.follow = tuckSkin(geo('body'), Object.keys(meshes).filter((k) => /^(suit|shirt|shoes|hat)/.test(k)).map(geo));
    }
    for (const m of Object.values(meshes)) if (m.shrink && m.skin) fit(m);
  }
  return { g, meshes, pose, clips: Object.keys(anims), duration, mask, morph };
}

/** Unit vertex normals from triangle winding. */
function vnorm(P, I) {
  const N = new Float64Array(P.length);
  for (let t = 0; t < I.length; t += 3) { const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3, u = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]], w = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]], n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]]; for (const o of [a, b, c]) for (let r = 0; r < 3; r++) N[o + r] += n[r]; }
  for (let i = 0; i < N.length; i += 3) { const l = Math.hypot(N[i], N[i + 1], N[i + 2]) || 1; N[i] /= l; N[i + 1] /= l; N[i + 2] /= l; }
  return N;
}
/** Inverse of a 3x3 column-major matrix [c0 c1 c2]. */
function inv3(a) {
  const [a0, a1, a2, b0, b1, b2, c0, c1, c2] = a, A = b1 * c2 - b2 * c1, B = -(a1 * c2 - a2 * c1), Cc = a1 * b2 - a2 * b1, det = a0 * A + b0 * B + c0 * Cc;
  return [A / det, B / det, Cc / det, -(b0 * c2 - b2 * c0) / det, (a0 * c2 - a2 * c0) / det, -(a0 * b2 - a2 * b0) / det, (b0 * c1 - b1 * c0) / det, -(a0 * c1 - a1 * c0) / det, (a0 * b1 - a1 * b0) / det];
}
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], crs = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** Triangles of one or more meshes in a pose: positions, vertex normals, vertex -> triangles, a spatial hash, and the
 * mesh each triangle came from. */
export function surface(names) {
  let off = 0; const P = [], I = [], of = [];
  for (const [name, p, idx] of names) { for (const x of p) P.push(x); for (const x of idx) I.push(x + off); for (let t = 0; t < idx.length; t++) of.push(name); off += p.length / 3; }
  const S = { pos: Float64Array.from(P), tri: Int32Array.from(I), of, vt: new Map(), grid: new Map() }, key = (x, y, z) => `${Math.floor(x / POKE.cell)},${Math.floor(y / POKE.cell)},${Math.floor(z / POKE.cell)}`;
  S.vn = new Float64Array(S.pos.length);
  for (let t = 0; t < S.tri.length; t += 3) {
    const n = triNormal(S, t, true);
    for (let e = 0; e < 3; e++) { const v = S.tri[t + e]; for (let r = 0; r < 3; r++) S.vn[v * 3 + r] += n[r]; if (!S.vt.has(v)) S.vt.set(v, []); S.vt.get(v).push(t); }
  }
  for (let v = 0; v < S.pos.length / 3; v++) { const k = key(S.pos[v * 3], S.pos[v * 3 + 1], S.pos[v * 3 + 2]); if (!S.grid.has(k)) S.grid.set(k, []); S.grid.get(k).push(v); }
  return S;
}
const vtx = (S, x) => [S.pos[x * 3], S.pos[x * 3 + 1], S.pos[x * 3 + 2]];
function triNormal(S, t, raw) { const a = vtx(S, S.tri[t]), n = crs(sub(vtx(S, S.tri[t + 1]), a), sub(vtx(S, S.tri[t + 2]), a)); if (raw) return n; const l = Math.hypot(...n) || 1; return n.map((x) => x / l); }
const unit = (S, v) => { const n = [S.vn[v * 3], S.vn[v * 3 + 1], S.vn[v * 3 + 2]], l = Math.hypot(...n) || 1; return n.map((x) => x / l); };

/** First triangle a segment from o along unit d (length len) meets (Moller-Trumbore), or null. */
function ray(S, o, d, len) {
  const tris = new Set(), steps = Math.max(1, Math.ceil(len / POKE.cell));
  for (let k = 0; k <= steps; k++) {
    const [i, j, l] = [0, 1, 2].map((r) => Math.floor((o[r] + d[r] * len * k / steps) / POKE.cell));
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) for (const v of S.grid.get(`${i + a},${j + b},${l + c}`) || []) for (const t of S.vt.get(v) || []) tris.add(t);
  }
  let best = null;
  for (const t of tris) {
    const A = vtx(S, S.tri[t]), e1 = sub(vtx(S, S.tri[t + 1]), A), e2 = sub(vtx(S, S.tri[t + 2]), A), h = crs(d, e2), a = dot(e1, h); if (Math.abs(a) < 1e-12) continue;
    const f = 1 / a, s = sub(o, A), u = f * dot(s, h); if (u < 0 || u > 1) continue; const q = crs(s, e1), v = f * dot(d, q); if (v < 0 || u + v > 1) continue;
    const tt = f * dot(e2, q); if (tt > 0 && tt < len && (!best || tt < best.t)) best = { t: tt, tri: t };
  }
  return best;
}

const layers = (m, src, targets, pos) => [[src, pos[src], m.meshes[src].idx], surface(targets.map((n) => [n, pos[n], m.meshes[n].idx]))];

/** What the target garments cover of the source mesh at rest (source without its mask): [{v, g}] with g the garment
 * hit, plus each garment's winding sign (+1 when its triangles face outward). */
export function claims(m, src, targets, o = {}) {
  const c = { ...POKE, ...o }, rest = m.pose(null, 0, true), [, S] = layers(m, src, targets, rest), sp = rest[src];
  const N = surface([[src, sp, m.meshes[src].idx]]);
  const bgrid = new Map(), ecnt = new Map();
  for (let t = 0; t < S.tri.length; t += 3) for (let e = 0; e < 3; e++) { const a = S.tri[t + e], b = S.tri[t + (e + 1) % 3], k = a < b ? a * 1e7 + b : b * 1e7 + a; ecnt.set(k, (ecnt.get(k) || 0) + 1); }
  const bk = (q) => q.map((x) => Math.floor(x / c.edge)).join(',');
  // openings per garment: skin is excused only near an opening of the garment that covers it
  // an opening tucked under another garment (a trouser waistband under a sweater) shows nothing: no excuse there
  const others = (x, g) => { const [i, j, k] = [0, 1, 2].map((r) => Math.floor(S.pos[x * 3 + r] / c.cell)); for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let d = -1; d <= 1; d++) for (const u of S.grid.get(`${i + a},${j + b},${k + d}`) || []) if (S.of[S.vt.get(u)[0]] !== g && Math.hypot(...sub(vtx(S, u), vtx(S, x))) < c.tucked) return true; return false; };
  for (const [k, n] of ecnt) if (n === 1) for (const x of [Math.floor(k / 1e7), k % 1e7]) { const g = S.of[S.vt.get(x)[0]]; if (others(x, g)) continue; const q = vtx(S, x), kk = g + '|' + bk(q); if (!bgrid.has(kk)) bgrid.set(kk, []); bgrid.get(kk).push(q); }
  const nearEdge = (x, g) => { const [i, j, k] = x.map((r) => Math.floor(r / c.edge)); for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let d = -1; d <= 1; d++) for (const q of bgrid.get(`${g}|${i + a},${j + b},${k + d}`) || []) if (Math.hypot(...sub(x, q)) < c.edge) return true; return false; };
  const hits = [];
  for (let v = 0; v < m.meshes[src].count; v++) {
    const n = unit(N, v), p = [sp[v * 3], sp[v * 3 + 1], sp[v * 3 + 2]], h = ray(S, sub(p, n.map((x) => x * c.back)), n, c.back + c.reach);
    if (h && !nearEdge(p, S.of[h.tri])) hits.push({ v, h, d: dot(triNormal(S, h.tri), n), off: h.t - c.back });
  }
  const vote = {}; for (const { h, d, off } of hits) if (Math.abs(off) < 0.015) vote[S.of[h.tri]] = (vote[S.of[h.tri]] || 0) + (d >= 0 ? 1 : -1);
  const sign = Object.fromEntries(targets.map((g) => [g, (vote[g] || 0) >= 0 ? 1 : -1]));
  return { list: hits.filter(({ h, d }) => d * sign[S.of[h.tri]] > c.cos).map(({ v, h }) => ({ v, g: S.of[h.tri] })), sign };
}

/** Points of `cl` (from claims) that stand out of the target garments in this pose: [{v, g, depth}]. */
export function pokes(m, src, targets, cl, pos, o = {}) {
  const c = { ...POKE, ...o }, [, S] = layers(m, src, targets, pos), sp = pos[src], N = surface([[src, sp, m.meshes[src].idx]]), out = [];
  for (const { v, g } of cl.list) {
    const n = unit(N, v), x = [sp[v * 3], sp[v * 3 + 1], sp[v * 3 + 2]], hin = ray(S, x, n.map((r) => -r), c.behind);
    if (!hin || dot(triNormal(S, hin.tri), n) * cl.sign[S.of[hin.tri]] < c.cos) continue;
    if (ray(S, x, n, c.front)) continue;
    out.push({ v, g, depth: hin.t });
  }
  return out;
}

/** Cloth meshes of a person, and the waist pairs [inner, outer] its garments' `layer` extras declare. */
export function clothOf(m) { return Object.keys(m.meshes).filter((k) => POKE.cloth.test(k)); }
export function layerPairs(m) {
  const L = clothOf(m).filter((k) => m.meshes[k].extras.layer != null), out = [];
  for (const a of L) for (const b of L) if (m.meshes[a].extras.layer < m.meshes[b].extras.layer) out.push([a, b]);
  return out;
}
