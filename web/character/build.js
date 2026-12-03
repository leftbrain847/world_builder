// Character looks on real townsperson models: a design (web/character/controls.js values, colours and choices) applied to
// a packed person (public/street/people/<name>/). Loaded lazily: by the designer, and by the crowd when someone wears
// a design (town.js asks for a 'c:<hash>' model).
//
// Shapes are MakeHuman's targets, baked once into people/morphs.gltf (sparse, over the base mesh's vertices, in the
// final rest space; tools/street/build_human.py morph_lib). Every packed mesh knows which base vertices it sits on
// (people/<name>/<name>.map.bin: the body's own vertex, or a garment's three reference vertices and weights), so a
// morph reaches the body and every garment, hair, brow and eye the same way MakeHuman fits them: clothes follow every
// shape for free. All of it runs on the CPU into the model's own rest geometry: no morph textures, nothing per frame.
import * as THREE from 'three';
import { morphWeights, boneShapes, shapeBones, characterValues, controlValue, faceNormals, tintable, setTint, TINT } from '../../vendor/3d_engine/index.js';
import { WB_CONTROLS } from './controls.js';
import { tuckSkin } from './follow.js';
import { bodyFit, deriveRefs } from './fit.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { fitBody, prepPerson, ASSET, setBase } from '../street3d.js';

import { lookFor } from '../street_cast.js';
// a component of an attribute, interleaved or not (three r160's InterleavedBufferAttribute has no getComponent; a
// borrowed garment's skin weights come interleaved, and building a look with one failed)
const comp = (a, i, k) => (k === 0 ? a.getX(i) : k === 1 ? a.getY(i) : k === 2 ? a.getZ(i) : a.getW(i));

export { prepPerson };
/** The cast's model names (the street manifest's people). */
export async function castList(base) { return (await get(`${base}manifest.json`, 'json')).people || []; }
/** The model a being is drawn with (as the crowd picks it). */
export function modelFor(b, cast) { return b.look && cast.includes(b.look) ? b.look : lookFor(b, cast); }
let gltfLoader = null;
/** A townsperson's packed model, loaded fresh (its own geometry and materials): { scene, animations }. */
export function loadPersonModel(base, name) { setBase(base); gltfLoader ??= new GLTFLoader(); return gltfLoader.loadAsync(ASSET.person(base, name)); }

/** Everything tunable about how a design reaches a model. */
export const CHAR = {
  maxModels: 12,        // built looks the crowd keeps (each is a model like the cast's); more designs fall back to their base
  morphScale: 2.0,      // fallback for the library's quantization scale (its node scale wins)
  fitPush: 0.018,       // m: a garment's fit at ±1 moves its surface this far out or in
  fitTightSink: 1.2,    // extra skin sink under a tightened garment, per metre it moved in
  hairCurl: { amp: 0.018, freq: 38 }, hairWave: { amp: 0.022, freq: 14 }, hairPart: 0.03,
  brow: { arch: 0.006 },
  tail: { radius: 0.035, segments: 24, sides: 8, at: [0, 0.98, -0.12] },
  decals: { cheek: 0.045, eye: 0.03, lips: 0.022, nails: 0.035 },
  joints: true,          // move the skeleton's joints with the shapes (a giant's knees where his knees are)
  meanSample: 32,       // px: a texture is averaged at this size for its mean lightness (recolouring keeps its detail)
  lipsTarget: ['mouth/mouth-upperlip-volume-incr', 'mouth/mouth-lowerlip-volume-incr'],
  landmarks: { cheekL: 'cheek/l-cheek-volume-incr', cheekR: 'cheek/r-cheek-volume-incr', eyeL: 'eyes/l-eye-scale-incr', eyeR: 'eyes/r-eye-scale-incr',
    handL: 'hands/l-hand-fingers-length-incr', handR: 'hands/r-hand-fingers-length-incr' },
  slots: { body: 'skin', hair: 'hair', brows: 'brows', eyes: 'eyes', lashes: 'brows', suit: 'suit', shirt: 'shirt', hat: 'hat', shoes: 'shoes', horns: 'horns', tail: 'tail' },
};
const GARMENTS = ['suit', 'shirt', 'hat', 'shoes'];
const WARDROBE = ['suit', 'shirt', 'hat', 'shoes', 'hair', 'brows', 'horns']; // slots a closet item can fill
const slotOf = (m) => m.userData.slot ?? m.name;

/**
 * Give each skeleton under root its own inverse bind matrices. SkeletonUtils.clone hands every clone the source's
 * Matrix4s, and shapeBones edits them in place: shaping one clone reshaped every other (stretched limbs in a crowd).
 */
export function ownInverses(root) {
  const seen = new Set();
  root.traverse((m) => { if (m.isSkinnedMesh && !seen.has(m.skeleton)) { seen.add(m.skeleton); m.skeleton.boneInverses = m.skeleton.boneInverses.map((x) => x.clone()); } });
  return root;
}

