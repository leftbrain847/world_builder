// Characters: a spec of slider values, colours and choices (see character_controls.js) applied to a rigged model.
//
//   const spec = newCharacter({ values: { height: 1.2, b_head: 1.6 }, colors: { skin: '#3a6fd8' } });
//   const report = applyCharacter(root, spec, { materials: { skin: [bodyMaterial] } });
//
// Three ways a value reaches the model, all game-agnostic:
//   - morph controls set morphTargetInfluences on meshes that carry the targets (morphTargetDictionary), or, for a
//     geometry with `userData.sparseMorphs` (rest positions plus sparse per-target deltas), bake them on the CPU: no
//     GPU morph textures, so a hundred targets cost nothing per frame (bakeMorphs).
//   - bone controls scale bones about their own joints, without touching the clips: the scale goes into the skeleton's
//     inverse bind matrices (so it reaches only the vertices that bone moves) and the children's joint offsets
//     (so they follow), and `joints` (model-space joint moves, from a morph build) shift the binds too.
//   - colour controls go to the materials named by their slot, through a tint shader (tintable/setTint) when the
//     material has one, else material.color.
// Param and choice controls are the game's own (a hair warp, a garment): characterValues hands them over.
import * as THREE from 'three';
import { CHARACTER, CHARACTER_CONTROLS } from './character_controls.js';

export { CHARACTER, CHARACTER_CONTROLS };

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isHex = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);

/** The defaults: { values: {id: n}, colors: {id: '#hex'}, choices: {id: 'preset'} }. */
export function characterDefaults(controls = CHARACTER_CONTROLS) {
  const out = { values: {}, colors: {}, choices: {} };
  for (const c of controls) {
    if (c.kind === 'color') out.colors[c.id] = c.default;
    else if (c.kind === 'choice') out.choices[c.id] = c.default;
    else out.values[c.id] = c.default;
  }
  return out;
}

/** A control's value in a spec (the default when missing or wrong). */
export function controlValue(spec, c) {
  if (c.kind === 'color') { const v = spec?.colors?.[c.id]; return isHex(v) ? v.toLowerCase() : c.default; }
  if (c.kind === 'choice') { const v = spec?.choices?.[c.id]; return typeof v === 'string' && v && (!c.options || c.options.includes(v)) ? v : c.default; }
  const v = spec?.values?.[c.id]; return isNum(v) ? Math.min(c.max, Math.max(c.min, v)) : c.default;
}

/** A copy of spec with every control in range (numbers clamped, bad colours and choices back to the default) and
 * unknown control ids dropped. Other keys (kind, id, name, base, extra...) are kept as they are. */
export function clampCharacter(spec = {}, controls = CHARACTER_CONTROLS) {
  const out = { ...spec, values: {}, colors: {}, choices: {} };
  for (const c of controls) {
    const v = controlValue(spec, c), bag = c.kind === 'color' ? 'colors' : c.kind === 'choice' ? 'choices' : 'values';
    const given = spec?.[bag]?.[c.id];
    if (given !== undefined || v !== c.default) out[bag][c.id] = v;
  }
  return out;
}

/** Only the values that differ from the defaults (what a save needs to keep). */
export function characterDiff(spec, controls = CHARACTER_CONTROLS) {
  const out = { values: {}, colors: {}, choices: {} };
  for (const c of controls) {
    const v = controlValue(spec, c); if (v === c.default) continue;
    out[c.kind === 'color' ? 'colors' : c.kind === 'choice' ? 'choices' : 'values'][c.id] = v;
  }
  return out;
}

/** Every value, flat: { id: number | '#hex' | 'preset' }. */
export function characterValues(spec, controls = CHARACTER_CONTROLS) {
  return Object.fromEntries(controls.map((c) => [c.id, controlValue(spec, c)]));
}

/** Morph target weights from the morph controls: Map(target -> weight). Targets two controls share add up. */
export function morphWeights(spec, controls = CHARACTER_CONTROLS) {
  const w = new Map();
  for (const c of controls) {
    if (c.kind !== 'morph') continue;
    const v = controlValue(spec, c); if (!v) continue;
    for (const t of v > 0 ? c.pos : c.neg) w.set(t, (w.get(t) || 0) + Math.abs(v));
  }
  return w;
}

