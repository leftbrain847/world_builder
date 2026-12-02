/**
 * Movement on the ground plane, for the person you control, an explorer, or a crowd.
 * Pure (no three.js, no DOM): positions are {x, z}, headings are radians where 0 faces +z and PI/2 faces +x.
 *
 * - Tap to go: give an agent a destination; it turns toward it, walks or runs, and stops on arrival.
 * - Gaits: 'walk', 'run', 'stop' (no fatigue). A cruising agent (no destination) keeps walking along its heading.
 * - Crowd avoidance: agents steer away from neighbours inside NAV.avoid.radius, so people pass around each other
 *   instead of through. Agents with `fixed: true` (standing, talking) are obstacles that don't move.
 * - pace: a per-agent speed multiplier (an old man strolls, a clerk hurries); cfg overrides apply to everyone.
 * - Bounds: agents stay inside a rectangle the game supplies (sidewalks, a plaza, a room).
 * - Levels: every agent has a height y (default 0) and a level (default 0, the ground). Bounds can be one rect for
 *   everyone, or a list of per-level rects {level, minX, maxX, minZ, maxZ, y}; an agent's own `bounds` (set by a
 *   ladder when they step onto a roof) wins over both. Only agents on the same level avoid each other.
 * - Steering (a stick): steer(agent, dirX, dirZ, speed01) each frame instead of a destination. The agent turns toward
 *   that direction at turnRate and moves at a speed mapped from speed01 (NAV.steer: a stroll, walking at walkAt, running
 *   at 1), with the same avoidance and bounds. Speed eases up and, when the input stops, eases down to a stand
 *   (NAV.steer.release), along the last heading. Agents that never steer behave exactly as before.
 * - Ghosts: an agent with `ghost: true` (a bodiless explorer) is in nobody's way and nobody is in its: no avoidance
 *   either way, no overlap push, no bounds. It still turns, steers and goes to destinations. Other agents move exactly
 *   as if it weren't there.
 * - Busy agents: someone on a ladder (`climb`, see ladders.js) or in a vehicle (`seated`, see vehicles.js) is left
 *   alone by step() and isn't an obstacle to anyone.
 */

export const NAV = {
  speed: { walk: 1.35, run: 3.4, stop: 0 }, // m/s
  turnRate: 7, // rad/s at most
  arrive: 0.2, // m: close enough counts as there
  avoid: { radius: 0.62, strength: 1.6, lookAhead: 1.2 }, // personal space (m), push weight, how far ahead (s) to look
  // steer(): speed01 walkAt = walking pace, 1 = running pace, linear between (and from 0 to walkAt);
  // accel: speed01 per second it rises by at most; release: s to ease from full speed to a stand once input stops;
  // runFrom: m/s (before pace) from which clipFor says 'run'
  steer: { walkAt: 0.6, accel: 4, release: 0.22, runFrom: 2.3 },
};

/** A new agent. heading defaults to facing +z. */
export function makeAgent({ x = 0, y = 0, z = 0, level = 0, heading = 0, gait = 'walk', cruise = false, fixed = false, id = null, pace = 1 } = {}) {
  return { id, x, y, z, level, heading, gait, cruise, fixed, pace, dest: null, moving: false, speed: 0 };
}

/** Is this agent off the ground plane's business right now (climbing a ladder, or seated in a vehicle)? */
export const isBusy = (a) => !!(a.climb || a.seated);
const levelOf = (a) => a.level ?? 0;
const outOfCrowd = (a) => isBusy(a) || !!a.ghost; // not in the neighbour grid: never an obstacle, never pushed

/**
 * The rect an agent is held in: its own `bounds`, else the entry for its level in a per-level list, else a single
 * rect (one without a `level`, or with the agent's level). null = unbounded.
 */
export function boundsFor(agent, bounds) {
  if (agent.bounds) return agent.bounds;
  if (!bounds) return null;
  if (Array.isArray(bounds)) return bounds.find((b) => (b.level ?? 0) === levelOf(agent)) || null;
  return bounds.level == null || bounds.level === levelOf(agent) ? bounds : null;
}

/** Send an agent somewhere. gait: 'walk' | 'run'; keeps the current gait when omitted. */
export function goTo(agent, x, z, gait) {
  agent.dest = { x, z };
  if (agent.steerV) agent.steerV = 0; // a destination ends any stick easing
  if (gait) agent.gait = gait;
  if (agent.gait === 'stop') agent.gait = 'walk';
  agent.cruise = false;
}