// ---------------------------------------------------------------- data
/** Cache a load's promise, but forget it if it fails, so the next call tries again (a cached rejection never recovered). */
export function keep(map, key, make) {
  if (!map.has(key)) { const p = make(); map.set(key, p); p.catch(() => { if (map.get(key) === p) map.delete(key); }); }
  return map.get(key);
}
const files = new Map(); // url -> Promise<ArrayBuffer|object>
function get(url, type = 'arraybuffer') {
  return keep(files, url, () => new Promise((res, rej) => { const l = new THREE.FileLoader(); l.setResponseType(type); l.load(url, res, undefined, rej); }));
}
/** Forget loaded data (the designer closed and nobody wears a design): it is reloaded when next needed. */
export function dropData() {
  files.clear(); libP = null; persons.clear(); wardIdx = null;
  for (const p of donors.values()) p.then((c) => c.scene.traverse((m) => { if (m.isMesh) { m.geometry.dispose(); for (const t of Object.values(m.material)) if (t?.isTexture) t.dispose(); m.material.dispose(); } }), () => {});
  donors.clear();
}

// ---------------------------------------------------------------- the wardrobe: every garment anyone in town wears
// Any garment can go on anyone: it is loaded from its owner's model on demand and refitted to the new body through the
// base mesh (addItem). Its id is '<owner>_<mesh>' (amos_suit).
let wardIdx = null;
const donors = new Map(); // person -> Promise<{ scene, data }>
const SLOT_WORD = { suit: 'outfit', shirt: 'top', hat: 'hat', shoes: 'shoes', hair: 'hair', brows: 'eyebrows' };
/** The wardrobe: { slots: { slot: [{ id, person, mesh, label }] } } from the cast's packed meshes. */
export function wardrobeIndex(base) {
  return wardIdx ??= (async () => {
    const slots = {};
    for (const p of await castList(base)) {
      const meta = await get(`${base}people/${p}.json`, 'json').catch(() => null);
      for (const mesh of meta?.meshes || []) if (SLOT_WORD[mesh]) (slots[mesh] ||= []).push({ id: `${p}_${mesh}`, person: p, mesh, label: `${p[0].toUpperCase()}${p.slice(1)}'s ${SLOT_WORD[mesh]}` });
    }
    return { slots };
  })();
}
/** Choice options and labels for the designer: { options: { slot: [ids] }, labels: { id: label } }. */
export async function wardrobeOptions(base) {
  const ix = await wardrobeIndex(base), options = {}, labels = {};
  for (const [slot, items] of Object.entries(ix.slots)) { options[slot] = items.map((x) => x.id); for (const x of items) labels[x.id] = x.label; }
  return { options, labels };
}
function loadDonor(base, person, lib) {
  return keep(donors, person, () => Promise.all([loadPersonModel(base, person), loadPerson(base, person)]).then(([g, data]) => ({ scene: g.scene, data, fit: fitOf(g.scene, data, lib) })));
}
/** A loaded model's body on the base mesh (fit.js bodyFit), from its body's bind-space rest positions. */
function fitOf(root, data, lib) {
  let body = null; root.updateMatrixWorld(true); root.traverse((m) => { if (!body && m.isSkinnedMesh && m.name === 'body') body = m; });
  if (!body || !data.meshes.body) return null;
  // the skin as built, before the outfit's shrink sank it under the clothes (fitBody keeps it on geometry.userData.rest):
  // a garment is fitted to the skin it was made over, not to skin pushed 1-4 cm under it
  const pos = body.geometry.attributes.position, R = body.geometry.userData.rest, P = new Float32Array(pos.count * 3), v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) { if (R) v.set(R[i * 3], R[i * 3 + 1], R[i * 3 + 2]); else v.fromBufferAttribute(pos, i); v.applyMatrix4(body.bindMatrix); P[i * 3] = v.x; P[i * 3 + 1] = v.y; P[i * 3 + 2] = v.z; }
  return bodyFit(P, data.meshes.body.idx, lib.base, lib.count);
}

let libP = null;
/** The morph library: { targets: Map(name -> { idx: Uint16Array, d: Float32Array (metres) }), joints, count }. */
export function loadLibrary(base) {
  if (!libP) { const p = libP = (async () => {
    const g = await get(`${base}people/morphs.gltf`, 'json'), bin = await get(`${base}people/${g.buffers[0].uri}`);
    const ms = g.nodes[0].scale?.[0] ?? CHAR.morphScale, prim = g.meshes[0].primitives[0], ex = g.meshes[0].extras, targets = new Map();
    prim.targets.forEach((t, k) => {
      const a = g.accessors[t.POSITION], sp = a.sparse; if (!sp) { targets.set(ex.targetNames[k], { idx: new Uint16Array(0), d: new Float32Array(0) }); return; }
      const iv = g.bufferViews[sp.indices.bufferView], vv = g.bufferViews[sp.values.bufferView];
      const idx = new Uint16Array(bin, iv.byteOffset || 0, sp.count).slice(), ts = ex.targetScales?.[k] || ms, q = new Int8Array(bin, vv.byteOffset || 0, sp.count * 3), d = new Float32Array(sp.count * 3);
      for (let i = 0; i < d.length; i++) d[i] = (q[i] / 127) * ts; // normalized int8; 1.0 = the target's own scale (extras targetScales)
      targets.set(ex.targetNames[k], { idx, d });
    });
    for (const [n, [of, f]] of Object.entries(ex.targetAlias || {})) { const t = targets.get(of); if (t) targets.set(n, { idx: t.idx, d: t.d.map((x) => x * f) }); }
    const pa = g.accessors[prim.attributes.POSITION], pv = g.bufferViews[pa.bufferView], pq = new Int16Array(bin, pv.byteOffset || 0, pa.count * 3), canon = new Float32Array(pa.count * 3);
    for (let i = 0; i < canon.length; i++) canon[i] = (pq[i] / 32767) * ms;
    return { targets, joints: ex.joints || {}, count: ex.vertices, base: canon };
  })(); p.catch(() => { if (libP === p) libP = null; }); } // a failed load is tried again next time
  return libP;
}

