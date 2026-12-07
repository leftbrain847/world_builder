// Gear: clothes and kit made over a rigged body, bound to its bones, for crowds of dressed figures on a phone.
//
// A kit describes each garment as data plus small functions (no three.js needed in the kit):
//   { slot, field(p, ctx), offset(p, n, ctx), coords?(p, ctx), rigid?: { bone, amount(p, ctx) }, cover?: margin }
//     field   signed: >= 0 inside the garment. The shell is clipped exactly on field = 0 (clean hems, not jagged faces).
//     offset  metres out along the skin's normal (cloth thickness, pads, a sole): offset(p, n, ctx, w), w(bones)
//             this vertex's skin weight on those bones (cut vertices too).
//     coords  [around, along, facing?] per vertex for the garment shader, stored as `gaux`: round a limb (an arc,
//             0 on its outside), along it, and facing > 0 on the half where `around` holds (an angle's wrap sits
//             on the other half, so bands round a limb and prints there are drawn only where facing > 0).
//     settle(q, ctx)  may move a finished cloth point q (Vector3, rest metres) in place, before smoothing (cloth spanning a hollow).
//     facing  true: gaux.z becomes the finished shell's rest normal z (which way the cloth faces: a torso's front and
//             back prints stay on their side; see garmentMaterial's print `facing`).
//     smooth  Laplacian passes over the shell, or { passes, mask(p, ctx) } (0..1 per vertex: a crotch bridged, not pinched).
//     edgeSeed(p, ctx)  which open-edge points `e` (the surface distance passed to offset and coords) is measured
//             from: a collar band and a pad that eases off at the neckline both follow the real hem, not a field.
//     loft    { from, to, sections, around, exp, sole, studs }: instead of a skin shell, a smooth closed loft round
//             the region along the from->to joints (a shoe: no toes), see loftShell.
//     rigid   lets part of a garment follow one bone more than the skin under it (pads ride the chest, not the arm).
//     cover   body skin deeper than this (field units) under an opaque garment is dropped from the body.
// ctx: { joints: { bone: Vector3 rest position }, along(p, a, b) -> { t, d }, around(p, a, b, ref) -> angle, ... }.
//
//   dequantizeSkinned(mesh, unit, offset)  positions in metres (float), inverse binds to match (quantized glTF)
//   readMorphSet(json, bin) / attachMorphs(geometry, set, meshName) / morphJoints(set, weights)
//                                         a sparse morph set packed against the shipped vertices (CPU baked by
//                                         characters.js bakeGeometry; joint moves for shapeBones)
//   garmentShell(geometry, garment, ctx)  one garment's skinned shell; mergeGeometries for one draw per figure
//   coverBody(geometry, garments, ctx)    the body's index without skin hidden under opaque garments
//   garmentMaterial(o)                    one shader for a figure's whole outfit: a colour per slot, bands (stripes),
//                                         a vertical stripe pattern, and prints (numbers, names) from a text atlas
//   textAtlas / blockGlyph                 canvas atlases for prints (system fonts, or the built-in block digits)
//   attachToBone(skinned, bone, object, restMatrix)  a rigid piece (a helmet) riding one bone
//   pickLod(distance, device)             which detail level a figure at this distance gets
import * as THREE from 'three';

export const GEAR = {
  /** Up to this many prints (a number is one print per digit, a name one) per outfit material. */
  maxPrints: 12,
  /** Slots per outfit material (each garment has one): colour, second colour, bands. */
  maxSlots: 8,
  /** Bands (stripes) per slot: [from, to] along the slot's `along` coordinate (gaux.y), a colour index. */
  maxBands: 4,
  /** Positions closer than this (m) are welded before a shell is built, so UV seams don't split its normals. */
  weld: 1e-4,
  /**
   * Detail levels and budgets for a crowd of dressed figures, per device. lod: distances (m) where a figure drops to the
   * next level; tris: the whole crowd's triangle budget; draws: its draw calls. A football field is 22 players and up
   * to 7 officials; tests/gear.test.mjs checks a full field fits.
   */
  budget: {
    phone: { lod: [6, 20], tris: 360000, draws: 150, figures: 29 },
    desktop: { lod: [18, 55], tris: 900000, draws: 220, figures: 29 },
  },
};

// ---- skinned assets -------------------------------------------------------------------------------------------------
/**
 * A quantized skinned glTF mesh (KHR_mesh_quantization: the quantization scale lives in the inverse bind matrices)
 * back to float positions in metres, the binds changed to match, so morphs, joint moves and gear offsets are all in
 * metres. unit/offset: metres = q * unit + offset, per axis (players.py writes them). Idempotent per geometry.
 */
export function dequantizeSkinned(mesh, unit = [1, 1, 1], offset = [0, 0, 0]) {
  const g = mesh.geometry;
  if (!g.userData.metres) {
    const p = g.attributes.position, out = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) { out[i * 3] = p.getX(i) * unit[0] + offset[0]; out[i * 3 + 1] = p.getY(i) * unit[1] + offset[1]; out[i * 3 + 2] = p.getZ(i) * unit[2] + offset[2]; }
    g.setAttribute('position', new THREE.BufferAttribute(out, 3));
    const n = g.attributes.normal;
    if (n && !(n.array instanceof Float32Array)) {
      const o = new Float32Array(n.count * 3); const v = new THREE.Vector3();
      for (let i = 0; i < n.count; i++) { v.set(n.getX(i) / unit[0], n.getY(i) / unit[1], n.getZ(i) / unit[2]).normalize(); o[i * 3] = v.x; o[i * 3 + 1] = v.y; o[i * 3 + 2] = v.z; }
      g.setAttribute('normal', new THREE.BufferAttribute(o, 3));
    }
    g.computeBoundingBox(); g.computeBoundingSphere();
    g.userData.metres = true;
  }
  const s = mesh.skeleton;
  if (s && !s.userData?.metres) {
    // B_old * q = B_new * p with p = S q + T  ->  B_new = B_old * (S^-1 T^-1)
    const fix = new THREE.Matrix4().makeScale(unit[0], unit[1], unit[2]).premultiply(new THREE.Matrix4().makeTranslation(offset[0], offset[1], offset[2])).invert();
    for (const m of s.boneInverses) m.multiply(fix);
    s.userData = { ...(s.userData || {}), metres: true };
  }
  return mesh;
}

/** A packed sparse morph set (players.py pack_morphs): { targets, joints, meshes: { name: { count, unit, offset, targets: Map } } }. */
export function readMorphSet(json, bin) {
  const buf = bin instanceof ArrayBuffer ? bin : bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength);
  const meshes = {};
  for (const [name, m] of Object.entries(json.meshes)) {
    const targets = new Map();
    json.targets.forEach((t, k) => {
      const e = m.targets[k]; if (!e) return;
      const idx = new Uint16Array(buf, e.idx, e.n), q = new Int8Array(buf, e.d, e.n * 3), d = new Float32Array(e.n * 3);
      for (let i = 0; i < d.length; i++) d[i] = (q[i] / 127) * e.scale; // metres
      targets.set(t, { idx, d });
    });
    meshes[name] = { count: m.count, unit: m.unit, offset: m.offset, targets };
  }
  return { targets: json.targets, joints: json.joints || {}, meshes };
}

/** Put a morph set's targets on a (dequantized) geometry as userData.sparseMorphs; characters.js bakes them. */
export function attachMorphs(geometry, set, meshName) {
  const m = set.meshes[meshName]; if (!m) return false;
  if (geometry.attributes.position.count !== m.count) throw new Error(`morph set for ${meshName}: ${m.count} vertices, the geometry has ${geometry.attributes.position.count}`);
  geometry.userData.sparseMorphs = { rest: Float32Array.from(geometry.attributes.position.array), targets: m.targets };
  return true;
}

