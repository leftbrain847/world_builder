// Cars and ladders on the live street: the glue between the street view (street_view.js) and the pure town modules
// (town_traffic.js, town_ladders.js). It owns the traffic, the vehicle and ladder meshes, and what the person you
// follow is doing with them: walking up to a car, driving or riding (seated at their seat), getting out on the
// sidewalk side, climbing a ladder (with a climb pose), walking a roof and climbing back down.
// The street view calls: tap(ndc) before its own door/ground picking, walkTo(x, z) before its own, step(dt, eye) each
// frame, camTarget() for the camera, dress(item, walker) for each person drawn.
import './engine_kit.js'; // the engine starts empty: register the 1924 kit first
import * as THREE from 'three';
import { createTownTraffic, laneNetworkSteps } from './town_traffic.js';
import { placeLadders, CLIMB } from './town_ladders.js';
import { createVehicleLayer, seatLocal, seatPose } from './street_vehicles.js';
import { driverFor } from './street_cast.js';
import { buildLadders, climbPose } from './street_ladders.js';
import { blockRect, nearestWalkable, clampOut } from './town_plan.js';
import { aloft } from './town_walkers.js';
import { defaultVerbs, climb, stepClimbers, climbPhase, ladderEnds, pickColumn, pickGround, goTo, vehicleBox, specOf } from '../vendor/3d_engine/index.js';

export const RIDE = {
  doorStand: 0.7, // m outside a vehicle's door where you stand to get in
  reach: 2.2, // m from a vehicle's side that you can still get in after walking over
  push: 0.35, // m that people on foot keep from a vehicle's sides (they're pushed out)
  seatedEye: 0.85, // m the Eyes camera sits below a standing person's eye when seated
  stripes: { width: 0.45, gap: 0.45, y: 0.046, color: 0xe8e2d2 }, // the zebra crossings' bars
  pinY: 0.02,
  buildMs: 6, // ms a frame spent building the lane network until it's done
  pose: true, // draw the climb pose (false: the idle clip, for comparing)
  // climbing with the move stick: on the rungs, up/down on the stick climbs at that share of the ladder's speed and
  // letting go holds you there; getting on and off the ladder plays out by itself. back: below this (pushed the other
  // way) you climb back down to where you started, and step off
  stickClimb: { dead: 0.08 },
};

/**
 * o: { plan, walkers, parent (THREE.Group in the street scene), M (materials), rig (camera rig), target: () => the
 * followed walker, onThing({kind, id, title, verbs}), onChange() (state changed: aboard, climbing, roof), pin(x, y, z),
 * horse: { gl (GLTFLoader), base } (the cart's horse model) }.
 */
