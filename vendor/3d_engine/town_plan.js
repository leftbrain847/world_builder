/**
 * Town plan: the pure-data side of a town (no three.js, no DOM), so a game, a server and the tests can use it.
 *
 *   const plan = planTown(spec, { library });   // library: { [id]: building spec } for lots that refer by id
 *   plan.lots;        // [{ id, rect, use, place, building: { id, spec, x, z, heading, facing, rect, door } }]
 *   plan.doors;       // [{ lot, place, x, z, heading, outside: {x, z}, cell, onto: 'road' | 'sidewalk' | null }]
 *   plan.footprints;  // [{ lot, minX, maxX, minZ, maxZ }] obstacles for nav and vehicles
 *   plan.walkable;    // [{ minX, maxX, minZ, maxZ, y, kind }] roads, sidewalks, open lots, the yard round a building
 *   plan.graph;       // { nodes: [{ id, x, z, cell }], edges: [[a, b, metres]] } road cells, straight runs collapsed
 *   plan.issues;      // [{ path, message, cells?, lot? }] the same list validate() gives for the town
 *
 * Frame: metres, origin at the grid's north-west corner; cell (x, z) spans [x * cell, (x + 1) * cell] on both axes.
 * +x is east, +z is south. Headings follow nav.js: 0 faces +z (south), PI/2 faces +x (east).
 *
 * A building sits centred across its lot with its front `setback` metres in from the lot's `facing` edge.
 * A door is good when the first cell outside the lot in front of it is road or sidewalk.
 */
import { BUILDING_LIMITS, TOWN_OPTIONS, clampToSchema, withDefaults, validate as validateSpec } from './specs.js';

/** Plan knobs. y levels come from the spec's street.curb; these are the rest. */
export const TOWN_PLAN = {
  door_step: 0.25, // share of a cell to step along a door's normal when looking for its outside cell
  autoface_reach: 6, // cells to look out from a lot edge for a road
  facing_heading: { south: 0, east: Math.PI / 2, north: Math.PI, west: -Math.PI / 2 },
  facing_dir: { south: [0, 1], east: [1, 0], north: [0, -1], west: [-1, 0] },
};

const T_EMPTY = 0, T_ROAD = 1, T_WALK = 2, T_LOT = 3;
const isObj = (o) => o && typeof o === 'object' && !Array.isArray(o);
const isInt = (n) => Number.isInteger(n);
const fmt = (n) => (Number.isInteger(n) ? String(n) : String(+n.toFixed(2)));
const cellName = ([x, z]) => `(${x}, ${z})`;
const nameOf = (lot) => `Lot "${lot.id}"`;

// -------------------------------------------------------------------------------------------------------------------
// Cells

/** Cells of a polyline (points in cell coordinates), `width` cells wide: a supercover line per segment, thickened. */
export function rasterPolyline(points, width = 1) {
  const out = new Map(), add = (x, z) => out.set(`${x},${z}`, [x, z]);
  const lo = -Math.floor((width - 1) / 2), hi = Math.ceil((width - 1) / 2);
  for (let i = 0; i < points.length - 1; i++) {
    let [x0, z0] = points[i]; const [x1, z1] = points[i + 1];
    const dx = Math.abs(x1 - x0), dz = Math.abs(z1 - z0), sx = Math.sign(x1 - x0), sz = Math.sign(z1 - z0);
    const across = dx >= dz ? [0, 1] : [1, 0];
    const put = (x, z) => { for (let k = lo; k <= hi; k++) add(x + across[0] * k, z + across[1] * k); };
    let err = dx - dz; put(x0, z0);
    while (x0 !== x1 || z0 !== z1) {
      const e2 = 2 * err;
      if (e2 > -dz && e2 < dx) { put(x0 + sx, z0); err -= dz; x0 += sx; err += dx; z0 += sz; } // diagonal: keep it 4-connected
      else if (e2 > -dz) { err -= dz; x0 += sx; } else { err += dx; z0 += sz; }
      put(x0, z0);
    }
  }
  if (points.length === 1) add(points[0][0], points[0][1]);
  return [...out.values()];
}

/** Greedy rects covering a set of cells: [{ x, z, w, d }] in cells (row runs, merged downwards when they line up). */
export function cellRects(cells) {
  const set = new Set(cells.map(([x, z]) => `${x},${z}`)), rows = new Map();
  for (const [x, z] of cells) (rows.get(z) || rows.set(z, []).get(z)).push(x);
  const runs = [];
  for (const z of [...rows.keys()].sort((a, b) => a - b)) {
    const xs = [...new Set(rows.get(z))].sort((a, b) => a - b);
    let s = xs[0], p = xs[0];
    for (let i = 1; i <= xs.length; i++) { if (xs[i] === p + 1) { p = xs[i]; continue; } runs.push({ x: s, z, w: p - s + 1, d: 1 }); s = p = xs[i]; }
  }
  const open = new Map(), out = [];
  for (const r of runs) {
    const key = `${r.x}:${r.w}`, prev = open.get(key);
    if (prev && prev.z + prev.d === r.z) prev.d++; else { open.set(key, r); out.push(r); }
  }
  return set.size ? out : [];
}

