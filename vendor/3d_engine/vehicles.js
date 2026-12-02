/**
 * Vehicles: arcade car physics for a person-scale world. A kinematic bicycle model (no physics engine): a vehicle
 * has a speed and a front-wheel steer angle, and its heading turns at speed * tan(steer) / wheelbase.
 * Pure (no three.js, no DOM), deterministic per step. Same conventions as nav.js: positions {x, z}, heading in
 * radians where 0 faces +z and PI/2 faces +x, so a mesh's rotation.y = heading.
 *
 * - makeVehicle({x, z, heading, kind: 'car' | 'truck' | 'cart', seats}) -> state (kind 'vehicle', type = the kind).
 * - Control: driveTo(v, x, z) (tap to drive: steer there, slow to arrive, stop) or driveInput(v, throttle, steer)
 *   (manual, -1..1 each, steer +1 = right). park(v) brakes to a stop.
 * - stepVehicles(list, dt, {bounds, obstacles, agents}): moves everyone. Vehicles slow and stop for people and
 *   vehicles in a forward cone, brake for walls, never drive into an obstacle rect, another vehicle or a person
 *   (a move that would overlap is refused), and keep their whole footprint inside bounds.
 * - makeTraffic(roads): AI vehicles cruise along road polylines, keeping right and following the car ahead.
 * - board / alight: who's aboard and where they get out. wheelSpin / steerAngle: for animating wheel meshes.
 * All tuning is in VEHICLES (per kind under kinds) and TRAFFIC; pass your own copy to change it.
 */
import { boundsFor } from './nav.js';

export const VEHICLES = {
  kinds: {
    // 1920s numbers. Speeds m/s, accel/brake m/s^2, lengths m, angles rad. turnRadius (m, at the rear axle) and
    // maxSteer (front wheel angle) both limit steering; the tighter wins. latAcc: sideways grip, sets cornering speed.
    // seatsAt: seat 0 is the driver (left-hand drive), then passengers; side = which door, fwd = m ahead of centre.
    car: {
      maxSpeed: 15, reverse: 3, accel: 2.4, brake: 6.5, coast: 0.5, wheelbase: 2.55, maxSteer: 0.6, turnRadius: 5, steerRate: 1.6,
      length: 3.9, width: 1.7, wheelRadius: 0.36, latAcc: 4,
      seatsAt: [{ side: 'left', fwd: -0.1 }, { side: 'right', fwd: -0.1 }, { side: 'left', fwd: -1 }, { side: 'right', fwd: -1 }],
    },
    truck: {
      maxSpeed: 11, reverse: 2.5, accel: 1.4, brake: 5, coast: 0.5, wheelbase: 3.4, maxSteer: 0.55, turnRadius: 7, steerRate: 1.3,
      length: 5.6, width: 2, wheelRadius: 0.45, latAcc: 3,
      seatsAt: [{ side: 'left', fwd: 1.2 }, { side: 'right', fwd: 1.2 }],
    },
    cart: { // horse and cart: the footprint includes the horse
      maxSpeed: 4, reverse: 1, accel: 1, brake: 3, coast: 0.8, wheelbase: 2.2, maxSteer: 0.7, turnRadius: 4, steerRate: 1.4,
      length: 5, width: 1.5, wheelRadius: 0.6, latAcc: 2,
      seatsAt: [{ side: 'left', fwd: -0.6 }, { side: 'right', fwd: -0.6 }],
    },
  },
  arrive: 1.0, // m: driveTo counts as there (vehicle centre)
  approach: 0.5, // share of full braking used to roll up to a driveTo spot
  comfort: 0.7, // share of full braking used for hazards ahead
  gap: 1.0, // m: how far short of a hazard a vehicle stops (bumper to it)
  look: 30, // m: how far ahead hazards are checked
  clearance: 0.3, // m: extra room either side for people in the forward cone
  spread: 0.04, // the cone widens by this many m per m ahead
  person: 0.3, // m: a pedestrian's radius
  stop: 0.05, // m/s: counts as stopped
  alightSpeed: 0.5, // m/s: no getting out faster than this
  doorGap: 0.6, // m: exit point distance outside the door
  // static obstacle lookup (prepareObstacles): grid cell (m), and a rect covering more cells than maxCells is checked
  // on every query instead of being filed in each cell. slack (m): rounding allowance on the cheap far-away rejections.
  obstacleGrid: { cell: 16, maxCells: 256, slack: 1e-3 },
};

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** A kind's settings, with the vehicle's own overrides (v.tune) on top. */
export function specOf(v, cfg = VEHICLES) {
  const k = cfg.kinds[v.type];
  if (!k) throw new Error(`unknown vehicle kind: ${v.type}`);
  return v.tune ? { ...k, ...v.tune } : k;
}
/** The largest front-wheel angle: maxSteer or what turnRadius allows, whichever is tighter. */
export const steerLimit = (k) => Math.min(k.maxSteer, Math.atan(k.wheelbase / k.turnRadius));
/** Tightest turning radius (m, at the rear axle). */
export const turnRadius = (k) => k.wheelbase / Math.tan(steerLimit(k));