export function createRide(o) {
  const { plan, walkers, parent, M, rig } = o;
  const L = placeLadders(plan);
  plan.extraObstacles = L.obstacles; for (const r of L.obstacles) blockRect(plan, r); // the water tower's legs
  // the traffic's lane network is built a slice at a time over the first frames (warm()), so the street opens at once;
  // the vehicles appear when it's done
  let traffic = null, layer = null;
  const building = laneNetworkSteps(plan);
  function warm() {
    if (traffic) return true;
    const t0 = performance.now(); let r;
    do r = building.next(); while (!r.done && performance.now() - t0 < RIDE.buildMs);
    if (!r.done) return false;
    traffic = createTownTraffic(plan, { net: r.value }); layer = createVehicleLayer(parent, traffic, M, { horse: o.horse }); return true;
  }
  const feet = [], one = [], vbox = { cx: 0, cz: 0, ux: 0, uz: 1, hl: 0, hw: 0 }; // reused every frame
  const lads = buildLadders(parent, L, M);
  const verbs = defaultVerbs();
  const stripes = crosswalks(parent, plan);
  let aboard = null, pending = null, before = 'behind';
  let climbRate = null; // the stick on a ladder this frame: -1..1 (up the ladder +), or null (no stick: the climb plays itself)
  const manualClimb = () => !!o.stickClimb?.(); // with the move stick, you climb; with tapping, a climb plays by itself
  /**
   * One step of a climb under the stick. The rungs move only while the stick is held (forward = the way the climb
   * goes, stick up = up the ladder); pushing back far enough returns you to where you started. Returns the climb's dt.
   */
  function climbDt(a, dt) {
    const c = a.climb, l = c.ladder, rise = l.top - l.base, up = c.dir === 'up';
    const t0 = up ? CLIMB.mount : CLIMB.stepTime, t1 = t0 + rise / (up ? CLIMB.up : CLIMB.down); // the rung stretch
    const r = climbRate ?? 0, go = (up ? r : -r), live = Math.abs(r) > RIDE.stickClimb.dead;
    if (c.time >= t0 && c.time <= t1) { if (live) c.back = go < 0; return live ? dt * go : 0; } // on the rungs: you climb
    if (c.time < t0 && c.back) return -dt; // backing off the ladder where you got on
    return dt; // getting on, or stepping off at the far end
  }
  const me = () => o.target()?.agent ?? null;
  const seatOf = (v, a) => v.seatOf?.[a.id] ?? 0;
  /** Where a seat is in the world. */
  function seatWorld(v, seat) {
    const s = seatLocal(v, seat, traffic.vehicles.kinds[v.type].seatsAt), c = Math.cos(v.heading), sn = Math.sin(v.heading);
    return { x: v.x + s.x * c + s.z * sn, y: s.y, z: v.z - s.x * sn + s.z * c };
  }
  /** Where to stand to get in by this side's door. */
  function doorSpot(v, side) {
    const k = specOf(v, traffic.vehicles), sg = side === 'left' ? 1 : -1, out = k.width / 2 + RIDE.doorStand;
    const p = { x: v.x + Math.cos(v.heading) * out * sg, z: v.z - Math.sin(v.heading) * out * sg };
    return nearestWalkable(plan, p.x, p.z);
  }
  const changed = () => o.onChange?.();
  /** The menu for a vehicle or a ladder, for the person you follow. */
  function menu(kind, thing) {
    const a = me(); if (!a) return [];
    const d = kind === 'ladder' ? Math.hypot(a.x - (a.level ? ladderEnds(thing, CLIMB).landing.x : thing.x), a.z - (a.level ? ladderEnds(thing, CLIMB).landing.z : thing.z)) : boxDist(vehicleBox(thing, traffic.vehicles), a.x, a.z); // a vehicle: from its body
    const list = verbs.menuFor(a, thing, { distance: d });
    // drive or ride: from the street only; climbing: not while seated
    return list.filter((v) => (kind === 'vehicle' ? (v.id === 'get_out' || (!aboard && !a.climb && !a.level)) : !aboard && !a.climb));
  }
  function offer(kind, thing) {
    const vs = menu(kind, thing); if (!vs.length) return false;
    const title = kind === 'ladder' ? { fire: 'Fire escape', works: 'Ironworks ladder', tower: 'Water tower' }[thing.what] ?? 'Ladder' : { car: 'Motor car', truck: 'Truck', cart: 'Horse and cart' }[thing.type] ?? 'Vehicle';
    o.onThing?.({ kind, id: thing.id, title, verbs: vs.map((v) => ({ id: v.id, label: v.label, far: v.far })) });
    return true;
  }
  function board(v, verb) {
    const a = me(), w = o.target();
    const b = verb === 'drive' ? traffic.drive(v, a) : traffic.ride(v, a); if (!b) return false;
    aboard = { v, role: b.role }; pending = null; w.route = null; w.ctl = true; a.dest = null; a.cruise = false;
    if (rig.mode !== 'vehicle') before = rig.mode === 'pov' ? 'pov' : 'behind';
    if (rig.mode === 'behind') rig.setMode('vehicle');
    rig.snap(); changed(); return true;
  }
  function getOut() {
    const a = me(); if (!aboard) return;
    const r = traffic.getOut(aboard.v, a);
    if (r === 'wait') { pending = { kind: 'vehicle', id: aboard.v.id, verb: 'get_out' }; changed(); return; }
    if (!r) return;
    const q = nearestWalkable(plan, ...Object.values(clampOut(plan, r.x, r.z)));
    a.x = q.x; a.z = q.z; a.y = 0; a.fixed = true; a.dest = null; pending = null; aboard = null;
    const w = o.target(); w.ctl = true; w.route = null;
    if (rig.mode === 'vehicle') rig.setMode(before);
    rig.snap(); changed();
  }
  function startClimb(l) {
    const a = me(); if (!climb(a, l, CLIMB)) return false;
    pending = null; a.fixed = false; const w = o.target(); w.route = null; w.ctl = true; changed(); return true;
  }
  /** Carry out a verb from the menu; walk over first if it's out of reach. */
  function act(kind, id, verb) {
    const a = me(); if (!a) return false;
    if (kind === 'vehicle') {
      const v = traffic?.get(id); if (!v) return false;
      if (verb === 'get_out') { getOut(); return true; }
      const vs = menu('vehicle', v), m = vs.find((x) => x.id === verb); if (!m) return false;
      if (!m.far) return board(v, verb);
      const spot = doorSpot(v, m.data?.side ?? 'left'); o.walkTo?.(spot.x, spot.z); pending = { kind, id, verb }; return true;
    }
    const l = L.ladders.find((q) => q.id === id); if (!l) return false;
    if (verb !== 'climb') return false;
    if (startClimb(l)) return true;
    const e = ladderEnds(l, CLIMB), at = a.level === l.topLevel ? e.landing : e.foot;
    pending = { kind, id, verb };
    if (a.level) { roofWalk(at.x, at.z); return true; }
    const s = nearestWalkable(plan, at.x, at.z); o.walkTo?.(s.x, s.z); return true;
  }
  /** On a roof: walk straight to (x, z), held in the roof's bounds. */
  function roofWalk(x, z, gait) {
    const a = me(), b = a.bounds; if (!b) return null;
    const p = { x: Math.max(b.minX, Math.min(b.maxX, x)), z: Math.max(b.minZ, Math.min(b.maxZ, z)) };
    const w = o.target(); w.ctl = true; w.route = null; a.fixed = false; goTo(a, p.x, p.z, gait || (a.gait === 'stop' ? 'walk' : a.gait));
    o.pin?.(p.x, a.y + RIDE.pinY, p.z); return p;
  }
  const v0 = new THREE.Vector3();
  return {
    get traffic() { return traffic; }, get layer() { return layer; }, ladders: L, lads, cfg: RIDE, warm,
    get aboard() { return aboard ? { id: aboard.v.id, role: aboard.role, type: aboard.v.type } : null; },
    get state() { const a = me(); return { aboard: aboard?.role ?? null, vehicle: aboard?.v.id ?? null, climbing: !!a?.climb, onRoof: !!a && (a.level ?? 0) > 0 && !a.climb, pending: pending?.verb ?? null }; },
    /** A tap on the street. Returns true when it was for a vehicle, a ladder, a drive or a roof walk. */
    tap(cam, ndc) {
      const a = me();
      if (aboard) {
        const hit = layer && pickColumn(cam, layer.items, ndc);
        if (hit?.v === aboard.v) { offer('vehicle', aboard.v); return true; }
        if (aboard.role !== 'driver') return true; // a passenger only looks around
        const g = pickGround(cam, ndc, 0); if (!g) return true;
        const to = traffic.routeTo(aboard.v, g.x, g.z); if (to) o.pin?.(to.x, RIDE.pinY, to.z);
        return true;
      }
      const lad = pickColumn(cam, lads.items, ndc), car = layer && pickColumn(cam, layer.items, ndc);
      const pick = lad && car ? (v0.set(lad.x, lad.y, lad.z).distanceTo(cam.position) < v0.set(car.x, car.y, car.z).distanceTo(cam.position) ? lad : car) : lad || car;
      if (pick?.ladder && offer('ladder', pick.ladder)) return true;
      if (pick?.v && offer('vehicle', pick.v)) return true;
      if (a && (a.climb || (a.level ?? 0) > 0)) { // up a ladder or on a roof: taps walk the roof
        if (a.climb) return true;
        if (o.stickClimb?.()) return true; // with the stick, the stick walks the roof: a tap only opens menus (as on the street)
        const g = pickGround(cam, ndc, a.y); if (g) roofWalk(g.x, g.z);
        return true;
      }
      return false;
    },
    /** The street view's walk-to, for when you're aboard (drive there) or up on a roof (walk it). true = handled. */
    walkTo(x, z, gait) {
      const a = me(); if (!a) return false;
      if (aboard) { if (aboard.role === 'driver') { const to = traffic.routeTo(aboard.v, x, z); if (to) o.pin?.(to.x, RIDE.pinY, to.z); } return true; }
      if (a.climb) return true;
      if ((a.level ?? 0) > 0) { roofWalk(x, z, gait); return true; }
      return false;
    },
    act,
    /** The stick on a ladder this frame: rate -1..1, stick up = up the ladder (held at 0: you stop on the rungs). */
    climbInput(rate) { climbRate = Math.max(-1, Math.min(1, rate)); },
    get driving() { return aboard?.role === 'driver'; },
    /** The pedal and steering pad: throttle and steer -1..1 (both 0: coast). */
    pad(throttle, steer) { if (aboard?.role === 'driver') traffic.steer(aboard.v, throttle, steer); },
    /** Stop: brake the car you drive. true = handled. */
    stop() { if (aboard?.role === 'driver') { traffic.stop(aboard.v); return true; } return !!aboard; },
    /** A camera mode asked for while aboard: Behind is the vehicle chase. */
    mode(m) { return aboard && m === 'behind' ? 'vehicle' : m; },
    /** Move everything dt seconds. eye: the camera's position. */
    step(dt, eye) {
      const a = me(), ready = warm();
      feet.length = 0;
      for (const w of walkers.all.values()) if (w.inside == null && !w.hold && !aloft(w.agent)) feet.push(w.agent);
      if (ready) { const { arrived } = traffic.step(dt, { agents: feet, eye }); if (aboard && arrived.includes(aboard.v)) { o.pin?.(null); changed(); } }
      if (a) {
        one[0] = a;
        let cdt = dt;
        if (a.climb && manualClimb()) {
          cdt = climbDt(a, dt);
          if (a.climb.time + cdt <= 0) { const c = a.climb, { foot, landing } = ladderEnds(c.ladder, CLIMB), at = c.dir === 'up' ? foot : landing; a.climb = null; a.x = at.x; a.z = at.z; a.y = c.dir === 'up' ? c.ladder.base : (c.ladder.topBounds?.y ?? c.ladder.top); a.moving = false; a.fixed = true; cdt = 0; changed(); } // backed off where you started
        }
        climbRate = null;
        const done = a.climb ? stepClimbers(one, cdt, CLIMB) : [];
        if (done.length) { a.fixed = true; changed(); }
        if (aboard) { const s = seatWorld(aboard.v, seatOf(aboard.v, a)); a.x = s.x; a.z = s.z; a.heading = aboard.v.heading; }
        if (pending) {
          if (pending.kind === 'vehicle' && pending.verb === 'get_out') { if (traffic.stopped(aboard?.v ?? {})) getOut(); }
          else if (!a.dest && !o.target().route) { // got there (or stopped walking): try it, else give up
            const p = pending; pending = null;
            if (p.kind === 'vehicle') { const v = traffic?.get(p.id); if (v && boxDist(vehicleBox(v, traffic.vehicles), a.x, a.z) < RIDE.reach) board(v, p.verb); }
            else { const l = L.ladders.find((q) => q.id === p.id); if (l) startClimb(l); }
          }
        }
      }
      if (!ready) return;
      // people on foot never stand inside a vehicle: pushed out to the nearest side
      for (const v of traffic.list) for (const p of feet) {
        if (Math.abs(p.x - v.x) > 4 || Math.abs(p.z - v.z) > 4) continue;
        const k = specOf(v, traffic.vehicles), b = vbox; b.cx = v.x; b.cz = v.z; b.ux = Math.sin(v.heading); b.uz = Math.cos(v.heading); b.hl = k.length / 2; b.hw = k.width / 2;
        const dx = p.x - b.cx, dz = p.z - b.cz, along = dx * b.ux + dz * b.uz, side = -dx * b.uz + dz * b.ux;
        const hl = b.hl + RIDE.push, hw = b.hw + RIDE.push; if (Math.abs(along) >= hl || Math.abs(side) >= hw) continue;
        if (hl - Math.abs(along) < hw - Math.abs(side)) { const k = Math.sign(along || 1) * hl - along; p.x += b.ux * k; p.z += b.uz * k; }
        else { const k = Math.sign(side || 1) * hw - side; p.x += -b.uz * k; p.z += b.ux * k; }
      }
      layer.update(dt);
    },
    /** The camera's subject when it isn't simply the person on the ground: a vehicle you're in, or you up high. */
    camTarget() {
      const a = me(); if (!a) return null;
      if (aboard) {
        if (rig.mode === 'vehicle') return { x: aboard.v.x, y: 0, z: aboard.v.z, heading: aboard.v.heading };
        const s = seatWorld(aboard.v, seatOf(aboard.v, a)); return { x: s.x, y: s.y - RIDE.seatedEye, z: s.z, heading: aboard.v.heading };
      }
      if (a.climb || (a.level ?? 0) > 0) return { x: a.x, y: a.y ?? 0, z: a.z, heading: a.heading };
      return null;
    },
    /** Adjust how the followed person is drawn: seated in the vehicle, on the ladder (with the climb pose), on a roof. */
    dress(item, w) {
      if (w !== o.target()) return item;
      const a = w.agent;
      if (aboard) { // seated like the hired drivers: hands on the wheel or the reins when you drive, in the lap when you ride
        const seat = seatOf(aboard.v, a), p = seatPose(aboard.v, seat, traffic.vehicles.kinds[aboard.v.type].seatsAt);
        return { ...item, ...p, speed: 0, legs: null, ctx: { ...(item.ctx ?? {}), ride: aboard.role } };
      }
      if (a.climb) { const ph = climbPhase(a, CLIMB); return { ...item, y: a.y ?? 0, speed: 0, pose: RIDE.pose ? (root) => climbPose(root, ph, a.heading) : null }; }
      if ((a.level ?? 0) > 0) return { ...item, y: a.y ?? 0 };
      return item;
    },
    /**
     * The hired drivers of traffic as crowd draw items (town.js createCrowd), seated at the wheel or the reins: a stand-in
     * from the cast per vehicle (street_cast.driverFor), within dist (m) of eye. models: the shipped townsperson models.
     * person(b): the crowd's record for b (null until its model is known; drivers it can't draw yet are left out).
     */
    drivers(eye, dist, models, person, sc = 1) {
      const out = []; if (!traffic || !models) return out;
      for (const v of traffic.list) {
        if (v.driver !== 'npc') continue;
        const d = Math.hypot(v.x - eye.x, v.z - eye.z); if (d > dist) continue;
        const b = (v.hired ??= driverFor(v.id, models)); if (!person(b)) continue;
        out.push({ b, ...seatPose(v, 0, traffic.vehicles.kinds[v.type].seatsAt), speed: 0, sc, legs: null, ctx: { ride: 'driver' }, d });
      }
      return out;
    },
    /** Is the person you follow somewhere doors don't apply (aboard, climbing, on a roof)? */
    get aloft() { const a = me(); return !!a && aloft(a); },
    debug: { seatWorld, doorSpot, menu, offer },
    dispose() { layer?.dispose(); lads.dispose(); stripes.removeFromParent(); stripes.geometry.dispose(); stripes.material.dispose(); },
  };
}

