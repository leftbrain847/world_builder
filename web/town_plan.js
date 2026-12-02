// The town's ground plan at person scale: roads, sidewalks, building footprints, which way each building faces, where
// its door is, where people can walk, the routes they take and how the camera stays out of walls.
// Pure (no three.js, no DOM), so it runs in node tests. Everything is in metres: map cell (x, y) is at (x*U, y*U) as
// (x, z), the same frame the City view's town is built in (web/town.js), so the City view and the street views share it.

/** How each place looks: a facade spec for street3d's building(), or a special kind. Keyed by the lens's place keys. */
export const LOOK = {
  cityhall: { floors: 3, wall: 'stone', trim: 'stone', sign: ['#e9e0c8', '#3a1d16'] },
  bank: { floors: 2, wall: 'stone', trim: 'stone', sign: ['#14202c', '#d9c38a'] },
  clarion: { floors: 2, wall: 'brick2', trim: 'stone', sign: ['#1f2a24', '#e8d9a8'] },
  precinct: { floors: 2, wall: 'brick', trim: 'stone', sign: ['#14202c', '#d9c38a'] },
  diner: { floors: 1, wall: 'plaster', trim: 'stone', sign: ['#5b1f18', '#f0e2b6'], awning: ['#7c2a22', '#e9dfc8'] },
  jazz: { floors: 2, wall: 'brick2', trim: 'stone', sign: ['#14202c', '#d9c38a'], awning: ['#24364f', '#e8e0cb'] },
  backroom: { floors: 1, wall: 'wood', trim: 'wood3', sign: ['#1f2a24', '#e8d9a8'], awning: ['#2f4b3a', '#e6dcc3'] },
  warehouse: { floors: 2, wall: 'wood2', trim: 'wood3', sign: ['#e9e0c8', '#3a1d16'] },
  board1: { floors: 2, wall: 'wood', trim: 'wood3' },
  board2: { floors: 2, wall: 'wood2', trim: 'wood3' },
  tenA: { floors: 2, wall: 'brick', trim: 'stone' },
  tenB: { floors: 2, wall: 'brick2', trim: 'stone' },
  elm1: { floors: 2, wall: 'plaster', trim: 'stone', awning: ['#2f4b3a', '#e6dcc3'] },
  elm2: { kind: 'houses' }, hill: { kind: 'houses' },
  church: { kind: 'church' }, ironworks: { kind: 'works' }, docks: { kind: 'docks' }, railyard: { kind: 'rail' }, park: { kind: 'park' }, market: { kind: 'market' },
};

export const TOWN = {
  metresPerCell: 2.5, // one map cell in metres: roads ~6.5 m, City Hall ~17 x 12 m, a boarding house ~10 x 10 m
  road: { width: 2.6, curb: 0.15, apron: 0.45, startX: 3.6 }, // road width and the sidewalk apron round buildings in cells, curb height in metres
  sidewalk: 0.8, // cells of raised sidewalk along each side of every road (cut where roads cross)
  inset: 0.4, // m: walls stand this far inside their place's map rect
  floors: { home: 2, work: 2 },
  open: ['park', 'docks', 'railyard', 'market'], // open-air places: people stand in them, no building, no door
  faceReach: 3, // cells: a building faces south (toward the City view's camera) when a road is this close to that side
  margin: 2, // cells of walkable land kept round the map's edges
  grid: 1, // m: the walk grid's cell
  clearance: 0.4, // m that walkers keep from walls
  cost: { walk: 1, road: 4, open: 1, land: 2.4 }, // route cost per metre: people keep to the sidewalks and cross the roads at the crossings
  crosswalk: 2.4, // m: a zebra crossing's width, on each road just outside every crossroads
  camGap: 0.3, // m the camera keeps from walls
  door: { out: 0.25, stand: 1.6, halfWidth: 0.8, height: 2.6 }, // m: the door's tap target in front of the facade (half width, height), and the spot on the pavement where people stand to go in
  roomHeight: 10, // m: a footprint's height until the town builder sets it
  propStrip: 0.5, // m along each edge of a sidewalk where lamps, poles, hydrants and crates may stand; the middle is the walking line
  minGap: 0.5, // m: the least space between two buildings' walls
  frontReach: 1.5, // m: how far a building's fittings (awning, steps, name board) may reach past its lot over the sidewalk; back and sides stay inside
};

