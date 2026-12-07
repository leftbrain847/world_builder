/**
 * Visible states of furniture built by buildFurniture (src/furniture.js) and their animation:
 *   furnitureState(obj, { on, dirty, broken, fire, water, unmade, cooking })   merges; false clears
 *   animateFurniture(timeSeconds, camera)                                      once per frame
 * The states work on what a recipe names: parts 'bulb' and 'shade' glow when on, 'screen' plays an animated canvas
 * (recipe meta.screen: 'tv' | 'pc'), 'leds' and 'burners' show when on, 'water' shows with water, 'duvet' /
 * 'pillows' swap with their '_unmade' twins, 'fish' swim and 'second' ticks round. Dirty greys the materials and
 * stacks dishes on a surface (meta.surface), broken sparks and smokes (or leaks when meta.wet), fire burns.
 * Lamps carry a real PointLight only while on, and only the nearest few (setLightBudget) shine; the rest just glow.
 * Deterministic: animation depends only on t.
 */
import * as THREE from 'three';
import { FURNITURE } from './furniture_parts.js';
import { grimeOf } from './furniture_materials.js';

const HAS_DOM = typeof document !== 'undefined';
const live = new Set(); // objects with an active state or ambient animation
let lightBudget = FURNITURE.lights.max.desktop;

/** How many lamp lights may shine at once (device budget). */
export function setLightBudget(n) { lightBudget = Math.max(0, n | 0); }

/** Forget an object (sold or removed for good). */
export function forgetFurniture(obj) { live.delete(obj); }

