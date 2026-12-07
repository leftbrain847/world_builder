// Walking: a 0.5 m grid per level that honours walls (doors are gaps, windows are solid), objects, stairs, trees and
// fences, and A* paths on it with 8-way moves that never cut a corner.
import { LOT } from './lot_config.js';
import {
  EPS, itemOf, footprintRect, listObjects, layerOf, solidPieces, segTouch, pointSegDist, tileKey, spotsWorld,
} from './lot_geom.js';
import { stairsRect, stairsEnds } from './lot_model.js';

// direction order: E, W, S, N, SE, SW, NE, NW (bit i of moves[cell])
export const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]];

/**
 * walkGrid(lot, objects, level, opts?) -> { level, res, nx, nz, blocked: Uint8Array, moves: Uint8Array, segs }
 *   blocked[i] = 1 for a cell nobody can stand in; moves[i] bit k = the move DIRS[k] out of cell i is allowed.
 *   opts: { catalog, ignore: Set of object ids that do not block (e.g. the one being used) }
 */
export function walkGrid(lot, objects, level = 0, opts = {}) {
  const res = LOT.walk.res;
  const nx = Math.round(lot.w / res), nz = Math.round(lot.d / res);
  const blocked = new Uint8Array(nx * nz);
  const lv = lot.levels[level] || { walls: [], openings: [], floors: {}, stairs: [] };
  const cx = (i) => (i + 0.5) * res;
  // upstairs you can only stand on floor
  if (level > 0) {
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) if (!lv.floors[tileKey(Math.floor(cx(i)), Math.floor(cx(j)))]) blocked[j * nx + i] = 1;
  }
  const markRect = (R, pad = 0) => {
    const i0 = Math.max(0, Math.floor((R.x0 - pad) / res)), i1 = Math.min(nx - 1, Math.ceil((R.x1 + pad) / res) - 1);
    const j0 = Math.max(0, Math.floor((R.z0 - pad) / res)), j1 = Math.min(nz - 1, Math.ceil((R.z1 + pad) / res) - 1);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const x = cx(i), z = cx(j);
      if (x > R.x0 - pad && x < R.x1 + pad && z > R.z0 - pad && z < R.z1 + pad) blocked[j * nx + i] = 1;
    }
  };
  // objects
  for (const o of listObjects(objects)) {
    if ((o.level || 0) !== level || (o.lot && lot.id && o.lot !== lot.id) || opts.ignore?.has(o.id)) continue;
    const it = itemOf(o.item, opts.catalog);
    if (!it || layerOf(it) !== 'floor') continue;
    markRect(footprintRect(it, o));
  }
  // stairs here and the stairwell from below
  for (const st of lv.stairs || []) markRect(stairsRect(st));
  for (const st of lot.levels[level - 1]?.stairs || []) markRect(stairsRect(st));
  // trees, shrubs, hedges (ground only)
  if (level === 0) for (const p of lot.landscape || []) markRect({ x0: p.x - 0.2 * (p.s || 1), z0: p.z - 0.2 * (p.s || 1), x1: p.x + 0.2 * (p.s || 1), z1: p.z + 0.2 * (p.s || 1) });
  // solid segments: walls without door gaps, plus fences on the ground
  const segs = [];
  for (const w of lv.walls) segs.push(...solidPieces(w, lv.openings));
  if (level === 0) for (const f of lot.fences || []) segs.push({ x0: f.x0, z0: f.z0, x1: f.x1, z1: f.z1 });
  // bucket segments by tile for quick lookups
  const bucket = new Map();
  for (const s of segs) {
    for (let z = Math.floor(Math.min(s.z0, s.z1)) - 1; z <= Math.floor(Math.max(s.z0, s.z1)); z++)
      for (let x = Math.floor(Math.min(s.x0, s.x1)) - 1; x <= Math.floor(Math.max(s.x0, s.x1)); x++) {
        const k = tileKey(x, z);
        if (!bucket.has(k)) bucket.set(k, []);
        bucket.get(k).push(s);
      }
  }
  const near = (x, z) => bucket.get(tileKey(Math.floor(x), Math.floor(z))) || [];
  // cells too close to a solid wall (diagonal walls run through cell centres)
  const clear = LOT.walk.wallClear;
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const x = cx(i), z = cx(j);
    for (const s of near(x, z)) if (pointSegDist(x, z, s.x0, s.z0, s.x1, s.z1) < clear) { blocked[j * nx + i] = 1; break; }
  }
  const crosses = (ax, az, bx, bz) => {
    const seen = new Set();
    for (const k of [tileKey(Math.floor(ax), Math.floor(az)), tileKey(Math.floor(bx), Math.floor(bz))]) {
      for (const s of bucket.get(k) || []) {
        if (seen.has(s)) continue;
        seen.add(s);
        if (segTouch(ax, az, bx, bz, s.x0, s.z0, s.x1, s.z1)) return true;
      }
    }
    return false;
  };
  const moves = new Uint8Array(nx * nz);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const c = j * nx + i;
    let m = 0;
    for (let k = 0; k < 4; k++) {
      const [di, dj] = DIRS[k];
      const ni = i + di, nj = j + dj;
      if (ni < 0 || nj < 0 || ni >= nx || nj >= nz) continue;
      if (!crosses(cx(i), cx(j), cx(ni), cx(nj))) m |= 1 << k;
    }
    moves[c] = m;
  }
  // diagonals: both side cells free and reachable from here and from the target (no corner cutting)
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const c = j * nx + i;
    for (let k = 4; k < 8; k++) {
      const [di, dj] = DIRS[k];
      const ni = i + di, nj = j + dj;
      if (ni < 0 || nj < 0 || ni >= nx || nj >= nz) continue;
      const kx = di > 0 ? 0 : 1, kz = dj > 0 ? 2 : 3; // E/W and S/N bits
      const a = j * nx + ni, b = nj * nx + i; // the two side cells
      const t = nj * nx + ni;
      if (blocked[a] || blocked[b]) continue;
      if (!(moves[c] & (1 << kx)) || !(moves[c] & (1 << kz))) continue;
      // from side cells into the target
      if (!(moves[a] & (1 << kz)) || !(moves[b] & (1 << kx))) continue;
      if (blocked[t]) continue;
      moves[c] |= 1 << k;
    }
  }
  return { level, res, nx, nz, blocked, moves, segs, crosses };
}

