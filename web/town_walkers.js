// The townsfolk on foot at street level: one walker per being, driven by the sim. Pure (no three.js, no DOM): it runs
// in node tests. Positions are metres on the town plan (town_plan.js); movement and crowd avoidance are the shared
// 3D engine's nav (vendor/3d_engine/nav.js).
// - Indoors in the sim = indoors here (hidden), unless the camera is following them (they wait at the door).
// - When the sim sends someone somewhere, they come out of their door and walk a route along the streets to the next
//   door (or their spot in an open place like the park), then go in.
// - Walkers whose sim self already arrived hurry; far from the camera they are simply there.
// - The person you move (the stick, tap to go, Walk/Run/Stop) follows you until they stand idle and the sim sends them on.
import { makeAgent, goTo, setGait, step, steer, NAV } from '../vendor/3d_engine/nav.js';
import { beingById } from '../engine/mold.js';
import { placeOf, findPath, nearestWalkable, clampOut, streetSpot, destOf } from './town_plan.js';

/** Off the street's ground: climbing a ladder, up on a roof (level > 0) or seated in a vehicle. Not pushed out of walls, not re-routed by the sim. */
export const aloft = (a) => !!(a.climb || a.seated || (a.level ?? 0) > 0);

export const WALK = {
  hurry: 1.5, // pace of a walker whose sim self is already at the destination
  popDist: 45, // m: such a walker this far from the camera is simply there
  stickRest: 30, // s of street time someone you moved with the stick stands where you left them before the sim may send them on
  routesPerStep: 3, // A* routes worked out per step at most, so a busy hour never stalls the page
  // beyond dist (m) from the camera nobody is drawn, so walkers there skip the crowd steering and glide straight along
  // their route, every `every` seconds of street time at once
  far: { dist: 120, every: 0.5 },
  turnRate: 4, // rad/s at most for people on foot (the engine's default, 7 = 401 deg/s, swung the legs round in a frame or two)
};

