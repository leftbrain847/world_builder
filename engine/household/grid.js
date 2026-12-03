// Lot geometry the sim needs: object footprints, use spots, a walk grid with walls and doors, rooms, and paths.
// Conventions (documented for lot/render):
//  - An object at (x, z) with rot r covers tiles x .. x+W-1, z .. z+D-1, where (W, D) = footprint, swapped for odd r.
//  - Spot coordinates are tile-local at rot 0 (0..w, 0..d); rotation is about the footprint centre by r * 90 degrees,
//    the same way three.js rotation.y = r * PI / 2 turns +z (the front) toward +x.
//  - Neighbor facing is an angle in radians with direction (sin f, cos f): 0 faces +z, PI/2 faces +x.
//  - Walls run along grid lines between integer corners. An opening at `at` metres from (x0, z0) opens the wall
//    edges whose midpoint is within half the door's width of `at`.
// If createWorld got a `pathfinder` ({ walkGrid, findPath } from src/lot), it is used instead of the built-in grid.
import { env, itemOf, objectsOn } from './world.js';
import { GAME } from './game.js';
import { findPathGrid, simplifyPath } from './path.js';

const NON_BLOCKING_TAGS = ['rug', 'puddle', 'ceiling', 'wall', 'small', 'mess'];

export function itemBlocks(item) {
  if (!item) return false;
  if (item.blocks != null) return !!item.blocks;
  if (item.wallMounted || item.onSurface) return false;
  if (item.category === 'build' || item.category === 'lighting' && (item.tags || []).includes('ceiling')) return false;
  if (GAME.kinds?.walkOver?.test(item.id)) return false; // the game's own catalog conventions
  if ((item.tags || []).some((t) => NON_BLOCKING_TAGS.includes(t))) return false;
  return true;
}

export function footprintOf(obj, item) {
  const [w, d] = item?.footprint || [1, 1];
  const odd = (obj.rot || 0) % 2 === 1;
  return { x0: obj.x, z0: obj.z, w: odd ? d : w, d: odd ? w : d, lw: w, ld: d };
}

export function tilesOf(obj, item) {
  const f = footprintOf(obj, item);
  const out = [];
  for (let x = f.x0; x < f.x0 + f.w; x++) for (let z = f.z0; z < f.z0 + f.d; z++) out.push({ x, z });
  return out;
}

export function centerOf(obj, item) {
  const f = footprintOf(obj, item);
  return { x: f.x0 + f.w / 2, z: f.z0 + f.d / 2, level: obj.level || 0 };
}

// local (rot 0) point -> lot coordinates
export function localToLot(obj, item, lx, lz) {
  const f = footprintOf(obj, item);
  const th = ((obj.rot || 0) % 4) * Math.PI / 2;
  const vx = lx - f.lw / 2, vz = lz - f.ld / 2;
  const c = Math.round(Math.cos(th)), s = Math.round(Math.sin(th));
  return { x: f.x0 + f.w / 2 + vx * c + vz * s, z: f.z0 + f.d / 2 - vx * s + vz * c };
}

export function spotsOf(item) {
  if (item?.spots?.length) return item.spots;
  const [w, d] = item?.footprint || [1, 1];
  return [{ id: 'front', x: w / 2, z: d + 0.45 }];
}

export function spotPoint(obj, item, spot) { return localToLot(obj, item, spot.x, spot.z); }

// true if the spot sits on the object (seat, bed) rather than in front of it
export function spotIsOn(item, spot) {
  const [w, d] = item?.footprint || [1, 1];
  return spot.x > 0 && spot.x < w && spot.z > 0 && spot.z < d;
}

export function angleTo(from, to) { return Math.atan2(to.x - from.x, to.z - from.z); }

// heading for a neighbor using a spot: on the object -> the object's facing (+ spot.face quarter turns);
// in front of it -> toward the object's centre
export function spotFacing(obj, item, spot) {
  if (spotIsOn(item, spot)) return (((obj.rot || 0) + (spot.face || 0)) % 4) * Math.PI / 2;
  return angleTo(spotPoint(obj, item, spot), centerOf(obj, item));
}

// ---------------------------------------------------------------- the built-in walk grid

function doorWidth(world, opening) {
  const item = itemOf(world, opening.item);
  if (opening.width) return opening.width;
  if (item?.footprint) return item.footprint[0];
  return /double/.test(opening.item || '') ? 2 : 1;
}