/** Joint moves (Map bone -> Vector3, metres in the model's rest space) for morph weights (Map target -> weight). */
export function morphJoints(set, weights) {
  const out = new Map();
  for (const [t, w] of weights) {
    const j = set.joints[t]; if (!j || !w) continue;
    for (const [b, v] of Object.entries(j)) { const o = out.get(b) || out.set(b, new THREE.Vector3()).get(b); o.x += w * v[0]; o.y += w * v[1]; o.z += w * v[2]; }
  }
  return out;
}

/** Rest joint positions (metres, model space) of a skinned mesh's skeleton: { bone name: Vector3 }. */
export function restJoints(mesh) {
  const out = {}, s = mesh.skeleton, m = new THREE.Matrix4();
  s.bones.forEach((b, i) => { m.copy(s.boneInverses[i]).invert(); out[b.name] = new THREE.Vector3().setFromMatrixPosition(m); });
  return out;
}

const GET = ['getX', 'getY', 'getZ', 'getW'];
/** Component k of item i of an attribute (normalized values decoded). */
export const comp = (a, i, k) => a[GET[k]](i);

// ---- the context a garment's functions get ---------------------------------------------------------------------------
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3();
/**
 * Helpers over a body's rest joints. along(p, a, b): t = how far p lies from joint a toward joint b (0..1 at the
 * joints) and d = its distance from that line. around(p, a, b): the angle (radians, -pi..pi) of p round the a->b axis,
 * 0 toward `ref` (a direction; default the body's outside, +x for a left limb). side(name): +1 for Left*, -1 for Right*.
 */
export function gearContext(joints, extra = {}) {
  const J = (n) => { const v = joints[n]; if (!v) throw new Error(`no joint ${n}`); return v; };
  return {
    joints, j: J,
    along(p, a, b) {
      const A = J(a), B = J(b); _a.subVectors(B, A); const L2 = _a.lengthSq() || 1; _b.set(p.x - A.x, p.y - A.y, p.z - A.z);
      const t = _b.dot(_a) / L2; _c.copy(_a).multiplyScalar(t); return { t, d: _b.distanceTo(_c) };
    },
    around(p, a, b, ref = [1, 0, 0]) {
      const A = J(a), B = J(b); const ax = _a.subVectors(B, A).normalize(); _b.set(p.x - A.x, p.y - A.y, p.z - A.z);
      _b.addScaledVector(ax, -_b.dot(ax));
      const r = _c.set(ref[0], ref[1], ref[2]); r.addScaledVector(ax, -r.dot(ax)).normalize();
      const s = new THREE.Vector3().crossVectors(r, _b).dot(ax);
      return Math.atan2(s, r.dot(_b));
    },
    side: (n) => (/^(Left|L[A-Z])/.test(n) ? 1 : -1),
    ...extra,
  };
}

/** ctx plus w(i, bones): vertex i's total skin weight on the named bones (boneIndex: name -> skeleton index). */
export function withWeights(ctx, geometry, boneIndex) {
  const si = geometry.attributes.skinIndex, sw = geometry.attributes.skinWeight, cache = new Map();
  const ids = (bones) => { const k = bones.join(); let s = cache.get(k); if (!s) { s = new Set(bones.map((b) => boneIndex[b]).filter((x) => x !== undefined)); cache.set(k, s); } return s; };
  return { ...ctx, w(i, bones) { const s = ids(bones); let t = 0; for (let k = 0; k < 4; k++) if (s.has(comp(si, i, k))) t += comp(sw, i, k); return t; } };
}

// ---- welding ---------------------------------------------------------------------------------------------------------
/** Map every vertex to one representative per position (UV seams duplicate vertices). -> Int32Array rep. */
export function weldMap(geometry, eps = GEAR.weld) {
  const p = geometry.attributes.position, rep = new Int32Array(p.count), seen = new Map(), k = 1 / eps;
  for (let i = 0; i < p.count; i++) {
    const key = `${Math.round(p.getX(i) * k)},${Math.round(p.getY(i) * k)},${Math.round(p.getZ(i) * k)}`;
    const r = seen.get(key); if (r === undefined) { seen.set(key, i); rep[i] = i; } else rep[i] = r;
  }
  return rep;
}

// ---- shells ----------------------------------------------------------------------------------------------------------
function skinOf(geo, i, out) {
  const si = geo.attributes.skinIndex, sw = geo.attributes.skinWeight;
  for (let k = 0; k < 4; k++) { const w = comp(sw, i, k); if (w > 0) out.set(comp(si, i, k), (out.get(comp(si, i, k)) || 0) + w); }
  return out;
}
function top4(m) {
  const e = [...m].filter(([, w]) => w > 0).sort((a, b) => b[1] - a[1]).slice(0, 4); const s = e.reduce((a, [, w]) => a + w, 0) || 1;
  const idx = [0, 0, 0, 0], w = [0, 0, 0, 0]; e.forEach(([b, x], k) => { idx[k] = b; w[k] = x / s; }); return [idx, w];
}

/**
 * One garment's shell over a skinned body geometry (metres, see dequantizeSkinned): the skin where garment.field >= 0,
 * clipped exactly at 0, pushed out by garment.offset along the (welded, smooth) normal, with the body's bone weights
 * (blended toward garment.rigid.bone by rigid.amount). Attributes: position, normal, skinIndex, skinWeight, gslot (the
 * garment's slot), gaux (garment.coords), gpos (the skin point under it, for prints). ctx: gearContext(restJoints(body)).
 */