const persons = new Map();
/** A packed person's designer data: meta (<name>.json) and each mesh's fit on the base mesh (<name>.map.bin: the
 * body's vertex, MakeHuman's three reference vertices and weights for everything fitted to it). */
export function loadPerson(base, name) {
  return keep(persons, name, async () => {
    const meta = await get(`${base}people/${name}.json`, 'json'), map = await get(`${base}people/${name}/${name}.map.bin`), meshes = {};
    for (const t of meta.map || []) {
      if (t.kind === 1) { meshes[t.mesh] = { kind: 1, idx: new Uint16Array(map, t.offset, t.count) }; continue; }
      // MakeHuman's fit: three base vertices and two int8 weights (the third is what is left: barycentric)
      const q = new Int8Array(map, t.offset + t.count * 6, t.count * 2), w = new Float32Array(t.count * 3);
      for (let v = 0; v < t.count; v++) { const a = q[v * 2] / t.q, b = q[v * 2 + 1] / t.q; w[v * 3] = a; w[v * 3 + 1] = b; w[v * 3 + 2] = 1 - a - b; }
      meshes[t.mesh] = { kind: 3, k: 3, refs: new Uint16Array(map, t.offset, t.count * 3), w };
    }
    return { meta, meshes };
  });
}

// ---------------------------------------------------------------- colour helpers
const _c = new THREE.Color(), _hsl = {};
/** A texture's mean lightness (opaque texels), for recolouring that keeps its detail. */
function meanLight(tex) {
  const im = tex?.image; if (!im || !im.width || typeof document === 'undefined') return 0.5;
  try {
    const s = CHAR.meanSample, cv = document.createElement('canvas'); cv.width = s; cv.height = s;
    const cx = cv.getContext('2d', { willReadFrequently: true }); cx.drawImage(im, 0, 0, s, s); const d = cx.getImageData(0, 0, s, s).data;
    let sum = 0, n = 0; for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 128) { sum += (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) / 255; n++; }
    return n ? Math.max(0.05, sum / n) : 0.5;
  } catch { return 0.5; }
}
/** The tint's colour math on the CPU (no pattern or decals), for the crowd's far, baked figures (town.js bakePose). */
function bakeTintFn(m) {
  return (col) => {
    const t = m.userData.tint; if (!t) return col;
    const L = 0.299 * col.r + 0.587 * col.g + 0.114 * col.b, rel = L / Math.max(t.meanL, 0.02);
    if (t.mix) col.lerp(_c.copy(t.color).multiplyScalar(rel), t.mix);
    if (t.hue || t.sat !== 1 || t.light !== 1) { col.getHSL(_hsl); col.setHSL((_hsl.h + t.hue + 1) % 1, Math.min(1, _hsl.s * t.sat), Math.min(1, _hsl.l * t.light)); }
    return col;
  };
}

// ---------------------------------------------------------------- the shaper: one model, any design, re-applied in place
const isWhite = (hex) => /^#f{6}$/i.test(hex);
/**
 * Make a model (a SkeletonUtils clone or a loaded scene) shapeable. Its geometries and materials become its own.
 * data: loadPerson(); lib: loadLibrary(). Returns { apply(spec) -> report, values, root }.
 */
