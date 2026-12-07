// Rooms: enclosed regions found by flood fill. Each tile is split into four triangles (N, E, S, W) by its diagonals so
// 45-degree walls bound rooms exactly. A region touching the lot edge is outdoors; every other region is a room.
import { LOT } from './lot_config.js';
import { unitMap, tileKey, itemOf, listObjects, footprintRect, tagsOf, EPS } from './lot_geom.js';

const N = 0, E = 1, S = 2, W = 3;
const OUT = -1;

/** Triangle of a point inside its tile. */
export function triOf(x, z) {
  const tx = Math.floor(x), tz = Math.floor(z);
  const u = x - tx, v = z - tz;
  const t = v < u ? (v < 1 - u ? N : E) : (v < 1 - u ? W : S);
  return { tx, tz, t };
}

/** Region labels for every triangle of a level: { label: Int32Array(w*d*4), rooms: [{ id, tris }], w, d } */
export function regions(lot, level) {
  const lv = lot.levels[level];
  const { w, d } = lot;
  const label = new Int32Array(w * d * 4).fill(-2);
  const units = lv ? unitMap(lv) : new Map();
  const idx = (x, z, t) => (z * w + x) * 4 + t;
  // neighbours of a triangle, honoring walls; OUT for off-lot
  const nbrs = (x, z, t, out) => {
    out.length = 0;
    const main = units.has(`d:${x},${z}`), anti = units.has(`a:${x},${z}`);
    // inside the tile: N-E share NE-C (cut by anti), E-S share SE-C (main), S-W share SW-C (anti), W-N share NW-C (main)
    if (t === N) { if (!anti) out.push(idx(x, z, E)); if (!main) out.push(idx(x, z, W)); }
    if (t === E) { if (!anti) out.push(idx(x, z, N)); if (!main) out.push(idx(x, z, S)); }
    if (t === S) { if (!main) out.push(idx(x, z, E)); if (!anti) out.push(idx(x, z, W)); }
    if (t === W) { if (!main) out.push(idx(x, z, N)); if (!anti) out.push(idx(x, z, S)); }
    // across the tile edge
    if (t === N && !units.has(`h:${x},${z}`)) out.push(z > 0 ? idx(x, z - 1, S) : OUT);
    if (t === S && !units.has(`h:${x},${z + 1}`)) out.push(z < d - 1 ? idx(x, z + 1, N) : OUT);
    if (t === W && !units.has(`v:${x},${z}`)) out.push(x > 0 ? idx(x - 1, z, E) : OUT);
    if (t === E && !units.has(`v:${x + 1},${z}`)) out.push(x < w - 1 ? idx(x + 1, z, W) : OUT);
    return out;
  };
  const rooms = [];
  const stack = [];
  const nb = [];
  for (let start = 0; start < label.length; start++) {
    if (label[start] !== -2) continue;
    const comp = [];
    let outdoors = false;
    label[start] = -3;
    stack.push(start);
    while (stack.length) {
      const i = stack.pop();
      comp.push(i);
      const t = i & 3, tile = i >> 2, x = tile % w, z = (tile - x) / w;
      for (const j of nbrs(x, z, t, nb)) {
        if (j === OUT) { outdoors = true; continue; }
        if (label[j] === -2) { label[j] = -3; stack.push(j); }
      }
    }
    const id = outdoors ? OUT : rooms.length;
    for (const i of comp) label[i] = id;
    if (!outdoors) rooms.push({ index: id, tris: comp });
  }
  return { label, rooms, w, d };
}

/** Room index at a point (lot coords) or -1 outdoors / off-lot. */
export function regionAt(reg, x, z) {
  if (x < 0 || z < 0 || x >= reg.w || z >= reg.d) return OUT;
  const { tx, tz, t } = triOf(x, z);
  return reg.label[(tz * reg.w + tx) * 4 + t];
}

