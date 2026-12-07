// Figures: rigged people dressed by a kit's outfit, shaped by character specs, in detail levels, for crowds.
//
//   const assets = await loadFigureAssets({ body: 'kits/football/assets/players/body.gltf', skins: { light: url, ... } });
//   const assets = await readFigureAssets({ body: 'players/body.gltf', read, skins: { light: bytes } });   // no request code
//   const team = teamCache();                                       // shared per team: atlas, outfit material, pieces
//   const fig = makeFigure(assets, { spec, skin: 'dark', outfit, team, names, device: 'phone' });
//   scene.add(fig.root);  fig.update(camera.position);              // each frame (or when the camera moves): detail level
//
// The body asset is one skinned glTF (players.py): meshes `body` (full), `body_lod1`, `body_lod2`, `eyes`, on one
// skeleton, plus `<name>.morphs.json/.bin` (a sparse morph set for the character controls it supports). An outfit (a
// kit's recipe; kits/football/outfit.js) gives garments for gear.js, a material recipe, atlas items, prints and rigid
// pieces (a helmet). Geometry is shared by every figure with the same body spec and outfit shape; materials by every
// figure on a team (a figure's own prints ride a cheap clone).
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { parseGltf, dataUriBytes } from './gltf.js';
import { readUrl, textureUrl } from './asset_urls.js';
import { applyCharacter, bakeGeometry, morphWeights } from './characters.js';
import { prepareFaceAssets, bakeFace, faceParts } from './face_render.js';
import {
  GEAR, dequantizeSkinned, readMorphSet, attachMorphs, morphJoints, restJoints, gearContext, garmentShell, mergeShells, coverBody,
  weldMap, comp, loftShell, bodyProfile, garmentMaterial, outfitFor, textAtlas, blockGlyph, attachToBone, pickLod, paintedShellMaterial, sceneCost,
} from './gear.js';

export const FIGURES = {
  /** Which body mesh each detail level uses, per device. */
  levels: { phone: ['body', 'body_lod1', 'body_lod2'], desktop: ['body', 'body_lod1', 'body_lod2'] },
  /** Rigid pieces' detail per level. */
  pieceDetail: ['near', 'far', 'far'],
  /** Eyes only at the nearest level. */
  eyesUpTo: 0,
  /**
   * Skin shading. The skin textures are small (phone memory), so up close the shader adds what they lack: `sharpen`
   * (an unsharp mask of the colour at the texture's own texel, `texel` px), `pores` (a fine procedural bump at
   * `poreScale` cells across the texture, faded out where a cell is smaller than a pixel) and `poreRough` (pores are a
   * touch rougher). All of it fades with distance on its own, so far figures cost the same.
   */
  skin: { roughness: 0.52, normalScale: 0.6, sharpen: 0.45, texel: 512, pores: 0.4, poreScale: 1400, poreRough: 0.08 },
  eye: { iris: '#4a3324', sclera: '#e9e4dc', size: 128 },
  /** Bones left out of the body's torso profile (gear.js bodyProfile): the arms. */
  limbs: ['LeftArm', 'LeftForeArm', 'LeftHand', 'LThumb', 'LeftFingerBase', 'LeftHandFinger1', 'RightArm', 'RightForeArm', 'RightHand', 'RThumb', 'RightFingerBase', 'RightHandFinger1'],
  /** A relaxed hand at rest (clips set their own): bone -> [axis (bone space), degrees]. */
  restCurl: { LeftHandFinger1: [[0, 0, 1], 28], RightHandFinger1: [[0, 0, 1], -28], LThumb: [[0, 0, 1], 10], RThumb: [[0, 0, 1], -10] },
};

/**
 * Load the body asset, its morph set and skin textures by URL. o: { body: url of the .gltf, morphs (default: beside
 * it), skins: { tone: url }, normal: url, read: async (url) => ArrayBuffer (for node), textures: false to skip images }.
 * Files are read through three's FileLoader and images through its TextureLoader unless `read` is given (images still
 * load by URL). A game that must bundle no request code calls readFigureAssets instead (this function references
 * src/asset_urls.js; that one does not).
 */
