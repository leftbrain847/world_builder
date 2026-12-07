// The lot model: walls, openings, floors, stairs, roof. Every edit is PURE: it returns a new Lot and never mutates the
// one it was given, so undo/redo is "keep the previous Lot" (see src/ui/build.js). Invalid edits throw LotError
// (reason is a short player-facing sentence); the matching check*() returns { ok, reason } without throwing.
import { LOT } from './lot_config.js';

const knownMat = (kind, id) => !LOT.materials[kind] || LOT.materials[kind].includes(id);
import {
  EPS, LotError, canonical, wallShapeError, unitsOf, wallUnits, unitMap, wallLen, wallDir, openingSpec, openingSpan,
  tileKey, itemOf, footprintRect, localToWorld as localToWorldPure,
} from './lot_geom.js';

const clone = (o) => (typeof structuredClone === 'function' ? structuredClone(o) : JSON.parse(JSON.stringify(o)));
const emptyLevel = () => ({ walls: [], openings: [], floors: {}, stairs: [] });

export function emptyLot({ id = 'lot1', w = 30, d = 20, name = 'Empty lot', price } = {}) {
  return {
    id, name, w, d,
    price: price ?? w * d * LOT.costs.landPerTile,
    value: 0,
    levels: [emptyLevel()],
    roof: { style: LOT.roof.defaultStyle, color: LOT.roof.defaultColor },
    terrain: { grass: '#6b8a4e' },
    fences: [],
    landscape: [],
    front: LOT.front,
    nextId: 1,
  };
}

/** Make sure a lot (maybe from an older save) has every field; returns a new lot. */
export function normalizeLot(lot) {
  const l = clone(lot);
  l.levels = l.levels?.length ? l.levels : [emptyLevel()];
  for (const lv of l.levels) { lv.walls ||= []; lv.openings ||= []; lv.floors ||= {}; lv.stairs ||= []; }
  l.roof ||= { style: LOT.roof.defaultStyle, color: LOT.roof.defaultColor };
  l.terrain ||= { grass: '#6b8a4e' };
  l.fences ||= []; l.landscape ||= []; l.front ||= LOT.front;
  l.nextId ||= 1 + Math.max(0, ...l.levels.flatMap((lv) => [...lv.walls, ...lv.openings, ...lv.stairs].map((o) => +String(o.id).replace(/\D/g, '') || 0)));
  return l;
}

const newId = (lot, prefix) => `${prefix}${lot.nextId++}`;
function levelOf(lot, level, create = false) {
  if (level < 0 || level >= LOT.maxLevels) throw new LotError('No such floor');
  while (create && lot.levels.length <= level) lot.levels.push(emptyLevel());
  const lv = lot.levels[level];
  if (!lv) throw new LotError('Nothing built on that floor yet');
  return lv;
}
const inLot = (lot, x, z) => x >= -EPS && z >= -EPS && x <= lot.w + EPS && z <= lot.d + EPS;

// ---------------------------------------------------------------- support (upper floors)
/** Tiles that are inside a room on the level below (upper floors and walls must stand on them). */
export function supportTiles(lot, level, roomsFn) {
  if (level === 0) return null; // the ground supports everything
  const below = roomsFn(lot, level - 1);
  const set = new Set();
  for (const r of below) for (const k of r.tiles) set.add(k);
  if (LOT.upperOverhang > 0) {
    for (const k of [...set]) {
      const [x, z] = k.split(',').map(Number);
      for (let dz = -LOT.upperOverhang; dz <= LOT.upperOverhang; dz++)
        for (let dx = -LOT.upperOverhang; dx <= LOT.upperOverhang; dx++) set.add(tileKey(x + dx, z + dz));
    }
  }
  return set;
}
// rooms is injected to avoid a circular import (rooms.js imports nothing from here)
let roomsImpl = null;
export function _setRoomsImpl(fn) { roomsImpl = fn; }

/** Tiles touching a unit (both sides), for upper-wall support. */
function unitTiles(key) {
  const [kind, rest] = key.split(':');
  const [x, z] = rest.split(',').map(Number);
  if (kind === 'h') return [tileKey(x, z - 1), tileKey(x, z)];
  if (kind === 'v') return [tileKey(x - 1, z), tileKey(x, z)];
  return [tileKey(x, z)];
}

