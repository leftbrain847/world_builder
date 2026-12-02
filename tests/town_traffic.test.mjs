// Vehicles on the town's roads (web/town_traffic.js): lanes come from the town plan, traffic keeps right and never
// enters a building, a driven car follows the roads to where you tapped, and stops for people in its way.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createWorld } from '../engine/mold.js';
import { boomtown as lens } from '../lens/boomtown.js';
import { makePlan } from '../web/town_plan.js';
import { laneNetwork, laneNetworkSteps, createTownTraffic, parkedFleet, onRoad, obstaclesOf, ROADS, TOWN_VEHICLES } from '../web/town_traffic.js';
import { vehicleBox, boxOverlap, makeAgent, laneAt } from '../vendor/3d_engine/index.js';

// the street lines web/app.js draws (read from the file, so these tests follow the real map)
const appSrc = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
const sm = /const STREETS = \{ x: \[([^\]]*)\], y: \[([^\]]*)\] \}/.exec(appSrc), num = (s) => s.split(',').map(Number);
const STREETS = { streetsX: num(sm[1]), streetsY: num(sm[2]) };
const world = createWorld(lens, 'traffic');
const plan = makePlan(world, STREETS);
const rectBox = (r) => ({ cx: (r.minX + r.maxX) / 2, cz: (r.minZ + r.maxZ) / 2, ux: 0, uz: 1, hl: (r.maxZ - r.minZ) / 2, hw: (r.maxX - r.minX) / 2 });
const inWall = (v) => obstaclesOf(plan).some((r) => boxOverlap(vehicleBox(v, TOWN_VEHICLES), rectBox(r)));

test('lanes come from the plan: one each way on every road, kept right of the centreline, clear of walls', () => {
  const net = laneNetwork(plan);
  const straight = net.lanes.filter((l) => !l.conn);
  for (const [ri, r] of net.roads.entries()) for (const dir of [1, -1]) assert.ok(straight.some((l) => l.road === ri && l.dir === dir), `road ${ri} has no lane going ${dir}`);
  for (const l of straight) {
    const r = net.roads[l.road], off = (l.vert ? l.line - r.c : l.line - r.c);
    // right of travel: +z -> -x, -z -> +x, +x -> +z, -x -> -z
    assert.equal(Math.sign(off), l.vert ? -l.dir : l.dir, `lane ${l.id} keeps left`);
    assert.ok(Math.abs(Math.abs(off) - ROADS.keepRight) < 1e-9);
    for (const p of l.pts) assert.ok(onRoad(plan, p.x, p.z, 0.01), `lane ${l.id} leaves the road`);
    for (const f of plan.footprints) for (let s = 0; s <= l.length; s += 0.5) {
      const p = laneAt(l, s), [x0, z0, x1, z1] = f.rect;
      assert.ok(!(p.x > x0 - 1 && p.x < x1 + 1 && p.z > z0 - 1 && p.z < z1 + 1), `lane ${l.id} runs into a wall`);
    }
  }
  // the traffic loop: every lane on it leads on to another lane on it, and there are turns through the crossings
  const core = net.lanes.filter((l) => l.core);
  assert.ok(core.length > 20, `only ${core.length} lanes carry traffic`);
  for (const l of core) assert.ok(l.next.some((n) => net.lanes[n].core) || l.exit, `lane ${l.id} is a dead end`);
  assert.ok(net.lanes.some((l) => l.conn && Math.abs(Math.cos(net.lanes[l.from].heading - net.lanes[l.to].heading)) < 0.2), 'no turns');
});

test('traffic runs for ten minutes without a vehicle ever touching a building, and keeps moving', () => {
  const T = createTownTraffic(plan);
  assert.ok(T.list.some((v) => v.traffic) && T.list.some((v) => !v.traffic), 'traffic and parked vehicles');
  for (const v of T.list) assert.ok(!inWall(v), `${v.id} starts in a wall`);
  const dist = new Map(T.list.map((v) => [v.id, 0]));
  const eye = { x: -999, z: -999 };
  for (let i = 0; i < 20 * 600; i++) {
    const before = T.list.map((v) => [v.x, v.z]);
    T.step(1 / 20, { eye });
    T.list.forEach((v, k) => { dist.set(v.id, dist.get(v.id) + Math.hypot(v.x - before[k][0], v.z - before[k][1])); });
    if (i % 10 === 0) for (const v of T.list) assert.ok(!inWall(v), `${v.id} in a wall at ${v.x.toFixed(1)}, ${v.z.toFixed(1)}`);
  }
  for (const v of T.list.filter((q) => q.traffic)) assert.ok(dist.get(v.id) > 300, `${v.id} (${v.type}) only went ${dist.get(v.id).toFixed(0)} m`);
  // no two vehicles overlap at the end
  for (const a of T.list) for (const b of T.list) if (a !== b) assert.ok(!boxOverlap(vehicleBox(a, TOWN_VEHICLES), vehicleBox(b, TOWN_VEHICLES)), `${a.id} and ${b.id} overlap`);
});

