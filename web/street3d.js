// The drop-in street: walk beside one person through a 1924 boomtown main street.
// Photo-scanned CC0 materials (Poly Haven), an HDRI sky, cascaded sun shadows, GTAO, mocap-animated MakeHuman townsfolk.
// Assets live in public/street (see public/street/CREDITS.md); this module is loaded lazily and never ships in the Play build.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { CSM } from 'three/addons/csm/CSM.js';
import { makeTruck } from './street_truck.js';
import { lookFor } from './street_cast.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
// movement, cameras, picking: the shared 3D engine (github.com/leftbrain847/3D_engine), vendored by its scripts/vendor.mjs
import { createRig, makeAgent, goTo, setGait, step, clipFor, NAV, PICK, toNdc, pickColumn, pickGround } from '../vendor/3d_engine/index.js';

export const CFG = {
  sky: 'kloofendal_48d_partly_cloudy_puresky_2k',
  exposure: 0.95,
  street: { half: 6, walk: 3.2, curb: 0.16, len: 90 },
  shadow: { size: 4096, box: 26 },
  fog: { color: 0xb6c0c8, density: 0.0055 },
  people: 60,
};
let A = './street/';
/** Where the street assets live (public/street in the hosted build). The city view shares them. */
export function setBase(base) { if (base) A = base; }

// ---------- seeded random (no /*no*/)
export function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

// ---------- memory budget
// Phones (iOS Safari above all) kill a page that holds too much GPU memory, so they get smaller textures and shadow maps.
// The art is authored at 1k; a phone screen shows the street at well under that, so halving it costs little on screen.
export const PHONE = (() => { try { return matchMedia('(max-width: 820px)').matches || (navigator.deviceMemory ?? 8) <= 4 || /iPhone|iPad|iPod|Android/.test(navigator.userAgent); } catch { return false; } })();
export const BUDGET = PHONE
  ? { pbr: 512, props: 256, people: 256, cascades: 2, csmSize: 1024, shadow: 1024 }
  : { pbr: 0, props: 0, people: 0, cascades: 3, csmSize: 2048, shadow: 4096 };
/** Shrink one texture's image to at most max px on its long side (0 = leave it). Call before its first upload. */
export function capTexture(t, max) {
  const im = t?.image; if (!max || !im || !im.width || Math.max(im.width, im.height) <= max) return;
  const k = max / Math.max(im.width, im.height), c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(im.width * k)); c.height = Math.max(1, Math.round(im.height * k));
  const x = c.getContext('2d'); if (!x) return; // out of canvas memory: keep the full-size picture rather than fail
  x.drawImage(im, 0, 0, c.width, c.height);
  im.close?.(); t.image = c; t.needsUpdate = true;
}
/** Where the phone set lives: pre-scaled copies made by tools/street/phone_assets.py (no full-size decode on phones). */
export const ASSET = {
  tex: (name) => `${A}tex/${name}/${PHONE ? 's/' : ''}`,
  model: (base, n) => `${base}models/${n}/${n}_1k${PHONE ? '.s' : ''}.gltf`,
  person: (base, m) => `${base}people/${m}/${m}${PHONE ? '.s' : ''}.gltf`,
};
/**
 * Phones: once a texture is on the GPU, drop the decoded picture behind it. iOS counts decoded images and 2D canvases
 * against the page's memory (and caps canvas memory on its own), so keeping both copies is what tips it over.
 * Uploads every image texture under root first (textures can share one image), then frees them. Textures marked
 * userData.keep (redrawn later) are left alone. Safe to call repeatedly: freed textures are skipped.
 */
export function uploadAndFree(renderer, root) {
  if (!PHONE) return 0;
  const seen = new Set();
  const look = (t) => { if (t?.isTexture && !t.isRenderTargetTexture && !t.isDataTexture && !t.userData.keep) seen.add(t); };
  root.traverse((o) => { for (const m of [].concat(o.material || [])) { for (const k of MAPS) look(m[k]); for (const u of Object.values(m.uniforms || {})) look(u?.value); } });
  const real = (im) => im && im.width > 0 && ((typeof HTMLImageElement !== 'undefined' && im instanceof HTMLImageElement) || (typeof HTMLCanvasElement !== 'undefined' && im instanceof HTMLCanvasElement) || (typeof ImageBitmap !== 'undefined' && im instanceof ImageBitmap));
  const todo = [...seen].filter((t) => real(t.image));
  for (const t of todo) renderer.initTexture(t);
  let n = 0;
  for (const t of todo) { const im = t.image; if (!real(im)) continue; const w = im.width, h = im.height;
    if (im instanceof HTMLCanvasElement) { im.width = 0; im.height = 0; } else im.close?.();
    t.image = { width: w, height: h }; n++; }
  return n;
}
const MAPS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'alphaMap', 'bumpMap', 'specularMap'];
/** capTexture for every texture under a loaded model (each texture once). */
export function capTextures(root, max) {
  if (!max) return; const seen = new Set();
  root.traverse((o) => { for (const m of [].concat(o.material || [])) for (const k of MAPS) { const t = m[k]; if (t && !seen.has(t)) { seen.add(t); capTexture(t, max); } } });
}

// ---------- materials
const texCache = new Map(), texPending = [];
function tex(url, srgb, rep, aniso) {
  const k = url + rep; if (texCache.has(k)) return texCache.get(k);
  let done; texPending.push(new Promise((res) => { done = res; }));
  const t = new THREE.TextureLoader().load(url, () => { capTexture(t, BUDGET.pbr); done(); }, undefined, () => done());
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = aniso;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  texCache.set(k, t); return t;
}
/**
 * Free a view's GPU objects before its renderer goes. Textures and materials are shared across views through texCache,
 * and every renderer that draws one hangs a 'dispose' listener on it; unless the object is disposed, that listener keeps
 * the whole dead renderer (and everything it drew) alive. dispose() only frees GPU copies: the objects stay reusable.
 */
export function releaseScene(scene) {
  const seen = new Set(); const drop = (x) => { if (x && !seen.has(x)) { seen.add(x); x.dispose?.(); } };
  scene?.traverse((o) => {
    drop(o.geometry); if (o.isSkinnedMesh) drop(o.skeleton?.boneTexture);
    for (const m of [].concat(o.material || [])) { drop(m); for (const k of MAPS) drop(m[k]); drop(m.envMap); for (const u of Object.values(m.uniforms || {})) if (u?.value?.isTexture) drop(u.value); }
  });
  drop(scene?.environment); drop(scene?.background?.isTexture ? scene.background : null);
  for (const t of texCache.values()) drop(t); drop(MACRO);
  if (PHONE) { texCache.clear(); MACRO = null; } // their pictures were freed after upload: the next view loads them again
}
/** Resolves when every texture requested so far has loaded (or failed), so a first frame isn't drawn bare. */
export const texturesReady = () => Promise.all(texPending.splice(0));
export function pbr(name, o, aniso) {
  const b = ASSET.tex(name);
  const m = new THREE.MeshStandardMaterial({
    map: tex(b + 'diff.jpg', true, 0, aniso), normalMap: tex(b + 'nor.jpg', false, 0, aniso),
    roughnessMap: tex(b + 'arm.jpg', false, 0, aniso), aoMap: tex(b + 'arm.jpg', false, 0, aniso),
    metalness: 0, roughness: 1, aoMapIntensity: 1, ...(o || {}),
  });
  if (o?.tint) { m.color.set(o.tint); delete m.tint; }
  m.normalScale.set(o?.ns ?? 1, -(o?.ns ?? 1));
  return m;
}

// box with UVs in metres (1 texture tile = `tile` metres), so textures keep real scale on any size
export function box(w, h, d, tile = 2) {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.attributes.uv, n = g.attributes.normal;
  for (let i = 0; i < uv.count; i++) {
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i));
    const [u, v] = ax > 0.5 ? [d, h] : ay > 0.5 ? [w, d] : [w, h];
    uv.setXY(i, uv.getX(i) * u / tile, uv.getY(i) * v / tile);
  }
  return g;
}
export function plane(w, h, tile) {
  const g = new THREE.PlaneGeometry(w, h); const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * w / tile, uv.getY(i) * h / tile);
  return g;
}

// ---------- sign text on a canvas (system serif)
export function signTex(text, bg, fg, w = 1024, h = 192) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d');
  x.fillStyle = bg; x.fillRect(0, 0, w, h);
  // weathering
  const r = rng(text.length * 77);
  for (let i = 0; i < 1400; i++) { x.fillStyle = `rgba(0,0,0,${r() * 0.06})`; x.fillRect(r() * w, r() * h, 2 + r() * 30, 1 + r() * 3); }
  x.strokeStyle = fg; x.lineWidth = 8; x.strokeRect(14, 14, w - 28, h - 28);
  x.fillStyle = fg; x.font = `700 ${Math.round(h * 0.5)}px Georgia, "Times New Roman", serif`; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText(text.toUpperCase(), w / 2, h / 2 + 4);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}
export function awningTex(a, b) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 256; const x = c.getContext('2d');
  for (let i = 0; i < 8; i++) { x.fillStyle = i % 2 ? a : b; x.fillRect(i * 32, 0, 32, 256); }
  const r = rng(a.length * 13);
  for (let i = 0; i < 3000; i++) { x.fillStyle = `rgba(60,40,20,${r() * 0.05})`; x.fillRect(r() * 256, r() * 256, 1 + r() * 3, 1 + r() * 3); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
}