const FACING = { S: 0, E: Math.PI / 2, N: Math.PI, W: -Math.PI / 2 }; // rotation about y: local +z (the facade's outward side) -> world

/** Building height (m) for a facade spec with this many floors; the same rule street3d's building() is given. */
export const floorsHeight = (floors) => (floors === 1 ? 5.4 : 4.2 + (floors - 1) * 3.4 + 0.6);

/** Cut a 1-D interval [a, b] by others: returns what's left, as [a, b] pairs. */
export function cutInterval(a, b, cuts) {
  let out = [[a, b]];
  for (const [c, d] of cuts) {
    const next = [];
    for (const [x, y] of out) {
      if (d <= x || c >= y) { next.push([x, y]); continue; }
      if (c > x) next.push([x, c]);
      if (d < y) next.push([d, y]);
    }
    out = next;
  }
  return out.filter(([x, y]) => y - x > 1e-6);
}

const inRect = (r, x, z, m = 0) => x > r[0] - m && x < r[2] + m && z > r[1] - m && z < r[3] + m;

/** Which side a building's front faces: south when a road runs close by there, else the side nearest a road. */
export function facingOf(rect, roads, reach) {
  const [x0, z0, x1, z1] = rect;
  const gap = { S: Infinity, N: Infinity, E: Infinity, W: Infinity };
  for (const r of roads) { // only a road running along a side counts for that side
    const alongX = r[2] - r[0] > r[3] - r[1];
    if (alongX && r[0] < x1 && r[2] > x0) {
      if (r[3] > z1) gap.S = Math.min(gap.S, Math.max(0, r[1] - z1));
      if (r[1] < z0) gap.N = Math.min(gap.N, Math.max(0, z0 - r[3]));
    }
    if (!alongX && r[1] < z1 && r[3] > z0) {
      if (r[2] > x1) gap.E = Math.min(gap.E, Math.max(0, r[0] - x1));
      if (r[0] < x0) gap.W = Math.min(gap.W, Math.max(0, x0 - r[2]));
    }
  }
  if (gap.S <= reach) return 'S';
  return Object.keys(gap).reduce((a, b) => (gap[b] < gap[a] ? b : a), 'S');
}

/** Where a building's door stands along its facade (m from the facade's centre, + is to the right seen from outside). */
export function doorAlong(kind, fw) {
  if (kind === 'church') return 0;
  if (kind === 'works') return -fw * 0.18;
  if (kind === 'houses') { const n = Math.max(1, Math.round(fw / 6.5)), hw = fw / n; return -fw / 2 + hw / 2 - (hw - 1) / 4; }
  return (fw - 1.4) / 2 - 0.575; // a shopfront: building()'s door is at the right of the display window
}

/**
 * The plan of the town. opts: { streetsX, streetsY } (map cells, as the 2D map draws them) and any TOWN overrides.
 * Returns roads, sidewalks, crosswalks, places (with facing, footprint and door), doors, and the walk grid.
 */
