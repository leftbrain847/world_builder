// Portraits: a broadcast-style headshot of a figure with a face, rendered offscreen to a canvas.
//
//   const studio = createPortraitStudio(assets, { outfit: (uniform, player, helmet) => footballOutfit(...) });
//   const canvas = studio.render(face, { size: 'card', helmet: false, team: { primary, secondary }, uniform, number, body });
//   renderPortrait(face, { studio, ...same })     // the same through a studio you pass
//
// One WebGL renderer per studio, reused for every portrait (one context, however many players). Shoulders in the
// jersey over pads (helmet off, or on for the helmet variant), three-
// point studio lighting with two rims, the team's colour as a soft backdrop. The same face and options give the same
// picture: the pose's small turn and tilt come from the face's seed. Shared geometry (body type and outfit) is cached
// on the assets; each portrait bakes one face and drops it after the frame. A game caches the pictures (portraitKey).
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { makeFigure, teamCache } from './figures.js';
import { FACES, faceKey } from './faces.js';

export const PORTRAIT = {
  /** Bump when the picture changes for the same face (lights, framing): caches key on it with FACES.version. */
  version: 2,
  /** Sizes in CSS pixels [w, h]: rows in a table, a thumbnail, a player card. */
  sizes: { row: [48, 48], thumb: [96, 96], card: [240, 300] },
  /** Device pixels per CSS pixel the studio renders at (capped). */
  maxScale: 2,
  /** Framing: how much of the figure shows, in metres round the head (above the head top, below the chin); `small`: a
   * tight crop for sizes up to maxHeight CSS pixels (table rows), where a face must fill the square to read. */
  frame: { above: 0.12, below: 0.16, square: { above: 0.1, below: 0.1 }, small: { maxHeight: 48, above: 0.06, below: 0.03 }, fov: 16, lookDown: 0.04 },
  /** Pose from the seed: body turn and head turn and tilt (radians, ±). */
  pose: { body: 0.22, head: 0.08, tilt: 0.05 },
  /** Lights (intensity, colour, direction from the face: [x right, y up, z toward camera]). */
  lights: {
    key: { i: 2.1, c: '#fff1e2', at: [-1.2, 1.0, 1.4] },
    fill: { i: 0.55, c: '#dbe6ff', at: [1.4, 0.2, 1.0] },
    rimL: { i: 2.4, c: '#ffffff', at: [-1.4, 0.6, -1.2] },
    rimR: { i: 2.0, c: '#ffffff', at: [1.4, 0.7, -1.1] },
    env: 0.25, exposure: 0.95,
  },
  /** Backdrop: the team's primary, lighter behind the head, darker at the edges; a faint secondary sweep. */
  backdrop: { centre: 0.18, edge: -0.45, sweep: 0.12 },
};

const hashOpts = (o) => JSON.stringify([o.size, o.helmet ? 1 : 0, o.team?.primary, o.team?.secondary, o.number ?? null, o.body ?? null, o.uniformKey ?? null, o.scale ?? null]);
/** A cache key for a portrait: the face's own key (FACES.version in it), the studio version and the options. */
export function portraitKey(face, o = {}) {
  let h = 0x811c9dc5; const s = hashOpts(o); for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return `${faceKey(face)}-p${PORTRAIT.version}-${(h >>> 0).toString(36)}`;
}

const seeded = (seed, k) => { let a = (Math.imul((seed >>> 0) ^ (k * 0x9e3779b9), 0x85ebca6b) >>> 0); a ^= a >>> 13; a = Math.imul(a, 0xc2b2ae35) >>> 0; a ^= a >>> 16; return (a >>> 0) / 4294967296 - 0.5; };

