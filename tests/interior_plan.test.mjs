// Inside a place (web/interior_plan.js): which room kit each place gets, who goes to which spot, the walk round the
// furniture, and where you come out again. The rooms are the 3D engine's buildInterior, run here headless.
import '../web/engine_kit.js'; // the engine starts empty: register the 1924 kit first
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, step } from '../engine/mold.js';
import { boomtown as lens } from '../lens/boomtown.js';
import { makePlan, placeOf, walkable } from '../web/town_plan.js';
import { buildInterior } from '../vendor/3d_engine/interiors.js';
import { NAV, makeAgent, goTo, step as navStep } from '../vendor/3d_engine/nav.js';
import { interiorSpecOf, activityOf, assignSpots, exitPoint, doorWalkedInto, walkingOut, roomGrid, roomPath, nearestFree, roomCamera, standingPoints, settleCrowd, clearPoint, legRoom, bodyAt, INSIDE } from '../web/interior_plan.js';

const STREETS = { streetsX: [11.55, 24.55], streetsY: [11.55, 19.55, 27.55, 36.55, 43.55] };
const world = createWorld(lens, 'inside');
for (let i = 0; i < 8; i++) step(world, lens);
const plan = makePlan(world, STREETS);
const byKey = (k) => plan.places.find((p) => p.key === k);
const wp = (pp) => world.places.find((q) => q.id === pp.id);
const specOf = (k) => interiorSpecOf(byKey(k), wp(byKey(k)));
const roomOf = (k) => { const s = specOf(k); return buildInterior(s.kind, { ...s, device: 'phone' }, {}, s.seed); };

test('every building with a door maps to a room kit; open places have no inside', () => {
  const want = { diner: 'diner', bank: 'office', church: 'church', tenA: 'home', tenB: 'home', board1: 'home', hill: 'home', jazz: 'bar', backroom: 'bar', clarion: 'office', precinct: 'office', cityhall: 'office', warehouse: 'workshop', ironworks: 'workshop' };
  for (const [k, kind] of Object.entries(want)) assert.equal(specOf(k).kind, kind, k);
  assert.equal(specOf('bank').variant, 'bank'); assert.equal(specOf('clarion').variant, 'newspaper'); assert.equal(specOf('cityhall').variant, 'city_hall');
  for (const k of ['park', 'docks', 'market', 'railyard']) assert.equal(interiorSpecOf(byKey(k), wp(byKey(k))), null, k);
});

test('rooms fit inside their building, homes are one flat, and the same place gives the same room every visit', () => {
  for (const pp of plan.places.filter((p) => p.door)) {
    const s = interiorSpecOf(pp, wp(pp));
    assert.ok(s.w <= pp.facade.w && s.d <= pp.facade.d, `${pp.key} room ${s.w}x${s.d} in a ${pp.facade.w}x${pp.facade.d} footprint`);
    assert.ok(Math.abs(s.doorX) < s.w / 2, `${pp.key}: the door is in the front wall`);
    if (s.kind === 'home') assert.ok(s.w <= INSIDE.max.home.w && s.d <= INSIDE.max.home.d);
    assert.deepEqual(interiorSpecOf(pp, wp(pp)), s);
  }
  const a = roomOf('diner'), b = roomOf('diner');
  assert.deepEqual(a.spots, b.spots);
  assert.notEqual(specOf('tenA').seed, specOf('tenB').seed);
});

test('what people are doing: work at their work, bed at home at night, prayer at church, a meal at the diner', () => {
  const diner = wp(byKey('diner')), church = wp(byKey('church')), home = wp(byKey('tenA')), bank = wp(byKey('bank'));
  assert.equal(activityOf({ work: diner.id, home: home.id }, diner, 12), 'work');
  assert.equal(activityOf({ work: bank.id, home: home.id }, diner, 12), 'eat');
  assert.equal(activityOf({ work: bank.id, home: home.id }, church, 10), 'pray');
  assert.equal(activityOf({ work: bank.id, home: home.id }, home, 23), 'sleep');
  assert.equal(activityOf({ work: bank.id, home: home.id }, home, 3), 'sleep');
  assert.equal(activityOf({ work: bank.id, home: home.id }, home, 18), 'home');
  assert.equal(activityOf({ work: diner.id, home: home.id }, bank, 11), 'visit');
});

