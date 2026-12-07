// Cars, trucks and a horse cart on the town's roads. Pure (no three.js, no DOM), so it runs in node tests.
// - Lanes come from the town plan (town_plan.js): every road's centreline, one lane each way kept to the right, cut
//   where a building stands too close to it and split at the crossings. The lanes that loop back on themselves (the
//   town's through roads) carry traffic; the dead-end stubs are where vehicles park.
// - AI traffic is the shared engine's makeTraffic (vendor/3d_engine/vehicles.js): it keeps right and queues. On top of
//   that a crossing is held by one vehicle at a time, so cross traffic never locks up in the middle.
// - Vehicles stop for townsfolk in front of them (stepVehicles' cone) and never drive into a building: every footprint
//   is an obstacle.
// - The player can take the wheel: tap a spot and the car drives there along the lanes (routeTo), or steer by hand
//   (driveInput), then get out on the sidewalk side.
import './engine_kit.js'; // the engine starts empty: register the 1924 kit first
import { makeVehicle, makeTraffic, stepVehicles, board, alight, park, driveInput, driveTo, laneAt, laneProject, specOf, vehicleBox, boxOverlap, VEHICLES, TRAFFIC } from '../vendor/3d_engine/vehicles.js';
import { cutInterval } from './town_plan.js';

export const ROADS = {
  keepRight: 1.6, // m right of a road's centreline that each lane runs
  clear: 1.3, // m either side of a lane's line that must be free of walls (half a car and a margin)
  endPad: 2.4, // m: a lane stops this far short of a wall across it (half a car)
  minLane: 3, // m: shorter pieces are dropped
  kerb: 0.75, // m further right than the lane that a parked vehicle stands
  parkGap: 2.5, // m kept clear between parked vehicles
  parking: { step: 3, open: ['market', 'railyard', 'docks'], reach: 2, inset: 1.6 }, // m between spots tried; open ground parked on; how close its edge is to the road (m); how far in a vehicle stands (m)
  parkFromCrossing: 9, // m: no parking this close to a crossing
  turnSteps: 8, // points on a turn's curve through a crossing
  turnTest: { kinds: ['truck', 'cart', 'car'], lead: 10, time: 20, dt: 0.1, room: 0.1 }, // a turn is kept only if each of these kinds drives it, keeping room (m) from walls (m of lane either side, s allowed, step s)
  crossing: { box: 8, stop: 7.2, clearOf: 4.5, room: 2, claim: 10, stopGap: 0.6, chain: 18 }, // m from a crossing's centre: where lanes end and turns begin (box), where waiting traffic stops (stop), how far a vehicle's rear must be past it to let go (clearOf); room (m) needed beyond it; claim it this far ahead; stop this far short; crossings closer than chain (m) centre to centre are held as one
  look: 5, // m: a driven car aims this far along its route
  follow: { lookMin: 3, lookTime: 0.4 }, // traffic steers toward a point this far along its lane (m, and s at speed): short, so turns track their curve
  arrive: 1.6, // m: a driven route is done this close to its end
  uTurn: 40, // m of extra cost a route pays for a U-turn
  joinFrom: 9, // m: a driven route starts on a lane facing the vehicle's way within this, else the nearest lane (up to twice this)
  turnRound: { start: 2, into: 6, near: 2.5 }, // a U-turn: begins when the front bumper is this far (m) from the leg's end (or it's blocked near it), aims this far along the next leg, is done this close
  portal: 2.5, // m from the end of a road where through traffic leaves (and comes back in elsewhere)
  grid: { cell: 12, margin: 3 }, // m: the walls' lookup grid, and the margin past a vehicle's stopping distance it checks
  stuck: 25, // s stopped in traffic before a vehicle far from the camera is moved on
  farEye: 45, // m: "far from the camera"
  seed: 1924,
  fleet: [ // traffic: true drives round the town; false stands parked until someone takes the wheel
    { kind: 'car', color: 0x1c1f22, traffic: true },
    { kind: 'car', color: 0x2c3b2f, traffic: true },
    { kind: 'truck', color: 0x3a2a1c, traffic: true },
    { kind: 'cart', color: 0x5b3a22, traffic: true },
    { kind: 'car', color: 0x4a1d18, traffic: true },
    { kind: 'car', color: 0x23324a, traffic: false },
    { kind: 'truck', color: 0x1d2420, traffic: false },
    { kind: 'car', color: 0x15171a, traffic: false },
    { kind: 'truck', color: 0x22303a, traffic: false },
  ],
};