export function garmentShell(geometry, garment, ctx, o = {}) {
  const P = geometry.attributes.position, N = geometry.attributes.normal, rep = o.weld || weldMap(geometry);
  const index = geometry.index ? geometry.index.array : Array.from({ length: P.count }, (_, i) => i);
  const boneIndex = o.boneIndex || {};
  ctx = withWeights(ctx, geometry, boneIndex);
  // smooth normals over the welded mesh
  const nrm = new Float32Array(P.count * 3);
  for (let i = 0; i < P.count; i++) { const r = rep[i] * 3; nrm[r] += N.getX(i); nrm[r + 1] += N.getY(i); nrm[r + 2] += N.getZ(i); }
  const p = new THREE.Vector3(), n = new THREE.Vector3();
  const fieldOf = new Float32Array(P.count).fill(NaN);
  const field = (i) => { const r = rep[i]; if (Number.isNaN(fieldOf[r])) { p.fromBufferAttribute(P, r); fieldOf[r] = garment.field(p, ctx, r); } return fieldOf[r]; };
  // output vertices: one per welded input vertex inside, one per cut edge
  const V = []; const id = new Map();
  const vert = (key, make) => { let k = id.get(key); if (k === undefined) { k = V.length; V.push(make()); id.set(key, k); } return k; };
  const own = (i) => vert(`v${rep[i]}`, () => {
    const r = rep[i]; return { p: new THREE.Vector3().fromBufferAttribute(P, r), n: new THREE.Vector3(nrm[r * 3], nrm[r * 3 + 1], nrm[r * 3 + 2]).normalize(), s: skinOf(geometry, r, new Map()) };
  });
  const cut = (i, j) => {
    const a = rep[i], b = rep[j], key = a < b ? `e${a},${b}` : `e${b},${a}`;
    return vert(key, () => {
      const fa = field(a), fb = field(b), t = fa / (fa - fb);
      const pa = new THREE.Vector3().fromBufferAttribute(P, a), pb = new THREE.Vector3().fromBufferAttribute(P, b);
      const na = new THREE.Vector3(nrm[a * 3], nrm[a * 3 + 1], nrm[a * 3 + 2]), nb = new THREE.Vector3(nrm[b * 3], nrm[b * 3 + 1], nrm[b * 3 + 2]);
      const s = new Map(); for (const [k, w] of skinOf(geometry, a, new Map())) s.set(k, w * (1 - t)); for (const [k, w] of skinOf(geometry, b, new Map())) s.set(k, (s.get(k) || 0) + w * t);
      return { p: pa.lerp(pb, t), n: na.lerp(nb, t).normalize(), s };
    });
  };
  const tris = [];
  for (let f = 0; f < index.length; f += 3) {
    const vs = [index[f], index[f + 1], index[f + 2]], fs = vs.map(field);
    const inside = fs.map((x) => x >= 0);
    if (!inside[0] && !inside[1] && !inside[2]) continue;
    if (inside[0] && inside[1] && inside[2]) { tris.push(vs.map(own)); continue; }
    // clip the triangle against field >= 0 (Sutherland-Hodgman on three edges)
    const poly = [];
    for (let k = 0; k < 3; k++) {
      const a = vs[k], b = vs[(k + 1) % 3], ia = inside[k], ib = inside[(k + 1) % 3];
      if (ia) poly.push(own(a));
      if (ia !== ib) poly.push(cut(a, b));
    }
    for (let k = 1; k + 1 < poly.length; k++) tris.push([poly[0], poly[k], poly[k + 1]]);
  }
  const edge = edgeDistance(V.map((v) => v.p), tris, garment.edgeSeed ? (k) => garment.edgeSeed(V[k].p, ctx) : null);
  // attributes
  const n_ = V.length, pos = new Float32Array(n_ * 3), nor = new Float32Array(n_ * 3), si = new Uint16Array(n_ * 4), sw = new Float32Array(n_ * 4);
  const gpos = new Float32Array(n_ * 3), gaux = new Float32Array(n_ * 3), gslot = new Float32Array(n_).fill(garment.slot ?? 0);
  const rb = garment.rigid ? boneIndex[garment.rigid.bone] : undefined;
  V.forEach((v, k) => {
    const vw = (bones) => { let t = 0; for (const b of bones) { const k = boneIndex[b]; if (k !== undefined) t += v.s.get(k) || 0; } return t; };
    const off = garment.offset ? garment.offset(v.p, v.n, ctx, vw, edge[k]) : 0;
    pos[k * 3] = v.p.x + v.n.x * off; pos[k * 3 + 1] = v.p.y + v.n.y * off; pos[k * 3 + 2] = v.p.z + v.n.z * off;
    if (garment.settle) { const q = new THREE.Vector3(pos[k * 3], pos[k * 3 + 1], pos[k * 3 + 2]); garment.settle(q, ctx); pos[k * 3] = q.x; pos[k * 3 + 1] = q.y; pos[k * 3 + 2] = q.z; }
    { const c = garment.coords ? garment.coords(v.p, ctx, edge[k]) : [0, 0]; gaux[k * 3] = c[0]; gaux[k * 3 + 1] = c[1]; gaux[k * 3 + 2] = c[2] ?? 1; }
    let s = v.s;
    if (rb !== undefined) { const a = Math.max(0, Math.min(1, garment.rigid.amount(v.p, ctx))); if (a > 0) { s = new Map([...s].map(([b, w]) => [b, w * (1 - a)])); s.set(rb, (s.get(rb) || 0) + a); } }
    const [ix, w] = top4(s); for (let q = 0; q < 4; q++) { si[k * 4 + q] = ix[q]; sw[k * 4 + q] = w[q]; }
  });
  if (garment.smooth) {
    const sm = typeof garment.smooth === 'number' ? { passes: garment.smooth } : garment.smooth;
    smoothShell(pos, tris, sm.passes, 0.5, sm.mask ? V.map((v) => Math.max(0, Math.min(1, sm.mask(v.p, ctx)))) : null);
  }
  gpos.set(pos); // prints sit on the final cloth
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4)); g.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
  g.setAttribute('gpos', new THREE.BufferAttribute(gpos, 3)); g.setAttribute('gaux', new THREE.BufferAttribute(gaux, 3)); g.setAttribute('gslot', new THREE.BufferAttribute(gslot, 1));
  const idx = new (n_ > 65535 ? Uint32Array : Uint16Array)(tris.length * 3); tris.forEach((t, k) => idx.set(t, k * 3));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeVertexNormals(); // the shell's own smooth normals (it is welded)
  if (garment.flip) { for (let k = 0; k < idx.length; k += 3) { const t = idx[k + 1]; idx[k + 1] = idx[k + 2]; idx[k + 2] = t; } g.computeVertexNormals(); }
  if (garment.facing) { const nn = g.attributes.normal; for (let k = 0; k < n_; k++) gaux[k * 3 + 2] = nn.getZ(k); }
  g.userData.garment = garment.name || `slot${garment.slot}`;
  return g;
}

/**
 * Distance (m, along the surface's edges) from each vertex to the shell's open edge (a hem), or to the open-edge
 * vertices `seed(k)` accepts. Dijkstra over the triangle edges. -> Float32Array (Infinity where unreachable).
 */
export function edgeDistance(points, tris, seed = null) {
  const n = points.length, nb = Array.from({ length: n }, () => []), edges = new Map();
  for (const [a, b, c] of tris) for (const [x, y] of [[a, b], [b, c], [c, a]]) { const e = x < y ? `${x},${y}` : `${y},${x}`; const m = edges.get(e); if (m) m.n++; else { edges.set(e, { x, y, n: 1 }); const d = points[x].distanceTo(points[y]); nb[x].push([y, d]); nb[y].push([x, d]); } }
  const dist = new Float32Array(n).fill(Infinity), heap = [];
  const push = (d, i) => { heap.push([d, i]); let k = heap.length - 1; while (k > 0) { const pk = (k - 1) >> 1; if (heap[pk][0] <= heap[k][0]) break; [heap[pk], heap[k]] = [heap[k], heap[pk]]; k = pk; } };
  const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let k = 0; for (;;) { const l = 2 * k + 1, r = l + 1; let m = k; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === k) break; [heap[m], heap[k]] = [heap[k], heap[m]]; k = m; } } return top; };
  for (const { x, y, n: c } of edges.values()) if (c === 1) for (const v of [x, y]) if (dist[v] && (!seed || seed(v))) { dist[v] = 0; push(0, v); }
  while (heap.length) { const [d, i] = pop(); if (d > dist[i]) continue; for (const [j, w] of nb[i]) if (d + w < dist[j]) { dist[j] = d + w; push(d + w, j); } }
  return dist;
}

/** Taubin smoothing of a shell's positions in place (`passes` times, each vertex by weight[k] if given; no shrinking), its open edge held still. */
export function smoothShell(pos, tris, passes = 1, k = 0.5, weight = null) {
  const n = pos.length / 3, nb = Array.from({ length: n }, () => new Set()), edges = new Map();
  for (const [a, b, c] of tris) for (const [x, y] of [[a, b], [b, c], [c, a]]) { nb[x].add(y); nb[y].add(x); const e = x < y ? `${x},${y}` : `${y},${x}`; edges.set(e, (edges.get(e) || 0) + 1); }
  const fixed = new Uint8Array(n); for (const [e, c] of edges) if (c === 1) for (const v of e.split(',')) fixed[+v] = 1;
  const tmp = new Float32Array(pos.length);
  for (let p = 0; p < 2 * passes; p++) { // Taubin: a smoothing step, then an inflating one, so the surface doesn't shrink
    const kk0 = p % 2 ? -1.04 * k : k;
    tmp.set(pos);
    for (let i = 0; i < n; i++) {
      if (fixed[i] || !nb[i].size) continue; const kk = kk0 * (weight ? weight[i] : 1); if (!kk) continue;
      let x = 0, y = 0, z = 0; for (const j of nb[i]) { x += tmp[j * 3]; y += tmp[j * 3 + 1]; z += tmp[j * 3 + 2]; } const m = nb[i].size;
      pos[i * 3] += kk * (x / m - tmp[i * 3]); pos[i * 3 + 1] += kk * (y / m - tmp[i * 3 + 1]); pos[i * 3 + 2] += kk * (z / m - tmp[i * 3 + 2]);
    }
  }
  return pos;
}