test('spots match what people do: staff serve, diners sit, churchgoers take the pews, sleepers the bed', () => {
  const diner = roomOf('diner');
  const got = assignSpots(diner, [{ id: 1, activity: 'work' }, { id: 2, activity: 'eat' }, { id: 3, activity: 'eat' }, { id: 4, activity: 'eat' }]);
  assert.ok(['serve', 'work'].includes(got[0].verb), `worker got ${got[0].verb}`);
  for (const g of got.slice(1)) { assert.equal(g.verb, 'sit'); assert.equal(g.pose, 'sit'); assert.ok(g.seat && g.seat.y > 0.3, 'sat on a seat'); }
  assert.equal(new Set(got.map((g) => g.spot)).size, got.length, 'one person per spot');
  const church = roomOf('church');
  const flock = assignSpots(church, Array.from({ length: 8 }, (_, i) => ({ id: 10 + i, activity: 'pray' })));
  assert.equal(flock.length, 8);
  for (const g of flock) { assert.equal(g.verb, 'pray'); assert.equal(g.pose, 'sit'); }
  const home = roomOf('tenA');
  const night = assignSpots(home, [{ id: 5, activity: 'sleep' }, { id: 6, activity: 'sleep' }]);
  assert.equal(night[0].verb, 'sleep'); assert.notEqual(night[1].spot, night[0].spot);
  assert.deepEqual(assignSpots(diner, [{ id: 2, activity: 'eat' }, { id: 1, activity: 'work' }]), assignSpots(diner, [{ id: 1, activity: 'work' }, { id: 2, activity: 'eat' }]), 'order of arrival does not matter');
});

test('nobody left without a spot stands on the furniture or in the doorway; held spots stay held', () => {
  const bank = roomOf('bank');
  const crowd = Array.from({ length: 20 }, (_, i) => ({ id: 100 + i, activity: 'visit' }));
  const got = assignSpots(bank, crowd);
  assert.ok(got.length >= 12, `room for ${got.length}`);
  for (const g of got) {
    if (g.pose === 'sit') continue;
    assert.ok(!bank.furniture.some((f) => g.x > f.box.minX && g.x < f.box.maxX && g.z > f.box.minZ && g.z < f.box.maxZ), `${g.id} on furniture`);
  }
  for (const p of standingPoints(bank)) assert.ok(Math.hypot(p.x - bank.door.inside.x, p.z - bank.door.inside.z) >= INSIDE.stand.door);
  const first = got.find((g) => g.spot);
  const again = assignSpots(bank, [{ id: 999, activity: first.activity }], { taken: got.map((g) => g.spot).filter(Boolean) });
  assert.ok(!got.some((g) => g.spot && g.spot === again[0]?.spot), 'a held spot is not handed out twice');
  assert.ok(got.length <= INSIDE.cap);
});

test('you come out on the pavement at the door, facing the street', () => {
  for (const pp of plan.places.filter((p) => p.door)) {
    const e = exitPoint(pp);
    assert.ok(walkable(plan, e.x, e.z), `${pp.key}: exit on walkable ground`);
    assert.ok(Math.hypot(e.x - pp.door.x, e.z - pp.door.z) < 2, `${pp.key}: at its door`);
    assert.ok(Math.abs(Math.sin(e.heading) - pp.door.nx) < 1e-9 && Math.abs(Math.cos(e.heading) - pp.door.nz) < 1e-9, `${pp.key}: facing out`);
  }
});

test('walking into a door goes in; walking past it or away does not', () => {
  const d = byKey('diner').door;
  const at = (k, heading, moving = true) => ({ x: d.x + d.nx * k, z: d.z + d.nz * k, heading, moving });
  const toward = Math.atan2(-d.nx, -d.nz), away = Math.atan2(d.nx, d.nz);
  assert.equal(doorWalkedInto(plan.doors, at(0.3, toward)), d.placeId);
  assert.equal(doorWalkedInto(plan.doors, at(0.3, away)), null);
  assert.equal(doorWalkedInto(plan.doors, at(0.3, toward, false)), null);
  assert.equal(doorWalkedInto(plan.doors, at(2.5, toward)), null);
  const room = roomOf('diner'), b = room.bounds[0];
  assert.ok(walkingOut(room, { x: room.door.x, z: b.maxZ, heading: 0, moving: true }));
  assert.ok(!walkingOut(room, { x: room.door.x, z: b.maxZ, heading: Math.PI, moving: true }));
  assert.ok(!walkingOut(room, { x: room.door.x, z: 0, heading: 0, moving: true }));
});

test('inside, routes go round the furniture to every spot, and the camera stays in the room', () => {
  for (const k of ['diner', 'bank', 'church', 'tenA', 'jazz']) {
    const room = roomOf(k), G = roomGrid(room);
    for (const s of room.spots.filter((q) => !q.raised)) {
      const path = roomPath(G, room.door.inside, s);
      const end = path[path.length - 1];
      assert.ok(Math.hypot(end.x - s.x, end.z - s.z) < 0.35, `${k}: ${s.name} reached`);
      let p = nearestFree(G, room.door.inside.x, room.door.inside.z);
      for (const q of path) { for (let t = 0; t <= 10; t++) { const x = p.x + (q.x - p.x) * t / 10, z = p.z + (q.z - p.z) * t / 10; assert.ok(!room.furniture.some((f) => x > f.box.minX && x < f.box.maxX && z > f.box.minZ && z < f.box.maxZ), `${k}: route to ${s.name} crosses a ${room.furniture.find((f) => x > f.box.minX && x < f.box.maxX && z > f.box.minZ && z < f.box.maxZ)?.kind}`); } p = q; }
    }
    const c = roomCamera(room, { x: 0, y: 1.35, z: 0 }, { x: 0, y: 3, z: room.size.d });
    assert.ok(c.z < room.size.d / 2 - 0.15 && c.y < room.size.h, `${k}: camera kept in`);
  }
});