/** The engine's vehicle settings with the town's turning circles: a Model TT truck and a cart turn about as tight as a car. */
export const TOWN_VEHICLES = { ...VEHICLES, kinds: { ...VEHICLES.kinds,
  car: { ...VEHICLES.kinds.car, length: 3.7, width: 1.8, seatsAt: [{ side: 'left', fwd: -0.15 }, { side: 'right', fwd: -0.15 }, { side: 'left', fwd: -1 }, { side: 'right', fwd: -1 }] }, // as street_vehicles.makeCar is built
  truck: { ...VEHICLES.kinds.truck, length: 4.4, width: 1.8, wheelbase: 2.5, turnRadius: 5.2, maxSteer: 0.62, seatsAt: [{ side: 'left', fwd: 0 }, { side: 'right', fwd: 0 }] }, // street_truck.js
  cart: { ...VEHICLES.kinds.cart, turnRadius: 4, seatsAt: [{ side: 'left', fwd: -0.25 }, { side: 'right', fwd: -0.25 }] } } };

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
/** A small seeded generator (the town's own, so the same seed parks and routes the same way). */
export function seeded(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

/** Roads as centrelines: {vert, c (the centre across), a, b (its extent along), rect}. */
export function centrelines(plan) {
  return plan.roads.map((r) => {
    const vert = r[3] - r[1] > r[2] - r[0];
    return vert ? { vert, c: (r[0] + r[2]) / 2, a: r[1], b: r[3], rect: r } : { vert, c: (r[1] + r[3]) / 2, a: r[0], b: r[2], rect: r };
  });
}

/** The straight lanes and the crossings, without the turns: cheap (parking spots, the City view use this). */
export function straightLanes(plan, cfg = ROADS) {
  const roads = centrelines(plan), nodes = [];
  for (const [vi, v] of roads.entries()) if (v.vert) for (const [hi, h] of roads.entries()) {
    if (h.vert || h.c < v.a || h.c > v.b || v.c < h.a || v.c > h.b) continue;
    nodes.push({ x: v.c, z: h.c, roads: [vi, hi] });
  }
  const lanes = [];
  for (const [ri, r] of roads.entries()) for (const dir of [1, -1]) {
    // right of travel: heading +z -> -x, -z -> +x, +x -> +z, -x -> -z
    const line = r.vert ? r.c - dir * cfg.keepRight : r.c + dir * cfg.keepRight;
    const cuts = [];
    for (const f of plan.footprints) {
      const [x0, z0, x1, z1] = f.rect, across = r.vert ? [x0, x1] : [z0, z1], along = r.vert ? [z0, z1] : [x0, x1];
      if (across[0] < line + cfg.clear && across[1] > line - cfg.clear) cuts.push([along[0] - cfg.endPad, along[1] + cfg.endPad]);
    }
    const splits = nodes.filter((n) => n.roads.includes(ri)).map((n) => (r.vert ? n.z : n.x)).sort((p, q) => p - q);
    for (const [a, b] of cutInterval(r.a, r.b, cuts)) {
      const at = [a, ...splits.filter((s) => s > a + 1e-6 && s < b - 1e-6), b];
      for (let i = 0; i + 1 < at.length; i++) {
        const p = at[i], q = at[i + 1]; if (q - p < cfg.minLane) continue;
        const [s0, s1] = dir > 0 ? [p, q] : [q, p];
        const pt = (s) => (r.vert ? { x: line, z: s } : { x: s, z: line });
        const nodeAt = (s) => { const n = nodes.findIndex((nd) => nd.roads.includes(ri) && Math.abs((r.vert ? nd.z : nd.x) - s) < 1e-6); return n < 0 ? null : n; };
        const n0 = nodeAt(s0), n1 = nodeAt(s1), box = cfg.crossing.box; // lanes stop at a crossing's edge; turns go through it
        const t0 = n0 != null ? s0 + dir * box : s0, t1 = n1 != null ? s1 - dir * box : s1;
        if ((t1 - t0) * dir < 1) continue;
        const edge = (s) => Math.abs(s - r.a) < 1e-6 || Math.abs(s - r.b) < 1e-6; // where the road itself ends (the map's edge, the riverside)
        lanes.push(laneOf([pt(t0), pt(t1)], { road: ri, dir, vert: r.vert, line, a: p, b: q, startNode: n0, endNode: n1, entry: edge(s0), exit: edge(s1) }, lanes.length));
      }
    }
  }
  return { lanes, nodes, roads };
}

const NETS = new Map(); // finished networks by plan signature: a street view mounted again (or after the City view) skips the build
const signature = (plan) => JSON.stringify([plan.roads, plan.footprints.map((f) => f.rect), plan.extraObstacles ?? []]);

/**
 * The lane network, built a turn at a time: a generator that yields after each turn it tests (so a caller can spread
 * the build over frames) and returns the network. Finished networks are kept per plan.
 */
export function* laneNetworkSteps(plan, cfg = ROADS, vcfg = TOWN_VEHICLES) {
  const key = cfg === ROADS && vcfg === TOWN_VEHICLES ? signature(plan) : null;
  if (key && NETS.has(key)) return NETS.get(key);
  const { lanes, nodes, roads } = straightLanes(plan, cfg);
  // through a crossing: a curve from each lane that ends there to each lane leaving it (not straight back the way it
  // came), kept only when the biggest vehicle can swing round it without touching a wall
  const ends = lanes.slice(), walls = obstaclesOf(plan);
  for (const l of ends) {
    if (l.endNode == null) continue;
    for (const m of ends) {
      if (m.startNode !== l.endNode || (m.road === l.road && m.dir !== l.dir)) continue;
      const a = l.pts[l.pts.length - 1], b = m.pts[0], straight = Math.abs(Math.cos(l.heading - m.heading)) > 0.9;
      // the corner: where the two lane lines cross (straight on: halfway)
      const c = straight ? { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 } : (l.vert ? { x: a.x, z: b.z } : { x: b.x, z: a.z });
      const pts = []; for (let i = 0; i <= cfg.turnSteps; i++) { const t = i / cfg.turnSteps, u = 1 - t; pts.push({ x: u * u * a.x + 2 * u * t * c.x + t * t * b.x, z: u * u * a.z + 2 * u * t * c.z + t * t * b.z }); }
      if (!turnDrivable(walls, l, pts, m, cfg, vcfg)) { yield; continue; }
      const k = laneOf(pts, { road: null, conn: true, node: l.endNode, from: l.id, to: m.id }, lanes.length); k.next = [m.id]; lanes.push(k); l.next.push(k.id);
      yield;
    }
  }
  // the core: the largest set of lanes that all reach each other (a strongly connected component). A lane that runs
  // off the end of a road leads (out of sight) to every lane that comes in from a road's end: traffic leaves and returns.
  const entries = lanes.filter((l) => l.entry).map((l) => l.id);
  const comp = scc(lanes.map((l) => ({ next: l.exit ? [...l.next, ...entries] : l.next }))), sizes = new Map();
  comp.forEach((c, i) => sizes.set(c, (sizes.get(c) ?? 0) + lanes[i].length));
  const best = [...sizes.entries()].sort((p, q) => q[1] - p[1])[0]?.[0];
  lanes.forEach((l, i) => { l.core = comp[i] === best; });
  // a U-turn at a lane's end onto the lane coming back (for driving routes only), and which stubs a car can drive
  // to and from the loop (linked): the only ones worth parking on
  for (const l of lanes) l.uturn = l.conn ? [] : lanes.filter((o) => !o.conn && o.road === l.road && o.dir !== l.dir && Math.hypot(o.pts[0].x - l.pts[l.pts.length - 1].x, o.pts[0].z - l.pts[l.pts.length - 1].z) < cfg.keepRight * 2 + 1.5).map((o) => o.id);
  const reach = (edges) => { const seen = new Set(lanes.filter((l) => l.core).map((l) => l.id)), todo = [...seen]; while (todo.length) for (const n of edges(todo.pop())) if (!seen.has(n)) { seen.add(n); todo.push(n); } return seen; };
  const back = lanes.map(() => []); for (const l of lanes) for (const n of [...l.next, ...l.uturn]) back[n].push(l.id);
  const from = reach((i) => [...lanes[i].next, ...lanes[i].uturn]), to = reach((i) => back[i]);
  for (const l of lanes) l.linked = from.has(l.id) && to.has(l.id);
  const net = { lanes, nodes, roads };
  if (key) { if (NETS.size > 3) NETS.clear(); NETS.set(key, net); }
  return net;
}


/**
 * The lane network. Returns { lanes: [{id, road, dir, vert, line, a, b, pts, length, heading, startNode, endNode, entry,
 * exit, next: [ids], core, linked, uturn}], nodes: [{x, z, roads}], roads }. A lane runs from its first point to its
 * last (dir +1: up the axis, -1: down it); conn: a curve through a crossing (node) from one lane (from) to another (to).
 * core: on the part of the network where every lane leads on to another (traffic drives there).
 */
export function laneNetwork(plan, cfg = ROADS, vcfg = TOWN_VEHICLES) {
  const g = laneNetworkSteps(plan, cfg, vcfg); let r; do r = g.next(); while (!r.done); return r.value;
}

/** A lane record from a polyline. */
function laneOf(pts, o, id) {
  const cum = [0]; for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z));
  const last = pts[pts.length - 1];
  return { id, conn: false, startNode: null, endNode: null, entry: false, exit: false, ...o, pts, cum, loop: false, length: cum[cum.length - 1], heading: Math.atan2(last.x - pts[0].x, last.z - pts[0].z), next: [], core: false };
}
/**
 * Can every kind of vehicle drive this turn? A short headless run of the real vehicle model (stepVehicles), steering as
 * traffic does: in along the lane before, round the curve, out along the lane after, without touching a wall.
 */