export function makePlan(world, opts = {}) {
  const C = { ...TOWN, ...opts, road: { ...TOWN.road, ...(opts.road ?? {}) }, cost: { ...TOWN.cost, ...(opts.cost ?? {}) }, door: { ...TOWN.door, ...(opts.door ?? {}) } };
  const U = C.metresPerCell, L = world.land, W = L.w, H = L.h, R = C.road, mg = C.margin * U;
  const half = (R.width * U) / 2, sw = C.sidewalk * U;
  const roads = [], sidewalks = [];
  const vx = (opts.streetsX ?? []).map((x) => (x + 0.45) * U), hz = (opts.streetsY ?? []).map((y) => (y + 0.45) * U);
  const hx0 = R.startX * U, hx1 = (W + C.margin) * U;
  for (const cx of vx) roads.push([cx - half, -mg, cx + half, H * U + mg]);
  for (const cz of hz) roads.push([hx0, cz - half, hx1, cz + half]);
  // sidewalks along both sides of every road, cut where another road crosses
  for (const cx of vx) for (const s of [-1, 1]) {
    const a = s < 0 ? cx - half - sw : cx + half, b = a + sw;
    for (const [z0, z1] of cutInterval(-mg, H * U + mg, hz.map((cz) => [cz - half, cz + half]))) sidewalks.push([a, z0, b, z1]);
  }
  for (const cz of hz) for (const s of [-1, 1]) {
    const a = s < 0 ? cz - half - sw : cz + half, b = a + sw;
    for (const [x0, x1] of cutInterval(hx0, hx1, vx.map((cx) => [cx - half, cx + half]))) sidewalks.push([x0, a, x1, b]);
  }
  // zebra crossings: a strip across each road just outside every crossroads (people walk there at sidewalk cost)
  const crosswalks = [];
  for (const cx of vx) for (const cz of hz) {
    if (cx < hx0) continue;
    for (const s of [-1, 1]) {
      const z0 = s < 0 ? cz - half - C.crosswalk : cz + half; crosswalks.push([cx - half, z0, cx + half, z0 + C.crosswalk]);
      const x0 = s < 0 ? cx - half - C.crosswalk : cx + half; if (x0 >= hx0) crosswalks.push([x0, cz - half, x0 + C.crosswalk, cz + half]);
    }
  }
  const open = new Set(C.open);
  const places = world.places.map((p) => {
    const look = LOOK[p.key] ?? (p.props.includes('home') ? { floors: C.floors.home, wall: 'brick', trim: 'stone' } : { floors: C.floors.work, wall: 'brick2', trim: 'stone' });
    const kind = look.kind ?? 'shop';
    const rect = [p.x * U, p.y * U, (p.x + p.w) * U, (p.y + p.h) * U];
    const isOpen = open.has(p.key);
    const out = { id: p.id, key: p.key, name: p.name, look, kind, rect, open: isOpen, facing: 'S', rot: 0, footprint: null, door: null, apron: isOpen ? null : [rect[0] - R.apron * U, rect[1] - R.apron * U, rect[2] + R.apron * U, rect[3] + R.apron * U] };
    if (isOpen) return out;
    const f = facingOf(rect, roads, C.faceReach * U);
    out.facing = f; out.rot = FACING[f];
    const ins = C.inset;
    out.footprint = { rect: [rect[0] + ins, rect[1] + ins, rect[2] - ins, rect[3] - ins], h: C.roomHeight, placeId: p.id };
    // the facade: its centre on the ground, its width and depth, and the frame that turns local (x along, z out) into world
    const ew = f === 'E' || f === 'W';
    const fw = (ew ? rect[3] - rect[1] : rect[2] - rect[0]) - 2 * ins, fd = (ew ? rect[2] - rect[0] : rect[3] - rect[1]) - 2 * ins;
    const cx = (rect[0] + rect[2]) / 2, cz = (rect[1] + rect[3]) / 2;
    const fc = f === 'S' ? [cx, rect[3] - ins] : f === 'N' ? [cx, rect[1] + ins] : f === 'E' ? [rect[2] - ins, cz] : [rect[0] + ins, cz];
    const c = Math.cos(out.rot), s = Math.sin(out.rot);
    out.facade = { x: fc[0], z: fc[1], w: fw, d: fd, toWorld: (lx, lz) => ({ x: fc[0] + lx * c + lz * s, z: fc[1] - lx * s + lz * c }) };
    const along = doorAlong(kind, fw);
    const d = out.facade.toWorld(along, C.door.out), st = out.facade.toWorld(along, C.door.stand);
    out.door = { placeId: p.id, key: p.key, name: p.name, x: d.x, z: d.z, sx: st.x, sz: st.z, nx: s, nz: c, facing: f, along };
    return out;
  });
  const footprints = places.filter((p) => p.footprint).map((p) => p.footprint);
  const doors = places.filter((p) => p.door).map((p) => p.door);
  const plan = { C, U, W, H, roads, sidewalks, crosswalks, places, footprints, doors, bounds: { minX: -mg, minZ: -mg, maxX: (W + C.margin) * U, maxZ: (H + C.margin) * U } };
  plan.grid = makeGrid(plan, world);
  return plan;
}

