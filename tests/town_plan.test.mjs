// The town's ground plan (web/town_plan.js): doors where places stand, routes that keep out of buildings and water,
// and the camera and walkers pushed out of walls.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld } from '../engine/mold.js';
import { boomtown as lens } from '../lens/boomtown.js';
import { makePlan, findPath, pathLength, walkable, nearestWalkable, clampOut, cameraClamp, cutInterval, facingOf, streetSpot, destOf, TOWN } from '../web/town_plan.js';

const STREETS = { streetsX: [11.55, 24.55], streetsY: [11.55, 19.55, 27.55, 36.55, 43.55] }; // as web/app.js passes them
const world = createWorld(lens, 'plan');
const plan = makePlan(world, STREETS);
const inside = (r, x, z, m = 0) => x > r[0] - m && x < r[2] + m && z > r[1] - m && z < r[3] + m;

test('one map cell is a config value in metres, and the town keeps the map layout at that scale', () => {
  assert.equal(plan.U, TOWN.metresPerCell);
  for (const p of plan.places) {
    const wp = world.places.find((q) => q.id === p.id);
    assert.deepEqual(p.rect, [wp.x * plan.U, wp.y * plan.U, (wp.x + wp.w) * plan.U, (wp.y + wp.h) * plan.U]);
  }
  const big = makePlan(world, { ...STREETS, metresPerCell: 3 });
  assert.equal(big.places[0].rect[2], (world.places[0].x + world.places[0].w) * 3);
});

test('every enterable place has one door, outside its walls, facing a road, and open places have none', () => {
  for (const p of plan.places) {
    if (p.open) { assert.equal(p.door, null, p.key); continue; }
    const d = p.door; assert.ok(d, p.key);
    assert.ok(!inside(p.footprint.rect, d.x, d.z), `${p.key} door inside its walls`);
    assert.ok(walkable(plan, d.sx, d.sz), `${p.key} door's pavement is not walkable`);
    assert.ok(!inside(p.footprint.rect, d.sx, d.sz, plan.C.clearance), `${p.key} stand spot too close`);
    // the door is on the facing side: stepping inward from it goes into the building
    assert.ok(inside(p.footprint.rect, d.x - d.nx * 1.5, d.z - d.nz * 1.5), `${p.key} door not on its facade`);
  }
  assert.equal(plan.doors.length, plan.places.filter((p) => !p.open).length);
  assert.equal(new Set(plan.doors.map((d) => d.placeId)).size, plan.doors.length);
});

test('buildings face the road next to them: south by default, north when the only road is to the north', () => {
  const roads = [[0, 30, 100, 36]];
  assert.equal(facingOf([10, 10, 20, 28], roads, 7.5), 'S');
  assert.equal(facingOf([10, 40, 20, 50], roads, 7.5), 'N');
  assert.equal(facingOf([10, 10, 20, 20], [[30, 0, 36, 100]], 7.5), 'E');
  const iron = plan.places.find((p) => p.key === 'ironworks');
  assert.equal(iron.facing, 'N');
  assert.equal(plan.places.find((p) => p.key === 'diner').facing, 'S');
});

test('sidewalks are cut where roads cross', () => {
  assert.deepEqual(cutInterval(0, 10, [[2, 3], [5, 6]]), [[0, 2], [3, 5], [6, 10]]);
  assert.deepEqual(cutInterval(0, 10, [[-1, 11]]), []);
  for (const s of plan.sidewalks) for (const r of plan.roads) {
    const ox = Math.min(s[2], r[2]) - Math.max(s[0], r[0]), oz = Math.min(s[3], r[3]) - Math.max(s[1], r[1]);
    assert.ok(!(ox > 0.01 && oz > 0.01), 'a sidewalk runs across a road');
  }
});

test('routes between any two doors stay out of buildings and water, and are not wildly longer than the crow flies', () => {
  const ds = plan.doors;
  for (let i = 0; i < ds.length; i++) for (const j of [(i + 3) % ds.length, (i + 7) % ds.length]) {
    const a = { x: ds[i].sx, z: ds[i].sz, key: ds[i].key }, b = { x: ds[j].sx, z: ds[j].sz, key: ds[j].key }, path = findPath(plan, a, b);
    assert.ok(path.length >= 2, `${a.key} -> ${b.key}: no route`);
    const end = path[path.length - 1]; assert.ok(Math.hypot(end.x - b.x, end.z - b.z) < 1e-6, `${a.key} -> ${b.key} ends elsewhere`);
    for (let k = 1; k < path.length; k++) {
      const p = path[k - 1], q = path[k], n = Math.ceil(Math.hypot(q.x - p.x, q.z - p.z) / 0.25);
      for (let t = 0; t <= n; t++) { const x = p.x + (q.x - p.x) * t / n, z = p.z + (q.z - p.z) * t / n;
        for (const f of plan.footprints) assert.ok(!inside(f.rect, x, z), `${a.key} -> ${b.key} walks through a building at ${x.toFixed(1)},${z.toFixed(1)}`); }
    }
    assert.ok(pathLength(path) < Math.hypot(b.x - a.x, b.z - a.z) * 2.6 + 30, `${a.key} -> ${b.key} is a detour`);
  }
});