// ---------------------------------------------------------------- walls
/** Plan a wall without building it: { ok, reason, units (new unit count), length (new metres) } */
export function checkWall(lot, level, x0, z0, x1, z1) {
  const bad = wallShapeError(x0, z0, x1, z1);
  if (bad) return { ok: false, reason: bad, units: 0, length: 0 };
  if (!inLot(lot, x0, z0) || !inLot(lot, x1, z1)) return { ok: false, reason: 'Walls must stay on the lot', units: 0, length: 0 };
  if (level >= LOT.maxLevels) return { ok: false, reason: 'No such floor', units: 0, length: 0 };
  const lv = lot.levels[level] || emptyLevel();
  const have = unitMap(lv);
  const units = unitsOf(x0, z0, x1, z1);
  const fresh = units.filter((u) => !have.has(u.key));
  if (!fresh.length) return { ok: false, reason: 'There is already a wall there', units: 0, length: 0 };
  // a diagonal may not cross the other diagonal of the same tile
  for (const u of fresh) {
    const [k, rest] = u.key.split(':');
    if (k === 'd' && have.has(`a:${rest}`)) return { ok: false, reason: 'Walls cannot cross', units: 0, length: 0 };
    if (k === 'a' && have.has(`d:${rest}`)) return { ok: false, reason: 'Walls cannot cross', units: 0, length: 0 };
  }
  if (level > 0 && roomsImpl) {
    const sup = supportTiles(lot, level, roomsImpl);
    const floors = lv.floors || {};
    for (const u of fresh) {
      const ok = unitTiles(u.key).some((t) => sup.has(t) || floors[t]);
      if (!ok) return { ok: false, reason: 'Upstairs walls need a room or floor below them', units: 0, length: 0 };
    }
  }
  const stairsHit = stairsUnits(lot, level);
  for (const u of fresh) if (stairsHit.has(u.key)) return { ok: false, reason: 'The stairs are in the way', units: 0, length: 0 };
  const length = fresh.reduce((s, u) => s + (u.s1 - u.s0), 0);
  return { ok: true, reason: '', units: fresh.length, length };
}

/** Add a wall from grid point (x0,z0) to (x1,z1). Overlaps with existing walls are skipped. */
export function addWall(lot, level, x0, z0, x1, z1, opts = {}) {
  const chk = checkWall(lot, level, x0, z0, x1, z1);
  if (!chk.ok) throw new LotError(chk.reason);
  const l = clone(lot);
  const lv = levelOf(l, level, true);
  const have = unitMap(lv);
  // split the new segment into runs of units not already walled
  const units = unitsOf(x0, z0, x1, z1);
  let run = null;
  const runs = [];
  for (const u of units) {
    if (have.has(u.key)) { run = null; continue; }
    if (!run) { run = { x0: u.x0, z0: u.z0, x1: u.x1, z1: u.z1 }; runs.push(run); } else { run.x1 = u.x1; run.z1 = u.z1; }
  }
  for (const r of runs) {
    const [a, b, c, d] = canonical(r.x0, r.z0, r.x1, r.z1);
    lv.walls.push({
      id: newId(l, 'w'), x0: a, z0: b, x1: c, z1: d,
      height: opts.height ?? LOT.wall.height,
      inside: opts.inside ?? LOT.wall.defaultInside,
      outside: opts.outside ?? LOT.wall.defaultOutside,
    });
  }
  normalizeWalls(l, lv);
  return l;
}

/** Four walls around a rectangle of tiles (corners are grid points). */
export function addRoomWalls(lot, level, x0, z0, x1, z1, opts = {}) {
  [x0, x1] = [Math.min(x0, x1), Math.max(x0, x1)];
  [z0, z1] = [Math.min(z0, z1), Math.max(z0, z1)];
  if (x1 - x0 < 1 || z1 - z0 < 1) throw new LotError('A room needs at least one tile');
  let l = lot, built = 0;
  for (const [a, b, c, d] of [[x0, z0, x1, z0], [x1, z0, x1, z1], [x0, z1, x1, z1], [x0, z0, x0, z1]]) {
    const chk = checkWall(l, level, a, b, c, d);
    if (chk.ok) { l = addWall(l, level, a, b, c, d, opts); built++; } else if (chk.reason !== 'There is already a wall there') throw new LotError(chk.reason);
  }
  if (!built) throw new LotError('There is already a room there');
  return l;
}

