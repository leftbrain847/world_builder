// Townsfolk at street level (web/town_walkers.js): indoors when the sim says so, out of the door and along the streets
// when it sends them somewhere, never through a wall, and the person you move goes where you send them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, step } from '../engine/mold.js';
import { boomtown as lens } from '../lens/boomtown.js';
import { makePlan, placeOf } from '../web/town_plan.js';
import { createWalkers } from '../web/town_walkers.js';

const STREETS = { streetsX: [11.55, 24.55], streetsY: [11.55, 19.55, 27.55, 36.55, 43.55] };
const inside = (r, x, z) => x > r[0] && x < r[2] && z > r[1] && z < r[3];
const wall = (plan, a) => plan.footprints.find((f) => inside(f.rect, a.x, a.z));

function town(seed = 'walk', ticks = 8) {
  const world = createWorld(lens, seed);
  for (let i = 0; i < ticks; i++) step(world, lens);
  const plan = makePlan(world, STREETS);
  return { world, plan, walkers: createWalkers(plan, () => world) };
}

test('everyone in the sim has a walker; people in a building are indoors, the rest stand outside', () => {
  const { world, plan, walkers } = town();
  for (const b of world.beings.filter((x) => !x.gone)) {
    const w = walkers.get(b.id); assert.ok(w, `no walker for ${b.id}`);
    const p = placeOf(plan, b.at);
    if (b.at === b.goal && p?.door) assert.equal(w.inside, p.id, `${b.name} should be inside the ${p.key}`);
    else assert.equal(w.inside, null, `${b.name} should be out of doors`);
    if (w.inside == null) assert.ok(!wall(plan, w.agent), `${b.name} stands in a wall`);
  }
});

test('the followed person is never hidden: they wait at their door', () => {
  const { world, plan, walkers } = town();
  const b = world.beings.find((x) => !x.gone && x.at === x.goal && placeOf(plan, x.at)?.door);
  const w = walkers.setTarget(b.id);
  assert.equal(w.inside, null);
  const d = placeOf(plan, b.at).door;
  assert.ok(Math.hypot(w.agent.x - d.sx, w.agent.z - d.sz) < 1e-6, 'at the door');
});

test('when the sim sends someone off, they come out of their door, walk the streets (never through a wall) and go in at the next door', () => {
  const { world, plan, walkers } = town();
  const b = world.beings.find((x) => !x.gone && x.at === x.goal && placeOf(plan, x.at)?.door);
  const from = placeOf(plan, b.at), to = plan.places.find((p) => p.door && p.id !== from.id && Math.hypot(p.door.sx - from.door.sx, p.door.sz - from.door.sz) > 40);
  assert.equal(walkers.get(b.id).inside, from.id);
  b.goal = to.id; b.at = null; // the sim sends them
  walkers.sync({ x: from.door.sx, z: from.door.sz });
  const w = walkers.get(b.id);
  assert.equal(w.inside, null, 'out of the door');
  assert.ok(Math.hypot(w.agent.x - from.door.sx, w.agent.z - from.door.sz) < 1e-6, 'at their old door');
  let t = 0;
  for (; t < 240 && w.inside == null; t += 0.1) { walkers.step(0.1); assert.ok(!wall(plan, w.agent), `walked into a wall at ${w.agent.x.toFixed(1)},${w.agent.z.toFixed(1)}`); }
  assert.equal(w.inside, to.id, `got to the ${to.key} and went in`);
  assert.ok(t > 10, 'took the time to walk there');
});

test('a walker far from the camera whose sim self already arrived is simply there', () => {
  const { world, plan, walkers } = town();
  const b = world.beings.find((x) => !x.gone && x.at === x.goal && placeOf(plan, x.at)?.door);
  const to = plan.places.find((p) => p.door && p.id !== b.at);
  b.goal = to.id; b.at = null; walkers.sync({ x: 0, z: 0 }); walkers.step(0.1);
  b.at = to.id; walkers.sync({ x: -500, z: -500 });
  assert.equal(walkers.get(b.id).inside, to.id);
});