// ---------- building facades: a real wall with openings, glass you can see into, rooms behind
function wallpaperTex() {
  const c = document.createElement('canvas'); c.width = 256; c.height = 256; const x = c.getContext('2d'); const r = rng(42);
  x.fillStyle = '#8a7558'; x.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 256; i += 32) { x.fillStyle = 'rgba(60,40,25,0.25)'; x.fillRect(i, 0, 3, 256); }
  for (let y = 16; y < 256; y += 32) for (let xx = 16; xx < 256; xx += 32) { x.fillStyle = 'rgba(200,180,140,0.25)'; x.beginPath(); x.arc(xx, y, 5, 0, 7); x.fill(); }
  x.fillStyle = '#4a3420'; x.fillRect(0, 200, 256, 56); // wainscot
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
}
function curtainGeo(w, h) {
  const g = new THREE.PlaneGeometry(w, h, 24, 1); const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) p.setZ(i, Math.sin(p.getX(i) / w * Math.PI * 10) * 0.025);
  g.computeVertexNormals(); return g;
}
export function gradTex(kind) {
  const c = document.createElement('canvas'); c.width = 64; c.height = 64; const x = c.getContext('2d');
  const g = kind === 'radial' ? x.createRadialGradient(32, 32, 0, 32, 32, 32) : x.createLinearGradient(0, 64, 0, 0);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(kind === 'radial' ? 0.45 : 0.25, 'rgba(255,255,255,0.55)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c);
}
export const SOOT = () => new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3 });
// decal atlas: 4x2 cells — stain, oil, leaves, paper, cracks, manure, straw, gum/dirt
function decalAtlas() {
  const N = 256, c = document.createElement('canvas'); c.width = N * 4; c.height = N * 2; const x = c.getContext('2d'); const r = rng(77);
  const cell = (i, f) => { x.save(); x.translate((i % 4) * N, Math.floor(i / 4) * N); f(); x.restore(); };
  const blot = (cx, cy, rad, col, n) => { for (let k = 0; k < n; k++) { const a = r() * 6.28, d = r() * rad; const g = x.createRadialGradient(cx + Math.cos(a) * d, cy + Math.sin(a) * d, 0, cx + Math.cos(a) * d, cy + Math.sin(a) * d, rad * (0.3 + r() * 0.5)); g.addColorStop(0, col); g.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = g; x.fillRect(0, 0, N, N); } };
  cell(0, () => blot(128, 128, 70, 'rgba(40,30,20,0.35)', 14));                    // damp stain
  cell(1, () => blot(128, 128, 60, 'rgba(10,10,12,0.55)', 9));                     // oil
  cell(2, () => { for (let k = 0; k < 40; k++) { x.save(); x.translate(30 + r() * 196, 30 + r() * 196); x.rotate(r() * 6.28); x.fillStyle = ['#6b4a1e', '#8a6a2a', '#5a3a18', '#9a7a3a'][Math.floor(r() * 4)]; x.beginPath(); x.ellipse(0, 0, 9 + r() * 6, 4 + r() * 3, 0, 0, 7); x.fill(); x.restore(); } });
  cell(3, () => { for (let k = 0; k < 3; k++) { x.save(); x.translate(60 + r() * 136, 60 + r() * 136); x.rotate(r() * 6.28); x.fillStyle = ['#e8e0cc', '#d9cfb4', '#cfc6b0'][k]; x.fillRect(-30, -22, 60, 44); x.fillStyle = 'rgba(40,30,20,0.4)'; for (let l = 0; l < 6; l++) x.fillRect(-24, -16 + l * 6, 40 + r() * 8, 2); x.restore(); } });
  cell(4, () => { x.strokeStyle = 'rgba(20,18,15,0.7)'; x.lineWidth = 2; for (let k = 0; k < 4; k++) { x.beginPath(); let px = r() * 256, py = r() * 256; x.moveTo(px, py); for (let l = 0; l < 12; l++) { px += (r() - 0.5) * 40; py += (r() - 0.5) * 40; x.lineTo(px, py); } x.stroke(); } });
  cell(5, () => { for (let k = 0; k < 5; k++) blot(100 + r() * 60, 100 + r() * 60, 18, 'rgba(70,52,25,0.9)', 4); });
  cell(6, () => { x.strokeStyle = 'rgba(200,170,90,0.9)'; x.lineWidth = 2; for (let k = 0; k < 90; k++) { const px = 40 + r() * 176, py = 40 + r() * 176, a = r() * 6.28, l = 10 + r() * 22; x.beginPath(); x.moveTo(px, py); x.lineTo(px + Math.cos(a) * l, py + Math.sin(a) * l); x.stroke(); } });
  cell(7, () => blot(128, 128, 90, 'rgba(90,75,55,0.4)', 18));
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}
// anti-tiling: multiply albedo by a world-space low-frequency noise, and darken by height near the ground
let MACRO = null;
function macroTex() {
  if (MACRO) return MACRO;
  const N = 256, c = document.createElement('canvas'); c.width = c.height = N; const x = c.getContext('2d'); const r = rng(5);
  x.fillStyle = '#808080'; x.fillRect(0, 0, N, N);
  for (let k = 0; k < 900; k++) { const px = r() * N, py = r() * N, rad = 8 + r() * 40; const v = Math.floor(30 + r() * 200);
    const g = x.createRadialGradient(px, py, 0, px, py, rad); g.addColorStop(0, `rgba(${v},${v},${v},0.55)`); g.addColorStop(1, 'rgba(128,128,128,0)'); x.fillStyle = g;
    for (const [ox, oy] of [[0, 0], [N, 0], [-N, 0], [0, N], [0, -N]]) { x.save(); x.translate(ox, oy); x.fillRect(px - rad, py - rad, rad * 2, rad * 2); x.restore(); } }
  MACRO = new THREE.CanvasTexture(c); MACRO.wrapS = MACRO.wrapT = THREE.RepeatWrapping; return MACRO;
}
function addMacro(m, scale, strength, groundDark = 0) {
  m.onBeforeCompile = (sh) => {
    sh.uniforms.macroMap = { value: macroTex() }; sh.uniforms.macroScale = { value: scale }; sh.uniforms.macroStr = { value: strength }; sh.uniforms.groundDark = { value: groundDark };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWPos;').replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vWPos; uniform sampler2D macroMap; uniform float macroScale, macroStr, groundDark;')
      .replace('#include <map_fragment>', `#include <map_fragment>
        float mN = texture2D(macroMap, vWPos.xz / macroScale + vWPos.y / (macroScale * 3.0)).r * 0.6 + texture2D(macroMap, vWPos.xz / (macroScale * 0.23) + 0.37).r * 0.4;
        diffuseColor.rgb *= clamp(mix(1.0, 1.0 + (mN - 0.5) * 2.2, macroStr), 0.4, 1.4);
        diffuseColor.rgb *= mix(1.0 - groundDark, 1.0, smoothstep(0.0, 1.2, vWPos.y));`);
  };
  m.customProgramCacheKey = () => 'macro' + scale + strength + groundDark;
}
function holeRect(x0, y0, x1, y1) { const p = new THREE.Path(); p.moveTo(x0, y0); p.lineTo(x0, y1); p.lineTo(x1, y1); p.lineTo(x1, y0); p.lineTo(x0, y0); return p; }
export function building(M, spec, r) {
  const g = new THREE.Group();
  const { w, h, depth, wall, trim, floors, kind } = spec;
  const T = 0.32; // wall thickness
  const wallM = M[wall], trimM = M[trim];
  const add = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); g.add(m); return m; };
  const fh = 3.4, gf = 4.2;
  const nW = Math.max(2, Math.floor(w / 2.4)), ww = 1.0, wh = 1.75;
  const shape = new THREE.Shape(); shape.moveTo(-w / 2, 0); shape.lineTo(w / 2, 0); shape.lineTo(w / 2, h); shape.lineTo(-w / 2, h); shape.lineTo(-w / 2, 0);
  const shopW = w - 1.4, door = 1.15;
  shape.holes.push(holeRect(-shopW / 2, 0.55, shopW / 2, 3.2));
  const wins = [];
  for (let f = 1; f < floors; f++) {
    const y = gf + (f - 1) * fh + fh * 0.5;
    for (let i = 0; i < nW; i++) { const x = -w / 2 + (i + 0.5) * (w / nW); wins.push([x, y]); shape.holes.push(holeRect(x - ww / 2, y - wh / 2, x + ww / 2, y + wh / 2)); }
  }
  const wg = new THREE.ExtrudeGeometry(shape, { depth: T, bevelEnabled: false });
  wg.translate(0, 0, -T);
  add(wg, wallM, 0, 0, 0);
  // building mass behind the rooms
  add(box(w, h, depth - 3.6, 3), wallM, 0, h / 2, -3.6 - (depth - 3.6) / 2);
  add(box(w, h - 3.3, 1.6, 3), wallM, 0, 3.3 + (h - 3.3) / 2, -2.0);
  const room = M.room;
  // cornice
  add(box(w + 0.5, 0.35, 0.55, 1), trimM, 0, h - 0.2, 0.05);
  add(box(w + 0.3, 0.18, 0.4, 1), trimM, 0, h - 0.5, 0.02);
  for (let x = -w / 2 + 0.4; x < w / 2 - 0.2; x += 0.6) add(box(0.14, 0.22, 0.25, 1), trimM, x, h - 0.72, 0.05);
  if (kind === 'wood') add(box(w + 0.2, 1.2, 0.14, 1), wallM, 0, h + 0.55, -0.07);
  for (let f = 1; f < floors; f++) add(box(w, 0.12, 0.1, 1), trimM, 0, gf + (f - 1) * fh, 0.04);
  // windows
  for (const [x, y] of wins) {
    add(box(ww + 0.02, wh + 0.02, 1.8, 2), room, x, y, -T - 0.9);                       // room behind (inside faces)
    add(box(ww, wh, 0.02, 1), M.glassT, x, y, -T + 0.1);
    add(box(ww, 0.06, 0.08, 1), M.frame, x, y + 0.12, -T + 0.12);                       // meeting rail
    add(box(0.05, wh, 0.07, 1), M.frame, x, y, -T + 0.12);
    for (const s of [-1, 1]) add(box(0.07, wh, 0.12, 1), M.frame, x + s * (ww / 2 - 0.035), y, -T + 0.1);
    add(box(ww, 0.07, 0.12, 1), M.frame, x, y + wh / 2 - 0.035, -T + 0.1);
    add(box(ww + 0.32, 0.09, 0.34, 1), trimM, x, y - wh / 2 - 0.045, 0.04);              // sill
    add(box(ww + 0.36, 0.24, 0.12, 1), trimM, x, y + wh / 2 + 0.13, 0.05);               // lintel
    if (r() < 0.45) { const bh = wh * (0.25 + r() * 0.45); add(box(ww - 0.06, bh, 0.01, 1), M.blind, x, y + wh / 2 - bh / 2 - 0.05, -T + 0.04); }
    if (r() < 0.7) { const cm = M.curtains[Math.floor(r() * M.curtains.length)]; for (const s of [-1, 1]) { const cw = ww * (0.25 + r() * 0.15); const c = new THREE.Mesh(curtainGeo(cw, wh - 0.08), cm); c.position.set(x + s * (ww / 2 - cw / 2 - 0.02), y - 0.02, -T - 0.08); g.add(c); } }
  }
  // storefront: deep shop room, display glass, recessed door
  add(box(shopW, 2.65, 3.2, 2), room, 0, 0.55 + 1.325, -T - 1.6);
  add(box(shopW, 0.55, 0.08, 1), M.base, 0, 0.275, -0.25);
  const glassW = shopW - door - 0.2;
  add(box(glassW, 2.5, 0.02, 1), M.glassT, -door / 2 - 0.1, 1.85, -0.22);
  add(box(door, 2.55, 0.06, 1), M.door, shopW / 2 - door / 2, 1.27 + 0.55 - 0.55, -1.0);
  add(box(shopW, 0.1, 0.2, 1), M.frame, 0, 3.15, -0.2);
  for (const x of [-shopW / 2 + 0.05, shopW / 2 - door - 0.05, shopW / 2 - 0.05]) add(box(0.1, 2.65, 0.2, 1), M.frame, x, 1.87, -0.2);
  add(box(glassW, 0.06, 0.12, 1), M.frame, -door / 2 - 0.1, 2.55, -0.2);                // transom bar
  for (let k = 0; k < 3; k++) add(box(glassW - 0.6, 0.04, 0.45, 1), M.shelf, -door / 2 - 0.1, 1.0 + k * 0.55, -2.6);
  add(box(glassW * 0.6, 1.0, 0.6, 1), M.shelf, -door / 2 - 0.1, 0.55 + 0.5, -1.6);
  add(new THREE.SphereGeometry(0.12, 12, 8), M.lampGlow, -door / 2, 2.9, -1.4);
  for (let k = 0; k < 18; k++) { const c = new THREE.Color().setHSL(0.05 + r() * 0.1, 0.2 + r() * 0.25, 0.18 + r() * 0.22); const cyl = r() < 0.5; add(cyl ? new THREE.CylinderGeometry(0.06 + r() * 0.04, 0.06 + r() * 0.04, 0.16 + r() * 0.12, 10) : box(0.18 + r() * 0.2, 0.12 + r() * 0.15, 0.2, 1), M.goods ? M.goods[k % M.goods.length] : new THREE.MeshStandardMaterial({ color: c, roughness: cyl ? 0.3 : 0.8 }), -glassW / 2 + 0.5 + r() * (glassW - 1), 1.15 + Math.floor(r() * 3) * 0.55, -2.6); }
  add(box(w, 0.6, 0.16, 1), trimM, 0, gf - 0.32, 0.06);                                    // fascia
  // sign
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(Math.min(w - 1, 7), 0.9), new THREE.MeshStandardMaterial({ map: signTex(spec.sign, spec.signBg, spec.signFg), roughness: 0.7 }));
  sign.position.set(0, gf + 0.55, 0.11); g.add(sign);
  if (spec.awning) {
    const aw = new THREE.Mesh(new THREE.PlaneGeometry(w - 0.4, 1.9), new THREE.MeshStandardMaterial({ map: awningTex(...spec.awning), roughness: 0.9, side: THREE.DoubleSide }));
    aw.material.map.repeat.set((w - 0.4) / 2.2, 1);
    aw.position.set(0, 3.35, 0.82); aw.rotation.x = -Math.PI / 2 + 0.42; g.add(aw);
    const val = new THREE.Mesh(new THREE.PlaneGeometry(w - 0.4, 0.28), aw.material); val.position.set(0, 2.96, 1.6); g.add(val);
  }
  const sv = SOOT(); sv.alphaMap = gradTex('lin'); sv.opacity = 0.55;
  const wallG = new THREE.Mesh(new THREE.PlaneGeometry(w, 0.9), sv); wallG.position.set(0, 0.45, 0.012); g.add(wallG);
  const sh = SOOT(); sh.alphaMap = gradTex('lin'); sh.opacity = 0.5;
  const walkG = new THREE.Mesh(new THREE.PlaneGeometry(w, 0.7), sh); walkG.rotation.x = -Math.PI / 2; walkG.position.set(0, 0.004, 0.35); walkG.rotation.z = Math.PI; g.add(walkG);
  g.traverse((o) => { if (o.isMesh) { o.castShadow = o.material !== M.glassT && o.material !== sv && o.material !== sh; o.receiveShadow = true; } });
  return g;
}