// spots picked from the plan, so these follow the map: lanes' own points, and the sidewalk nearest a point
const straight = (T) => T.net.lanes.filter((l) => l.core && !l.conn);
const mid = (l) => laneAt(l, l.length / 2);
function nearestSidewalk(x, z) {
  let best = null;
  for (const [x0, z0, x1, z1] of plan.sidewalks) { const p = { x: Math.max(x0 + 0.3, Math.min(x1 - 0.3, x)), z: Math.max(z0 + 0.3, Math.min(z1 - 0.3, z)) }, d = Math.hypot(p.x - x, p.z - z); if (!best || d < best.d) best = { ...p, d }; }
  return best;
}
/** Drive v to (x, z) by tapping; returns {arrived, to, offRoad: steps with the centre off the road after it first got on}. */
function driveTo(T, v, x, z) {
  const to = T.routeTo(v, x, z); assert.ok(to, 'a route');
  let arrived = false, onYet = onRoad(plan, v.x, v.z), off = [];
  for (let i = 0; i < 20 * 240 && !arrived; i++) {
    arrived = T.step(1 / 20, { eye: { x: v.x, z: v.z } }).arrived.includes(v);
    const on = onRoad(plan, v.x, v.z, 0.3); onYet ||= on;
    if (onYet && !on) off.push(`${v.x.toFixed(1)}, ${v.z.toFixed(1)}`);
    assert.ok(!inWall(v), `in a wall at ${v.x.toFixed(1)}, ${v.z.toFixed(1)}`);
  }
  return { arrived, to, off };
}

test('tap to drive: the car follows the roads to the tapped spot and stops there, never off the road', () => {
  const T = createTownTraffic(plan), me = makeAgent({ id: 1 });
  const v = T.list.find((q) => !q.traffic && q.type === 'car');
  assert.ok(T.drive(v, me), 'takes the wheel');
  // from a lane's start to the far side of town: the lane furthest away, tapped a little off its line
  const lanes = straight(T), a = lanes[0], s0 = laneAt(a, 1);
  v.x = s0.x; v.z = s0.z; v.heading = a.heading;
  const b = lanes.reduce((m, l) => (Math.hypot(mid(l).x - s0.x, mid(l).z - s0.z) > Math.hypot(mid(m).x - s0.x, mid(m).z - s0.z) ? l : m)), goal = mid(b);
  const r = driveTo(T, v, goal.x + 0.8, goal.z + 0.8);
  assert.deepEqual(r.off.slice(0, 3), [], 'left the road');
  assert.ok(r.arrived, `never got there: at ${v.x.toFixed(1)}, ${v.z.toFixed(1)}`);
  assert.ok(Math.hypot(v.x - r.to.x, v.z - r.to.z) < ROADS.arrive + 1.5, `stopped ${Math.hypot(v.x - r.to.x, v.z - r.to.z).toFixed(1)} m from the spot`);
  assert.ok(Math.abs(v.speed) < 0.6);
  // and back across town, every few lanes: each drive stays on the road once it's on it
  for (const l of lanes.filter((_, i) => i % 9 === 4)) { const g = mid(l), q = driveTo(T, v, g.x, g.z); assert.ok(q.arrived, `never got to lane ${l.id}`); assert.deepEqual(q.off.slice(0, 3), [], `left the road on the way to lane ${l.id}`); }
});