/** Bone shapes from the bone controls: Map(bone -> { length, girth, size }), factors multiplied where controls share a bone. */
export function boneShapes(spec, controls = CHARACTER_CONTROLS) {
  const out = new Map();
  for (const c of controls) {
    if (c.kind !== 'bone') continue;
    const v = controlValue(spec, c); if (v === 1) continue;
    for (const b of c.bones) { const s = out.get(b) || { length: 1, girth: 1, size: 1 }; s[c.mode] *= v; out.set(b, s); }
  }
  return out;
}

/** The scale for one bone's shape in its own frame: `size` uniformly, `length` along axis (unit, bone-local), `girth` across it. */
export function shapeMatrix(axis, { length = 1, girth = 1, size = 1 } = {}, out = new THREE.Matrix4()) {
  const a = axis, g = girth * size, d = (length - girth) * size;
  return out.set(
    g + d * a.x * a.x, d * a.x * a.y, d * a.x * a.z, 0,
    d * a.y * a.x, g + d * a.y * a.y, d * a.y * a.z, 0,
    d * a.z * a.x, d * a.z * a.y, g + d * a.z * a.z, 0,
    0, 0, 0, 1);
}

/**
 * Sparse CPU morphs. sm = { rest: Float32Array (xyz per vertex), targets: Map(name -> { idx: Uint32Array|Uint16Array
 * (vertex), d: Float32Array (xyz per entry) }) }. Writes rest + sum(weight * delta) into out (a Float32Array the
 * size of rest) and returns it. Only targets with a weight are read, so cost follows what is set, not what exists.
 */
export function bakeMorphs(sm, weights, out = new Float32Array(sm.rest.length)) {
  out.set(sm.rest);
  for (const [name, w] of weights) {
    const t = sm.targets.get(name); if (!t || !w) continue;
    const { idx, d } = t;
    for (let k = 0; k < idx.length; k++) { const o = idx[k] * 3; out[o] += w * d[k * 3]; out[o + 1] += w * d[k * 3 + 1]; out[o + 2] += w * d[k * 3 + 2]; }
  }
  return out;
}

/** Face-weighted vertex normals for positions P and triangle indices I (no seam welding). */
export function faceNormals(P, I, out = new Float32Array(P.length)) {
  out.fill(0);
  for (let t = 0; t < I.length; t += 3) {
    const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const o of [a, b, c]) { out[o] += nx; out[o + 1] += ny; out[o + 2] += nz; }
  }
  return out;
}

/**
 * Morph a geometry's positions on the CPU from its `userData.sparseMorphs` and turn its normals by how much the
 * surface turned: n = normalize(n_rest + (n'(morphed) - n'(rest))), with n' the unwelded face normals. Authored normals
 * (smooth across UV seams) are kept where nothing moves. A quantized geometry is first given float attributes.
 */
export function bakeGeometry(geo, weights) {
  const sm = geo.userData.sparseMorphs; if (!sm) return false;
  const pos = floatAttr(geo, 'position'), nor = geo.attributes.normal && floatAttr(geo, 'normal');
  bakeMorphs(sm, weights, pos.array);
  pos.needsUpdate = true;
  if (nor && geo.index) {
    sm.restNormals ||= Float32Array.from(nor.array);
    sm.restFace ||= unit(faceNormals(sm.rest, geo.index.array));
    const now = unit(faceNormals(pos.array, geo.index.array)), N = nor.array, R = sm.restNormals, F = sm.restFace;
    for (let i = 0; i < N.length; i += 3) {
      const x = R[i] + now[i] - F[i], y = R[i + 1] + now[i + 1] - F[i + 1], z = R[i + 2] + now[i + 2] - F[i + 2], l = Math.hypot(x, y, z) || 1;
      N[i] = x / l; N[i + 1] = y / l; N[i + 2] = z / l;
    }
    nor.needsUpdate = true;
  }
  geo.computeBoundingSphere(); geo.computeBoundingBox();
  return true;
}
function unit(N) { for (let i = 0; i < N.length; i += 3) { const l = Math.hypot(N[i], N[i + 1], N[i + 2]) || 1; N[i] /= l; N[i + 1] /= l; N[i + 2] /= l; } return N; }
/** The attribute as plain floats (dequantized), replaced on the geometry if it was not. */
export function floatAttr(geo, name) {
  const a = geo.attributes[name];
  if (a.array instanceof Float32Array && !a.normalized && a.itemSize === 3 && !a.isInterleavedBufferAttribute) return a;
  const out = new Float32Array(a.count * 3);
  for (let i = 0; i < a.count; i++) { out[i * 3] = a.getX(i); out[i * 3 + 1] = a.getY(i); out[i * 3 + 2] = a.getZ(i); }
  const f = new THREE.BufferAttribute(out, 3); geo.setAttribute(name, f); return f;
}