// ---------- utility poles + sagging wires
function wires(group, pts, mat) {
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    for (const off of [-0.9, -0.3, 0.3, 0.9]) {
      const curve = new THREE.QuadraticBezierCurve3(
        new THREE.Vector3(a.x + off, a.y, a.z), new THREE.Vector3((a.x + b.x) / 2 + off, a.y - 1.1, (a.z + b.z) / 2), new THREE.Vector3(b.x + off, b.y, b.z));
      const m = new THREE.Mesh(new THREE.TubeGeometry(curve, 24, 0.012, 4), mat); m.castShadow = true; group.add(m);
    }
  }
}

export const CLOTH = {
  walter: ['#ffffff', '#c9b79a', '#9aa5b5', '#b9a88c', '#a8b0a0'], banker: ['#ffffff', '#8a8378', '#7a6a58', '#6c7480', '#9b8c74'],
  clara: ['#ffffff', '#c9b3a0', '#9fb0a8', '#b9a3b3', '#d6c7a8'], ruth: ['#b3a597', '#a0a8b8', '#c2a68e', '#9db39c'],
  amos: ['#ffffff', '#b8a58a', '#9b9488'], silas: ['#c7bfae', '#a59a8a', '#b8b0a2'], any: ['#ffffff'],
};
export const HATS = ['#3b3027', '#2c2c2a', '#5a4a38', '#4b4238', '#6b5e4c'];
function posterTex(lines, seed) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 360; const x = c.getContext('2d'); const r = rng(seed);
  x.fillStyle = ['#e8dcc0', '#dccfae', '#efe4c8'][seed % 3]; x.fillRect(0, 0, 256, 360);
  x.fillStyle = '#2a1f18'; x.textAlign = 'center';
  lines.forEach(([t, sz], i) => { x.font = `700 ${sz}px Georgia, serif`; x.fillText(t, 128, 60 + i * 52); });
  for (let i = 0; i < 1500; i++) { x.fillStyle = `rgba(90,60,30,${r() * 0.08})`; x.fillRect(r() * 256, r() * 360, 1 + r() * 8, 1 + r() * 4); }
  x.clearRect(200 + r() * 40, 0, 60, 30 + r() * 30); // torn corner
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
const POSTERS = [[['AUCTION', 44], ['SATURDAY', 30], ['Mules · Tools', 24], ['Harness', 24], ['10 O\'CLOCK', 28]], [['DANCE', 52], ['Grange Hall', 28], ['Fri. Eve.', 26], ['Music by', 22], ['THE ROVERS', 28]],
  [['WANTED', 48], ['Teamsters', 30], ['Good Wages', 26], ['Apply at', 22], ['the Depot', 28]], [['RODEO', 52], ['July 4th', 30], ['Roping', 24], ['Bronc Riding', 24], ['Prizes', 28]]];
export function clutter(g, M, o, r) {
  const add = (geo, mat, x, y, z, cs = true) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = cs; m.receiveShadow = true; g.add(m); return m; };
  // drainpipe
  if (o.floors > 1 && r() < 0.8) { const x = (r() < 0.5 ? -1 : 1) * (o.w / 2 - 0.12); add(new THREE.CylinderGeometry(0.05, 0.05, o.h - 0.3, 10), M.metal, x, (o.h - 0.3) / 2, 0.12);
    for (let y = 0.8; y < o.h - 0.5; y += 1.6) add(box(0.14, 0.05, 0.14, 1), M.metal, x, y, 0.1); add(box(0.26, 0.22, 0.2, 1), M.metal, x, o.h - 0.45, 0.15); }
  // blade sign on a bracket
  if (r() < 0.45) { const y = o.floors > 1 ? 4.9 : 3.8, x = (r() < 0.5 ? -1 : 1) * (o.w / 2 - 0.9);
    add(box(0.05, 0.05, 1.25, 1), M.metal, x, y + 0.48, 0.62);
    const s = new THREE.Mesh(new THREE.PlaneGeometry(1.0, 0.75), new THREE.MeshStandardMaterial({ map: signTex(o.name, ['#5b1f18', '#1f2a24', '#e9e0c8'][Math.floor(r() * 3)], ['#f0e2b6', '#e8d9a8', '#3a1d16'][Math.floor(r() * 3)], 512, 384), roughness: 0.7, side: THREE.DoubleSide }));
    s.position.set(x, y, 0.7); s.rotation.y = Math.PI / 2; s.castShadow = true; g.add(s); }
  // posters on the pier beside the shop
  if (r() < 0.6) { const n = 1 + Math.floor(r() * 2); for (let i = 0; i < n; i++) { const p = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.7), new THREE.MeshStandardMaterial({ map: posterTex(POSTERS[Math.floor(r() * POSTERS.length)], Math.floor(r() * 1000)), roughness: 0.95, transparent: true, alphaTest: 0.5 }));
    p.position.set((r() < 0.5 ? -1 : 1) * (o.w / 2 - 0.36), 1.6 + i * 0.05, 0.012 + i * 0.002); p.rotation.z = (r() - 0.5) * 0.08; p.receiveShadow = true; g.add(p); } }
  // rooftop water tank or chimney
  if (o.floors > 1 && r() < 0.35) { const tx = (r() - 0.5) * (o.w - 3), tz = -4 - r() * 4;
    add(new THREE.CylinderGeometry(1.1, 1.15, 2.2, 20), M.wood3, tx, o.h + 1.9, tz); add(new THREE.ConeGeometry(1.25, 0.6, 20), M.metal, tx, o.h + 3.3, tz);
    for (const [a, b] of [[-0.7, -0.7], [0.7, -0.7], [-0.7, 0.7], [0.7, 0.7]]) add(box(0.12, 0.8, 0.12, 1), M.wood3, tx + a, o.h + 0.4, tz + b); }
  else if (r() < 0.6) add(box(0.7, 1.4, 0.7, 1), M.brick, (r() - 0.5) * (o.w - 2), o.h + 0.7, -2 - r() * 6);
}

/** The HDRI sky and the sun direction read from its brightest pixel. */
export async function loadSky() {
  const hdr = await new RGBELoader().loadAsync(`${A}hdri/sky.hdr`);
  hdr.mapping = THREE.EquirectangularReflectionMapping;
  const { data, width, height } = hdr.image; let best = 0, bi = 0;
  for (let i = 0; i < width * height; i++) { const l = data[i * 4] + data[i * 4 + 1] + data[i * 4 + 2]; if (l > best) { best = l; bi = i; } }
  const u = (bi % width) / width, v = Math.floor(bi / width) / height;
  const phi = u * Math.PI * 2, theta = v * Math.PI;
  const sunDir = new THREE.Vector3(-Math.cos(phi) * Math.sin(theta), Math.cos(theta), Math.sin(phi) * Math.sin(theta)).normalize();
  return { hdr, sunDir };
}