/**
 * rooms(lot, level, objects?, catalog?) -> [{ id, tiles: ['x,z'], area, kind, kinds, bounds }]
 * A tile belongs to a room when at least half of it (2 of 4 triangles) does. kind is guessed from the objects inside
 * (LOT.roomRules), 'closet' for a small empty room, else 'room'.
 */
export function rooms(lot, level, objects = null, catalog) {
  const reg = regions(lot, level);
  const out = reg.rooms.map((r) => {
    const count = new Map();
    for (const i of r.tris) { const tile = i >> 2; count.set(tile, (count.get(tile) || 0) + 1); }
    const tiles = [];
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (const [tile, c] of count) {
      if (c < 2) continue;
      const x = tile % reg.w, z = (tile - x) / reg.w;
      tiles.push(tileKey(x, z));
      x0 = Math.min(x0, x); z0 = Math.min(z0, z); x1 = Math.max(x1, x + 1); z1 = Math.max(z1, z + 1);
    }
    return { id: `r${level}_${r.index}`, index: r.index, tiles, area: r.tris.length / 4, kind: 'room', kinds: [], bounds: { x0, z0, x1, z1 } };
  });
  if (objects) {
    const objs = listObjects(objects).filter((o) => (o.level || 0) === level && (!o.lot || o.lot === lot.id));
    for (const room of out) {
      const found = new Set();
      for (const o of objs) {
        const it = itemOf(o.item, catalog);
        if (!it) continue;
        const R = footprintRect(it, o);
        const idx = regionAt(reg, (R.x0 + R.x1) / 2, (R.z0 + R.z1) / 2);
        if (idx === room.index) for (const t of tagsOf(it)) found.add(t);
      }
      room.kinds = LOT.roomRules.filter((r) => r.any.some((t) => found.has(t))).map((r) => r.kind);
      room.kind = room.kinds[0] || (room.area <= LOT.closetMaxArea + EPS ? 'closet' : 'room');
    }
  } else {
    for (const room of out) room.kind = room.area <= LOT.closetMaxArea + EPS ? 'closet' : 'room';
  }
  return out;
}

/** The room containing a point, or null when outdoors. */
export function roomAt(lot, level, x, z, objects = null, catalog) {
  const reg = regions(lot, level);
  const i = regionAt(reg, x, z);
  if (i < 0) return null;
  return rooms(lot, level, objects, catalog).find((r) => r.index === i) || null;
}

/**
 * For every wall on a level: does each side face a room? { [wallId]: { a: roomIndex|-1, b: roomIndex|-1 } }
 * Sampled a quarter metre off the wall's midpoint. Walls are split at junctions, so each side faces one region.
 */
export function wallSides(lot, level, reg = regions(lot, level)) {
  const lv = lot.levels[level];
  const out = {};
  for (const w of lv?.walls || []) {
    const L = Math.hypot(w.x1 - w.x0, w.z1 - w.z0);
    const dx = (w.x1 - w.x0) / L, dz = (w.z1 - w.z0) / L;
    // sample at the midpoint of the first unit (always inside the wall's span, never on a junction)
    const step = dx && dz ? Math.SQRT2 : 1;
    const mx = w.x0 + dx * step * 0.5, mz = w.z0 + dz * step * 0.5;
    const off = 0.25;
    out[w.id] = { a: regionAt(reg, mx - dz * off, mz + dx * off), b: regionAt(reg, mx + dz * off, mz - dx * off) };
  }
  return out;
}

/** Wall sides facing a room: [{ wall, side }] (for "paint the whole room"). */
export function roomWallSides(lot, level, roomIndex) {
  const sides = wallSides(lot, level);
  const out = [];
  for (const [wall, s] of Object.entries(sides)) {
    if (s.a === roomIndex) out.push({ wall, side: 'a' });
    if (s.b === roomIndex) out.push({ wall, side: 'b' });
  }
  return out;
}