// ---- bones --------------------------------------------------------------------------------------------------------
const REST = new WeakMap(); // bone -> { position }, skeleton -> [inverse bind matrices as built]
function restOf(skel) {
  let r = REST.get(skel);
  if (!r) { r = skel.boneInverses.map((m) => m.clone()); REST.set(skel, r); }
  for (const b of skel.bones) if (!REST.has(b)) REST.set(b, { position: b.position.clone() });
  return r;
}
/** The rest pose a skeleton was built with (inverse binds, joint offsets), put back. */
export function resetBones(root) {
  root.traverse((o) => { if (!o.isSkinnedMesh) return; const r = REST.get(o.skeleton); if (!r) return;
    o.skeleton.boneInverses.forEach((m, i) => m.copy(r[i])); for (const b of o.skeleton.bones) b.position.copy(REST.get(b).position); });
}

const _m = new THREE.Matrix4(), _m2 = new THREE.Matrix4(), _v = new THREE.Vector3(), _v2 = new THREE.Vector3();
/**
 * Shape a skeleton: shapes Map(bone name -> {length, girth, size}), joints Map(bone name -> Vector3 model-space move of
 * its joint at rest). Every skinned mesh under root is changed (they may hold separate Skeleton objects over the same
 * bones). Returns { bones: n, lift } where lift is how far the lowest foot joint rose at rest (m; negative = sank):
 * a game raises the root by -lift, or scales a root-motion track, to keep the feet on the ground.
 */