/** A new vehicle. kind: a key of cfg.kinds. seats: passenger seats (default: the kind's seats less the driver's). */
export function makeVehicle({ x = 0, z = 0, heading = 0, kind = 'car', seats, id = null, tune = null } = {}, cfg = VEHICLES) {
  const k = cfg.kinds[kind];
  if (!k) throw new Error(`unknown vehicle kind: ${kind}`);
  return {
    id, kind: 'vehicle', type: kind, x, y: 0, z, level: 0, heading, speed: 0, steer: 0,
    driver: null, passengers: [], seatOf: {}, seats: seats ?? k.seatsAt.length - 1,
    mode: 'idle', dest: null, input: null, aim: null, want: null, reversing: false, blocked: false, spin: 0, tune,
  };
}

/** Tap to drive: steer toward (x, z), slow down to arrive, stop. stepVehicles reports it in its arrived list. */
export function driveTo(v, x, z) { v.mode = 'to'; v.dest = { x, z }; v.input = null; v.reversing = false; }
/** Manual: throttle -1..1 (negative brakes, then reverses), steer -1..1 (+1 = right). Holds until changed. */
export function driveInput(v, throttle, steer) { v.mode = 'manual'; v.dest = null; v.input = { throttle: clamp(throttle, -1, 1), steer: clamp(steer, -1, 1) }; }
/** Brake to a stop and wait. */
export function park(v) { v.mode = 'idle'; v.dest = null; v.input = null; }

// ---- geometry: a box is {cx, cz, ux, uz (unit, along its length), hl, hw} ----
/** The vehicle's footprint as an oriented box (optionally at another pose). */
export function vehicleBox(v, cfg = VEHICLES, pose = v) {
  const k = specOf(v, cfg);
  return { cx: pose.x, cz: pose.z, ux: Math.sin(pose.heading), uz: Math.cos(pose.heading), hl: k.length / 2, hw: k.width / 2 };
}
const newBox = () => ({ cx: 0, cz: 0, ux: 0, uz: 1, hl: 0, hw: 0 });
const boxInto = (b, k, x, z, heading) => { b.cx = x; b.cz = z; b.ux = Math.sin(heading); b.uz = Math.cos(heading); b.hl = k.length / 2; b.hw = k.width / 2; return b; };
const rectBox = (r) => ({ cx: (r.minX + r.maxX) / 2, cz: (r.minZ + r.maxZ) / 2, ux: 0, uz: 1, hl: (r.maxZ - r.minZ) / 2, hw: (r.maxX - r.minX) / 2 });
// scratch boxes: stepVehicles and clearAhead reuse these instead of building new ones per object per call
const _rb = newBox(), _vb = newBox(), _before = newBox(), _after = newBox();
const rectInto = (b, r) => { b.cx = (r.minX + r.maxX) / 2; b.cz = (r.minZ + r.maxZ) / 2; b.ux = 0; b.uz = 1; b.hl = (r.maxZ - r.minZ) / 2; b.hw = (r.maxX - r.minX) / 2; return b; };
/** Is any corner of box b outside rect bd? */
const cornersOut = (b, bd) => {
  const rx = -b.uz, rz = b.ux;
  for (let c = 0; c < 4; c++) {
    const l = c < 2 ? 1 : -1, w = c === 0 || c === 3 ? 1 : -1;
    const x = b.cx + b.ux * b.hl * l + rx * b.hw * w, z = b.cz + b.uz * b.hl * l + rz * b.hw * w;
    if (x < bd.minX || x > bd.maxX || z < bd.minZ || z > bd.maxZ) return true;
  }
  return false;
};
// one separating-axis check: does axis (ax, az) separate a and b?
const separates = (a, b, ax, az) => {
  const ra = a.hl * Math.abs(a.ux * ax + a.uz * az) + a.hw * Math.abs(-a.uz * ax + a.ux * az);
  const rb = b.hl * Math.abs(b.ux * ax + b.uz * az) + b.hw * Math.abs(-b.uz * ax + b.ux * az);
  return Math.abs((b.cx - a.cx) * ax + (b.cz - a.cz) * az) >= ra + rb;
};
/** Do two boxes overlap? (separating axis test) */
export function boxOverlap(a, b) {
  return !(separates(a, b, a.ux, a.uz) || separates(a, b, -a.uz, a.ux) || separates(a, b, b.ux, b.uz) || separates(a, b, -b.uz, b.ux));
}
const pointInBox = (b, x, z, pad = 0) => {
  const dx = x - b.cx, dz = z - b.cz;
  return Math.abs(dx * b.ux + dz * b.uz) < b.hl + pad && Math.abs(-dx * b.uz + dz * b.ux) < b.hw + pad;
};
/** Distance along a ray (origin o, unit direction d) to where it enters box b; Infinity if it misses. */
function rayBox(ox, oz, dx, dz, b) {
  const rx = ox - b.cx, rz = oz - b.cz;
  let t0 = -Infinity, t1 = Infinity;
  { // along the length
    const o = rx * b.ux + rz * b.uz, d = dx * b.ux + dz * b.uz, h = b.hl;
    if (Math.abs(d) < 1e-9) { if (Math.abs(o) > h) return Infinity; }
    else { let a = (-h - o) / d, c = (h - o) / d; if (a > c) { const s = a; a = c; c = s; } t0 = Math.max(t0, a); t1 = Math.min(t1, c); }
  }
  { // across
    const o = -rx * b.uz + rz * b.ux, d = -dx * b.uz + dz * b.ux, h = b.hw;
    if (Math.abs(d) < 1e-9) { if (Math.abs(o) > h) return Infinity; }
    else { let a = (-h - o) / d, c = (h - o) / d; if (a > c) { const s = a; a = c; c = s; } t0 = Math.max(t0, a); t1 = Math.min(t1, c); }
  }
  return t1 >= Math.max(t0, 0) ? Math.max(t0, 0) : Infinity;
}
/** Distance along a ray to the edge of a rect it starts inside. */
function rayExit(ox, oz, dx, dz, r) {
  let t = Infinity;
  if (dx > 1e-9) t = Math.min(t, (r.maxX - ox) / dx); else if (dx < -1e-9) t = Math.min(t, (r.minX - ox) / dx);
  if (dz > 1e-9) t = Math.min(t, (r.maxZ - oz) / dz); else if (dz < -1e-9) t = Math.min(t, (r.minZ - oz) / dz);
  return Math.max(0, t);
}

