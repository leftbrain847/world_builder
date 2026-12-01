// Townsperson bodies: every packed person (full and phone .s set) keeps the whole body under its clothes (no void
// behind a loose collar, cuff or hem), and that covered skin stays under the cloth through the walk, run and idle clips.
// Reads the glTF files directly: quantized accessors, node animation sampled and skinned here (no Blender, no three).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const DIR = new URL('../public/street/people/', import.meta.url).pathname;
const manifest = JSON.parse(readFileSync(new URL('../public/street/manifest.json', import.meta.url), 'utf8'));
const CHECK = {
  minBodyVerts: 7300,           // the MakeHuman body is 13380 vertices; skin deep under clothing is decimated, never removed
  bands: 24,                    // split the standing body into this many height bands; every one must hold skin
  minPerBand: 5,
  minPartVerts: 20,             // body vertices that must follow each of these bones
  parts: { head: ['Head'], neck: ['Neck', 'Neck1'], lhand: ['LeftHand', 'LeftFingerBase', 'LeftHandFinger1', 'LThumb'], rhand: ['RightHand', 'RightFingerBase', 'RightHandFinger1', 'RThumb'],
    lfoot: ['LeftFoot', 'LeftToeBase'], rfoot: ['RightFoot', 'RightToeBase'], chest: ['Spine1'], hips: ['Hips', 'LHipJoint', 'RHipJoint'] },
  cloth: /^(suit|shirt|shoes)/, // garments skin can poke through (hats sit on hair)
  under: 0.03,                  // m: at rest, skin within this of a garment and behind it counts as covered
  pin: 0.015,                   // m: covered skin is pinned to the garment patch it sits under, when that patch is this close at rest
  tol: 0.003,                   // m: covered skin may stand out of its garment by at most this (about a cloth's thickness)
  maxPokes: 5,                  // per sampled frame, at most this many covered vertices past tol (single-vertex specks at
                                // tight folds; a full body without its outfit's masks has hundreds per frame)
  hardMax: 0.015,               // m: and none further out than this, ever
  clips: { walk: 6, run: 6, idle: 3 }, // frames sampled per clip
  cell: 0.03,                   // m: spatial hash cell for nearest-vertex search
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
    return { data: out, n, count: a.count };
  };
}
const mul = (A, B) => { const C = new Float64Array(16); for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { let s = 0; for (let k = 0; k < 4; k++) s += A[k * 4 + j] * B[i * 4 + k]; C[i * 4 + j] = s; } return C; };
function trs(t, r, s) {
  const [x, y, z, w] = r, [sx, sy, sz] = s;
  return Float64Array.from([(1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0, 2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
    2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0, ...t, 1]);
}

/** A packed person: meshes with skin data, and a pose(clip, t) that returns world-space positions per mesh. */
function load(file) {
  const g = JSON.parse(readFileSync(file, 'utf8')), bin = readFileSync(join(file, '..', g.buffers[0].uri)), read = reader(g, bin);
  const parent = []; g.nodes.forEach((nd, i) => (nd.children || []).forEach((c) => { parent[c] = i; }));
  const rest = g.nodes.map((nd) => ({ t: nd.translation || [0, 0, 0], r: nd.rotation || [0, 0, 0, 1], s: nd.scale || [1, 1, 1] }));
  const meshes = {};
  g.nodes.forEach((nd, ni) => {
    if (nd.mesh == null) return;
    const pr = g.meshes[nd.mesh].primitives[0], sk = nd.skin != null ? g.skins[nd.skin] : null;
    meshes[nd.name] = { ni, P: read(pr.attributes.POSITION), idx: read(pr.indices).data, skin: sk && { joints: sk.joints, ibm: read(sk.inverseBindMatrices).data, J: read(pr.attributes.JOINTS_0).data, W: read(pr.attributes.WEIGHTS_0).data } };
    const m = meshes[nd.name]; m.count = m.P.count;
    if (pr.attributes._SHRINK != null) m.shrink = { S: read(pr.attributes._SHRINK).data, N: read(pr.attributes.NORMAL).data, chans: String(nd.extras?.shrink_channels || '').split(','), scale: nd.extras?.shrink_scale || 0 };
    if (m.skin) { m.bone = new Array(m.count); for (let v = 0; v < m.count; v++) { let b = -1; for (let k = 0; k < 4; k++) if (m.skin.W[v * 4 + k] > b) { b = m.skin.W[v * 4 + k]; m.bone[v] = g.nodes[sk.joints[m.skin.J[v * 4 + k]]].name; } } }
  });
  // the shipped outfit's skin fit, as the game's fitBody applies it: max over worn garments, metres along the normal,
  // converted to the mesh's quantized units by the rest skinning transform's (uniform) scale
  for (const m of Object.values(meshes)) {
    if (!m.shrink || !m.skin) continue;
    const on = m.shrink.chans.map((c, i) => (meshes[c] ? i : -1)).filter((i) => i >= 0);
    const W0 = (i) => (parent[i] == null ? trs(rest[i].t, rest[i].r, rest[i].s) : mul(W0(parent[i]), trs(rest[i].t, rest[i].r, rest[i].s)));
    const D = mul(W0(m.skin.joints[0]), m.skin.ibm.slice(0, 16)), k = Math.hypot(D[0], D[1], D[2]);
    const P = Float64Array.from(m.P.data);
    for (let v = 0; v < m.count; v++) {
      let s = 0; for (const c of on) s = Math.max(s, m.shrink.S[v * 4 + c]); s *= m.shrink.scale / k;
      for (let r = 0; r < 3; r++) P[v * 3 + r] -= m.shrink.N[v * 3 + r] * s;
    }
    m.P = { ...m.P, data: P }; m.fitted = on.length; m.sunk = (v) => Math.max(0, ...on.map((c) => m.shrink.S[v * 4 + c])) * m.shrink.scale;
  }
  const anims = Object.fromEntries((g.animations || []).map((a) => [a.name, a.channels.map((c) => {
    const s = a.samplers[c.sampler]; return { node: c.target.node, path: c.target.path, t: read(s.input).data, v: read(s.output) };
  })]));
  function pose(clip, frac) {
    const L = rest.map((x) => ({ ...x }));
    if (clip) {
      const ch = anims[clip]; const dur = Math.max(...ch.map((c) => c.t[c.t.length - 1])); const time = frac * dur;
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
      const pos = new Float64Array(m.count * 3), P = m.P.data;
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
  return { g, meshes, pose, clips: Object.keys(anims) };
}

/** Garment surface for signed distance: triangles, their outward normals (by the triangle's own winding, agreed with
 * its neighbours through the vertex normals), and a spatial hash of vertices -> triangles. */
function surface(pos, idx) {
  const tri = idx, vt = new Map(), grid = new Map(), key = (x, y, z) => `${Math.floor(x / CHECK.cell)},${Math.floor(y / CHECK.cell)},${Math.floor(z / CHECK.cell)}`;
  const vn = new Float64Array(pos.length);
  for (let t = 0; t < tri.length; t += 3) {
    const [a, b, c] = [tri[t], tri[t + 1], tri[t + 2]];
    const e1 = [0, 1, 2].map((r) => pos[b * 3 + r] - pos[a * 3 + r]), e2 = [0, 1, 2].map((r) => pos[c * 3 + r] - pos[a * 3 + r]);
    const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    for (const v of [a, b, c]) { for (let r = 0; r < 3; r++) vn[v * 3 + r] += n[r]; if (!vt.has(v)) vt.set(v, []); vt.get(v).push(t); }
  }
  for (let v = 0; v < pos.length / 3; v++) { const k = key(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(v); }
  return { pos, tri, vt, grid, vn, key };
}
function closestOnTri(p, a, b, c) { // Ericson, Real-Time Collision Detection 5.1.5
  const sub = (u, v) => [u[0] - v[0], u[1] - v[1], u[2] - v[2]], dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2], add = (u, v, s) => [u[0] + v[0] * s, u[1] + v[1] * s, u[2] + v[2] * s];
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a), d1 = dot(ab, ap), d2 = dot(ac, ap); if (d1 <= 0 && d2 <= 0) return a;
  const bp = sub(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp); if (d3 >= 0 && d4 <= d3) return b;
  const vc = d1 * d4 - d3 * d2; if (vc <= 0 && d1 >= 0 && d3 <= 0) return add(a, ab, d1 / (d1 - d3));
  const cp = sub(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp); if (d6 >= 0 && d5 <= d6) return c;
  const vb = d5 * d2 - d1 * d6; if (vb <= 0 && d2 >= 0 && d6 <= 0) return add(a, ac, d2 / (d2 - d6));
  const va = d3 * d6 - d5 * d4; if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) return add(b, sub(c, b), (d4 - d3) / ((d4 - d3) + (d5 - d6)));
  const den = 1 / (va + vb + vc); return add(add(a, ab, vb * den), ac, vc * den);
}
/** Signed distance from p to a garment (positive = outside the cloth), or null if no garment is within reach. */
function signed(S, p) {
  const [i, j, k] = [0, 1, 2].map((r) => Math.floor(p[r] / CHECK.cell)); let best = null;
  for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) for (const v of S.grid.get(`${i + a},${j + b},${k + c}`) || []) for (const t of S.vt.get(v) || []) {
    const P = (x) => [S.pos[x * 3], S.pos[x * 3 + 1], S.pos[x * 3 + 2]], A = P(S.tri[t]), B = P(S.tri[t + 1]), C = P(S.tri[t + 2]);
    const q = closestOnTri(p, A, B, C), d = Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
    if (best && d >= best.d) continue;
    const n = [0, 1, 2].map((r) => S.vn[S.tri[t] * 3 + r] + S.vn[S.tri[t + 1] * 3 + r] + S.vn[S.tri[t + 2] * 3 + r]), l = Math.hypot(...n) || 1;
    best = { d, t, s: ((p[0] - q[0]) * n[0] + (p[1] - q[1]) * n[1] + (p[2] - q[2]) * n[2]) / l };
  }
  return best && best.d <= CHECK.under ? best : null;
}
/** Signed distance from p to a fixed patch of garment triangles (the patch a skin vertex sat under at rest). */
function signedPatch(S, p, tris) {
  let best = null;
  for (const t of tris) {
    const P = (x) => [S.pos[x * 3], S.pos[x * 3 + 1], S.pos[x * 3 + 2]], q = closestOnTri(p, P(S.tri[t]), P(S.tri[t + 1]), P(S.tri[t + 2])), d = Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
    if (best && d >= best.d) continue;
    const n = [0, 1, 2].map((r) => S.vn[S.tri[t] * 3 + r] + S.vn[S.tri[t + 1] * 3 + r] + S.vn[S.tri[t + 2] * 3 + r]), l = Math.hypot(...n) || 1;
    best = { d, s: ((p[0] - q[0]) * n[0] + (p[1] - q[1]) * n[1] + (p[2] - q[2]) * n[2]) / l };
  }
  return best;
}
function clothOf(m, pos) {
  const names = Object.keys(m.meshes).filter((k) => CHECK.cloth.test(k)); let off = 0; const P = [], I = [];
  for (const n of names) { const p = pos[n]; for (const x of p) P.push(x); for (const x of m.meshes[n].idx) I.push(x + off); off += p.length / 3; }
  return surface(Float64Array.from(P), Int32Array.from(I));
}