export function shapeBones(root, shapes = new Map(), joints = new Map(), o = {}) {
  const skins = []; root.traverse((x) => { if (x.isSkinnedMesh) skins.push(x); });
  if (!skins.length) return { bones: 0, lift: 0 };
  const feet = o.feet || ['LeftFoot', 'RightFoot', 'LeftToeBase', 'RightToeBase'];
  const sk0 = skins[0].skeleton, inv0 = restOf(sk0);
  const bind = (i) => _m2.copy(inv0[i]).invert(); // bone i's rest world (mesh bind space)
  const lowest = (pos) => { let lo = Infinity; for (const n of feet) { const i = sk0.bones.findIndex((b) => b.name === n); if (i >= 0) lo = Math.min(lo, pos(i)); } return lo; };
  const before = lowest((i) => bind(i).elements[13]);
  // joint moves: each bone's bind shifts by its own move; its local offset by its move less its parent's, in the parent's frame
  const move = (b) => joints.get(b.name) || null;
  // 'size' carries down the chain: a big hand has big fingers (each bone scales about its own joint, and the
  // children's offsets scale with their parent, so the whole branch grows about the top sized joint)
  const eff = new Map();
  for (const b of sk0.bones) {
    let up = 1; for (let x = b.parent; x?.isBone; x = x.parent) up *= shapes.get(x.name)?.size ?? 1;
    const s = shapes.get(b.name); if (s || up !== 1) eff.set(b.name, { length: s?.length ?? 1, girth: s?.girth ?? 1, size: (s?.size ?? 1) * up });
  }
  shapes = eff;
  for (const sk of new Set(skins.map((s) => s.skeleton))) {
    const inv = restOf(sk);
    sk.bones.forEach((b, i) => {
      const d = move(b), s = shapes.get(b.name);
      const m = sk.boneInverses[i].copy(inv[i]);
      if (d) m.multiply(_m.makeTranslation(-d.x, -d.y, -d.z)); // B' = T(d) B  ->  B'^-1 = B^-1 T(-d)
      if (s) m.premultiply(shapeMatrix(axisOf(b), s, _m)); // scale in the bone's own frame, about its joint
    });
  }
  let n = 0;
  sk0.bones.forEach((b, i) => {
    const rp = REST.get(b).position, p = b.parent?.isBone ? b.parent : null;
    b.position.copy(rp);
    if (p) {
      const pi = sk0.bones.indexOf(p), dc = move(b), dp = move(p);
      if ((dc || dp) && pi >= 0) { // the offset change in the parent's rest frame (rotation only; binds carry no scale here)
        _v.set(0, 0, 0); if (dc) _v.add(dc); if (dp) _v.sub(dp);
        _m.copy(inv0[pi]).setPosition(0, 0, 0); _v.applyMatrix4(_m); b.position.add(_v);
      }
      const ps = shapes.get(p.name); if (ps) b.position.applyMatrix4(shapeMatrix(axisOf(p), ps, _m));
    }
    if (shapes.has(b.name) || move(b)) n++;
  });
  // the lowest foot joint at rest, after: walk each foot's chain from the root with the new offsets
  root.updateMatrixWorld(true);
  const after = lowest((i) => {
    const chain = []; for (let x = sk0.bones[i]; x?.isBone; x = x.parent) chain.unshift(x);
    _m.copy(bind(sk0.bones.indexOf(chain[0]))); const d0 = move(chain[0]); if (d0) _m.premultiply(_m2.makeTranslation(d0.x, d0.y, d0.z));
    for (const x of chain.slice(1)) _m.multiply(_m2.compose(x.position, x.quaternion, x.scale));
    return _m.elements[13];
  });
  return { bones: n, lift: Number.isFinite(before) && Number.isFinite(after) ? after - before : 0 };
}
/** A bone's own axis (local): toward its first child bone, else +Y. */
export function axisOf(b) {
  const c = b.children.find((x) => x.isBone); const r = c ? REST.get(c)?.position || c.position : null;
  return r && r.lengthSq() > 1e-12 ? _v2.copy(r).normalize() : _v2.set(0, 1, 0);
}

