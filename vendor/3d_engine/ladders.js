/**
 * Ladders: climbing between levels (the street and a roof). Pure (no three.js, no DOM), deterministic per step.
 * The climb lives on the agent (agent.climb), so the world stays one plain object; nav.step leaves climbers alone.
 *
 *   const lad = makeLadder({ x: 4, z: 2, base: 0, top: 6, facing: 0, topBounds: { level: 1, minX: 0, maxX: 8, minZ: 2.4, maxZ: 10, y: 6 } });
 *   climb(agent, lad);            // from the foot: up. From the roof (agent on the top level): down.
 *   stepClimbers(agents, dt);     // every frame; returns the agents who finished this step
 *   climbPhase(agent)             // {dir, stage, t, height, rung} for a climb animation, or null
 *
 * A ladder stands at (x, z), its foot, and leans on a wall the climber faces (facing, radians as in nav.js). At the
 * top they step off stepOff metres forward onto the roof, at y = top, on topBounds.level, held in topBounds.
 * Climbing down ends at the foot, on baseLevel, held in baseBounds (null = back to the game's usual bounds).
 */

export const LADDER = {
  up: 0.9, // m/s climbing up
  down: 1.1, // m/s climbing down
  mount: 0.35, // s to step onto the ladder from where they stood
  stepTime: 0.5, // s to step off at the top (or on at the top, going down)
  stepOff: 0.6, // m from the ladder onto the roof
  reach: 1.5, // m: how close to the foot (or the top landing) a climb can start
  rung: 0.3, // m between rungs: climbPhase().rung cycles 0..1 once per rung
};

/** A ladder. top: the roof height. topBounds: the rect {level, minX, maxX, minZ, maxZ, y} they're held in up there. */
export function makeLadder({ x = 0, z = 0, base = 0, top, facing = 0, topBounds = null, baseBounds = null, baseLevel = 0, topLevel, id = null } = {}) {
  if (!(top > base)) throw new Error('a ladder needs top above base');
  return { kind: 'ladder', id, x, z, base, top, facing, topBounds, baseBounds, baseLevel, topLevel: topLevel ?? topBounds?.level ?? baseLevel + 1 };
}

/** Where a climb starts and ends: foot {x, z, y} and the top landing {x, z, y}. */
export function ladderEnds(l, cfg = LADDER) {
  return { foot: { x: l.x, z: l.z, y: l.base }, landing: { x: l.x + Math.sin(l.facing) * cfg.stepOff, z: l.z + Math.cos(l.facing) * cfg.stepOff, y: l.top } };
}

/** Which way this agent would climb: 'down' if they're on the ladder's top level, else 'up'. */
export const climbDir = (agent, l) => ((agent?.level ?? 0) === l.topLevel ? 'down' : 'up');

/**
 * Start a climb. Returns the climb ({dir, ...}) or null (already busy, or further than cfg.reach from the start).
 * The agent turns to face the ladder; its destination is dropped.
 */
export function climb(agent, l, cfg = LADDER) {
  if (agent.climb || agent.seated) return null;
  const dir = climbDir(agent, l), { foot, landing } = ladderEnds(l, cfg), start = dir === 'up' ? foot : landing;
  if (Math.hypot(agent.x - start.x, agent.z - start.z) > cfg.reach) return null;
  const rise = l.top - l.base, total = (dir === 'up' ? cfg.mount + rise / cfg.up + cfg.stepTime : cfg.stepTime + rise / cfg.down);
  agent.climb = { dir, stage: 'mount', time: 0, total, from: { x: agent.x, z: agent.z }, ladder: l };
  agent.dest = null; agent.moving = false; agent.speed = 0; agent.heading = l.facing;
  return agent.climb;
}

const lerp = (a, b, t) => a + (b - a) * Math.min(1, Math.max(0, t));

/** Advance every climbing agent in the list by dt seconds. Returns those who finished this step. */
export function stepClimbers(agents, dt, cfg = LADDER) {
  const done = [];
  for (const a of agents) {
    const c = a.climb; if (!c) continue;
    const l = c.ladder, { foot, landing } = ladderEnds(l, cfg), rise = l.top - l.base;
    c.time += dt;
    let t = c.time;
    if (c.dir === 'up') {
      if (t < cfg.mount) { c.stage = 'mount'; a.x = lerp(c.from.x, foot.x, t / cfg.mount); a.z = lerp(c.from.z, foot.z, t / cfg.mount); a.y = l.base; continue; }
      t -= cfg.mount; a.x = foot.x; a.z = foot.z;
      if (t < rise / cfg.up) { c.stage = 'climb'; a.y = l.base + t * cfg.up; continue; }
      t -= rise / cfg.up; a.y = l.top;
      if (t < cfg.stepTime) { c.stage = 'off'; a.x = lerp(foot.x, landing.x, t / cfg.stepTime); a.z = lerp(foot.z, landing.z, t / cfg.stepTime); continue; }
      a.x = landing.x; a.z = landing.z; a.level = l.topLevel; a.bounds = l.topBounds;
      if (l.topBounds?.y != null) a.y = l.topBounds.y;
    } else {
      if (t < cfg.stepTime) { c.stage = 'mount'; a.x = lerp(c.from.x, foot.x, t / cfg.stepTime); a.z = lerp(c.from.z, foot.z, t / cfg.stepTime); a.y = l.top; continue; }
      t -= cfg.stepTime; a.x = foot.x; a.z = foot.z;
      if (t < rise / cfg.down) { c.stage = 'climb'; a.y = l.top - t * cfg.down; continue; }
      a.y = l.base; a.level = l.baseLevel; a.bounds = l.baseBounds;
    }
    a.climb = null; a.moving = false; done.push(a);
  }
  return done;
}

/**
 * For animation: null when not climbing, else {dir, stage: 'mount' | 'climb' | 'off', t: 0..1 through the whole
 * climb, height: 0..1 up the ladder, rung: 0..1 within the current rung (a hand-over-hand cycle)}. A game without
 * a climb clip can hold a pose and just use the agent's y.
 */
export function climbPhase(agent, cfg = LADDER) {
  const c = agent.climb; if (!c) return null;
  const l = c.ladder, h = Math.min(1, Math.max(0, ((agent.y ?? l.base) - l.base) / (l.top - l.base)));
  return { dir: c.dir, stage: c.stage, t: Math.min(1, c.time / c.total), height: h, rung: (((agent.y ?? 0) - l.base) / cfg.rung) % 1 };
}
