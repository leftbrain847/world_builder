// Placement rules for buyable objects: canPlace(lot, objects, item, x, z, rot, level) -> { ok, reason }.
import { LOT } from './lot_config.js';
import {
  EPS, itemOf, footprintRect, rotDims, unitMap, unitsOf, edgeOf, listObjects, rectsOverlap, layerOf, isSurface,
  tileKey, openingSpan, openingSpec, wallDir,
} from './lot_geom.js';
import { stairsTiles } from './lot_model.js';

const no = (reason) => ({ ok: false, reason });
const YES = { ok: true, reason: '' };

/** Wall units strictly inside a rectangle (would cut through the object). */
function unitsInside(units, R) {
  for (let z = R.z0; z < R.z1; z++) for (let x = R.x0; x < R.x1; x++) {
    if (units.has(`d:${x},${z}`) || units.has(`a:${x},${z}`)) return true;
    if (x > R.x0 && units.has(`v:${x},${z}`)) return true;
    if (z > R.z0 && units.has(`h:${x},${z}`)) return true;
  }
  return false;
}
const isInt = (v) => Math.abs(v - Math.round(v)) < EPS;

/** Is the whole segment covered by walls (and not by a door or window)? */
function edgeIsSolidWall(lv, units, seg) {
  const { x0, z0, x1, z1 } = seg;
  if (![x0, z0, x1, z1].every(isInt)) return false;
  const us = unitsOf(Math.round(x0), Math.round(z0), Math.round(x1), Math.round(z1));
  for (const u of us) {
    const id = units.get(u.key);
    if (!id) return false;
    const w = lv.walls.find((w) => w.id === id);
    const { dx, dz } = wallDir(w);
    const a = (u.x0 - w.x0) * dx + (u.z0 - w.z0) * dz, b = (u.x1 - w.x0) * dx + (u.z1 - w.z0) * dz;
    const lo = Math.min(a, b), hi = Math.max(a, b);
    for (const o of lv.openings) {
      if (o.wall !== id) continue;
      const [c, d] = openingSpan(o);
      if (c < hi - EPS && lo < d - EPS) return false;
    }
  }
  return true;
}
/** Is any part of the segment a wall? */
function edgeTouchesWall(units, seg) {
  const { x0, z0, x1, z1 } = seg;
  if (![x0, z0, x1, z1].every(isInt)) return false;
  return unitsOf(Math.round(x0), Math.round(z0), Math.round(x1), Math.round(z1)).some((u) => units.has(u.key));
}

/** Tiles next to every door on a level (both sides) that floor objects must leave clear. */
export function doorTiles(lot, level) {
  const lv = lot.levels[level];
  const set = new Set();
  for (const o of lv?.openings || []) {
    if (openingSpec(o).kind !== 'door') continue;
    const w = lv.walls.find((w) => w.id === o.wall);
    if (!w) continue;
    const { dx, dz } = wallDir(w);
    if (dx && dz) {
      const [a, b] = openingSpan(o);
      for (const s of [a + 0.05, (a + b) / 2, b - 0.05]) {
        const px = w.x0 + dx * s, pz = w.z0 + dz * s;
        for (const [ox, oz] of [[-dz, dx], [dz, -dx]]) set.add(tileKey(Math.floor(px + ox * 0.4), Math.floor(pz + oz * 0.4)));
      }
      continue;
    }
    const [a, b] = openingSpan(o);
    for (let s = Math.floor(a); s < b - EPS; s++) {
      if (s + 1 <= a + EPS) continue;
      const px = w.x0 + dx * (s + 0.5), pz = w.z0 + dz * (s + 0.5);
      set.add(tileKey(Math.floor(px - dz * 0.5), Math.floor(pz + dx * 0.5)));
      set.add(tileKey(Math.floor(px + dz * 0.5), Math.floor(pz - dx * 0.5)));
    }
  }
  return set;
}