// ---- tint shader --------------------------------------------------------------------------------------------------
/** What a tint does, per material. Colours are THREE.Color; `mix` 0 leaves the texture as it was. */
export const TINT = {
  defaults: () => ({ color: new THREE.Color(1, 1, 1), color2: new THREE.Color(1, 1, 1), mix: 0, hue: 0, sat: 1, light: 1,
    pattern: 0, patternScale: 1, patternTurn: 0, tip: new THREE.Color(1, 1, 1), tipMix: 0, gradTop: 0, gradLen: 1,
    spots: 0, spotAge: 0, radial: 0, radialSize: 1, inner: new THREE.Color(1, 1, 1), outer: new THREE.Color(1, 1, 1), decals: [], meanL: 0.5 }),
  /** Pattern ids for the shader (a game's choice names map to these). */
  patterns: { plain: 0, stripes: 1, pinstripe: 2, checks: 3, plaid: 4, dots: 5 },
  maxDecals: 16,
  /** Base pattern repeat on the texture (UV units), times patternScale. */
  patternRepeat: 24,
};
const GLSL = `
uniform vec3 tC1; uniform vec3 tC2; uniform vec4 tHSL; uniform vec4 tPat; uniform vec3 tTip; uniform vec3 tGrad; uniform vec2 tSpots;
uniform vec3 tRad; uniform vec3 tIn; uniform vec3 tOut; uniform vec4 tDec[${TINT.maxDecals}]; uniform vec4 tDecC[${TINT.maxDecals}]; uniform float tMeanL;
varying vec3 tObj; varying vec2 tUv;
vec3 tRgb2hsv(vec3 c){ vec4 K=vec4(0.,-1./3.,2./3.,-1.); vec4 p=mix(vec4(c.bg,K.wz),vec4(c.gb,K.xy),step(c.b,c.g)); vec4 q=mix(vec4(p.xyw,c.r),vec4(c.r,p.yzx),step(p.x,c.r)); float d=q.x-min(q.w,q.y); return vec3(abs(q.z+(q.w-q.y)/(6.*d+1e-10)),d/(q.x+1e-10),q.x); }
vec3 tHsv2rgb(vec3 c){ vec3 p=abs(fract(c.xxx+vec3(1.,2./3.,1./3.))*6.-3.); return c.z*mix(vec3(1.),clamp(p-1.,0.,1.),c.y); }
float tHash(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
float tPattern(vec2 uv){
  float k=tPat.x; if(k<0.5) return 0.; float a=radians(tPat.z); vec2 q=mat2(cos(a),-sin(a),sin(a),cos(a))*uv*${TINT.patternRepeat.toFixed(1)}*tPat.y;
  if(k<1.5) return step(0.5,fract(q.x));
  if(k<2.5) return 1.-smoothstep(0.04,0.09,abs(fract(q.x)-0.5));
  if(k<3.5) return mod(floor(q.x)+floor(q.y),2.);
  if(k<4.5) return clamp(step(0.7,fract(q.x))+step(0.7,fract(q.y))*0.6+(1.-smoothstep(0.02,0.05,abs(fract(q.x*3.)-0.5)))*0.4,0.,1.);
  return 1.-smoothstep(0.22,0.28,length(fract(q)-0.5));
}`;
/** Give a material the tint uniforms (once). Idempotent; returns the material. Keeps any onBeforeCompile it had. */
export function tintable(material) {
  if (material.userData.tint) return material;
  const t = material.userData.tint = TINT.defaults();
  const u = material.userData.tintUniforms = {
    tC1: { value: new THREE.Vector3(1, 1, 1) }, tC2: { value: new THREE.Vector3(1, 1, 1) }, tHSL: { value: new THREE.Vector4(0, 1, 1, 0) },
    tPat: { value: new THREE.Vector4(0, 1, 0, 0) }, tTip: { value: new THREE.Vector3(1, 1, 1) }, tGrad: { value: new THREE.Vector3(0, 1, 0) },
    tSpots: { value: new THREE.Vector2(0, 0) }, tRad: { value: new THREE.Vector3(0, 1, 0) }, tIn: { value: new THREE.Vector3(1, 1, 1) }, tOut: { value: new THREE.Vector3(1, 1, 1) },
    tDec: { value: Array.from({ length: TINT.maxDecals }, () => new THREE.Vector4(0, 0, 0, 0)) }, tDecC: { value: Array.from({ length: TINT.maxDecals }, () => new THREE.Vector4(0, 0, 0, 0)) },
    tMeanL: { value: 0.5 },
  };
  const prev = material.onBeforeCompile;
  material.onBeforeCompile = (sh, r) => {
    prev?.call(material, sh, r);
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 tObj; varying vec2 tUv;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\ntObj = transformed;\n#ifdef USE_UV\ntUv = uv;\n#else\ntUv = vec2(0.);\n#endif');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>\n${GLSL}`)
      .replace('#include <map_fragment>', `#include <map_fragment>
  {
    vec3 c = diffuseColor.rgb; float L = dot(c, vec3(0.299,0.587,0.114)); float rel = L / max(tMeanL, 0.02);
    if (tRad.x > 0.5) { float r = length(tUv - vec2(0.5)) / max(tRad.y, 0.05); vec3 rc = mix(tIn, tOut, smoothstep(0.85, 1.0, r)); c = mix(c, rel * rc, tRad.z); }
    float p = tPattern(tUv);
    vec3 base = rel * mix(tC1, tC2, max(p * tPat.w, (1. - smoothstep(0.12, 0.32, L)) * 0.6 * step(0.5, tPat.w)));
    float g = clamp((tGrad.x - tObj.y) / max(tGrad.y, 1e-3), 0., 1.);
    base = mix(base, rel * tTip, g * tGrad.z);
    c = mix(c, base, tHSL.w);
    vec3 h = tRgb2hsv(c); h.x = fract(h.x + tHSL.x); h.y = clamp(h.y * tHSL.y, 0., 1.); h.z *= tHSL.z; c = tHsv2rgb(h);
    if (tSpots.x + tSpots.y > 0.) { vec2 cell = floor(tUv * 420.); float n = tHash(cell); float f = step(1. - 0.25 * tSpots.x, n) * tSpots.x;
      vec2 cell2 = floor(tUv * 90.); float n2 = tHash(cell2 + 7.); float a = step(1. - 0.2 * tSpots.y, n2) * tSpots.y * 0.6;
      c *= 1. - 0.35 * f; c = mix(c, c * vec3(0.62, 0.48, 0.36), a); }
    for (int i = 0; i < ${TINT.maxDecals}; i++) { vec4 d = tDec[i]; if (d.w <= 0.) continue; float k = 1. - smoothstep(0.35, 1., length(tObj - d.xyz) / d.w); c = mix(c, tDecC[i].rgb * mix(1., rel, 0.5), k * tDecC[i].w); }
    diffuseColor.rgb = c;
  }`);
  };
  const key = material.customProgramCacheKey?.bind(material);
  material.customProgramCacheKey = () => `${key ? key() : ''}|tint`;
  material.needsUpdate = true;
  return material;
}
/** Set a tintable material's tint (any subset of TINT.defaults() keys; colours as THREE.Color or '#hex'). */
export function setTint(material, o) {
  tintable(material);
  const t = material.userData.tint, u = material.userData.tintUniforms, col = (x) => (x instanceof THREE.Color ? x : new THREE.Color(x));
  for (const [k, v] of Object.entries(o)) {
    if (v === undefined) continue;
    if (['color', 'color2', 'tip', 'inner', 'outer'].includes(k)) t[k] = col(v).clone(); else if (k === 'pattern' && typeof v === 'string') t[k] = TINT.patterns[v] ?? 0; else t[k] = v;
  }
  u.tC1.value.set(t.color.r, t.color.g, t.color.b); u.tC2.value.set(t.color2.r, t.color2.g, t.color2.b);
  u.tHSL.value.set(t.hue, t.sat, t.light, t.mix);
  u.tPat.value.set(t.pattern, t.patternScale, t.patternTurn, t.pattern ? 1 : 0);
  u.tTip.value.set(t.tip.r, t.tip.g, t.tip.b); u.tGrad.value.set(t.gradTop, t.gradLen, t.tipMix);
  u.tSpots.value.set(t.spots, t.spotAge); u.tRad.value.set(t.radial, t.radialSize, t.radial ? 1 : 0);
  u.tIn.value.set(t.inner.r, t.inner.g, t.inner.b); u.tOut.value.set(t.outer.r, t.outer.g, t.outer.b); u.tMeanL.value = t.meanL;
  for (let i = 0; i < TINT.maxDecals; i++) {
    const d = t.decals[i]; const a = u.tDec.value[i], b = u.tDecC.value[i];
    if (!d) { a.set(0, 0, 0, 0); b.set(0, 0, 0, 0); continue; }
    a.set(d.at[0], d.at[1], d.at[2], d.radius); const c = col(d.color); b.set(c.r, c.g, c.b, d.strength ?? 1);
  }
  return material;
}