export const cellOf = (grid, x, z) => [Math.min(grid.nx - 1, Math.max(0, Math.floor(x / grid.res))), Math.min(grid.nz - 1, Math.max(0, Math.floor(z / grid.res)))];
const centre = (grid, i, j) => ({ x: (i + 0.5) * grid.res, z: (j + 0.5) * grid.res });

// binary heap keyed by f
class Heap {
  constructor() { this.a = []; this.f = []; }
  get size() { return this.a.length; }
  push(v, f) {
    const a = this.a, F = this.f;
    a.push(v); F.push(f);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (F[p] <= f) break;
      a[i] = a[p]; F[i] = F[p]; i = p;
    }
    a[i] = v; F[i] = f;
  }
  pop() {
    const a = this.a, F = this.f;
    const top = a[0];
    const v = a.pop(), f = F.pop();
    if (a.length) {
      let i = 0;
      const n = a.length;
      for (;;) {
        let l = 2 * i + 1, r = l + 1, m = i, mf = f;
        if (l < n && F[l] < mf) { m = l; mf = F[l]; }
        if (r < n && F[r] < mf) { m = r; mf = F[r]; }
        if (m === i) break;
        a[i] = a[m]; F[i] = F[m]; i = m;
      }
      a[i] = v; F[i] = f;
    }
    return top;
  }
}

/** Free cells near a blocked target, nearest first, that see the target without a wall in between. */
function goalCells(grid, to) {
  const [ti, tj] = cellOf(grid, to.x, to.z);
  if (!grid.blocked[tj * grid.nx + ti]) return [tj * grid.nx + ti];
  const R = LOT.walk.goalSearch;
  const out = [];
  for (let dj = -R; dj <= R; dj++) for (let di = -R; di <= R; di++) {
    const i = ti + di, j = tj + dj;
    if (i < 0 || j < 0 || i >= grid.nx || j >= grid.nz || grid.blocked[j * grid.nx + i]) continue;
    const c = centre(grid, i, j);
    if (grid.crosses(c.x, c.z, to.x, to.z)) continue;
    out.push({ c: j * grid.nx + i, d: Math.hypot(c.x - to.x, c.z - to.z) });
  }
  out.sort((a, b) => a.d - b.d || a.c - b.c);
  return out.map((o) => o.c);
}

/**
 * findPath(grid, from, to) -> [{x, z}] waypoints in metres (start first, straight runs merged), or [] if no way.
 * If `to` is inside an object (a chair, a bed) the path ends on the nearest free cell that can see it.
 * The start cell may be blocked (standing at an object); the path leaves it.
 */