/** Metres from (x, z) to an oriented box's edge (0 inside). */
function boxDist(b, x, z) {
  const dx = x - b.cx, dz = z - b.cz, along = Math.abs(dx * b.ux + dz * b.uz) - b.hl, side = Math.abs(-dx * b.uz + dz * b.ux) - b.hw;
  return Math.hypot(Math.max(0, along), Math.max(0, side));
}

/** The zebra crossings: white bars across each crossing strip, one instanced mesh. */
function crosswalks(parent, plan, S = RIDE.stripes) {
  const bars = [];
  for (const [x0, z0, x1, z1] of plan.crosswalks ?? []) {
    const across = x1 - x0 > z1 - z0 ? 'x' : 'z'; // the bars lie along the way people walk, spaced across the road
    const len = across === 'x' ? x1 - x0 : z1 - z0, depth = across === 'x' ? z1 - z0 : x1 - x0, n = Math.floor(len / (S.width + S.gap));
    for (let i = 0; i < n; i++) { const t = (across === 'x' ? x0 : z0) + (len - n * (S.width + S.gap) + S.gap) / 2 + i * (S.width + S.gap) + S.width / 2;
      bars.push(across === 'x' ? { x: t, z: (z0 + z1) / 2, w: S.width, d: depth * 0.9 } : { x: (x0 + x1) / 2, z: t, w: depth * 0.9, d: S.width }); }
  }
  const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: S.color, roughness: 0.85, polygonOffset: true, polygonOffsetFactor: -2 }), Math.max(1, bars.length));
  const m = new THREE.Matrix4();
  bars.forEach((b, i) => mesh.setMatrixAt(i, m.makeScale(b.w, 1, b.d).setPosition(b.x, S.y, b.z)));
  mesh.count = bars.length; mesh.receiveShadow = true; parent.add(mesh);
  return mesh;
}