/** The street's material set: Poly Haven PBR textures at real-world tile sizes, glass, rooms, trim. */
export function streetMaterials(aniso) {
  const M = {
    street: pbr('brick_pavement_02', { ns: 1.2 }, aniso), walk: pbr('concrete_floor_02', {}, aniso), curb: pbr('brushed_concrete', {}, aniso),
    brick: pbr('red_brick_03', {}, aniso), brick2: pbr('brick_wall_001', {}, aniso), plaster: pbr('painted_plaster_wall', { tint: 0xe8dcc4 }, aniso),
    wood: pbr('distressed_painted_planks', {}, aniso), wood2: pbr('blue_painted_planks', { tint: 0xb8b0a0 }, aniso), wood3: pbr('worn_planks', {}, aniso),
    stone: pbr('brushed_concrete', { tint: 0xd8cfbf }, aniso), dirt: pbr('dirt', {}, aniso),
    glass: new THREE.MeshPhysicalMaterial({ color: 0x0b0f12, metalness: 0, roughness: 0.04, envMapIntensity: 1.6, clearcoat: 1, reflectivity: 0.9 }),
    frame: new THREE.MeshStandardMaterial({ color: 0x2c2a26, roughness: 0.55 }),
    glassT: new THREE.MeshPhysicalMaterial({ color: 0xffffff, metalness: 0, roughness: 0.02, transmission: 1, thickness: 0.01, ior: 1.5, envMapIntensity: 1.0, specularIntensity: 1 }),
    room: new THREE.MeshStandardMaterial({ map: wallpaperTex(), color: 0xbfae94, roughness: 0.9, side: THREE.BackSide, envMapIntensity: 0.35, emissive: 0x3a2610, emissiveIntensity: 0.25 }),
    shelf: new THREE.MeshStandardMaterial({ color: 0x4a3524, roughness: 0.8 }),
    lampGlow: new THREE.MeshStandardMaterial({ color: 0xffe3b0, emissive: 0xffc070, emissiveIntensity: 2.5 }),
    curtains: [0xd8ccb0, 0x8a2f22, 0x3c5a48, 0xe6dfcf, 0x6b5a7a].map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.95, side: THREE.DoubleSide })),
    door: pbr('old_planks_02', { tint: 0x6a4a30 }, aniso),
    base: new THREE.MeshStandardMaterial({ color: 0x3d2f24, roughness: 0.7 }),
    void: new THREE.MeshBasicMaterial({ color: 0x050505 }),
    blind: new THREE.MeshStandardMaterial({ color: 0xd9cdb0, roughness: 0.95 }),
    wire: new THREE.MeshStandardMaterial({ color: 0x151515, roughness: 0.6 }),
    metal: pbr('rusty_metal_02', { tint: 0x6a6660 }, aniso),
    leather: new THREE.MeshStandardMaterial({ color: 0x2a1c14, roughness: 0.6 }),
    pole: pbr('worn_planks', { tint: 0x8a7560 }, aniso),
    roofShingle: pbr('rusty_metal_02', { tint: 0x55504a }, aniso),
    glassDark: new THREE.MeshStandardMaterial({ color: 0x1a1d20, roughness: 0.1, metalness: 0.2 }),
    hills: pbr('dirt', { tint: 0x6f6a4c }, aniso),
    ground: pbr('dirt', { tint: 0xa49274 }, aniso),
  };
  // tile scale per surface (metres per texture)
  const set = (m, s) => { for (const k of ['map', 'normalMap', 'roughnessMap', 'aoMap']) if (m[k]) { m[k] = m[k].clone(); m[k].repeat.set(1 / s, 1 / s); m[k].needsUpdate = true; } };
  set(M.street, 2.5); set(M.walk, 3); set(M.brick, 1.6); set(M.brick2, 2); set(M.plaster, 3); set(M.wood, 1.8); set(M.wood2, 1.8); set(M.wood3, 1.8); set(M.door, 1.4); set(M.dirt, 3); set(M.pole, 2); set(M.hills, 40); set(M.ground, 12); set(M.roofShingle, 2); set(M.metal, 1.5);

  return M;
}

/** Shadows and hair cut-outs for a townsperson model, as the street draws them. */
export function prepPerson(root) {
  root.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false;
    const m = o.material; if (/hair|brows|lashes/.test(o.name)) { m.alphaTest = 0.45; m.transparent = false; m.side = THREE.DoubleSide; m.alphaToCoverage = true; }
    if (/shoes/.test(o.name) && !m.userData.shoes) { m.color.multiplyScalar(0.55); m.userData.shoes = 1; }
    if (/body/.test(o.name)) { m.roughness = 0.5; }
  } });
}
/** A stable outfit (suit and hat colours) for one model; the same seed dresses a person the same in the street and the city. */
export function outfit(root, name, seed) {
  const tr = rng(seed), out = new Map();
  root.traverse((o) => { if (o.isMesh && (/hat/.test(o.name) || (/suit/.test(o.name) && CLOTH[name]))) {
    const pal = /hat/.test(o.name) ? HATS : CLOTH[name] || CLOTH.any; out.set(o, pal[Math.floor(tr() * pal.length)]); } });
  return out;
}
export function dress(root, name, seed) {
  for (const [o, c] of outfit(root, name, seed)) { if (!o.userData.own) { o.material = o.material.clone(); o.userData.own = 1; } o.material.color.set(c); }
}

/**
 * Switch a person's animation to clip (cross-fade over fade s). Walk-type clips play at the rate that matches the
 * person's ground speed, so feet don't slide; a clip the model lacks falls back (run -> walk, talk -> idle).
 */
export function setClip(p, clip, fade = 0.25, groundSpeed = 0) {
  if (!p.actions[clip]) clip = clip === 'run' ? (p.actions.walk ? 'walk' : 'walk2') : clip === 'talk' ? 'idle' : clip;
  const next = p.actions[clip]; if (!next) return;
  const nat = p.natural[clip] || 0;
  next.timeScale = nat > 0 && groundSpeed > 0 ? groundSpeed / nat : 1;
  if (p.cur === clip) return;
  const prev = p.cur ? p.actions[p.cur] : null;
  next.enabled = true; next.setEffectiveWeight(1);
  if (prev && fade > 0) { next.crossFadeFrom(prev, fade, false); } else if (prev) prev.setEffectiveWeight(0);
  p.cur = clip;
}