/** Mark a rect (m) as somewhere people can't walk (a parked truck). */
export function blockRect(plan, rect) {
  const G = plan.grid, m = plan.C.clearance + G.g / 2;
  for (let j = 0; j < G.nz; j++) for (let i = 0; i < G.nx; i++) { const c = centre(G, i, j); if (inRect(rect, c.x, c.z, m)) G.cost[j * G.nx + i] = 0; }
  (plan.blocks ??= []).push(rect);
}

/** A place's plan entry by place id. */
export const placeOf = (plan, id) => plan.places.find((p) => p.id === id) ?? null;

// ---------------------------------------------------------------- the walk grid
function makeGrid(plan, world) {
  const { C, U, bounds } = plan, g = C.grid, L = world.land;
  const nx = Math.ceil((bounds.maxX - bounds.minX) / g), nz = Math.ceil((bounds.maxZ - bounds.minZ) / g);
  const cost = new Float32Array(nx * nz); // 0 = can't walk there
  const water = (x, z) => { const cx = Math.floor(x / U), cy = Math.floor(z / U); if (cx < 0) return true; const i = Math.min(L.h - 1, Math.max(0, cy)) * L.w + Math.min(L.w - 1, cx); return L.height[i] < L.baseLevel + 0.02; };
  const openRects = plan.places.filter((p) => p.open).map((p) => p.rect);
  const aprons = plan.places.filter((p) => p.apron).map((p) => p.apron);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const x = bounds.minX + (i + 0.5) * g, z = bounds.minZ + (j + 0.5) * g;
    let c = C.cost.land;
    if (plan.roads.some((r) => inRect(r, x, z))) c = C.cost.road;
    if (openRects.some((r) => inRect(r, x, z))) c = C.cost.open;
    if (plan.sidewalks.some((r) => inRect(r, x, z)) || aprons.some((r) => inRect(r, x, z)) || plan.crosswalks.some((r) => inRect(r, x, z))) c = C.cost.walk;
    if (water(x, z) && !openRects.some((r) => inRect(r, x, z))) c = 0;
    if (plan.footprints.some((f) => inRect(f.rect, x, z, C.clearance + g / 2))) c = 0; // the whole cell keeps its distance
    cost[j * nx + i] = c;
  }
  return { nx, nz, g, x0: bounds.minX, z0: bounds.minZ, cost };
}
const cellOf = (G, x, z) => [Math.floor((x - G.x0) / G.g), Math.floor((z - G.z0) / G.g)];
const centre = (G, i, j) => ({ x: G.x0 + (i + 0.5) * G.g, z: G.z0 + (j + 0.5) * G.g });
const costAt = (G, i, j) => (i < 0 || j < 0 || i >= G.nx || j >= G.nz ? 0 : G.cost[j * G.nx + i]);

/** Can someone stand here? */
export function walkable(plan, x, z) { const [i, j] = cellOf(plan.grid, x, z); return costAt(plan.grid, i, j) > 0; }

/** The nearest spot people can stand on (the point itself when it already is one). */
export function nearestWalkable(plan, x, z, maxR = 60) {
  if (walkable(plan, x, z)) return { x, z };
  const G = plan.grid, [ci, cj] = cellOf(G, x, z);
  for (let r = 1; r <= maxR; r++) {
    let best = null, bd = Infinity;
    for (let j = cj - r; j <= cj + r; j++) for (let i = ci - r; i <= ci + r; i++) {
      if (Math.max(Math.abs(i - ci), Math.abs(j - cj)) !== r || costAt(G, i, j) <= 0) continue;
      const p = centre(G, i, j), d = Math.hypot(p.x - x, p.z - z); if (d < bd) { bd = d; best = p; }
    }
    if (best) return best;
  }
  return { x, z };
}

