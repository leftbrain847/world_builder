// Geometry helpers for the lot model: wall segments, wall units, footprints, spots. Pure.
import { LOT } from './lot_config.js';

export const EPS = 1e-6;
export const SQRT2 = Math.SQRT2;

export class LotError extends Error {
  constructor(reason) { super(reason); this.name = 'LotError'; this.reason = reason; }
}

// ---------- catalog ----------
const EMPTY = [];
let defaultCatalog = EMPTY;
let fallbackCatalog = null;
const catalogCache = new WeakMap();
/**
 * Set the catalog the lot model uses when a call passes none (array, map object or Map of CatalogItem).
 * fallback: a second catalog that fills ids the first lacks (e.g. a stub while the real catalog grows).
 */
export function useCatalog(catalog, fallback = fallbackCatalog) {
  defaultCatalog = catalog || fallback || EMPTY;
  fallbackCatalog = fallback || null;
}
export function catalogMap(catalog = defaultCatalog) {
  const cat = catalog || defaultCatalog;
  if (catalogCache.has(cat)) return catalogCache.get(cat);
  let map;
  if (cat instanceof Map) map = cat;
  else if (Array.isArray(cat)) map = new Map(cat.map((i) => [i.id, i]));
  else if (Array.isArray(cat.items)) map = new Map(cat.items.map((i) => [i.id, i]));
  else map = new Map(Object.entries(cat));
  if (fallbackCatalog && cat !== fallbackCatalog) for (const [id, i] of catalogMap(fallbackCatalog)) if (!map.has(id)) map.set(id, i);
  catalogCache.set(cat, map);
  return map;
}
export function itemOf(id, catalog) {
  if (id && typeof id === 'object') return id;
  return catalogMap(catalog).get(id) || null;
}
export const tagsOf = (it) => new Set([...(it?.tags || []), it?.id].filter(Boolean));

// ---------- walls ----------
export const wallLen = (w) => Math.hypot(w.x1 - w.x0, w.z1 - w.z0);
export function wallDir(w) {
  const L = wallLen(w);
  return { dx: (w.x1 - w.x0) / L, dz: (w.z1 - w.z0) / L, L };
}
/** Side 'a' normal is (-dz, dx): for a wall drawn east it points south (+z). Side 'b' is the other one. */
export function sideNormal(w, side) {
  const { dx, dz } = wallDir(w);
  return side === 'a' ? { x: -dz, z: dx } : { x: dz, z: -dx };
}
/** Canonical order: start has the smaller x (then the smaller z). */
export function canonical(x0, z0, x1, z1) {
  if (x1 < x0 || (x1 === x0 && z1 < z0)) return [x1, z1, x0, z0];
  return [x0, z0, x1, z1];
}
/** null if ok, else the reason. Walls run between grid points: along x, along z or at 45 degrees. */
export function wallShapeError(x0, z0, x1, z1) {
  for (const v of [x0, z0, x1, z1]) if (!Number.isInteger(v)) return 'Walls snap to the grid';
  const dx = x1 - x0, dz = z1 - z0;
  if (dx === 0 && dz === 0) return 'Too short';
  if (dx !== 0 && dz !== 0 && Math.abs(dx) !== Math.abs(dz)) return 'Walls run straight or at 45 degrees';
  if (Math.hypot(dx, dz) > LOT.wall.maxLength + EPS) return 'Too long';
  return null;
}
/**
 * The unit steps of a straight grid segment, each a key into a level's unit map:
 *   h:x,z edge (x,z)-(x+1,z) · v:x,z edge (x,z)-(x,z+1) · d:x,z tile diagonal (x,z)-(x+1,z+1) · a:x,z tile diagonal (x+1,z)-(x,z+1)
 * Each unit also carries its position along the segment (s0..s1 metres from the canonical start).
 */