/**
 * A smooth closed loft round a body region instead of a skin shell (a shoe: the region's toes vanish into one upper).
 * garment.loft: { from, to: joints giving the long axis (projected flat), sections (along), around (round), exp
 * (cross-section superellipse exponent: 2 an ellipse, higher squarer), thick (m over the skin), min: [half width,
 * half height] (m) every section keeps (a toe box), sole: { y, thick } (a
 * flat sole under the lowest skin, m), studs: [[along 0..1, across -1..1], ...] with studSize [radius, height] }.
 * Each section fits the region's extent (across, up) in a band along the axis; weights come from the nearest skin.
 * The same attributes as garmentShell; gaux = [round angle (0 on top, -pi..pi), height over the sole (m), 1 inside
 * `window` (fractions along: where laces go) else -1].
 */
export function loftShell(geometry, garment, ctx, o = {}) {
  const L = garment.loft, P = geometry.attributes.position, boneIndex = o.boneIndex || {};
  ctx = withWeights(ctx, geometry, boneIndex);
  const p = new THREE.Vector3(), region = [];
  for (let i = 0; i < P.count; i++) { p.fromBufferAttribute(P, i); if (garment.field(p, ctx, i) >= 0) region.push(i); }
  const out = [];
  if (!region.length) return emptyShell();
  // one loft per side when the region spans both (two feet): split by the sign of x
  for (const side of [1, -1]) {
    const ids = region.filter((i) => Math.sign(P.getX(i) || 1) === side); if (ids.length < 8) continue;
    const from = ctx.j(typeof L.from === 'function' ? L.from(side) : L.from), to = ctx.j(typeof L.to === 'function' ? L.to(side) : L.to);
    const d = new THREE.Vector3(to.x - from.x, 0, to.z - from.z).normalize(), up = new THREE.Vector3(0, 1, 0), ac = new THREE.Vector3().crossVectors(up, d);
    const pts = ids.map((i) => { p.fromBufferAttribute(P, i); return { i, a: p.dot(d), x: p.dot(ac), y: p.y }; });
    let a0 = Infinity, a1 = -Infinity, ylo = Infinity; for (const q of pts) { a0 = Math.min(a0, q.a); a1 = Math.max(a1, q.a); ylo = Math.min(ylo, q.y); }
    const NS = L.sections || 14, NA = L.around || 18, band = (a1 - a0) / NS, ex = L.exp || 2.6, th = L.thick ?? 0.008;
    const sec = [];
    for (let k = 0; k <= NS; k++) {
      const a = a0 + (a1 - a0) * (k / NS); let xl = Infinity, xh = -Infinity, yl = Infinity, yh = -Infinity;
      for (const q of pts) if (Math.abs(q.a - a) <= band * 0.9) { xl = Math.min(xl, q.x); xh = Math.max(xh, q.x); yl = Math.min(yl, q.y); yh = Math.max(yh, q.y); }
      if (!Number.isFinite(xl)) { const prev = sec[sec.length - 1]; sec.push(prev ? { ...prev, a } : null); continue; }
      sec.push({ a, cx: (xl + xh) / 2, cy: (yl + yh) / 2, wx: (xh - xl) / 2 + th, wy: (yh - yl) / 2 + th });
    }
    for (let k = 0; k <= NS; k++) if (!sec[k]) sec[k] = sec.find(Boolean);
    // smooth the sections along the axis (no lumps from the toes)
    for (let pass = 0; pass < 2; pass++) for (let k = 1; k < NS; k++) for (const f of ['cx', 'cy', 'wx', 'wy']) sec[k][f] = (sec[k - 1][f] + 2 * sec[k][f] + sec[k + 1][f]) / 4;
    // a toe box, not a wedge: every section at least min[0] wide and min[1] tall (half sizes), standing on the sole
    const [mw, mh] = L.min || [0, 0];
    for (const S of sec) { if (S.wx < mw) S.wx = mw; if (S.wy < mh) { const bottom = S.cy - S.wy; S.wy = mh; S.cy = bottom + mh; } }
    const soleY = ylo - (L.sole?.thick ?? 0.012);
    const verts = [], tris = [];
    const at = (s, t) => { // s: section index (float ok), t: angle 0..2pi (0 on top)
      const k = Math.min(NS, Math.max(0, s)), k0 = Math.floor(k), k1 = Math.min(NS, k0 + 1), f = k - k0, A = sec[k0], B = sec[k1];
      const S = { a: A.a + (B.a - A.a) * f, cx: A.cx + (B.cx - A.cx) * f, cy: A.cy + (B.cy - A.cy) * f, wx: A.wx + (B.wx - A.wx) * f, wy: A.wy + (B.wy - A.wy) * f };
      // the ends close round: taper the last sections
      const e = s < 0.5 ? 0.82 : s > NS - 0.5 ? 0.72 : s > NS - 1.5 ? 0.93 : 1; // rounded heel and toe
      const c = Math.cos(t), sn = Math.sin(t), sg = (v) => Math.sign(v) * Math.abs(v) ** (2 / ex);
      let y = S.cy + S.wy * sg(c) * e, x = S.cx + S.wx * sg(sn) * e;
      if (c < 0) y = Math.max(soleY, Math.min(y, S.cy + (soleY - S.cy) * Math.abs(sg(c)) ** 0.35)); // flat underneath
      return new THREE.Vector3().addScaledVector(d, S.a + (e < 1 ? 0 : 0)).addScaledVector(ac, x).setY(y);
    };
    const ring = [];
    const win = L.window || [0, 1], auxOf = (q, t, f) => [((t + Math.PI) % (2 * Math.PI)) - Math.PI, q.y - soleY, f >= win[0] && f <= win[1] ? 1 : -1];
    for (let k = 0; k <= NS; k++) { const r = []; for (let m = 0; m < NA; m++) { r.push(verts.length); const t = (m / NA) * Math.PI * 2, q = at(k, t); verts.push({ p: q, aux: auxOf(q, t, k / NS) }); } ring.push(r); }
    for (let k = 0; k < NS; k++) for (let m = 0; m < NA; m++) { const a = ring[k][m], b = ring[k][(m + 1) % NA], c = ring[k + 1][m], e = ring[k + 1][(m + 1) % NA]; tris.push([a, b, c], [b, e, c]); }
    for (const [k, rev] of [[0, true], [NS, false]]) { const c0 = verts.length; const ctr = new THREE.Vector3(); ring[k].forEach((v) => ctr.add(verts[v].p)); ctr.divideScalar(NA); verts.push({ p: ctr, aux: auxOf(ctr, 0, k / NS) }); for (let m = 0; m < NA; m++) tris.push(rev ? [c0, ring[k][(m + 1) % NA], ring[k][m]] : [c0, ring[k][m], ring[k][(m + 1) % NA]]); }
    // studs: small cones under the sole
    const [sr, sh] = L.studSize || [0.007, 0.012];
    for (const [fa, fx] of L.studs || []) {
      const k = fa * NS, S = sec[Math.round(k)], base = new THREE.Vector3().addScaledVector(d, a0 + (a1 - a0) * fa).addScaledVector(ac, S.cx + fx * S.wx * 0.6).setY(soleY);
      const b0 = verts.length; for (let m = 0; m < 6; m++) { const t = (m / 6) * Math.PI * 2; verts.push({ p: base.clone().addScaledVector(d, Math.cos(t) * sr).addScaledVector(ac, Math.sin(t) * sr).setY(soleY + 0.001), aux: [Math.PI, -1, -1] }); }
      const tip = verts.length; verts.push({ p: base.clone().setY(soleY - sh), aux: [Math.PI, -1, -1] });
      for (let m = 0; m < 6; m++) tris.push([b0 + m, b0 + ((m + 1) % 6), tip]);
    }
    // weights from the nearest region skin
    const near = (q) => { let best = -1, bd = Infinity; for (const r of pts) { p.fromBufferAttribute(P, r.i); const dd = p.distanceToSquared(q); if (dd < bd) { bd = dd; best = r.i; } } return best; };
    out.push({ verts: verts.map((v) => ({ ...v, s: skinOf(geometry, near(v.p), new Map()) })), tris });
  }
  // into one geometry
  const V = out.flatMap((x) => x.verts); let base = 0; const T = [];
  for (const x of out) { for (const t of x.tris) T.push(t.map((i) => i + base)); base += x.verts.length; }
  const n = V.length, pos = new Float32Array(n * 3), si = new Uint16Array(n * 4), sw = new Float32Array(n * 4), gaux = new Float32Array(n * 3);
  V.forEach((v, k) => { pos.set([v.p.x, v.p.y, v.p.z], k * 3); gaux.set([v.aux[0], v.aux[1], v.aux[2] ?? 1], k * 3); const [ix, w] = top4(v.s); si.set(ix, k * 4); sw.set(w, k * 4); });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4)); g.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
  g.setAttribute('gpos', new THREE.BufferAttribute(pos.slice(), 3)); g.setAttribute('gaux', new THREE.BufferAttribute(gaux, 3)); g.setAttribute('gslot', new THREE.BufferAttribute(new Float32Array(n).fill(garment.slot ?? 0), 1));
  g.setIndex(new THREE.BufferAttribute(new (n > 65535 ? Uint32Array : Uint16Array)(T.flat()), 1));
  g.computeVertexNormals(); g.userData.garment = garment.name || `slot${garment.slot}`;
  return g;
}
function emptyShell() {
  const g = new THREE.BufferGeometry();
  for (const [n, k, C] of [['position', 3, Float32Array], ['skinIndex', 4, Uint16Array], ['skinWeight', 4, Float32Array], ['gpos', 3, Float32Array], ['gaux', 3, Float32Array], ['gslot', 1, Float32Array]]) g.setAttribute(n, new THREE.BufferAttribute(new C(0), k));
  g.setIndex(new THREE.BufferAttribute(new Uint16Array(0), 1)); return g;
}