function turnDrivable(all, before, curve, after, cfg, vcfg) {
  const a = before.pts[before.pts.length - 1], near = (r) => r.maxX > a.x - 30 && r.minX < a.x + 30 && r.maxZ > a.z - 30 && r.minZ < a.z + 30;
  const obstacles = all.filter(near), dirA = { x: Math.sin(before.heading), z: Math.cos(before.heading) };
  const back = Math.min(before.length, cfg.turnTest.lead), b = after.pts[0], dirB = { x: Math.sin(after.heading), z: Math.cos(after.heading) };
  const out = Math.min(after.length, cfg.turnTest.lead);
  const path = polyline([{ x: a.x - dirA.x * back, z: a.z - dirA.z * back }, ...curve, { x: b.x + dirB.x * out, z: b.z + dirB.z * out }]);
  for (const kind of cfg.turnTest.kinds) {
    const v = makeVehicle({ kind, x: path.pts[0].x, z: path.pts[0].z, heading: before.heading }, vcfg), k = specOf(v, vcfg);
    let s = 0, still = 0, ok = false;
    for (let t = 0; t < cfg.turnTest.time; t += cfg.turnTest.dt) {
      s = project(path, v.x, v.z, s); if (path.length - s < 1) { ok = true; break; }
      v.mode = 'lane'; v.aim = along(path, s + Math.max(cfg.follow.lookMin, Math.abs(v.speed) * cfg.follow.lookTime)); v.want = k.maxSpeed * TRAFFIC.cruise;
      stepVehicles([v], cfg.turnTest.dt, { obstacles }, vcfg); rail(v, path);
      const box = vehicleBox(v, vcfg); box.hw += cfg.turnTest.room; box.hl += cfg.turnTest.room;
      if (obstacles.some((r) => boxOverlap(box, rectBox(r)))) break;
      still = Math.abs(v.speed) < 0.05 ? still + cfg.turnTest.dt : 0;
      if (v.blocked || still > 1) break;
    }
    if (!ok) return false;
  }
  return true;
}

function scc(lanes) { // Tarjan, iterative enough for a town (recursion depth = lanes)
  const n = lanes.length, idx = new Array(n).fill(-1), low = new Array(n).fill(0), on = new Array(n).fill(false), comp = new Array(n).fill(-1), st = [];
  let i = 0, c = 0;
  const visit = (v) => {
    idx[v] = low[v] = i++; st.push(v); on[v] = true;
    for (const w of lanes[v].next) { if (idx[w] < 0) { visit(w); low[v] = Math.min(low[v], low[w]); } else if (on[w]) low[v] = Math.min(low[v], idx[w]); }
    if (low[v] === idx[v]) { let w; do { w = st.pop(); on[w] = false; comp[w] = c; } while (w !== v); c++; }
  };
  for (let v = 0; v < n; v++) if (idx[v] < 0) visit(v);
  return comp;
}

/** Is (x, z) on a road's paving? (m of slack either side) */
export function onRoad(plan, x, z, slack = 0) {
  return plan.roads.some((r) => x > r[0] - slack && x < r[2] + slack && z > r[1] - slack && z < r[3] + slack);
}

/** Footprints as obstacle rects for stepVehicles. */
export const obstaclesOf = (plan) => plan.footprints.map((f) => ({ minX: f.rect[0], minZ: f.rect[1], maxX: f.rect[2], maxZ: f.rect[3] })).concat((plan.extraObstacles ?? []).map((r) => ({ minX: r[0], minZ: r[1], maxX: r[2], maxZ: r[3] })));

/**
 * Where parked vehicles stand: at the kerb of stubs that lead into the town's roads (a lane that starts where a
 * building cuts its road: no traffic comes along it), else at the roadside edge of open ground; clear of walls,
 * crossings and every lane traffic uses. Needs only the straight lanes, so the City view can place them cheaply too.
 */