// -------------------------------------------------------------------------------------------------------------------
// Buildings (pure): where the door is, from the spec alone. Mirrors buildings.js (a test keeps them equal).

/** The door of a building spec in its own frame (footprint centred on the origin, front on +z). */
export function doorOf(buildingSpec) {
  const s = clampToSchema({ ...buildingSpec, kind: 'building' }), f = s.facade, T = BUILDING_LIMITS.wall_t;
  const w = s.footprint.w, d = s.footprint.d, side = f.door_side;
  const L = side === 'front' || side === 'back' ? w : d - 2 * T;
  const n = side === 'front' ? f.bays : side === 'back' ? (f.back_windows ? f.bays : 0) : f.side_bays;
  const count = Math.max(n, 1), bay = Math.min(f.door_bay, count) - 1, u = -L / 2 + (bay + 0.5) * (L / count);
  const frame = { front: [[0, d / 2], [1, 0], [0, 1]], back: [[0, -d / 2], [-1, 0], [0, -1]], right: [[w / 2, 0], [0, -1], [1, 0]], left: [[-w / 2, 0], [0, 1], [-1, 0]] }[side];
  const [[ox, oz], [tx, tz], [nx, nz]] = frame;
  return { side, bay: bay + 1, x: ox + tx * u, z: oz + tz * u, nx, nz, heading: Math.atan2(nx, nz), width: Math.min(f.door_width, L / count - BUILDING_LIMITS.bay_pad) };
}

const rot = (x, z, h) => [x * Math.cos(h) + z * Math.sin(h), -x * Math.sin(h) + z * Math.cos(h)]; // as three's rotation.y

/** Where a building goes in its lot (pure): centre, heading, world footprint rect and door. */
export function placeBuilding(lotRect, buildingSpec, facing, setback = 0) {
  const s = clampToSchema({ ...buildingSpec, kind: 'building' }), { w, d } = s.footprint;
  const h = TOWN_PLAN.facing_heading[facing] ?? 0, [fx, fz] = TOWN_PLAN.facing_dir[facing] || [0, 1];
  const cx0 = (lotRect.minX + lotRect.maxX) / 2, cz0 = (lotRect.minZ + lotRect.maxZ) / 2;
  const deep = fx ? lotRect.maxX - lotRect.minX : lotRect.maxZ - lotRect.minZ, along = fx ? lotRect.maxZ - lotRect.minZ : lotRect.maxX - lotRect.minX;
  const off = deep / 2 - setback - d / 2, x = cx0 + fx * off, z = cz0 + fz * off;
  const ww = fx ? d : w, dd = fx ? w : d; // world extents
  const rect = { minX: x - ww / 2, maxX: x + ww / 2, minZ: z - dd / 2, maxZ: z + dd / 2 };
  const dl = doorOf(s), [dx, dz] = rot(dl.x, dl.z, h), [nx, nz] = rot(dl.nx, dl.nz, h);
  const door = { side: dl.side, bay: dl.bay, x: x + dx, z: z + dz, heading: Math.atan2(nx, nz), normal: { x: Math.round(nx), z: Math.round(nz) }, width: dl.width };
  door.outside = { x: door.x + door.normal.x * 0.6, z: door.z + door.normal.z * 0.6 };
  return { spec: s, x, z, heading: h, facing, rect, door, fits: w <= along + 1e-6 && d + setback <= deep + 1e-6, size: { w, d, along, deep } };
}

// -------------------------------------------------------------------------------------------------------------------
// Normalising: never throws. Bad items are skipped (or clamped) and reported in plain words.

