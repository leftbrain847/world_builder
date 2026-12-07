// Motion state: which clips a figure plays, at what time and weight, from what a game asks each frame. Pure (no
// three.js, no clock): the same calls give the same poses, so a server or a test can step it. src/motion.js applies
// the result to a rig.
//
//   const st = createMotionState(table);            // table: { clips: { name: { duration, speed, loop } }, actions: {...} }
//   requestAction(st, "run", { speed: 6.5, heading: 1.2 });
//   const plan = stepMotion(st, dt);                // { samples: [{ clip, time, weight, mask }], facing, ik, events }
//
// An action is { clip } (one clip), { blend: [clip names] } (locomotion: clips picked and mixed by params.speed, their
// cycles phase-locked and the playback matched to the ground speed so the feet don't slide), plus:
//   once: true      play once and hold the last frame (or go on to `next`); loops otherwise
//   rate            playback rate (default 1; locomotion ignores it)
//   upper           another action's name whose clip drives the upper body over this one (pass rush: run legs, block arms);
//                   with `next`, the action hands over when that upper one-shot ends (a swim move, then the rush again)
//   fade            seconds to cross-fade in (MOTION.fade)
//   ik              what src/motion.js should reach for: { hand: 'left' | 'right' | 'both', at: 'target' | [x, y, z] (body
//                   space, metres), pole ([x, y, z]: where the elbow points from the shoulder, body space; the right arm
//                   mirrors it when both reach), from, to (fractions of a one-shot when it reaches fully; a loop reaches all the
//                   time), until, out (it lets go after `until` over `out`), width (m: each hand's offset from `at` when both reach) }
//   events          { name: fraction } fired once as the clip passes them (a throw's release)
//   turn            false: hold the facing (a spin turns itself)
//
// requestAction params: speed, heading, target, rate (times the action's), fade, restart (start it again even if it is
// playing), from (a one-shot starts this many seconds into its clip: a move cut to where its sim effect begins). A game
// that asks each frame for a one-shot that has finished and handed over to its `next` keeps the next (asking again
// replays it only with restart); asking for anything else first ends that.

export const MOTION = {
  /** Cross-fade (s) when an action does not give its own. */
  fade: 0.2,
  /** Facing turns toward params.heading at most this fast (rad/s). */
  turnRate: 9,
  /** Playback-rate limits for one speed-matched clip (past them a blend picks another clip). */
  rate: [0.35, 2.4],
  /** A fading action with less weight than this is dropped. */
  minWeight: 0.01,
  /**
   * Foot planting (src/motion_layers.js, applied by src/motion.js; presentation only). A foot is planted while the
   * clips it plays say so: each clip's `contact` windows (fractions of the clip when each toe is on the ground, measured
   * at the bake), the leg clips voting by weight, used when at least `windows` of their weight has them. Otherwise
   * (clips without windows) while its toe joint is within `heightOn` m of its ground height (its lowest lately, rising at most `groundRise` m/s) and moving up or down slower than `vyMax` m/s; it lets go above
   * `heightOff` (hysteresis), when the animated foot has drifted `maxSlip` m from the lock (the game moved the body
   * further than the clip stepped), when the hip is further from the planted ankle than `reach` x the leg's length
   * (then it waits for the next step), or when the body jumps `teleport` m in a frame. While planted the toe stays where
   * it landed in world space (two-bone leg IK, the foot's own rotation kept); the lock blends in over `blendIn` s and
   * out over `blendOut` s. Feet never go below the ground: the toe joint stays at or above the lowest any clip has put it
   * on this figure. A lean tilts the body about the ground under it; a foot within `leanFeet` m of
   * the ground keeps the clip's position instead (fully on the ground, less as it lifts), so neither foot floats or sinks. Off above detail level `maxLevel` (0 near).
   */
  plant: { on: true, maxLevel: 1, windows: 0.5, groundRise: 0.08, leanFeet: 0.15, reach: 0.995, heightOn: 0.03, heightOff: 0.055, vyMax: 0.9, maxSlip: 0.28, teleport: 1.5, blendIn: 0.04, blendOut: 0.1 },
  /**
   * Lean (presentation only): into turns, roll = atan(speed x turn rate / g) x `side` (capped at `maxSide` rad), and
   * forward with acceleration, pitch = atan(accel / g) x `forward` (capped at `maxForward`, back to `maxBack` when
   * braking); smoothed with time constant `smooth` s; pivots at the ground under the body. Speed comes from the action's
   * `speed` param, else from how fast the game moves the body (capped at `maxSpeed`). Off above detail level `maxLevel`.
   */
  lean: { on: true, maxLevel: 2, side: 0.85, maxSide: 0.38, forward: 0.6, maxForward: 0.16, maxBack: 0.1, smooth: 0.12, maxSpeed: 11, g: 9.81 },
};