/**
 * The body's extent by height (m, rest): for each 2 cm band, the min/max x and z of the skin, leaving out vertices on
 * `exclude` bones (arms). -> { at(y) -> { x0, x1, z0, z1 }, envelope(key, y0, y1) -> f(y) }: envelope is the upper
 * concave hull of that extent over [y0, y1] (key 'x1' widest left, 'x0', 'z1' front, 'z0' back; the lows negated), so a
 * cloth hung on it drapes flat over a belly instead of printing it.
 */
export function bodyProfile(geometry, boneIndex, exclude = [], step = 0.02) {
  const P = geometry.attributes.position, wctx = withWeights({}, geometry, boneIndex), bins = new Map();
  for (let i = 0; i < P.count; i++) {
    if (exclude.length && wctx.w(i, exclude) > 0.3) continue;
    const y = P.getY(i), k = Math.round(y / step); let b = bins.get(k); if (!b) bins.set(k, b = { x0: Infinity, x1: -Infinity, z0: Infinity, z1: -Infinity });
    b.x0 = Math.min(b.x0, P.getX(i)); b.x1 = Math.max(b.x1, P.getX(i)); b.z0 = Math.min(b.z0, P.getZ(i)); b.z1 = Math.max(b.z1, P.getZ(i));
  }
  const ks = [...bins.keys()].sort((a, b) => a - b);
  const at = (y) => { const k = Math.round(y / step); return bins.get(k) || bins.get(ks.reduce((a, b) => (Math.abs(b - k) < Math.abs(a - k) ? b : a))); };
  const envelope = (key, y0, y1) => {
    const sg = key.endsWith('0') ? -1 : 1, pts = [];
    for (const k of ks) { const y = k * step; if (y >= y0 - 1e-9 && y <= y1 + 1e-9) pts.push([y, sg * bins.get(k)[key]]); }
    const hull = []; // upper hull (monotone chain)
    for (const q of pts) { while (hull.length >= 2) { const [a, b] = [hull[hull.length - 2], hull[hull.length - 1]]; if ((b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0]) >= 0) hull.pop(); else break; } hull.push(q); }
    return (y) => {
      if (!hull.length) return 0; if (y <= hull[0][0]) return sg * hull[0][1]; if (y >= hull[hull.length - 1][0]) return sg * hull[hull.length - 1][1];
      for (let k = 1; k < hull.length; k++) if (y <= hull[k][0]) { const t = (y - hull[k - 1][0]) / (hull[k][0] - hull[k - 1][0]); return sg * (hull[k - 1][1] + (hull[k][1] - hull[k - 1][1]) * t); }
      return 0;
    };
  };
  return { at, envelope };
}

/**
 * Shells that meet along a seam (a jersey and its sleeves are cut on the same edges, so their seam vertices coincide)
 * get one averaged normal there, so the seam shades as one cloth instead of a crease. In place.
 */
export function shareSeamNormals(geo, eps = GEAR.weld) {
  const P = geo.attributes.position, N = geo.attributes.normal; if (!N) return geo;
  const groups = new Map(), key = (i) => `${Math.round(P.getX(i) / eps)},${Math.round(P.getY(i) / eps)},${Math.round(P.getZ(i) / eps)}`;
  for (let i = 0; i < P.count; i++) { const k = key(i); const g = groups.get(k); if (g) g.push(i); else groups.set(k, [i]); }
  for (const g of groups.values()) {
    if (g.length < 2) continue; let x = 0, y = 0, z = 0;
    for (const i of g) { x += N.getX(i); y += N.getY(i); z += N.getZ(i); }
    const l = Math.hypot(x, y, z) || 1; for (const i of g) N.setXYZ(i, x / l, y / l, z / l);
  }
  N.needsUpdate = true; return geo;
}

/** Open-edge vertices of each shell in a merged geometry, by garment name. */
function openVertices(out, geos) {
  const res = new Map(); let io = 0; const I = out.index.array;
  for (const g of geos) {
    const n = g.index.count, edges = new Map();
    for (let f = io; f < io + n; f += 3) for (const [a, b] of [[I[f], I[f + 1]], [I[f + 1], I[f + 2]], [I[f + 2], I[f]]]) { const k = a < b ? a * 4194304 + b : b * 4194304 + a; edges.set(k, (edges.get(k) || 0) + 1); }
    const set = res.get(g.userData.garment) || new Set();
    for (const [k, c] of edges) if (c === 1) { set.add(Math.floor(k / 4194304)); set.add(k % 4194304); }
    res.set(g.userData.garment, set); io += n;
  }
  return res;
}
/** Sew shells' open edges together (see mergeShells o.seams): positions and the print anchor (gpos), in place. */
export function sewSeams(out, geos, seams) {
  const open = openVertices(out, geos), P = out.attributes.position, G = out.attributes.gpos;
  for (const [a, b, tol] of seams) {
    const A = [...(open.get(a) || [])], B = [...(open.get(b) || [])]; if (!A.length || !B.length) continue;
    const near = (v, list) => { let best = tol, bj = -1; for (const j of list) { const d = Math.hypot(P.getX(v) - P.getX(j), P.getY(v) - P.getY(j), P.getZ(v) - P.getZ(j)); if (d < best) { best = d; bj = j; } } return bj; };
    const target = new Map();
    for (const [from, to] of [[A, B], [B, A]]) for (const v of from) { const j = near(v, to); if (j >= 0 && !target.has(v)) target.set(v, [(P.getX(v) + P.getX(j)) / 2, (P.getY(v) + P.getY(j)) / 2, (P.getZ(v) + P.getZ(j)) / 2]); }
    for (const [v, t] of target) { P.setXYZ(v, ...t); if (G) G.setXYZ(v, ...t); }
  }
  P.needsUpdate = true; out.computeVertexNormals(); return out;
}

/**
 * Shells into one geometry (one draw): every attribute the first has, indices offset. o.seams: [[garment, garment,
 * tol (m)], ...] shells sewn together: each open-edge vertex of one within tol of the other's open edge moves to meet
 * it halfway (a jersey and its sleeves, whose separately smoothed edges can drift apart), then seam normals are shared.
 */