function normalize(spec, library, issues) {
  const s = withDefaults({ ...spec, kind: 'town' }), c = clampToSchema({ ...s, roads: [], sidewalks: [], lots: [], places: [], buildings: {} });
  const G = { cell: c.grid.cell, w: c.grid.w, h: c.grid.h }, street = c.street;
  const list = (k) => (Array.isArray(s[k]) ? s[k] : (issues.push({ path: k, message: `${k[0].toUpperCase() + k.slice(1)} should be a list ([ ... ]).` }), []));
  const cellOk = (p) => Array.isArray(p) && p.length === 2 && isInt(p[0]) && isInt(p[1]);
  const ids = new Set(), uniq = (path, id, what) => {
    if (typeof id !== 'string' || !/^[a-z0-9_]+$/.test(id)) { issues.push({ path: `${path}.id`, message: `A ${what} needs an id of lowercase letters, digits and underscores (like main_street); it's ${JSON.stringify(id)}.` }); return false; }
    if (ids.has(id)) { issues.push({ path: `${path}.id`, message: `Two things in this town are called "${id}". Ids must be unique.` }); return false; }
    ids.add(id); return true;
  };
  const roads = [], walks = [];
  list('roads').forEach((r, i) => {
    const path = `roads.${i}`; if (!isObj(r)) { issues.push({ path, message: `Road ${i + 1} should be a group of settings ({ id, surface, cells }).` }); return; }
    uniq(path, r.id, 'road');
    let surface = r.surface ?? street.surface;
    if (!TOWN_OPTIONS.road_surfaces.includes(surface)) { issues.push({ path: `${path}.surface`, message: `Road "${r.id}" has surface ${JSON.stringify(surface)}, which isn't one of the choices: ${TOWN_OPTIONS.road_surfaces.join(', ')}.` }); surface = street.surface; }
    let cells;
    if (Array.isArray(r.points)) {
      const W = r.width ?? 1, RW = TOWN_OPTIONS.road_width;
      if (!isInt(W) || W < RW.min || W > RW.max) issues.push({ path: `${path}.width`, message: `Road "${r.id}" is ${JSON.stringify(W)} cells wide; use a whole number from ${RW.min} to ${RW.max}.` });
      const pts = r.points.filter(cellOk);
      if (pts.length !== r.points.length || !pts.length) issues.push({ path: `${path}.points`, message: `Road "${r.id}" has points that aren't [x, z] cell pairs of whole numbers.` });
      cells = rasterPolyline(pts, Math.min(RW.max, Math.max(RW.min, isInt(W) ? W : 1)));
    } else if (Array.isArray(r.cells)) {
      cells = r.cells.filter(cellOk);
      if (cells.length !== r.cells.length) issues.push({ path: `${path}.cells`, message: `Road "${r.id}" has cells that aren't [x, z] pairs of whole numbers.` });
    } else { issues.push({ path, message: `Road "${r.id}" needs cells ([[x, z], ...]) or points (a polyline in cells).` }); cells = []; }
    roads.push({ id: r.id, surface, cells, index: i });
  });
  list('sidewalks').forEach((r, i) => {
    const path = `sidewalks.${i}`; if (!isObj(r)) { issues.push({ path, message: `Sidewalk ${i + 1} should be a group of settings ({ id, surface, cells }).` }); return; }
    uniq(path, r.id, 'sidewalk');
    let surface = r.surface ?? street.walk_surface;
    if (!TOWN_OPTIONS.walk_surfaces.includes(surface)) { issues.push({ path: `${path}.surface`, message: `Sidewalk "${r.id}" has surface ${JSON.stringify(surface)}, which isn't one of the choices: ${TOWN_OPTIONS.walk_surfaces.join(', ')}.` }); surface = street.walk_surface; }
    const cells = Array.isArray(r.cells) ? r.cells.filter(cellOk) : [];
    if (!Array.isArray(r.cells) || cells.length !== r.cells.length) issues.push({ path: `${path}.cells`, message: `Sidewalk "${r.id}" needs cells: a list of [x, z] pairs of whole numbers.` });
    walks.push({ id: r.id, surface, cells, index: i });
  });

  const lib = { ...(isObj(library) ? library : {}), ...(isObj(s.buildings) ? s.buildings : {}) };
  if (s.buildings !== undefined && !isObj(s.buildings)) issues.push({ path: 'buildings', message: 'Buildings should be a group of building specs by id ({ "corner_bank": { ... } }).' });
  const lots = [];
  list('lots').forEach((l, i) => {
    const path = `lots.${i}`; if (!isObj(l)) { issues.push({ path, message: `Lot ${i + 1} should be a group of settings ({ id, x, z, w, d, use }).` }); return; }
    uniq(path, l.id, 'lot');
    const n = { id: l.id, index: i, x: l.x, z: l.z, w: l.w, d: l.d, use: l.use ?? (l.building ? 'building' : 'yard'), facing: l.facing ?? 'south', setback: l.setback ?? 0, building: null, ref: null };
    for (const k of ['x', 'z', 'w', 'd']) if (!isInt(n[k]) || (k === 'w' || k === 'd' ? n[k] < 1 : false)) { issues.push({ path: `${path}.${k}`, message: `${nameOf(n)} needs ${k} as a whole number of cells${k === 'w' || k === 'd' ? ' (1 or more)' : ''}; it's ${JSON.stringify(l[k])}.` }); n[k] = k === 'w' || k === 'd' ? 1 : 0; }
    if (!TOWN_OPTIONS.uses.includes(n.use)) { issues.push({ path: `${path}.use`, message: `${nameOf(n)} has use ${JSON.stringify(n.use)}, which isn't one of the choices: ${TOWN_OPTIONS.uses.join(', ')}.` }); n.use = 'yard'; }
    if (!TOWN_OPTIONS.facings.includes(n.facing)) { issues.push({ path: `${path}.facing`, message: `${nameOf(n)} faces ${JSON.stringify(n.facing)}; use one of ${TOWN_OPTIONS.facings.join(', ')}.` }); n.facing = 'south'; }
    const SB = TOWN_OPTIONS.setback;
    if (typeof n.setback !== 'number' || n.setback < SB.min || n.setback > SB.max) { issues.push({ path: `${path}.setback`, message: `${nameOf(n)} has a setback of ${JSON.stringify(n.setback)}; use ${SB.min} to ${SB.max} m.` }); n.setback = 0; }
    if (n.use === 'building') {
      if (typeof l.building === 'string') {
        n.ref = l.building;
        if (lib[l.building]) n.building = lib[l.building];
        else issues.push({ path: `${path}.building`, lot: n.id, message: `${nameOf(n)} uses building "${l.building}", which isn't in this town's buildings or the library. Pick a building for it.` });
      } else if (isObj(l.building)) n.building = l.building;
      else issues.push({ path: `${path}.building`, lot: n.id, message: `${nameOf(n)} is for a building, but none is picked. Pick a building or an open use (${TOWN_OPTIONS.open_uses.join(', ')}).` });
      if (n.building) {
        const v = validateSpec({ kind: 'building', ...n.building, version: n.building.version ?? 1 });
        for (const e of v.errors) issues.push({ path: `${path}.building${e.path ? '.' + e.path : ''}`, lot: n.id, message: `The building on ${nameOf(n).toLowerCase()}: ${e.message}` });
      }
    } else if (l.building != null) issues.push({ path: `${path}.building`, lot: n.id, message: `${nameOf(n)} is a ${n.use}, so its building is ignored. Set its use to building or remove the building.` });
    lots.push(n);
  });
  const lotIds = new Set(lots.map((l) => l.id)), places = [];
  list('places').forEach((p, i) => {
    const path = `places.${i}`; if (!isObj(p)) { issues.push({ path, message: `Place ${i + 1} should be a group of settings ({ id, name, lot, tags }).` }); return; }
    uniq(path, p.id, 'place');
    if (typeof p.name !== 'string' || !p.name.trim()) issues.push({ path: `${path}.name`, message: `Place "${p.id}" needs a name (what people call it).` });
    const tags = Array.isArray(p.tags) ? p.tags : [];
    if (p.tags !== undefined && (!Array.isArray(p.tags) || tags.some((t) => typeof t !== 'string' || !/^[a-z0-9_]+$/.test(t)) || tags.length > TOWN_OPTIONS.max_tags)) issues.push({ path: `${path}.tags`, message: `Place "${p.id}" tags should be a list of up to ${TOWN_OPTIONS.max_tags} lowercase words (like ["food", "work"]).` });
    if (!lotIds.has(p.lot)) issues.push({ path: `${path}.lot`, message: `Place "${p.name || p.id}" is on lot ${JSON.stringify(p.lot)}, which isn't in this town. Pick one of its lots.` });
    places.push({ id: p.id, name: typeof p.name === 'string' ? p.name : String(p.id), lot: p.lot, tags: tags.filter((t) => typeof t === 'string'), index: i });
  });
  return { s, G, street, roads, walks, lots, places, lib };
}

