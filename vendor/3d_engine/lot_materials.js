// Materials for lots (src/lot_view.js): wall and floor finishes by id, roofs by colour, the lawn and the named trims.
// Every surface is painted on a seeded canvas (siding, brick, wallpaper, planks, tiles, slate, concrete, pavers,
// shingles, grass, a plaster relief under paint), so there are no image files and no requests. The finishes come from
// a kit as data ({ wall: { id: { color, look: { paint, scale, ... } } }, floor: {...} }, e.g. kits/modern/finishes.js);
// an unknown id gets a plain material in a neutral colour. Geometry UVs are in metres; look.scale is the pattern
// size in metres. Without a DOM (node tests) every material is a plain colour.
import * as THREE from 'three';

const HAS_DOM = typeof document !== 'undefined';

export const LOT_LOOK = {
  // pattern size in metres (one texture tile), per material id
  scale: { roof: 1.2, terrain: 3.0, fallback: 1 }, // m per texture tile for the roof and lawn (finishes carry their own)
  roofBase: '#ececec', // shingle texture brightness (the roof colour multiplies it)
  lawnBase: '#e2e8d2', // lawn texture brightness (the lot's grass colour is in the vertex colours)
  texSize: { desktop: 1024, phone: 512 },
  anisotropy: { desktop: 8, phone: 4 },
  plasterNormal: 0.35, // relief strength under paint
  trim: '#f4f2ee', frame: '#2c2f33', cap: '#dcd8d0', foundation: '#77736c', soffit: '#f1efea', glass: '#a9c3d2',
  doorInterior: '#f3f1ec', doorFront: '#33413f', handle: '#b9b6b0', treadWood: '#a77a4f', fenceWood: '#7b5a40',
  bark: '#5b4636', leaves: ['#4f7d34', '#5d8c3b', '#47712f', '#6a9343'], hedge: '#3f6a2c', railing: '#2c2f33',
};

// small seeded RNG so canvases are identical every run (render code, but stable looks matter)
function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const hex = (c) => new THREE.Color(c);
const LOOK_DEFAULTS = { plaster: { rough: 0.92 }, stripe: { rough: 0.85, grain: 0.03 }, floral: { rough: 0.85, grain: 0.03 }, brick: { rough: 1, height: true, bump: 3, grain: 0.08 }, siding: { rough: 0.7, height: true, bump: 3, grain: 0.035 }, wallTile: { rough: 0.25, height: true, bump: 2 }, panel: { rough: 0.6, height: true, bump: 2, grain: 0.08, grainX: 6, grainY: 90 }, planks: { rough: 0.55, height: true, bump: 1.5, grain: 0.06, grainX: 160, grainY: 8 }, floorTile: { rough: 0.3, height: true, bump: 2 }, slate: { rough: 0.6, height: true, bump: 2 }, flat: { rough: 1 }, concrete: { rough: 0.92, height: true, bump: 2, grain: 0.05 }, pavers: { rough: 0.85, height: true, bump: 2.5, grain: 0.06 }, grass: { rough: 0.95 } };
const shade = (c, k) => { const col = hex(c); col.multiplyScalar(k); return `#${col.getHexString()}`; };

function makeCanvas(n) {
  const c = document.createElement('canvas');
  c.width = c.height = n;
  return c;
}
/** Tangent-space normal map from a greyscale height canvas (red channel). */
function normalFromHeight(hc, strength = 2) {
  const n = hc.width;
  const src = hc.getContext('2d').getImageData(0, 0, n, n).data;
  const out = makeCanvas(n);
  const ctx = out.getContext('2d');
  const img = ctx.createImageData(n, n);
  const d = img.data;
  const h = (x, y) => src[(((y + n) % n) * n + ((x + n) % n)) * 4] / 255;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const dx = (h(x + 1, y) - h(x - 1, y)) * strength, dy = (h(x, y + 1) - h(x, y - 1)) * strength;
    let nx = -dx, ny = dy, nz = 1;
    const l = Math.hypot(nx, ny, nz);
    nx /= l; ny /= l; nz /= l;
    const i = (y * n + x) * 4;
    d[i] = (nx * 0.5 + 0.5) * 255; d[i + 1] = (ny * 0.5 + 0.5) * 255; d[i + 2] = (nz * 0.5 + 0.5) * 255; d[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return out;
}
/** Sprinkle fine noise over a canvas (multiplies brightness by 1 +- amt). */
function grain(c, amt, seed, scaleX = 1, scaleY = 1) {
  const r = rng(seed);
  const n = c.width;
  const ctx = c.getContext('2d');
  const img = ctx.getImageData(0, 0, n, n);
  const d = img.data;
  // value noise at a coarse step gives streaky grain when scaleX != scaleY
  const gw = Math.max(1, Math.round(n / scaleX)), gh = Math.max(1, Math.round(n / scaleY));
  const cells = new Float32Array(gw * gh).map(() => r() * 2 - 1);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const v = (cells[(Math.floor(y * gh / n) % gh) * gw + (Math.floor(x * gw / n) % gw)] * 0.6 + (r() * 2 - 1) * 0.4) * amt;
    const i = (y * n + x) * 4;
    d[i] = Math.max(0, Math.min(255, d[i] * (1 + v)));
    d[i + 1] = Math.max(0, Math.min(255, d[i + 1] * (1 + v)));
    d[i + 2] = Math.max(0, Math.min(255, d[i + 2] * (1 + v)));
  }
  ctx.putImageData(img, 0, 0);
}