export function mergeShells(geos, o = {}) {
  const out = new THREE.BufferGeometry(); const names = Object.keys(geos[0].attributes);
  let count = 0, icount = 0; for (const g of geos) { count += g.attributes.position.count; icount += g.index.count; }
  for (const nm of names) {
    const a0 = geos[0].attributes[nm], arr = new a0.array.constructor(count * a0.itemSize); let o = 0;
    for (const g of geos) { arr.set(g.attributes[nm].array, o); o += g.attributes[nm].array.length; }
    out.setAttribute(nm, new THREE.BufferAttribute(arr, a0.itemSize, a0.normalized));
  }
  const idx = new (count > 65535 ? Uint32Array : Uint16Array)(icount); let base = 0, io = 0;
  for (const g of geos) { const a = g.index.array; for (let k = 0; k < a.length; k++) idx[io + k] = a[k] + base; io += a.length; base += g.attributes.position.count; }
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  if (o.seams?.length) sewSeams(out, geos, o.seams);
  shareSeamNormals(out);
  out.userData.garments = geos.map((g) => g.userData.garment);
  out.computeBoundingBox(); out.computeBoundingSphere();
  return out;
}

/**
 * The body's triangle index without the skin opaque garments hide: a face goes when all three of its vertices lie at
 * least garment.cover deep (field units) inside one garment. Returns a new index BufferAttribute.
 */
export function coverBody(geometry, garments, ctx, o = {}) {
  const P = geometry.attributes.position, index = geometry.index.array, p = new THREE.Vector3();
  ctx = withWeights(ctx, geometry, o.boneIndex || {});
  const opaque = garments.filter((g) => g.cover != null), hid = new Uint8Array(P.count);
  for (let i = 0; i < P.count; i++) { p.fromBufferAttribute(P, i); for (const g of opaque) if (g.field(p, ctx, i) >= g.cover) { hid[i] = 1; break; } }
  const keep = [];
  for (let f = 0; f < index.length; f += 3) if (!(hid[index[f]] && hid[index[f + 1]] && hid[index[f + 2]])) keep.push(index[f], index[f + 1], index[f + 2]);
  return new THREE.BufferAttribute(new (P.count > 65535 ? Uint32Array : Uint16Array)(keep), 1);
}

// ---- the outfit shader -----------------------------------------------------------------------------------------------
const S = GEAR.maxSlots, B = GEAR.maxBands, PR = GEAR.maxPrints;
/**
 * One material for a figure's whole outfit. o: { slots: [{ color, color2?, pattern?: 'none' | 'vstripes', patternScale?,
 * rough?, sheen? (0..1: a soft grazing-angle sheen, like synthetic knit), knit? (0..1: a fine mesh/knit texture in the
 * shading), knitScale? (m, the knit's cell), twill? (0..1: prints on this slot are raised, sewn-on patches with a
 * shadowed edge) }], bands: [{ slot, from, to, color, axis?: 0 (along) | 1 (around) }], prints: [{ slot, frame:
 * 'front' | 'back' | 'aux', at: [x, y], size: [w, h], cell: [u0, v0, u1, v1] }], atlas: Texture, palette: [colors] }.
 * Per-figure prints (numbers, names) go through setPrints(material, prints) on a clone; slot colours, bands and the
 * atlas are shared. front/back prints are placed on the skin point under the cloth (gpos: x across, y up, on the
 * +z or -z side); aux prints on the garment's own coordinates (gaux). A print with `facing` > 0 is drawn only where
 * gaux.z (the garment's coords: the cloth's rest normal z for a front/back print) faces its way by at least that, so a
 * number never smears round the side of a torso when an arm lifts the cloth there.
 */