/**
 * canPlace(lot, objects, item, x, z, rot, level, opts?) -> { ok, reason }
 *   item: CatalogItem or id. objects: ObjectInstance[] or world.objects. x/z: footprint's north-west corner after
 *   rotation. opts: { catalog, ignore: objectId (the one being moved) }
 * Rules: on the lot; upstairs needs floor (and not the stairwell); no wall through the footprint; no overlap within
 * its layer (floor / rug / wall / surface / ceiling); floor objects keep stairs, trees and door tiles clear;
 * wall-mounted items need a solid wall along their back; on-surface items need a free surface under every tile;
 * things you use from the front may not face straight into a wall.
 */
export function canPlace(lot, objects, item, x, z, rot = 0, level = 0, opts = {}) {
  const it = itemOf(item, opts.catalog);
  if (!it) return no('Unknown item');
  const obj = { x, z, rot };
  const R = footprintRect(it, obj);
  if (R.x0 < -EPS || R.z0 < -EPS || R.x1 > lot.w + EPS || R.z1 > lot.d + EPS) return no('Keep it on the lot');
  if (level >= (lot.levels?.length || 1) && level > 0) return no('Build a floor up here first');
  const lv = lot.levels[level] || { walls: [], openings: [], floors: {}, stairs: [] };
  const tiles = [];
  for (let zz = Math.floor(R.z0); zz < R.z1 - EPS; zz++) for (let xx = Math.floor(R.x0); xx < R.x1 - EPS; xx++) tiles.push(tileKey(xx, zz));
  if (level > 0 && tiles.some((k) => !lv.floors[k])) return no('There is no floor here');
  const layer = layerOf(it);
  const stairs = stairsTiles(lot, level);
  if (layer === 'floor' || layer === 'rug') if (tiles.some((k) => stairs.has(k))) return no('The stairs are in the way');
  const units = unitMap(lv);
  if (isInt(R.x0) && isInt(R.z0) && unitsInside(units, R)) return no('A wall is in the way');
  if (!isInt(R.x0) || !isInt(R.z0)) {
    // off-grid placement: test the walls against the rectangle's interior directly
    for (const w of lv.walls) {
      const n = 8;
      for (let i = 1; i < n; i++) {
        const px = w.x0 + (w.x1 - w.x0) * i / n, pz = w.z0 + (w.z1 - w.z0) * i / n;
        if (px > R.x0 + EPS && px < R.x1 - EPS && pz > R.z0 + EPS && pz < R.z1 - EPS) return no('A wall is in the way');
      }
    }
  }
  // other objects in the same layer
  const others = listObjects(objects).filter((o) => o.id !== opts.ignore && (o.level || 0) === level && (!o.lot || !lot.id || o.lot === lot.id));
  const surfaces = [];
  for (const o of others) {
    const oi = itemOf(o.item, opts.catalog);
    if (!oi) continue;
    const OR = footprintRect(oi, o);
    const ol = layerOf(oi);
    if (ol === 'floor' && isSurface(oi)) surfaces.push(OR);
    if (ol !== layer) continue;
    if (rectsOverlap(R, OR)) return no(layer === 'surface' ? 'Something is already on that surface' : 'Something is in the way');
  }
  if (layer === 'floor') {
    for (const p of lot.landscape || []) {
      if (level !== 0) break;
      if (p.x > R.x0 - 0.3 && p.x < R.x1 + 0.3 && p.z > R.z0 - 0.3 && p.z < R.z1 + 0.3) return no('A plant is in the way');
    }
    if (LOT.keepDoorsClear) {
      const doors = doorTiles(lot, level);
      if (tiles.some((k) => doors.has(k))) return no('Keep doorways clear');
    }
  }
  if (it.wallMounted) {
    if (!edgeIsSolidWall(lv, units, edgeOf(it, obj, 'back'))) return no('Needs a wall behind it');
  }
  if (it.onSurface) {
    for (const k of tiles) {
      const [tx, tz] = k.split(',').map(Number);
      const cell = { x0: tx, z0: tz, x1: tx + 1, z1: tz + 1 };
      if (!surfaces.some((S) => rectsOverlap(S, cell))) return no('Needs a table or counter under it');
    }
  }
  const [, d] = it.footprint || [1, 1];
  const usesFront = (it.spots || []).some((s) => s.z > d + EPS);
  if (usesFront && layer === 'floor' && edgeTouchesWall(units, edgeOf(it, obj, 'front'))) return no('It faces a wall');
  return YES;
}

export { rotDims };