const onGround = (a, v) => !a.climb && !a.seated && (a.level ?? 0) === (v.level ?? 0);

// ---- static obstacles: boxes and a coarse grid, built once per obstacles array ----
const _prepared = new WeakMap();
const OG = (cfg) => cfg.obstacleGrid || VEHICLES.obstacleGrid;
const cellKey = (cx, cz, mask) => (Math.imul(cx | 0, 73856093) ^ Math.imul(cz | 0, 19349663)) & mask;

function buildPrepared(P, obstacles, cfg) {
  const G = OG(cfg), n = obstacles.length;
  P.list = obstacles; P.n = n; P.cell = G.cell; P.maxCells = G.maxCells;
  P.refs = obstacles.slice(); P.raw = new Float64Array(n * 4);
  P.box = new Float64Array(n * 4); // cx, cz, radius of the bounding circle, filed (1) or checked always (0)
  P.stamp = new Uint32Array(n); P.gen = 0; P.found = new Int32Array(n);
  let size = 64; while (size < n * 2) size *= 2;
  P.size = size; P.mask = size - 1;
  const span = (r) => { // cell range of a rect, or null to check it on every query
    if (!(r.minX <= r.maxX && r.minZ <= r.maxZ)) return null;
    const x0 = Math.floor(r.minX / P.cell), x1 = Math.floor(r.maxX / P.cell), z0 = Math.floor(r.minZ / P.cell), z1 = Math.floor(r.maxZ / P.cell);
    if (!(Math.abs(x0) <= 1e9 && Math.abs(x1) <= 1e9 && Math.abs(z0) <= 1e9 && Math.abs(z1) <= 1e9)) return null;
    return (x1 - x0 + 1) * (z1 - z0 + 1) <= P.maxCells ? [x0, x1, z0, z1] : null;
  };
  const counts = new Int32Array(size + 1), always = [], spans = new Array(n);
  for (let i = 0; i < n; i++) {
    const r = obstacles[i];
    P.raw[i * 4] = r.minX; P.raw[i * 4 + 1] = r.maxX; P.raw[i * 4 + 2] = r.minZ; P.raw[i * 4 + 3] = r.maxZ;
    P.box[i * 4] = (r.minX + r.maxX) / 2; P.box[i * 4 + 1] = (r.minZ + r.maxZ) / 2; P.box[i * 4 + 2] = Math.hypot(r.maxX - r.minX, r.maxZ - r.minZ) / 2;
    const sp = spans[i] = span(r);
    P.box[i * 4 + 3] = sp ? 1 : 0;
    if (!sp) { always.push(i); continue; }
    for (let x = sp[0]; x <= sp[1]; x++) for (let z = sp[2]; z <= sp[3]; z++) counts[cellKey(x, z, P.mask) + 1]++;
  }
  for (let i = 0; i < size; i++) counts[i + 1] += counts[i];
  P.start = counts; P.items = new Int32Array(counts[size]);
  const fill = counts.slice(0, size);
  for (let i = 0; i < n; i++) { const sp = spans[i]; if (sp) for (let x = sp[0]; x <= sp[1]; x++) for (let z = sp[2]; z <= sp[3]; z++) P.items[fill[cellKey(x, z, P.mask)]++] = i; }
  P.always = Int32Array.from(always);
  return P;
}
function unchanged(P, obstacles, cfg) {
  const G = OG(cfg);
  if (P.n !== obstacles.length || P.cell !== G.cell || P.maxCells !== G.maxCells) return false;
  const raw = P.raw, refs = P.refs;
  for (let i = 0; i < P.n; i++) {
    const r = obstacles[i];
    if (r !== refs[i] || r.minX !== raw[i * 4] || r.maxX !== raw[i * 4 + 1] || r.minZ !== raw[i * 4 + 2] || r.maxZ !== raw[i * 4 + 3]) return false;
  }
  return true;
}
/**
 * Static obstacles made ready for lookup: each rect's box and a coarse grid (VEHICLES.obstacleGrid). Cached per array,
 * and checked against the rects on every call, so editing, adding or removing a rect is picked up (it rebuilds).
 * stepVehicles and clearAhead call this themselves; call it after loading a town to pay the build cost up front.
 */
