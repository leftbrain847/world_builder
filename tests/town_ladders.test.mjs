// Ladders onto roofs (web/town_ladders.js): each stands on the pavement against a wall, its top lands on the roof,
// up there you walk inside the roof's bounds, and climbing back down leaves you on the ground outside the building.
import '../web/engine_kit.js'; // the engine starts empty: register the 1924 kit first
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createWorld } from '../engine/mold.js';
import { boomtown as lens } from '../lens/boomtown.js';
import { makePlan, nearestWalkable } from '../web/town_plan.js';
import { placeLadders, CLIMB, LADDERS, onGround } from '../web/town_ladders.js';
import { makeAgent, climb, stepClimbers, ladderEnds, goTo, step, climbPhase, createVerbs, defaultVerbs } from '../vendor/3d_engine/index.js';

// the street lines web/app.js draws (read from the file, so these tests follow the real map)
const appSrc = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
const sm = /const STREETS = \{ x: \[([^\]]*)\], y: \[([^\]]*)\] \}/.exec(appSrc), num = (s) => s.split(',').map(Number);
const STREETS = { streetsX: num(sm[1]), streetsY: num(sm[2]) };
const world = createWorld(lens, 'ladders');
const plan = makePlan(world, STREETS);
const { ladders, tower } = placeLadders(plan);
const inside = (b, x, z) => x >= b.minX - 1e-9 && x <= b.maxX + 1e-9 && z >= b.minZ - 1e-9 && z <= b.maxZ + 1e-9;

test('ladders stand on fire escapes, the ironworks and the water tower, each foot outside against its wall', () => {
  assert.deepEqual([...new Set(ladders.map((l) => l.what))].sort(), ['fire', 'tower', 'works']);
  assert.equal(ladders.filter((l) => l.what === 'fire').length, LADDERS.fire.length);
  for (const l of ladders) {
    assert.ok(l.top > l.base + 3, `${l.id} is too short`);
    const { foot, landing } = ladderEnds(l, CLIMB);
    if (l.what === 'tower') { assert.ok(Math.hypot(foot.x - tower.x, foot.z - tower.z) > tower.r); continue; }
    const f = plan.places.find((p) => p.id === l.place).footprint, [x0, z0, x1, z1] = f.rect;
    assert.ok(!(foot.x > x0 && foot.x < x1 && foot.z > z0 && foot.z < z1), `${l.id} foot inside its building`);
    const gap = Math.min(Math.abs(foot.x - x0), Math.abs(foot.x - x1), Math.abs(foot.z - z0), Math.abs(foot.z - z1));
    assert.ok(Math.abs(gap - LADDERS.footOff) < 1e-6, `${l.id} foot ${gap.toFixed(2)} m from its wall`);
    // facing the wall: a step forward from the foot goes into the building
    assert.ok(foot.x + Math.sin(l.facing) * 1 > x0 && foot.x + Math.sin(l.facing) * 1 < x1 && foot.z + Math.cos(l.facing) * 1 > z0 && foot.z + Math.cos(l.facing) * 1 < z1, `${l.id} faces away from its wall`);
    // the roof walk: inside the footprint, and the top of the ladder lands in it
    const b = l.topBounds; assert.ok(b.minX >= x0 && b.maxX <= x1 && b.minZ >= z0 && b.maxZ <= z1, `${l.id} roof bounds leave the roof`);
    assert.ok(inside(b, landing.x, landing.z), `${l.id} lands off its roof`);
    // someone can walk up to the foot
    const w = nearestWalkable(plan, foot.x, foot.z); assert.ok(Math.hypot(w.x - foot.x, w.z - foot.z) < CLIMB.reach, `${l.id} foot out of reach of the pavement`);
  }
});

test('climb up, walk the roof, climb down: back on the ground, outside the building, on level 0', () => {
  for (const l of ladders) {
    const { foot } = ladderEnds(l, CLIMB), a = makeAgent({ x: foot.x - Math.sin(l.facing) * 0.8, z: foot.z - Math.cos(l.facing) * 0.8, id: 1 });
    a.y = l.base;
    assert.ok(climb(a, l, CLIMB), `${l.id}: can't start up`);
    let phases = 0, maxY = 0;
    for (let i = 0; i < 2000 && a.climb; i++) { stepClimbers([a], 0.02, CLIMB); const ph = climbPhase(a, CLIMB); if (ph?.stage === 'climb') phases++; maxY = Math.max(maxY, a.y); }
    assert.ok(phases > 10, 'the climb animates');
    assert.equal(a.level, l.topLevel); assert.ok(Math.abs(a.y - l.top) < 1e-6 && maxY <= l.top + 1e-6);
    assert.ok(inside(l.topBounds, a.x, a.z), `${l.id}: stepped off the roof`);
    // walk to the far corner: the roof's bounds hold them
    const b = l.topBounds; goTo(a, b.maxX + 20, b.maxZ + 20, 'walk');
    for (let i = 0; i < 1500; i++) step([a], 0.02, plan.bounds);
    assert.ok(inside(b, a.x, a.z), `${l.id}: walked off the roof`);
    // back to the ladder's top and down
    const { landing } = ladderEnds(l, CLIMB); goTo(a, landing.x, landing.z, 'walk');
    for (let i = 0; i < 3000 && a.dest; i++) step([a], 0.02, plan.bounds);
    assert.ok(climb(a, l, CLIMB), `${l.id}: can't start down`);
    assert.equal(a.climb.dir, 'down');
    for (let i = 0; i < 2000 && a.climb; i++) stepClimbers([a], 0.02, CLIMB);
    assert.equal(a.level, 0); assert.equal(a.bounds ?? null, null); assert.ok(Math.abs(a.y - l.base) < 1e-6);
    assert.ok(onGround(plan, a.x, a.z), `${l.id}: down inside a building`);
  }
});

test('the tap menu offers Climb at a ladder: up from the street, down from the roof', () => {
  const verbs = defaultVerbs(), l = ladders[0];
  const me = makeAgent({ x: l.x, z: l.z, id: 1 });
  const up = verbs.menuFor(me, l, { distance: 0.5 }); assert.equal(up[0]?.id, 'climb'); assert.equal(up[0].data.dir, 'up');
  me.level = l.topLevel; const down = verbs.menuFor(me, l, { distance: 0.5 }); assert.equal(down[0].data.dir, 'down');
  void createVerbs;
});