/** A new state for a motion table. */
export function createMotionState(table, o = {}) {
  return { table, entries: [], facing: o.facing ?? 0, params: {}, time: 0, events: [] };
}

const wrapAngle = (a) => { a = (a + Math.PI) % (2 * Math.PI); if (a < 0) a += 2 * Math.PI; return a - Math.PI; };

/**
 * Ask for an action. The same action again only updates its params (speed, heading, target); another one cross-fades
 * in over its `fade`. Unknown actions throw (a typo in a game should be loud). Returns the state.
 */
export function requestAction(st, name, params = {}) {
  const a = st.table.actions[name]; if (!a) throw new Error(`no motion action "${name}"`);
  st.params = { ...params };
  const top = st.entries[st.entries.length - 1];
  if (top && top.name === name && !params.restart) { top.after = null; return st; }
  // the one-shot this action took over from, asked for again: it has played; the next stays (no replay, no flicker)
  if (top && top.after === name && !params.restart) return st;
  const fade = params.fade ?? a.fade ?? MOTION.fade;
  for (const e of st.entries) { e.fading = true; e.fadeFrom = e.weight; e.fadeT = 0; e.fadeLen = fade; }
  // a locomotion blend that follows another keeps its phase (no stutter when a jog becomes a sprint)
  const phase = top && a.blend && st.table.actions[top.name]?.blend ? top.phase : 0;
  const t = a.once && params.from > 0 ? params.from : 0;
  st.entries.push({ name, t, phase, weight: st.entries.length ? 0 : 1, fadeIn: fade, fired: new Set(), done: false, after: null });
  return st;
}

/** The current action's name (the newest). */
export const currentAction = (st) => st.entries[st.entries.length - 1]?.name ?? null;

/** Clip choice and mix for a locomotion blend at speed v: [[clip, weight], ...] (one or two clips) and the cycle length (m). */
export function blendAt(table, names, v) {
  const cs = names.map((n) => ({ n, s: table.clips[n].speed, d: table.clips[n].duration })).sort((a, b) => a.s - b.s);
  if (v <= cs[0].s || cs.length === 1) return { mix: [[cs[0].n, 1]], cycle: cs[0].s * cs[0].d };
  for (let k = 1; k < cs.length; k++) {
    if (v <= cs[k].s) { const w = (v - cs[k - 1].s) / (cs[k].s - cs[k - 1].s); return { mix: [[cs[k - 1].n, 1 - w], [cs[k].n, w]], cycle: (1 - w) * cs[k - 1].s * cs[k - 1].d + w * cs[k].s * cs[k].d }; }
  }
  const t = cs[cs.length - 1]; return { mix: [[t.n, 1]], cycle: t.s * t.d };
}

function samplesOf(st, e, dt, out, weight, mask) {
  const T = st.table, a = T.actions[e.name], p = st.params;
  if (a.blend) {
    const v = Math.max(0, p.speed ?? 0); const { mix, cycle } = blendAt(T, a.blend, v);
    // phase (0..1 of a cycle) advances by ground distance / cycle length: the feet move with the ground
    const slow = T.clips[mix[0][0]];
    const dphase = v > 0 && cycle > 0 ? (v * dt) / cycle : (dt / slow.duration) * (a.idleRate ?? 0);
    if (dt) e.phase = (e.phase + Math.min(dphase, (dt / slow.duration) * MOTION.rate[1] * 2)) % 1;
    for (const [c, w] of mix) out.push({ clip: c, time: e.phase * T.clips[c].duration, weight: weight * w, mask });
    return;
  }
  const c = T.clips[a.clip]; let rate = a.rate ?? 1;
  if (a.speedMatch && c.speed > 0) rate = Math.min(MOTION.rate[1], Math.max(MOTION.rate[0], (p.speed ?? c.speed) / c.speed));
  if (dt) e.t += dt * rate * (p.rate ?? 1);
  const loop = !a.once && c.loop !== false;
  const time = loop ? e.t % c.duration : Math.min(e.t, c.duration);
  if (dt && a.events) for (const [ev, f] of Object.entries(a.events)) if (!e.fired.has(ev) && time >= f * c.duration) { e.fired.add(ev); st.events.push({ action: e.name, event: ev }); }
  if (!loop && e.t >= c.duration && !e.done) { e.done = true; st.events.push({ action: e.name, event: 'end' }); }
  out.push({ clip: a.clip, time, weight, mask });
}