export function makeShaper(root, data, lib, o = {}) {
  root.updateMatrixWorld(true);
  ownInverses(root);
  const base = o.base;
  const meshes = [];
  const fit = fitOf(root, data, lib); // the body on the base mesh, before anything is shaped (fit.js)
  root.traverse((m) => { if (fit && m.isMesh && (m.name === 'body' || data.meta.meshes?.includes(m.name))) meshes.push(m); });
  for (const m of meshes) {
    m.geometry = m.geometry.clone(); m.material = m.material.clone(); m.material.userData = { ...m.material.userData };
    const g = m.geometry, pos = g.attributes.position, nor = g.attributes.normal, n = pos.count;
    const toModel = m.isSkinnedMesh ? m.bindMatrix.clone() : m.matrixWorld.clone(), toLocal = toModel.clone().invert();
    const rest = new Float32Array(n * 3), rn = new Float32Array(n * 3), v = new THREE.Vector3(), nm = new THREE.Matrix3().getNormalMatrix(toModel);
    const R0 = m.name === 'body' ? g.userData.rest : null; // the body as built, before the outfit's shrink
    for (let i = 0; i < n; i++) {
      if (R0) v.set(R0[i * 3], R0[i * 3 + 1], R0[i * 3 + 2]); else v.fromBufferAttribute(pos, i);
      v.applyMatrix4(toModel); rest.set([v.x, v.y, v.z], i * 3);
      if (nor) { v.fromBufferAttribute(nor, i).applyMatrix3(nm).normalize(); rn.set([v.x, v.y, v.z], i * 3); }
    }
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    if (nor) g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    m.userData.shape = { map: data.meshes[m.name] || deriveRefs(rest, fit), rest, rn, restFace: nor && g.index ? unit(faceNormals(rest, g.index.array)) : null, toLocal, toModel, nmLocal: new THREE.Matrix3().getNormalMatrix(toLocal), P: new Float32Array(n * 3) };
    tintable(m.material); m.material.userData.tint.meanL = meanLight(m.material.map); m.material.userData.bakeTint = bakeTintFn(m.material);
    m.userData.designed = true;
  }
  const body = meshes.find((m) => m.name === 'body');
  const N = lib.count, D = new Float32Array(N * 3);
  let lastW = '';
  // landmarks for decals (blush, eye makeup, lips, nails): where a target moves most, on the shaped base
  const marks = (name, top = 1) => {
    const t = lib.targets.get(name); if (!t || !t.idx.length) return null;
    const mag = Array.from(t.idx, (_, k) => Math.hypot(t.d[k * 3], t.d[k * 3 + 1], t.d[k * 3 + 2])), cut = [...mag].sort((a, b) => b - a)[Math.max(0, Math.floor(mag.length * top) - 1)];
    const c = [0, 0, 0]; let s = 0;
    t.idx.forEach((i, k) => { if (mag[k] < cut) return; const w = mag[k]; for (let r = 0; r < 3; r++) c[r] += (fit.B[i * 3 + r] + D[i * 3 + r]) * w; s += w; });
    return s ? c.map((x) => x / s) : null;
  };
  const mouth = () => { const a = marks(CHAR.lipsTarget[0]), b = marks(CHAR.lipsTarget[1]); return a && b ? a.map((x, r) => (x + b[r]) / 2) : a || b; };
  let tail = null;

  function morph(spec) {
    const w = morphWeights(spec, WB_CONTROLS), key = [...w].map(([k, v]) => `${k}=${v.toFixed(4)}`).join('|');
    if (key === lastW) return w;
    lastW = key; D.fill(0);
    for (const [name, x] of w) { const t = lib.targets.get(name); if (!t) continue; const { idx, d } = t; for (let k = 0; k < idx.length; k++) { const o3 = idx[k] * 3; D[o3] += x * d[k * 3]; D[o3 + 1] += x * d[k * 3 + 1]; D[o3 + 2] += x * d[k * 3 + 2]; } }
    return w;
  }
  function joints(w) {
    const out = new Map();
    for (const [name, x] of w) for (const [b, v] of Object.entries(lib.joints[name] || {})) { const j = out.get(b) || new THREE.Vector3(); j.x += v[0] * x; j.y += v[1] * x; j.z += v[2] * x; out.set(b, j); }
    return out;
  }

  function apply(spec) {
    const V = characterValues(spec, WB_CONTROLS), w = morph(spec), rep = { meshes: 0 };
    for (const m of meshes) {
      const S = m.userData.shape, { rest, P, map } = S, n = rest.length / 3;
      P.set(rest);
      if (map.kind === 1) for (let i = 0; i < n; i++) { const o3 = map.idx[i] * 3; P[i * 3] += D[o3]; P[i * 3 + 1] += D[o3 + 1]; P[i * 3 + 2] += D[o3 + 2]; }
      else { const K = map.k || 3; for (let i = 0; i < n; i++) for (let j = 0; j < K; j++) { const wj = map.w[i * K + j]; if (!wj) continue; const o3 = map.refs[i * K + j] * 3; P[i * 3] += wj * D[o3]; P[i * 3 + 1] += wj * D[o3 + 1]; P[i * 3 + 2] += wj * D[o3 + 2]; } }
      const N2 = S.restFace ? turnNormals(S, P, m.geometry.index.array) : null;
      const sl = slotOf(m);
      if (sl === 'hair') warpHair(P, V, headOf());
      if (sl === 'brows') warpBrows(P, V);
      if (sl === 'horns') hornSize(P, V);
      if (GARMENTS.includes(sl) && N2) garment(sl, P, N2, V, m);
      writeBack(m, P, N2); rep.meshes++;
    }
    // what is worn: 'keep' the model's own, 'none' takes it off, a wardrobe id wears that item (once wear() fetched it)
        for (const m of meshes) {
      const sl = slotOf(m); if (!WARDROBE.includes(sl)) continue;
      const ch = V[sl] ?? 'keep';
      if (m.userData.item) { m.visible = ch === m.userData.item; }
      else m.visible = ch === 'keep' || (ch !== 'none' && !meshes.some((x) => x.userData.item === ch && slotOf(x) === sl)); // an item still loading: their own until it comes
    }
    if (body) {
      body.userData.fitMasks = null; // a wardrobe item's skin is tucked under it below, like any reshaped garment
      // a reshaped body: covered skin that the shape pushed past its garment tucks back under it (follow.js)
      const shaped = lastW !== '' || meshes.some((m) => m.userData.item && m.visible);
      const geo = (m) => ({ P: m.userData.shape.P, N: unit(faceNormals(m.userData.shape.P, m.geometry.index.array)), index: m.geometry.index.array });
      body.userData.fitFollow = shaped ? tuckSkin(geo(body), meshes.filter((m) => m.visible && GARMENTS.includes(slotOf(m))).map(geo)) : null;
    }
    // skin under the clothes: each worn garment's mask (plus more where a garment was pulled in tight)
    const extra = {}; for (const s of GARMENTS) { const f = V[`${s}_fit`]; if (f < 0) extra[s] = -f * CHAR.fitPush * CHAR.fitTightSink; }
    if (body) { const g = body.geometry; g.userData.rest = Float32Array.from(g.attributes.position.array); delete g.userData.fit; }
    if (body) body.userData.fitExtra = extra;
    fitBody(root, { extra });
    const r = shapeBones(root, boneShapes(spec, WB_CONTROLS), CHAR.joints ? joints(w) : new Map());
    rep.lift = r.lift; rep.hips = joints(w).get('Hips') || new THREE.Vector3();
    colours(spec, V);
    tailOf(V, spec);
    rep.values = V; return rep;
  }
  function headOf() { // the head's centre and crown on the shaped body (model space)
    if (!body) return { c: [0, 1.6, 0], top: 1.75 };
    const S = body.userData.shape, P = S.P; let top = -Infinity, c = [0, 0, 0], k = 0; const ids = [];
    for (let i = 0; i < P.length; i += 3) if (P[i + 1] > top) top = P[i + 1];
    for (let i = 0; i < P.length; i += 3) if (P[i + 1] > top - 0.24) { c[0] += P[i]; c[1] += P[i + 1]; c[2] += P[i + 2]; k++; ids.push(i); }
    c = c.map((x) => x / (k || 1)); return { c, top };
  }
  function warpHair(P, V, H) {
    const [cx, cy, cz] = H.c, L = V.hair_length, vol = V.hair_volume, lift = V.hair_lift, curl = V.hair_curl, wave = V.hair_wave, part = V.hair_part, fr = V.hair_fringe;
    for (let i = 0; i < P.length; i += 3) {
      let x = P[i], y = P[i + 1], z = P[i + 2];
      const below = cy - y;
      if (z > cz + 0.05 && y > cy - 0.06 && fr !== 1) { const top = H.top - 0.02; y = top - (top - y) * fr; }
      else if (below > 0 && L !== 1) y = cy - below * L;
      const dx = x - cx, dy = y - cy, dz = z - cz, r = Math.hypot(dx, dy, dz) || 1;
      if (vol) { x += (dx / r) * vol; y += (dy / r) * vol * 0.6; z += (dz / r) * vol; }
      const hang = Math.max(0, cy - y + 0.05);
      if (curl) { const a = CHAR.hairCurl, ph = Math.atan2(dz, dx) * 3; x += Math.sin(y * a.freq + ph) * a.amp * curl * Math.min(1, hang * 8); z += Math.cos(y * a.freq + ph) * a.amp * curl * Math.min(1, hang * 8); }
      if (wave) { const a = CHAR.hairWave; const s = Math.sin(y * a.freq) * a.amp * wave * Math.min(1, hang * 6); x += (dx / r) * s; z += (dz / r) * s; }
      if (part && y > cy) x += part * CHAR.hairPart * Math.min(1, (y - cy) / 0.08);
      P[i] = x; P[i + 1] = y + lift; P[i + 2] = z;
    }
  }
  function hornSize(P, V) {
    if (V.horn_size === 1 || !P.length) return;
    let lo = Infinity, cx = 0, cz = 0, n = P.length / 3; for (let i = 0; i < P.length; i += 3) { lo = Math.min(lo, P[i + 1]); cx += P[i]; cz += P[i + 2]; } cx /= n; cz /= n;
    for (let i = 0; i < P.length; i += 3) { P[i] = cx + (P[i] - cx) * V.horn_size; P[i + 1] = lo + (P[i + 1] - lo) * V.horn_size; P[i + 2] = cz + (P[i + 2] - cz) * V.horn_size; }
  }
  // ---- wardrobe items: refit through the base mesh to this body, skinned to its skeleton by bone name
  async function wear(spec) {
    if (!base) return false;
    const ix = await wardrobeIndex(base); let added = false;
    for (const sl of WARDROBE) {
      const ch = controlValue(spec, WB_CONTROLS.find((c) => c.id === sl)); if (!ch || ch === 'keep' || ch === 'none') continue;
      if (meshes.some((m) => m.userData.item === ch && slotOf(m) === sl)) continue;
      const item = ix.slots[sl]?.find((x) => x.id === ch); if (!item) continue;
      const d = await loadDonor(base, item.person, lib); if (d.fit) { addItem(sl, item, d); added = true; }
    }
    if (added) prepPerson(root);
    return added;
  }
  /** Put a donor's garment on this body: refitted through the base mesh (its fit derived on the donor's body), skinned
   * to this skeleton by bone name. Morphs then reach it like any of this model's own garments. */
  function addItem(sl, item, d) {
    let src = null; d.scene.traverse((m) => { if (!src && m.isSkinnedMesh && m.name === item.mesh) src = m; });
    if (!src || !body) return;
    const sg = src.geometry, n = sg.attributes.position.count, toM = src.bindMatrix, nm = new THREE.Matrix3().getNormalMatrix(toM), v = new THREE.Vector3();
    const G = new Float32Array(n * 3), Nn = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { v.fromBufferAttribute(sg.attributes.position, i).applyMatrix4(toM); G.set([v.x, v.y, v.z], i * 3); if (sg.attributes.normal) { v.fromBufferAttribute(sg.attributes.normal, i).applyMatrix3(nm).normalize(); Nn.set([v.x, v.y, v.z], i * 3); } }
    const map = d.data.meshes[item.mesh] || deriveRefs(G, d.fit), Bt = fit.B, Bd = d.fit.B, P = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { for (let r = 0; r < 3; r++) P[i * 3 + r] = G[i * 3 + r]; for (let j = 0; j < map.k; j++) { const wj = map.w[i * map.k + j]; if (!wj) continue; const o = map.refs[i * map.k + j] * 3; for (let r = 0; r < 3; r++) P[i * 3 + r] += wj * (Bt[o + r] - Bd[o + r]); } }
    const sk = body.skeleton, to = src.skeleton.bones.map((b) => Math.max(0, sk.bones.findIndex((x) => x.name === b.name)));
    const si = sg.attributes.skinIndex, sw = sg.attributes.skinWeight, I4 = new Uint16Array(n * 4), W4 = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) for (let k = 0; k < 4; k++) { I4[i * 4 + k] = to[comp(si, i, k)]; W4[i * 4 + k] = comp(sw, i, k); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3)); g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    if (sg.attributes.uv) g.setAttribute('uv', sg.attributes.uv.clone());
    g.setAttribute('skinIndex', new THREE.BufferAttribute(I4, 4)); g.setAttribute('skinWeight', new THREE.BufferAttribute(W4, 4)); g.setIndex(sg.index.clone());
    const mat = src.material.clone(); mat.userData = {};
    const m = new THREE.SkinnedMesh(g, mat); m.name = `${sl}+`; m.frustumCulled = false; m.castShadow = true; m.receiveShadow = true;
    root.add(m); m.bind(sk, new THREE.Matrix4());
    const I = new THREE.Matrix4();
    m.userData = { slot: sl, item: item.id, designed: true, shape: { map, rest: P, rn: Nn, restFace: unit(faceNormals(P, g.index.array)), toLocal: I, toModel: I, nmLocal: new THREE.Matrix3(), P: new Float32Array(n * 3) } };
    tintable(mat); mat.userData.tint.meanL = meanLight(mat.map); mat.userData.bakeTint = bakeTintFn(mat);
    meshes.push(m);
  }
  function warpBrows(P, V) {
    for (const side of [1, -1]) {
      let cx = 0, cy = 0, n = 0, lo = Infinity, hi = -Infinity;
      for (let i = 0; i < P.length; i += 3) if (Math.sign(P[i]) === side) { cx += P[i]; cy += P[i + 1]; n++; lo = Math.min(lo, P[i]); hi = Math.max(hi, P[i]); }
      if (!n) continue; cx /= n; cy /= n; const half = Math.max(1e-3, (hi - lo) / 2);
      for (let i = 0; i < P.length; i += 3) if (Math.sign(P[i]) === side) {
        const u = (P[i] - cx) / half;
        P[i] = cx + (P[i] - cx) * V.brow_length; P[i + 1] = cy + (P[i + 1] - cy) * V.brow_thick + V.brow_arch * CHAR.brow.arch * (1 - Math.min(1, u * u));
      }
    }
  }
  function garment(name, P, N, V, m) {
    const fit = V[`${name}_fit`] * CHAR.fitPush;
    if (fit) for (let i = 0; i < P.length; i++) P[i] += N[i] * fit;
    const hem = V[`${name}_hem`], sleeve = V[`${name}_sleeve`];
    if ((hem != null && hem !== 1) || (sleeve != null && sleeve !== 1)) {
      const sk = m.skeleton, bone = (nm) => sk?.bones.findIndex((b) => b.name === nm) ?? -1, at = (i) => new THREE.Vector3().setFromMatrixPosition(new THREE.Matrix4().copy(sk.boneInverses[i]).invert());
      const hips = bone('Hips'), si = m.geometry.attributes.skinIndex, sw = m.geometry.attributes.skinWeight;
      if (hem != null && hem !== 1 && hips >= 0) { const yw = at(hips).y; for (let i = 0; i < P.length; i += 3) if (P[i + 1] < yw) P[i + 1] = yw - (yw - P[i + 1]) * hem; }
      if (sleeve != null && sleeve !== 1 && si) for (const side of ['Left', 'Right']) {
        const fa = bone(`${side}ForeArm`), hand = bone(`${side}Hand`); if (fa < 0) continue; const e = at(fa);
        for (let v = 0; v < si.count; v++) {
          let wf = 0; for (let k = 0; k < 4; k++) { const b = comp(si, v, k); if (b === fa || b === hand) wf += comp(sw, v, k); }
          if (wf < 0.5) continue; const i = v * 3, s = 1 + (sleeve - 1) * wf;
          P[i] = e.x + (P[i] - e.x) * s; P[i + 1] = e.y + (P[i + 1] - e.y) * s; P[i + 2] = e.z + (P[i + 2] - e.z) * s;
        }
      }
    }
  }
  function writeBack(m, P, N2) {
    const S = m.userData.shape, g = m.geometry, pos = g.attributes.position.array, v = new THREE.Vector3();
    for (let i = 0; i < P.length; i += 3) { v.set(P[i], P[i + 1], P[i + 2]).applyMatrix4(S.toLocal); pos[i] = v.x; pos[i + 1] = v.y; pos[i + 2] = v.z; }
    g.attributes.position.needsUpdate = true;
    if (N2 && g.attributes.normal) { const nr = g.attributes.normal.array; for (let i = 0; i < N2.length; i += 3) { v.set(N2[i], N2[i + 1], N2[i + 2]).applyMatrix3(S.nmLocal).normalize(); nr[i] = v.x; nr[i + 1] = v.y; nr[i + 2] = v.z; } g.attributes.normal.needsUpdate = true; }
    g.computeBoundingSphere(); g.computeBoundingBox();
  }
  function colours(spec, V) {
    const mat = (name) => meshes.find((m) => m.name === name)?.material;
    const col = (id) => controlValue(spec, WB_CONTROLS.find((c) => c.id === id));
    const recolour = (m, hex, extra = {}) => m && setTint(m, { color: hex, mix: isWhite(hex) ? 0 : 1, ...extra });
    const skin = mat('body');
    if (skin) {
      const toLocal = body.userData.shape.toLocal, loc = (p) => p && new THREE.Vector3(...p).applyMatrix4(toLocal).toArray();
      const dec = [], L = CHAR.landmarks, s = (r) => r * (toLocal.getMaxScaleOnAxis());
      if (V.blush) for (const k of ['cheekL', 'cheekR']) { const p = loc(marks(L[k], 0.3)); if (p) dec.push({ at: p, radius: s(CHAR.decals.cheek), color: col('blush_color'), strength: 0.55 * V.blush }); }
      if (V.makeup_eyes) for (const k of ['eyeL', 'eyeR']) { const p = loc(marks(L[k], 0.5)); if (p) dec.push({ at: [p[0], p[1] + s(0.008), p[2]], radius: s(CHAR.decals.eye), color: col('makeup_color'), strength: 0.7 * V.makeup_eyes }); }
      if (V.lips_mix) { const p = loc(mouth()); if (p) dec.push({ at: p, radius: s(CHAR.decals.lips), color: col('lips'), strength: V.lips_mix }); }
      if (V.nails_mix) for (const k of ['handL', 'handR']) { const p = loc(marks(L[k], 0.12)); if (p) dec.push({ at: p, radius: s(CHAR.decals.nails), color: col('nails'), strength: V.nails_mix }); }
      setTint(skin, { color: col('skin'), mix: V.skin_mix, hue: V.skin_hue, sat: V.skin_sat, light: V.skin_light, spots: V.freckles, spotAge: V.age_spots, decals: dec });
      skin.roughness = 1 - 0.6 * V.skin_shine;
    }
    const each = (sl, fn) => { for (const m of meshes) if (slotOf(m) === sl) fn(m.material, m); };
    each('hair', (hair, hb) => { let top = -Infinity, lo = Infinity; const P = hb.userData.shape.P; for (let i = 1; i < P.length; i += 3) { top = Math.max(top, P[i]); lo = Math.min(lo, P[i]); }
      const k = hb.userData.shape.toLocal; const tl = new THREE.Vector3(0, top, 0).applyMatrix4(k).y, ll = new THREE.Vector3(0, lo, 0).applyMatrix4(k).y;
      recolour(hair, col('hair_color'), { tip: col('hair_tip'), tipMix: V.hair_tip_mix, gradTop: tl, gradLen: Math.max(1e-3, tl - ll) }); });
    each('brows', (m) => recolour(m, col('brow_color'))); recolour(mat('lashes'), col('brow_color')); each('horns', (m) => recolour(m, col('horn_color')));
    const eyes = mat('eyes'); if (eyes) setTint(eyes, { radial: isWhite(col('iris')) && isWhite(col('sclera')) && V.iris_size === 1 ? 0 : 1, radialSize: 0.16 * V.iris_size, inner: col('iris'), outer: col('sclera') });
    for (const g of GARMENTS) each(g, (m) => { recolour(m, col(`${g}_color`), { color2: col(`${g}_color2`), pattern: col(`${g}_pattern`), patternScale: V[`${g}_pattern_scale`], patternTurn: V[`${g}_pattern_turn`] }); });
  }
  function tailOf(V, spec) {
    if (!body) return;
    if (!V.tail) { if (tail) tail.visible = false; return; }
    const sk = body.skeleton, hips = sk.bones.findIndex((b) => b.name === 'Hips'); if (hips < 0) return;
    const T = CHAR.tail, len = V.tail, curl = V.tail_curl, hp = new THREE.Vector3().setFromMatrixPosition(new THREE.Matrix4().copy(sk.boneInverses[hips]).invert());
    const pts = []; for (let k = 0; k <= 8; k++) { const u = k / 8, a = u * curl * Math.PI; pts.push(new THREE.Vector3(0, hp.y - 0.05 - Math.sin(u * 1.2) * len * 0.35 + Math.sin(a) * len * 0.25, hp.z + T.at[2] - u * len * 0.8 * Math.cos(a * 0.5))); }
    const geo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), T.segments, T.radius, T.sides, false);
    const r = geo.attributes.position.count; for (let i = 0; i < r; i++) { const u = Math.floor(i / (T.sides + 1)) / T.segments, p = new THREE.Vector3().fromBufferAttribute(geo.attributes.position, i), c = new THREE.Vector3().copy(pts[Math.min(8, Math.round(u * 8))]); p.sub(c).multiplyScalar(1 - 0.75 * u).add(c); geo.attributes.position.setXYZ(i, p.x, p.y, p.z); }
    geo.computeVertexNormals();
    geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Uint16Array(r * 4).map((_, i) => (i % 4 ? 0 : hips)), 4));
    geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(new Float32Array(r * 4).map((_, i) => (i % 4 ? 0 : 1)), 4));
    if (!tail) { tail = new THREE.SkinnedMesh(geo, tintable(new THREE.MeshStandardMaterial({ roughness: 0.7 }))); tail.name = 'tail'; tail.frustumCulled = false; tail.castShadow = true; root.add(tail); tail.bind(sk, new THREE.Matrix4()); }
    else { tail.geometry.dispose(); tail.geometry = geo; }
    tail.visible = true; tail.material.color.set(controlValue(spec, WB_CONTROLS.find((c) => c.id === 'tail_color')));
  }
  return { root, apply, wear, meshes, dispose() { for (const m of [...meshes, tail]) { if (!m) continue; m.geometry.dispose(); for (const mt of [m.material].flat()) mt?.dispose?.(); } } }; // material may be an array (the inspector's x-ray layers)
}
function unit(N) { for (let i = 0; i < N.length; i += 3) { const l = Math.hypot(N[i], N[i + 1], N[i + 2]) || 1; N[i] /= l; N[i + 1] /= l; N[i + 2] /= l; } return N; }
/** Normals that turn with the surface: rest normal plus how much the face normals turned there. */
function turnNormals(S, P, I) {
  const now = unit(faceNormals(P, I)), R = S.rn, F = S.restFace, out = new Float32Array(P.length);
  for (let i = 0; i < out.length; i += 3) { const x = R[i] + now[i] - F[i], y = R[i + 1] + now[i + 1] - F[i + 1], z = R[i + 2] + now[i + 2] - F[i + 2], l = Math.hypot(x, y, z) || 1; out[i] = x / l; out[i + 1] = y / l; out[i + 2] = z / l; }
  return out;
}