/** Walkers for everyone in world(). o: { config }. */
export function createWalkers(plan, world, o = {}) {
  const C = { ...WALK, ...(o.config ?? {}) };
  const all = new Map(), queue = [];
  let target = null;
  const B = (id) => beingById(world(), id);
  // reused every step: who is stepped with the crowd, who glides, who arrived
  const near = [], far = [], agents = [], done = new Set();
  const navCfg = { ...NAV, turnRate: C.turnRate }; // the engine's nav, turning at a walker's pace
  let farDt = 0;
  function need(w, b) { w.wantRoute = true; w.dest = destOf(plan, world(), b, b.goal); if (!queue.includes(w)) queue.push(w); }
  function settle(w, at) { // at their place: indoors (hidden) unless it's open air or the camera is with them
    w.route = null; w.wantRoute = false; w.agent.dest = null; w.agent.cruise = false; w.agent.fixed = true;
    const p = placeOf(plan, at);
    w.inside = p?.door && w !== target ? p.id : null;
  }
  function comeOut(w) { // through the door they're behind, onto the pavement
    const p = w.inside != null ? placeOf(plan, w.inside) : null;
    if (p?.door) { w.agent.x = p.door.sx; w.agent.z = p.door.sz; w.agent.heading = Math.atan2(p.door.nx, p.door.nz); }
    w.inside = null;
  }
  function add(b) {
    const s = streetSpot(plan, b);
    const w = { id: b.id, agent: makeAgent({ x: s.x, z: s.z, heading: ((b.id % 7) - 3) * 0.9, gait: 'walk', id: b.id }), inside: s.inside, goal: b.goal, route: null, dest: null, ctl: false, wantRoute: false };
    all.set(b.id, w);
    if (b.at !== b.goal) need(w, b); else settle(w, b.at);
    return w;
  }
  function follow(w, route, gait) {
    w.route = route.length ? route : null; w.agent.fixed = false; w.agent.cruise = false;
    if (w.route) goTo(w.agent, w.route[0].x, w.route[0].z, gait);
  }
  function routeNow(w) { w.wantRoute = false; if (w.dest) follow(w, findPath(plan, w.agent, w.dest).slice(1), 'walk'); }
  /** Someone reached their next waypoint. Returns true when it was the end of a route you gave. */
  function arrived(w) {
    if (w.route && w.route.length > 1) { w.route.shift(); goTo(w.agent, w.route[0].x, w.route[0].z); return false; }
    w.route = null;
    if (w.ctl) { w.agent.fixed = true; return true; }
    if (w.meeting) { w.agent.fixed = true; w.agent.dest = null; return false; } // at the talk: stand there
    settle(w, w.goal); return false;
  }
  /** Far from the camera: straight along the route by dt seconds of walking, no steering. True when it ends a route you gave. */
  function glide(w, dt) {
    const a = w.agent;
    if (a.fixed || !a.dest || a.gait === 'stop') { a.moving = false; a.speed = 0; return false; }
    let left = NAV.speed[a.gait] * (a.pace ?? 1) * dt, mine = false;
    a.moving = true; a.speed = NAV.speed[a.gait] * (a.pace ?? 1);
    while (left > 0 && a.dest && !a.fixed) {
      const dx = a.dest.x - a.x, dz = a.dest.z - a.z, d = Math.hypot(dx, dz);
      if (d > 1e-6) a.heading = Math.atan2(dx, dz);
      if (d > left) { a.x += (dx / d) * left; a.z += (dz / d) * left; break; }
      a.x = a.dest.x; a.z = a.dest.z; left -= d; a.dest = null;
      if (arrived(w)) mine = true;
    }
    return mine;
  }
  const api = {
    get all() { return all; },
    get target() { return target; },
    get(id) { return all.get(id) ?? null; },
    /** Read the sim: newcomers, the departed, new destinations, people who already arrived. eye: the camera {x, z}. */
    sync(eye) {
      for (const b of world().beings) {
        const w = all.get(b.id);
        if (b.gone) { if (w && w !== target) all.delete(b.id); continue; }
        if (!w) { add(b); continue; }
        if (w.hold || aloft(w.agent)) continue; // gone indoors with you (the room moves them), or up a ladder, on a roof or in a vehicle (you're moving them)
        if (w.ctl) { // you're moving them; once they stand idle, the sim's next errand takes them back
          if (b.goal === w.goal || w.route || w.agent.dest || w.agent.cruise || w.agent.steerV > 0 || w.rest > 0) continue;
          w.ctl = false;
        }
        if (b.goal !== w.goal) { w.goal = b.goal; w.meeting = false; comeOut(w); need(w, b); continue; }
        if (w.meeting) continue; // talking to someone out here: they stay until the talk ends (part)
        if ((w.route || w.wantRoute) && b.at === b.goal) {
          w.agent.pace = C.hurry;
          if (w !== target && eye && Math.hypot(w.agent.x - eye.x, w.agent.z - eye.z) > C.popDist) { if (w.dest) { w.agent.x = w.dest.x; w.agent.z = w.dest.z; } settle(w, b.goal); }
        } else w.agent.pace = 1;
      }
    },
    /**
     * Move everyone out of doors by dt seconds (extra: other agents in the crowd, like the explorer). Nobody ends
     * inside a building. eye: the camera {x, z}; walkers further than WALK.far.dist from it glide along their route
     * now and then instead (no eye: everyone steps). Returns { done: agents that arrived (a Set reused each step),
     * mine: true when the person you sent got there }.
     */
    step(dt, extra = [], eye = null) {
      for (let i = 0; i < C.routesPerStep && queue.length; i++) { const w = queue.shift(); if (w.wantRoute && all.has(w.id)) routeNow(w); }
      near.length = 0; far.length = 0; agents.length = 0; done.clear();
      for (const w of all.values()) {
        if (w.inside != null || w.hold) continue;
        const a = w.agent;
        if (eye && w !== target && !aloft(a) && Math.hypot(a.x - eye.x, a.z - eye.z) > C.far.dist) far.push(w); else { near.push(w); agents.push(a); }
      }
      for (const a of extra) agents.push(a);
      for (const a of step(agents, dt, plan.bounds, navCfg)) done.add(a);
      const t = target; // the stick let go of them and they've eased to a stand: they stand fixed (nobody shoves them), resting
      if (t && !(t.agent.steerV > 0)) { if (t.stick) { t.stick = false; t.agent.fixed = true; } if (t.rest > 0) t.rest = Math.max(0, t.rest - dt); }
      let mine = false;
      for (const w of near) { const a = w.agent; if (!a.fixed && !aloft(a)) { const q = clampOut(plan, a.x, a.z); a.x = q.x; a.z = q.z; } if (done.has(a) && arrived(w)) mine = true; }
      for (const a of extra) if (!a.ghost) { const q = clampOut(plan, a.x, a.z); a.x = q.x; a.z = q.z; } // a ghost (the explorer) goes through walls
      farDt += dt;
      if (farDt >= C.far.every) { for (const w of far) if (glide(w, farDt)) mine = true; farDt = 0; }
      return { done, mine };
    },
    /** The camera is with this being now: out of their door, never hidden while followed. */
    setTarget(id) {
      const b = B(id); if (!b || b.gone) return null;
      const w = all.get(id) ?? add(b);
      if (target && target !== w) { const t = target; target = w; t.ctl = false; t.hold = false; if (!t.route) settle(t, B(t.id)?.at ?? t.goal); }
      target = w; comeOut(w); if (!w.route) w.agent.fixed = false;
      return w;
    },
    /** Send the followed person to (x, z) round the buildings, along the streets. Returns the spot, or null. */
    walkTo(x, z, gait) {
      const w = target; if (!w) return null;
      const q = clampOut(plan, x, z), s = nearestWalkable(plan, q.x, q.z), a = w.agent;
      w.ctl = true; w.inside = null;
      follow(w, findPath(plan, a, s).slice(1), gait || (a.gait === 'stop' ? 'walk' : a.gait));
      return w.route ? s : null;
    },
    /** The followed person goes indoors with you (hold) or comes back out at (x, z) facing heading, standing. */
    hold(on, at = null) {
      const w = target; if (!w) return;
      w.hold = !!on; w.route = null; w.wantRoute = false; w.inside = null; w.agent.dest = null; w.agent.cruise = false; w.agent.fixed = true;
      if (at) { w.agent.x = at.x; w.agent.z = at.z; w.agent.heading = at.heading; }
      if (!on) w.ctl = true; // they stand where they came out until the sim sends them on
    },
    /**
     * Go and talk to someone: out of the door they're behind (if any), then walk to spot ({x, z, heading?}) and stand
     * there until part(id); now: be there at once. Returns false when they can't (moving under your control, held indoors with you).
     */
    meet(id, spot, now = false) {
      const w = all.get(id); if (!w || w.ctl || w.hold) return false;
      comeOut(w); w.meeting = true; w.wantRoute = false;
      const at = nearestWalkable(plan, spot.x, spot.z);
      if (now) { w.route = null; Object.assign(w.agent, { x: at.x, z: at.z, dest: null, cruise: false, fixed: true }); if (spot.heading != null) w.agent.heading = spot.heading; return true; } // a cut to the scene (Watch): already there
      follow(w, findPath(plan, w.agent, at).slice(1), 'walk');
      if (!w.route) w.agent.fixed = true;
      return true;
    },
    /** The talk is over: back indoors (or to their spot) as the sim has them. */
    part(id) { const w = all.get(id); if (!w?.meeting) return; w.meeting = false; settle(w, w.goal); if (w === target) w.inside = null; },
    /** The stick, this step: the followed person heads (dx, dz) at speed01 (the engine's steer), under your control. */
    steer(dx, dz, speed01) {
      const w = target; if (!w || w.hold || w.agent.climb || w.agent.seated) return false;
      w.ctl = true; w.inside = null; w.route = null; w.wantRoute = false; w.meeting = false; w.stick = true; w.rest = C.stickRest;
      steer(w.agent, dx, dz, speed01);
      return true;
    },
    /** Stand the followed person still under your control for `seconds` of street time (WALK.stickRest by default). */
    rest(seconds = C.stickRest) { const w = target; if (w) { w.ctl = true; w.rest = seconds; } },
    /** Walk, Run or Stop for the followed person. Walk/Run with nowhere to go keeps going ahead. */
    gait(g) {
      const w = target; if (!w) return;
      const a = w.agent; w.ctl = true; w.inside = null; a.fixed = false;
      setGait(a, g);
      if (g !== 'stop' && !a.dest) a.cruise = true;
      if (g === 'stop') { a.cruise = false; w.route = null; }
    },
  };
  for (const b of world().beings) if (!b.gone) add(b);
  return api;
}