export function removeWall(lot, level, wallId) {
  const l = clone(lot);
  const lv = levelOf(l, level);
  const n = lv.walls.length;
  lv.walls = lv.walls.filter((w) => w.id !== wallId);
  if (lv.walls.length === n) throw new LotError('No such wall');
  lv.openings = lv.openings.filter((o) => o.wall !== wallId);
  normalizeWalls(l, lv);
  return l;
}

/** Remove every wall unit along a grid segment (the erase-drag tool). Openings on removed units go too. */
export function eraseWalls(lot, level, x0, z0, x1, z1) {
  if (wallShapeError(x0, z0, x1, z1)) throw new LotError(wallShapeError(x0, z0, x1, z1));
  const kill = new Set(unitsOf(x0, z0, x1, z1).map((u) => u.key));
  const l = clone(lot);
  const lv = levelOf(l, level);
  let removed = 0;
  const walls = [];
  const openings = [];
  for (const w of lv.walls) {
    const us = wallUnits(w);
    if (!us.some((u) => kill.has(u.key))) { walls.push(w); openings.push(...lv.openings.filter((o) => o.wall === w.id)); continue; }
    removed += us.filter((u) => kill.has(u.key)).length;
    // keep the runs that survive, re-homing openings that sit wholly on one of them
    let run = null;
    const runs = [];
    for (const u of us) {
      if (kill.has(u.key)) { run = null; continue; }
      if (!run) { run = { s0: u.s0, s1: u.s1, x0: u.x0, z0: u.z0, x1: u.x1, z1: u.z1 }; runs.push(run); } else { run.s1 = u.s1; run.x1 = u.x1; run.z1 = u.z1; }
    }
    runs.forEach((r, i) => {
      const nw = { ...w, id: i === 0 ? w.id : newId(l, 'w'), x0: r.x0, z0: r.z0, x1: r.x1, z1: r.z1 };
      walls.push(nw);
      for (const o of lv.openings.filter((o) => o.wall === w.id)) {
        const [a, b] = openingSpan(o);
        if (a >= r.s0 - EPS && b <= r.s1 + EPS) openings.push({ ...o, wall: nw.id, at: o.at - r.s0 });
      }
    });
  }
  if (!removed) throw new LotError('No wall there');
  lv.walls = walls;
  lv.openings = openings;
  normalizeWalls(l, lv);
  return l;
}

/**
 * Keep walls tidy: split walls where another wall's end touches them (so each wall side faces one room), and merge
 * collinear walls that meet end to end with no third wall at the joint and identical looks. Openings follow.
 * Mutates lv (used on fresh clones only).
 */