export function prepareObstacles(obstacles = [], cfg = VEHICLES) {
  if (!obstacles.length) return NONE;
  let P = _prepared.get(obstacles);
  if (P && unchanged(P, obstacles, cfg)) return P;
  if (!P) { P = {}; _prepared.set(obstacles, P); }
  return buildPrepared(P, obstacles, cfg);
}
/** Indices (in P.found, count returned) of rects that may touch the area x0..x1, z0..z1, each once. */
function nearRects(P, x0, x1, z0, z1) {
  const found = P.found; let k = 0;
  if (++P.gen === 0xffffffff) { P.stamp.fill(0); P.gen = 1; }
  const gen = P.gen, stamp = P.stamp;
  for (let i = 0; i < P.always.length; i++) { const j = P.always[i]; stamp[j] = gen; found[k++] = j; }
  const cx0 = Math.floor(x0 / P.cell), cx1 = Math.floor(x1 / P.cell), cz0 = Math.floor(z0 / P.cell), cz1 = Math.floor(z1 / P.cell);
  const cells = (cx1 - cx0 + 1) * (cz1 - cz0 + 1);
  if (!(cells <= P.size) || !(Math.abs(cx0) <= 1e9 && Math.abs(cx1) <= 1e9 && Math.abs(cz0) <= 1e9 && Math.abs(cz1) <= 1e9)) {
    for (let j = 0; j < P.n; j++) if (stamp[j] !== gen) { stamp[j] = gen; found[k++] = j; } // too big an area (or NaN): all of them
    return k;
  }
  for (let x = cx0; x <= cx1; x++) for (let z = cz0; z <= cz1; z++) {
    const h = cellKey(x, z, P.mask);
    for (let t = P.start[h]; t < P.start[h + 1]; t++) { const j = P.items[t]; if (stamp[j] !== gen) { stamp[j] = gen; found[k++] = j; } }
  }
  return k;
}

/**
 * Metres of free road ahead (dir 1) or behind (dir -1): to the nearest person in the cone, vehicle, obstacle or the
 * bounds edge, measured from the bumper.
 */
export function clearAhead(v, dir, world = {}, list = [], cfg = VEHICLES) {
  return clearAheadWith(v, dir, world, list, cfg, prepareObstacles(world.obstacles || EMPTY, cfg));
}
const EMPTY = [], NONE = { n: 0 };
// the three body rays against one box: from the bumper centre (bx, bz) and either side of it (+-(sx, sz)), each pulled
// back by (ox, oz); the arithmetic is kept in the original order so results match to the bit
function rays3(free, b, bx, bz, sx, sz, ox, oz, fx, fz) {
  free = Math.min(free, rayBox(bx + ox, bz + oz, fx, fz, b));
  free = Math.min(free, rayBox(bx + sx + ox, bz + sz + oz, fx, fz, b));
  return Math.min(free, rayBox(bx - sx + ox, bz - sz + oz, fx, fz, b));
}
function clearAheadWith(v, dir, world, list, cfg, P) {
  const { bounds = null, agents = [] } = world;
  const k = specOf(v, cfg), fx = Math.sin(v.heading) * dir, fz = Math.cos(v.heading) * dir, rx = -fz, rz = fx;
  const bx = v.x + fx * k.length / 2, bz = v.z + fz * k.length / 2;
  let free = cfg.look;
  // people: points in a cone that starts as wide as the vehicle plus clearance
  const half = k.width / 2 + cfg.clearance + cfg.person;
  for (const a of agents) {
    if (!onGround(a, v)) continue;
    const ox = a.x - bx, oz = a.z - bz, f = ox * fx + oz * fz;
    if (f < -0.2 || f > free) continue;
    if (Math.abs(ox * rx + oz * rz) < half + Math.max(0, f) * cfg.spread) free = Math.min(free, Math.max(0, f - cfg.person));
  }
  // solid things: three rays along the body (both sides and the middle), just inside the footprint. Each ray starts
  // within `off` of the bumper centre, so a box whose bounding circle is further than free + off away can't be hit
  // sooner than free: skip it before building its box. The order of the min()s doesn't change the result.
  const w = k.width / 2 * 0.95, off = w + 0.01 + OG(cfg).slack, sox = -fx * 0.01, soz = -fz * 0.01;
  if (P.n) {
    const q = free + off, n = nearRects(P, bx - q, bx + q, bz - q, bz + q);
    for (let t = 0; t < n; t++) {
      const i = P.found[t] * 4;
      if (Math.hypot(P.box[i] - bx, P.box[i + 1] - bz) - P.box[i + 2] - off > free) continue;
      free = rays3(free, rectInto(_rb, P.list[P.found[t]]), bx, bz, rx * w, rz * w, sox, soz, fx, fz);
    }
  }
  for (const o of list) {
    if (o === v || (o.level ?? 0) !== (v.level ?? 0)) continue;
    const ko = specOf(o, cfg);
    if (Math.hypot(o.x - bx, o.z - bz) - Math.hypot(ko.length, ko.width) / 2 - off > free) continue;
    free = rays3(free, boxInto(_vb, ko, o.x, o.z, o.heading), bx, bz, rx * w, rz * w, sox, soz, fx, fz);
  }
  const bd = boundsFor(v, bounds);
  if (bd) {
    free = Math.min(free, rayExit(bx, bz, fx, fz, bd));
    free = Math.min(free, rayExit(bx + rx * w, bz + rz * w, fx, fz, bd));
    free = Math.min(free, rayExit(bx - rx * w, bz - rz * w, fx, fz, bd));
  }
  return free;
}