/** A route on foot from a to b ([{x, z}, ...], a first, b last), round buildings and water, keeping to the sidewalks. */
export function findPath(plan, a, b) {
  const G = plan.grid, s = nearestWalkable(plan, a.x, a.z), e = nearestWalkable(plan, b.x, b.z);
  const [si, sj] = cellOf(G, s.x, s.z), [ei, ej] = cellOf(G, e.x, e.z);
  const N = G.nx * G.nz, gs = new Float32Array(N).fill(Infinity), from = new Int32Array(N).fill(-1), done = new Uint8Array(N);
  const start = sj * G.nx + si, goal = ej * G.nx + ei;
  const heap = [], push = (f, k) => { heap.push([f, k]); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
  const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
  const minC = Math.min(plan.C.cost.walk, plan.C.cost.open, plan.C.cost.road);
  const h = (i, j) => Math.hypot(i - ei, j - ej) * minC;
  gs[start] = 0; push(h(si, sj), start);
  while (heap.length) {
    const [, k] = pop(); if (done[k]) continue; done[k] = 1; if (k === goal) break;
    const i = k % G.nx, j = (k - i) / G.nx, ck = G.cost[k];
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      if (!di && !dj) continue;
      const ni = i + di, nj = j + dj, c = costAt(G, ni, nj); if (c <= 0) continue;
      if (di && dj && (costAt(G, i + di, j) <= 0 || costAt(G, i, j + dj) <= 0)) continue; // no cutting corners of walls
      const nk = nj * G.nx + ni, step = (di && dj ? Math.SQRT2 : 1) * (c + ck) / 2, ng = gs[k] + step;
      if (ng < gs[nk]) { gs[nk] = ng; from[nk] = k; push(ng + h(ni, nj), nk); }
    }
  }
  if (!done[goal]) return [{ x: s.x, z: s.z }];
  const cells = []; for (let k = goal; k !== -1; k = from[k]) cells.push(k); cells.reverse();
  const pts = cells.map((k) => centre(G, k % G.nx, Math.floor(k / G.nx))), cs = cells.map((k) => G.cost[k]);
  // string-pull: skip corners where a straight line stays walkable and no dearer than the ground it replaces
  const out = [{ x: s.x, z: s.z }];
  const clear = (p, q, maxCost) => { const d = Math.hypot(q.x - p.x, q.z - p.z), n = Math.ceil(d / (G.g * 0.4)) + 1;
    for (let t = 0; t <= n; t++) { const x = p.x + (q.x - p.x) * t / n, z = p.z + (q.z - p.z) * t / n, [i, j] = cellOf(G, x, z), c = costAt(G, i, j); if (c <= 0 || c > maxCost + 1e-6) return false; } return true; };
  let maxC = cs[0];
  for (let k = 1; k < pts.length; k++) {
    maxC = Math.max(maxC, cs[k]);
    if (!clear(out[out.length - 1], pts[k], maxC)) { out.push(pts[k - 1]); maxC = Math.max(cs[k - 1], cs[k]); }
  }
  out.push({ x: e.x, z: e.z });
  // drop a duplicate start/end
  return out.filter((p, i) => i === 0 || Math.hypot(p.x - out[i - 1].x, p.z - out[i - 1].z) > 1e-3);
}

/** Length of a route in metres. */
export const pathLength = (pts) => pts.reduce((s, p, i) => (i ? s + Math.hypot(p.x - pts[i - 1].x, p.z - pts[i - 1].z) : 0), 0);