function normalizeWalls(l, lv) {
  // 1. split at junctions: grid points touched by two or more walls (T and X joints)
  const touch = () => {
    const m = new Map();
    for (const w of lv.walls) for (const u of wallUnits(w)) for (const p of [`${u.x0},${u.z0}`, `${u.x1},${u.z1}`]) {
      if (!m.has(p)) m.set(p, new Set());
      m.get(p).add(w.id);
    }
    return m;
  };
  let changed = true;
  while (changed) {
    changed = false;
    const pts = touch();
    for (const w of lv.walls) {
      const us = wallUnits(w);
      const cut = us.slice(1).find((u) => pts.get(`${u.x0},${u.z0}`).size >= 2);
      if (!cut) continue;
      const first = { ...w, x1: cut.x0, z1: cut.z0 };
      const second = { ...w, id: newId(l, 'w'), x0: cut.x0, z0: cut.z0 };
      if (w.paint) { first.paint = { ...w.paint }; second.paint = { ...w.paint }; }
      const ops = lv.openings.filter((o) => o.wall === w.id);
      // an opening straddling the cut point cannot survive (it would sit on a junction)
      lv.openings = lv.openings.filter((o) => o.wall !== w.id);
      for (const o of ops) {
        const [a, b] = openingSpan(o);
        if (b <= cut.s0 + EPS) lv.openings.push(o);
        else if (a >= cut.s0 - EPS) lv.openings.push({ ...o, wall: second.id, at: o.at - cut.s0 });
      }
      lv.walls.splice(lv.walls.indexOf(w), 1, first, second);
      changed = true;
      break;
    }
  }
  // 2. merge collinear neighbours at joints used by exactly two walls
  const same = (a, b) => a.height === b.height && a.inside === b.inside && a.outside === b.outside && JSON.stringify(a.paint || {}) === JSON.stringify(b.paint || {});
  changed = true;
  while (changed) {
    changed = false;
    const pts = touch();
    for (const a of lv.walls) {
      const b = lv.walls.find((b) => b !== a && b.x0 === a.x1 && b.z0 === a.z1 && pts.get(`${a.x1},${a.z1}`).size === 2 && same(a, b));
      if (!b) continue;
      const da = wallDir(a), db = wallDir(b);
      if (Math.abs(da.dx - db.dx) > EPS || Math.abs(da.dz - db.dz) > EPS) continue;
      if (wallLen(a) + wallLen(b) > LOT.wall.maxLength + EPS) continue;
      const La = wallLen(a);
      for (const o of lv.openings) if (o.wall === b.id) { o.wall = a.id; o.at += La; }
      a.x1 = b.x1; a.z1 = b.z1;
      lv.walls.splice(lv.walls.indexOf(b), 1);
      changed = true;
      break;
    }
  }
}

// ---------------------------------------------------------------- openings
export function findWall(lot, level, wallId) {
  return lot.levels[level]?.walls.find((w) => w.id === wallId) || null;
}

/** Can a door/window `item` sit on wall `wallId` centred `at` metres from its start? */
export function checkOpening(lot, level, wallId, at, item, ignoreId = null) {
  const spec = LOT.openings[item];
  if (!spec) return { ok: false, reason: 'Not a door or window' };
  const w = findWall(lot, level, wallId);
  if (!w) return { ok: false, reason: 'Doors and windows go on walls' };
  const L = wallLen(w), m = LOT.openingMargin;
  const a = at - spec.width / 2, b = at + spec.width / 2;
  if (a < m - EPS || b > L - m + EPS) return { ok: false, reason: 'Not enough wall here' };
  if (spec.sill + spec.height > w.height + EPS) return { ok: false, reason: 'The wall is too low' };
  for (const o of lot.levels[level].openings) {
    if (o.wall !== wallId || o.id === ignoreId) continue;
    const [c, d] = openingSpan(o);
    if (a < d + m - EPS && c < b + m - EPS) return { ok: false, reason: 'Too close to another door or window' };
  }
  // the top of the stairs may not open into a wall's door: nothing else to check here
  return { ok: true, reason: '' };
}

export function addOpening(lot, level, wallId, at, item) {
  const chk = checkOpening(lot, level, wallId, at, item);
  if (!chk.ok) throw new LotError(chk.reason);
  const l = clone(lot);
  const lv = levelOf(l, level);
  const op = { id: newId(l, 'o'), wall: wallId, at: Math.round(at * 1000) / 1000, kind: LOT.openings[item].kind, item };
  lv.openings.push(op);
  return l;
}
export function removeOpening(lot, level, openingId) {
  const l = clone(lot);
  const lv = levelOf(l, level);
  const n = lv.openings.length;
  lv.openings = lv.openings.filter((o) => o.id !== openingId);
  if (n === lv.openings.length) throw new LotError('No such door or window');
  return l;
}
/** Flip a door's swing / a window's mullion side (cosmetic). */
export function flipOpening(lot, level, openingId) {
  const l = clone(lot);
  const o = levelOf(l, level).openings.find((o) => o.id === openingId);
  if (!o) throw new LotError('No such door or window');
  o.flip = !o.flip;
  return l;
}