// ---------- shared materials ----------
const shared = {};
function sharedMat(name, make) { return shared[name] ||= make(); }
const flameMat = () => sharedMat('flame', () => new THREE.MeshBasicMaterial({ color: '#ff7a1a', transparent: true, opacity: 0.88, depthWrite: false, side: THREE.DoubleSide }));
const flameCore = () => sharedMat('flameCore', () => new THREE.MeshBasicMaterial({ color: '#ffd23f', transparent: true, opacity: 0.95, depthWrite: false }));
const sparkMat = () => sharedMat('spark', () => new THREE.MeshBasicMaterial({ color: '#fff3a0', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
const smokeMat = () => sharedMat('smoke', () => new THREE.MeshStandardMaterial({ color: '#4a4a4a', transparent: true, opacity: 0.45, depthWrite: false, roughness: 1 }));
const stinkMat = () => sharedMat('stink', () => new THREE.MeshBasicMaterial({ color: '#9bbf4a', transparent: true, opacity: 0.6, depthWrite: false }));
const puddleMat = () => sharedMat('puddle', () => new THREE.MeshStandardMaterial({ color: '#8fc6dc', transparent: true, opacity: 0.55, roughness: 0.03, metalness: 0.1, depthWrite: false }));
const plateMat = () => sharedMat('plate', () => new THREE.MeshStandardMaterial({ color: '#f4f2ec', roughness: 0.2 }));
const foodMat = () => sharedMat('food', () => new THREE.MeshStandardMaterial({ color: '#9a6b3a', roughness: 0.8 }));
const mugMat = () => sharedMat('mug', () => new THREE.MeshStandardMaterial({ color: '#3f5b4f', roughness: 0.3 }));
const geoms = {};
const G = (name, make) => (geoms[name] ||= make());

// animated screens: one canvas per kind, redrawn a few times a second, shared by every screen that is on
const screens = {};
function screenMat(kind) {
  if (screens[kind]) return screens[kind].mat;
  let tex = null, canvas = null;
  if (HAS_DOM) {
    canvas = document.createElement('canvas'); canvas.width = 256; canvas.height = 144;
    tex = new THREE.CanvasTexture(canvas); tex.colorSpace = THREE.SRGBColorSpace; tex.userData.keep = true;
  }
  const mat = new THREE.MeshBasicMaterial({ color: '#ffffff', map: tex });
  if (!tex) mat.color.set(kind === 'tv' ? '#5aa9e6' : '#dfe8f2');
  screens[kind] = { mat, tex, canvas, last: -1 };
  drawScreen(kind, 0);
  return mat;
}

function drawScreen(kind, t) {
  const s = screens[kind]; if (!s || !s.canvas) return;
  const x = s.canvas.getContext('2d'), W = 256, H = 144;
  if (kind === 'tv') {
    // a calm nature show: sky, sea, a drifting sun and a little boat
    const hue = 200 + Math.sin(t * 0.05) * 20;
    const g = x.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, `hsl(${hue},60%,70%)`); g.addColorStop(0.55, `hsl(${hue + 20},55%,82%)`); g.addColorStop(0.56, `hsl(${hue - 10},60%,40%)`); g.addColorStop(1, `hsl(${hue - 10},65%,24%)`);
    x.fillStyle = g; x.fillRect(0, 0, W, H);
    x.fillStyle = 'rgba(255,236,190,0.95)'; x.beginPath(); x.arc(60 + (t * 4) % 160, 52 + Math.sin(t * 0.3) * 6, 16, 0, 7); x.fill();
    x.fillStyle = 'rgba(255,255,255,0.85)';
    for (let i = 0; i < 3; i++) { const cx = ((t * (8 + i * 3) + i * 90) % 320) - 40; x.beginPath(); x.ellipse(cx, 22 + i * 12, 22, 6, 0, 0, 7); x.fill(); }
    const bx = ((t * 12) % 300) - 30, by = 88 + Math.sin(t * 2) * 1.5;
    x.fillStyle = '#3a2a20'; x.beginPath(); x.moveTo(bx - 14, by); x.lineTo(bx + 14, by); x.lineTo(bx + 9, by + 6); x.lineTo(bx - 9, by + 6); x.fill();
    x.fillStyle = '#f4efe6'; x.beginPath(); x.moveTo(bx, by - 20); x.lineTo(bx, by - 1); x.lineTo(bx + 12, by - 2); x.fill();
    x.fillStyle = 'rgba(255,255,255,0.25)'; for (let i = 0; i < 12; i++) x.fillRect((i * 37 + t * 20) % W, 92 + (i % 5) * 10, 14, 1);
    x.fillStyle = 'rgba(0,0,0,0.35)'; x.fillRect(8, H - 18, 70, 10); x.fillStyle = '#fff'; x.font = '8px system-ui, sans-serif'; x.fillText('SEA LIFE · LIVE', 12, H - 10);
  } else {
    // a desktop: wallpaper, two windows, a typing cursor
    const g = x.createLinearGradient(0, 0, W, H); g.addColorStop(0, '#3d5a80'); g.addColorStop(1, '#81b29a');
    x.fillStyle = g; x.fillRect(0, 0, W, H);
    x.fillStyle = '#f7f7f5'; x.fillRect(18, 16, 140, 100); x.fillStyle = '#e07a5f'; x.fillRect(18, 16, 140, 10);
    x.fillStyle = '#c9ced6'; const lines = 1 + Math.floor(t * 2) % 9;
    for (let i = 0; i < lines; i++) x.fillRect(26, 34 + i * 9, 40 + ((i * 53) % 80), 4);
    if (Math.floor(t * 2) % 2) { x.fillStyle = '#333'; x.fillRect(26 + 40 + ((lines - 1) * 53 % 80) + 3, 34 + (lines - 1) * 9 - 1, 2, 7); }
    x.fillStyle = '#ffffff'; x.fillRect(168, 40, 72, 58); x.fillStyle = '#3d5a80'; x.fillRect(168, 40, 72, 8);
    for (let i = 0; i < 5; i++) { x.fillStyle = ['#e07a5f', '#81b29a', '#f2cc8f', '#3d5a80', '#e07a5f'][i]; const h = 10 + 30 * (0.5 + 0.5 * Math.sin(t + i)); x.fillRect(174 + i * 13, 94 - h, 9, h); }
    x.fillStyle = 'rgba(0,0,0,0.35)'; x.fillRect(0, H - 10, W, 10);
  }
  s.tex.needsUpdate = true;
}

// ---------- helpers ----------
const box3 = new THREE.Box3();
function bounds(obj) {
  if (obj.userData.bounds) return obj.userData.bounds;
  const saved = obj.matrixWorld.clone(), parent = obj.parent;
  obj.updateMatrix();
  // local-space bounds of visible meshes
  box3.makeEmpty();
  obj.traverse((o) => { if (o.isMesh && o.visible && !o.userData.stateLayer) { o.geometry.computeBoundingBox(); box3.union(o.geometry.boundingBox.clone().applyMatrix4(o.matrix)); } });
  obj.matrixWorld.copy(saved);
  void parent;
  return (obj.userData.bounds = box3.clone());
}

function layer(obj, name) {
  let g = obj.getObjectByName(`state:${name}`);
  if (!g) { g = new THREE.Group(); g.name = `state:${name}`; g.userData.stateLayer = true; obj.add(g); }
  return g;
}
function dropLayer(obj, name) {
  const g = obj.getObjectByName(`state:${name}`);
  if (g) obj.remove(g);
}
const parts = (obj, name) => obj.userData.parts?.[name] || [];

function swapMaterials(obj, fn) {
  obj.traverse((o) => {
    if (!o.isMesh || o.userData.stateLayer || o.parent?.userData.stateLayer) return;
    o.userData.baseMat ??= o.material;
    o.material = fn(o.userData.baseMat, o) || o.userData.baseMat;
  });
}

// ---------- the states ----------
function applyOn(obj, on) {
  const lamp = obj.userData.lamp;
  for (const m of parts(obj, 'bulb')) {
    m.userData.onMat ??= m.material;
    m.userData.offMat ??= Object.assign(m.material.clone(), { emissiveIntensity: 0.08 });
    m.material = on ? m.userData.onMat : m.userData.offMat;
  }
  for (const m of parts(obj, 'shade')) {
    m.userData.offMat ??= m.material;
    m.userData.onMat ??= Object.assign(m.material.clone(), { emissive: new THREE.Color('#ffd9a8'), emissiveIntensity: 0.55 });
    m.material = on ? m.userData.onMat : m.userData.offMat;
  }
  const kind = obj.userData.meta?.screen || 'pc';
  for (const m of parts(obj, 'screen')) {
    m.userData.offMat ??= m.material;
    m.material = on ? screenMat(kind) : m.userData.offMat;
  }
  for (const m of [...parts(obj, 'leds'), ...parts(obj, 'burners')]) m.visible = !!on;
  if (lamp) {
    const anchor = obj.getObjectByName('light_anchor');
    let light = anchor && anchor.children.find((c) => c.isPointLight);
    if (on && anchor && !light) {
      const L = anchor.userData.light;
      light = new THREE.PointLight(L.color || '#ffd9a8', (L.intensity || 1) * FURNITURE.lights.scale, L.distance || 5, 2);
      light.castShadow = FURNITURE.lights.castShadow;
      light.visible = false; // the budget turns it on
      anchor.add(light);
    }
    if (light && !on) light.visible = false;
  }
}

function applyDirty(obj, dirty) {
  swapMaterials(obj, (m) => (dirty && !m.transparent && !m.emissiveIntensity && m.isMeshStandardMaterial ? grimeOf(m) : null));
  dropLayer(obj, 'dirty');
  if (!dirty) return;
  const g = layer(obj, 'dirty'), b = bounds(obj);
  const cx = (b.min.x + b.max.x) / 2, cz = (b.min.z + b.max.z) / 2;
  const top = obj.userData.meta?.surface;
  if (top != null) {
    const y = top;
    const plate = G('plate', () => new THREE.CylinderGeometry(0.11, 0.08, 0.02, 16));
    const scrap = G('scrap', () => new THREE.SphereGeometry(0.035, 8, 5));
    const mug = G('mug', () => new THREE.CylinderGeometry(0.04, 0.035, 0.09, 12));
    for (let i = 0; i < 3; i++) {
      const p = new THREE.Mesh(plate, plateMat()); p.position.set(cx - 0.12 + i * 0.02, y + 0.01 + i * 0.022, cz + 0.05 - i * 0.01); p.rotation.z = (i - 1) * 0.06; p.castShadow = true; g.add(p);
    }
    const s = new THREE.Mesh(scrap, foodMat()); s.position.set(cx - 0.08, y + 0.08, cz + 0.04); s.scale.set(1, 0.4, 0.8); g.add(s);
    const m = new THREE.Mesh(mug, mugMat()); m.position.set(cx + 0.18, y + 0.045, cz - 0.05); m.castShadow = true; g.add(m);
  }
  // stink lines
  const wave = G('stink', () => { const pts = []; for (let i = 0; i <= 16; i++) pts.push(new THREE.Vector3(Math.sin(i / 16 * Math.PI * 3) * 0.03, i / 16 * 0.3, 0)); return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 24, 0.006, 4); });
  for (let i = 0; i < 3; i++) {
    const s = new THREE.Mesh(wave, stinkMat()); s.position.set(cx - 0.12 + i * 0.12, b.max.y + 0.05, cz); s.userData.phase = i * 0.7; g.add(s);
  }
  g.userData.tick = (t) => { for (const s of g.children) if (s.userData.phase != null) { const k = ((t * 0.5 + s.userData.phase) % 1); s.position.y = b.max.y + 0.05 + k * 0.25; s.material.opacity = 0.6; s.scale.setScalar(0.6 + k * 0.6); s.visible = k < 0.9; } };
}

function applyBroken(obj, broken) {
  dropLayer(obj, 'broken');
  if (!broken) return;
  const g = layer(obj, 'broken'), b = bounds(obj);
  const cx = (b.min.x + b.max.x) / 2, cz = (b.min.z + b.max.z) / 2, top = b.max.y;
  const plumbing = !!obj.userData.meta?.wet;
  if (plumbing) {
    const pud = new THREE.Mesh(G('puddle', () => new THREE.CircleGeometry(0.5, 24)), puddleMat());
    pud.rotation.x = -Math.PI / 2; pud.position.set(cx + 0.1, 0.004, b.max.z + 0.25); pud.scale.set(1.2, 0.8, 1); g.add(pud);
    const drop = new THREE.Mesh(G('drop', () => new THREE.SphereGeometry(0.018, 8, 6)), puddleMat()); g.add(drop);
    g.userData.tick = (t) => { const k = (t * 1.2) % 1; drop.position.set(cx, top * (1 - k), b.max.z - 0.05); drop.visible = k < 0.95; pud.scale.set(1.2 + Math.sin(t) * 0.03, 0.8, 1); };
    return;
  }
  const spark = G('spark', () => new THREE.OctahedronGeometry(0.02, 0));
  const smoke = G('smoke', () => new THREE.SphereGeometry(0.08, 10, 8));
  const sparks = [], puffs = [];
  for (let i = 0; i < 8; i++) { const s = new THREE.Mesh(spark, sparkMat()); g.add(s); sparks.push(s); }
  for (let i = 0; i < 4; i++) { const p = new THREE.Mesh(smoke, smokeMat()); g.add(p); puffs.push(p); }
  g.userData.tick = (t) => {
    const burst = (t % FURNITURE.anim.sparkEvery) / FURNITURE.anim.sparkEvery;
    sparks.forEach((s, i) => {
      const a = i * 0.785 + Math.floor(t / FURNITURE.anim.sparkEvery) * 1.3;
      s.position.set(cx + Math.cos(a) * burst * 0.25, top + 0.02 + Math.sin(burst * Math.PI) * 0.18 * (0.6 + (i % 3) * 0.2), cz + Math.sin(a) * burst * 0.25);
      s.visible = burst < 0.6; s.scale.setScalar(1 - burst);
    });
    puffs.forEach((p, i) => { const k = (t * 0.35 + i / 4) % 1; p.position.set(cx + Math.sin(i * 2 + t * 0.5) * 0.05, top + 0.05 + k * 0.7, cz); p.scale.setScalar(0.5 + k * 1.4); });
  };
}

function applyFire(obj, fire) {
  dropLayer(obj, 'fire');
  if (!fire) return;
  const g = layer(obj, 'fire'), b = bounds(obj);
  const drop = G('flame', () => new THREE.LatheGeometry([[0, 0], [0.06, 0.02], [0.095, 0.09], [0.09, 0.18], [0.06, 0.3], [0.025, 0.42], [0, 0.5]].map(([r, y]) => new THREE.Vector2(r, y)), 10));
  const flames = [];
  const add = (x, y, z, s, phase) => {
    const f = new THREE.Mesh(drop, flameMat()); f.position.set(x, y, z); f.userData.base = s; f.userData.phase = phase; f.renderOrder = 3; g.add(f); flames.push(f);
    const c = new THREE.Mesh(drop, flameCore()); c.position.set(x, y + 0.01, z + 0.02); c.userData.base = s * 0.55; c.userData.phase = phase + 1; c.renderOrder = 4; g.add(c); flames.push(c);
  };
  const nx = Math.max(1, Math.round((b.max.x - b.min.x) / 0.35)), nz = Math.max(1, Math.round((b.max.z - b.min.z) / 0.35));
  for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
    const x = b.min.x + (i + 0.5) * (b.max.x - b.min.x) / nx, z = b.min.z + (j + 0.5) * (b.max.z - b.min.z) / nz;
    add(x, b.max.y > 1.2 ? b.max.y - 0.06 : b.max.y * (j % 2 ? 0.55 : 0.75), z, 1.1 + ((i + j) % 3) * 0.25, (i * 7 + j * 3) * 0.37);
  }
  for (let i = 0; i < nx; i++) add(b.min.x + (i + 0.5) * (b.max.x - b.min.x) / nx, Math.min(0.35, b.max.y * 0.3), b.max.z + 0.02, 1.2, i * 1.7);
  const light = new THREE.PointLight('#ff8a3d', FURNITURE.lights.fire, 5, 2); light.position.set((b.min.x + b.max.x) / 2, b.max.y + 0.3, (b.min.z + b.max.z) / 2); light.userData.fire = true; g.add(light);
  g.userData.tick = (t) => {
    const s = FURNITURE.anim.flameSpeed;
    for (const f of flames) { const p = f.userData.phase, base = f.userData.base; f.scale.set(base * (0.9 + Math.sin(t * s + p) * 0.12), base * (1 + Math.sin(t * s * 1.3 + p * 2) * 0.3 + Math.sin(t * 23 + p) * 0.08), base * (0.9 + Math.cos(t * s + p) * 0.12)); f.rotation.z = Math.sin(t * 3 + p) * 0.12; }
    const n = Math.sin(t * 31.7) * Math.sin(t * 17.3 + 1.3) * 0.5 + 0.5; // 0..1, irregular
    light.intensity = FURNITURE.lights.fire * (1 - FURNITURE.lights.flicker + n * FURNITURE.lights.flicker * 2);
  };
}

