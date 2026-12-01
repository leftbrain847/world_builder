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
 * - Busy agents: someone on a ladder (`climb`, see ladders.js) or in a vehicle (`seated`, see vehicles.js) is left
 *   alone by step() and isn't an obstacle to anyone.
 */

export const NAV = {
  speed: { walk: 1.35, run: 3.4, stop: 0 }, // m/s
  turnRate: 7, // rad/s at most
  arrive: 0.2, // m: close enough counts as there
  avoid: { radius: 0.62, strength: 1.6, lookAhead: 1.2 }, // personal space (m), push weight, how far ahead (s) to look
};

/** A new agent. heading defaults to facing +z. */
export function makeAgent({ x = 0, y = 0, z = 0, level = 0, heading = 0, gait = 'walk', cruise = false, fixed = false, id = null, pace = 1 } = {}) {
  return { id, x, y, z, level, heading, gait, cruise, fixed, pace, dest: null, moving: false, speed: 0 };
}

/** Is this agent off the ground plane's business right now (climbing a ladder, or seated in a vehicle)? */
export const isBusy = (a) => !!(a.climb || a.seated);
const levelOf = (a) => a.level ?? 0;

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
  if (gait) agent.gait = gait;
  if (agent.gait === 'stop') agent.gait = 'walk';
  agent.cruise = false;
}

/** Change gait. 'stop' halts in place and clears the destination; 'walk'/'run' resume toward it, if any. */
export function setGait(agent, gait) {
  agent.gait = gait;
  if (gait === 'stop') agent.dest = null;
}

const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * Advance every agent by dt seconds. bounds: {minX, maxX, minZ, maxZ} or a per-level list (optional), cfg overrides NAV.
 * Returns the agents that arrived this step.
 */
export function step(agents, dt, bounds = null, cfg = NAV) {
  const arrived = [];
  const A = cfg.avoid;
  const near = (a, b) => b !== a && !isBusy(b) && levelOf(b) === levelOf(a); // who counts as a neighbour
  for (const a of agents) {
    if (isBusy(a)) continue; // a ladder or a vehicle moves them
    if (a.fixed) { a.moving = false; a.speed = 0; continue; }
    let want = null; // desired direction (unit), or null to stand
    if (a.gait !== 'stop' && a.dest) {
      const dx = a.dest.x - a.x, dz = a.dest.z - a.z, d = Math.hypot(dx, dz);
      if (d <= cfg.arrive) { a.dest = null; arrived.push(a); }
      else want = { x: dx / d, z: dz / d };
    } else if (a.gait !== 'stop' && a.cruise) want = { x: Math.sin(a.heading), z: Math.cos(a.heading) };
    if (!want) { a.moving = false; a.speed = 0; continue; }
    // separation: push away from anyone inside personal space, weighted by how close (and ahead) they are
    let px = 0, pz = 0;
    for (const b of agents) {
      if (!near(a, b)) continue;
      const ox = a.x - b.x, oz = a.z - b.z, d = Math.hypot(ox, oz);
      const reach = A.radius * 2;
      if (d >= reach || d < 1e-6) continue;
      const ahead = (-ox * want.x - oz * want.z) / d; // 1 = straight ahead
      const w = (1 - d / reach) * (0.5 + 0.5 * Math.max(0, ahead));
      px += (ox / d) * w; pz += (oz / d) * w;
      // sidestep: when someone is ahead, also slide to the side (right of travel) so two walkers pass instead of stalling
      if (ahead > 0.3) { px += want.z * w * 0.7; pz += -want.x * w * 0.7; }
    }
    let vx = want.x + px * A.strength, vz = want.z + pz * A.strength;
    const vl = Math.hypot(vx, vz) || 1; vx /= vl; vz /= vl;
    // turn toward the steering direction at a limited rate
    const target = Math.atan2(vx, vz), diff = wrapAngle(target - a.heading), maxTurn = cfg.turnRate * dt;
    a.heading = wrapAngle(a.heading + Math.max(-maxTurn, Math.min(maxTurn, diff)));
    // slow down while turning hard, so a U-turn doesn't sweep a wide arc
    const sp = cfg.speed[a.gait] * (a.pace ?? 1) * Math.max(0.25, Math.cos(Math.min(Math.PI / 2, Math.abs(diff))));
    a.x += Math.sin(a.heading) * sp * dt; a.z += Math.cos(a.heading) * sp * dt;
    const bd = boundsFor(a, bounds);
    if (bd) { a.x = Math.max(bd.minX, Math.min(bd.maxX, a.x)); a.z = Math.max(bd.minZ, Math.min(bd.maxZ, a.z)); if (bd.y != null) a.y = bd.y; }
    a.moving = true; a.speed = sp;
  }
  // last resort: no two agents overlap closer than half personal space (resolves crowding the steering couldn't)
  const minD = A.radius;
  for (let i = 0; i < agents.length; i++) for (let j = i + 1; j < agents.length; j++) {
    const a = agents[i], b = agents[j]; if (isBusy(a) || !near(a, b)) continue;
    const ox = a.x - b.x, oz = a.z - b.z, d = Math.hypot(ox, oz);
    if (d >= minD || d < 1e-6) continue;
    const push = (minD - d) / 2, ux = ox / d, uz = oz / d;
    if (!a.fixed && !b.fixed) { a.x += ux * push; a.z += uz * push; b.x -= ux * push; b.z -= uz * push; }
    else if (!a.fixed) { a.x += ux * push * 2; a.z += uz * push * 2; }
    else if (!b.fixed) { b.x -= ux * push * 2; b.z -= uz * push * 2; }
  }
  return arrived;
}

/** Which animation an agent should be playing: 'run' | 'walk' | 'idle'. */
export function clipFor(agent) {
  if (!agent.moving) return 'idle';
  return agent.gait === 'run' ? 'run' : 'walk';
}