export async function buildStreet(renderer, opts = {}) {
  if (opts.base) A = opts.base;
  const aniso = renderer.capabilities.getMaxAnisotropy();
  const scene = new THREE.Scene();
  const { hdr, sunDir } = await loadSky();
  if (opts.sunDir) sunDir.set(...opts.sunDir).normalize();
  scene.background = hdr; scene.environment = hdr; scene.backgroundIntensity = 1; scene.environmentIntensity = 0.9;
  scene.fog = new THREE.FogExp2(CFG.fog.color, CFG.fog.density);
  const sun = new THREE.DirectionalLight(0xfff0dc, opts.sun ?? 3.2);
  sun.castShadow = true; sun.shadow.mapSize.set(PHONE ? BUDGET.shadow : CFG.shadow.size, PHONE ? BUDGET.shadow : CFG.shadow.size);
  const sc = sun.shadow.camera; sc.left = sc.bottom = -CFG.shadow.box; sc.right = sc.top = CFG.shadow.box; sc.near = 1; sc.far = 120;
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.03; sun.shadow.radius = 2;
  scene.add(sun, sun.target);

  const M = streetMaterials(aniso);

  // anti-tiling by vertex colour: large-scale value noise baked into finely subdivided ground planes
  const vn = (() => { const rr = rng(99), G = 64, t = []; for (let i = 0; i < G * G; i++) t.push(rr());
    const at = (i, j) => t[((j % G + G) % G) * G + ((i % G + G) % G)], sm = (q) => q * q * (3 - 2 * q);
    return (x, y) => { const ix = Math.floor(x), iy = Math.floor(y), fx = sm(x - ix), fy = sm(y - iy); const a = at(ix, iy), b = at(ix + 1, iy), c = at(ix, iy + 1), d = at(ix + 1, iy + 1); return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy; }; })();
  const tint = (geo, sc, str, warm) => { const p = geo.attributes.position, col = new Float32Array(p.count * 3); const v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); const n = 0.6 * vn(v.x / sc, v.z / sc + v.y / sc) + 0.4 * vn(v.x / (sc * 0.3) + 17, v.z / (sc * 0.3) + v.y / (sc * 0.3));
      const k = 1 + (n - 0.5) * 2 * str; col[i * 3] = k * (1 + warm); col[i * 3 + 1] = k; col[i * 3 + 2] = k * (1 - warm); }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3)); return geo; };
  for (const k of ['street', 'walk']) M[k].vertexColors = true;
  const S = CFG.street, L = S.len;
  const rg = new THREE.PlaneGeometry(S.half * 2, L * 2, 48, 720); { const uv = rg.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * S.half * 2, uv.getY(i) * L * 2); } rg.rotateX(-Math.PI / 2); tint(rg, 9, 0.32, 0.03);
  const road = new THREE.Mesh(rg, M.street); road.receiveShadow = true; scene.add(road);
  for (const side of [-1, 1]) {
    const wg = new THREE.PlaneGeometry(S.walk, L * 2, 12, 720); { const uv = wg.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * S.walk, uv.getY(i) * L * 2); } wg.rotateX(-Math.PI / 2); wg.translate(side * (S.half + S.walk / 2), S.curb, 0); tint(wg, 4, 0.35, 0.02);
    const walk = new THREE.Mesh(wg, M.walk); walk.receiveShadow = true; scene.add(walk);
    const curb = new THREE.Mesh(box(0.25, S.curb + 0.02, L * 2, 0.8), M.curb); curb.position.set(side * (S.half + 0.12), (S.curb + 0.02) / 2, 0); curb.receiveShadow = curb.castShadow = true; scene.add(curb);
    // gutter grime strip
    const gut = new THREE.Mesh(plane(0.5, L * 2, 2), M.dirt); gut.rotation.x = -Math.PI / 2; gut.position.set(side * (S.half - 0.25), 0.004, 0); gut.receiveShadow = true; gut.material = M.dirt; scene.add(gut);
  }
  // grime: dirt blended over the paving with a large-scale noise mask, wheel ruts, a few puddles
  const noiseTex = (w, h, seed, f) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d'); const rn = rng(seed);
    const img = x.createImageData(w, h); const grid = []; const G = 24; for (let i = 0; i < (G + 1) * (G * 8 + 1); i++) grid.push(rn());
    const val = (u, v, s) => { const gx = u * s, gy = v * s * 8; const ix = Math.floor(gx), iy = Math.floor(gy), fx = gx - ix, fy = gy - iy; const at = (a, b) => grid[((b % (G * 8)) * (G + 1) + (a % G)) % grid.length];
      const sm = (t) => t * t * (3 - 2 * t); const a = at(ix, iy), b = at(ix + 1, iy), c2 = at(ix, iy + 1), d = at(ix + 1, iy + 1); return a + (b - a) * sm(fx) + (c2 - a) * sm(fy) + (a - b - c2 + d) * sm(fx) * sm(fy); };
    for (let y = 0; y < h; y++) for (let xx = 0; xx < w; xx++) { const u = xx / w, v = y / h; let n = 0.55 * val(u, v, 3) + 0.3 * val(u, v, 9) + 0.15 * val(u, v, 23); n = f(n, u, v); const i = (y * w + xx) * 4; img.data[i] = img.data[i + 1] = img.data[i + 2] = Math.max(0, Math.min(255, n * 255)); img.data[i + 3] = 255; }
    x.putImageData(img, 0, 0); const t = new THREE.CanvasTexture(c); return t; };
  const ruts = (u) => Math.exp(-((u - 0.3) ** 2) / 0.003) + Math.exp(-((u - 0.7) ** 2) / 0.003);
  const grime = new THREE.Mesh(plane(S.half * 2, L * 2, 3), M.dirt.clone());
  grime.material.transparent = true; grime.material.color.set(0xa89a88); grime.material.opacity = 0.85; grime.material.depthWrite = false; grime.material.polygonOffset = true; grime.material.polygonOffsetFactor = -2;
  grime.material.alphaMap = noiseTex(128, 1024, 5, (n, u) => Math.max(0, Math.min(1, (n - 0.56) * 3.2 + 0.22 * ruts(u) + 0.5 * Math.max(0, Math.abs(u - 0.5) * 2 - 0.84) * 6)));
  grime.rotation.x = -Math.PI / 2; grime.position.y = 0.006; grime.receiveShadow = true; scene.add(grime);
  const puddleM = new THREE.MeshPhysicalMaterial({ color: 0x0e0d0b, roughness: 0.05, metalness: 0, envMapIntensity: 0.55, opacity: 0.85, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 });
  puddleM.alphaMap = noiseTex(128, 128, 9, (n, u, v) => { const d = Math.hypot(u - 0.5, (v - 0.5)); return Math.max(0, Math.min(1, (0.40 - d - (n - 0.5) * 0.22) * 6)); });
  const pr = rng(31);
  for (let i = 0; i < (opts.puddles ?? 0); i++) { const pw = 1 + pr() * 2.4, pl = 1.2 + pr() * 3; const p = new THREE.Mesh(new THREE.PlaneGeometry(pw, pl), puddleM); p.rotation.x = -Math.PI / 2; p.rotation.z = pr() * 3; p.position.set((pr() - 0.5) * S.half * 1.6, 0.012, -L * 0.6 + pr() * L * 1.2); p.receiveShadow = true; scene.add(p); }
  // ground decals
  {
    const at = decalAtlas(); const dm = new THREE.MeshStandardMaterial({ map: at, transparent: true, depthWrite: false, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -2 });
    const dr = rng(19); const geos = [];
    const put = (cellI, x, y, z, sz) => { const g = new THREE.PlaneGeometry(sz, sz); const uv = g.attributes.uv; const cu = (cellI % 4) / 4, cv = 1 - (Math.floor(cellI / 4) + 1) / 2;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, cu + uv.getX(i) / 4, cv + uv.getY(i) / 2);
      g.rotateX(-Math.PI / 2); g.rotateY(dr() * 6.28); g.translate(x, y, z); geos.push(g); };
    for (let i = 0; i < 260; i++) { const onRoad = dr() < 0.55; const side = dr() < 0.5 ? -1 : 1;
      const x = onRoad ? (dr() - 0.5) * S.half * 1.9 : side * (S.half + 0.3 + dr() * (S.walk - 0.5)); const z = (dr() - 0.5) * L * 1.9;
      const pick = onRoad ? [0, 1, 5, 6, 7, 4, 2][Math.floor(dr() * 7)] : [0, 2, 3, 4, 7, 2, 6][Math.floor(dr() * 7)];
      put(pick, x, onRoad ? 0.008 : S.curb + 0.004, z, pick === 3 ? 0.6 : 0.6 + dr() * 1.4); }
    const dmesh = new THREE.Mesh(mergeGeometries(geos), dm); dmesh.receiveShadow = true; scene.add(dmesh);
  }
  // facades
  const r = rng(opts.seed ?? 1924);
  const names = ['Hardware', 'Mercantile', 'Barber', 'Drugs', 'Hotel', 'Saloon', 'Bakery', 'Bank', 'Tailor', 'Assay Office', 'Feed & Seed', 'Telegraph', 'Cafe', 'Dry Goods', 'Gunsmith', 'Land Office'];
  const walls = [['brick', 'stone', 'masonry'], ['brick2', 'stone', 'masonry'], ['plaster', 'stone', 'masonry'], ['wood', 'wood3', 'wood'], ['wood2', 'wood3', 'wood']];
  const awn = [['#7c2a22', '#e9dfc8'], ['#2f4b3a', '#e6dcc3'], ['#24364f', '#e8e0cb'], null, null];
  const signs = [['#1f2a24', '#e8d9a8'], ['#e9e0c8', '#3a1d16'], ['#5b1f18', '#f0e2b6'], ['#14202c', '#d9c38a']];
  let n = 0; const doors = [];
  // shop signs and doors stand for the town's real places when the game passes them (opts.places: [{id, name}])
  const placeFor = (k) => (opts.places?.length ? opts.places[k % opts.places.length] : null);
  if (opts.places?.length) names.splice(0, names.length, ...opts.places.map((p) => p.name));
  for (const side of [-1, 1]) {
    let z = -L;
    while (z < L) {
      const w = 6 + Math.floor(r() * 5), floors = 1 + Math.floor(r() * 3.6), [wall, trim, kind] = walls[Math.floor(r() * walls.length)];
      const h = floors === 1 ? 5.4 : 4.2 + (floors - 1) * 3.4 + 0.6;
      const sg = signs[Math.floor(r() * signs.length)];
      const b = building(M, { w, h, depth: 12, wall, trim, floors, kind, sign: names[n++ % names.length], signBg: sg[0], signFg: sg[1], awning: awn[Math.floor(r() * awn.length)] }, r);
      clutter(b, M, { w, h, floors, kind, name: names[(n + 3) % names.length] }, r);
      b.position.set(side * (S.half + S.walk), S.curb, z + w / 2); b.rotation.y = -side * Math.PI / 2;
      scene.add(b); b.updateMatrixWorld(true);
      { const shopW = w - 1.4, dp = b.localToWorld(new THREE.Vector3(shopW / 2 - 0.575, 0, 0.35)); doors.push({ kind: 'door', x: dp.x, y: S.curb, z: dp.z, side, place: placeFor(doors.length), halfWidth: 0.7, height: 2.6 }); }
      z += w + (r() < 0.12 ? 2.2 : 0);
    }
  }
  // the street ends at a white church; hills and distant scrub beyond the town
  {
    const ch = new THREE.Group(); const wM = M.plaster;
    const body = new THREE.Mesh(box(12, 9, 16, 3), wM); body.position.set(0, 4.5, -8); ch.add(body);
    const roof = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 9.2, 5, 4, 1), M.roofShingle); roof.rotation.y = Math.PI / 4; roof.scale.set(0.95, 1, 1.25); roof.position.set(0, 11.5, -8); ch.add(roof);
    const tower = new THREE.Mesh(box(4, 16, 4, 2), wM); tower.position.set(0, 8, 1); ch.add(tower);
    const spire = new THREE.Mesh(new THREE.ConeGeometry(2.6, 9, 4), M.roofShingle); spire.rotation.y = Math.PI / 4; spire.position.set(0, 20.5, 1); ch.add(spire);
    const door = new THREE.Mesh(box(1.8, 3.2, 0.2, 1), M.door); door.position.set(0, 1.6, 3.05); ch.add(door);
    for (const [x, y] of [[-3.6, 4], [3.6, 4]]) { const w = new THREE.Mesh(box(1.2, 3.2, 0.2, 1), M.glassDark); w.position.set(x, y, 0.05); ch.add(w); }
    const louv = new THREE.Mesh(box(1.6, 2, 0.2, 1), M.glassDark); louv.position.set(0, 13.5, 3.05); ch.add(louv);
    ch.position.set(0, 0, L + 10); ch.rotation.y = Math.PI; ch.traverse((m) => { if (m.isMesh) { m.castShadow = m.receiveShadow = true; } }); scene.add(ch);
    const hills = new THREE.Mesh(new THREE.CylinderGeometry(420, 420, 60, 64, 4, true), M.hills);
    const hp = hills.geometry.attributes.position, hr = rng(3);
    for (let i = 0; i < hp.count; i++) { const y = hp.getY(i); if (y > 0) { const a = Math.atan2(hp.getZ(i), hp.getX(i)); hp.setY(i, 4 + 18 * (0.5 + 0.5 * Math.sin(a * 3 + 1)) * (0.6 + 0.4 * Math.sin(a * 11)) + hr() * 3); } else hp.setY(i, -2); }
    hills.geometry.computeVertexNormals(); hills.material.side = THREE.BackSide; scene.add(hills);
    const plain = new THREE.Mesh(new THREE.CircleGeometry(430, 48), M.ground); plain.rotation.x = -Math.PI / 2; plain.position.y = -0.03; plain.receiveShadow = true; scene.add(plain);
  }
  // props
  const gl = new GLTFLoader(); // no meshopt/draco: their decoders need WebAssembly, which the host CSP forbids
  const load = async (n) => { const sc = (await gl.loadAsync(ASSET.model(A, n))).scene; capTextures(sc, BUDGET.props); return sc; };
  const P = {};
  await Promise.all((opts.props || ['street_lamp_01', 'fire_hydrant', 'metal_trash_can', 'wooden_barrels_01', 'wooden_crate_01', 'painted_wooden_bench', 'cardboard_box_01', 'trashbag', 'hand_truck', 'water_manhole_cover', 'barrel_03', 'barrel_stove', 'folding_wooden_stool', 'ladder_sectioned_01', 'wooden_crate_02']).map(async (k) => { P[k] = await load(k); }));
  // multi-variant packs (plants): split into their LOD0 pieces, centred, cut-out alpha
  const VAR = {};
  P.fire_hydrant.children.filter((c) => c.name !== 'fire_hydrant_aged' && !/^fire_hydrant_(cap|chain)_?\d*_aged$/.test(c.name) && /aged/.test(c.name)).forEach((c) => c.removeFromParent());
  P.fire_hydrant.children.filter((c) => c.name === 'fire_hydrant' || /^fire_hydrant_(cap_0\d|chain)$/.test(c.name)).forEach((c) => c.removeFromParent());
  P.fire_hydrant.traverse((c) => { if (c.name && /aged/.test(c.name) && c.parent === P.fire_hydrant) c.position.set(0, c.position.y, 0); });
  for (const k of ['grass_medium_01', 'grass_medium_02', 'dandelion_01', 'dry_branches_medium_01'].filter((k) => P[k])) {
    VAR[k] = P[k].children.filter((c) => /LOD0$/.test(c.name) || !/LOD\d/.test(c.name)).map((c) => { const o = c.clone(); o.position.set(0, 0, 0);
      o.traverse((m) => { if (m.isMesh) { m.material = m.material.clone(); m.material.transparent = false; m.material.alphaTest = 0.5; m.material.side = THREE.DoubleSide; } }); return o; });
  }
  const vr = rng(8);
  // props sit on their lowest point, whatever their file's origin
  const groundOff = {}; for (const k in P) { const bb = new THREE.Box3().setFromObject(P[k]); groundOff[k] = Number.isFinite(bb.min.y) ? -bb.min.y : 0; }
  const place = (k, x, z, ry = 0, s = 1) => { const o = VAR[k] ? VAR[k][Math.floor(vr() * VAR[k].length)].clone() : P[k].clone(); o.position.set(x, S.curb + (VAR[k] ? 0 : (groundOff[k] ?? 0) * s), z); o.rotation.y = ry; o.scale.setScalar(s); o.traverse((m) => { if (m.isMesh) { m.castShadow = m.receiveShadow = true; } }); scene.add(o); return o; };
  for (const side of [-1, 1]) for (let z = -L + 6; z < L; z += 16) place('street_lamp_01', side * (S.half + 0.5), z + (side > 0 ? 8 : 0), side > 0 ? Math.PI : 0);
  for (let z = -L + 10; z < L; z += 23) {
    const side = r() < 0.5 ? -1 : 1, x = side * (S.half + S.walk - 0.7);
    const pick = ['barrel_03', 'wooden_crate_01', 'painted_wooden_bench', 'metal_trash_can', 'cardboard_box_01', 'hand_truck', 'trashbag'][Math.floor(r() * 7)];
    place(pick, x, z, side > 0 ? -Math.PI / 2 : Math.PI / 2);
    if (r() < 0.5) place('wooden_crate_01', x, z + 1.1, r() * 0.6);
  }
  place('fire_hydrant', S.half + 0.55, 4.5, 0); place('fire_hydrant', -S.half - 0.55, -21, 0);
  // weeds where walls meet pavement and along the curb
  const wr = rng(4);
  for (const side of (opts.weeds ? [-1, 1] : [])) for (let z = -L; z < L; z += 1.3 + wr() * 3) {
    const atWall = wr() < 0.6, x = side * (atWall ? S.half + S.walk - 0.12 - wr() * 0.15 : S.half + 0.3 + wr() * 0.1);
    const k = ['grass_medium_01', 'grass_medium_02', 'dandelion_01', 'grass_medium_01'][Math.floor(wr() * 4)];
    const o = place(k, x, z, wr() * 6.28, 0.35 + wr() * 0.45); o.traverse((m) => { if (m.isMesh) m.castShadow = false; });
  }
  for (let z = -L + 4; opts.weeds && z < L; z += 7 + wr() * 9) { const side = wr() < 0.5 ? -1 : 1; const o = place(['grass_medium_02', 'dandelion_01'][Math.floor(wr() * 2)], side * (S.half - 0.1 - wr() * 0.2), z, wr() * 6, 0.3 + wr() * 0.3); o.position.y = 0; }
  for (let z = -L + 14; z < L; z += 19) { const side = wr() < 0.5 ? -1 : 1, x = side * (S.half + S.walk - 0.55);
    const k = ['barrel_03', 'barrel_stove', 'folding_wooden_stool', 'wooden_crate_02', 'ladder_sectioned_01', 'barrel_03'][Math.floor(wr() * 6)];
    const o = place(k, x, z, side > 0 ? -Math.PI / 2 + (wr() - 0.5) : Math.PI / 2 + (wr() - 0.5)); if (k === 'ladder_sectioned_01') { o.rotation.z = side * 0.25; } }
  const mh = P.water_manhole_cover.clone(); mh.position.set(1.5, 0.005, 8); scene.add(mh);
  // poles and wires on one side
  const poleM = M.pole, pts = [];
  for (let z = -L; z <= L; z += 22) {
    const x = -(S.half + 0.6), hP = 9;
    const p = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.15, hP, 10), poleM); p.position.set(x, hP / 2, z); p.castShadow = true; scene.add(p);
    const cross = new THREE.Mesh(box(2.4, 0.12, 0.12, 1), poleM); cross.position.set(x, hP - 0.6, z); cross.castShadow = true; scene.add(cross);
    for (const o of [-0.9, -0.3, 0.3, 0.9]) { const ins = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.045, 0.14, 8), new THREE.MeshStandardMaterial({ color: 0x5b7a6a, roughness: 0.2 })); ins.position.set(x + o, hP - 0.47, z); scene.add(ins); }
    pts.push(new THREE.Vector3(x, hP - 0.4, z));
  }
  wires(scene, pts, M.wire);

  // parked and moving trucks
  const trucks = [];
  const tr2 = rng(12);
  for (const [x, z, ry, col] of opts.trucks || [[S.half - 1.1, 3, 0, 0x1d2420], [-(S.half - 1.1), -14, Math.PI, 0x3a2a1c], [S.half - 1.1, 26, 0, 0x22303a], [-(S.half - 1.1), 40, Math.PI, 0x1b1b1b]]) {
    const t = makeTruck(M, { color: col, cargo: (g, bz) => { if (tr2() < 0.7) for (let i = 0; i < 3; i++) { const c = P.wooden_crate_01.clone(); c.scale.setScalar(0.55); c.position.set(-0.3 + i * 0.3, 0.68, bz + (tr2() - 0.5) * 0.8); c.rotation.y = tr2(); g.add(c); } } });
    t.position.set(x, 0, z); t.rotation.y = ry; t.traverse((m) => { if (m.isMesh) { m.castShadow = m.receiveShadow = true; } }); scene.add(t); trucks.push(t);
  }
  // people
  const people = [];
  const mixers = [];
  const models = await Promise.all((opts.models || ['walter']).map((m) => gl.loadAsync(ASSET.person(A, m)).then((g) => { capTextures(g.scene, BUDGET.people); return g; })));
  const modelNames = opts.models || ['walter'];
  models.forEach((g, i) => { g.userData.name = modelNames[i]; });
  const meta = await Promise.all((opts.models || ['walter']).map((m) => fetch(`${A}people/${m}.json`).then((x) => x.json())));
  const blobM = SOOT(); blobM.alphaMap = gradTex('radial'); blobM.opacity = 0.3;
  const spawn = (mi, clip, x, z, heading, speed, phase) => {
    const root = SkeletonUtils.clone(models[mi].scene); prepPerson(root);
    dress(root, models[mi].userData.name, Math.floor(x * 131 + z * 17 + mi * 7));
    root.position.set(x, S.curb, z); root.rotation.y = heading; scene.add(root);
    const blob = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.62), blobM); blob.rotation.x = -Math.PI / 2; blob.position.y = 0.006; root.add(blob);
    const mixer = new THREE.AnimationMixer(root);
    // every clip the model has gets an action; only one plays at full weight (setClip cross-fades)
    const actions = {};
    for (const a of models[mi].animations) { const act = mixer.clipAction(a); act.enabled = true; act.setEffectiveWeight(0); act.play(); act.time = phase * a.duration; actions[a.name] = act; }
    const natural = {}; for (const k of Object.keys(actions)) natural[k] = meta[mi].clips[k]?.speed || 0;
    const p = { root, mixer, speed, heading, clip, x, z, phase, id: null, model: models[mi].userData.name, actions, natural, cur: null };
    setClip(p, actions[clip] ? clip : Object.keys(actions)[0], 0);
    people.push(p); return p;
  };
  // who plays the next crowd member: the next being in opts.cast (by model), else a random extra
  const cast = (opts.cast || []).filter((c) => modelNames.includes(c.model)); let ck = 0;
  const pickMi = (rnd) => (ck < cast.length ? modelNames.indexOf(cast[ck].model) : Math.floor(rnd * models.length));
  // a townsperson wears the same outfit here as in the city view: dressed from their id
  const tag = (p) => { if (p && ck < cast.length) { p.id = cast[ck++].id; dress(p.root, p.model, p.id); } return p; };
  const rr = rng(77);
  const keepOut = opts.keepOut || [];
  for (let i = 0, tries = 0; i < (opts.people ?? CFG.people) && tries < 400; tries++) {
    const side = rr() < 0.5 ? -1 : 1, dir = rr() < 0.5 ? 1 : -1;
    const x = side * (S.half + 0.9 + rr() * (S.walk - 1.6));
    const z = -45 + rr() * 90;
    if (keepOut.some(([kx, kz, kr]) => Math.hypot(kx - x, kz - z) < kr) || people.some((p) => Math.hypot(p.x - x, p.z - z) < 3)) continue;
    i++;
    const mi = pickMi(rr());
    if (rr() < 0.7) tag(spawn(mi, rr() < 0.5 ? 'walk' : 'walk2', x, z, dir > 0 ? 0 : Math.PI, 1.0 + rr() * 0.35, rr()));
    else { const a = rr() * Math.PI * 2; tag(spawn(mi, 'talk', x, z, a, 0, rr()));
      if (rr() < 0.7) { const r2 = rr(); const mj = ck < cast.length ? pickMi(r2) : (mi + 1 + Math.floor(r2 * (models.length - 1))) % models.length; const d = 0.9 + rr() * 0.3;
        tag(spawn(mj, rr() < 0.5 ? 'talk' : 'idle', x + Math.sin(a) * d, z + Math.cos(a) * d, a + Math.PI, 0, rr())); } }
  }
  const tmp = new THREE.Vector3();
  /** Advance every person's animation by dt (movement itself comes from the engine's nav in mountStreet). */
  function animate(dt) { for (const p of people) p.mixer.update(dt); }
  let csm = null;
  function useCamera(camera) {
    sun.castShadow = false; sun.intensity = 0; // CSM owns the sun
    csm = new CSM({ maxFar: 140, cascades: BUDGET.cascades, mode: 'practical', parent: scene, shadowMapSize: BUDGET.csmSize, lightDirection: sunDir.clone().negate(), camera, lightIntensity: opts.sun ?? 3.2, lightMargin: 80, shadowBias: -0.0003 });
    csm.lights.forEach((l) => { l.color.set(0xfff0dc); l.shadow.normalBias = 0.03; l.shadow.radius = 2; });
    scene.traverse((o) => { if (o.isMesh) { const ms = Array.isArray(o.material) ? o.material : [o.material]; ms.forEach((m) => { if (!m.userData.csm && !m.isMeshBasicMaterial) { const prev = m.onBeforeCompile, key = m.customProgramCacheKey; csm.setupMaterial(m); const mine = m.onBeforeCompile; m.onBeforeCompile = (sh, rr) => { mine(sh, rr); if (prev && prev !== THREE.Material.prototype.onBeforeCompile) prev(sh, rr); }; if (key) m.customProgramCacheKey = () => 'csm' + key.call(m); m.userData.csm = 1; } }); } });
  }
  /**
   * Daylight from the game's hour (fractional): the sun dims and warms toward evening, night darkens the frame and
   * lights the shop rooms and lamps. Returns how dark it is (0 day .. 1 night) so the caller can grade the frame.
   */
  const baseSun = opts.sun ?? 3.2, baseRoom = M.room.emissiveIntensity, baseLamp = M.lampGlow.emissiveIntensity;
  function setDaylight(hour) {
    const day = Math.max(0, Math.sin(((hour - 6) / 12) * Math.PI)), night = 1 - Math.min(1, day * DAYLIGHT.ramp);
    const k = night > 0.9 ? DAYLIGHT.moon : 0.35 + 0.65 * Math.min(1, day * 2);
    const col = day < 0.15 ? DAYLIGHT.dusk[0] : day < 0.35 ? DAYLIGHT.dusk[1] : 0xfff0dc;
    if (csm) csm.lights.forEach((l) => { l.intensity = baseSun * k; l.color.set(col); }); else { sun.intensity = baseSun * k; sun.color.set(col); }
    scene.backgroundIntensity = 1 - DAYLIGHT.skyDim * night;
    M.room.emissiveIntensity = baseRoom + (DAYLIGHT.windows - baseRoom) * night;
    M.lampGlow.emissiveIntensity = baseLamp + DAYLIGHT.lamps * night;
    return night;
  }
  function aimShadow(target) {
    if (csm) { csm.update(); return; }
    sun.target.position.copy(target); sun.position.copy(target).addScaledVector(sunDir, 60); sun.target.updateMatrixWorld();
  }
  return { scene, sun, sunDir, people, trucks, doors, animate, aimShadow, setDaylight, spawn, useCamera, M, L };
}