export function findPath(grid, from, to) {
  const { nx, nz, blocked, moves } = grid;
  // standing inside an object (a bed, a chair): leave from the nearest free cell that can see where we are
  let [si, sj] = cellOf(grid, from.x, from.z);
  if (blocked[sj * nx + si]) {
    const out = goalCells(grid, from);
    if (!out.length) return [];
    si = out[0] % nx; sj = (out[0] - si) / nx;
  }
  const start = sj * nx + si;
  const targetFree = !blocked[cellOf(grid, to.x, to.z)[1] * nx + cellOf(grid, to.x, to.z)[0]];
  const goals = goalCells(grid, to);
  if (!goals.length) return [];
  const goalSet = new Set(goals);
  const [gi, gj] = cellOf(grid, to.x, to.z);
  const h = (i, j) => { const dx = Math.abs(i - gi), dz = Math.abs(j - gj); return (dx + dz + (Math.SQRT2 - 2) * Math.min(dx, dz)); };
  const g = new Float32Array(nx * nz).fill(Infinity);
  const came = new Int32Array(nx * nz).fill(-1);
  const closed = new Uint8Array(nx * nz);
  const heap = new Heap();
  g[start] = 0;
  heap.push(start, h(si, sj));
  let found = -1;
  while (heap.size) {
    const c = heap.pop();
    if (closed[c]) continue;
    closed[c] = 1;
    if (goalSet.has(c)) { found = c; break; }
    const i = c % nx, j = (c - i) / nx;
    const m = moves[c];
    for (let k = 0; k < 8; k++) {
      if (!(m & (1 << k))) continue;
      const ni = i + DIRS[k][0], nj = j + DIRS[k][1];
      const n = nj * nx + ni;
      if (closed[n] || (blocked[n] && !goalSet.has(n))) continue;
      const ng = g[c] + (k < 4 ? 1 : Math.SQRT2);
      if (ng < g[n] - 1e-9) { g[n] = ng; came[n] = c; heap.push(n, ng + h(ni, nj)); }
    }
  }
  if (found < 0) return [];
  const cells = [];
  for (let c = found; c !== -1; c = came[c]) cells.push(c);
  cells.reverse();
  const pts = cells.map((c) => centre(grid, c % nx, (c - (c % nx)) / nx));
  if (blocked[start] === 0 && !blocked[cellOf(grid, from.x, from.z)[1] * nx + cellOf(grid, from.x, from.z)[0]]) pts[0] = { x: from.x, z: from.z };
  else pts.unshift({ x: from.x, z: from.z });
  if (targetFree) pts[pts.length - 1] = { x: to.x, z: to.z };
  return simplify(pts);
}

/** Drop the middle of straight runs (same direction). */
function simplify(pts) {
  if (pts.length <= 2) return pts;
  const out = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const a = out[out.length - 1], b = pts[i], c = pts[i + 1];
    const d1x = b.x - a.x, d1z = b.z - a.z, d2x = c.x - b.x, d2z = c.z - b.z;
    if (Math.abs(d1x * d2z - d1z * d2x) > EPS) out.push(b);
  }
  out.push(pts[pts.length - 1]);
  return out;
}

export const pathLength = (pts) => pts.reduce((s, p, i) => (i ? s + Math.hypot(p.x - pts[i - 1].x, p.z - pts[i - 1].z) : 0), 0);

/**
 * createNav(lot, objects, opts?) -> { grid(level), route(from, to) }
 * route works across levels through stairs: from/to are { x, z, level }; returns [{ x, z, level, stairs? }] or [].
 * Points with stairs: true are on the stairs (the renderer lifts them along the flight).
 */
export function createNav(lot, objects, opts = {}) {
  const grids = new Map();
  const grid = (level) => {
    if (!grids.has(level)) grids.set(level, walkGrid(lot, objects, level, opts));
    return grids.get(level);
  };
  const tag = (pts, level) => pts.map((p) => ({ x: p.x, z: p.z, level }));
  function route(from, to) {
    const la = from.level || 0, lb = to.level || 0;
    if (la === lb) return tag(findPath(grid(la), from, to), la);
    // one flight at a time (two levels max): pick the stairs that give the shortest total
    const lo = Math.min(la, lb);
    let best = null;
    for (const st of lot.levels[lo]?.stairs || []) {
      const e = stairsEnds(st);
      const up = la < lb;
      const p1 = findPath(grid(la), from, up ? e.bottom : e.top);
      const p2 = findPath(grid(lb), up ? e.top : e.bottom, to);
      if (!p1.length || !p2.length) continue;
      const flight = up ? [{ ...e.bottomStep, level: la, stairs: true }, { ...e.topStep, level: lb, stairs: true }]
        : [{ ...e.topStep, level: la, stairs: true }, { ...e.bottomStep, level: lb, stairs: true }];
      const total = pathLength(p1) + pathLength(p2) + LOT.stairs[st.item].length;
      if (!best || total < best.total) best = { total, pts: [...tag(p1, la), ...flight, ...tag(p2, lb)] };
    }
    return best ? best.pts : [];
  }
  return { grid, route };
}

/** Can a neighbor at `from` reach at least one use spot of every object? Returns the objects that fail. */
export function unreachableObjects(lot, objects, from, opts = {}) {
  const nav = createNav(lot, objects, opts);
  const bad = [];
  for (const o of listObjects(objects)) {
    const it = itemOf(o.item, opts.catalog);
    if (!it || !(it.spots || []).length) continue;
    const spots = spotsWorld(it, o);
    const ok = spots.some((s) => nav.route(from, { x: s.x, z: s.z, level: o.level || 0 }).length > 0);
    if (!ok) bad.push(o);
  }
  return bad;
}