test('a parked car drives off its spot onto the road, and stays on it', () => {
  const T = createTownTraffic(plan), me = makeAgent({ id: 1 });
  const used = new Set(); // each car to a different lane, so none stops in another's way
  for (const v of T.list.filter((q) => !q.traffic && q.type !== 'cart')) {
    const home = { x: v.x, z: v.z }; T.drive(v, me);
    const l = straight(T).find((q) => !used.has(q.road) && Math.hypot(mid(q).x - home.x, mid(q).z - home.z) > 40); used.add(l.road);
    const g = mid(l);
    const r = driveTo(T, v, g.x, g.z);
    assert.ok(r.arrived, `${v.id} never got there from ${home.x.toFixed(1)}, ${home.z.toFixed(1)}`);
    assert.deepEqual(r.off.slice(0, 3), [], `${v.id} left the road`);
    T.getOut(v, me);
  }
});

test('traffic stops for someone standing in its lane, and goes on once they step onto the sidewalk', () => {
  const T = createTownTraffic(plan);
  const v = T.list.find((q) => q.traffic && q.type === 'car');
  // the longest straight lane on the loop: the car at its start, a person standing in it 16 m ahead
  const l = straight(T).sort((p, q) => q.length - p.length)[0];
  T.traffic.add(v, l.id, 1);
  for (const o of T.list) if (o !== v && o.traffic) { T.traffic.remove(o); o.x = -500 - o.x; }
  const p = laneAt(l, Math.min(16, l.length - 2)), ped = makeAgent({ x: p.x, z: p.z, id: 99 });
  for (let i = 0; i < 20 * 15; i++) T.step(1 / 20, { agents: [ped] });
  const gap = Math.hypot(v.x - ped.x, v.z - ped.z);
  assert.ok(Math.abs(v.speed) < 0.1, `still moving at ${v.speed.toFixed(1)} m/s`);
  assert.ok(gap > 2.5 && gap < 6, `stopped ${gap.toFixed(1)} m short`);
  const side = nearestSidewalk(ped.x, ped.z); ped.x = side.x; ped.z = side.z; // steps onto the sidewalk
  for (let i = 0; i < 20 * 3; i++) T.step(1 / 20, { agents: [ped] });
  assert.ok(v.speed > 1, `waits on at ${v.speed.toFixed(2)} m/s with them ${side.d.toFixed(1)} m aside`);
});

test('getting out leaves you on the sidewalk side, off the road\'s middle', () => {
  const T = createTownTraffic(plan), me = makeAgent({ id: 1 });
  const v = T.list.find((q) => q.traffic && q.type === 'car');
  assert.ok(T.ride(v, me));
  for (let i = 0; i < 20 * 5; i++) T.step(1 / 20, {});
  let out = T.getOut(v, me);
  for (let i = 0; i < 20 * 5 && out === 'wait'; i++) { T.step(1 / 20, {}); out = T.getOut(v, me); }
  assert.ok(out && out !== 'wait', 'out');
  const r = T.net.roads.find((c) => (c.vert ? Math.abs(out.x - c.c) < 6 && out.z > c.a && out.z < c.b : Math.abs(out.z - c.c) < 6 && out.x > c.a && out.x < c.b));
  assert.ok(Math.abs((r.vert ? out.x : out.z) - r.c) > ROADS.keepRight + 1, 'out on the outside of the car');
  assert.equal(me.seated, null);
});

test('the lane network builds a slice at a time and is kept: a second street view gets it at once', () => {
  const fresh = makePlan(createWorld(lens, 'steps'), { ...STREETS, metresPerCell: 2.5001 }); // a plan nobody has built yet
  const g = laneNetworkSteps(fresh); let r, slices = 0;
  do { r = g.next(); slices++; } while (!r.done);
  assert.ok(slices > 20, `built in ${slices} slices`);
  const again = laneNetworkSteps(fresh).next();
  assert.ok(again.done && again.value === r.value, 'the second build is the kept network, with no slices');
  assert.equal(laneNetwork(fresh), r.value);
});

test('the City view parks the same vehicles where the street does', () => {
  const T = createTownTraffic(plan), fleet = parkedFleet(plan), parked = T.list.filter((v) => !v.traffic);
  assert.ok(fleet.length >= 3, `only ${fleet.length} parked`);
  assert.deepEqual(parked.map((v) => [v.type, v.x, v.z, v.heading, v.color]), fleet.map((p) => [p.kind, p.x, p.z, p.heading, p.color]));
});
