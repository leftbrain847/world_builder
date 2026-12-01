// Vehicles on the town's roads (web/town_traffic.js): lanes come from the town plan, traffic keeps right and never
// enters a building, a driven car follows the roads to where you tapped, and stops for people in its way.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld } from '../engine/mold.js';
import { boomtown as lens } from '../lens/boomtown.js';
import { makePlan } from '../web/town_plan.js';
import { laneNetwork, createTownTraffic, onRoad, obstaclesOf, ROADS, TOWN_VEHICLES } from '../web/town_traffic.js';
import { vehicleBox, boxOverlap, makeAgent, laneAt } from '../vendor/3d_engine/index.js';

const STREETS = { streetsX: [11.3, 22.2], streetsY: [9.6, 17.4, 25.3, 33.8, 42.3] }; // as web/app.js passes them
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

test('tap to drive: the car follows the roads to the tapped spot and stops there, never off the road', () => {
  const T = createTownTraffic(plan), me = makeAgent({ id: 1 });
  const v = T.list.find((q) => !q.traffic && q.type === 'car');
  assert.ok(T.drive(v, me), 'takes the wheel');
  // somewhere across town, on another road
  const goal = { x: 29.4 - 1.6, z: 100 }, to = T.routeTo(v, goal.x + 3, goal.z);
  assert.ok(to, 'a route');
  let arrived = false;
  for (let i = 0; i < 20 * 240 && !arrived; i++) {
    const { arrived: a } = T.step(1 / 20, { eye: { x: v.x, z: v.z } });
    arrived = a.includes(v);
    assert.ok(onRoad(plan, v.x, v.z, 0.6), `off the road at ${v.x.toFixed(1)}, ${v.z.toFixed(1)}`);
    assert.ok(!inWall(v));
  }
  assert.ok(arrived, `never got there: at ${v.x.toFixed(1)}, ${v.z.toFixed(1)}`);
  assert.ok(Math.hypot(v.x - to.x, v.z - to.z) < ROADS.arrive + 1.5, `stopped ${Math.hypot(v.x - to.x, v.z - to.z).toFixed(1)} m from the spot (${v.x.toFixed(1)}, ${v.z.toFixed(1)} vs ${to.x.toFixed(1)}, ${to.z.toFixed(1)})`);
  assert.ok(Math.abs(v.speed) < 0.6);
});

test('traffic stops for someone standing in the road, and goes on once they step aside', () => {
  const T = createTownTraffic(plan);
  const v = T.list.find((q) => q.traffic && q.type === 'car');
  const lane = T.net.lanes[v.traffic.lane];
  // put the car at the start of a long straight core lane and a person 15 m ahead in it
  const l = T.net.lanes.filter((q) => q.core && !q.conn).sort((p, q) => q.length - p.length)[0];
  T.traffic.add(v, l.id, 1); void lane;
  for (const o of T.list) if (o !== v && o.traffic) T.traffic.remove(o), (o.x = -500 - o.x);
  const p = laneAt(l, 16), ped = makeAgent({ x: p.x, z: p.z, id: 99 });
  for (let i = 0; i < 20 * 15; i++) T.step(1 / 20, { agents: [ped] });
  const gap = Math.hypot(v.x - ped.x, v.z - ped.z);
  assert.ok(Math.abs(v.speed) < 0.1, 'stopped');
  assert.ok(gap > 2.5 && gap < 6, `stopped ${gap.toFixed(1)} m short`);
  ped.x += 6; // steps onto the sidewalk
  for (let i = 0; i < 20 * 3; i++) T.step(1 / 20, { agents: [ped] });
  assert.ok(v.speed > 1, 'drives on');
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