function backdrop(team, w, h) {
  const B = PORTRAIT.backdrop, c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
  const x = c.getContext('2d'), base = new THREE.Color(team?.primary || '#2a3a55'), sec = new THREE.Color(team?.secondary || '#ffffff');
  const tone = (k) => { const t = base.clone(); return k >= 0 ? t.lerp(new THREE.Color('#ffffff'), k) : t.multiplyScalar(1 + k); };
  const g = x.createRadialGradient(w * 0.5, h * 0.35, 0, w * 0.5, h * 0.45, Math.max(w, h) * 0.85);
  g.addColorStop(0, tone(B.centre).getStyle()); g.addColorStop(0.55, tone(0).getStyle()); g.addColorStop(1, tone(B.edge).getStyle());
  x.fillStyle = g; x.fillRect(0, 0, w, h);
  const s = x.createLinearGradient(0, h, w, 0); s.addColorStop(0, 'rgba(0,0,0,0)'); s.addColorStop(0.62, 'rgba(0,0,0,0)');
  s.addColorStop(0.7, `rgba(${Math.round(sec.r * 255)},${Math.round(sec.g * 255)},${Math.round(sec.b * 255)},${B.sweep})`); s.addColorStop(0.78, 'rgba(0,0,0,0)');
  x.fillStyle = s; x.fillRect(0, 0, w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

/**
 * A portrait studio over loaded figure assets (src/figures.js). o: { outfit(uniform, player, helmet) -> an outfit
 * recipe (a kit's: footballOutfit with headwear and pads set), bodySpec(type) -> character spec, canvas (optional,
 * for the renderer), antialias (default true) }.
 * -> { render(face, opts) -> canvas (a new 2D canvas you own), renderer, stats, dispose() }.
 * opts: { size: 'row'|'thumb'|'card' | [w, h], scale (device pixels per CSS pixel), helmet, team: { primary,
 * secondary }, uniform (the kit's uniform), number, name, body (a body type), uniformKey (a short id for caches) }.
 */
export function createPortraitStudio(assets, o = {}) {
  const canvas = o.canvas || (typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(256, 256) : document.createElement('canvas'));
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: o.antialias !== false, alpha: false, preserveDrawingBuffer: true });
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = PORTRAIT.lights.exposure; renderer.outputColorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene();
  const pm = new THREE.PMREMGenerator(renderer); scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture; pm.dispose();
  scene.environmentIntensity = PORTRAIT.lights.env;
  const rig = new THREE.Group(); scene.add(rig);
  for (const L of Object.values(PORTRAIT.lights)) if (L && L.at) { const d = new THREE.DirectionalLight(L.c, L.i); d.position.set(...L.at); d.target.position.set(0, 0, 0); rig.add(d, d.target); }
  const camera = new THREE.PerspectiveCamera(PORTRAIT.frame.fov, 1, 0.1, 20);
  let held = null; // the last figure: disposed after the next frame, so its shader programs stay compiled
  const teams = new Map(), stats = { renders: 0, ms: 0, last: 0, build: 0, draw: 0, copy: 0 };
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

  function teamFor(key) { let t = teams.get(key); if (!t) { t = teamCache(); teams.set(key, t); if (teams.size > 24) teams.delete(teams.keys().next().value); } return t; }

  function render(face, opts = {}) {
    const t0 = now();
    const [cw, ch] = Array.isArray(opts.size) ? opts.size : PORTRAIT.sizes[opts.size || 'thumb'] || PORTRAIT.sizes.thumb;
    const sc = Math.min(PORTRAIT.maxScale, opts.scale || 1), w = Math.round(cw * sc), h = Math.round(ch * sc);
    renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
    const bg = backdrop(opts.team, w, h); scene.background = bg;
    const helmet = !!opts.helmet, player = { number: opts.number ?? '', name: opts.name || '' };
    const outfit = o.outfit ? o.outfit(opts.uniform, player, helmet) : null;
    const team = teamFor(`${opts.uniformKey || JSON.stringify(opts.uniform || {})}|${helmet}`);
    const fig = makeFigure(assets, { spec: o.bodySpec ? o.bodySpec(opts.body) : { values: {} }, face, outfit, team, names: player.name ? [player.name] : [], device: 'desktop', level: 0 });
    // pose from the seed: a small body turn, the head toward the camera with a little tilt
    const P = PORTRAIT.pose, sd = face.seed >>> 0;
    fig.root.rotation.y = seeded(sd, 1) * 2 * P.body;
    const head = fig.skeleton.bones.find((b) => b.name === 'Head'), neck = fig.skeleton.bones.find((b) => b.name === 'Neck1');
    fig.root.position.y = fig.ground; scene.add(fig.root); fig.root.updateMatrixWorld(true);
    if (neck) neck.rotateY(-fig.root.rotation.y * 0.45 + seeded(sd, 2) * 2 * P.head);
    if (head) head.rotateZ(seeded(sd, 3) * 2 * P.tilt);
    fig.root.updateMatrixWorld(true);
    // frame on the head: its top and the chin, from the Head bone
    const hp = new THREE.Vector3(); head.getWorldPosition(hp);
    const F = PORTRAIT.frame, sq = ch <= F.small.maxHeight ? F.small : w / h > 0.95 ? F.square : F;
    const top = hp.y + 0.165 + (helmet ? 0.05 : 0) + sq.above, bottom = hp.y - 0.07 - sq.below;
    const span = top - bottom, dist = span / (2 * Math.tan(THREE.MathUtils.degToRad(F.fov / 2)));
    const cy = (top + bottom) / 2;
    camera.position.set(hp.x, cy + F.lookDown * dist * 0.2, hp.z + 0.06 + dist); camera.lookAt(hp.x, cy, hp.z + 0.06);
    rig.position.copy(hp);
    const t1 = now(); renderer.render(scene, camera); const t2 = now();
    // copy out: the caller owns a plain 2D canvas
    const out = typeof OffscreenCanvas !== 'undefined' && !o.domOut ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
    out.getContext('2d').drawImage(renderer.domElement, 0, 0);
    fig.root.removeFromParent(); held?.dispose(); held = fig; bg.dispose(); scene.background = null;
    const t3 = now(), ms = t3 - t0; stats.renders++; stats.ms += ms; stats.last = ms; stats.build += t1 - t0; stats.draw += t2 - t1; stats.copy += t3 - t2;
    return out;
  }
  return {
    render, renderer, stats,
    dispose() { held?.dispose(); held = null; renderer.dispose(); scene.environment?.dispose(); teams.clear(); },
  };
}

/** One portrait through a studio: opts.studio (createPortraitStudio) plus render's options. */
export function renderPortrait(face, opts) {
  if (!opts?.studio) throw new Error('renderPortrait needs opts.studio (createPortraitStudio(assets, ...))');
  return opts.studio.render(face, opts);
}

export { FACES };
