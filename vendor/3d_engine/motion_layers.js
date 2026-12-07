// Motion layers, the pure part: when a foot is planted (and where), and how far a body leans. No three.js, no clock:
// src/motion.js feeds them bone positions each frame and applies the result with leg IK and a lean about the ground.
// Config: MOTION.plant and MOTION.lean (src/motion_state.js).
//
//   const foot = createFoot();
//   const down = windowContact(plan.samples, table.clips, 'left', MOTION.plant);  // the clips' contact windows (null: none)
//   const t = stepFoot(foot, { toe: [x, y, z], height, vy, contact: down }, dt, MOTION.plant);   // -> { at: [x, y, z] | null, weight }
//   const lean = createLean();
//   stepLean(lean, { speed, turnRate, accel }, dt, MOTION.lean);                  // -> { side, forward } (rad)
import { MOTION } from './motion_state.js';

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const wrapAngle = (a) => { a = (a + Math.PI) % (2 * Math.PI); if (a < 0) a += 2 * Math.PI; return a - Math.PI; };

/** A foot's lock state: planted, where (world), the lock's blend weight, and the toe's ground height as it tracks it. */
export function createFoot() { return { planted: false, at: null, weight: 0, reason: null, needLift: false, ground: null, lastY: null }; }

/**
 * Track the toe joint's height when on the ground: it follows the toe down at once and rises no faster than
 * cfg.groundRise m/s, so a step's lowest point is the reference for the next. (The toe joint sits a few cm up even
 * with the sole flat, and how far depends on the clip and the body.) -> the toe's height over it.
 */
export function trackGround(foot, y, dt, cfg = MOTION.plant) {
  foot.ground = foot.ground == null || y < foot.ground ? y : foot.ground + Math.min(y - foot.ground, cfg.groundRise * dt);
  return y - foot.ground;
}

/**
 * Is the foot in contact? height: the toe joint over its rest height (m); vy: its vertical speed (m/s). Hysteresis: a
 * planted foot stays planted up to heightOff, a free one plants below heightOn.
 */
export function inContact(height, vy, planted, cfg = MOTION.plant) {
  return height < (planted ? cfg.heightOff : cfg.heightOn) && Math.abs(vy) < cfg.vyMax * (planted ? 1.5 : 1);
}

/** Is u (0..1 of a clip) inside a window [on, off] (on > off: across a loop's seam)? */
export const inWindow = (u, [a, b]) => (a <= b ? u >= a && u <= b : u >= a || u <= b);

/**
 * Is the foot down by the clips' own contact windows (measured at the bake: when each clip's toe is on the ground)?
 * samples: what stepMotion plays ({ clip, time, weight, mask }); clips: the table's clips ({ duration, loop, contact:
 * { left: [[on, off], ...], right } as fractions of the clip }); side 'left' | 'right'. The leg samples (not 'upper')
 * vote by weight. -> true / false, or null when less than cfg.windows of their weight has windows (the height test
 * decides then).
 */
export function windowContact(samples, clips, side, cfg = MOTION.plant) {
  let total = 0, known = 0, down = 0;
  for (const s of samples) {
    if (s.mask === 'upper' || !(s.weight > 0)) continue;
    total += s.weight;
    const c = clips[s.clip], w = c?.contact?.[side]; if (!w) continue;
    known += s.weight;
    const f = c.duration > 0 ? s.time / c.duration : 0, u = c.loop ? f - Math.floor(f) : Math.min(1, Math.max(0, f));
    if (w.some((x) => inWindow(u, x))) down += s.weight;
  }
  if (!total || known < cfg.windows * total) return null;
  return down >= known / 2;
}

/**
 * One frame of a foot. s: { toe: [x, y, z] the animated toe in world space, height, vy, contact: true / false from the
 * clips' windows (windowContact; null or absent: the height test, inContact, decides), jump: true when the body
 * teleported, floor: the lowest y the toe may have (default 0) }. -> { at: where the toe should be (world; null when free), weight: 0..1 how much of it }. The planted
 * position is where the toe landed, never below the floor.
 */