// ---------------------------------------------------------------- paint & floors
export function paintWall(lot, level, wallId, side, material) {
  if (!knownMat('wall', material)) throw new LotError('Unknown wall material');
  if (side !== 'a' && side !== 'b') throw new LotError('Pick a wall side');
  const l = clone(lot);
  const w = levelOf(l, level).walls.find((w) => w.id === wallId);
  if (!w) throw new LotError('No such wall');
  w.paint = { ...(w.paint || {}), [side]: material };
  return l;
}
/** Paint many wall sides at once: sides = [{ wall, side }]. */
export function paintWalls(lot, level, sides, material) {
  if (!knownMat('wall', material)) throw new LotError('Unknown wall material');
  if (!sides.length) throw new LotError('No walls to paint');
  const l = clone(lot);
  const lv = levelOf(l, level);
  for (const { wall, side } of sides) {
    const w = lv.walls.find((w) => w.id === wall);
    if (w) w.paint = { ...(w.paint || {}), [side]: material };
  }
  return l;
}

export function checkFloor(lot, level, x, z, material, roomsFn = roomsImpl) {
  if (material !== null && !knownMat('floor', material)) return { ok: false, reason: 'Unknown floor' };
  if (x < 0 || z < 0 || x >= lot.w || z >= lot.d) return { ok: false, reason: 'Floors must stay on the lot' };
  if (level >= LOT.maxLevels) return { ok: false, reason: 'No such floor' };
  if (level > 0 && material !== null) {
    const sup = supportTiles(lot, level, roomsFn);
    if (!sup.has(tileKey(x, z))) return { ok: false, reason: 'Upstairs floors need a room below' };
    if (stairsTiles(lot, level).has(tileKey(x, z))) return { ok: false, reason: 'The stairwell is open here' };
  }
  return { ok: true, reason: '' };
}

/** Set (or clear with null) the floor of tiles. tiles = [[x,z], ...]. Tiles that can't take the floor are skipped. */
export function setFloors(lot, level, tiles, material) {
  const l = clone(lot);
  const lv = levelOf(l, level, true);
  let n = 0;
  let sup = null;
  for (const [x, z] of tiles) {
    if (x < 0 || z < 0 || x >= lot.w || z >= lot.d) continue;
    if (level > 0 && material !== null) {
      sup ||= supportTiles(lot, level, roomsImpl);
      if (!sup.has(tileKey(x, z))) continue;
    }
    const k = tileKey(x, z);
    if (material === null) { if (lv.floors[k]) { delete lv.floors[k]; n++; } } else if (lv.floors[k] !== material) { lv.floors[k] = material; n++; }
  }
  if (!n) throw new LotError(material === null ? 'No floor there' : level > 0 ? 'Upstairs floors need a room below' : 'Already that floor');
  return l;
}
export const setFloor = (lot, level, x, z, material) => setFloors(lot, level, [[x, z]], material);
export function fillFloor(lot, level, x0, z0, x1, z1, material) {
  const tiles = [];
  for (let z = Math.min(z0, z1); z <= Math.max(z0, z1); z++) for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++) tiles.push([x, z]);
  return setFloors(lot, level, tiles, material);
}

// ---------------------------------------------------------------- stairs
/** Stairs footprint as a rect: the bottom step faces +z at rot 0 (you climb walking -z). */
export function stairsRect(st) {
  const spec = LOT.stairs[st.item] || LOT.stairs.stairs_straight;
  return footprintRect({ footprint: [spec.width, spec.length] }, st);
}
/** Where you stand to climb (level n) and where you arrive (level n+1), in lot coordinates. */
export function stairsEnds(st) {
  const spec = LOT.stairs[st.item] || LOT.stairs.stairs_straight;
  const it = { footprint: [spec.width, spec.length] };
  const at = (lx, lz) => localToWorldPure(it, st, lx, lz);
  return {
    bottom: at(spec.width / 2, spec.length + 0.25), // just in front of the first step
    bottomStep: at(spec.width / 2, spec.length - 0.25),
    topStep: at(spec.width / 2, 0.25),
    top: at(spec.width / 2, -0.25), // first spot on the upper floor
    topTile: (() => { const p = at(spec.width / 2, -0.5); return [Math.floor(p.x), Math.floor(p.z)]; })(),
    bottomTile: (() => { const p = at(spec.width / 2, spec.length + 0.5); return [Math.floor(p.x), Math.floor(p.z)]; })(),
  };
}