// -------------------------------------------------------------------------------------------------------------------
// The plan

/**
 * Plan a town: pure data for nav, traffic and the game's places, plus the issues validate() reports. Never throws.
 * opts.library: { [id]: building spec } for lots that refer to buildings by id (the town's own `buildings` win).
 */
export function planTown(spec, opts = {}) {
  const issues = [], N = normalize(spec || {}, opts.library, issues), { G, street, roads, walks, lots, places } = N;
  const cell = G.cell, curb = street.curb, key = (x, z) => z * G.w + x, inGrid = (x, z) => x >= 0 && z >= 0 && x < G.w && z < G.h;
  const tiles = new Array(G.w * G.h).fill(T_EMPTY), owner = new Array(G.w * G.h).fill(null), surface = new Array(G.w * G.h).fill(null);
  const outside = [];

  // roads first, then sidewalks, then lots; report each clash once per pair of things
  const clash = new Map(); const report = (k, msg, path, cells, lot) => { const c = clash.get(k); if (c) c.cells.push(...cells); else { const e = { path, message: msg, cells: [...cells], ...(lot ? { lot } : {}) }; clash.set(k, e); issues.push(e); } };
  for (const r of roads) for (const [x, z] of r.cells) {
    if (!inGrid(x, z)) { outside.push({ what: `Road "${r.id}"`, path: `roads.${r.index}`, cell: [x, z] }); continue; }
    const k = key(x, z); tiles[k] = T_ROAD; owner[k] = r.id; surface[k] = r.surface;
  }
  for (const r of walks) for (const [x, z] of r.cells) {
    if (!inGrid(x, z)) { outside.push({ what: `Sidewalk "${r.id}"`, path: `sidewalks.${r.index}`, cell: [x, z] }); continue; }
    const k = key(x, z);
    if (tiles[k] === T_ROAD) { report(`w:${r.id}`, `Sidewalk "${r.id}" is painted over the road at ${cellName([x, z])}. A cell is road or sidewalk, not both: erase one.`, `sidewalks.${r.index}`, [[x, z]]); continue; }
    tiles[k] = T_WALK; owner[k] = r.id; surface[k] = r.surface;
  }
  for (const l of lots) {
    const cells = [];
    for (let z = l.z; z < l.z + l.d; z++) for (let x = l.x; x < l.x + l.w; x++) cells.push([x, z]);
    const out = cells.filter(([x, z]) => !inGrid(x, z));
    if (out.length) issues.push({ path: `lots.${l.index}`, lot: l.id, cells: cells.filter(([x, z]) => inGrid(x, z)), message: `${nameOf(l)} runs off the edge of the ${G.w} × ${G.h} grid (it covers ${cellName([l.x, l.z])} to ${cellName([l.x + l.w - 1, l.z + l.d - 1])}). Move or shrink it, or grow the grid.` });
    for (const [x, z] of cells) {
      if (!inGrid(x, z)) continue;
      const k = key(x, z), t = tiles[k];
      if (t === T_ROAD) report(`l:${l.id}:road`, `${nameOf(l)} overlaps the road at ${cellName([x, z])}. Shrink or move the lot, or erase the road there.`, `lots.${l.index}`, [[x, z]], l.id);
      else if (t === T_WALK) report(`l:${l.id}:walk`, `${nameOf(l)} overlaps the sidewalk at ${cellName([x, z])}. Shrink or move the lot, or erase the sidewalk there.`, `lots.${l.index}`, [[x, z]], l.id);
      else if (t === T_LOT) { const o = owner[k]; report(`l:${[o, l.id].sort().join(':')}`, `Lots "${o}" and "${l.id}" overlap at ${cellName([x, z])}. Lots can't share cells: shrink or move one.`, `lots.${l.index}`, [[x, z]], l.id); }
      else { tiles[k] = T_LOT; owner[k] = l.id; }
    }
  }
  const byPath = new Map(); for (const o of outside) (byPath.get(o.path) || byPath.set(o.path, { ...o, cells: [] }).get(o.path)).cells.push(o.cell);
  for (const o of byPath.values()) issues.push({ path: o.path, cells: [], message: `${o.what} goes off the edge of the ${G.w} × ${G.h} grid at ${o.cells.slice(0, 3).map(cellName).join(', ')}${o.cells.length > 3 ? ` and ${o.cells.length - 3} more` : ''}. Erase those cells or grow the grid.` });
  for (const e of clash.values()) { const seen = new Set(); e.cells = e.cells.filter(([x, z]) => { const k = `${x},${z}`; if (seen.has(k)) return false; seen.add(k); return true; }); }

  // connected road pieces (4-neighbour), the biggest is the main road
  const comp = (want) => {
    const id = new Array(tiles.length).fill(-1), parts = [];
    for (let k = 0; k < tiles.length; k++) {
      if (id[k] !== -1 || !want(k)) continue;
      const q = [k], part = []; id[k] = parts.length;
      while (q.length) { const c = q.pop(), x = c % G.w, z = (c / G.w) | 0; part.push([x, z]); for (const [a, b] of [[x + 1, z], [x - 1, z], [x, z + 1], [x, z - 1]]) { if (!inGrid(a, b)) continue; const n = key(a, b); if (id[n] === -1 && want(n)) { id[n] = parts.length; q.push(n); } } }
      parts.push(part);
    }
    return { id, parts };
  };
  const roadParts = comp((k) => tiles[k] === T_ROAD);
  const main = roadParts.parts.reduce((b, p, i) => (p.length > (roadParts.parts[b]?.length ?? -1) ? i : b), -1);
  roadParts.parts.forEach((p, i) => {
    if (i === main) return;
    const ids = [...new Set(p.map(([x, z]) => owner[key(x, z)]))], r = roads.find((rr) => rr.id === ids[0]);
    issues.push({ path: r ? `roads.${r.index}` : 'roads', cells: p, message: `A piece of road (${p.length} cell${p.length === 1 ? '' : 's'} from ${cellName(p[0])}${ids.length ? `, road "${ids.join('", "')}"` : ''}) isn't connected to the main road. Paint road cells to join it up, or erase it.` });
  });

  // walking network: roads, sidewalks and open lots people can cross; the part holding the main road is "in town"
  const lotById = new Map(lots.map((l) => [l.id, l]));
  const walkable = (k) => tiles[k] === T_ROAD || tiles[k] === T_WALK || (tiles[k] === T_LOT && TOWN_OPTIONS.walkable_uses.includes(lotById.get(owner[k])?.use));
  const walkParts = comp(walkable);
  const mainWalk = main >= 0 ? walkParts.id[key(...roadParts.parts[main][0])] : -1;
  const inTown = (x, z) => inGrid(x, z) && mainWalk >= 0 && walkParts.id[key(x, z)] === mainWalk;
  const tileAt = (x, z) => (inGrid(x, z) ? tiles[key(x, z)] : null);
  const kindAt = (x, z) => ({ [T_ROAD]: 'road', [T_WALK]: 'sidewalk', [T_LOT]: 'lot', [T_EMPTY]: 'empty' })[tileAt(x, z)] ?? 'outside';

  // lots: building placement, fit, doors
  const planLots = [], doors = [], footprints = [], placeOf = new Map(places.map((p) => [p.lot, p]));
  for (const l of lots) {
    const rect = { minX: l.x * cell, maxX: (l.x + l.w) * cell, minZ: l.z * cell, maxZ: (l.z + l.d) * cell };
    const pl = { id: l.id, use: l.use, cells: { x: l.x, z: l.z, w: l.w, d: l.d }, rect, place: placeOf.get(l.id)?.id ?? null, building: null };
    if (l.use === 'building' && l.building) {
      const b = placeBuilding(rect, l.building, l.facing, l.setback);
      const dcell = doorCell(b.door, rect, cell);
      const onto = kindAt(...dcell);
      const door = { lot: l.id, place: pl.place, x: b.door.x, z: b.door.z, heading: b.door.heading, outside: b.door.outside, side: b.door.side, cell: dcell, onto: onto === 'road' || onto === 'sidewalk' ? onto : null, width: b.door.width };
      pl.building = { id: b.spec.id, ref: l.ref, spec: b.spec, x: b.x, z: b.z, y: curb, heading: b.heading, facing: l.facing, setback: l.setback, rect: b.rect, door, fits: b.fits };
      footprints.push({ lot: l.id, ...b.rect });
      doors.push(door);
      if (!b.fits) {
        const { w, d, along, deep } = b.size, needW = Math.ceil(w / cell - 1e-6), needD = Math.ceil((d + l.setback) / cell - 1e-6);
        const turned = l.facing === 'east' || l.facing === 'west';
        issues.push({ path: `lots.${l.index}.building`, lot: l.id, message: `${b.spec.name || b.spec.id} (${fmt(w)} m wide, ${fmt(d)} m deep${l.setback ? `, set back ${fmt(l.setback)} m` : ''}) doesn't fit ${nameOf(l).toLowerCase()}, which is ${fmt(along)} m across and ${fmt(deep)} m deep facing ${l.facing}. Make the lot at least ${turned ? needD : needW} × ${turned ? needW : needD} cells, or pick a smaller building.` });
      }
      if (!door.onto) issues.push({ path: `lots.${l.index}.facing`, lot: l.id, cells: inGrid(...dcell) ? [dcell] : [], message: `The door of ${b.spec.name || b.spec.id} on ${nameOf(l).toLowerCase()} opens onto ${onto === 'lot' ? `lot "${owner[key(...dcell)]}"` : onto === 'outside' ? 'the edge of the map' : 'bare ground'} at ${cellName(dcell)}, not a road or sidewalk. Turn it (auto-face), or paint a sidewalk there.` });
    }
    planLots.push(pl);
  }

  // places: reachable from the main road on foot
  for (const p of places) {
    const l = lotById.get(p.lot); if (!l) continue;
    const pl = planLots.find((q) => q.id === l.id);
    let ok;
    if (l.use === 'building') { const d = pl.building?.door; ok = !!(d && d.onto && inTown(...d.cell)); }
    else {
      ok = false;
      for (let z = l.z - 1; z <= l.z + l.d && !ok; z++) for (let x = l.x - 1; x <= l.x + l.w && !ok; x++) {
        const edge = (z === l.z - 1 || z === l.z + l.d) !== (x === l.x - 1 || x === l.x + l.w); // 4-neighbours, not corners
        if (edge && inTown(x, z)) ok = true;
      }
    }
    if (!ok) {
      const why = main < 0 ? 'the town has no road yet' : l.use === 'building' ? (pl.building?.door?.onto ? 'its door opens onto a street that isn\'t joined to the main road' : 'its door doesn\'t open onto a road or sidewalk') : 'the lot doesn\'t touch a road, sidewalk or open lot joined to the main road';
      issues.push({ path: `places.${p.index}`, lot: l.id, cells: pl.building?.door ? [pl.building.door.cell].filter(([x, z]) => inGrid(x, z)) : [], message: `Nobody can reach ${p.name} (on ${nameOf(l).toLowerCase()}): ${why}.` });
    }
  }

  // walkable rects (metres, with their y), drawn from cell runs; building lots give the yard around the footprint
  const W = [], m = (r, y, kind, extra = {}) => ({ minX: r.x * cell, maxX: (r.x + r.w) * cell, minZ: r.z * cell, maxZ: (r.z + r.d) * cell, y, kind, ...extra });
  const cellsOf = (t) => { const out = []; for (let k = 0; k < tiles.length; k++) if (tiles[k] === t) out.push([k % G.w, (k / G.w) | 0]); return out; };
  const roadCells = cellsOf(T_ROAD), walkCells = cellsOf(T_WALK);
  for (const r of cellRects(roadCells)) W.push(m(r, 0, 'road'));
  for (const r of cellRects(walkCells)) W.push(m(r, curb, 'sidewalk'));
  for (const pl of planLots) {
    if (TOWN_OPTIONS.walkable_uses.includes(pl.use)) W.push({ ...pl.rect, y: curb, kind: pl.use, lot: pl.id });
    else if (pl.building) for (const r of rectMinus(pl.rect, pl.building.rect)) W.push({ ...r, y: curb, kind: 'yard', lot: pl.id });
  }

  // road graph: a node per road cell that ends, turns or branches; straight runs between them become one edge
  const graph = roadGraph(tiles, G, T_ROAD);
  const surfaces = {};
  for (const [x, z] of roadCells) surfaces[`${x},${z}`] = surface[key(x, z)];

  return {
    id: N.s.id, name: N.s.name, seed: N.s.seed,
    grid: { ...G }, size: { x: G.w * cell, z: G.h * cell }, center: { x: (G.w * cell) / 2, z: (G.h * cell) / 2 },
    levels: { road: 0, sidewalk: curb, lot: curb }, ground: street.ground,
    tiles: tiles.map((t) => ['empty', 'road', 'sidewalk', 'lot'][t]),
    roads: roads.map((r) => ({ id: r.id, surface: r.surface, cells: r.cells.filter(([x, z]) => inGrid(x, z)) })),
    sidewalks: walks.map((r) => ({ id: r.id, surface: r.surface, cells: r.cells.filter(([x, z]) => inGrid(x, z) && tiles[key(x, z)] === T_WALK) })),
    lots: planLots, places: places.map((p) => ({ id: p.id, name: p.name, lot: p.lot, tags: p.tags, door: planLots.find((l) => l.id === p.lot)?.building?.door ?? null })),
    doors, footprints, walkable: W, graph, road_pieces: roadParts.parts.length,
    issues,
  };
}