test('tap to go: the person you move walks there round the buildings, then the sim takes them back on its next errand', () => {
  const { world, plan, walkers } = town();
  const b = world.beings.find((x) => !x.gone && x.age >= 18);
  const w = walkers.setTarget(b.id);
  const goal = plan.doors.find((d) => Math.hypot(d.sx - w.agent.x, d.sz - w.agent.z) > 30);
  const spot = walkers.walkTo(goal.sx, goal.sz);
  assert.ok(spot, 'a route');
  let mine = false;
  for (let t = 0; t < 200 && !mine; t += 0.1) { mine = walkers.step(0.1).mine; assert.ok(!wall(plan, w.agent), 'through a wall'); }
  assert.ok(mine, 'arrived');
  assert.ok(Math.hypot(w.agent.x - spot.x, w.agent.z - spot.z) < 0.6, 'where you sent them');
  assert.equal(w.ctl, true);
  const other = plan.places.find((p) => p.door && p.id !== b.goal);
  b.goal = other.id; walkers.sync(w.agent);
  assert.equal(w.ctl, false, 'the sim has them again');
});

test('Stop halts the person you move; Walk with nowhere to go keeps going ahead', () => {
  const { world, walkers } = town();
  const w = walkers.setTarget(world.beings.find((x) => !x.gone).id);
  walkers.gait('walk'); const x0 = w.agent.x, z0 = w.agent.z;
  for (let i = 0; i < 10; i++) walkers.step(0.1);
  assert.ok(Math.hypot(w.agent.x - x0, w.agent.z - z0) > 0.5, 'walked on');
  walkers.gait('stop'); const x1 = w.agent.x;
  for (let i = 0; i < 10; i++) walkers.step(0.1);
  assert.ok(Math.abs(w.agent.x - x1) < 0.3, 'stopped');
});

test('far from the camera a walker glides along their route (no wall, no crowd steering) and still gets there', () => {
  const { world, plan, walkers } = town();
  const b = world.beings.find((x) => !x.gone && x.at === x.goal && placeOf(plan, x.at)?.door);
  const from = placeOf(plan, b.at), to = plan.places.find((p) => p.door && p.id !== from.id && Math.hypot(p.door.sx - from.door.sx, p.door.sz - from.door.sz) > 40);
  b.goal = to.id; b.at = null; walkers.sync(null);
  const w = walkers.get(b.id), eye = { x: -1000, z: -1000 };
  let t = 0, moved = 0, last = { x: w.agent.x, z: w.agent.z };
  for (; t < 240 && w.inside == null; t += 0.1) {
    walkers.step(0.1, [], eye); assert.ok(!wall(plan, w.agent), `glided into a wall at ${w.agent.x.toFixed(1)},${w.agent.z.toFixed(1)}`);
    if (w.agent.x !== last.x || w.agent.z !== last.z) { moved++; last = { x: w.agent.x, z: w.agent.z }; }
  }
  assert.equal(w.inside, to.id, `got to the ${to.key}`);
  assert.ok(moved < t / 0.1 / 3, 'stepped now and then, not every frame');
});

test('a walker near the camera steps every frame; the step reuses its result set', () => {
  const { world, plan, walkers } = town();
  const b = world.beings.find((x) => !x.gone && x.at === x.goal && placeOf(plan, x.at)?.door);
  const to = plan.places.find((p) => p.door && p.id !== b.at);
  b.goal = to.id; b.at = null; walkers.sync(null);
  const w = walkers.get(b.id);
  for (let i = 0; i < 40 && !w.route; i++) walkers.step(0.1, [], w.agent); // their route is worked out (a few a step)
  assert.ok(w.route, 'a route');
  const r1 = walkers.step(0.1, [], w.agent), x1 = w.agent.x, z1 = w.agent.z;
  const r2 = walkers.step(0.1, [], w.agent);
  assert.ok(w.agent.x !== x1 || w.agent.z !== z1, 'moved this frame');
  assert.equal(r1.done, r2.done, 'the same Set, cleared');
});