function applyWater(obj, water) {
  for (const m of parts(obj, 'water')) m.visible = !!water;
  if (water) obj.userData.waterTick = (t) => { for (const m of parts(obj, 'water')) if (m.geometry.type === 'CylinderGeometry') m.scale.x = m.scale.z = 1 + Math.sin(t * 40 + m.id) * 0.15; };
  else delete obj.userData.waterTick;
}

function applyUnmade(obj, unmade) {
  for (const m of parts(obj, 'duvet')) m.visible = !unmade;
  for (const m of parts(obj, 'duvet_unmade')) m.visible = !!unmade;
  for (const m of parts(obj, 'pillows')) m.visible = !unmade;
  for (const m of parts(obj, 'pillows_unmade')) m.visible = !!unmade;
}

/**
 * Show a state on a built furniture object. state: { on, dirty, broken, fire, water, unmade, cooking }; keys you leave
 * out keep their current value. Returns the merged state.
 */
export function furnitureState(obj, state = {}) {
  const cur = obj.userData.state ||= {};
  const next = { ...cur, ...state };
  if (next.cooking) next.on = true;
  if ('on' in state || 'cooking' in state) applyOn(obj, !!next.on);
  if ('dirty' in state && !!state.dirty !== !!cur.dirtyApplied) { applyDirty(obj, !!next.dirty); next.dirtyApplied = !!next.dirty; }
  if ('broken' in state) applyBroken(obj, !!next.broken);
  if ('fire' in state) applyFire(obj, !!next.fire);
  if ('water' in state) applyWater(obj, !!next.water);
  if ('unmade' in state) applyUnmade(obj, !!next.unmade);
  obj.userData.state = next;
  const animated = next.on || next.dirty || next.broken || next.fire || next.water || obj.userData.ambient;
  if (animated) live.add(obj); else live.delete(obj);
  return next;
}

