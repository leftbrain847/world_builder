/**
 * Shared PBR materials for furniture and props, with procedural canvas textures (no image files, no requests).
 *
 *   furnitureMaterial(kind, color, quality, { map, arg, side })   cached by (kind, colour, quality, map)
 *   proceduralTexture(name, size, arg)                            a cached CanvasTexture, or null with no DOM
 *
 * Kinds (FURNITURE_MATERIALS.kinds): wood, wood_gloss, fabric, velvet, linen, leather, paint, gloss, plastic, matte,
 * ceramic, brushed, metal, chrome, brass, marble, tile, tile_long, rubber, glass, glass_frosted, mirror, leaf, soil,
 * rug, water, glow, shade, emissive, screen, canvas. The engine paints the surface textures (wood grain, weave, linen,
 * leather, brushed metal, marble, tiles, noise, rugs, a dark screen, a text label); a kit adds pictures (artwork, a
 * book row, a clock face) with registerFurnitureTextures (content.js): { name: { paint(T, size, arg) -> canvas } },
 * T = { canvas(w, h), rng(seed), THREE: FURNITURE_THREE-like colour classes }. Pictures don't repeat and aren't tinted.
 * Every painter draws near-white detail that the material colour tints. Works without a DOM (node tests): textures
 * are then skipped and plain colours remain.
 */
import * as THREE from 'three';
import { CONTENT } from './content.js';

export const FURNITURE_MATERIALS = {
  bumpScale: { wood: 0.6, fabric: 1.2, leather: 0.5, brushed: 0.2, tile: 0.8, rug: 1.5 }, // per texture, when quality.bump
  grime: '#a39a7a', // dirty: colour multiplied in
  anisotropy: 4,
};

const HAS_DOM = typeof document !== 'undefined';
const texCache = new Map();
const matCache = new Map();

// small seeded rng so textures look the same every load
function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

function canvas(size, h = size) {
  const c = document.createElement('canvas');
  c.width = size; c.height = h;
  return c;
}

function toTexture(c, { repeat = true } = {}) {
  const t = new THREE.CanvasTexture(c);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = FURNITURE_MATERIALS.anisotropy;
  t.generateMipmaps = true;
  return t;
}

/** A cached procedural texture by name and size; null when there is no DOM. */
export function proceduralTexture(name, size, arg) {
  if (!HAS_DOM) return null;
  const key = `${name}|${size}|${arg ?? ''}`;
  if (texCache.has(key)) return texCache.get(key);
  const own = PAINTERS[name], kit = CONTENT.furnitureTextures[name];
  if (!own && !kit) throw new Error(`unknown furniture texture ${name}: register it with registerFurnitureTextures`);
  const c = own ? own(size, arg) : kit.paint(PAINT_TOOLKIT, size, arg);
  const t = toTexture(c, { repeat: own ? !NO_REPEAT.has(name) : !!kit.repeat });
  texCache.set(key, t);
  return t;
}
const NO_REPEAT = new Set(['screen_off', 'rug', 'rug_round', 'label']);
/** What a kit's texture painter gets: a canvas maker, a seeded rng and three's colour class. */
export const PAINT_TOOLKIT = { canvas: (w, h) => canvas(w, h), rng, THREE: { Color: THREE.Color } };