/**
 * Would moving from box `before` to box `after` run into anything it wasn't already touching (an obstacle, a vehicle,
 * a person or the bounds)? Far objects are rejected by a cheap extent check first; touching ones get the full test.
 */
function blockedMove(v, before, after, world, list, cfg, P) {
  const { bounds = null, agents = [] } = world, slack = OG(cfg).slack;
  const ex = after.hl * Math.abs(after.ux) + after.hw * Math.abs(after.uz) + slack, ez = after.hl * Math.abs(after.uz) + after.hw * Math.abs(after.ux) + slack;
  if (P.n) {
    const n = nearRects(P, after.cx - ex, after.cx + ex, after.cz - ez, after.cz + ez);
    for (let t = 0; t < n; t++) {
      const r = P.list[P.found[t]];
      if (r.minX > after.cx + ex || r.maxX < after.cx - ex || r.minZ > after.cz + ez || r.maxZ < after.cz - ez) continue;
      rectInto(_rb, r);
      if (boxOverlap(after, _rb) && !boxOverlap(before, _rb)) return true;
    }
  }
  const ra = Math.hypot(after.hl, after.hw);
  for (const o of list) {
    if (o === v || (o.level ?? 0) !== (v.level ?? 0)) continue;
    const ko = specOf(o, cfg);
    if (Math.hypot(o.x - after.cx, o.z - after.cz) > ra + Math.hypot(ko.length, ko.width) / 2 + slack) continue;
    boxInto(_vb, ko, o.x, o.z, o.heading);
    if (boxOverlap(after, _vb) && !boxOverlap(before, _vb)) return true;
  }
  for (const a of agents) if (onGround(a, v) && pointInBox(after, a.x, a.z, cfg.person) && !pointInBox(before, a.x, a.z, cfg.person)) return true;
  const bd = boundsFor(v, bounds);
  return !!bd && cornersOut(after, bd) && !cornersOut(before, bd);
}

/** Steering and speed wanted to reach a point (pure pursuit from the rear axle). */
function pursue(v, k, cfg, t, arriving, mayReverse) {
  const L = k.wheelbase, smax = steerLimit(k), R = turnRadius(k), fx = Math.sin(v.heading), fz = Math.cos(v.heading);
  const rx = v.x - fx * L / 2, rz = v.z - fz * L / 2, dx = t.x - rx, dz = t.z - rz, ld = Math.hypot(dx, dz);
  const alpha = wrap(Math.atan2(dx, dz) - v.heading), s = alpha >= 0 ? 1 : -1;
  // the turning circle on that side: a point inside it can't be reached going forward, so back up first
  const cx = rx + fz * R * s, cz = rz - fx * R * s, inside = Math.hypot(t.x - cx, t.z - cz) < R * (v.reversing ? 1.3 : 0.95);
  if (mayReverse && inside) { v.reversing = true; return { steer: -s * smax, speed: -k.reverse * 0.7 }; }
  v.reversing = false;
  const steer = Math.abs(alpha) < Math.PI / 2 ? clamp(Math.atan(2 * L * Math.sin(alpha) / Math.max(ld, 0.1)), -smax, smax) : s * smax;
  let speed = Math.min(k.maxSpeed, Math.sqrt(k.latAcc * L / Math.max(Math.tan(Math.abs(steer)), 1e-3)));
  if (arriving) speed = Math.min(speed, Math.sqrt(2 * k.brake * cfg.approach * Math.max(0, Math.hypot(t.x - v.x, t.z - v.z) - cfg.arrive * 0.5)));
  return { steer, speed };
}

/**
 * Advance every vehicle by dt seconds. world: {bounds, obstacles: [{minX, maxX, minZ, maxZ}], agents: nav agents}.
 * Returns the vehicles that reached their driveTo spot this step.
 */