// ---------------------------------------------------------------- pattern painters: (ctx, n, r, height ctx) => void
const P = {
  stripe(ctx, n, r, base) {
    ctx.fillStyle = base; ctx.fillRect(0, 0, n, n);
    const w = n / 8;
    for (let i = 0; i < 8; i += 2) { ctx.fillStyle = shade(base, 0.9); ctx.fillRect(i * w, 0, w, n); }
    ctx.fillStyle = shade(base, 0.82);
    for (let i = 0; i < 8; i++) ctx.fillRect(i * w - 1, 0, Math.max(1, n / 512), n);
  },
  floral(ctx, n, r, base) {
    ctx.fillStyle = base; ctx.fillRect(0, 0, n, n);
    const motif = (cx, cy, s) => {
      ctx.fillStyle = '#e9e1cf';
      for (let k = 0; k < 5; k++) { const a = (k / 5) * Math.PI * 2; ctx.beginPath(); ctx.ellipse(cx + Math.cos(a) * s, cy + Math.sin(a) * s, s * 0.75, s * 0.45, a, 0, Math.PI * 2); ctx.fill(); }
      ctx.fillStyle = '#c99a6b'; ctx.beginPath(); ctx.arc(cx, cy, s * 0.45, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#7f9670'; ctx.lineWidth = s * 0.18; ctx.beginPath(); ctx.moveTo(cx + s * 1.3, cy + s * 1.3); ctx.quadraticCurveTo(cx + s * 2.2, cy + s * 1.0, cx + s * 2.6, cy + s * 2.2); ctx.stroke();
    };
    const s = n / 22;
    for (const [x, y] of [[0.25, 0.25], [0.75, 0.75], [0.25, 1.25], [1.25, 0.25], [-0.25, 0.75], [0.75, -0.25]]) motif(x * n, y * n, s);
  },
  siding(ctx, n, r, base, hctx) {
    const boards = 6;
    const bh = n / boards;
    for (let i = 0; i < boards; i++) {
      const y = i * bh;
      const g = ctx.createLinearGradient(0, y, 0, y + bh);
      g.addColorStop(0, shade(base, 0.8)); g.addColorStop(0.12, shade(base, 1.0)); g.addColorStop(1, shade(base, 0.94));
      ctx.fillStyle = g; ctx.fillRect(0, y, n, bh);
      const hg = hctx.createLinearGradient(0, y, 0, y + bh);
      hg.addColorStop(0, '#202020'); hg.addColorStop(0.1, '#606060'); hg.addColorStop(1, '#f0f0f0');
      hctx.fillStyle = hg; hctx.fillRect(0, y, n, bh);
    }
  },
  wallTile(ctx, n, r, base, hctx) {
    const k = 4, s = n / k, gw = Math.max(2, n / 200);
    ctx.fillStyle = '#d6d6d2'; ctx.fillRect(0, 0, n, n);
    hctx.fillStyle = '#000'; hctx.fillRect(0, 0, n, n);
    for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) {
      ctx.fillStyle = shade(base, 0.97 + r() * 0.05); ctx.fillRect(i * s + gw / 2, j * s + gw / 2, s - gw, s - gw);
      hctx.fillStyle = '#fff'; hctx.fillRect(i * s + gw / 2, j * s + gw / 2, s - gw, s - gw);
    }
  },
  panel(ctx, n, r, base, hctx) {
    const k = 8, w = n / k;
    hctx.fillStyle = '#fff'; hctx.fillRect(0, 0, n, n);
    for (let i = 0; i < k; i++) {
      ctx.fillStyle = shade(base, 0.88 + r() * 0.22); ctx.fillRect(i * w, 0, w, n);
      ctx.fillStyle = shade(base, 0.6); ctx.fillRect(i * w, 0, Math.max(1, n / 400), n);
      hctx.fillStyle = '#222'; hctx.fillRect(i * w, 0, Math.max(2, n / 300), n);
    }
  },
  planks(ctx, n, r, base, hctx) {
    const rows = 13; // 2.4 m / 13 = 18.5 cm planks
    const h = n / rows;
    hctx.fillStyle = '#fff'; hctx.fillRect(0, 0, n, n);
    for (let j = 0; j < rows; j++) {
      let x = -r() * n * 0.6;
      while (x < n) {
        const len = n * (0.35 + r() * 0.4);
        const tone = 0.82 + r() * 0.3;
        const c = shade(base, tone);
        ctx.fillStyle = c;
        ctx.fillRect(x, j * h, len, h);
        // grain: thin darker streaks along the plank
        for (let g = 0; g < 7; g++) {
          ctx.fillStyle = shade(base, tone * (0.84 + r() * 0.1));
          ctx.globalAlpha = 0.35;
          const gy = j * h + r() * h;
          ctx.fillRect(x, gy, len, Math.max(1, n / 700));
          ctx.globalAlpha = 1;
        }
        // seams
        ctx.fillStyle = shade(base, 0.45);
        ctx.fillRect(x, j * h, Math.max(1, n / 600), h);
        hctx.fillStyle = '#333'; hctx.fillRect(x, j * h, Math.max(2, n / 500), h);
        // wrap the plank that runs off the right edge
        if (x + len > n) { ctx.fillStyle = c; ctx.fillRect(x - n, j * h, len, h); }
        x += len;
      }
      ctx.fillStyle = shade(base, 0.5); ctx.fillRect(0, j * h, n, Math.max(1, n / 600));
      hctx.fillStyle = '#333'; hctx.fillRect(0, j * h, n, Math.max(2, n / 500));
    }
  },
  floorTile(ctx0, n0, r0, base0, hctx0, R = {}) {
    const k = R.tiles || 2, colors = R.colors || [base0], grout = R.grout || '#c8c6c0';
    return ((ctx, n, r, base, hctx) => {
      const s = n / k, gw = Math.max(2, n / 180);
      ctx.fillStyle = grout; ctx.fillRect(0, 0, n, n);
      hctx.fillStyle = '#000'; hctx.fillRect(0, 0, n, n);
      for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) {
        const c = colors[(i + j) % colors.length];
        ctx.fillStyle = shade(c, 0.95 + r() * 0.08); ctx.fillRect(i * s + gw / 2, j * s + gw / 2, s - gw, s - gw);
        hctx.fillStyle = '#fff'; hctx.fillRect(i * s + gw / 2, j * s + gw / 2, s - gw, s - gw);
      }
    })(ctx0, n0, r0, base0, hctx0);
  },
  slate(ctx, n, r, base, hctx) {
    const k = 3, s = n / k, gw = Math.max(2, n / 160);
    ctx.fillStyle = '#3b3d40'; ctx.fillRect(0, 0, n, n);
    hctx.fillStyle = '#000'; hctx.fillRect(0, 0, n, n);
    for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) {
      ctx.fillStyle = shade(base, 0.85 + r() * 0.3); ctx.fillRect(i * s + gw / 2, j * s + gw / 2, s - gw, s - gw);
      for (let q = 0; q < 30; q++) {
        ctx.fillStyle = shade(base, 0.75 + r() * 0.5); ctx.globalAlpha = 0.25;
        ctx.fillRect(i * s + r() * s * 0.9, j * s + r() * s * 0.9, s * (0.1 + r() * 0.3), s * 0.02);
        ctx.globalAlpha = 1;
      }
      hctx.fillStyle = '#fff'; hctx.fillRect(i * s + gw / 2, j * s + gw / 2, s - gw, s - gw);
    }
  },
  flat(ctx, n, r, base) { ctx.fillStyle = base; ctx.fillRect(0, 0, n, n); },
  concrete(ctx, n, r, base, hctx) {
    ctx.fillStyle = base; ctx.fillRect(0, 0, n, n);
    hctx.fillStyle = '#fff'; hctx.fillRect(0, 0, n, n);
    for (let i = 0; i < 160; i++) {
      ctx.fillStyle = shade(base, 0.9 + r() * 0.16); ctx.globalAlpha = 0.12;
      const x = r() * n, y = r() * n, s = n * (0.03 + r() * 0.12);
      ctx.beginPath(); ctx.arc(x, y, s, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
    // a saw-cut control joint along one edge of every slab tile
    const j = Math.max(2, n / 220);
    ctx.fillStyle = shade(base, 0.62); ctx.fillRect(0, 0, n, j); ctx.fillRect(0, 0, j, n);
    hctx.fillStyle = '#222'; hctx.fillRect(0, 0, n, j * 1.5); hctx.fillRect(0, 0, j * 1.5, n);
  },
  pavers(ctx, n, r, base, hctx) {
    // large-format pavers, 60 x 30 cm in a running bond (texture = 1.2 m)
    const rows = 4, cols = 2, h = n / rows, w = n / cols, gw = Math.max(2, n / 150);
    ctx.fillStyle = '#6f6a62'; ctx.fillRect(0, 0, n, n);
    hctx.fillStyle = '#000'; hctx.fillRect(0, 0, n, n);
    for (let j = 0; j < rows; j++) {
      const off = (j % 2) * w / 2;
      for (let i = -1; i <= cols; i++) {
        const x = off + i * w;
        ctx.fillStyle = shade(base, 0.86 + r() * 0.24);
        ctx.fillRect(x + gw / 2, j * h + gw / 2, w - gw, h - gw);
        for (let q = 0; q < 14; q++) {
          ctx.fillStyle = shade(base, 0.8 + r() * 0.4); ctx.globalAlpha = 0.18;
          ctx.beginPath(); ctx.arc(x + r() * w, j * h + r() * h, n * (0.005 + r() * 0.02), 0, Math.PI * 2); ctx.fill();
          ctx.globalAlpha = 1;
        }
        hctx.fillStyle = '#fff'; hctx.fillRect(x + gw / 2, j * h + gw / 2, w - gw, h - gw);
      }
    }
  },
  brick(ctx, n, r, base, hctx, R = {}) {
    // running bond: 8 courses of 4 bricks per tile, mortar joints recessed in the height map
    const rows = 8, cols = 4, bh = n / rows, bw = n / cols, m = Math.max(2, n / 160);
    ctx.fillStyle = R.mortar || '#cfc8bc'; ctx.fillRect(0, 0, n, n);
    hctx.fillStyle = '#202020'; hctx.fillRect(0, 0, n, n);
    for (let j = 0; j < rows; j++) {
      const off = (j % 2) * bw / 2;
      for (let i = -1; i < cols; i++) {
        const x = off + i * bw, y = j * bh;
        ctx.fillStyle = shade(base, 0.82 + r() * 0.3);
        for (const ox of [0, n]) ctx.fillRect(x + ox + m / 2, y + m / 2, bw - m, bh - m);
        hctx.fillStyle = '#e0e0e0';
        for (const ox of [0, n]) hctx.fillRect(x + ox + m / 2, y + m / 2, bw - m, bh - m);
      }
    }
  },
  plaster(hctx, n, r) {
    // soft blotches for a hand-finished relief under paint
    for (let i = 0; i < 400; i++) {
      hctx.fillStyle = r() < 0.5 ? '#9a9a9a' : '#666666'; hctx.globalAlpha = 0.08;
      const x = r() * n, y = r() * n, s = n * (0.01 + r() * 0.05);
      for (const [ox, oy] of [[0, 0], [n, 0], [-n, 0], [0, n], [0, -n]]) { hctx.beginPath(); hctx.arc(x + ox, y + oy, s, 0, Math.PI * 2); hctx.fill(); }
    }
    hctx.globalAlpha = 1;
  },
  grass(ctx, n, r, base) {
    ctx.fillStyle = base; ctx.fillRect(0, 0, n, n);
    // soft clumps, then many short blades
    for (let i = 0; i < 260; i++) {
      ctx.fillStyle = shade(base, 0.8 + r() * 0.4); ctx.globalAlpha = 0.18;
      const x = r() * n, y = r() * n, s = n * (0.02 + r() * 0.06);
      for (const [ox, oy] of [[0, 0], [n, 0], [-n, 0], [0, n], [0, -n]]) { ctx.beginPath(); ctx.arc(x + ox, y + oy, s, 0, Math.PI * 2); ctx.fill(); }
    }
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = Math.max(1, n / 512);
    for (let i = 0; i < n * 14; i++) {
      const x = r() * n, y = r() * n, l = n * (0.006 + r() * 0.012), a = -Math.PI / 2 + (r() - 0.5) * 1.2;
      ctx.strokeStyle = r() < 0.5 ? shade(base, 1.18 + r() * 0.2) : shade(base, 0.7 + r() * 0.15);
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); ctx.stroke();
    }
    ctx.globalAlpha = 1;
  },
  shingles(ctx, n, r, base, hctx) {
    const rows = 8, h = n / rows; // 1.2 m / 8 = 15 cm courses
    for (let j = 0; j < rows; j++) {
      const off = (j % 2) * (n / 12);
      const y = j * h;
      for (let i = -1; i < 7; i++) {
        const x = off + i * (n / 6);
        const t = 0.82 + r() * 0.26;
        ctx.fillStyle = shade(base, t); ctx.fillRect(x, y, n / 6, h);
        const g = hctx.createLinearGradient(0, y, 0, y + h);
        g.addColorStop(0, '#3a3a3a'); g.addColorStop(1, '#e0e0e0');
        hctx.fillStyle = g; hctx.fillRect(x, y, n / 6, h);
        ctx.fillStyle = shade(base, 0.55); ctx.fillRect(x, y, Math.max(1, n / 400), h);
        hctx.fillStyle = '#202020'; hctx.fillRect(x, y, Math.max(2, n / 300), h);
      }
      ctx.fillStyle = shade(base, 0.5); ctx.fillRect(0, y + h - Math.max(2, n / 250), n, Math.max(2, n / 250));
    }
  },
};

