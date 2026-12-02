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
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { fitBody, prepPerson, ASSET, setBase } from '../street3d.js';

import { lookFor } from '../street_cast.js';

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
  meanSample: 32,       // px: a texture is averaged at this size for its mean lightness (recolouring keeps its detail)
  lipsTarget: ['mouth/mouth-upperlip-volume-incr', 'mouth/mouth-lowerlip-volume-incr'],
  landmarks: { cheekL: 'cheek/l-cheek-volume-incr', cheekR: 'cheek/r-cheek-volume-incr', eyeL: 'eyes/l-eye-scale-incr', eyeR: 'eyes/r-eye-scale-incr',
    handL: 'hands/l-hand-fingers-length-incr', handR: 'hands/r-hand-fingers-length-incr' },
  slots: { body: 'skin', hair: 'hair', brows: 'brows', eyes: 'eyes', lashes: 'brows', suit: 'suit', shirt: 'shirt', hat: 'hat', shoes: 'shoes', horns: 'horns', tail: 'tail' },
};
const GARMENTS = ['suit', 'shirt', 'hat', 'shoes'];

// ---------------------------------------------------------------- data
const files = new Map(); // url -> Promise<ArrayBuffer|object>
function get(url, type = 'arraybuffer') {
  if (!files.has(url)) files.set(url, new Promise((res, rej) => { const l = new THREE.FileLoader(); l.setResponseType(type); l.load(url, res, undefined, rej); }));
  return files.get(url);
}
/** Forget loaded data (the designer closed and nobody wears a design): it is reloaded when next needed. */
export function dropData() { files.clear(); libP = null; persons.clear(); }

let libP = null;
/** The morph library: { targets: Map(name -> { idx: Uint16Array, d: Float32Array (metres) }), joints, count }. */
export function loadLibrary(base) {
  return libP ??= (async () => {
    const g = await get(`${base}people/morphs.gltf`, 'json'), bin = await get(`${base}people/${g.buffers[0].uri}`);
    const ms = g.nodes[0].scale?.[0] ?? CHAR.morphScale, prim = g.meshes[0].primitives[0], ex = g.meshes[0].extras, targets = new Map();
    prim.targets.forEach((t, k) => {
      const a = g.accessors[t.POSITION], sp = a.sparse; if (!sp) { targets.set(ex.targetNames[k], { idx: new Uint16Array(0), d: new Float32Array(0) }); return; }
      const iv = g.bufferViews[sp.indices.bufferView], vv = g.bufferViews[sp.values.bufferView];
      const idx = new Uint16Array(bin, iv.byteOffset || 0, sp.count).slice(), q = new Int16Array(bin, vv.byteOffset || 0, sp.count * 3), d = new Float32Array(sp.count * 3);
      for (let i = 0; i < d.length; i++) d[i] = (q[i] / 32767) * ms;
      targets.set(ex.targetNames[k], { idx, d });
    });
    return { targets, joints: ex.joints || {}, count: ex.vertices };
  })();
}

const persons = new Map();
/** A packed person's designer data: meta (<name>.json), the base-mesh map per mesh, every base vertex's rest position
 * and the garments' masks over the base vertices. */