/** The first cell outside the lot in front of a door (stepping out along its normal). */
function doorCell(door, rect, cell) {
  let x = door.x, z = door.z; const step = cell * TOWN_PLAN.door_step;
  for (let i = 0; i < 64; i++) {
    x += door.normal.x * step; z += door.normal.z * step;
    if (x < rect.minX || x >= rect.maxX || z < rect.minZ || z >= rect.maxZ) break;
  }
  return [Math.floor(x / cell), Math.floor(z / cell)];
}

/** rect minus an inner rect, as up to four rects (north and south bands full width, east and west between). */
function rectMinus(o, i) {
  const c = { minX: Math.max(o.minX, i.minX), maxX: Math.min(o.maxX, i.maxX), minZ: Math.max(o.minZ, i.minZ), maxZ: Math.min(o.maxZ, i.maxZ) };
  const out = [], add = (r) => { if (r.maxX - r.minX > 1e-6 && r.maxZ - r.minZ > 1e-6) out.push(r); };
  if (c.minX >= c.maxX || c.minZ >= c.maxZ) return [o];
  add({ minX: o.minX, maxX: o.maxX, minZ: o.minZ, maxZ: c.minZ });
  add({ minX: o.minX, maxX: o.maxX, minZ: c.maxZ, maxZ: o.maxZ });
  add({ minX: o.minX, maxX: c.minX, minZ: c.minZ, maxZ: c.maxZ });
  add({ minX: c.maxX, maxX: o.maxX, minZ: c.minZ, maxZ: c.maxZ });
  return out;
}