// a finish's recipe: its look merged over the painter's defaults
function recipe(finishes, kind, id, own) {
  const def = own || finishes?.[kind]?.[id];
  const color = def?.color || '#cccccc';
  const look = def?.look || {};
  if (!look.paint || !P[look.paint]) return { color, scale: look.scale || LOT_LOOK.scale.fallback, rough: look.rough ?? 0.8 };
  return { ...LOOK_DEFAULTS[look.paint], ...look, color, scale: look.scale || LOT_LOOK.scale.fallback };
}

/**
 * createLotMaterials({ device: 'phone'|'desktop', finishes }) -> library for createLotView
 *   wall(id), floor(id), roof(color), terrain(grassColor), and named trims: trim, frame, cap, foundation, soffit,
 *   glass, doorInterior, doorFront, handle, tread, fence, bark, leaves[i], hedge, railing; swatch(kind, id); dispose()
 * finishes: { wall: { [id]: { color, look } }, floor: {...} } (kits/modern/finishes.js FINISHES).
 */
export function createLotMaterials({ device = 'desktop', finishes = { wall: {}, floor: {} } } = {}) {
  const phone = device === 'phone';
  const N = LOT_LOOK.texSize[phone ? 'phone' : 'desktop'];
  const aniso = LOT_LOOK.anisotropy[phone ? 'phone' : 'desktop'];
  const cache = new Map();
  const textures = new Set();
  const own = (t) => { textures.add(t); return t; };
  const prep = (t, scale, srgb) => {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(1 / scale, 1 / scale);
    t.anisotropy = aniso;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    return own(t);
  };

  function build(kind, id, own) {
    const R = recipe(finishes, kind, id, own);
    const mat = new THREE.MeshStandardMaterial({ color: R.color, roughness: R.rough ?? 0.8, metalness: 0 });
    mat.name = `${kind}:${id}`;
    if (!HAS_DOM || !R.paint) return mat;
    const n = R.paint === 'plaster' ? N / 2 : N;
    const c = makeCanvas(n), h = makeCanvas(n);
    const ctx = c.getContext('2d'), hctx = h.getContext('2d');
    hctx.fillStyle = '#808080'; hctx.fillRect(0, 0, n, n);
    const r = rng(hash(`${kind}:${id}`));
    if (R.paint === 'plaster') {
      // paint keeps its colour; the canvas is only a soft relief
      P.plaster(hctx, n, r);
      mat.normalMap = prep(new THREE.CanvasTexture(normalFromHeight(h, 1.2)), R.scale, false);
      mat.normalScale.set(LOT_LOOK.plasterNormal, LOT_LOOK.plasterNormal);
      return mat;
    }
    P[R.paint](ctx, n, r, R.base || R.color, hctx, R);
    if (R.grain) grain(c, R.grain, hash(id) + 7, R.grainX || n / 4, R.grainY || n / 4);
    mat.map = prep(new THREE.CanvasTexture(c), R.scale, true);
    if (R.height) mat.normalMap = prep(new THREE.CanvasTexture(normalFromHeight(h, (R.bump || 2) * (phone ? 0.7 : 1))), R.scale, false);
    mat.color.set('#ffffff');
    return mat;
  }
  const get = (key, make) => { if (!cache.has(key)) cache.set(key, make()); return cache.get(key); };
  const plain = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.6, metalness: 0, ...o });
  const L = LOT_LOOK;

  const lib = {
    device,
    wall: (id) => get(`wall:${id}`, () => build('wall', id)),
    floor: (id) => get(`floor:${id}`, () => build('floor', id)),
    roof: (color) => get(`roof:${color}`, () => {
      if (!HAS_DOM) return plain(color, { roughness: 0.85 });
      const n = phone ? 256 : 512;
      const c = makeCanvas(n), h = makeCanvas(n);
      P.shingles(c.getContext('2d'), n, rng(11), L.roofBase, h.getContext('2d'));
      grain(c, 0.12, 5, n / 2, n / 2);
      const m = new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0 });
      m.map = prep(new THREE.CanvasTexture(c), L.scale.roof, true);
      m.normalMap = prep(new THREE.CanvasTexture(normalFromHeight(h, 2.5)), L.scale.roof, false);
      m.name = `roof:${color}`;
      return m;
    }),
    /** lawn: a blade texture tinted by vertex colours (the view paints big soft patches into them) */
    terrain: (grass = '#5d8a3a') => get(`terrain:${grass}`, () => {
      if (!HAS_DOM) return new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.96, metalness: 0, vertexColors: true });
      const n = phone ? 512 : 1024;
      const c = makeCanvas(n);
      P.grass(c.getContext('2d'), n, rng(3), L.lawnBase);
      const m = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.96, metalness: 0, vertexColors: true });
      m.map = prep(new THREE.CanvasTexture(c), L.scale.terrain, true);
      m.name = 'terrain';
      return m;
    }),
    swatch: (kind, id) => finishes?.[kind]?.[id]?.color || '#ccc',
    dispose() {
      for (const m of cache.values()) m.dispose();
      for (const t of textures) t.dispose();
      cache.clear(); textures.clear();
    },
  };
  // named finishes
  const named = {
    trim: () => plain(L.trim, { roughness: 0.45 }),
    frame: () => plain(L.frame, { roughness: 0.4, metalness: 0.35 }),
    cap: () => plain(L.cap, { roughness: 0.8 }),
    foundation: () => { const m = build('trim', 'foundation', { color: L.foundation, look: { paint: 'concrete', base: '#c9c6bf', scale: 3 } }); m.color.set(L.foundation); return m; },
    soffit: () => plain(L.soffit, { roughness: 0.8 }),
    glass: () => new THREE.MeshStandardMaterial({ color: L.glass, roughness: 0.04, metalness: 0.6, transparent: true, opacity: 0.32, depthWrite: false, envMapIntensity: 1.4 }),
    doorInterior: () => plain(L.doorInterior, { roughness: 0.5 }),
    doorFront: () => plain(L.doorFront, { roughness: 0.4 }),
    handle: () => plain(L.handle, { roughness: 0.25, metalness: 0.9 }),
    tread: () => build('trim', 'tread', { color: L.treadWood, look: { paint: 'planks', scale: 2.4 } }),
    fence: () => plain(L.fenceWood, { roughness: 0.85 }),
    bark: () => plain(L.bark, { roughness: 1 }),
    hedge: () => plain(L.hedge, { roughness: 1, flatShading: true }),
    railing: () => plain(L.railing, { roughness: 0.35, metalness: 0.5 }),
  };
  for (const [k, make] of Object.entries(named)) Object.defineProperty(lib, k, { get: () => get(`named:${k}`, make) });
  Object.defineProperty(lib, 'leaves', { get: () => L.leaves.map((c, i) => get(`leaves:${i}`, () => plain(c, { roughness: 0.95, flatShading: true }))) });
  return lib;
}

function hash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