export function parkingSpots(plan, kinds, cfg = ROADS, vcfg = TOWN_VEHICLES) {
  const net = straightLanes(plan, cfg), obstacles = obstaclesOf(plan), out = [], P = cfg.parking;
  const stub = (l) => l.startNode == null && !l.entry && l.endNode != null;
  // where a vehicle could stand, best first: at the kerb of the stubs off the loop that lead back onto it (a dead end
  // leaves no room to turn round), then along the roadside edge of
  // open ground (the market, the rail yard, the docks), facing along the road
  const spots = [];
  for (const l of net.lanes.filter(stub).sort((p, q) => q.length - p.length || p.id - q.id)) {
    for (let s = l.length - 3.5; s > 3.5; s -= P.step) { const p = laneAt(l, s); spots.push({ x: p.x - Math.cos(p.heading) * cfg.kerb, z: p.z + Math.sin(p.heading) * cfg.kerb, heading: p.heading }); }
  }
  for (const pl of plan.places.filter((q) => q.open && P.open.includes(q.key))) {
    const [x0, z0, x1, z1] = pl.rect;
    for (const r of plan.roads) { // a side of the place that a road runs along
      const vert = r[3] - r[1] > r[2] - r[0];
      const sides = vert ? [[r[2], x0, 1], [r[0], x1, -1]] : [[r[3], z0, 1], [r[1], z1, -1]]; // [road edge, place edge, inward]
      for (const [edge, side, inward] of sides) {
        if (Math.abs(edge - side) > P.reach) continue;
        const along = vert ? [Math.max(z0, r[1]), Math.min(z1, r[3])] : [Math.max(x0, r[0]), Math.min(x1, r[2])];
        const across = Math.max(edge, side) * (inward > 0 ? 1 : 0) + Math.min(edge, side) * (inward < 0 ? 1 : 0) + inward * P.inset;
        for (let t = along[0] + 3.5; t < along[1] - 3.5; t += P.step) spots.push(vert ? { x: across, z: t, heading: 0 } : { x: t, z: across, heading: Math.PI / 2 });
      }
    }
  }
  const lanesBand = net.lanes.map((l) => { const [a, b] = l.pts; return { minX: Math.min(a.x, b.x) - 0.85, maxX: Math.max(a.x, b.x) + 0.85, minZ: Math.min(a.z, b.z) - 0.85, maxZ: Math.max(a.z, b.z) + 0.85, core: !stub(l) }; });
  for (const [i, kind] of kinds.entries()) {
    const k = vcfg.kinds[kind];
    const ok = (cand) => {
      if (net.nodes.some((n) => Math.hypot(n.x - cand.x, n.z - cand.z) < cfg.parkFromCrossing)) return false;
      const box = vehicleBox({ type: kind, ...cand }, vcfg, cand); box.hw += 0.3; box.hl += 0.3;
      if (obstacles.some((r) => boxOverlap(box, rectBox(r)))) return false;
      if (lanesBand.some((r) => r.core && boxOverlap(box, rectBox(r)))) return false; // never in the way of traffic
      return !out.some((o) => Math.hypot(o.x - cand.x, o.z - cand.z) < (vcfg.kinds[o.kind].length + k.length) / 2 + cfg.parkGap);
    };
    const at = spots.find(ok); if (at) out.push({ ...at, kind, i }); // i: which of kinds it is
  }
  return out;
}
const rectBox = (r) => ({ cx: (r.minX + r.maxX) / 2, cz: (r.minZ + r.maxZ) / 2, ux: 0, uz: 1, hl: (r.maxZ - r.minZ) / 2, hw: (r.maxX - r.minX) / 2 });

/** The parked part of the fleet where parkingSpots puts it: [{x, z, heading, kind, color}] (the street and the City view agree). */
export function parkedFleet(plan, cfg = ROADS, vcfg = TOWN_VEHICLES) {
  const fleet = cfg.fleet.filter((f) => !f.traffic), spots = parkingSpots(plan, fleet.map((f) => f.kind), cfg, vcfg);
  return spots.map((p) => ({ x: p.x, z: p.z, heading: p.heading, kind: p.kind, color: fleet[p.i].color }));
}

/** A polyline with its running length. */
function polyline(pts) { const cum = [0]; for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z)); return { pts, cum, length: cum[cum.length - 1], loop: false }; }

/** The lane (and how far along it) nearest (x, z); heading given: only lanes running within 70 degrees of it. */
export function nearestLane(net, x, z, heading = null) {
  let best = null;
  for (const l of net.lanes) {
    if (l.conn) continue;
    if (heading != null && Math.cos(l.heading - heading) < 0.34) continue;
    const s = laneProject(l, x, z), p = laneAt(l, s), d = Math.hypot(p.x - x, p.z - z);
    if (!best || d < best.d) best = { lane: l, s, d, x: p.x, z: p.z };
  }
  return best;
}

/**
 * A driving route from a vehicle's pose to the lane point nearest (x, z), along the lanes (a U-turn where nothing
 * else gets there). Returns { pts: [{x, z}], length, to: {x, z} } or null.
 */