// ---------------------------------------------------------------- clips for a shaped body
/**
 * The base model's clips for a shaped skeleton: joint offsets (and any bone scale) belong to the shape now, so only the
 * hips keep their translation track; it is raised so the feet stay on the ground (rep.lift, rep.hips), and the clip
 * runs longer by the legs' growth so a longer stride covers the same ground without the feet sliding.
 */
export function shapedClips(clips, rep, restHipY) {
  const off = new THREE.Vector3().copy(rep.hips || new THREE.Vector3()); off.y -= rep.lift || 0;
  const stride = restHipY > 0.2 ? Math.max(0.3, (restHipY + off.y) / restHipY) : 1;
  return clips.map((c) => {
    const tracks = [];
    for (const t of c.tracks) {
      const [node, prop] = t.name.split('.');
      if (prop === 'scale') continue;
      if (prop === 'position' && node !== 'Hips') continue;
      const u = t.clone(); if (stride !== 1) for (let i = 0; i < u.times.length; i++) u.times[i] *= stride;
      if (prop === 'position') for (let i = 0; i < u.values.length; i += 3) { u.values[i] += off.x; u.values[i + 1] += off.y; u.values[i + 2] += off.z; }
      tracks.push(u);
    }
    return new THREE.AnimationClip(c.name, c.duration * stride, tracks);
  });
}