export function unitsOf(x0, z0, x1, z1) {
  [x0, z0, x1, z1] = canonical(x0, z0, x1, z1);
  const dx = Math.sign(x1 - x0), dz = Math.sign(z1 - z0);
  const n = Math.max(Math.abs(x1 - x0), Math.abs(z1 - z0));
  const step = dx && dz ? SQRT2 : 1;
  const out = [];
  for (let i = 0; i < n; i++) {
    const x = x0 + dx * i, z = z0 + dz * i;
    let key;
    if (dz === 0) key = `h:${x},${z}`;
    else if (dx === 0) key = `v:${x},${z}`;
    else if (dz > 0) key = `d:${x},${z}`;
    else key = `a:${x},${z - 1}`;
    out.push({ key, s0: i * step, s1: (i + 1) * step, x0: x, z0: z, x1: x + dx, z1: z + dz });
  }
  return out;
}
export const wallUnits = (w) => unitsOf(w.x0, w.z0, w.x1, w.z1);

/** Map unit key -> wall id for a level. */
export function unitMap(level) {
  const m = new Map();
  for (const w of level.walls) for (const u of wallUnits(w)) m.set(u.key, w.id);
  return m;
}

export function openingSpec(op) {
  return LOT.openings[op.item] || LOT.openings[op.kind === 'window' ? 'window_basic' : 'door_basic'];
}
/** [from, to] metres along the wall covered by an opening. */
export function openingSpan(op) {
  const s = openingSpec(op);
  return [op.at - s.width / 2, op.at + s.width / 2];
}

// ---------- segment math ----------
const cross = (ax, az, bx, bz) => ax * bz - az * bx;
/** Do segments AB and CD touch (endpoints included)? */
export function segTouch(ax, az, bx, bz, cx, cz, dx, dz) {
  const d1 = cross(dx - cx, dz - cz, ax - cx, az - cz);
  const d2 = cross(dx - cx, dz - cz, bx - cx, bz - cz);
  const d3 = cross(bx - ax, bz - az, cx - ax, cz - az);
  const d4 = cross(bx - ax, bz - az, dx - ax, dz - az);
  if (((d1 > EPS && d2 < -EPS) || (d1 < -EPS && d2 > EPS)) && ((d3 > EPS && d4 < -EPS) || (d3 < -EPS && d4 > EPS))) return true;
  const on = (px, pz, qx, qz, rx, rz) => Math.min(px, qx) - EPS <= rx && rx <= Math.max(px, qx) + EPS && Math.min(pz, qz) - EPS <= rz && rz <= Math.max(pz, qz) + EPS;
  if (Math.abs(d1) <= EPS && on(cx, cz, dx, dz, ax, az)) return true;
  if (Math.abs(d2) <= EPS && on(cx, cz, dx, dz, bx, bz)) return true;
  if (Math.abs(d3) <= EPS && on(ax, az, bx, bz, cx, cz)) return true;
  if (Math.abs(d4) <= EPS && on(ax, az, bx, bz, dx, dz)) return true;
  return false;
}
export function pointSegDist(px, pz, ax, az, bx, bz) {
  const vx = bx - ax, vz = bz - az, L2 = vx * vx + vz * vz;
  const t = L2 ? Math.max(0, Math.min(1, ((px - ax) * vx + (pz - az) * vz) / L2)) : 0;
  return Math.hypot(px - (ax + vx * t), pz - (az + vz * t));
}
/** Closest point on a wall to (px, pz): { s (metres along), dist, side ('a'|'b') }. */
export function projectOnWall(w, px, pz) {
  const { dx, dz, L } = wallDir(w);
  const s = Math.max(0, Math.min(L, (px - w.x0) * dx + (pz - w.z0) * dz));
  const qx = w.x0 + dx * s, qz = w.z0 + dz * s;
  const side = (-dz) * (px - qx) + dx * (pz - qz) >= 0 ? 'a' : 'b';
  return { s, dist: Math.hypot(px - qx, pz - qz), side, x: qx, z: qz };
}

/** Solid pieces of a wall (door spans removed; windows stay solid for walking). [{x0,z0,x1,z1}] */
export function solidPieces(w, openings) {
  const { dx, dz, L } = wallDir(w);
  const gaps = openings.filter((o) => o.wall === w.id && openingSpec(o).kind === 'door').map(openingSpan).sort((a, b) => a[0] - b[0]);
  const out = [];
  let s = 0;
  for (const [g0, g1] of gaps) {
    if (g0 > s + EPS) out.push([s, g0]);
    s = Math.max(s, g1);
  }
  if (s < L - EPS) out.push([s, L]);
  return out.map(([a, b]) => ({ x0: w.x0 + dx * a, z0: w.z0 + dz * a, x1: w.x0 + dx * b, z1: w.z0 + dz * b }));
}