/** Change gait. 'stop' halts in place and clears the destination; 'walk'/'run' resume toward it, if any. */
export function setGait(agent, gait) {
  agent.gait = gait;
  if (gait === 'stop') agent.dest = null;
}

/**
 * Steer directly, for this step: a ground direction (dirX, dirZ; normalised here) and speed01 0..1. Call it every
 * frame while the input is held; a step with no call eases the agent to a stand. Drops any destination or cruise.
 */
export function steer(agent, dirX, dirZ, speed01) {
  const d = Math.hypot(dirX, dirZ), s = Math.max(0, Math.min(1, Number(speed01) || 0));
  agent.dest = null; agent.cruise = false; agent.fixed = false;
  agent.steer = d > 1e-9 && s > 0 ? { x: dirX / d, z: dirZ / d, s } : { x: 0, z: 0, s: 0 };
  if (agent.steerV == null) agent.steerV = 0;
}

/** m/s (before pace) for a steering factor 0..1. */
export function steerSpeed(s01, cfg = NAV) {
  const S = cfg.steer ?? NAV.steer, w = cfg.speed.walk, r = cfg.speed.run, k = Math.max(0, Math.min(1, s01));
  return k <= S.walkAt ? w * (k / S.walkAt) : w + (r - w) * ((k - S.walkAt) / (1 - S.walkAt));
}

const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));

// ---- spatial hash for neighbour lookups ----
// A uniform grid with cell = the avoid reach (2 * radius), hashed into a power-of-two bucket table. Each bucket is a
// doubly linked list of agent indices kept in ascending order, and a query merges the 3 x 3 cells around a point in
// index order. So step() visits exactly the neighbours the all-pairs loop would find, in the same order, and its
// floating-point sums come out bit for bit the same. Rebuilt once per step and updated whenever an agent moves.
// Buffers live in this cache and only grow, so a steady crowd allocates nothing per step.
export const NAV_GRID = {
  cellPad: 1 + 1e-9, // cell = reach * cellPad: a hair over reach so rounding in x / cell can't split a close pair 2 cells apart
  maxCell: 1e9, // |x / cell| past this (or not finite) goes in the catch-all bucket every query reads
  minTable: 64, // smallest bucket table; it grows to a power of two >= 2 * agents
};
const _g = { cap: 0, size: 0, mask: 0, head: null, next: null, prev: null, slot: null, cand: null, cur: null, cs: 1 };
const WILD = () => _g.size; // the catch-all bucket's index (one past the hashed ones)

function gridReserve(n) {
  if (n > _g.cap) {
    const cap = Math.max(n, _g.cap * 2, 64);
    _g.next = new Int32Array(cap); _g.prev = new Int32Array(cap); _g.slot = new Int32Array(cap); _g.cand = new Int32Array(cap); _g.cap = cap;
  }
  let size = NAV_GRID.minTable; while (size < n * 2) size *= 2;
  if (size > _g.size) { _g.size = size; _g.mask = size - 1; _g.head = new Int32Array(size + 1); }
  if (!_g.cur) _g.cur = new Int32Array(10);
}
const cellHash = (cx, cz) => (Math.imul(cx | 0, 73856093) ^ Math.imul(cz | 0, 19349663)) & _g.mask;
function slotAt(x, z) {
  const q = Math.floor(x / _g.cs), r = Math.floor(z / _g.cs);
  if (!(Math.abs(q) <= NAV_GRID.maxCell && Math.abs(r) <= NAV_GRID.maxCell)) return WILD();
  return cellHash(q, r);
}
function gridInsert(i, s) { // into bucket s, keeping it ascending
  const { head, next, prev, slot } = _g;
  slot[i] = s;
  let p = -1, c = head[s];
  while (c >= 0 && c < i) { p = c; c = next[c]; }
  prev[i] = p; next[i] = c;
  if (p >= 0) next[p] = i; else head[s] = i;
  if (c >= 0) prev[c] = i;
}
function gridRemove(i) {
  const { head, next, prev, slot } = _g, s = slot[i], p = prev[i], c = next[i];
  if (p >= 0) next[p] = c; else head[s] = c;
  if (c >= 0) prev[c] = p;
}
function gridMoved(i, a) { // call after agent i (in the grid) changed position
  const s = slotAt(a.x, a.z);
  if (s !== _g.slot[i]) { gridRemove(i); gridInsert(i, s); }
}
function gridBuild(agents, reach) {
  const n = agents.length; gridReserve(n);
  _g.cs = reach * NAV_GRID.cellPad; _g.head.fill(-1, 0, _g.size + 1);
  for (let i = n - 1; i >= 0; i--) { // descending + insert at the front = ascending buckets
    const a = agents[i];
    if (outOfCrowd(a)) { _g.slot[i] = -1; continue; }
    const s = slotAt(a.x, a.z), h = _g.head[s];
    _g.slot[i] = s; _g.prev[i] = -1; _g.next[i] = h; if (h >= 0) _g.prev[h] = i; _g.head[s] = i;
  }
}
/**
 * Fill _g.cand with every grid agent index > after that could be within reach of (x, z), ascending, and return how
 * many. A point outside the hashable range gets every agent in the grid.
 */