export function garmentMaterial(o = {}) {
  const m = new THREE.MeshStandardMaterial({ roughness: o.roughness ?? 0.78, metalness: 0, side: o.side ?? THREE.DoubleSide }); // the inside of a collar or cuff shows as cloth, never a hole
  const col = (c) => new THREE.Color(c ?? '#ffffff');
  const u = {
    gC1: { value: Array.from({ length: S }, (_, i) => col(o.slots?.[i]?.color)) },
    gC2: { value: Array.from({ length: S }, (_, i) => col(o.slots?.[i]?.color2 ?? o.slots?.[i]?.color)) },
    gPat: { value: Array.from({ length: S }, (_, i) => new THREE.Vector4(o.slots?.[i]?.pattern === 'vstripes' ? 1 : 0, o.slots?.[i]?.patternScale ?? 0.05, o.slots?.[i]?.rough ?? o.roughness ?? 0.78, o.slots?.[i]?.sheen ?? 0)) },
    gBand: { value: Array.from({ length: S * B }, () => new THREE.Vector4(0, 0, -1, 0)) },
    gFab: { value: Array.from({ length: S }, (_, i) => new THREE.Vector4(o.slots?.[i]?.knit ?? 0, o.slots?.[i]?.knitScale ?? 0.004, o.slots?.[i]?.twill ?? 0, 0)) },
    gPal: { value: Array.from({ length: 8 }, (_, i) => col(o.palette?.[i])) },
    gPrint: { value: Array.from({ length: PR }, () => new THREE.Vector4(0, 0, 0, 0)) },
    gPrintCell: { value: Array.from({ length: PR }, () => new THREE.Vector4(0, 0, 0, 0)) },
    gPrintMeta: { value: Array.from({ length: PR }, () => new THREE.Vector4(-1, 0, 0, 0)) },
    gAtlas: { value: o.atlas || null },
  };
  m.userData.gear = u;
  setBands(m, o.bands || []); setPrints(m, o.prints || []);
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>
attribute float gslot; attribute vec3 gaux; attribute vec3 gpos; varying float vSlot; varying vec3 vAux; varying vec3 vGpos;`)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSlot = gslot; vAux = gaux; vGpos = gpos;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
uniform vec3 gC1[${S}]; uniform vec3 gC2[${S}]; uniform vec4 gPat[${S}]; uniform vec4 gFab[${S}]; uniform vec4 gBand[${S * B}]; uniform vec3 gPal[8];
uniform vec4 gPrint[${PR}]; uniform vec4 gPrintCell[${PR}]; uniform vec4 gPrintMeta[${PR}]; uniform sampler2D gAtlas;
varying float vSlot; varying vec3 vAux; varying vec3 vGpos; float gRough; float gSheen; float gKnit;
// a knit's cells in 3D (the rest position): a soft bump per cell, faded out where a cell is smaller than a pixel
float gKnitAt(vec3 p, float cell) {
  vec3 q = p / cell; float w = length(fwidth(q)); vec3 f = abs(fract(q) - 0.5);
  float k = smoothstep(0.32, 0.18, max(max(f.x, f.y), f.z) - min(min(f.x, f.y), f.z) * 0.5);
  return mix(k, 0.5, smoothstep(0.35, 0.9, w));
}`)
      .replace('#include <map_fragment>', `#include <map_fragment>
  {
    int s = int(vSlot + 0.5); vec3 c = gC1[0]; vec4 pat = gPat[0]; vec3 c2 = gC2[0]; vec4 fab = gFab[0];
    for (int i = 0; i < ${S}; i++) { if (i == s) { c = gC1[i]; c2 = gC2[i]; pat = gPat[i]; fab = gFab[i]; } }
    float onPrint = 0.0;
    if (pat.x > 0.5) { float k = step(0.5, fract(vGpos.x / pat.y)); c = mix(c, c2, k); }
    for (int i = 0; i < ${S * B}; i++) {
      vec4 b = gBand[i]; if (b.z < 0.0 || int(b.w) / 2 != s) continue;
      bool round_ = mod(b.w, 2.0) > 0.5; if (round_ && vAux.z <= 0.0) continue; float x = round_ ? vAux.x : vAux.y;
      float aa = fwidth(x) * 0.75;
      float k = smoothstep(b.x - aa, b.x + aa, x) * (1.0 - smoothstep(b.y - aa, b.y + aa, x));
      vec3 pc = gPal[0]; for (int q = 0; q < 8; q++) { if (q == int(b.z + 0.5)) pc = gPal[q]; }
      c = mix(c, pc, k);
    }
    for (int i = 0; i < ${PR}; i++) {
      vec4 meta = gPrintMeta[i]; if (meta.x < 0.0 || int(meta.x + 0.5) != s) continue;
      vec4 pr = gPrint[i]; vec2 q;
      float face = 1.0;
      if (meta.y < 0.5) { if (meta.w > 0.0) face = smoothstep(meta.w - 0.15, meta.w + 0.1, vAux.z); else if (vGpos.z < meta.z + 0.05) continue; q = vec2(vGpos.x, vGpos.y); }
      else if (meta.y < 1.5) { if (meta.w > 0.0) face = smoothstep(meta.w - 0.15, meta.w + 0.1, -vAux.z); else if (vGpos.z > meta.z - 0.05) continue; q = vec2(-vGpos.x, vGpos.y); }
      else { if (vAux.z <= 0.0) continue; q = vAux.xy; }
      if (face <= 0.0) continue;
      vec2 t = (q - pr.xy) / pr.zw + 0.5;
      // a sewn-on patch throws a thin shadow below and to the side of it (light from above): sample the glyph offset
      vec2 sh = vec2(-0.006, 0.01) / pr.zw * fab.z;
      if ((t.x < 0.0 || t.x > 1.0 || t.y < 0.0 || t.y > 1.0) && (t.x + sh.x < 0.0 || t.x + sh.x > 1.0 || t.y + sh.y < 0.0 || t.y + sh.y > 1.0)) continue;
      vec4 cell = gPrintCell[i];
      vec2 tc = clamp(t, 0.0, 1.0), ts = clamp(t + sh, 0.0, 1.0);
      vec4 tx = texture2D(gAtlas, vec2(mix(cell.x, cell.z, tc.x), mix(cell.y, cell.w, tc.y)));
      // only inside the cell, a texel off its border (linear filtering would pull in the neighbouring cell)
      vec2 ins = step(vec2(0.012), t) * step(t, vec2(0.988)), insS = step(vec2(0.012), t + sh) * step(t + sh, vec2(0.988));
      float a = tx.a * face * ins.x * ins.y;
      float as_ = texture2D(gAtlas, vec2(mix(cell.x, cell.z, ts.x), mix(cell.y, cell.w, ts.y))).a * face * insS.x * insS.y;
      c *= 1.0 - 0.45 * fab.z * max(0.0, as_ - a);            // the shadow next to the patch
      c = mix(c, tx.rgb * (1.0 + 0.12 * fab.z * max(0.0, a - as_)), a); // the patch, its lit edge a touch brighter
      onPrint = max(onPrint, a);
    }
    // knit: a fine texture in the colour and roughness (twill patches are smooth)
    float kn = fab.x > 0.0 ? (gKnitAt(vGpos, fab.y) - 0.5) * fab.x * (1.0 - onPrint) : 0.0;
    c *= 1.0 + 0.16 * kn;
    if (!gl_FrontFacing) c *= 0.3;
    diffuseColor.rgb *= c; gRough = clamp(pat.z + 0.18 * kn - 0.12 * onPrint * fab.z, 0.05, 1.0); gSheen = pat.w * (1.0 - onPrint * 0.6); gKnit = kn;
  }`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = gRough;')
      // sheen: synthetic jersey knit catches light at grazing angles (a cheap fresnel term on the lit colour)
      .replace('#include <opaque_fragment>', `{
    float nv = clamp(dot(normalize(normal), normalize(vViewPosition)), 0.0, 1.0);
    outgoingLight += gSheen * pow(1.0 - nv, 3.0) * (0.35 * diffuseColor.rgb + 0.06) * (1.0 + 2.0 * gKnit);
  }
#include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => 'gear-outfit-2';
  return m;
}
/** Bands: [{ slot, from, to, color (palette index), axis: 0 along gaux.y | 1 around gaux.x }]. */
export function setBands(m, bands) {
  const u = m.userData.gear.gBand.value; u.forEach((v) => v.set(0, 0, -1, 0));
  const per = new Map();
  for (const b of bands) {
    const k = per.get(b.slot) || 0; if (k >= B) continue; per.set(b.slot, k + 1);
    u[b.slot * B + k].set(b.from, b.to, b.color, b.slot * 2 + (b.axis ? 1 : 0));
  }
  return m;
}
/** Prints: [{ slot, frame: 'front' | 'back' | 'aux', at: [x, y], size: [w, h], cell: [u0, v0, u1, v1], z?, facing? }]. */
export function setPrints(m, prints) {
  const u = m.userData.gear; if (prints.length > PR) throw new Error(`${prints.length} prints; an outfit holds ${PR}`);
  for (let i = 0; i < PR; i++) {
    const p = prints[i];
    if (!p) { u.gPrintMeta.value[i].set(-1, 0, 0, 0); continue; }
    u.gPrint.value[i].set(p.at[0], p.at[1], p.size[0], p.size[1]);
    u.gPrintCell.value[i].set(...p.cell);
    u.gPrintMeta.value[i].set(p.slot, { front: 0, back: 1, aux: 2 }[p.frame] ?? 2, p.z ?? 0, p.facing ?? 0);
  }
  return m;
}
/** A copy that shares the program and the atlas but has its own prints (one per figure). */
export function outfitFor(material, prints) {
  const m = material.clone(); const src = material.userData.gear;
  const u = { ...src, gPrint: { value: src.gPrint.value.map((v) => v.clone()) }, gPrintCell: { value: src.gPrintCell.value.map((v) => v.clone()) }, gPrintMeta: { value: src.gPrintMeta.value.map((v) => v.clone()) } };
  m.userData = { ...material.userData, gear: u };
  m.onBeforeCompile = (sh, r) => { material.onBeforeCompile.call(m, sh, r); Object.assign(sh.uniforms, u); };
  m.customProgramCacheKey = material.customProgramCacheKey;
  return setPrints(m, prints);
}

// ---- text atlases ----------------------------------------------------------------------------------------------------
/**
 * Block digits: one glyph (0-9) as rectangles in a 3 x 5 grid of cells, the square-shouldered numbers sports shirts
 * use, drawn the same on every device (no font). -> [[x, y, w, h], ...] in cell units, origin top-left.
 */
export const BLOCK_DIGITS = {
  0: [[0, 0, 3, 1], [0, 4, 3, 1], [0, 0, 1, 5], [2, 0, 1, 5]],
  1: [[1, 0, 1, 5], [0.35, 0, 1, 1], [0.35, 4, 2.3, 1]],
  2: [[0, 0, 3, 1], [2, 0, 1, 3], [0, 2, 3, 1], [0, 2, 1, 3], [0, 4, 3, 1]],
  3: [[0, 0, 3, 1], [2, 0, 1, 5], [0.6, 2, 2.4, 1], [0, 4, 3, 1]],
  4: [[0, 0, 1, 3], [2, 0, 1, 5], [0, 2, 3, 1]],
  5: [[0, 0, 3, 1], [0, 0, 1, 3], [0, 2, 3, 1], [2, 2, 1, 3], [0, 4, 3, 1]],
  6: [[0, 0, 3, 1], [0, 0, 1, 5], [0, 2, 3, 1], [2, 2, 1, 3], [0, 4, 3, 1]],
  7: [[0, 0, 3, 1], [2, 0, 1, 5]],
  8: [[0, 0, 3, 1], [0, 2, 3, 1], [0, 4, 3, 1], [0, 0, 1, 5], [2, 0, 1, 5]],
  9: [[0, 0, 3, 1], [0, 0, 1, 3], [0, 2, 3, 1], [2, 0, 1, 5], [0, 4, 3, 1]],
};
/** Draw a block glyph into a 2D context at (x, y) size (w, h): outline first (`outline` px), then the fill. */
export function blockGlyph(ctx, ch, x, y, w, h, fill, outline, outlineColor) {
  const rects = BLOCK_DIGITS[ch]; if (!rects) return;
  const cw = w / 3, chh = h / 5, r = Math.min(cw, chh) * 0.18;
  const path = () => { ctx.beginPath(); for (const [a, b, c, d] of rects) roundRect(ctx, x + a * cw, y + b * chh, c * cw, d * chh, r); };
  if (outline > 0) { ctx.save(); ctx.lineJoin = 'round'; ctx.lineWidth = outline * 2; ctx.strokeStyle = outlineColor; path(); ctx.stroke(); ctx.fillStyle = outlineColor; ctx.fill(); ctx.restore(); }
  ctx.fillStyle = fill; path(); ctx.fill();
}
function roundRect(ctx, x, y, w, h, r) { ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }

/**
 * A canvas atlas of glyphs and lines of text: cells laid out by the caller as [{ key, w, h, draw(ctx, x, y, w, h) }],
 * packed in rows. Returns { texture, canvas, cells: { key: [u0, v0, u1, v1] } } (v up, for the shader). Needs a DOM or
 * an OffscreenCanvas; opts.canvas supplies one. Mark texture.userData.keep (budget.js) if it will be redrawn.
 */
export function textAtlas(items, o = {}) {
  const W = o.width || 1024; let x = 0, y = 0, row = 0; const place = [];
  const G = o.gutter ?? 6; // transparent margin round each cell, so filtering and mipmaps never reach a neighbour
  for (const it of items) { if (x + it.w + 2 * G > W) { x = 0; y += row; row = 0; } place.push([x + G, y + G]); x += it.w + 2 * G; row = Math.max(row, it.h + 2 * G); }
  const H = o.height || Math.max(1, 2 ** Math.ceil(Math.log2(y + row)));
  const canvas = o.canvas || (typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(W, H) : document.createElement('canvas'));
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d'); ctx.clearRect(0, 0, W, H);
  const cells = {};
  items.forEach((it, k) => {
    const [px, py] = place[k]; it.draw(ctx, px, py, it.w, it.h);
    cells[it.key] = [(px + 0.5) / W, 1 - (py + it.h - 0.5) / H, (px + it.w - 0.5) / W, 1 - (py + 0.5) / H];
  });
  const texture = new THREE.CanvasTexture(canvas); texture.colorSpace = THREE.SRGBColorSpace; texture.anisotropy = 4;
  return { texture, canvas, cells };
}

// ---- rigid pieces and detail ----------------------------------------------------------------------------------------
/**
 * Hang a rigid object (a helmet) on a bone so it rides it: `placed` is the object's matrix in the model's rest space
 * (metres, feet at y = 0); it is re-expressed in the bone's rest frame. Returns the object.
 */
export function attachToBone(skinned, boneName, object, placed = new THREE.Matrix4()) {
  const s = skinned.skeleton, i = s.bones.findIndex((b) => b.name === boneName); if (i < 0) throw new Error(`no bone ${boneName}`);
  const local = s.boneInverses[i].clone().multiply(placed); // bone rest^-1 * placed
  local.decompose(object.position, object.quaternion, object.scale);
  s.bones[i].add(object);
  return object;
}

/** The detail level (0 near, 1 mid, 2 far) for a figure at `distance` m on this device ('phone' | 'desktop'). */
export function pickLod(distance, device = 'phone', budget = GEAR.budget) {
  const [a, b] = (budget[device] || budget.phone).lod; return distance < a ? 0 : distance < b ? 1 : 2;
}

/** Triangles and draw calls under an object (visible meshes only): { tris, draws }. */
export function sceneCost(root) {
  let tris = 0, draws = 0;
  root.traverseVisible((o) => {
    if (!o.isMesh) return; const g = o.geometry; const n = g.index ? g.index.count : g.attributes.position.count;
    const inst = o.isInstancedMesh ? o.count : 1; tris += (n / 3) * inst; draws += Array.isArray(o.material) ? o.material.length : 1;
  });
  return { tris: Math.round(tris), draws };
}

// ---- painted rigid shells (a helmet) -------------------------------------------------------------------------------
/**
 * A physical material for a rigid shell with stripes along its crown and decals from an atlas. The geometry carries
 * `hel` (vec4: x across, y up, azimuth, 0 outside | 1 inside) in the shell's own frame (metres). o: { color, finish:
 * { roughness, metalness, clearcoat, clearcoatRoughness }, inside: colour of the inner face, stripes: [[from, to,
 * colour]] (x, metres), decals: [{ side: 1 | -1 | 0 (back), at: [z, y], size: [w, h], cell }], atlas }.
 */
export function paintedShellMaterial(o = {}) {
  const m = new THREE.MeshPhysicalMaterial({ color: o.color || '#ffffff', ...(o.finish || {}) });
  const D = 6, ST = 6;
  const u = {
    hStripe: { value: Array.from({ length: ST }, (_, i) => new THREE.Vector4(...(o.stripes?.[i] ? [o.stripes[i][0], o.stripes[i][1], 1, 0] : [0, 0, 0, 0]))) },
    hStripeC: { value: Array.from({ length: ST }, (_, i) => new THREE.Color(o.stripes?.[i]?.[2] || '#ffffff')) },
    hDecal: { value: Array.from({ length: D }, (_, i) => { const d = o.decals?.[i]; return d ? new THREE.Vector4(d.at[0], d.at[1], d.size[0], d.size[1]) : new THREE.Vector4(); }) },
    hDecalMeta: { value: Array.from({ length: D }, (_, i) => new THREE.Vector4(o.decals?.[i] ? o.decals[i].side : 9, 0, 0, 0)) },
    hDecalCell: { value: Array.from({ length: D }, (_, i) => new THREE.Vector4(...(o.decals?.[i]?.cell || [0, 0, 0, 0]))) },
    hInside: { value: new THREE.Color(o.inside || '#1a1a1a') },
    hAtlas: { value: o.atlas || null },
  };
  m.userData.paint = u;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 hel; varying vec4 vHel; varying vec3 vHpos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvHel = hel; vHpos = position;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
uniform vec4 hStripe[${ST}]; uniform vec3 hStripeC[${ST}]; uniform vec4 hDecal[${D}]; uniform vec4 hDecalMeta[${D}]; uniform vec4 hDecalCell[${D}]; uniform vec3 hInside; uniform sampler2D hAtlas;
varying vec4 vHel; varying vec3 vHpos;`)
      .replace('#include <map_fragment>', `#include <map_fragment>
  {
    vec3 c = diffuseColor.rgb;
    if (vHel.w > 0.5) { c = hInside; } else {
      // stripes: over the crown from the brow to the back (the top and the back half of the shell)
      float aa = fwidth(vHpos.x) * 0.8; float onTop = smoothstep(-0.02, 0.03, vHpos.y + 0.6 * max(0.0, -vHpos.z));
      for (int i = 0; i < ${ST}; i++) { vec4 s = hStripe[i]; if (s.z < 0.5) continue;
        float k = smoothstep(s.x - aa, s.x + aa, vHpos.x) * (1.0 - smoothstep(s.y - aa, s.y + aa, vHpos.x)) * onTop; c = mix(c, hStripeC[i], k); }
      for (int i = 0; i < ${D}; i++) { vec4 d = hDecal[i]; float sd = hDecalMeta[i].x; if (sd > 5.0) continue;
        vec2 q; if (abs(sd) > 0.5) { if (vHpos.x * sd < 0.0) continue; q = vec2(-vHpos.z * sd, vHpos.y); } else { if (vHpos.z > 0.0) continue; q = vec2(-vHpos.x, vHpos.y); }
        vec2 t = (q - d.xy) / d.zw + 0.5; if (t.x < 0.0 || t.x > 1.0 || t.y < 0.0 || t.y > 1.0) continue;
        vec4 cell = hDecalCell[i]; vec4 tx = texture2D(hAtlas, vec2(mix(cell.x, cell.z, t.x), mix(cell.y, cell.w, t.y))); c = mix(c, tx.rgb, tx.a); }
    }
    diffuseColor.rgb = c;
  }`);
  };
  m.customProgramCacheKey = () => 'gear-shell-1';
  return m;
}