export function stepFoot(foot, s, dt, cfg = MOTION.plant) {
  foot.reason = null;
  if (s.jump) { Object.assign(foot, { planted: false, at: null, weight: 0, reason: 'jump', needLift: true }); return { at: null, weight: 0 }; }
  const contact = s.contact ?? inContact(s.height, s.vy, foot.planted, cfg);
  if (!contact) foot.needLift = false;
  if (foot.planted) {
    const slip = Math.hypot(s.toe[0] - foot.at[0], s.toe[2] - foot.at[2]);
    if (!contact) { foot.planted = false; foot.reason = 'lift'; }
    // dragged too far: let go and stay free until this step lifts (one plant per step, no pop back)
    else if (slip > cfg.maxSlip) { foot.planted = false; foot.reason = 'slip'; foot.needLift = true; }
  } else if (contact && !foot.needLift) {
    // a foot that lands while the last lock still blends out lands where it is shown, so nothing jumps
    const shown = foot.at ? footTarget(s.toe, foot, -Infinity) : s.toe;
    foot.planted = true; foot.at = [shown[0], Math.max(s.floor ?? 0, shown[1]), shown[2]]; foot.reason = 'plant';
  }
  const rate = foot.planted ? (cfg.blendIn > 0 ? dt / cfg.blendIn : 1) : -(cfg.blendOut > 0 ? dt / cfg.blendOut : 1);
  foot.weight = clamp(foot.weight + rate, 0, 1);
  if (!foot.planted && foot.weight === 0) foot.at = null;
  return { at: foot.at, weight: foot.at ? foot.weight : 0 };
}

/** Where the toe goes: the animated toe moved toward the lock by its weight, kept on or above the ground (y >= floor). */
export function footTarget(toe, lock, floor = 0) {
  const w = lock.at ? lock.weight : 0, out = [0, 0, 0];
  for (let i = 0; i < 3; i++) out[i] = toe[i] + ((lock.at ? lock.at[i] : toe[i]) - toe[i]) * w;
  out[1] = Math.max(floor, out[1]); return out;
}

/** A body's lean state (radians; side > 0 leans to the body's left, forward > 0 leans forward) and what it last saw. */
export function createLean() { return { side: 0, forward: 0, speed: null, facing: null }; }

/** The lean a body would hold at this speed (m/s), turn rate (rad/s, + = turning left) and acceleration (m/s²). */
export function leanTarget(speed, turnRate, accel, cfg = MOTION.lean) {
  const v = clamp(speed, 0, cfg.maxSpeed);
  return {
    side: clamp(Math.atan((v * turnRate) / cfg.g) * cfg.side, -cfg.maxSide, cfg.maxSide),
    forward: clamp(Math.atan(accel / cfg.g) * cfg.forward, -cfg.maxBack, cfg.maxForward),
  };
}

/**
 * One frame of lean. s: { speed (m/s), facing (rad) } — the turn rate and acceleration come from the change since the
 * last frame — or { speed, turnRate, accel } directly. Smoothed toward leanTarget with time constant cfg.smooth.
 */
export function stepLean(lean, s, dt, cfg = MOTION.lean) {
  if (!(dt > 0)) return lean;
  const turnRate = s.turnRate ?? (lean.facing == null || s.facing == null ? 0 : wrapAngle(s.facing - lean.facing) / dt);
  const accel = s.accel ?? (lean.speed == null ? 0 : (s.speed - lean.speed) / dt);
  lean.facing = s.facing ?? lean.facing; lean.speed = s.speed;
  const t = leanTarget(s.speed, turnRate, accel, cfg), k = cfg.smooth > 0 ? 1 - Math.exp(-dt / cfg.smooth) : 1;
  lean.side += (t.side - lean.side) * k; lean.forward += (t.forward - lean.forward) * k;
  return lean;
}