export function buildGrid(world, lotId, level = 0) {
  const lot = world.lots[lotId];
  const w = lot.w, d = lot.d;
  const blocked = new Uint8Array(w * d);
  const edgeE = new Uint8Array(w * d); // wall on the east edge of tile (x, z): blocks (x,z) <-> (x+1,z)
  const edgeS = new Uint8Array(w * d); // wall on the south edge: blocks (x,z) <-> (x,z+1)
  const doorE = new Uint8Array(w * d), doorS = new Uint8Array(w * d);
  const lv = lot.levels?.[level] || { walls: [], openings: [] };
  const openings = lv.openings || [];
  for (const wall of lv.walls || []) {
    const ops = openings.filter((o) => o.wall === wall.id && o.kind === 'door');
    const len = Math.hypot(wall.x1 - wall.x0, wall.z1 - wall.z0);
    if (wall.x0 === wall.x1) {
      const x = wall.x0, za = Math.min(wall.z0, wall.z1), zb = Math.max(wall.z0, wall.z1);
      for (let z = Math.floor(za); z < Math.ceil(zb); z++) {
        const along = Math.abs(z + 0.5 - wall.z0);
        const isDoor = ops.some((o) => Math.abs(along - o.at) <= doorWidth(world, o) / 2 + 0.01);
        if (x - 1 >= 0 && x - 1 < w && z >= 0 && z < d) (isDoor ? doorE : edgeE)[z * w + x - 1] = 1;
        else if (x === 0 && z >= 0 && z < d) { /* lot border: nothing to block */ }
      }
    } else if (wall.z0 === wall.z1) {
      const z = wall.z0, xa = Math.min(wall.x0, wall.x1), xb = Math.max(wall.x0, wall.x1);
      for (let x = Math.floor(xa); x < Math.ceil(xb); x++) {
        const along = Math.abs(x + 0.5 - wall.x0);
        const isDoor = ops.some((o) => Math.abs(along - o.at) <= doorWidth(world, o) / 2 + 0.01);
        if (z - 1 >= 0 && z - 1 < d && x >= 0 && x < w) (isDoor ? doorS : edgeS)[(z - 1) * w + x] = 1;
      }
    }
    void len;
  }
  for (const o of objectsOn(world, lotId)) {
    if ((o.level || 0) !== level) continue;
    const item = itemOf(world, o);
    if (!itemBlocks(item)) continue;
    for (const t of tilesOf(o, item)) if (t.x >= 0 && t.z >= 0 && t.x < w && t.z < d) blocked[t.z * w + t.x] = 1;
  }
  // rooms: flood fill across tiles, stopped by walls and doors
  const room = new Int16Array(w * d).fill(-1);
  const rooms = [];
  for (let i = 0; i < w * d; i++) {
    if (room[i] >= 0) continue;
    const id = rooms.length;
    const tiles = [];
    let outdoor = false;
    const stack = [i];
    room[i] = id;
    while (stack.length) {
      const c = stack.pop();
      tiles.push(c);
      const x = c % w, z = (c / w) | 0;
      if (x === 0 || z === 0 || x === w - 1 || z === d - 1) outdoor = true;
      const tryGo = (nx, nz, wallBetween) => {
        if (nx < 0 || nz < 0 || nx >= w || nz >= d || wallBetween) return;
        const ni = nz * w + nx;
        if (room[ni] >= 0) return;
        room[ni] = id;
        stack.push(ni);
      };
      tryGo(x + 1, z, edgeE[c] || doorE[c]);
      tryGo(x - 1, z, x > 0 && (edgeE[c - 1] || doorE[c - 1]));
      tryGo(x, z + 1, edgeS[c] || doorS[c]);
      tryGo(x, z - 1, z > 0 && (edgeS[c - w] || doorS[c - w]));
    }
    rooms.push({ id, tiles, outdoor, size: tiles.length });
  }
  const passable = (x, z) => x >= 0 && z >= 0 && x < w && z < d && !blocked[z * w + x];
  const canStep = (x0, z0, x1, z1) => {
    if (x1 === x0 + 1) return !edgeE[z0 * w + x0];
    if (x1 === x0 - 1) return !edgeE[z0 * w + x1];
    if (z1 === z0 + 1) return !edgeS[z0 * w + x0];
    if (z1 === z0 - 1) return !edgeS[z1 * w + x0];
    return true;
  };
  return { lotId, level, w, d, blocked, edgeE, edgeS, room, rooms, passable, canStep };
}