function roadGraph(tiles, G, T) {
  const cell = 1, is = (x, z) => x >= 0 && z >= 0 && x < G.w && z < G.h && tiles[z * G.w + x] === T;
  const nb = (x, z) => [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([a, b]) => is(x + a, z + b));
  const node = new Map(), nodes = [], edges = [];
  const isNode = (x, z) => { const n = nb(x, z); return n.length !== 2 || n[0][0] !== -n[1][0] || n[0][1] !== -n[1][1]; };
  for (let z = 0; z < G.h; z++) for (let x = 0; x < G.w; x++) if (is(x, z) && isNode(x, z)) { node.set(`${x},${z}`, nodes.length); nodes.push({ id: nodes.length, cell: [x, z], x: (x + 0.5) * G.cell, z: (z + 0.5) * G.cell }); }
  // a closed loop with no ends or turns would have no nodes: seed one
  for (let z = 0; z < G.h && !nodes.length; z++) for (let x = 0; x < G.w; x++) if (is(x, z)) { node.set(`${x},${z}`, 0); nodes.push({ id: 0, cell: [x, z], x: (x + 0.5) * G.cell, z: (z + 0.5) * G.cell }); break; }
  const seen = new Set();
  for (const n of nodes) for (const [a, b] of nb(...n.cell)) {
    let x = n.cell[0] + a, z = n.cell[1] + b, len = 1;
    while (!node.has(`${x},${z}`)) { x += a; z += b; len++; }
    const m = node.get(`${x},${z}`), k = n.id < m ? `${n.id}:${m}:${a !== 0}` : `${m}:${n.id}:${a !== 0}`;
    if (m === n.id || seen.has(k)) continue; seen.add(k);
    edges.push([n.id, m, len * cell * G.cell]);
  }
  return { nodes, edges };
}

