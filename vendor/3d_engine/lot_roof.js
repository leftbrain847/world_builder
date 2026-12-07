// Roof generation: cover every room tile that has no floor above it. The covered area is split into rectangles
// (largest first); each rectangle gets a gable, hip or flat roof. Wings that touch a bigger rectangle run their
// ridge into it so L and T plans read as cross gables. Pure: the renderer turns the plan into meshes.
import { LOT } from './lot_config.js';
import { tileKey } from './lot_geom.js';
import { rooms } from './lot_rooms.js';

/** Largest axis-aligned rectangle of tiles in a set (histogram method). */
function largestRect(set, w, d) {
  const hgt = new Array(w).fill(0);
  let best = null;
  for (let z = 0; z < d; z++) {
    for (let x = 0; x < w; x++) hgt[x] = set.has(tileKey(x, z)) ? hgt[x] + 1 : 0;
    const stack = [];
    for (let x = 0; x <= w; x++) {
      const h = x < w ? hgt[x] : 0;
      let start = x;
      while (stack.length && stack[stack.length - 1][1] >= h) {
        const [sx, sh] = stack.pop();
        const area = sh * (x - sx);
        if (sh > 0 && (!best || area > best.area)) best = { area, x0: sx, x1: x, z0: z - sh + 1, z1: z + 1 };
        start = sx;
      }
      stack.push([start, h]);
    }
  }
  return best;
}

/** roofPlan(lot) -> [{ level, x0, z0, x1, z1, y, style, ridge: 'x'|'z', rise, ext: {n,s,e,w} }] */
export function roofPlan(lot) {
  const style = lot.roof?.style || LOT.roof.defaultStyle;
  const pieces = [];
  for (let level = 0; level < lot.levels.length; level++) {
    const cover = new Set();
    for (const r of rooms(lot, level)) for (const k of r.tiles) cover.add(k);
    const up = lot.levels[level + 1];
    if (up) for (const k of Object.keys(up.floors || {})) cover.delete(k);
    // walls on the level decide the height
    const lv = lot.levels[level];
    const h = Math.max(LOT.wall.height, ...(lv.walls || []).map((w) => w.height || 0));
    const y = level * LOT.levelHeight + h;
    const rects = [];
    while (cover.size) {
      const r = largestRect(cover, lot.w, lot.d);
      if (!r) break;
      for (let z = r.z0; z < r.z1; z++) for (let x = r.x0; x < r.x1; x++) cover.delete(tileKey(x, z));
      rects.push(r);
    }
    rects.forEach((r, i) => {
      const W = r.x1 - r.x0, D = r.z1 - r.z0;
      // a wing joined to a bigger rectangle along its north/south side runs its ridge north-south (and east-west
      // for east/west joins), so it meets the main roof as a cross gable
      let ridge = W >= D ? 'x' : 'z';
      for (const big of rects.slice(0, i)) {
        const ox = Math.min(r.x1, big.x1) - Math.max(r.x0, big.x0), oz = Math.min(r.z1, big.z1) - Math.max(r.z0, big.z0);
        if (ox >= W && (big.z1 === r.z0 || big.z0 === r.z1)) { ridge = 'z'; break; }
        if (oz >= D && (big.x1 === r.x0 || big.x0 === r.x1)) { ridge = 'x'; break; }
      }
      const span = ridge === 'x' ? D : W;
      const piece = { level, x0: r.x0, z0: r.z0, x1: r.x1, z1: r.z1, y, style, ridge, rise: style === 'flat' ? 0 : (span / 2) * LOT.roof.pitch, ext: { n: 0, s: 0, e: 0, w: 0 }, main: i === 0 };
      // a wing touching an earlier (bigger) rectangle along its ridge end: run the ridge into the bigger roof
      if (style !== 'flat') {
        for (const big of rects.slice(0, i)) {
          const overlapX = Math.min(r.x1, big.x1) - Math.max(r.x0, big.x0);
          const overlapZ = Math.min(r.z1, big.z1) - Math.max(r.z0, big.z0);
          const bigSpan = Math.min(big.x1 - big.x0, big.z1 - big.z0);
          const into = Math.min(span / 2, bigSpan / 2);
          if (ridge === 'z' && overlapX >= W) {
            if (big.z1 === r.z0) piece.ext.n = into;
            if (big.z0 === r.z1) piece.ext.s = into;
          }
          if (ridge === 'x' && overlapZ >= D) {
            if (big.x1 === r.x0) piece.ext.w = into;
            if (big.x0 === r.x1) piece.ext.e = into;
          }
        }
      }
      pieces.push(piece);
    });
  }
  return pieces;
}

/** Roof area in m² (plan area, for prices and tests). */
export const roofArea = (plan) => plan.reduce((s, p) => s + (p.x1 - p.x0) * (p.z1 - p.z0), 0);