function gridQuery(x, z, after, n) {
  const { head, next, slot, cand: cand0, cur } = _g;
  let k = 0;
  const q = Math.floor(x / _g.cs), r = Math.floor(z / _g.cs);
  if (!(Math.abs(q) <= NAV_GRID.maxCell && Math.abs(r) <= NAV_GRID.maxCell)) {
    for (let j = after + 1; j < n; j++) if (slot[j] >= 0) cand0[k++] = j;
    return k;
  }
  // the distinct buckets to read (cells can share one), each starting past `after`
  let nb = 0;
  for (let e = 0; e < 10; e++) { // 9 cells, then the catch-all; buckets are stored as -2 - s while collecting
    const s = e < 9 ? cellHash(q + (e % 3) - 1, r + ((e / 3) | 0) - 1) : WILD();
    let dup = false; for (let t = 0; t < nb; t++) if (cur[t] === -2 - s) { dup = true; break; }
    if (!dup) cur[nb++] = -2 - s;
  }
  for (let t = 0; t < nb; t++) { let c = head[-2 - cur[t]]; while (c >= 0 && c <= after) c = next[c]; cur[t] = c; }
  // k-way merge of ascending lists
  for (;;) {
    let best = -1, bt = -1;
    for (let t = 0; t < nb; t++) { const c = cur[t]; if (c >= 0 && (best < 0 || c < best)) { best = c; bt = t; } }
    if (best < 0) break;
    cand0[k++] = best; cur[bt] = next[best];
  }
  return k;
}

/**
 * Advance every agent by dt seconds. bounds: {minX, maxX, minZ, maxZ} or a per-level list (optional), cfg overrides NAV.
 * Returns the agents that arrived this step. Neighbours come from a spatial hash, so a crowd costs about n, not n^2;
 * the result is the same as checking every pair.
 */