// ---- the whole spec ---------------------------------------------------------------------------------------------
/**
 * Apply a character spec to a model. o: { controls (default CHARACTER_CONTROLS), morphIndex (Map mesh -> {target:
 * index}; default each mesh's morphTargetDictionary), bones (false to leave the skeleton), joints (Map bone -> Vector3,
 * model-space joint moves the morph build gives for the current weights), materials ({ slot: [materials] } or
 * (slot) => [materials]) }. Pure as far as the spec goes: the same spec on the same model gives the same result, and
 * applying the defaults puts the model back as built. Returns { influences, baked, bones, lift, colors }.
 */
export function applyCharacter(root, spec, o = {}) {
  const controls = o.controls || CHARACTER_CONTROLS, w = morphWeights(spec, controls), rep = { influences: 0, baked: 0, bones: 0, lift: 0, colors: 0 };
  const seen = new Set();
  root.traverse((m) => {
    if (!m.isMesh) return;
    const dict = o.morphIndex?.get?.(m) || m.morphTargetDictionary;
    if (dict && m.morphTargetInfluences) {
      m.morphTargetInfluences.fill(0);
      for (const [t, v] of w) { const i = dict[t]; if (i != null) { m.morphTargetInfluences[i] = v; rep.influences++; } }
    }
    const g = m.geometry; if (g?.userData.sparseMorphs && !seen.has(g)) { seen.add(g); if (bakeGeometry(g, w)) rep.baked++; }
  });
  if (o.bones !== false) { const r = shapeBones(root, boneShapes(spec, controls), o.joints || new Map(), o); rep.bones = r.bones; rep.lift = r.lift; }
  if (o.materials) {
    const get = typeof o.materials === 'function' ? o.materials : (s) => o.materials[s] || [];
    for (const c of controls) {
      if (c.kind !== 'color') continue;
      const ms = get(c.slot) || []; if (!ms.length) continue;
      const v = controlValue(spec, c);
      for (const m of ms) { if (m.userData.tint) setTint(m, { color: v }); else m.color?.set(v); rep.colors++; }
    }
  }
  return rep;
}