// ---------- objects ----------
/** Footprint dims at a rotation. */
export function rotDims(item, rot = 0) {
  const [w, d] = item.footprint || [1, 1];
  return rot % 2 ? [d, w] : [w, d];
}
/** World rectangle of an object: x/z is the footprint's north-west (min) corner after rotation. */
export function footprintRect(item, obj) {
  const [W, D] = rotDims(item, obj.rot || 0);
  return { x0: obj.x, z0: obj.z, x1: obj.x + W, z1: obj.z + D, w: W, d: D };
}
/**
 * Item-local (rot-0) point to lot coordinates. Rotation follows three.js: rot r = rotation.y of r * 90 degrees,
 * so the front (+z at rot 0) faces +x at rot 1, -z at rot 2 and -x at rot 3.
 */
export function localToWorld(item, obj, lx, lz) {
  const [w, d] = item.footprint || [1, 1];
  const r = ((obj.rot || 0) % 4 + 4) % 4;
  const cx = lx - w / 2, cz = lz - d / 2;
  const c = [1, 0, -1, 0][r], s = [0, 1, 0, -1][r];
  const rx = cx * c + cz * s, rz = -cx * s + cz * c;
  const R = footprintRect(item, obj);
  return { x: (R.x0 + R.x1) / 2 + rx, z: (R.z0 + R.z1) / 2 + rz };
}
/** Facing (0..3, same convention as rot) of a local facing at a rotation. */
export const rotFace = (face, rot) => (((face || 0) + (rot || 0)) % 4 + 4) % 4;
/** Use spots in lot coordinates: [{ id, x, z, face }] */
export function spotsWorld(item, obj) {
  return (item.spots || []).map((s) => ({ id: s.id, ...localToWorld(item, obj, s.x, s.z), face: rotFace(s.face, obj.rot) }));
}
/** The rot-0 back edge (local z = 0) and front edge (local z = d) as lot-space segments. */
export function edgeOf(item, obj, which) {
  const [w, d] = item.footprint || [1, 1];
  const z = which === 'front' ? d : 0;
  const a = localToWorld(item, obj, 0, z), b = localToWorld(item, obj, w, z);
  return { x0: Math.round(a.x * 1e6) / 1e6, z0: Math.round(a.z * 1e6) / 1e6, x1: Math.round(b.x * 1e6) / 1e6, z1: Math.round(b.z * 1e6) / 1e6 };
}
export const listObjects = (objects) => (!objects ? [] : Array.isArray(objects) ? objects : Object.values(objects));
export const rectsOverlap = (a, b) => a.x0 < b.x1 - EPS && b.x0 < a.x1 - EPS && a.z0 < b.z1 - EPS && b.z0 < a.z1 - EPS;
export const tileKey = (x, z) => `${x},${z}`;
export const parseKey = (k) => k.split(',').map(Number);

/**
 * Which layer an object occupies: floor objects collide with each other; rugs, wall, surface and ceiling items only
 * within their layer. Catalog flags (wallMounted, onSurface, rug, ceiling: true) are read first; tags 'rug' and
 * 'ceiling' still work for catalogs that use tags.
 */
export function layerOf(item) {
  const tags = tagsOf(item);
  if (item.wallMounted) return 'wall';
  if (item.onSurface) return 'surface';
  if (item.rug || tags.has('rug')) return 'rug';
  if (item.ceiling || tags.has('ceiling')) return 'ceiling';
  return 'floor';
}
/** Can things stand on it? The catalog flag isSurface wins when set (true or false); else the 'surface' tag or category 'surfaces'. */
export const isSurface = (item) => (typeof item.isSurface === 'boolean' ? item.isSurface : tagsOf(item).has('surface') || item.category === 'surfaces');