export function stepVehicles(list, dt, world = {}, cfg = VEHICLES) {
  const arrived = [], P = prepareObstacles(world.obstacles || EMPTY, cfg); // once per step, not per vehicle
  for (const v of list) {
    const k = specOf(v, cfg), smax = steerLimit(k);
    let steerT = v.steer, speedT = 0; // speedT null = coast
    if (v.mode === 'manual' && v.input) {
      const th = v.input.throttle; steerT = -v.input.steer * smax;
      if (th > 0) speedT = v.speed < -cfg.stop ? 0 : th * k.maxSpeed;
      else if (th < 0) speedT = v.speed > cfg.stop ? 0 : th * k.reverse;
      else speedT = null;
    } else if (v.mode === 'to' && v.dest) {
      if (Math.hypot(v.dest.x - v.x, v.dest.z - v.z) < cfg.arrive) { v.mode = 'idle'; v.dest = null; v.reversing = false; arrived.push(v); }
      else ({ steer: steerT, speed: speedT } = pursue(v, k, cfg, v.dest, true, true));
    } else if (v.mode === 'lane' && v.aim) {
      ({ steer: steerT, speed: speedT } = pursue(v, k, cfg, v.aim, false, false));
      speedT = Math.min(speedT, v.want ?? k.maxSpeed);
    }
    // hazards: cap the speed so the vehicle can stop short of whatever is in the way
    const dir = (speedT ?? v.speed) < -1e-3 || v.speed < -cfg.stop ? -1 : 1;
    const cap = Math.sqrt(2 * k.brake * cfg.comfort * Math.max(0, clearAheadWith(v, dir, world, list, cfg, P) - cfg.gap));
    if (speedT === null) { if (Math.abs(v.speed) > cap) speedT = dir * cap; }
    else speedT = dir > 0 ? Math.min(speedT, cap) : Math.max(speedT, -cap);
    // controls: steer at a limited rate; accelerate, brake or coast toward the wanted speed
    v.steer += clamp(steerT - v.steer, -k.steerRate * dt, k.steerRate * dt);
    if (speedT === null) v.speed -= Math.sign(v.speed) * Math.min(Math.abs(v.speed), k.coast * dt);
    else {
      const gaining = v.speed * speedT >= 0 && Math.abs(speedT) > Math.abs(v.speed), rate = gaining ? k.accel : k.brake;
      let n = v.speed + clamp(speedT - v.speed, -rate * dt, rate * dt);
      if ((v.speed > 0 && n < 0) || (v.speed < 0 && n > 0)) n = 0; // stop before changing direction
      v.speed = n;
    }
    if (Math.abs(v.speed) < 1e-9) { v.speed = 0; continue; }
    // kinematic bicycle: the rear axle rolls along the heading, which turns with the front wheels
    const L = k.wheelbase, h = v.heading + v.speed * Math.tan(v.steer) / L * dt;
    const rx = v.x - Math.sin(v.heading) * L / 2 + Math.sin(h) * v.speed * dt, rz = v.z - Math.cos(v.heading) * L / 2 + Math.cos(h) * v.speed * dt;
    const px = rx + Math.sin(h) * L / 2, pz = rz + Math.cos(h) * L / 2, ph = wrap(h);
    // refuse any move into something it wasn't already touching
    if (blockedMove(v, boxInto(_before, k, v.x, v.z, v.heading), boxInto(_after, k, px, pz, ph), world, list, cfg, P)) { v.speed = 0; v.blocked = true; continue; }
    v.x = px; v.z = pz; v.heading = ph; v.blocked = false;
  }
  return arrived;
}

// ---- getting in and out ----
const freeSeat = (v) => { const used = new Set(Object.values(v.seatOf || {})); for (let i = 1; i <= v.seats; i++) if (!used.has(i)) return i; return -1; };
/** Which door a seat uses: 'left' | 'right'. Seats past the kind's layout use the last one. */
export function seatSide(v, seat, cfg = VEHICLES) { const s = specOf(v, cfg).seatsAt; return s[Math.min(seat, s.length - 1)].side; }
/** The seat (0 = driver) and door side someone would get, or null if they can't. Used by the verb menu. */
export function seatFor(v, asDriver, cfg = VEHICLES) {
  const seat = asDriver ? (v.driver == null ? 0 : -1) : freeSeat({ seats: v.seats ?? 1, seatOf: v.seatOf || {} });
  // a bare {kind: 'vehicle'} target (no type) gets the usual layout: driver left, passengers right
  return seat < 0 ? null : { seat, side: cfg.kinds[v.type] ? seatSide(v, seat, cfg) : (seat === 0 ? 'left' : 'right') };
}
const idOf = (a) => (a && typeof a === 'object' ? a.id : a);
/** Is this agent (or id) aboard? */
export const aboard = (v, a) => { const id = idOf(a); return id != null && (v.driver === id || (v.passengers || []).includes(id)); };

/**
 * Get in. agent: an id, or a nav agent (then it's marked seated, which nav.step skips). asDriver: take the wheel.
 * Returns {seat, side, role} or null (no free seat, or already aboard). The game hides the person while seated.
 */
export function board(v, agent, asDriver = false, cfg = VEHICLES) {
  const id = idOf(agent); if (id == null || aboard(v, id)) return null;
  const s = asDriver ? (v.driver == null ? 0 : -1) : freeSeat(v);
  if (s < 0) return null;
  if (s === 0) v.driver = id; else v.passengers.push(id);
  v.seatOf[id] = s;
  if (typeof agent === 'object') { agent.seated = v.id ?? true; agent.dest = null; agent.moving = false; }
  return { seat: s, side: seatSide(v, s, cfg), role: s === 0 ? 'driver' : 'passenger' };
}