export function loadPerson(base, name) {
  if (!persons.has(name)) persons.set(name, (async () => {
    const meta = await get(`${base}people/${name}.json`, 'json');
    const map = await get(`${base}people/${name}/${name}.map.bin`), bb = await get(`${base}people/${name}/${name}.base.bin`);
    const meshes = {};
    for (const t of meta.map || []) {
      if (t.kind === 1) meshes[t.mesh] = { kind: 1, idx: new Uint16Array(map, t.offset, t.count) };
      else { const w = new Int16Array(map, t.offset + t.count * 6, t.count * 3), wf = new Float32Array(t.count * 3); for (let i = 0; i < wf.length; i++) wf[i] = w[i] / t.q; meshes[t.mesh] = { kind: 3, refs: new Uint16Array(map, t.offset, t.count * 3), w: wf }; }
    }
    const B = meta.base, n = B.count, q = new Int16Array(bb, 0, n * 3), pos = new Float32Array(n * 3);
    for (let i = 0; i < pos.length; i++) pos[i] = q[i] / B.q;
    const masks = {}; B.masks.forEach((m, k) => { masks[m] = new Uint8Array(bb, n * 6 + k * n, n); });
    return { meta, meshes, pos, masks, shrinkScale: B.shrink_scale };
  })());
  return persons.get(name);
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
  const meshes = [];
  root.traverse((m) => { if (m.isMesh && data.meshes[m.name]) meshes.push(m); });
  for (const m of meshes) {
    m.geometry = m.geometry.clone(); m.material = m.material.clone(); m.material.userData = { ...m.material.userData };
    const g = m.geometry, pos = g.attributes.position, nor = g.attributes.normal, n = pos.count;
    const toModel = m.isSkinnedMesh ? m.bindMatrix.clone() : m.matrixWorld.clone(), toLocal = toModel.clone().invert();
    const rest = new Float32Array(n * 3), rn = new Float32Array(n * 3), v = new THREE.Vector3(), nm = new THREE.Matrix3().getNormalMatrix(toModel);
    for (let i = 0; i < n; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(toModel); rest.set([v.x, v.y, v.z], i * 3);
      if (nor) { v.fromBufferAttribute(nor, i).applyMatrix3(nm).normalize(); rn.set([v.x, v.y, v.z], i * 3); }
    }
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    if (nor) g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    m.userData.shape = { map: data.meshes[m.name], rest, rn, restFace: nor && g.index ? unit(faceNormals(rest, g.index.array)) : null, toLocal, toModel, nmLocal: new THREE.Matrix3().getNormalMatrix(toLocal), P: new Float32Array(n * 3) };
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
    t.idx.forEach((i, k) => { if (mag[k] < cut) return; const w = mag[k]; for (let r = 0; r < 3; r++) c[r] += (data.pos[i * 3 + r] + D[i * 3 + r]) * w; s += w; });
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
      else for (let i = 0; i < n; i++) for (let j = 0; j < 3; j++) { const wj = map.w[i * 3 + j]; if (!wj) continue; const o3 = map.refs[i * 3 + j] * 3; P[i * 3] += wj * D[o3]; P[i * 3 + 1] += wj * D[o3 + 1]; P[i * 3 + 2] += wj * D[o3 + 2]; }
      const N2 = S.restFace ? turnNormals(S, P, m.geometry.index.array) : null;
      if (m.name === 'hair') warpHair(P, V, headOf());
      if (m.name === 'brows') warpBrows(P, V);
      if (GARMENTS.includes(m.name) && N2) garment(m.name, P, N2, V, m);
      writeBack(m, P, N2); rep.meshes++;
    }
    // a slot set to 'none' takes that garment off ('keep' wears the model's own)
    for (const m of meshes) if (GARMENTS.includes(m.name)) m.visible = V[m.name] !== 'none';
    // skin under the clothes: each worn garment's mask (plus more where a garment was pulled in tight)
    const extra = {}; for (const s of GARMENTS) { const f = V[`${s}_fit`]; if (f < 0) extra[s] = -f * CHAR.fitPush * CHAR.fitTightSink; }
    if (body) { const g = body.geometry; g.userData.rest = Float32Array.from(g.attributes.position.array); delete g.userData.fit; }
    if (body) body.userData.fitExtra = extra;
    fitBody(root, { extra });
    const r = shapeBones(root, boneShapes(spec, WB_CONTROLS), joints(w));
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
          let wf = 0; for (let k = 0; k < 4; k++) { const b = si.getComponent(v, k); if (b === fa || b === hand) wf += sw.getComponent(v, k); }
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
    const hair = mat('hair'), hb = meshes.find((m) => m.name === 'hair');
    if (hair) { let top = -Infinity, lo = Infinity; const P = hb.userData.shape.P; for (let i = 1; i < P.length; i += 3) { top = Math.max(top, P[i]); lo = Math.min(lo, P[i]); }
      const k = hb.userData.shape.toLocal; const tl = new THREE.Vector3(0, top, 0).applyMatrix4(k).y, ll = new THREE.Vector3(0, lo, 0).applyMatrix4(k).y;
      recolour(hair, col('hair_color'), { tip: col('hair_tip'), tipMix: V.hair_tip_mix, gradTop: tl, gradLen: Math.max(1e-3, tl - ll) }); }
    recolour(mat('brows'), col('brow_color')); recolour(mat('lashes'), col('brow_color'));
    const eyes = mat('eyes'); if (eyes) setTint(eyes, { radial: isWhite(col('iris')) && isWhite(col('sclera')) && V.iris_size === 1 ? 0 : 1, radialSize: 0.16 * V.iris_size, inner: col('iris'), outer: col('sclera') });
    for (const g of GARMENTS) { const m = mat(g); if (!m) continue; recolour(m, col(`${g}_color`), { color2: col(`${g}_color2`), pattern: col(`${g}_pattern`), patternScale: V[`${g}_pattern_scale`], patternTurn: V[`${g}_pattern_turn`] }); }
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
  return { root, apply, meshes, dispose() { for (const m of meshes) { m.geometry.dispose(); m.material.dispose(); } if (tail) { tail.geometry.dispose(); tail.material.dispose(); } } };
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
  const sh = makeShaper(g.scene, data, lib), rep = sh.apply(design);
  return { scene: g.scene, animations: shapedClips(g.animations, rep, restHip), shaper: sh, base };
}
/** The hips' height at rest (m), from the skeleton's bind. */
export function hipY(root) {
  let y = 0; root.traverse((m) => { if (!y && m.isSkinnedMesh) { const i = m.skeleton.bones.findIndex((b) => b.name === 'Hips'); if (i >= 0) y = new THREE.Vector3().setFromMatrixPosition(new THREE.Matrix4().copy(m.skeleton.boneInverses[i]).invert()).y; } });
  return y;
}