// ---- randomise ----------------------------------------------------------------------------------------------------
/**
 * A random spec from rand() (a seeded 0..1 source; never Math.random in a game that replays). o: { wildness 0..1,
 * groups (only these tabs; the rest stay as in o.from), from (the spec to start from), keepChoices (true: leave
 * presets alone) }. At wildness 0 a value stays within CHARACTER.random.tame of the human range round its default; at
 * 1 it can reach the slider's ends.
 */
export function randomCharacter(rand, o = {}, controls = CHARACTER_CONTROLS) {
  const wild = Math.min(1, Math.max(0, o.wildness ?? 0.3)), from = o.from || {}, out = clampCharacter(from, controls), R = CHARACTER.random;
  const only = o.groups ? new Set(o.groups) : null;
  for (const c of controls) {
    if (only && !only.has(c.group)) continue;
    if (c.kind === 'choice') { if (o.keepChoices || !o.options?.[c.slot]?.length) continue; const opts = o.options[c.slot]; out.choices[c.id] = opts[Math.floor(rand() * opts.length)]; continue; }
    if (c.kind === 'color') {
      const base = new THREE.Color(c.default), hsl = {}; base.getHSL(hsl);
      const h = (hsl.h + (rand() - 0.5) * (R.hueTame + wild) + 1) % 1, s = Math.min(1, Math.max(0, hsl.s + (rand() - 0.5) * (0.2 + wild))), l = Math.min(0.95, Math.max(0.05, hsl.l + (rand() - 0.5) * (0.2 + 0.5 * wild)));
      out.colors[c.id] = `#${new THREE.Color().setHSL(h, s, l).getHexString()}`; continue;
    }
    // numbers: a human span round the default (±1 for shapes, a fraction of the range otherwise) widening to the ends
    const human = c.kind === 'morph' ? 1 : (c.max - c.min) / 4, lo = Math.max(c.min, c.default - human), hi = Math.min(c.max, c.default + human);
    const tLo = c.default - (c.default - lo) * R.tame, tHi = c.default + (hi - c.default) * R.tame;
    const a = tLo + (c.min - tLo) * wild, b = tHi + (c.max - tHi) * wild;
    let v = a + (b - a) * rand();
    if (c.kind === 'morph' && c.min >= 0) v = rand() < 0.15 + 0.5 * wild ? v : 0; // one-sided extras (cat ears) only now and then
    const st = c.step || CHARACTER.step; out.values[c.id] = Math.round(v / st) * st;
  }
  return clampCharacter(out, controls);
}