/**
 * Get out. Returns the exit point beside that seat's door {x, z, heading, side}, or null (not aboard, or moving).
 * world.obstacles / world.bounds (optional): if that door is blocked, they climb across and use the other side.
 * Given a nav agent, it is placed at the exit point and unseated. A driver leaving parks the vehicle.
 */
export function alight(v, agent, world = {}, cfg = VEHICLES) {
  const id = idOf(agent); if (!aboard(v, id) || Math.abs(v.speed) > cfg.alightSpeed) return null;
  const k = specOf(v, cfg), s = v.seatOf[id] ?? (v.driver === id ? 0 : 1), seat = k.seatsAt[Math.min(s, k.seatsAt.length - 1)];
  const fx = Math.sin(v.heading), fz = Math.cos(v.heading), out = k.width / 2 + cfg.doorGap;
  const at = (side) => { const sg = side === 'left' ? 1 : -1; return { x: v.x + fx * seat.fwd + fz * out * sg, z: v.z + fz * seat.fwd - fx * out * sg, heading: v.heading + (Math.PI / 2) * sg, side }; };
  const blocked = (p) => (world.obstacles || []).some((r) => p.x > r.minX - cfg.person && p.x < r.maxX + cfg.person && p.z > r.minZ - cfg.person && p.z < r.maxZ + cfg.person)
    || (() => { const bd = world.bounds && boundsFor({ level: v.level ?? 0 }, world.bounds); return bd ? p.x < bd.minX || p.x > bd.maxX || p.z < bd.minZ || p.z > bd.maxZ : false; })();
  let p = at(seat.side); if (blocked(p)) { const q = at(seat.side === 'left' ? 'right' : 'left'); if (!blocked(q)) p = q; }
  p.heading = wrap(p.heading);
  if (v.driver === id) { v.driver = null; park(v); } else v.passengers = v.passengers.filter((x) => x !== id);
  delete v.seatOf[id];
  if (typeof agent === 'object') { agent.seated = null; agent.x = p.x; agent.z = p.z; agent.y = v.y ?? 0; agent.level = v.level ?? 0; agent.heading = p.heading; }
  return p;
}

// ---- animation helpers ----
/** Roll the wheels: returns the wheel's spin angle (rad, 0..2PI) after dt. radius defaults to the kind's. */
export function wheelSpin(v, dt, radius, cfg = VEHICLES) {
  const r = radius ?? specOf(v, cfg).wheelRadius, T = Math.PI * 2;
  v.spin = (((v.spin || 0) + v.speed * dt / r) % T + T) % T;
  return v.spin;
}
/** The front wheels' angle relative to the body, as a rotation.y (positive turns toward +heading, i.e. left). */
export const steerAngle = (v) => v.steer;

// ---- traffic ----
export const TRAFFIC = {
  keepRight: 1.6, // m right of a two-way road's centreline (one-way roads drive on it)
  lookMin: 4, // m: steer toward a point at least this far along the lane
  lookTime: 0.6, // s: and further at speed
  cruise: 0.7, // share of the kind's top speed
  minGap: 2, // m bumper to bumper when queued
  join: 3, // m: a lane whose start is this close to another's end continues it
  choose: (options) => options[0], // (lanes, vehicle) -> next lane at a junction; pass a seeded pick for variety
};

function makeLane(points, offset, loop, road) {
  const n = points.length, pts = [];
  for (let i = 0; i < n; i++) {
    // right of travel = (-dz, dx); average the two segments meeting at a point
    const a = points[loop ? (i - 1 + n) % n : Math.max(0, i - 1)], b = points[loop ? (i + 1) % n : Math.min(n - 1, i + 1)];
    const p = points[i], d1 = i > 0 || loop ? [p.x - a.x, p.z - a.z] : [b.x - p.x, b.z - p.z], d2 = i < n - 1 || loop ? [b.x - p.x, b.z - p.z] : d1;
    const l1 = Math.hypot(...d1) || 1, l2 = Math.hypot(...d2) || 1, tx = d1[0] / l1 + d2[0] / l2, tz = d1[1] / l1 + d2[1] / l2, tl = Math.hypot(tx, tz) || 1;
    const m = offset / Math.max(0.35, (tx * d1[0] / l1 + tz * d1[1] / l1) / tl); // miter: stay offset from both segments
    pts.push({ x: p.x - (tz / tl) * m, z: p.z + (tx / tl) * m });
  }
  if (loop) pts.push({ ...pts[0] });
  const cum = [0]; for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z));
  return { pts, cum, length: cum[cum.length - 1], loop, road, next: [] };
}