/** Register ambient animation (aquarium fish, clock hand) for a freshly built object. */
export function registerAmbient(obj) {
  if (!parts(obj, 'fish').length && !parts(obj, 'second').length) return;
  obj.userData.ambient = true;
  live.add(obj);
}

const _p = new THREE.Vector3();
/** Advance every live state animation and pick which lamp lights shine. t: seconds; camera: for the light budget. */
export function animateFurniture(t, camera) {
  const lamps = [];
  for (const obj of live) {
    if (!obj.parent) continue;
    const st = obj.userData.state || {};
    obj.traverse((o) => { if (o.userData.tick) o.userData.tick(t); });
    if (obj.userData.waterTick) obj.userData.waterTick(t);
    if (st.on) {
      for (const m of parts(obj, 'cones')) { const s = 1 + Math.max(0, Math.sin(t * 13)) * 0.18; m.scale.set(1, 1, s); }
      for (const m of parts(obj, 'platter')) m.rotation.y = t * 3.5;
      const anchor = obj.userData.lamp && obj.getObjectByName('light_anchor');
      const light = anchor && anchor.children.find((c) => c.isPointLight);
      if (light) lamps.push(light);
    }
    for (const m of parts(obj, 'fish')) { m.position.x = (m.userData.x0 ??= m.position.x) + Math.sin(t * 0.6 + m.id) * 0.04; }
    for (const m of parts(obj, 'second')) m.rotation.z = -t * Math.PI / 30;
  }
  for (const kind of Object.keys(screens)) {
    const s = screens[kind]; const frame = Math.floor(t * FURNITURE.screenFps);
    if (frame !== s.last) { s.last = frame; drawScreen(kind, t); }
  }
  if (camera && lamps.length) {
    for (const l of lamps) l.userData.d = l.getWorldPosition(_p).distanceToSquared(camera.position);
    lamps.sort((a, b) => a.userData.d - b.userData.d);
    lamps.forEach((l, i) => { l.visible = i < lightBudget; });
  } else for (const l of lamps) l.visible = lamps.indexOf(l) < lightBudget;
}