function rectTiles(R) {
  const out = [];
  for (let z = Math.floor(R.z0 + EPS); z < R.z1 - EPS; z++) for (let x = Math.floor(R.x0 + EPS); x < R.x1 - EPS; x++) out.push(tileKey(x, z));
  return out;
}
/** Tiles taken by stairs on a level: the stairs themselves (level n) and the stairwell above them (level n+1). */
export function stairsTiles(lot, level) {
  const set = new Set();
  for (const lv of [lot.levels[level], lot.levels[level - 1]]) for (const st of lv?.stairs || []) for (const k of rectTiles(stairsRect(st))) set.add(k);
  return set;
}
/** Wall units that would cut through stairs or their stairwell on a level. */
function stairsUnits(lot, level) {
  const set = new Set();
  for (const lv of [lot.levels[level], lot.levels[level - 1]]) {
    for (const st of lv?.stairs || []) {
      const R = stairsRect(st);
      for (let z = R.z0; z < R.z1; z++) for (let x = R.x0; x < R.x1; x++) {
        set.add(`d:${x},${z}`); set.add(`a:${x},${z}`);
        if (x > R.x0) set.add(`v:${x},${z}`);
        if (z > R.z0) set.add(`h:${x},${z}`);
      }
    }
  }
  return set;
}

export function checkStairs(lot, level, x, z, rot, item = 'stairs_straight', objects = [], catalog) {
  const spec = LOT.stairs[item];
  if (!spec) return { ok: false, reason: 'Not stairs' };
  if (level + 1 >= LOT.maxLevels) return { ok: false, reason: 'No floor above to reach' };
  const st = { x, z, rot, item };
  const R = stairsRect(st);
  if (R.x0 < 0 || R.z0 < 0 || R.x1 > lot.w || R.z1 > lot.d) return { ok: false, reason: 'Stairs must stay on the lot' };
  const lv = lot.levels[level] || emptyLevel();
  const have = unitMap(lv);
  for (let zz = R.z0; zz < R.z1; zz++) for (let xx = R.x0; xx < R.x1; xx++) {
    if (have.has(`d:${xx},${zz}`) || have.has(`a:${xx},${zz}`) || (xx > R.x0 && have.has(`v:${xx},${zz}`)) || (zz > R.z0 && have.has(`h:${xx},${zz}`)))
      return { ok: false, reason: 'A wall is in the way' };
  }
  const taken = stairsTiles(lot, level);
  const up = lot.levels[level + 1];
  if (up) for (const k of stairsTiles(lot, level + 1)) taken.add(k);
  for (const k of rectTiles(R)) if (taken.has(k)) return { ok: false, reason: 'Other stairs are in the way' };
  const ends = stairsEnds(st);
  const [bx, bz] = ends.bottomTile, [tx, tz] = ends.topTile;
  if (bx < 0 || bz < 0 || bx >= lot.w || bz >= lot.d) return { ok: false, reason: 'No room to step onto the stairs' };
  if (tx < 0 || tz < 0 || tx >= lot.w || tz >= lot.d) return { ok: false, reason: 'No room at the top of the stairs' };
  // nothing walled across the bottom or top step
  const crossKey = (ax, az, bx2, bz2) => (ax === bx2 ? `h:${ax},${Math.max(az, bz2)}` : `v:${Math.max(ax, bx2)},${az}`);
  const bottomInside = [Math.floor(ends.bottomStep.x), Math.floor(ends.bottomStep.z)];
  if (have.has(crossKey(bottomInside[0], bottomInside[1], bx, bz))) return { ok: false, reason: 'A wall blocks the bottom step' };
  const upLv = lot.levels[level + 1];
  const topInside = [Math.floor(ends.topStep.x), Math.floor(ends.topStep.z)];
  if (upLv && unitMap(upLv).has(crossKey(topInside[0], topInside[1], tx, tz))) return { ok: false, reason: 'A wall blocks the top step' };
  // the top must land on an upstairs floor, or one we can add (over a room)
  if (!upLv?.floors?.[tileKey(tx, tz)]) {
    const sup = roomsImpl ? supportTiles(lot, level + 1, roomsImpl) : new Set();
    if (!sup.has(tileKey(tx, tz))) return { ok: false, reason: 'The top of the stairs needs a floor upstairs' };
  }
  // floor objects in the way
  for (const o of objects || []) {
    if ((o.level || 0) !== level) continue;
    const it = itemOf(o.item, catalog);
    if (!it || it.wallMounted || it.onSurface) continue;
    const F = footprintRect(it, o);
    if (F.x0 < R.x1 && R.x0 < F.x1 && F.z0 < R.z1 && R.z0 < F.z1) return { ok: false, reason: 'Furniture is in the way' };
  }
  return { ok: true, reason: '' };
}