/**
 * Advance dt seconds. -> { samples: [{ clip, time, weight, mask: 'all' | 'upper' | 'lower' }], facing, ik, events }.
 * Weights of the full-body samples sum to 1. A finished one-shot with `next` hands over by itself.
 */
export function stepMotion(st, dt) {
  st.events = []; st.time += dt;
  // fades
  for (const e of st.entries) {
    if (e.fading) { e.fadeT += dt; e.weight = e.fadeLen > 0 ? e.fadeFrom * Math.max(0, 1 - e.fadeT / e.fadeLen) : 0; }
  }
  const top = st.entries[st.entries.length - 1];
  if (top && !top.fading) top.weight = st.entries.length === 1 || top.fadeIn <= 0 ? 1 : Math.min(1, top.weight + dt / top.fadeIn);
  st.entries = st.entries.filter((e) => e === top || e.weight > MOTION.minWeight);
  // weights normalized so the pose is never a shrunk average
  const sum = st.entries.reduce((s, e) => s + e.weight, 0) || 1;
  const samples = [];
  for (const e of st.entries) {
    const a = st.table.actions[e.name], w = e.weight / sum;
    samplesOf(st, e, dt, samples, w, a.upper ? 'lower' : 'all');
    if (a.upper) {
      const u = st.table.actions[a.upper]; e.upper ||= { name: a.upper, t: 0, phase: 0, fired: new Set() };
      samplesOf(st, e.upper, dt, samples, w, 'upper');
      // the upper layer's clip leaves the legs to the base action: weights by mask
      void u;
    }
  }
  // one-shot hand-overs
  const now = st.entries[st.entries.length - 1];
  if (now) {
    const a = st.table.actions[now.name];
    // a one-shot, or a one-shot upper layer over locomotion (a swim move on the run), hands over to `next` when done
    if ((now.done || now.upper?.done) && a.next && !now.handed) {
      now.handed = true;
      const { from: _from, ...params } = st.params; void _from;
      requestAction(st, a.next, { ...params, restart: true });
      st.entries[st.entries.length - 1].after = now.name;
    }
  }
  // facing
  const cur = st.table.actions[currentAction(st)] || {};
  if (st.params.heading != null && cur.turn !== false && dt) {
    const d = wrapAngle(st.params.heading - st.facing), m = MOTION.turnRate * dt;
    st.facing = wrapAngle(st.facing + Math.max(-m, Math.min(m, d)));
  }
  // reaching: the newest action's ik, weighted by how far through its window the clip is
  let ik = null;
  if (cur.ik && now) {
    // a one-shot reaches over its window; a loop or a blend (carry, block) reaches all the time
    const c = cur.blend ? null : st.table.clips[cur.clip], f = c && cur.once ? Math.min(1, now.t / c.duration) : 1;
    const { from = 0, to = 0.4, until = 1, out = 0.15 } = cur.ik;
    const k = (f < from ? 0 : f < to ? (f - from) / Math.max(1e-6, to - from) : f <= until ? 1 : Math.max(0, 1 - (f - until) / out)) * now.weight;
    ik = { hand: cur.ik.hand, at: cur.ik.at === 'target' ? st.params.target ?? null : cur.ik.at, weight: k, pole: cur.ik.pole, width: cur.ik.width };
  }
  return { samples, facing: st.facing, ik, events: st.events };
}