/** validate()'s town checks: the plan's issues. */
export function checkTown(spec, opts = {}) { return planTown(spec, opts).issues; }

// -------------------------------------------------------------------------------------------------------------------
// Editing helpers (pure: each returns a new spec). The studio uses these; a game's own editor can too.

/** Turn each building lot (or only `lotIds`) so its front faces the nearest road and its door opens onto a street. */
export function autoFace(spec, opts = {}) {
  const plan = planTown(spec, opts), G = plan.grid, tile = (x, z) => (x >= 0 && z >= 0 && x < G.w && z < G.h ? plan.tiles[z * G.w + x] : 'outside');
  const street = (x, z) => tile(x, z) === 'road' || tile(x, z) === 'sidewalk';
  const only = opts.lots ? new Set(opts.lots) : null, lib = { ...(opts.library || {}), ...(isObj(spec.buildings) ? spec.buildings : {}) };
  const lots = (spec.lots || []).map((l) => {
    if (!isObj(l) || (only && !only.has(l.id))) return l;
    const b = typeof l.building === 'string' ? lib[l.building] : isObj(l.building) ? l.building : null;
    if ((l.use ?? 'building') !== 'building' || !b || ![l.x, l.z, l.w, l.d].every(isInt)) return l;
    const rect = { minX: l.x * G.cell, maxX: (l.x + l.w) * G.cell, minZ: l.z * G.cell, maxZ: (l.z + l.d) * G.cell };
    let best = null;
    for (const facing of TOWN_OPTIONS.facings) {
      const p = placeBuilding(rect, b, facing, l.setback ?? 0), dc = doorCell(p.door, rect, G.cell), [fx, fz] = TOWN_PLAN.facing_dir[facing];
      // distance from the front edge out to the nearest road or sidewalk, over the cells along that edge
      let dist = TOWN_PLAN.autoface_reach + 1;
      const edge = fx ? Array.from({ length: l.d }, (_, i) => [fx > 0 ? l.x + l.w - 1 : l.x, l.z + i]) : Array.from({ length: l.w }, (_, i) => [l.x + i, fz > 0 ? l.z + l.d - 1 : l.z]);
      for (const [ex, ez] of edge) for (let k = 1; k <= TOWN_PLAN.autoface_reach && k < dist; k++) if (tile(ex + fx * k, ez + fz * k) === 'road' || (k === 1 && street(ex + fx, ez + fz))) { dist = k; break; }
      const score = (street(...dc) ? 0 : 100) + (p.fits ? 0 : 50) + dist + (facing === l.facing ? -0.01 : 0);
      if (!best || score < best.score) best = { facing, score };
    }
    return best && best.facing !== l.facing ? { ...l, facing: best.facing } : l;
  });
  return { ...spec, lots };
}