const seen = new Map(); // a phone .s set shares its full set's geometry; check that, then reuse the full set's result
function checkPerson(c) {
  const m = load(join(DIR, c, `${c}.gltf`)), body = m.meshes.body, issues = [];
  if (!body) return ['no body mesh'];
  if (Object.keys(m.meshes).some((k) => CHECK.cloth.test(k)) && !body.fitted) issues.push('no outfit shrink mask (_SHRINK) for the worn garments');
  if (body.count < CHECK.minBodyVerts) issues.push(`body has ${body.count} vertices`);
  // closed footwear is the one place skin may be cut away (nothing inside a shoe is seen): feet then count as present
  // when shoes cover them, and the height bands below the shoes' top are filled by the shoes
  const rest = m.pose(null, 0), bp = rest.body, shoes = rest.shoes;
  for (const [part, bones] of Object.entries(CHECK.parts)) {
    if (/foot/.test(part) && shoes) continue;
    const n = body.bone.filter((b) => bones.includes(b)).length; if (n < CHECK.minPartVerts) issues.push(`${part}: ${n} vertices`);
  }
  let lo = Infinity, hi = -Infinity, shoeTop = -Infinity;
  for (let v = 0; v < body.count; v++) { hi = Math.max(hi, bp[v * 3 + 1]); lo = Math.min(lo, bp[v * 3 + 1]); }
  if (shoes) for (let v = 0; v < shoes.length / 3; v++) { lo = Math.min(lo, shoes[v * 3 + 1]); shoeTop = Math.max(shoeTop, shoes[v * 3 + 1]); }
  const bands = new Array(CHECK.bands).fill(0); for (let v = 0; v < body.count; v++) bands[Math.min(CHECK.bands - 1, Math.floor((bp[v * 3 + 1] - lo) / (hi - lo) * CHECK.bands))]++;
  bands.forEach((n, b) => { if (n < CHECK.minPerBand && lo + (b + 1) / CHECK.bands * (hi - lo) > shoeTop) issues.push(`height band ${b + 1}/${CHECK.bands} has ${n} body vertices`); });
  // covered skin: within reach of a garment and behind it at rest
  // each covered vertex is pinned to the garment patch it sits under at rest (its nearest triangle and that triangle's
  // neighbours), so a swinging arm is never measured against the jacket's side it passes
  const S0 = clothOf(m, rest), covered = [], rs = new Map();
  for (let v = 0; v < body.count; v++) {
    if (!(body.sunk?.(v) > 0)) continue; // skin a worn garment's mask claims (a loose skirt claims no leg)
    const h = signed(S0, [bp[v * 3], bp[v * 3 + 1], bp[v * 3 + 2]]); if (!h || h.s > 0 || h.d > CHECK.pin) continue;
    const tris = new Set(); for (let e = 0; e < 3; e++) for (const t of S0.vt.get(S0.tri[h.t + e]) || []) tris.add(t);
    covered.push([v, [...tris]]); rs.set(v, h.s);
  }
  for (const [clip, n] of Object.entries(CHECK.clips)) {
    if (!m.clips.includes(clip)) { issues.push(`no ${clip} clip`); continue; }
    for (let f = 0; f < n; f++) {
      const pos = m.pose(clip, f / n), S = clothOf(m, pos), p = pos.body; let worst = 0, at = null, cnt = 0;
      for (const [v, tris] of covered) { const h = signedPatch(S, [p[v * 3], p[v * 3 + 1], p[v * 3 + 2]], tris); if (h && h.s > CHECK.tol) { cnt++; if (h.s > worst) { worst = h.s; at = `${body.bone[v]} sunk ${((body.sunk?.(v) || 0) * 1000).toFixed(1)}mm rest ${(rs.get(v) * 1000).toFixed(1)}mm`; } } }
      if (cnt > CHECK.maxPokes || worst > CHECK.hardMax) issues.push(`${clip} ${f}/${n}: ${cnt} covered skin vertices poke out (worst ${(worst * 1000).toFixed(1)} mm at ${at})`);
    }
  }
  return issues;
}

for (const c of manifest.people) {
  for (const set of ['', '.s']) {
    test(`${c}${set}: whole body under the clothes, and no skin poking through in walk, run or idle`, () => {
      if (set) { // the phone file must point at the same geometry as the full one (only its textures are smaller)
        const a = JSON.parse(readFileSync(join(DIR, c, `${c}.gltf`), 'utf8')), b = JSON.parse(readFileSync(join(DIR, c, `${c}.s.gltf`), 'utf8'));
        assert.deepEqual([b.buffers, b.accessors, b.meshes, b.nodes, b.skins], [a.buffers, a.accessors, a.meshes, a.nodes, a.skins], `${c}.s.gltf geometry differs from ${c}.gltf`);
      }
      if (!seen.has(c)) seen.set(c, checkPerson(c));
      const issues = seen.get(c);
      assert.equal(issues.length, 0, `${c}${set}: ${issues.length} problems: ${issues.slice(0, 6).join('; ')}`);
    });
  }
}