export function laneRoute(net, from, x, z, cfg = ROADS) {
  // the lane to start on: the nearest one running the way the vehicle faces, else (parked across the road, on open
  // ground) the nearest one at all
  let S = nearestLane(net, from.x, from.z, from.heading); const any = nearestLane(net, from.x, from.z);
  if (!S || S.d > cfg.joinFrom) S = any;
  const T0 = nearestLane(net, x, z);
  if (!S || !T0 || S.d > cfg.joinFrom * 2) return null;
  const L = net.lanes;
  // the tapped spot can be reached on either side of the road: whichever lane there is cheaper to get to
  const ends = L.filter((l) => !l.conn).map((l) => { const s = laneProject(l, x, z), p = laneAt(l, s); return { lane: l, s, x: p.x, z: p.z, d: Math.hypot(p.x - x, p.z - z) }; }).filter((t) => t.d < T0.d + cfg.keepRight * 2 + 0.5);
  // Dijkstra over lanes: cost = metres driven (a U-turn costs extra); dist is to the end of a lane
  const dist = new Map([[S.lane.id, S.lane.length - S.s]]), prev = new Map(), done = new Set();
  for (;;) {
    let u = null, du = Infinity; for (const [k, d] of dist) if (!done.has(k) && d < du) { du = d; u = k; }
    if (u == null) break; done.add(u);
    const edges = L[u].next.map((n) => [n, 0]).concat(L[u].uturn.map((o) => [o, cfg.uTurn]));
    for (const [n, extra] of edges) { const nd = du + extra + L[n].length; if (nd < (dist.get(n) ?? Infinity)) { dist.set(n, nd); prev.set(n, u); } }
  }
  let best = null;
  for (const t of ends) {
    const cost = t.lane === S.lane && t.s >= S.s - 0.5 ? t.s - S.s : (prev.has(t.lane.id) ? dist.get(t.lane.id) - (t.lane.length - t.s) : Infinity);
    if (cost < Infinity && (!best || cost < best.cost)) best = { ...t, cost };
  }
  if (!best) return null;
  let lanes = [best.lane.id];
  if (!(best.lane === S.lane && best.s >= S.s - 0.5)) { lanes = []; for (let k = best.lane.id; k != null; k = prev.get(k)) { lanes.push(k); if (k === S.lane.id) break; } lanes.reverse(); }
  const lanePts = (l, s0, s1) => { const a = laneAt(l, s0), b = laneAt(l, s1); return [{ x: a.x, z: a.z }, ...l.pts.filter((_, i) => l.cum[i] > s0 + 0.2 && l.cum[i] < s1 - 0.2), { x: b.x, z: b.z }]; };
  // legs: a U-turn splits the route (the car turns round there, backing up as it needs to, then drives on)
  const legs = [[{ x: from.x, z: from.z }]];
  lanes.forEach((id, i) => {
    if (i > 0 && L[lanes[i - 1]].uturn.includes(id)) legs.push([]);
    const l = L[id], s0 = i === 0 ? Math.min(S.s + 2, l.length) : 0, s1 = i === lanes.length - 1 ? best.s : l.length;
    if (s1 > s0) legs[legs.length - 1].push(...lanePts(l, s0, s1));
  });
  legs[legs.length - 1].push({ x: best.x, z: best.z });
  const clean = legs.map((pts) => polyline(pts.filter((p, i) => i === 0 || Math.hypot(p.x - pts[i - 1].x, p.z - pts[i - 1].z) > 0.3))).filter((r) => r.pts.length > 1);
  return { legs: clean, length: clean.reduce((t, r) => t + r.length, 0), to: { x: best.x, z: best.z }, lanes };
}

/** Hold a vehicle on a lane's line, facing along it (traffic runs on its lanes like a tram on rails: no drift into the other lane on a turn). */
function rail(v, lane) {
  const s = laneProject(lane, v.x, v.z), p = laneAt(lane, s), a = laneAt(lane, Math.max(0, s - 1)), b = laneAt(lane, Math.min(lane.length, s + 1));
  v.x = p.x; v.z = p.z; if (Math.hypot(b.x - a.x, b.z - a.z) > 1e-3) v.heading = Math.atan2(b.x - a.x, b.z - a.z);
}

/** Put a vehicle s m along a polyline, facing along it. */
function railAt(v, r, s) {
  const p = along(r, s), a = along(r, Math.max(0, s - 1)), b = along(r, Math.min(r.length, s + 1));
  v.x = p.x; v.z = p.z; if (Math.hypot(b.x - a.x, b.z - a.z) > 1e-3) v.heading = Math.atan2(b.x - a.x, b.z - a.z);
}

/** The point and heading s m along a polyline. */
function along(r, s) {
  s = clamp(s, 0, r.length); let i = 1; while (i < r.cum.length - 1 && r.cum[i] < s) i++;
  const a = r.pts[i - 1], b = r.pts[i], seg = r.cum[i] - r.cum[i - 1] || 1, t = (s - r.cum[i - 1]) / seg;
  return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t };
}
function project(r, x, z, from = 0, window = 8) { // only a little way on from the last spot, so a route that doubles back isn't cut short
  let best = Infinity, bs = from;
  for (let i = 1; i < r.pts.length; i++) {
    if (r.cum[i] < from - 2 || r.cum[i - 1] > from + window) continue;
    const a = r.pts[i - 1], b = r.pts[i], dx = b.x - a.x, dz = b.z - a.z, l2 = dx * dx + dz * dz || 1, t = clamp(((x - a.x) * dx + (z - a.z) * dz) / l2, 0, 1);
    const d = Math.hypot(a.x + dx * t - x, a.z + dz * t - z); if (d < best) { best = d; bs = r.cum[i - 1] + t * Math.sqrt(l2); }
  }
  return Math.max(bs, from);
}

/**
 * The town's vehicles. o: { config (ROADS overrides), traffic (TRAFFIC overrides), vehicles (VEHICLES), net (a finished laneNetwork) }.
 * Returns { net, list, traffic, step(dt, {agents, eye}), routeTo(v, x, z), drive, ride, getOut, steer, ... }.
 */