/** Which road, sidewalk or lot owns a cell: { kind: 'road' | 'sidewalk' | 'lot' | null, id, index }. */
export function whatIsAt(spec, x, z) {
  for (const [kind, list] of [['lot', spec.lots], ['sidewalk', spec.sidewalks], ['road', spec.roads]]) {
    for (let i = 0; i < (list || []).length; i++) {
      const it = list[i]; if (!isObj(it)) continue;
      if (kind === 'lot' ? x >= it.x && x < it.x + it.w && z >= it.z && z < it.z + it.d : cellsOfItem(it).some(([a, b]) => a === x && b === z)) return { kind, id: it.id, index: i };
    }
  }
  return { kind: null, id: null, index: -1 };
}
const cellsOfItem = (r) => (Array.isArray(r.points) ? rasterPolyline(r.points.filter((p) => Array.isArray(p) && p.length === 2), r.width ?? 1) : Array.isArray(r.cells) ? r.cells : []);

/** A fresh id like `${base}_3` that nothing in the town uses yet. */
export function freshId(spec, base) {
  const used = new Set([...(spec.roads || []), ...(spec.sidewalks || []), ...(spec.lots || []), ...(spec.places || [])].map((i) => i?.id));
  for (let n = 1; ; n++) if (!used.has(`${base}_${n}`)) return `${base}_${n}`;
}

/**
 * Paint cells as road or sidewalk (kind 'road' | 'sidewalk') with a surface: they leave whatever road or sidewalk held
 * them and join a piece of that kind and surface (a new one if there is none). Polyline pieces they touch become cells.
 */
export function paintCells(spec, kind, cells, surface) {
  const cleared = eraseCells(spec, cells, { lots: false });
  const listKey = kind === 'road' ? 'roads' : 'sidewalks', list = [...(cleared[listKey] || [])];
  let i = list.findIndex((r) => isObj(r) && Array.isArray(r.cells) && !r.points && r.surface === surface);
  if (i < 0) { list.push({ id: freshId(cleared, kind === 'road' ? `${surface}_road` : `${surface}_walk`), surface, cells: [] }); i = list.length - 1; }
  const have = new Set(list[i].cells.map(([x, z]) => `${x},${z}`)), add = cells.filter(([x, z]) => !have.has(`${x},${z}`));
  list[i] = { ...list[i], cells: [...list[i].cells, ...add.map(([x, z]) => [x, z])] };
  return { ...cleared, [listKey]: list };
}

/** Erase cells from roads and sidewalks (and, with lots: true, delete lots that cover them). Empty pieces go away. */
export function eraseCells(spec, cells, { lots = true } = {}) {
  const gone = new Set(cells.map(([x, z]) => `${x},${z}`)), out = { ...spec };
  for (const k of ['roads', 'sidewalks']) {
    if (!Array.isArray(spec[k])) continue;
    out[k] = spec[k].map((r) => {
      if (!isObj(r)) return r;
      const all = cellsOfItem(r), keep = all.filter(([x, z]) => !gone.has(`${x},${z}`));
      if (keep.length === all.length) return r;
      const { points, width, ...rest } = r; return { ...rest, cells: keep };
    }).filter((r) => !isObj(r) || cellsOfItem(r).length);
  }
  if (lots && Array.isArray(spec.lots)) {
    const dead = new Set(spec.lots.filter((l) => isObj(l) && cells.some(([x, z]) => x >= l.x && x < l.x + l.w && z >= l.z && z < l.z + l.d)).map((l) => l.id));
    out.lots = spec.lots.filter((l) => !dead.has(l?.id));
    if (Array.isArray(spec.places)) out.places = spec.places.filter((p) => !dead.has(p?.lot));
  }
  return out;
}