/** The point and heading s metres along a lane (wraps on a loop, clamps otherwise). */
export function laneAt(lane, s) {
  s = lane.loop ? ((s % lane.length) + lane.length) % lane.length : clamp(s, 0, lane.length);
  let i = 1; while (i < lane.cum.length - 1 && lane.cum[i] < s) i++;
  const a = lane.pts[i - 1], b = lane.pts[i], seg = lane.cum[i] - lane.cum[i - 1] || 1, t = (s - lane.cum[i - 1]) / seg;
  return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, heading: Math.atan2(b.x - a.x, b.z - a.z) };
}
/** How far along a lane the nearest point to (x, z) is. */
export function laneProject(lane, x, z) {
  let best = Infinity, bs = 0;
  for (let i = 1; i < lane.pts.length; i++) {
    const a = lane.pts[i - 1], b = lane.pts[i], dx = b.x - a.x, dz = b.z - a.z, l2 = dx * dx + dz * dz || 1;
    const t = clamp(((x - a.x) * dx + (z - a.z) * dz) / l2, 0, 1), d = Math.hypot(a.x + dx * t - x, a.z + dz * t - z);
    if (d < best) { best = d; bs = lane.cum[i - 1] + t * Math.sqrt(l2); }
  }
  return bs;
}

/**
 * Traffic on road polylines. roads: [{points: [{x, z}] | [[x, z]], twoWay = true, loop = false, speed?}].
 * Each two-way road becomes two lanes, each kept to the right of the centreline. Call update(list) every frame
 * before stepVehicles(list, ...): it points every vehicle added with add() along its lane at a cruising speed,
 * slowing behind the vehicle ahead in the same lane so they queue. At a lane's end a vehicle takes a joining lane
 * (cfg.choose) or stops. Vehicles not added (a player's car) are ignored here but still seen by stepVehicles' cone.
 */
export function makeTraffic(roads, cfg = TRAFFIC, vcfg = VEHICLES) {
  const lanes = [];
  for (const [ri, r] of roads.entries()) {
    const pts = r.points.map((p) => (Array.isArray(p) ? { x: p[0], z: p[1] } : { x: p.x, z: p.z }));
    const two = r.twoWay !== false, off = two ? cfg.keepRight : 0;
    lanes.push({ ...makeLane(pts, off, !!r.loop, ri), speed: r.speed ?? null });
    if (two) lanes.push({ ...makeLane([...pts].reverse(), off, !!r.loop, ri), speed: r.speed ?? null });
  }
  lanes.forEach((l, i) => { l.id = i; });
  for (const l of lanes) {
    if (l.loop) continue;
    const end = l.pts[l.pts.length - 1];
    const joins = lanes.filter((o) => o !== l && !o.loop && Math.hypot(o.pts[0].x - end.x, o.pts[0].z - end.z) <= cfg.join);
    const ahead = joins.filter((o) => o.road !== l.road); // no U-turns unless there's nothing else
    l.next = (ahead.length ? ahead : joins).map((o) => o.id);
  }
  return {
    lanes,
    /** Put a vehicle on lane i, s metres along it, and hand it to traffic. */
    add(v, i, s = 0) {
      const p = laneAt(lanes[i], s); v.x = p.x; v.z = p.z; v.heading = p.heading;
      v.traffic = { lane: i, s }; v.mode = 'lane'; v.dest = null; v.input = null; return v;
    },
    /** Take a vehicle out of traffic (someone took the wheel); it parks. */
    remove(v) { delete v.traffic; park(v); v.aim = null; v.want = null; },
    update(list) {
      for (const v of list) if (v.traffic) v.traffic.s = laneProject(lanes[v.traffic.lane], v.x, v.z);
      for (const v of list) {
        if (!v.traffic) continue;
        const k = specOf(v, vcfg); let lane = lanes[v.traffic.lane], s = v.traffic.s;
        if (!lane.loop && lane.length - s < 1 && lane.next.length) { // move onto the next lane
          const opts = lane.next.map((i) => lanes[i]), n = cfg.choose(opts, v) || opts[0];
          v.traffic.lane = n.id; lane = n; s = v.traffic.s = laneProject(n, v.x, v.z);
        }
        const look = Math.max(cfg.lookMin, Math.abs(v.speed) * cfg.lookTime);
        let want = Math.min(k.maxSpeed * cfg.cruise, lane.speed ?? Infinity), aim;
        if (lane.loop || s + look <= lane.length) aim = laneAt(lane, s + look);
        else if (lane.next.length) aim = laneAt(lanes[lane.next[0]], s + look - lane.length);
        else { // dead end: roll up to the end and stop
          const e = laneAt(lane, lane.length), fx = Math.sin(e.heading), fz = Math.cos(e.heading);
          aim = { x: e.x + fx * cfg.lookMin, z: e.z + fz * cfg.lookMin };
          want = Math.min(want, Math.sqrt(2 * k.brake * vcfg.approach * Math.max(0, lane.length - s - 0.5)));
        }
        // follow the vehicle ahead in the same lane
        for (const o of list) {
          if (o === v || !o.traffic || o.traffic.lane !== v.traffic.lane) continue;
          let ds = o.traffic.s - s; if (lane.loop && ds < 0) ds += lane.length;
          if (ds <= 0) continue;
          const gap = ds - (specOf(o, vcfg).length + k.length) / 2;
          want = Math.min(want, Math.sqrt(2 * k.brake * vcfg.comfort * Math.max(0, gap - cfg.minGap)));
        }
        v.mode = 'lane'; v.aim = aim; v.want = want;
      }
    },
  };
}