export function step(agents, dt, bounds = null, cfg = NAV) {
  const arrived = [];
  const A = cfg.avoid, n = agents.length;
  const reach = A.radius * 2, minD = A.radius;
  const near = (a, b) => b !== a && !outOfCrowd(b) && levelOf(b) === levelOf(a); // who counts as a neighbour
  const grid = !(reach <= 0); // a reach of 0 or less touches no one (NaN reach still goes through the grid, as all-wild)
  if (grid) gridBuild(agents, reach);
  for (let i = 0; i < n; i++) {
    const a = agents[i];
    if (isBusy(a)) { a.steer = null; continue; } // a ladder or a vehicle moves them
    if (a.fixed) { a.moving = false; a.speed = 0; continue; }
    let wx = 0, wz = 0, want = false, sv = -1; // desired direction (unit), or none to stand; sv: steered speed factor
    if (a.steer || a.steerV > 0) { // steered (a stick): this step's input, or easing to a stand without one
      const S = cfg.steer ?? NAV.steer, inp = a.steer, goal = inp ? inp.s : 0; a.steer = null;
      const v = a.steerV || 0, up = goal > v;
      a.steerV = up ? Math.min(goal, v + S.accel * dt) : Math.max(goal, v - dt / S.release);
      if (a.steerV <= 0) { a.steerV = 0; a.moving = false; a.speed = 0; continue; }
      if (inp && inp.s > 0) { wx = inp.x; wz = inp.z; } else { wx = Math.sin(a.heading); wz = Math.cos(a.heading); }
      want = true; sv = a.steerV;
    } else if (a.gait !== 'stop' && a.dest) {
      const dx = a.dest.x - a.x, dz = a.dest.z - a.z, d = Math.hypot(dx, dz);
      if (d <= cfg.arrive) { a.dest = null; arrived.push(a); }
      else { wx = dx / d; wz = dz / d; want = true; }
    } else if (a.gait !== 'stop' && a.cruise) { wx = Math.sin(a.heading); wz = Math.cos(a.heading); want = true; }
    if (!want) { a.moving = false; a.speed = 0; continue; }
    // separation: push away from anyone inside personal space, weighted by how close (and ahead) they are
    let px = 0, pz = 0;
    const k = grid && !a.ghost ? gridQuery(a.x, a.z, -1, n) : 0, cand = _g.cand;
    for (let c = 0; c < k; c++) {
      const b = agents[cand[c]];
      if (!near(a, b)) continue;
      const ox = a.x - b.x, oz = a.z - b.z, d = Math.hypot(ox, oz);
      if (d >= reach || d < 1e-6) continue;
      const ahead = (-ox * wx - oz * wz) / d; // 1 = straight ahead
      const w = (1 - d / reach) * (0.5 + 0.5 * Math.max(0, ahead));
      px += (ox / d) * w; pz += (oz / d) * w;
      // sidestep: when someone is ahead, also slide to the side (right of travel) so two walkers pass instead of stalling
      if (ahead > 0.3) { px += wz * w * 0.7; pz += -wx * w * 0.7; }
    }
    let vx = wx + px * A.strength, vz = wz + pz * A.strength;
    const vl = Math.hypot(vx, vz) || 1; vx /= vl; vz /= vl;
    // turn toward the steering direction at a limited rate
    const target = Math.atan2(vx, vz), diff = wrapAngle(target - a.heading), maxTurn = cfg.turnRate * dt;
    a.heading = wrapAngle(a.heading + Math.max(-maxTurn, Math.min(maxTurn, diff)));
    // slow down while turning hard, so a U-turn doesn't sweep a wide arc
    const sp = (sv >= 0 ? steerSpeed(sv, cfg) : cfg.speed[a.gait]) * (a.pace ?? 1) * Math.max(0.25, Math.cos(Math.min(Math.PI / 2, Math.abs(diff))));
    a.x += Math.sin(a.heading) * sp * dt; a.z += Math.cos(a.heading) * sp * dt;
    const bd = a.ghost ? null : boundsFor(a, bounds);
    if (bd) { a.x = Math.max(bd.minX, Math.min(bd.maxX, a.x)); a.z = Math.max(bd.minZ, Math.min(bd.maxZ, a.z)); if (bd.y != null) a.y = bd.y; }
    a.moving = true; a.speed = sp;
    if (grid && !a.ghost) gridMoved(i, a);
  }
  // last resort: no two agents overlap closer than half personal space (resolves crowding the steering couldn't)
  if (!grid) return arrived;
  for (let i = 0; i < n; i++) {
    const a = agents[i]; if (outOfCrowd(a)) continue;
    // candidates come from where a stood when gathered; a can be pushed while its pairs resolve, so gather again
    // before it strays far enough (cell - minD) for someone outside that set to come within minD
    let gx = a.x, gz = a.z, last = i, k = gridQuery(gx, gz, i, n), c = 0;
    const cand = _g.cand;
    while (c < k) {
      const j = cand[c++], b = agents[j]; last = j;
      if (!near(a, b)) continue;
      const ox = a.x - b.x, oz = a.z - b.z, d = Math.hypot(ox, oz);
      if (d >= minD || d < 1e-6) continue;
      const push = (minD - d) / 2, ux = ox / d, uz = oz / d;
      if (!a.fixed && !b.fixed) { a.x += ux * push; a.z += uz * push; b.x -= ux * push; b.z -= uz * push; }
      else if (!a.fixed) { a.x += ux * push * 2; a.z += uz * push * 2; }
      else if (!b.fixed) { b.x -= ux * push * 2; b.z -= uz * push * 2; }
      gridMoved(i, a); gridMoved(j, b);
      if (!(Math.hypot(a.x - gx, a.z - gz) < minD * 0.9)) { gx = a.x; gz = a.z; k = gridQuery(gx, gz, last, n); c = 0; }
    }
  }
  return arrived;
}

/** Which animation an agent should be playing: 'run' | 'walk' | 'idle'. A steered agent runs or walks by its speed. */
export function clipFor(agent, cfg = NAV) {
  if (!agent.moving) return 'idle';
  if (agent.steerV > 0) return agent.speed / (agent.pace ?? 1) >= (cfg.steer ?? NAV.steer).runFrom ? 'run' : 'walk';
  return agent.gait === 'run' ? 'run' : 'walk';
}