export function createTownTraffic(plan, o = {}) {
  const cfg = { ...ROADS, ...(o.config ?? {}) }, vcfg = o.vehicles ?? TOWN_VEHICLES, rnd = seeded(cfg.seed);
  const net = o.net ?? laneNetwork(plan, cfg, vcfg), L = net.lanes;
  const tcfg = { ...TRAFFIC, keepRight: 0, ...cfg.follow, ...(o.traffic ?? {}), choose: (opts) => opts[Math.floor(rnd() * opts.length)] };
  // makeTraffic gets each lane as a one-way road whose points are already kept right; the joins are the network's
  const traffic = makeTraffic(L.map((l) => ({ points: l.pts, twoWay: false })), tcfg, vcfg);
  traffic.lanes.forEach((tl, i) => { tl.next = L[i].next.filter((n) => L[n].core || !L[i].core); });
  const obstacles = obstaclesOf(plan), bounds = plan.bounds, list = [];
  // ---- stepping each vehicle against only what's near it (the engine checks everything it's given, every frame):
  // a static grid of the walls built once, scratch arrays reused every frame, nothing allocated here per frame
  const G = cfg.grid, gx0 = bounds.minX, gz0 = bounds.minZ, gnx = Math.ceil((bounds.maxX - gx0) / G.cell), gnz = Math.ceil((bounds.maxZ - gz0) / G.cell);
  const cells = Array.from({ length: gnx * gnz }, () => []);
  obstacles.forEach((r, i) => { for (let j = Math.max(0, Math.floor((r.minZ - gz0) / G.cell)); j <= Math.min(gnz - 1, Math.floor((r.maxZ - gz0) / G.cell)); j++) for (let k = Math.max(0, Math.floor((r.minX - gx0) / G.cell)); k <= Math.min(gnx - 1, Math.floor((r.maxX - gx0) / G.cell)); k++) cells[j * gnx + k].push(i); });
  const seen = new Int32Array(obstacles.length), near = { bounds, obstacles: [], agents: [] }, sub = [], snap = [];
  let stamp = 0;
  const SNAP = ['x', 'z', 'heading', 'speed', 'steer', 'blocked', 'mode', 'dest', 'reversing'];
  /** How far ahead a vehicle has to see: as far as it needs to stop from its top speed, plus its length and a margin. */
  const reachOf = (v) => { const k = specOf(v, vcfg); return (k.maxSpeed * k.maxSpeed) / (2 * k.brake * vcfg.comfort) + vcfg.gap + k.length + G.margin; };
  function stepNear(dt, agents) {
    for (let n = 0; n < list.length; n++) {
      const v = list[n], R = reachOf(v);
      // walls in the grid cells round it, each once
      near.obstacles.length = 0; stamp++;
      for (let j = Math.max(0, Math.floor((v.z - R - gz0) / G.cell)); j <= Math.min(gnz - 1, Math.floor((v.z + R - gz0) / G.cell)); j++)
        for (let k = Math.max(0, Math.floor((v.x - R - gx0) / G.cell)); k <= Math.min(gnx - 1, Math.floor((v.x + R - gx0) / G.cell)); k++) {
          const c = cells[j * gnx + k]; for (let q = 0; q < c.length; q++) { const i = c[q]; if (seen[i] !== stamp) { seen[i] = stamp; near.obstacles.push(obstacles[i]); } }
        }
      near.agents.length = 0;
      for (let q = 0; q < agents.length; q++) { const a = agents[q]; if (Math.abs(a.x - v.x) < R && Math.abs(a.z - v.z) < R) near.agents.push(a); }
      // the vehicles near it go in too (so it sees them), but only it moves: theirs is put back after
      sub.length = 0; sub.push(v);
      for (let q = 0; q < list.length; q++) { const o = list[q]; if (o !== v && Math.abs(o.x - v.x) < R + 6 && Math.abs(o.z - v.z) < R + 6) sub.push(o); }
      for (let q = 1; q < sub.length; q++) { const o = sub[q], s0 = snap[q] ?? (snap[q] = {}); for (let f = 0; f < SNAP.length; f++) s0[SNAP[f]] = o[SNAP[f]]; }
      stepVehicles(sub, dt, near, vcfg);
      for (let q = 1; q < sub.length; q++) { const o = sub[q], s0 = snap[q]; for (let f = 0; f < SNAP.length; f++) o[SNAP[f]] = s0[SNAP[f]]; }
    }
  }
  // traffic: spread round the core, clear of crossings and each other
  const core = L.filter((l) => l.core && !l.conn), moving = cfg.fleet.filter((f) => f.traffic), total = core.reduce((s, l) => s + l.length, 0);
  moving.forEach((f, i) => {
    let at = (total * (i + 0.37)) / Math.max(1, moving.length);
    for (const l of core) {
      if (at > l.length) { at -= l.length; continue; }
      const s = clamp(at, 3, Math.max(3, l.length - cfg.crossing.box - 3)), v = makeVehicle({ kind: f.kind, id: `v${list.length}` }, vcfg);
      v.color = f.color; v.driver = 'npc'; traffic.add(v, l.id, s); list.push(v); break;
    }
  });
  for (const p of parkedFleet(plan, cfg, vcfg)) {
    const v = makeVehicle({ kind: p.kind, x: p.x, z: p.z, heading: p.heading, id: `v${list.length}` }, vcfg); v.color = p.color; v.parkedAt = { x: p.x, z: p.z }; v.home = { x: p.x, z: p.z, heading: p.heading }; list.push(v);
  }
  // crossings joined by a lane too short to stop on count as one: a vehicle holds the whole group or none of it
  const group = net.nodes.map((_, i) => i), find = (i) => (group[i] === i ? i : (group[i] = find(group[i])));
  for (const l of L) if (!l.conn && l.startNode != null && l.endNode != null && l.length + 2 * cfg.crossing.box < cfg.crossing.chain) group[find(l.startNode)] = find(l.endNode);
  const gOf = (n) => find(n), nodesOf = (g) => net.nodes.filter((_, i) => find(i) === g);
  const owner = new Map(); // crossing group -> the vehicle holding it
  if (o.debug) o.debug.owner = owner;
  const halfLen = (v) => specOf(v, vcfg).length / 2;
  /**
   * The crossings a vehicle is in or heading for: [{g, inside, toStop (m from its front bumper to the stop line)}].
   * In a crossing it also looks at the next one, so a short lane between two never catches it unable to stop.
   */
  function aheadOf(v) {
    const C = cfg.crossing, hl = halfLen(v), out = [];
    if (v.route) { // a car you drive by tapping waits its turn at crossings like everyone else
      const R = v.route; if (R.turning || R.done) return out;
      for (const c of R.crossings[R.leg]) {
        const d = c.s - R.s; if (d < -C.box) continue;
        if (d < C.box - C.stop) out.push({ g: gOf(c.n), inside: true, toStop: -1 });
        else { out.push({ g: gOf(c.n), inside: false, toStop: d - C.stop - hl }); break; }
      }
      return out;
    }
    if (!v.traffic) return out;
    const lane = L[v.traffic.lane], s = v.traffic.s;
    if (lane.conn) {
      out.push({ g: gOf(lane.node), inside: true, toStop: -1 });
      const nx = L[lane.next[0]]; if (nx?.endNode != null) out.push({ g: gOf(nx.endNode), inside: false, toStop: lane.length - s + nx.length + C.box - C.stop - hl });
    } else if (lane.endNode != null) out.push({ g: gOf(lane.endNode), inside: false, toStop: lane.length - s + C.box - C.stop - hl });
    return out;
  }
  /** Don't block the box: go only when at least one way out of the group has room past it. */
  function roomPast(g, v) {
    if (!v.traffic) return true; // a driven car goes where you send it
    const need = 2 * halfLen(v) + cfg.crossing.room;
    const outs = L.filter((l) => !l.conn && l.startNode != null && gOf(l.startNode) === g && (l.endNode == null || gOf(l.endNode) !== g));
    return outs.some((l) => !list.some((o) => o !== v && o.traffic?.lane === l.id && Math.abs(o.speed) < 0.5 && o.traffic.s - halfLen(o) < need));
  }
  const nearX = [], arrivedRoute = [], stepOut = { arrived: arrivedRoute }; // reused every frame
  function crossings() {
    const C = cfg.crossing;
    for (const [g, v] of owner) { // let go once it's through: out of the group and clear of all its crossings
      const moving = v.traffic || v.route;
      if (list.includes(v) && moving && aheadOf(v).some((p) => p.g === g)) continue;
      if (!moving || nodesOf(g).every((nd) => Math.hypot(v.x - nd.x, v.z - nd.z) > C.clearOf + halfLen(v))) owner.delete(g);
    }
    nearX.length = 0; const near = nearX;
    for (const v of list) {
      if (!v.traffic && !v.route) continue;
      for (const p of aheadOf(v)) near.push({ v, ...p });
    }
    near.sort((p, q) => p.toStop - q.toStop); // the front of each queue first
    for (const { v, g, inside, toStop } of near) {
      const held = owner.get(g);
      if (held === v) continue;
      const k = specOf(v, vcfg), reach = Math.max(C.claim, (v.speed * v.speed) / (2 * k.brake * vcfg.comfort) + 3); // claimed before it's too late to stop
      if (!held && (inside || (toStop < reach && roomPast(g, v)))) { owner.set(g, v); continue; }
      if (!inside) v.want = Math.min(v.want ?? Infinity, Math.sqrt(2 * k.brake * vcfg.comfort * Math.max(0, toStop - C.stopGap)));
    }
  }
  /** Follow a driven route: aim along it, slow to arrive, stop at its end. Returns true on arrival. */
  function followRoute(v) {
    const R = v.route, k = specOf(v, vcfg), r = R.legs[R.leg], last = R.leg === R.legs.length - 1;
    if (R.turning) { // turning round onto the next leg: the engine's driveTo backs up when the spot is inside its circle
      const t = R.turning, nx = R.legs[R.leg + 1];
      if (v.mode === 'idle' || (Math.hypot(v.x - t.x, v.z - t.z) < cfg.turnRound.near && Math.cos(v.heading - t.heading) > 0.8)) { R.leg++; R.s = 0; R.turning = null; void nx; }
      return false;
    }
    R.s = project(r, v.x, v.z, R.s ?? 0);
    const left = r.length - R.s;
    if (!last && (left < cfg.turnRound.start + specOf(v, vcfg).length / 2 || (v.blocked && left < cfg.turnRound.start * 4))) { const nx = R.legs[R.leg + 1], p = along(nx, Math.min(cfg.turnRound.into, nx.length)), q = along(nx, Math.min(cfg.turnRound.into + 1, nx.length)); R.turning = { ...p, heading: Math.atan2(q.x - p.x, q.z - p.z) }; driveTo(v, p.x, p.z); return false; }
    if (R.done || (last && left < cfg.arrive)) { R.done = true; park(v); if (Math.abs(v.speed) < 0.1) { v.route = null; return true; } return false; } // there: brake, and it's done once stopped
    v.mode = 'lane'; v.aim = along(r, R.s + cfg.look); v.want = Math.min(k.maxSpeed * 0.8, Math.sqrt(2 * k.brake * vcfg.approach * Math.max(0, left - cfg.arrive * 0.5)));
    return false;
  }
  const coreBands = core.map((l) => { const [p, q] = [l.pts[0], l.pts[l.pts.length - 1]]; return { cx: (p.x + q.x) / 2, cz: (p.z + q.z) / 2, ux: Math.sin(l.heading), uz: Math.cos(l.heading), hl: l.length / 2, hw: 0.9 }; });
  const inTheWay = (v) => coreBands.some((b) => boxOverlap(vehicleBox(v, vcfg), b));
  /** Off the end of a road: come back in from a road's end somewhere, both out of the camera's sight. */
  function portal(v, eye) {
    if (eye && Math.hypot(v.x - eye.x, v.z - eye.z) < cfg.farEye) return; // seen: it waits at the end for now
    const ins = core.filter((l) => l.entry && (!eye || Math.hypot(l.pts[0].x - eye.x, l.pts[0].z - eye.z) > cfg.farEye) && !list.some((o) => o !== v && Math.hypot(o.x - l.pts[0].x, o.z - l.pts[0].z) < 8));
    if (!ins.length) return;
    const l = ins[Math.floor(rnd() * ins.length)]; traffic.add(v, l.id, 1); v.speed = 0; v.idle = 0;
  }
  function respawn(v, eye) { // stuck a long while far from the camera: start again somewhere quiet on the loop
    const free = core.filter((l) => !list.some((o) => o !== v && o.traffic?.lane === l.id));
    if (!free.length) return;
    const l = free[Math.floor(rnd() * free.length)], s = Math.min(3, l.length / 2), p = laneAt(l, s);
    if (eye && Math.hypot(p.x - eye.x, p.z - eye.z) < cfg.farEye) return;
    traffic.add(v, l.id, s); v.speed = 0; v.idle = 0;
  }
  const api = {
    net, list, traffic, obstacles, cfg, vehicles: vcfg,
    get(id) { return list.find((v) => v.id === id) ?? null; },
    /** Move everyone dt seconds. agents: townsfolk on foot (cars stop for them). eye: the camera {x, z}. Returns {arrived}. */
    step(dt, { agents = [], eye = null } = {}) {
      traffic.update(list);
      arrivedRoute.length = 0;
      for (const v of list) if (v.route && followRoute(v)) arrivedRoute.push(v);
      crossings();
      for (const v of list) if (v.pullOver && !v.traffic) { park(v); }
      stepNear(dt, agents);
      for (const v of list) if (v.traffic) rail(v, traffic.lanes[v.traffic.lane]); // traffic keeps exactly to its lane
      for (const v of list) if (v.route && !v.route.turning && !v.route.done) { const R = v.route; R.s = project(R.legs[R.leg], v.x, v.z, R.s ?? 0); railAt(v, R.legs[R.leg], R.s); } // so does a car you drive by tapping (the pad steers freely)
      for (const v of list) {
        if (!v.traffic) continue;
        const lane = L[v.traffic.lane];
        if (lane.exit && lane.length - v.traffic.s < cfg.portal + halfLen(v)) portal(v, eye);
        v.idle = Math.abs(v.speed) < 0.05 ? (v.idle ?? 0) + dt : 0;
        if (v.idle > cfg.stuck && !v.passengers.length && (!eye || Math.hypot(v.x - eye.x, v.z - eye.z) > cfg.farEye)) respawn(v, eye);
      }
      // a car someone drove and left standing in the traffic's way goes back to where it was parked, out of sight
      for (const v of list) {
        if (v.traffic || v.driver != null || !v.home || v.passengers.length) continue;
        v.idle = Math.abs(v.speed) < 0.05 ? (v.idle ?? 0) + dt : 0;
        if (v.idle < cfg.stuck || Math.hypot(v.x - v.home.x, v.z - v.home.z) < 1 || !inTheWay(v)) continue;
        const far = (p) => !eye || Math.hypot(p.x - eye.x, p.z - eye.z) > cfg.farEye;
        if (far(v) && far(v.home) && !list.some((o) => o !== v && Math.hypot(o.x - v.home.x, o.z - v.home.z) < 5)) { v.x = v.home.x; v.z = v.home.z; v.heading = v.home.heading; v.idle = 0; }
      }
      return stepOut;
    },
    /** Tap to drive: a route along the lanes to the lane point nearest (x, z). Returns the route's end, or null. */
    routeTo(v, x, z) {
      const r = laneRoute(net, v, x, z, cfg); if (!r) return null;
      if (v.traffic) traffic.remove(v);
      // the crossings along each leg (how far along it each one's centre is), for waiting a turn there
      const crossings = r.legs.map((leg) => net.nodes.map((nd, n) => { const sN = project(leg, nd.x, nd.z, 0, Infinity), p = along(leg, sN); return { s: sN, n, d: Math.hypot(p.x - nd.x, p.z - nd.z) }; }).filter((c) => c.d < cfg.keepRight + 1.5).sort((a, b) => a.s - b.s));
      v.route = { ...r, crossings, leg: 0, s: 0, turning: null }; return r.to;
    },
    /** Take the wheel (the vehicle leaves traffic and stands until driven). */
    drive(v, agent) { if (v.driver === 'npc') return null; const b = board(v, agent, true, vcfg); if (b) { if (v.traffic) traffic.remove(v); v.route = null; v.parkedAt = null; } return b; },
    /** Ride along: a passenger seat; traffic carries on. */
    ride(v, agent) { return board(v, agent, false, vcfg); },
    /** Hand steering: throttle and steer -1..1. Drops any tap route. */
    steer(v, throttle, steer) { v.route = null; driveInput(v, throttle, steer); },
    stop(v) { v.route = null; park(v); },
    /**
     * Get out. A moving vehicle pulls over first (stop, then out): returns 'wait' until it has. Otherwise the exit point
     * beside the door, moved to the side away from the road's middle (the sidewalk side), as {x, z, heading}.
     */
    getOut(v, agent) {
      if (Math.abs(v.speed) > vcfg.alightSpeed) { v.pullOver = true; if (v.traffic) { v.wasLane = v.traffic.lane; traffic.remove(v); } else { v.route = null; park(v); } return 'wait'; }
      const p = alight(v, agent, { obstacles, bounds }, vcfg); if (!p) return null;
      v.pullOver = false;
      // the sidewalk side: of the two doors, the one further from the road's middle
      const rx = Math.cos(v.heading), rz = -Math.sin(v.heading), off = (p.x - v.x) * rx + (p.z - v.z) * rz;
      const q = { x: p.x - 2 * off * rx, z: p.z - 2 * off * rz };
      const mid = (pt) => { const r = net.roads.find((c) => (c.vert ? pt.z > c.a && pt.z < c.b && Math.abs(pt.x - c.c) < 5 : pt.x > c.a && pt.x < c.b && Math.abs(pt.z - c.c) < 5)); return r ? Math.abs((r.vert ? pt.x : pt.z) - r.c) : 99; };
      const out = mid(q) > mid(p) && !obstacles.some((r) => q.x > r.minX - 0.3 && q.x < r.maxX + 0.3 && q.z > r.minZ - 0.3 && q.z < r.maxZ + 0.3) ? { ...q, heading: p.heading + Math.PI } : p;
      if (typeof agent === 'object') { agent.x = out.x; agent.z = out.z; agent.heading = out.heading; }
      if (v.driver === 'npc' && v.wasLane != null && !v.passengers.length) { traffic.add(v, v.wasLane, laneProject(L[v.wasLane], v.x, v.z)); v.wasLane = null; } // back into traffic
      return out;
    },
    /** A ride along: pulling over is done once the vehicle stands still. */
    stopped: (v) => Math.abs(v.speed) <= vcfg.alightSpeed,
  };
  return api;
}
