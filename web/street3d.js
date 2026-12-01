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
// movement, cameras, picking: the shared 3D engine (github.com/leftbrain847/3D_engine), vendored by its scripts/vendor.mjs
import { createRig, makeAgent, goTo, setGait, step, clipFor, NAV, PICK, toNdc, pickColumn, pickGround } from '../vendor/3d_engine/index.js';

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
  for (const t of texCache.values()) drop(t);
  if (PHONE) texCache.clear(); // their pictures were freed after upload: the next view loads them again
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
// anti-tiling: multiply albedo by a world-space low-frequency noise, and darken by height near the ground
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

/**
 * Hair, brows and lashes are alpha cut-outs drawn in the opaque pass. Their glTF materials are BLEND, so GLTFLoader
 * hands them over with depthWrite off; drawn opaque without writing depth, whatever is sorted after them (the head,
 * another hair layer) paints over them, which read as bald patches and shredded bobs depending on the camera.
 * No alphaToCoverage: the street renders without MSAA (SMAA post pass), so it has no samples to cover.
 */
const HAIR_CUT = { alphaTest: 0.4 };

/** Clothing is double-sided; its inside reads as shadowed cloth, so a gap at a collar or cuff looks like fabric. */
const CLOTH_INSIDE = { shade: 0.35, names: /^(suit|shirt|shoes|hat)/ };
/**
 * Two-piece outfits at the waist: garments carry a `layer` (glTF node extras; higher = worn over). The build already
 * sinks the inner garment under the outer one; the outer one also wins depth ties by `offset` polygon-offset units per
 * layer, so where the two meet at a hem they never flicker.
 */
const CLOTH_LAYER = { offset: 1 };
function darkInside(m) {
  m.side = THREE.DoubleSide;
  m.onBeforeCompile = (sh) => { sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>\n  if (!gl_FrontFacing) diffuseColor.rgb *= ${CLOTH_INSIDE.shade.toFixed(3)};`); };
  m.customProgramCacheKey = () => 'clothInside';
}

/**
 * Outfit shrink masks (tools/street/README.md): a person's body is whole, and the skin each garment covers sinks a
 * little along its normal so it stays under the cloth when the body moves. The body carries one 8-bit VEC4 attribute
 * `_SHRINK`, a channel per garment; its node extras name the channels (`shrink_channels`, matching the garment mesh
 * names) and give the scale (`shrink_scale`, metres at 1.0). The sink is the max over the garments now worn (visible
 * meshes); hide or swap a garment and call this again. Geometry is shared by every copy of a model, so all copies of
 * one model must wear the same garments.
 */
export function fitBody(root) {
  let body = null; const worn = new Set();
  root.updateMatrixWorld(true);
  root.traverse((o) => { if (o.isSkinnedMesh && o.name === 'body') body = o; else if (o.isMesh && o.visible) worn.add(o.name); });
  const g = body?.geometry, a = g?.attributes._shrink, chans = String(body?.userData.shrink_channels || '').split(',').filter(Boolean);
  if (!a || !chans.length) return;
  const on = chans.map((c, i) => (worn.has(c) ? i : -1)).filter((i) => i >= 0), key = on.join(',');
  if (g.userData.fit === key) return;
  const pos = g.attributes.position, nor = g.attributes.normal;
  if (!g.userData.rest) { const r = new Float32Array(pos.count * 3); for (let i = 0; i < pos.count; i++) { r[i * 3] = pos.getX(i); r[i * 3 + 1] = pos.getY(i); r[i * 3 + 2] = pos.getZ(i); } g.userData.rest = r; }
  // metres -> the mesh's own (quantized) units: the rest skinning transform is a uniform scale
  const sk = body.skeleton, B = new THREE.Matrix4().multiplyMatrices(sk.bones[0].matrixWorld, sk.boneInverses[0]);
  const k = new THREE.Matrix4().copy(body.matrixWorld).multiply(body.bindMatrixInverse).multiply(B).multiply(body.bindMatrix).premultiply(new THREE.Matrix4().copy(root.matrixWorld).invert()).getMaxScaleOnAxis();
  const sc = (body.userData.shrink_scale || 0) / (k || 1), rest = g.userData.rest;
  for (let i = 0; i < pos.count; i++) {
    let s = 0; for (const c of on) s = Math.max(s, c === 0 ? a.getX(i) : c === 1 ? a.getY(i) : c === 2 ? a.getZ(i) : a.getW(i));
    s *= sc; pos.setXYZ(i, rest[i * 3] - nor.getX(i) * s, rest[i * 3 + 1] - nor.getY(i) * s, rest[i * 3 + 2] - nor.getZ(i) * s);
  }
  pos.needsUpdate = true; g.userData.fit = key;
}

/** Shadows, hair cut-outs, cloth insides and the outfit's skin fit for a townsperson model, as the street draws them. */
export function prepPerson(root) {
  fitBody(root);
  root.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false;
    if (CLOTH_INSIDE.names.test(o.name) && !o.material.userData.inside) { darkInside(o.material); o.material.userData.inside = 1; }
    const m = o.material; if (/hair|brows|lashes/.test(o.name)) { m.alphaTest = HAIR_CUT.alphaTest; m.transparent = false; m.depthWrite = true; m.side = THREE.DoubleSide; m.alphaToCoverage = false; }
    if (/shoes/.test(o.name) && !m.userData.shoes) { m.color.multiplyScalar(0.55); m.userData.shoes = 1; }
    if (o.userData.layer != null) { m.polygonOffset = true; m.polygonOffsetFactor = m.polygonOffsetUnits = -CLOTH_LAYER.offset * o.userData.layer; }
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
  for (const [o, c] of outfit(root, name, seed)) { if (!o.userData.own) { o.material = o.material.clone(); darkInside(o.material); o.userData.own = 1; } o.material.color.set(c); }
}

/**
 * Switch a person's animation to clip (cross-fade over fade s). Walk-type clips play at the rate that matches the
 * person's ground speed, so feet don't slide; a clip the model lacks falls back (run -> walk, talk -> idle).
 */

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