// cinematic grade + vignette, after tone mapping
const GradeShader = {
  uniforms: { tDiffuse: { value: null }, sat: { value: 1.08 }, contrast: { value: 1.06 }, warm: { value: 0.03 }, vig: { value: 0.28 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
  fragmentShader: `uniform sampler2D tDiffuse; uniform float sat, contrast, warm, vig; varying vec2 vUv;
  void main(){ vec4 c=texture2D(tDiffuse,vUv); vec3 x=c.rgb; float l=dot(x,vec3(0.2126,0.7152,0.0722));
    x=mix(vec3(l),x,sat); x=(x-0.5)*contrast+0.5; x+=vec3(warm,warm*0.4,-warm);
    float d=distance(vUv,vec2(0.5)); x*=1.0-vig*smoothstep(0.35,0.85,d); gl_FragColor=vec4(clamp(x,0.0,1.0),c.a);} `,
};

export function makeComposer(renderer, scene, camera, w, h, o = {}) {
  const comp = new EffectComposer(renderer);
  comp.addPass(new RenderPass(scene, camera));
  if (o.ao !== false) {
    const ao = new GTAOPass(scene, camera, w, h);
    ao.updateGtaoMaterial({ radius: 1.4, distanceExponent: 1.6, thickness: 2.5, scale: 3.2, distanceFallOff: 1.0, samples: 16 });
    ao.blendIntensity = 1.0; if (o.aoOut) ao.output = GTAOPass.OUTPUT[o.aoOut]; comp.addPass(ao); comp.ao = ao;
  }
  const bloom = new UnrealBloomPass(new THREE.Vector2(w, h), 0.18, 0.5, 0.92); comp.addPass(bloom);
  comp.addPass(new OutputPass());
  comp.addPass(new ShaderPass(GradeShader));
  comp.addPass(new SMAAPass(w, h));
  return comp;
}


// ---------------------------------------------------------------- the live street (in the game view)
// Camera modes: 'behind' is the raised chase camera, 'pov' is through their eyes. The city view from above is city3d.js.
/** Day and night on the street (matches the city view's CITY_ART.night). */
export const DAYLIGHT = { ramp: 7, dim: 0.55, moon: 0.08, skyDim: 0.85, windows: 1.3, lamps: 6, dusk: [0x9fb4e8, 0xffc08a] };

export const STREET = {
  speed: 1.15, smallWidth: 700, crowd: { small: 24, big: 52 }, // phones draw fewer passers-by (memory)
  wallGap: 0.35, // the camera stays this far (m) in front of the shopfronts
  groundEye: 0.15, // the camera can come down to this height (m) above the street, no lower
  walkEdge: 0.45, // people keep this far (m) from the shopfronts
  wrap: 0.8, // cruising walkers loop at this fraction of the street's half-length
  ring: { r: 0.42, color: 0xd9b45b },
  pin: { r: 0.3, color: 0xf4efe3 }, // where you tapped to go
  whereEvery: 1500, // ms between checks of where each townsperson is in the game (going indoors, coming out)
  fov: 52,
};

/**
 * Mount the live street into host. being: who to follow first. cast: [{id, being}] for the crowd (each gets their own look).
 * places: [{id, name}] the shop doors stand for. Movement, cameras, picking and verbs come from the 3D engine (vendor/3d_engine).
 * Callbacks: onPick(id) a townsperson was tapped; onDoor(door) a door was tapped ({place, x, z}); onMoved(state) the
 * controlled walker's gait/destination changed. Returns the controller (setMode, follow, select, setGait, walkTo, ...).
 */
export async function mountStreet(host, { base, being, cast = [], places = [], mode = 'behind', onReady, onPick, onDoor, onMoved, onLost, timeScale = () => 1, hour = null, whereabouts = null } = {}) {
  const manifest = await fetch(`${base}manifest.json`).then((r) => r.json());
  const small = host.clientWidth < STREET.smallWidth;
  const W = () => host.clientWidth, H = () => host.clientHeight;
  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, small ? 1.25 : 1.5)); renderer.setSize(W(), H());
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = CFG.exposure;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.domElement.className = 'street3d'; host.appendChild(renderer.domElement);
  try {
  const heroModel = lookFor(being || {}, manifest.people);
  const models = [heroModel, ...manifest.people.filter((m) => m !== heroModel)];
  const crowd = cast.filter((c) => c.id !== being?.id).map((c) => ({ id: c.id, model: lookFor(c.being, manifest.people) }));
  const st = await buildStreet(renderer, { base, models, cast: crowd, places, props: manifest.props, people: small ? STREET.crowd.small : STREET.crowd.big, keepOut: [[CFG.street.half + 1.6, 0, 6]] });
  const cam = new THREE.PerspectiveCamera(STREET.fov, W() / H(), 0.08, 500);
  const hero = st.spawn(0, 'walk2', CFG.street.half + 1.6, -CFG.street.len * 0.6, 0, STREET.speed, 0); hero.id = being?.id ?? null;
  if (hero.id != null) dress(hero.root, heroModel, hero.id);
  st.useCamera(cam);
  const comp = makeComposer(renderer, st.scene, cam, W() * renderer.getPixelRatio(), H() * renderer.getPixelRatio(), { ao: !small });
  const grade = comp.passes.find((q) => q.uniforms?.vig); // the colour grade pass (night cools it)
  // ---- movement: every person is an engine agent; walkers cruise and loop, talkers stand, nobody walks through anybody
  const S = CFG.street, L = st.L, edge = S.half + S.walk - STREET.walkEdge;
  const bounds = { minX: -edge, maxX: edge, minZ: -L, maxZ: L };
  for (const p of st.people) {
    p.agent = makeAgent({ x: p.root.position.x, z: p.root.position.z, heading: p.heading, id: p.id, cruise: p.speed > 0, fixed: p.speed === 0, pace: p.speed > 0 ? p.speed / NAV.speed.walk : 1 });
    p.talker = p.speed === 0 && p.clip === 'talk';
  }
  // the explorer: a bodiless agent for the Explore camera
  const explorer = makeAgent({ x: 0, z: hero.agent.z, heading: 0, gait: 'stop' });
  // ---- markers: a brass ring under whoever is selected, a small pale ring where you tapped to go
  const ringOf = (r, color) => { const m = new THREE.Mesh(new THREE.RingGeometry(r - 0.05, r, 48), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85, depthWrite: false })); m.rotation.x = -Math.PI / 2; m.visible = false; return m; };
  const ring = ringOf(STREET.ring.r, STREET.ring.color), pin = ringOf(STREET.pin.r, STREET.pin.color); st.scene.add(pin);
  const rig = createRig(); rig.setMode(mode === 'pov' ? 'pov' : mode === 'explore' ? 'explore' : 'behind');
  let target = hero, picked = null;
  const controlled = () => (rig.mode === 'explore' ? explorer : target.agent);
  const byId = (id) => st.people.find((p) => p.id === id);
  // ---- input: one finger drags to look or taps; two fingers pinch to zoom
  const el = renderer.domElement, touches = new Map(); let downAt = null, moved = false;
  const pinchD = () => { const [a, b] = [...touches.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
  const pinchY = () => { const [a, b] = [...touches.values()]; return (a.y + b.y) / 2; };
  el.addEventListener('webglcontextlost', (e) => { e.preventDefault(); if (alive) onLost?.(); }); // the browser took the GPU back (memory): let the game fall back
  el.addEventListener('pointerdown', (e) => {
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY }); el.setPointerCapture?.(e.pointerId);
    if (touches.size === 2) { rig.pinchStart(pinchD(), pinchY()); downAt = null; moved = true; return; }
    downAt = { x: e.clientX, y: e.clientY }; moved = false; rig.dragStart(e.clientX, e.clientY);
  });
  el.addEventListener('pointermove', (e) => {
    if (!touches.has(e.pointerId)) return; touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touches.size >= 2) { rig.pinchMove(pinchD(), pinchY()); return; }
    if (downAt && Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > PICK.slop) moved = true;
    rig.dragMove(e.clientX, e.clientY);
  });
  const lift = (e) => { const was = touches.size; touches.delete(e.pointerId);
    if (was === 2) { rig.pinchEnd(); return; }
    rig.dragEnd(); if (e.type === 'pointerup' && downAt && !moved) tap(e.clientX, e.clientY); downAt = null; };
  el.addEventListener('pointerup', lift); el.addEventListener('pointercancel', lift);
  el.addEventListener('wheel', (e) => { e.preventDefault(); rig.pinchStart(100); rig.pinchMove(100 * Math.exp(-e.deltaY / 400)); rig.pinchEnd(); }, { passive: false }); // desktop: scroll to zoom
  function tap(cx, cy) {
    const ndc = toNdc(cx, cy, el.getBoundingClientRect());
    const people = st.people.filter((p) => p.id != null && !(rig.mode === 'pov' && p === target)).map((p) => ({ x: p.root.position.x, y: p.root.position.y, z: p.root.position.z, p }));
    const who = pickColumn(cam, people, ndc);
    if (who) { onPick?.(who.p.id); return; }
    const door = pickColumn(cam, st.doors, ndc);
    if (door && door.place) { onDoor?.({ place: door.place, x: door.x, z: door.z }); return; }
    const g = pickGround(cam, ndc, S.curb * 0.5);
    if (g) walkTo(g.x, g.z);
  }
  function walkTo(x, z, gait) {
    if (rig.mode === 'explore') { // the explorer has no body: it jumps straight there, facing the way it went
      x = Math.max(bounds.minX, Math.min(bounds.maxX, x)); z = Math.max(bounds.minZ, Math.min(bounds.maxZ, z));
      explorer.heading = Math.atan2(x - explorer.x, z - explorer.z) - rig.yaw; explorer.x = x; explorer.z = z; explorer.dest = null; rig.snap(); return;
    }
    const a = controlled(); goTo(a, Math.max(bounds.minX, Math.min(bounds.maxX, x)), Math.max(bounds.minZ, Math.min(bounds.maxZ, z)), gait || (a.gait === 'stop' ? 'walk' : a.gait));
    pin.position.set(a.dest.x, S.curb + 0.02, a.dest.z); pin.visible = true; onMoved?.(state());
  }
  const state = () => { const a = controlled(); return { gait: a.gait, going: !!a.dest, mode: rig.mode }; };
  const ro = new ResizeObserver(() => { if (!W() || !H()) return; renderer.setSize(W(), H()); comp.setSize(W(), H()); cam.aspect = W() / H(); cam.updateProjectionMatrix(); }); ro.observe(host);
  // keep the camera out of the shopfronts: clamp it to the open street between the building lines
  const wallX = S.half + S.walk - STREET.wallGap;
  const clamp = (q) => ({ ...q, x: Math.max(-wallX, Math.min(wallX, q.x)), y: Math.max(STREET.groundEye, q.y) });
  let alive = true, paused = false, last = performance.now(), raf = 0, lastFree = 0, lastWhere = 0;
  // ---- going indoors: townsfolk whose place has a door on this street walk to it and go in; they come out when they leave
  const doorOf = (placeId) => st.doors.find((d) => d.place?.id === placeId) || null;
  function goIndoors() {
    for (const p of st.people) {
      if (p.id == null || p === target || p.talker) continue;
      const w = whereabouts(p.id); if (!w) continue;
      if (p.inside != null) {
        if (w.moving || w.at !== p.inside) { // out they come, onto the pavement in front of the door
          const d = doorOf(p.inside); p.inside = null; show(p, true);
          if (d) { p.agent.x = d.x - d.side * 0.8; p.agent.z = d.z; p.agent.heading = p.id % 2 ? 0 : Math.PI; }
          p.agent.dest = null; p.agent.cruise = true; p.agent.gait = 'walk';
        }
        continue;
      }
      const d = !w.moving ? doorOf(w.at) : null;
      if (d && !p.entering) { p.entering = w.at; goTo(p.agent, d.x, d.z, 'walk'); }
      else if (!d && p.entering) { p.entering = null; p.agent.dest = null; p.agent.cruise = true; }
    }
  }
  function frame(now) {
    if (!alive) return;
    const dt = Math.min(0.1, (now - last) / 1000); last = now;
    if (!paused) {
      const sdt = dt * Math.max(0, timeScale()); // the street's clock follows the game's speed: 0 freezes it, 0.5 is slow motion
      if (sdt > 0) {
        if (whereabouts && now - lastWhere > STREET.whereEvery) { lastWhere = now; goIndoors(); }
        const all = st.people.filter((p) => !p.inside).map((p) => p.agent); all.push(explorer);
        const arrived = step(all, sdt, bounds);
        if (arrived.includes(controlled())) { pin.visible = false; onMoved?.(state()); }
        for (const p of st.people) if (p.entering && arrived.includes(p.agent)) { p.inside = p.entering; p.entering = null; show(p, false); }
        for (const p of st.people) {
          const a = p.agent;
          if (a.cruise && Math.abs(a.z) > L * STREET.wrap) a.z = -Math.sign(a.z) * L * STREET.wrap; // loop the passers-by round
          p.root.position.x = a.x; p.root.position.z = a.z; p.root.rotation.y = a.heading;
          setClip(p, p.talker && !a.moving ? 'talk' : clipFor(a) === 'walk' && p.clip === 'walk2' ? 'walk2' : clipFor(a), 0.25, a.speed);
        }
        st.animate(sdt);
      }
      const tp = rig.mode === 'explore' ? { x: explorer.x, y: S.curb, z: explorer.z, heading: explorer.heading } : { x: target.root.position.x, y: target.root.position.y, z: target.root.position.z, heading: target.root.rotation.y };
      const f = rig.update(tp, dt, clamp);
      cam.position.set(f.pos.x, f.pos.y, f.pos.z); cam.lookAt(f.look.x, f.look.y, f.look.z);
      const fov = rig.fov(STREET.fov); if (Math.abs(cam.fov - fov) > 0.01) { cam.fov = fov; cam.updateProjectionMatrix(); }
      if (picked) { ring.visible = true; picked.root.add(ring); ring.position.set(0, 0.02, 0); } else ring.visible = false;
      if (hour) { const night = st.setDaylight(hour()); renderer.toneMappingExposure = CFG.exposure * (1 - DAYLIGHT.dim * night);
        if (grade) { grade.uniforms.warm.value = 0.03 - 0.07 * night; grade.uniforms.sat.value = 1.08 - 0.3 * night; } }
      st.aimShadow(new THREE.Vector3(tp.x, tp.y, tp.z)); comp.render();
      if (PHONE && now - lastFree > 2000) { lastFree = now; uploadAndFree(renderer, st.scene); }
    }
    raf = requestAnimationFrame(frame);
  }
  raf = requestAnimationFrame(frame);
  function show(p, on) { p.root.traverse((o) => { if (o.isMesh && o !== ring) o.visible = on; }); }
  const hideFor = () => { for (const p of st.people) show(p, true); if (rig.mode === 'pov') show(target, false); };
  hideFor(); // mounted straight into their eyes: don't start inside their head
  onReady?.();
  return {
    hero: heroModel,
    get mode() { return rig.mode; },
    get following() { return target.id; },
    /** 'behind' | 'pov' | 'explore' (Explore starts where the camera's person stands) */
    setMode(m) {
      if (m === rig.mode) return;
      if (m === 'explore') { const h = target.agent.heading + rig.yaw; explorer.x = target.agent.x - Math.sin(h) * 2.5; explorer.z = target.agent.z - Math.cos(h) * 2.5; explorer.heading = target.agent.heading; explorer.gait = 'stop'; explorer.dest = null; } // start a step behind them, facing the same way (the rig adds its own yaw)
      rig.setMode(m); hideFor(); pin.visible = false; onMoved?.(state());
    },
    /** follow a townsperson who is on this street; false when they aren't here */
    follow(id) { const p = byId(id); if (!p) return false; target = p; rig.snap(); hideFor(); onMoved?.(state()); return true; },
    select(id) { picked = id == null ? null : byId(id) || null; },
    has(id) { return !!byId(id); },
    /** Walk, Run or Stop for whoever you're moving (the followed person, or the explorer). Walk/Run with nowhere to go keeps going ahead. */
    setGait(g) { const a = controlled(); setGait(a, g); if (g !== 'stop' && !a.dest) { a.cruise = true; } if (g === 'stop') { a.cruise = false; pin.visible = false; } a.fixed = false; onMoved?.(state()); },
    walkTo,
    /** Flip the drag directions (player setting). */
    setInvert(x, y) { rig.setInvert(x, y); },
    /** Explore: raise (+1) or lower (-1) the eye one step. */
    raise(dir) { rig.raise(dir); },
    get state() { return state(); },
    setPaused(v) { paused = !!v; if (!paused) last = performance.now(); },
    dispose() { alive = false; cancelAnimationFrame(raf); ro.disconnect(); el.remove(); comp.dispose?.(); releaseScene(st.scene); renderer.renderLists?.dispose(); renderer.dispose(); renderer.forceContextLoss?.(); },
  };
  } catch (err) { renderer.dispose(); renderer.forceContextLoss?.(); renderer.domElement.remove(); throw err; }
}