/** Add straight stairs on `level` reaching level + 1. Adds an upstairs floor tile at the top if there is none. */
export function addStairs(lot, level, x, z, rot, item = 'stairs_straight', objects = [], catalog) {
  const chk = checkStairs(lot, level, x, z, rot, item, objects, catalog);
  if (!chk.ok) throw new LotError(chk.reason);
  const l = clone(lot);
  const lv = levelOf(l, level, true);
  levelOf(l, level + 1, true);
  const st = { id: newId(l, 's'), item, x, z, rot: ((rot % 4) + 4) % 4 };
  lv.stairs.push(st);
  const [tx, tz] = stairsEnds(st).topTile;
  const up = l.levels[level + 1];
  if (!up.floors[tileKey(tx, tz)]) up.floors[tileKey(tx, tz)] = LOT.stairsLandingFloor;
  // the stairwell has no floor
  for (const k of rectTiles(stairsRect(st))) delete up.floors[k];
  return l;
}
export function removeStairs(lot, level, stairsId) {
  const l = clone(lot);
  const lv = levelOf(l, level);
  const n = lv.stairs.length;
  lv.stairs = lv.stairs.filter((s) => s.id !== stairsId);
  if (n === lv.stairs.length) throw new LotError('No such stairs');
  return l;
}

// ---------------------------------------------------------------- roof, fences, landscape
export function setRoof(lot, { style, color } = {}) {
  if (style && !LOT.roof.styles.includes(style)) throw new LotError('Unknown roof style');
  const l = clone(lot);
  l.roof = { ...l.roof, ...(style ? { style } : {}), ...(color ? { color } : {}) };
  return l;
}
export function addFence(lot, x0, z0, x1, z1, style = 'slat') {
  const bad = wallShapeError(x0, z0, x1, z1);
  if (bad) throw new LotError(bad);
  if (!inLot(lot, x0, z0) || !inLot(lot, x1, z1)) throw new LotError('Fences must stay on the lot');
  const l = clone(lot);
  const [a, b, c, d] = canonical(x0, z0, x1, z1);
  l.fences.push({ id: newId(l, 'f'), x0: a, z0: b, x1: c, z1: d, style });
  return l;
}
export function removeFence(lot, fenceId) {
  const l = clone(lot);
  l.fences = l.fences.filter((f) => f.id !== fenceId);
  return l;
}
/** Trees, shrubs and hedges (decor that blocks walking): { kind, x, z, s (scale), seed } */
export function addLandscape(lot, entry) {
  const l = clone(lot);
  l.landscape.push({ id: newId(l, 'p'), s: 1, seed: l.nextId, ...entry });
  return l;
}
export function removeLandscape(lot, id) {
  const l = clone(lot);
  l.landscape = l.landscape.filter((p) => p.id !== id);
  return l;
}

// ---------------------------------------------------------------- queries
/** Effective material of a wall side: an explicit paint, else inside/outside by what the side faces. */
export function sideMaterial(wall, side, facesRoom) {
  return wall.paint?.[side] || (facesRoom ? wall.inside : wall.outside);
}
export { clone as cloneLot, levelOf as _levelOf, wallLen, wallDir, openingSpec, openingSpan };