export function loadFigureAssets(o) {
  return readFigureAssets({ ...o, read: o.read || readUrl, texture: o.texture || textureUrl });
}

/**
 * The same assets from bytes the caller supplies, with no request code anywhere on the path. o: {
 *   body: path of the .gltf (its directory is where the buffer and morph set are read from),
 *   read: async (path) => ArrayBuffer (the .gltf, its .bin, the morph set, and skins given as paths),
 *   gltf: an already-parsed glTF ({ scene }) instead of reading `body`; parse: async (bytes, { read, base }) => { scene }
 *     (default: src/gltf.js parseGltf; pass three's GLTFLoader.parseAsync if you prefer it),
 *   morphs: { json, bin } paths (default: <body>.morphs.json / .bin beside it) or { set } (a readMorphSet result),
 *   skins: { tone: image }, normal: image, where an image is a THREE.Texture, an ImageBitmap / image / canvas, bytes
 *     (ArrayBuffer, typed array, Blob), a data: URL, or a path read through `read`,
 *   texture: async (url) => THREE.Texture for images given as paths (loadFigureAssets sets TextureLoader's),
 *   decode: async (bytes, mime) => ImageBitmap (default createImageBitmap), textures: false to skip images }.
 */
export async function readFigureAssets(o) {
  const read = o.read || (() => { throw new Error('readFigureAssets needs read (or gltf and morphs.set)'); });
  const body = o.body || '', base = body.replace(/[^/]*$/, ''), stem = body.replace(/^.*\//, '').replace(/\.gltf$/, '');
  const [gltf, set] = await Promise.all([
    o.gltf || read(body).then((bytes) => (o.parse || parseGltf)(bytes, { read, base })),
    o.morphs?.set || Promise.all([read(o.morphs?.json || `${base}${stem}.morphs.json`), read(o.morphs?.bin || `${base}${stem}.morphs.bin`)])
      .then(([mj, mb]) => readMorphSet(JSON.parse(new TextDecoder().decode(mj)), mb)),
  ]);
  const meshes = {}; let skeleton = null;
  gltf.scene.traverse((m) => { if (m.isSkinnedMesh) { meshes[m.name] = m; skeleton ||= m.skeleton; } });
  const unitOf = (n) => set.meshes[n] || set.meshes.body || { unit: [1, 1, 1], offset: [0, 0, 0] };
  for (const [n, m] of Object.entries(meshes)) {
    dequantizeSkinned(m, unitOf(n).unit, unitOf(n).offset);
    if (set.meshes[n]) attachMorphs(m.geometry, set, n);
  }
  const image = (src) => textureFrom(src, { read, texture: o.texture, decode: o.decode });
  const skins = {};
  if (o.textures !== false && o.skins) {
    for (const [tone, src] of Object.entries(o.skins)) { const t = await image(src); t.colorSpace = THREE.SRGBColorSpace; t.flipY = false; skins[tone] = t; }
  }
  let normal = null;
  if (o.textures !== false && o.normal) { normal = await image(o.normal); normal.flipY = false; }
  return prepareFaceAssets({ gltf, meshes, skeleton, morphs: set, skins, normal, joints: restJoints(Object.values(meshes)[0]), cache: new Map(), materials: new Map() });
}

const MIME = { webp: 'image/webp', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', avif: 'image/avif' };

/**
 * A texture from whatever the caller has: a THREE.Texture (as is), an ImageBitmap / image / canvas, bytes (ArrayBuffer,
 * typed array, Blob), a data: URL, or a path (o.texture(path) when given, else read through o.read). o: { read,
 * texture, decode: async (bytes, mime) => ImageBitmap }. Bytes decode with createImageBitmap (no request).
 */
export async function textureFrom(src, o = {}) {
  if (src?.isTexture) return src;
  let mime = '';
  if (typeof src === 'string') {
    if (src.startsWith('data:')) { mime = /^data:([^;,]*)/.exec(src)[1]; src = dataUriBytes(src); }
    else if (o.texture) return o.texture(src);
    else { mime = MIME[src.replace(/[?#].*$/, '').replace(/^.*\./, '').toLowerCase()] || ''; if (!o.read) throw new Error(`no read for image ${src}`); src = await o.read(src); }
  }
  if (src instanceof ArrayBuffer || ArrayBuffer.isView(src) || (typeof Blob !== 'undefined' && src instanceof Blob)) {
    const decode = o.decode || ((bytes, type) => createImageBitmap(bytes instanceof Blob ? bytes : new Blob([bytes], { type }), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }));
    src = await decode(src, mime);
  }
  const t = new THREE.Texture(src); t.needsUpdate = true; return t;
}

/** A GLB (binary glTF) from a glTF's JSON and its one buffer. */
export function glb(json, bin) {
  const pad = (n) => (n + 3) & ~3, js = new TextEncoder().encode(JSON.stringify(json)), jl = pad(js.length), bl = pad(bin.byteLength);
  const out = new ArrayBuffer(12 + 8 + jl + 8 + bl), dv = new DataView(out), u8 = new Uint8Array(out);
  dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, out.byteLength, true);
  dv.setUint32(12, jl, true); dv.setUint32(16, 0x4e4f534a, true); u8.set(js, 20); u8.fill(0x20, 20 + js.length, 20 + jl);
  dv.setUint32(20 + jl, bl, true); dv.setUint32(24 + jl, 0x004e4942, true); u8.set(new Uint8Array(bin), 28 + jl);
  return out;
}

/** One shared cache per team (atlas, outfit material, rigid pieces). */
export function teamCache() { return { atlas: null, material: null, pieces: new Map(), names: [] }; }

const specKey = (spec) => JSON.stringify(Object.entries(spec?.values || {}).sort());

/**
 * A body shaped by a spec's morph controls, per detail level: geometry baked on the CPU (shared by every figure with
 * this spec), its joint moves, and its rest joints (for gear). Cached on the assets.
 */
export function bodyFor(assets, spec) {
  const key = `body|${specKey(spec)}`; let b = assets.cache.get(key); if (b) return b;
  const w = morphWeights(spec), moves = morphJoints(assets.morphs, w), geos = {};
  for (const [n, m] of Object.entries(assets.meshes)) {
    const src = m.geometry;
    if (!src.userData.sparseMorphs || !w.size) { geos[n] = src; continue; }
    const g = new THREE.BufferGeometry();
    for (const [a, attr] of Object.entries(src.attributes)) g.setAttribute(a, a === 'position' || a === 'normal' ? attr.clone() : attr);
    g.setIndex(src.index); g.userData.sparseMorphs = src.userData.sparseMorphs;
    bakeGeometry(g, w); delete g.userData.sparseMorphs; geos[n] = g;
  }
  // eyes ride the head: move them with the Head joint's move (unless the morph set moves them itself)
  if (geos.eyes && moves.get('Head') && !assets.meshes.eyes?.geometry.userData.sparseMorphs) {
    const g = geos.eyes === assets.meshes.eyes?.geometry ? assets.meshes.eyes.geometry.clone() : geos.eyes; const d = moves.get('Head');
    g.translate(d.x, d.y, d.z); geos.eyes = g;
  }
  const joints = {}; for (const [n, v] of Object.entries(assets.joints)) joints[n] = v.clone().add(moves.get(n) || new THREE.Vector3());
  b = { geos, moves, joints, ctx: gearContext(joints) }; assets.cache.set(key, b); return b;
}

/** The head's box at rest (metres): skin mostly on the Head bone. -> { center: [x, y, z], size: [w, h, d] }. */
export function headFit(geometry, skeleton) {
  const hi = skeleton.bones.findIndex((b) => b.name === 'Head'), P = geometry.attributes.position, si = geometry.attributes.skinIndex, sw = geometry.attributes.skinWeight;
  const box = new THREE.Box3(), v = new THREE.Vector3();
  for (let i = 0; i < P.count; i++) { let w = 0; for (let k = 0; k < 4; k++) if (comp(si, i, k) === hi) w += comp(sw, i, k); if (w > 0.6) box.expandByPoint(v.fromBufferAttribute(P, i)); }
  const c = box.getCenter(new THREE.Vector3()), s = box.getSize(new THREE.Vector3());
  // the chin: the lowest head skin in front of the face's middle
  let chin = null;
  for (let i = 0; i < P.count; i++) {
    let w = 0; for (let k = 0; k < 4; k++) if (comp(si, i, k) === hi) w += comp(sw, i, k);
    if (w > 0.6 && Math.abs(P.getX(i) - c.x) < 0.02 && P.getZ(i) > c.z + s.z * 0.2 && (!chin || P.getY(i) < chin.y)) chin = v.fromBufferAttribute(P, i).clone();
  }
  return { center: c.toArray(), size: s.toArray(), chin: (chin || new THREE.Vector3(c.x, c.y - s.y * 0.45, c.z + s.z * 0.4)).toArray() };
}

function profileFor(assets, body, boneIndex) {
  body.profile ||= bodyProfile(body.geos.body || Object.values(body.geos)[0], boneIndex, FIGURES.limbs);
  return body.profile;
}

/** Gear for a body spec and an outfit shape, per detail level: { [mesh]: { gear, bodyIndex } }. Cached on the assets. */
export function gearFor(assets, spec, outfit) {
  const key = `gear|${specKey(spec)}|${outfit.key}`; let g = assets.cache.get(key); if (g) return g;
  const body = bodyFor(assets, spec), boneIndex = Object.fromEntries(assets.skeleton.bones.map((b, i) => [b.name, i]));
  g = {};
  for (const n of new Set(Object.values(FIGURES.levels).flat())) {
    const geo = body.geos[n]; if (!geo) continue;
    const weld = weldMap(geo);
    // the garments see the body's own extent by height (arms left out), measured on the full mesh
    const ctx = { ...body.ctx, profile: profileFor(assets, body, boneIndex) };
    const shells = outfit.garments.map((gm) => (gm.loft ? loftShell(geo, gm, ctx, { boneIndex }) : garmentShell(geo, gm, ctx, { boneIndex, weld }))).filter((s) => s.index.count);
    g[n] = { gear: mergeShells(shells, { seams: outfit.seams }), bodyIndex: coverBody(geo, outfit.garments, ctx, { boneIndex }) };
  }
  g.fit = headFit(body.geos.body || Object.values(body.geos)[0], assets.skeleton);
  assets.cache.set(key, g); return g;
}

function eyeTexture() {
  const E = FIGURES.eye, c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(E.size, E.size) : document.createElement('canvas'); c.width = c.height = E.size;
  const x = c.getContext('2d'), h = E.size / 2; x.fillStyle = E.sclera; x.fillRect(0, 0, E.size, E.size);
  const g = x.createRadialGradient(h, h, 0, h, h, h * 0.5); g.addColorStop(0, '#050505'); g.addColorStop(0.42, '#070605'); g.addColorStop(0.46, E.iris); g.addColorStop(0.92, '#2a1c12'); g.addColorStop(1, E.sclera);
  x.fillStyle = g; x.beginPath(); x.arc(h, h, h * 0.5, 0, Math.PI * 2); x.fill();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
/** The skin material: MeshStandardMaterial with the close-up detail FIGURES.skin describes (sharpened colour, pores). */
export function skinMaterial(map, normalMap, S = FIGURES.skin) {
  const m = new THREE.MeshStandardMaterial({ map, normalMap, normalScale: new THREE.Vector2(S.normalScale, S.normalScale), roughness: S.roughness });
  if (!map) return m;
  m.onBeforeCompile = (sh) => {
    sh.uniforms.skDetail = { value: new THREE.Vector4(S.sharpen, 1 / S.texel, S.pores, S.poreScale) };
    sh.uniforms.skPoreRough = { value: S.poreRough };
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
uniform vec4 skDetail; uniform float skPoreRough; float skPore;
float skHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float skNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(skHash(i), skHash(i + vec2(1, 0)), f.x), mix(skHash(i + vec2(0, 1)), skHash(i + vec2(1, 1)), f.x), f.y); }`)
      .replace('#include <map_fragment>', `#include <map_fragment>
  {
    // up close: an unsharp mask at the texture's texel (fades out once a texel is smaller than a pixel)
    vec2 px = vec2(skDetail.y); float near = 1.0 - smoothstep(0.6, 1.6, length(fwidth(vMapUv)) / px.x);
    if (near > 0.0) {
      vec3 b = (texture2D(map, vMapUv + vec2(px.x, 0)).rgb + texture2D(map, vMapUv - vec2(px.x, 0)).rgb + texture2D(map, vMapUv + vec2(0, px.y)).rgb + texture2D(map, vMapUv - vec2(0, px.y)).rgb) * 0.25;
      diffuseColor.rgb = max(diffuseColor.rgb + (diffuseColor.rgb - b) * skDetail.x * near, 0.0);
    }
    vec2 q = vMapUv * skDetail.w; float fade = 1.0 - smoothstep(0.35, 0.8, length(fwidth(q)));
    skPore = fade > 0.0 ? (skNoise(q) * 0.65 + skNoise(q * 2.7) * 0.35 - 0.5) * fade : 0.0;
    diffuseColor.rgb *= 1.0 - 0.06 * skDetail.z * max(0.0, -skPore);
  }`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = clamp(roughnessFactor + skPoreRough * skPore, 0.0, 1.0);')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
  if (skPore != 0.0) { // the pores as a bump (screen-space derivatives of the height)
    vec3 sp = -vViewPosition, sx = dFdx(sp), sy = dFdy(sp); float h = skPore * skDetail.z * 0.004;
    vec3 r1 = cross(sy, normal), r2 = cross(normal, sx); float det = dot(sx, r1);
    vec3 g = sign(det) * (dFdx(h) * r1 + dFdy(h) * r2);
    if (abs(det) > 1e-12) normal = normalize(abs(det) * normal - g);
  }`);
  };
  m.customProgramCacheKey = () => 'figure-skin-1';
  return m;
}

function shared(assets, key, make) { let m = assets.materials.get(key); if (!m) { m = make(); assets.materials.set(key, m); } return m; }

/**
 * The three.js classes an outfit's hooks get as `T.THREE`: a named list, not the whole namespace, so a bundler keeps only
 * what is used (the namespace object would pin all of three, its request code included). A kit that needs another
 * class adds it here; tests/gltf.test.mjs checks every `THREE.X` the kits use is listed.
 */
export const KIT_THREE = {
  BufferAttribute: THREE.BufferAttribute, BufferGeometry: THREE.BufferGeometry, Float32BufferAttribute: THREE.Float32BufferAttribute,
  CatmullRomCurve3: THREE.CatmullRomCurve3, TubeGeometry: THREE.TubeGeometry, CylinderGeometry: THREE.CylinderGeometry, SphereGeometry: THREE.SphereGeometry,
  MeshStandardMaterial: THREE.MeshStandardMaterial, MeshPhysicalMaterial: THREE.MeshPhysicalMaterial, Mesh: THREE.Mesh, Group: THREE.Group,
  Vector2: THREE.Vector2, Vector3: THREE.Vector3, Quaternion: THREE.Quaternion, Matrix4: THREE.Matrix4, Color: THREE.Color, MathUtils: THREE.MathUtils,
  FrontSide: THREE.FrontSide, BackSide: THREE.BackSide, DoubleSide: THREE.DoubleSide,
};

/** The toolkit an outfit's hooks get: three's classes (KIT_THREE), the atlas drawing helpers and the shell paint. */
export const FIGURE_TOOLKIT = { THREE: KIT_THREE, blockGlyph, paintedShellMaterial };

/**
 * A dressed, shaped figure. o: { spec (character spec), skin (tone key), outfit (a kit recipe), team (teamCache()),
 * names (every name the team's atlas should hold), device ('phone' | 'desktop'), level (start level), face (a face
 * spec, src/faces.js: its shape on the full body and eyes, its skin, eye colour, hair and beard; `skin` is then unused) }.
 * The body spec alone keys the shared geometry and gear, so a face costs one baked full body, not new gear.
 * -> { root, skeleton, meshes: { level: [meshes] }, pieces, level, setLevel(k), update(eye), cost(), lift, ground, dispose() }.
 * ground: how high to set root.position.y so the soles stand on y = 0 (the gear's lowest point at rest).
 */
export function makeFigure(assets, o = {}) {
  const spec = o.spec || { values: {} }, device = o.device || 'phone', outfit = o.outfit, team = o.team || teamCache();
  const body = bodyFor(assets, spec);
  const root = cloneSkinned(assets.gltf.scene); root.name = 'figure';
  const meshes = {}; let skeleton = null;
  root.traverse((m) => { if (m.isSkinnedMesh) { meshes[m.name] = m; skeleton ||= m.skeleton; } });
  // one skeleton per figure with its own inverse binds (bone shapes write them)
  skeleton.boneInverses = skeleton.boneInverses.map((m) => m.clone());
  for (const m of Object.values(meshes)) { m.skeleton = skeleton; m.geometry = body.geos[m.name] || m.geometry; m.frustumCulled = false; }
  // a face: the full body and eyes baked with it, its own skin and eyes; hair comes after the bones are shaped
  const faced = o.face ? bakeFace(assets, spec, o.face) : null;
  if (faced) for (const n of ['body', 'eyes']) if (meshes[n] && faced[n]) meshes[n].geometry = faced[n];
  const face = faced ? faceParts(assets, o.face, { skinMaterial, geometry: faced.body, helmet: (outfit?.headwear ?? (outfit ? 'helmet' : 'none')) === 'helmet' }) : null;
  // skin and eyes
  const skinMat = face ? face.skin : shared(assets, `skin|${o.skin}`, () => skinMaterial(assets.skins[o.skin] || Object.values(assets.skins)[0] || null, assets.normal));
  const eyeMat = face ? face.eyes : shared(assets, 'eyes', () => new THREE.MeshStandardMaterial({ map: typeof document !== 'undefined' || typeof OffscreenCanvas !== 'undefined' ? eyeTexture() : null, roughness: 0.15 }));
  for (const [n, m] of Object.entries(meshes)) m.material = n === 'eyes' ? eyeMat : skinMat;
  // gear
  const levels = FIGURES.levels[device] || FIGURES.levels.phone, byLevel = levels.map(() => []);
  let gear = null, cells = {};
  if (outfit) {
    gear = gearFor(assets, spec, outfit);
    if (!team.atlas) {
      const items = [...(outfit.atlas?.(o.names || []) || [])].map((it) => ({ ...it, draw: (c, x, y, w, h) => it.draw(c, x, y, w, h, FIGURE_TOOLKIT) }));
      team.atlas = items.length && (typeof document !== 'undefined' || typeof OffscreenCanvas !== 'undefined') ? textAtlas(items) : { texture: null, cells: Object.fromEntries(items.map((it) => [it.key, [0, 0, 1, 1]])) };
    }
    cells = team.atlas.cells;
    team.material ||= garmentMaterial({ ...outfit.material, atlas: team.atlas.texture });
    const mat = outfitFor(team.material, outfit.prints ? outfit.prints(cells, body.ctx) : []);
    for (const [k, n] of levels.entries()) {
      const src = meshes[n]; if (!src || !gear[n]) continue;
      const gm = new THREE.SkinnedMesh(gear[n].gear, mat); gm.name = `${n}_gear`; gm.frustumCulled = false;
      gm.bind(skeleton, src.bindMatrix); src.parent.add(gm);
      // the body without the skin under the gear: its own geometry view over the shared attributes
      const bg = new THREE.BufferGeometry(); for (const [a, attr] of Object.entries(src.geometry.attributes)) bg.setAttribute(a, attr); bg.setIndex(gear[n].bodyIndex);
      bg.boundingSphere = src.geometry.boundingSphere; src.geometry = bg;
      meshes[gm.name] = gm;
    }
  }
  for (const [k, n] of levels.entries()) { if (meshes[n]) byLevel[k].push(meshes[n]); if (meshes[`${n}_gear`]) byLevel[k].push(meshes[`${n}_gear`]); }
  if (meshes.eyes) for (let k = 0; k <= FIGURES.eyesUpTo; k++) byLevel[k].push(meshes.eyes);
  // a relaxed hand at rest
  for (const [b, [ax, deg]] of Object.entries(FIGURES.restCurl)) { const bn = skeleton.bones.find((x) => x.name === b); if (bn) bn.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(...ax).normalize(), THREE.MathUtils.degToRad(deg))); }
  // shape the skeleton (bone controls) with the morphs' joint moves
  const rep = applyCharacter(root, spec, { joints: body.moves });
  // the root bone at its shaped rest too (shapeBones moves the binds and the children, not the root's own position)
  const rootBone = skeleton.bones.find((b) => !b.parent?.isBone); const dm = rootBone && body.moves.get(rootBone.name);
  if (dm) rootBone.position.add(rootBone.parent ? dm.clone().applyQuaternion(rootBone.parent.getWorldQuaternion(new THREE.Quaternion()).invert()) : dm);
  // hair and facial hair ride the Head bone (built over the shaped head in rest space): near level only, locs to mid
  const hairs = [];
  if (face) {
    const anyMesh = meshes[levels[0]] || Object.values(meshes)[0];
    for (const h of face.hair) { attachToBone(anyMesh, 'Head', h); hairs.push({ mesh: h, upTo: h.name === 'locs' ? 1 : 0 }); }
  }
  // rigid pieces (a helmet): built once per team and detail, hung on their bones
  const pieces = byLevel.map(() => []);
  if (outfit?.pieces && gear) {
    const anyMesh = meshes[levels[0]] || Object.values(meshes)[0];
    // a face changes the head a little: the shared pieces are moved and scaled from the body's head to this one
    const refit = new THREE.Matrix4();
    if (faced) {
      const f0 = gear.fit, f1 = headFit(faced.body, assets.skeleton), s = f1.size.map((x, i) => x / f0.size[i]);
      refit.makeTranslation(...f1.center).multiply(new THREE.Matrix4().makeScale(...s)).multiply(new THREE.Matrix4().makeTranslation(...f0.center.map((x) => -x)));
    }
    for (const [k] of levels.entries()) {
      const detail = FIGURES.pieceDetail[k] || 'far';
      const pkey = `${detail}|${specKey(spec)}`; let built = team.pieces.get(pkey);
      if (!built) { built = outfit.pieces(FIGURE_TOOLKIT, gear.fit, cells, detail, team.atlas.texture); team.pieces.set(pkey, built); }
      for (const pc of built) {
        const grp = new THREE.Group(); grp.name = `${pc.name || 'piece'}_${detail}`;
        for (const part of pc.meshes) { const m = new THREE.Mesh(part.geometry, part.material); m.name = part.name || ''; m.castShadow = true; grp.add(m); }
        attachToBone(anyMesh, pc.bone, grp, refit.clone().multiply(new THREE.Matrix4().makeTranslation(...pc.at)));
        pieces[k].push(grp);
      }
    }
  }
  // how high to stand the root so the lowest point at rest (a sole, studs) meets the ground
  let low = 0; if (gear) for (const n of levels) { const gg = gear[n]?.gear; if (gg) { gg.computeBoundingBox(); low = Math.min(low, gg.boundingBox.min.y); } }
  let level = -1;
  const fig = {
    root, skeleton, meshes, pieces, levels: byLevel, lift: rep.lift, spec, ground: -low, face: o.face || null, hair: hairs.map((h) => h.mesh),
    get level() { return level; },
    setLevel(k) {
      k = Math.max(0, Math.min(byLevel.length - 1, k)); if (k === level) return;
      for (const m of Object.values(meshes)) m.visible = false;
      for (const m of byLevel[k]) m.visible = true;
      pieces.forEach((ps, i) => ps.forEach((p) => { p.visible = i === k; }));
      for (const h of hairs) h.mesh.visible = k <= h.upTo;
      level = k;
    },
    /** Pick the detail level for an eye position (Vector3, world). */
    update(eye) { const p = new THREE.Vector3(); root.getWorldPosition(p); fig.setLevel(pickLod(p.distanceTo(eye), device)); },
    cost: () => sceneCost(root),
    dispose() {
      for (const m of Object.values(meshes)) if (m.material !== skinMat && m.material !== eyeMat && m.material !== team.material) m.material.dispose?.();
      if (face) { face.dispose(); for (const g of Object.values(faced)) g?.dispose(); }
      root.removeFromParent();
    },
  };
  for (const m of Object.values(meshes)) { m.castShadow = true; }
  fig.setLevel(o.level ?? 0);
  return fig;
}