const closest = (pts) => { let m = Infinity; for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) m = Math.min(m, Math.hypot(pts[i].x - pts[j].x, pts[i].z - pts[j].z)); return m; };
const R0 = NAV.avoid.radius - 1e-3;

test('nobody indoors is put down, or ends up after a few seconds, closer than the crowd\'s personal space', () => {
  for (const [k, act] of [['diner', 'eat'], ['church', 'pray'], ['bank', 'visit'], ['tenA', 'home'], ['jazz', 'drink']]) {
    const room = roomOf(k), G = roomGrid(room);
    const people = Array.from({ length: 16 }, (_, i) => ({ id: 200 + i, activity: i === 0 ? 'work' : act }));
    const placed = assignSpots(room, people);
    assert.equal(new Set(placed.map((a) => a.spot).filter(Boolean)).size, placed.filter((a) => a.spot).length, `${k}: a spot given twice`);
    assert.ok(closest(placed.map(bodyAt)) >= R0, `${k}: placed ${closest(placed.map(bodyAt)).toFixed(2)} m apart`);
    // some sit at their spots (fixed), more come in at the door and walk to theirs, and you walk in among them
    const sitters = placed.slice(0, Math.ceil(placed.length / 2)), comers = placed.slice(sitters.length);
    const fixed = sitters.map((a) => { const p = bodyAt(a); return makeAgent({ x: p.x, z: p.z, fixed: true, id: a.id }); });
    const d = room.door.inside;
    const walk = [];
    for (const a of comers) { const p = clearPoint(G, [...fixed, ...walk.map((w) => w.agent)], d.x, d.z); walk.push({ agent: makeAgent({ x: p.x, z: p.z, heading: Math.PI, id: a.id }), route: roomPath(G, p, a) }); } // in at the door, each where there's room
    const start = clearPoint(G, [...fixed, ...walk.map((w) => w.agent)], d.x, d.z - 1.5);
    const me = { agent: makeAgent({ x: start.x, z: start.z, heading: Math.PI }), route: roomPath(G, start, { x: 0, z: 0 }) };
    assert.ok(closest([...fixed, ...walk.map((w) => w.agent), me.agent]) >= R0, `${k}: someone was put down on someone`);
    for (const w of [...walk, me]) if (w.route.length) goTo(w.agent, w.route[0].x, w.route[0].z, 'walk');
    const all = [...fixed, ...walk.map((w) => w.agent), me.agent];
    for (let t = 0; t < 150; t++) { // 5 s
      const done = new Set(navStep(all, 1 / 30, room.bounds[0]));
      settleCrowd(all, G);
      for (const w of [...walk, me]) if (done.has(w.agent) && w.route?.length > 1) { w.route.shift(); goTo(w.agent, w.route[0].x, w.route[0].z); }
      assert.ok(closest(all) >= R0, `${k}: ${closest(all).toFixed(2)} m apart at step ${t}`);
    }
    for (const a of fixed) assert.ok(sitters.some((q) => { const p = bodyAt(q); return p.x === a.x && p.z === a.z; }), 'people at their spots are not shoved off them');
  }
});

test('seated legs know what they meet: a table to tuck under, a counter or the pew ahead to stop short of', () => {
  const diner = roomOf('diner'), church = roomOf('church');
  const booth = diner.spots.find((s) => s.name.startsWith('booth_')), stool = diner.spots.find((s) => s.name.startsWith('stool_'));
  const lb = legRoom(diner, booth.seat, booth.heading); assert.ok(lb.open && lb.ahead < 0.6 && lb.top > 0.7, `booth: ${JSON.stringify(lb)}`);
  const ls = legRoom(diner, stool.seat, stool.heading); assert.ok(!ls.open && ls.ahead < 0.6 && ls.top >= 0.9, `stool: ${JSON.stringify(ls)}`);
  const back = church.spots.filter((s) => s.verb === 'pray').sort((a, b) => b.seat.z - a.seat.z)[0]; // a back-row pew has a pew ahead
  const lp = legRoom(church, back.seat, back.heading); assert.ok(!lp.open && lp.ahead < 0.8, `pew: ${JSON.stringify(lp)}`);
});