// ---------- painters: all draw near-white greyscale detail that the material colour tints ----------
const PAINTERS = {
  wood(size) {
    const c = canvas(size), x = c.getContext('2d'), r = rng(7);
    x.fillStyle = '#d8d8d8'; x.fillRect(0, 0, size, size);
    // long grain lines along u (x), wavy
    for (let i = 0; i < size * 0.9; i++) {
      const y0 = r() * size, amp = 1 + r() * 4, f = 1 + Math.floor(r() * 3), ph = r() * 6.28;
      const l = 150 + r() * 105 | 0, a = 0.05 + r() * 0.12;
      x.strokeStyle = `rgba(${l},${l},${l},${a})`; x.lineWidth = 0.5 + r() * 1.6;
      x.beginPath();
      for (let u = 0; u <= size; u += 4) { const y = y0 + Math.sin(u / size * 6.283 * f + ph) * amp; u ? x.lineTo(u, y) : x.moveTo(u, y); }
      x.stroke();
      // wrap so the texture tiles
      x.beginPath(); for (let u = 0; u <= size; u += 4) { const y = y0 - size + Math.sin(u / size * 6.283 * f + ph) * amp; u ? x.lineTo(u, y) : x.moveTo(u, y); } x.stroke();
    }
    // a few darker streaks
    for (let i = 0; i < 10; i++) {
      const y0 = r() * size, h = 2 + r() * 8; x.fillStyle = `rgba(90,90,90,${0.04 + r() * 0.07})`; x.fillRect(0, y0, size, h);
    }
    // planks seams across (every half texture), subtle
    x.fillStyle = 'rgba(60,60,60,0.10)'; x.fillRect(0, 0, size, 1);
    return c;
  },
  fabric(size) {
    const c = canvas(size), x = c.getContext('2d'), r = rng(11);
    const img = x.createImageData(size, size), d = img.data;
    for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
      const weave = ((i >> 1) + (j >> 1)) % 2 ? 1 : 0;
      const thread = (i % 2 ? 0.96 : 1) * (j % 2 ? 0.97 : 1);
      const v = (214 + weave * 14) * thread + (r() - 0.5) * 22;
      const k = (j * size + i) * 4; d[k] = d[k + 1] = d[k + 2] = Math.max(0, Math.min(255, v)); d[k + 3] = 255;
    }
    x.putImageData(img, 0, 0);
    // slubs
    for (let i = 0; i < size / 2; i++) { x.fillStyle = `rgba(255,255,255,${r() * 0.12})`; x.fillRect(r() * size, r() * size, 3 + r() * 10, 1); }
    return c;
  },
  linen(size) {
    const c = canvas(size), x = c.getContext('2d'), r = rng(19);
    x.fillStyle = '#ececec'; x.fillRect(0, 0, size, size);
    for (let i = 0; i < size; i += 2) { x.fillStyle = `rgba(150,150,150,${0.04 + r() * 0.07})`; x.fillRect(0, i, size, 1); x.fillRect(i, 0, 1, size); }
    for (let i = 0; i < size; i++) { x.fillStyle = `rgba(255,255,255,${r() * 0.18})`; x.fillRect(r() * size, r() * size, 6 + r() * 20, 1); }
    return c;
  },
  leather(size) {
    const c = canvas(size), x = c.getContext('2d'), r = rng(23);
    x.fillStyle = '#d6d6d6'; x.fillRect(0, 0, size, size);
    for (let i = 0; i < size * 6; i++) { const l = 170 + r() * 85 | 0; x.fillStyle = `rgba(${l},${l},${l},0.25)`; const s = 1 + r() * 3; x.beginPath(); x.arc(r() * size, r() * size, s, 0, 6.29); x.fill(); }
    return c;
  },
  brushed(size) {
    const c = canvas(size), x = c.getContext('2d'), r = rng(29);
    x.fillStyle = '#e2e2e2'; x.fillRect(0, 0, size, size);
    for (let i = 0; i < size * 3; i++) { const l = 205 + r() * 50 | 0; x.fillStyle = `rgba(${l},${l},${l},0.3)`; x.fillRect(0, r() * size, size, 0.5 + r() * 0.8); }
    return c;
  },
  marble(size) {
    const c = canvas(size), x = c.getContext('2d'), r = rng(31);
    x.fillStyle = '#f1f0ee'; x.fillRect(0, 0, size, size);
    for (let v = 0; v < 9; v++) {
      let px = r() * size, py = r() * size, ang = r() * 6.28;
      x.strokeStyle = `rgba(120,120,128,${0.15 + r() * 0.35})`; x.lineWidth = 0.4 + r() * 1.6;
      x.beginPath(); x.moveTo(px, py);
      for (let s = 0; s < 60; s++) { ang += (r() - 0.5) * 0.7; px += Math.cos(ang) * size / 40; py += Math.sin(ang) * size / 40; x.lineTo(px, py); }
      x.stroke();
    }
    for (let i = 0; i < size * 2; i++) { x.fillStyle = `rgba(200,200,205,${r() * 0.2})`; x.fillRect(r() * size, r() * size, 2, 2); }
    return c;
  },
  tile(size) {
    const c = canvas(size), x = c.getContext('2d'), r = rng(37), n = 6, s = size / n;
    x.fillStyle = '#9a9a9a'; x.fillRect(0, 0, size, size);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { const l = 228 + r() * 20 | 0; x.fillStyle = `rgb(${l},${l},${l})`; x.fillRect(i * s + 1.2, j * s + 1.2, s - 2.4, s - 2.4); }
    return c;
  },
  tile_long(size) {
    const c = canvas(size), x = c.getContext('2d'), r = rng(41), rows = 8, cols = 3, h = size / rows, w = size / cols;
    x.fillStyle = '#8c8c8c'; x.fillRect(0, 0, size, size);
    for (let j = 0; j < rows; j++) for (let i = -1; i < cols + 1; i++) { const off = j % 2 ? w / 2 : 0; const l = 220 + r() * 30 | 0; x.fillStyle = `rgb(${l},${l},${l})`; x.fillRect(i * w + off + 1, j * h + 1, w - 2, h - 2); }
    return c;
  },
  noise(size) {
    const c = canvas(size), x = c.getContext('2d'), r = rng(43);
    const img = x.createImageData(size, size), d = img.data;
    for (let k = 0; k < d.length; k += 4) { const v = 225 + (r() - 0.5) * 40; d[k] = d[k + 1] = d[k + 2] = v; d[k + 3] = 255; }
    x.putImageData(img, 0, 0);
    return c;
  },
  rug(size, color) {
    const c = canvas(size), x = c.getContext('2d'), base = new THREE.Color(color), r = rng(47);
    const css = (col) => `#${col.getHexString()}`;
    const light = base.clone().lerp(new THREE.Color('#f4efe6'), 0.75), dark = base.clone().multiplyScalar(0.55);
    x.fillStyle = css(light); x.fillRect(0, 0, size, size);
    const b = size * 0.07;
    x.fillStyle = css(base); x.fillRect(b, b, size - 2 * b, size - 2 * b);
    x.fillStyle = css(light); x.fillRect(b * 1.6, b * 1.6, size - 3.2 * b, size - 3.2 * b);
    // diamonds band
    x.fillStyle = css(dark);
    for (let i = 0; i < 9; i++) { const cx = size * (0.18 + i * 0.08), cy = size / 2, s = size * 0.03; x.beginPath(); x.moveTo(cx, cy - s * 3); x.lineTo(cx + s, cy); x.lineTo(cx, cy + s * 3); x.lineTo(cx - s, cy); x.fill(); }
    x.fillStyle = css(base);
    x.fillRect(size * 0.15, size * 0.28, size * 0.7, size * 0.025); x.fillRect(size * 0.15, size * 0.7, size * 0.7, size * 0.025);
    // fibre speckle
    for (let i = 0; i < size * 8; i++) { x.fillStyle = `rgba(${r() < 0.5 ? '255,255,255' : '0,0,0'},${r() * 0.06})`; x.fillRect(r() * size, r() * size, 1.5, 1.5); }
    return c;
  },
  rug_round(size, color) {
    const c = canvas(size), x = c.getContext('2d'), base = new THREE.Color(color), r = rng(53);
    const light = base.clone().lerp(new THREE.Color('#f4efe6'), 0.7);
    for (let i = 14; i > 0; i--) { x.fillStyle = `#${(i % 2 ? base : light).getHexString()}`; x.beginPath(); x.arc(size / 2, size / 2, size / 2 * i / 14, 0, 6.29); x.fill(); }
    for (let i = 0; i < size * 8; i++) { x.fillStyle = `rgba(${r() < 0.5 ? '255,255,255' : '0,0,0'},${r() * 0.07})`; x.fillRect(r() * size, r() * size, 1.5, 1.5); }
    return c;
  },
  screen_off(size) {
    const c = canvas(size, size * 0.5625), x = c.getContext('2d'), h = c.height;
    const g = x.createLinearGradient(0, 0, size, h); g.addColorStop(0, '#1b1e22'); g.addColorStop(0.5, '#0b0c0e'); g.addColorStop(1, '#16181c');
    x.fillStyle = g; x.fillRect(0, 0, size, h);
    x.fillStyle = 'rgba(255,255,255,0.05)'; x.beginPath(); x.moveTo(size * 0.55, 0); x.lineTo(size * 0.75, 0); x.lineTo(size * 0.45, h); x.lineTo(size * 0.25, h); x.fill();
    return c;
  },
  label(size, text) {
    const c = canvas(size, size / 4), x = c.getContext('2d');
    x.fillStyle = '#ffffff'; x.fillRect(0, 0, size, size / 4);
    x.fillStyle = '#222'; x.font = `700 ${size / 8}px system-ui, sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(text, size / 2, size / 8);
    return c;
  },
};

// ---------- materials ----------
const MAPS = { wood: 'wood', fabric: 'fabric', velvet: 'fabric', linen: 'linen', leather: 'leather', brushed: 'brushed', marble: 'marble', tile: 'tile', tile_long: 'tile_long', matte: 'noise', rug: 'fabric' };

const KINDS = {
  wood: { roughness: 0.55, metalness: 0 },
  wood_gloss: { roughness: 0.28, metalness: 0, map: 'wood', clearcoat: 0.5 },
  fabric: { roughness: 0.92, metalness: 0 },
  velvet: { roughness: 0.75, metalness: 0, sheen: 1 },
  linen: { roughness: 0.95, metalness: 0 },
  leather: { roughness: 0.5, metalness: 0 },
  paint: { roughness: 0.42, metalness: 0 }, // lacquered panels, appliance bodies
  gloss: { roughness: 0.14, metalness: 0, clearcoat: 1 }, // piano, shiny plastic
  plastic: { roughness: 0.5, metalness: 0 },
  matte: { roughness: 0.85, metalness: 0 },
  ceramic: { roughness: 0.12, metalness: 0, clearcoat: 0.8 },
  brushed: { roughness: 0.32, metalness: 1 }, // brushed steel, colour tints
  metal: { roughness: 0.45, metalness: 0.85 }, // painted / dark metal
  chrome: { roughness: 0.06, metalness: 1 },
  brass: { roughness: 0.28, metalness: 1 },
  marble: { roughness: 0.18, metalness: 0, clearcoat: 0.6 },
  tile: { roughness: 0.25, metalness: 0 },
  tile_long: { roughness: 0.3, metalness: 0 },
  rubber: { roughness: 0.9, metalness: 0 },
  glass: { roughness: 0.04, metalness: 0, transparent: true, opacity: 0.28, depthWrite: false, envMapIntensity: 1.5 },
  glass_frosted: { roughness: 0.35, metalness: 0, transparent: true, opacity: 0.55, depthWrite: false },
  mirror: { roughness: 0.02, metalness: 1 },
  leaf: { roughness: 0.55, metalness: 0, side: THREE.DoubleSide },
  soil: { roughness: 1, metalness: 0 },
  rug: { roughness: 1, metalness: 0 },
  water: { roughness: 0.05, metalness: 0, transparent: true, opacity: 0.55, depthWrite: false },
  glow: { roughness: 0.6, metalness: 0, emissiveStrength: 1.6 }, // a lit bulb or shade
  shade: { roughness: 0.9, metalness: 0, side: THREE.DoubleSide }, // fabric lamp shade (unlit)
  emissive: { roughness: 0.5, metalness: 0, emissiveStrength: 2.5 },
  screen: { roughness: 0.12, metalness: 0.1 },
  canvas: { roughness: 0.85, metalness: 0 }, // painted canvas, prints (uses a texture by arg)
};

/**
 * A shared material. kind: one of FURNITURE_MATERIALS.kinds; color: css hex; q: a quality from furnitureQuality()
 * ({ name, tex, bump, physical }). opts.map: a texture name (with opts.arg) instead of the kind's own; a picture,
 * so the colour is white. opts.side overrides the side.
 */
export function furnitureMaterial(kind, color = '#cccccc', q = { name: 'desktop', tex: 512, bump: true, physical: true }, opts = {}) {
  const key = `${kind}|${color}|${q.name}|${opts.map || ''}|${opts.arg || ''}|${opts.side ?? ''}`;
  const hit = matCache.get(key);
  if (hit) return hit;
  const spec = KINDS[kind] || KINDS.paint;
  const usePhysical = q.physical && (spec.clearcoat || spec.sheen);
  const M = usePhysical ? THREE.MeshPhysicalMaterial : THREE.MeshStandardMaterial;
  const p = { color: new THREE.Color(color), roughness: spec.roughness, metalness: spec.metalness };
  if (spec.transparent) Object.assign(p, { transparent: true, opacity: spec.opacity, depthWrite: spec.depthWrite ?? true });
  if (spec.side != null) p.side = spec.side;
  if (opts.side != null) p.side = opts.side;
  if (spec.envMapIntensity) p.envMapIntensity = spec.envMapIntensity;
  if (usePhysical && spec.clearcoat) Object.assign(p, { clearcoat: spec.clearcoat, clearcoatRoughness: 0.12 });
  if (usePhysical && spec.sheen) Object.assign(p, { sheen: spec.sheen, sheenRoughness: 0.45, sheenColor: new THREE.Color(color).lerp(new THREE.Color('#ffffff'), 0.35) });
  if (spec.emissiveStrength) Object.assign(p, { emissive: new THREE.Color(color), emissiveIntensity: spec.emissiveStrength });
  const mapName = opts.map || spec.map || MAPS[kind];
  if (mapName) {
    const t = proceduralTexture(mapName, q.tex * (opts.map ? 2 : 1), opts.arg);
    if (t) {
      p.map = t;
      const bs = FURNITURE_MATERIALS.bumpScale[mapName] ?? FURNITURE_MATERIALS.bumpScale[kind];
      if (q.bump && bs && !opts.map) { p.bumpMap = t; p.bumpScale = bs; }
    }
    if (opts.map) p.color = new THREE.Color('#ffffff'); // picture textures carry their own colour
  }
  const m = new M(p);
  m.name = `${kind}:${color}`;
  m.userData.kind = kind;
  matCache.set(key, m);
  return m;
}

/** Darker, yellowed copy of a material for the dirty state (cached). */
export function grimeOf(m) {
  const key = `grime|${m.uuid}`;
  if (matCache.has(key)) return matCache.get(key);
  const g = m.clone();
  if (g.color) g.color.multiply(new THREE.Color(FURNITURE_MATERIALS.grime));
  g.roughness = Math.min(1, (g.roughness ?? 0.5) + 0.25);
  matCache.set(key, g);
  return g;
}

FURNITURE_MATERIALS.kinds = KINDS;

/** All cached furniture textures (for releaseScene's extra list when a view goes). */
export function furnitureTextures() { return [...texCache.values()]; }

/** Dispose and forget every cached material and texture (between scenes; live meshes lose them). */
export function clearFurnitureMaterials() {
  for (const m of matCache.values()) m.dispose();
  for (const t of texCache.values()) t.dispose();
  matCache.clear(); texCache.clear();
}