// ---------------------------------------------------------------- a look for the crowd: { scene, animations } like a loaded glTF
/**
 * Build the model a design asks for: its base person (design.base, or fallback) loaded fresh with gl (a GLTFLoader),
 * shaped, and given shaped clips. The crowd treats it like any cast model (bounded: CHAR.maxModels).
 */
export async function buildLook(design, o) {
  const base = design.base && o.people.includes(design.base) ? design.base : o.fallback;
  const [g, data, lib] = await Promise.all([o.gl.loadAsync(ASSET.person(o.base, base)), loadPerson(o.base, base), loadLibrary(o.base)]);
  prepPerson(g.scene);
  const restHip = hipY(g.scene);
  const sh = makeShaper(g.scene, data, lib, { base: o.base }); await sh.wear(design); const rep = sh.apply(design);
  return { scene: g.scene, animations: shapedClips(g.animations, rep, restHip), shaper: sh, base };
}
/** The hips' height at rest (m), from the skeleton's bind. */
export function hipY(root) {
  let y = 0; root.traverse((m) => { if (!y && m.isSkinnedMesh) { const i = m.skeleton.bones.findIndex((b) => b.name === 'Hips'); if (i >= 0) y = new THREE.Vector3().setFromMatrixPosition(new THREE.Matrix4().copy(m.skeleton.boneInverses[i]).invert()).y; } });
  return y;
}