export function gridFor(world, lotId, level = 0) {
  const e = env(world);
  const key = `${lotId}:${level}`;
  const rev = world.layoutRev[lotId] || 0;
  const c = e.grids[key];
  if (c && c.rev === rev) return c.grid;
  const grid = buildGrid(world, lotId, level);
  e.grids[key] = { rev, grid, ext: null };
  return grid;
}

export function roomAt(world, lotId, level, x, z) {
  const g = gridFor(world, lotId, level);
  const tx = Math.floor(x), tz = Math.floor(z);
  if (tx < 0 || tz < 0 || tx >= g.w || tz >= g.d) return null;
  return g.rooms[g.room[tz * g.w + tx]] || null;
}

// external lot pathfinder (src/lot) adapter: walkGrid(lot, objects, level) + findPath(grid, from, to)
function externalPath(world, pf, lotId, level, from, to) {
  const e = env(world);
  const key = `${lotId}:${level}`;
  const rev = world.layoutRev[lotId] || 0;
  let c = e.grids[key + ':ext'];
  if (!c || c.rev !== rev) {
    const objs = objectsOn(world, lotId).filter((o) => (o.level || 0) === level);
    c = e.grids[key + ':ext'] = { rev, grid: pf.walkGrid(world.lots[lotId], objs, level) };
  }
  const tries = [to, { x: to.x + 1, z: to.z }, { x: to.x - 1, z: to.z }, { x: to.x, z: to.z + 1 }, { x: to.x, z: to.z - 1 }];
  for (const goal of tries) {
    let p = null;
    try { p = pf.findPath(c.grid, { x: from.x, z: from.z }, goal); } catch { p = null; }
    if (p) return p.map((q) => ({ x: Math.floor(q.x), z: Math.floor(q.z) }));
  }
  return null;
}

// Path from a lot point to a lot point: [{x, z, level}] of points to walk through (tile centres, then the exact
// goal). to.level (default: the same level) may be another floor: only a pathfinder function knows the stairs, so
// it is asked with a sixth argument, toLevel, and answers cells that carry their level (and stairs: true on the
// flight). Returns null when unreachable.
export function pathBetween(world, lotId, level, from, to) {
  const toLevel = to.level ?? level;
  const ft = { x: Math.floor(from.x), z: Math.floor(from.z) };
  const tt = { x: Math.floor(to.x), z: Math.floor(to.z) };
  const pf = env(world).pathfinder;
  let cells;
  if (toLevel !== level) cells = typeof pf === 'function' ? pf(world, lotId, level, ft, tt, toLevel) : null;
  else if (pf && typeof pf === 'function') cells = pf(world, lotId, level, ft, tt);
  else if (pf && pf.walkGrid && pf.findPath) cells = externalPath(world, pf, lotId, level, ft, tt);
  else cells = findPathGrid(gridFor(world, lotId, level), ft, tt);
  if (!cells) return null;
  // straighten each floor's stretch on its own, so the stairs stay in the path
  const runs = [];
  let lv = level, run = [{ ...ft, level }];
  for (const c of cells) {
    const cl = c.level ?? lv;
    if (cl !== lv) { runs.push(run); run = []; lv = cl; }
    run.push({ ...c, level: cl });
  }
  runs.push(run);
  const out = [];
  runs.forEach((r, i) => out.push(...simplifyPath(r).slice(i ? 0 : 1))); // each floor's first cell (the stairs) stays
  const pts = out.map((c) => ({ x: c.x + 0.5, z: c.z + 0.5, level: c.level, ...(c.stairs ? { stairs: true } : {}) }));
  if (pts.length && (pts[pts.length - 1].level === toLevel)) pts.pop();
  pts.push({ x: to.x, z: to.z, level: toLevel });
  return pts;
}

// nearest open tile centre to a point (for placing neighbors and puddles, and for idle wandering)
export function nearestOpen(world, lotId, level, pt, avoid = () => false) {
  const g = gridFor(world, lotId, level);
  const cx = Math.floor(pt.x), cz = Math.floor(pt.z);
  for (let r = 0; r < Math.max(g.w, g.d); r++) {
    for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) {
      if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
      const x = cx + dx, z = cz + dz;
      if (g.passable(x, z) && !avoid(x, z)) return { x: x + 0.5, z: z + 0.5 };
    }
  }
  return { x: pt.x, z: pt.z };
}