/** Push a point out of any building it stands in (kept margin m from the walls). */
export function clampOut(plan, x, z, margin = plan.C.clearance) {
  for (let pass = 0; pass < 3; pass++) {
    let moved = false;
    for (const f of plan.footprints) {
      const r = f.rect; if (!inRect(r, x, z, margin)) continue;
      const d = [x - (r[0] - margin), r[2] + margin - x, z - (r[1] - margin), r[3] + margin - z], k = d.indexOf(Math.min(...d));
      if (k === 0) x = r[0] - margin; else if (k === 1) x = r[2] + margin; else if (k === 2) z = r[1] - margin; else z = r[3] + margin;
      moved = true;
    }
    if (!moved) break;
  }
  return { x, z };
}

/**
 * Keep a camera out of buildings: from the point it looks at (outside every building) toward where it wants to be,
 * it stops short of the first wall in the way (gap m before it). A camera above a roof is free.
 */
export function cameraClamp(plan, from, to, gap = plan.C.camGap) {
  let tMin = 1;
  const dx = to.x - from.x, dy = to.y - from.y, dz = to.z - from.z;
  for (const f of plan.footprints) {
    const r = f.rect, x0 = r[0] - gap, x1 = r[2] + gap, z0 = r[1] - gap, z1 = r[3] + gap;
    let t0 = 0, t1 = tMin;
    for (const [p, d, lo, hi] of [[from.x, dx, x0, x1], [from.z, dz, z0, z1]]) {
      if (Math.abs(d) < 1e-9) { if (p <= lo || p >= hi) { t0 = 2; break; } continue; }
      let a = (lo - p) / d, b = (hi - p) / d; if (a > b) [a, b] = [b, a];
      t0 = Math.max(t0, a); t1 = Math.min(t1, b); if (t0 > t1) break;
    }
    if (t0 > t1 || t0 >= tMin) continue;
    // inside the rect from t0: blocked only while the camera is below the roof (plus the gap)
    const top = f.h + gap, y0 = from.y + dy * t0, y1 = from.y + dy * t1;
    if (y0 >= top && y1 >= top) continue;
    let tHit = t0;
    if (y0 >= top) tHit = t0 + (t1 - t0) * (y0 - top) / Math.max(1e-9, y0 - y1); // comes down onto the roof part way in
    tMin = Math.max(0, Math.min(tMin, tHit));
  }
  const p = { x: from.x + dx * tMin, y: from.y + dy * tMin, z: from.z + dz * tMin };
  // the look point itself can't be inside (people stay out), but be safe: lift it out sideways when it is, below roofs
  for (const f of plan.footprints) if (p.y < f.h + gap && inRect(f.rect, p.x, p.z, gap)) { const q = clampOut({ footprints: [f], C: plan.C }, p.x, p.z, gap); p.x = q.x; p.z = q.z; }
  return p;
}

/** Where the sim's being stands, on the town's ground: inside a building it is at that building's door. */
export function streetSpot(plan, b) {
  const x = b.x * plan.U, z = b.y * plan.U;
  const p = b.at != null ? placeOf(plan, b.at) : null;
  if (p?.door && inRect(p.footprint.rect, x, z, plan.C.clearance)) return { x: p.door.sx, z: p.door.sz, inside: p.id };
  const q = clampOut(plan, x, z);
  return { ...nearestWalkable(plan, q.x, q.z), inside: null };
}

/** Where someone heading for a place ends their walk: its door, or (open places) their spot in it, as the sim picks. */
export function destOf(plan, world, b, placeId) {
  const p = placeOf(plan, placeId), wp = world.places.find((q) => q.id === placeId);
  if (!p || !wp) return null;
  if (p.door) return { x: p.door.sx, z: p.door.sz, door: true };
  // the sim's resting spot in an open place (engine/mold.js move(): same formula)
  const tx = wp.x + wp.w / 2 + ((b.id * 37) % 7) / 7 * (wp.w - 1) - (wp.w - 1) / 2;
  const ty = wp.y + wp.h / 2 + ((b.id * 53) % 5) / 5 * (wp.h - 1) - (wp.h - 1) / 2;
  return { ...nearestWalkable(plan, tx * plan.U, ty * plan.U), door: false };
}