test('routes keep to the streets: most of a long walk is on sidewalks and roads', () => {
  const a = plan.doors.find((d) => d.key === 'cityhall'), b = plan.doors.find((d) => d.key === 'tenB');
  const path = findPath(plan, { x: a.sx, z: a.sz }, { x: b.sx, z: b.sz });
  let on = 0, all = 0;
  for (let k = 1; k < path.length; k++) { const p = path[k - 1], q = path[k], n = Math.ceil(Math.hypot(q.x - p.x, q.z - p.z) / 0.5);
    for (let t = 0; t < n; t++) { const x = p.x + (q.x - p.x) * t / n, z = p.z + (q.z - p.z) * t / n; all++;
      if (plan.roads.some((r) => inside(r, x, z, 0.5)) || plan.sidewalks.some((r) => inside(r, x, z, 0.5)) || plan.places.some((pl) => pl.apron && inside(pl.apron, x, z, 0.5))) on++; } }
  assert.ok(on / all > 0.8, `only ${(100 * on / all).toFixed(0)}% on the streets`);
});

test('a route into the river ends on the bank; a spot inside a building moves to the nearest pavement', () => {
  const w = nearestWalkable(plan, 2, 40); assert.ok(walkable(plan, w.x, w.z));
  const ch = plan.places.find((p) => p.key === 'cityhall'), r = ch.footprint.rect;
  const q = clampOut(plan, (r[0] + r[2]) / 2, r[3] - 0.5);
  assert.ok(!inside(r, q.x, q.z), 'still inside');
  assert.ok(Math.abs(q.z - (r[3] + plan.C.clearance)) < 1e-6, 'pushed out the nearest wall');
});

test('the camera stops short of a wall between it and the person, but is free above the roofs', () => {
  const ch = plan.places.find((p) => p.key === 'cityhall'), r = ch.footprint.rect;
  ch.footprint.h = 12;
  const from = { x: (r[0] + r[2]) / 2, y: 1.4, z: r[3] + 2 }; // in front of City Hall
  const to = { x: from.x, y: 3, z: r[3] - 4 }; // the camera would be inside it
  const c = cameraClamp(plan, from, to);
  assert.ok(c.z >= r[3] + plan.C.camGap - 1e-6, `camera inside at z ${c.z}`);
  const high = cameraClamp(plan, { ...from, y: 20 }, { ...to, y: 22 });
  assert.ok(Math.abs(high.z - to.z) < 1e-6, 'a camera above the roof is not pulled in');
  const free = cameraClamp(plan, from, { x: from.x, y: 3, z: from.z + 4 });
  assert.ok(Math.abs(free.z - (from.z + 4)) < 1e-6, 'nothing in the way, no clamp');
});

test('people stand where the sim says: inside a building means at its door, out on the street means there', () => {
  const ch = world.places.find((p) => p.key === 'cityhall'), pc = plan.places.find((p) => p.key === 'cityhall');
  const s = streetSpot(plan, { x: ch.x + ch.w / 2, y: ch.y + ch.h / 2, at: ch.id });
  assert.equal(s.inside, ch.id); assert.ok(Math.hypot(s.x - pc.door.sx, s.z - pc.door.sz) < 1e-6);
  const out = streetSpot(plan, { x: 11.75, y: 30, at: null });
  assert.equal(out.inside, null); assert.ok(Math.abs(out.x - 11.75 * plan.U) < 1 && Math.abs(out.z - 30 * plan.U) < 1);
  const park = world.places.find((p) => p.key === 'park');
  const d = destOf(plan, world, { id: 4 }, park.id); assert.equal(d.door, false);
  assert.ok(inside(plan.places.find((p) => p.key === 'park').rect, d.x, d.z), 'a spot in the park');
  assert.equal(destOf(plan, world, { id: 4 }, ch.id).door, true);
});
