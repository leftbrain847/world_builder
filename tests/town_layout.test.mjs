// The real map (lens/boomtown.js places + STREETS in web/app.js) laid out at person scale: every building beside a
// real road, behind its sidewalk, with its door on that sidewalk, and one connected road network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createWorld } from '../engine/mold.js';
import { boomtown as lens } from '../lens/boomtown.js';
import { makePlan } from '../web/town_plan.js';

// read STREETS from web/app.js itself, so this test always checks the town the game draws
const src = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
const m = /const STREETS = \{ x: \[([^\]]*)\], y: \[([^\]]*)\] \}/.exec(src);
assert.ok(m, 'STREETS not found in web/app.js');
const num = (s) => s.split(',').map(Number);
const STREETS = { streetsX: num(m[1]), streetsY: num(m[2]) };
const world = createWorld(lens, 'layout');
const plan = makePlan(world, STREETS);
const EPS = 0.01; // m
const overlap = (a, b, m = 0) => Math.min(a[2], b[2]) - Math.max(a[0], b[0]) > m && Math.min(a[3], b[3]) - Math.max(a[1], b[1]) > m;
const inside = (r, x, z, m = 0) => x >= r[0] - m && x <= r[2] + m && z >= r[1] - m && z <= r[3] + m;

test('the other tests use the same street lines as web/app.js', async () => {
  for (const f of ['town_plan', 'town_walkers', 'interior_plan']) {
    const t = readFileSync(new URL(`./${f}.test.mjs`, import.meta.url), 'utf8');
    const q = /streetsX: \[([^\]]*)\], streetsY: \[([^\]]*)\]/.exec(t);
    assert.deepEqual([num(q[1]), num(q[2])], [STREETS.streetsX, STREETS.streetsY], f);
  }
});

test('no building footprint overlaps a road or a sidewalk, and no open place sits on a road', () => {
  for (const p of plan.places) {
    for (const r of plan.roads) assert.ok(!overlap(p.open ? p.rect : p.footprint.rect, r, EPS), `${p.key} is on a road`);
    if (!p.open) for (const s of plan.sidewalks) assert.ok(!overlap(p.footprint.rect, s, EPS), `${p.key} is on a sidewalk`);
  }
});

test('no two places overlap', () => {
  const ps = plan.places;
  for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) assert.ok(!overlap(ps[i].rect, ps[j].rect, EPS), `${ps[i].key} overlaps ${ps[j].key}`);
});

test('every enterable place has its door on a sidewalk, facing the road beyond it', () => {
  for (const p of plan.places.filter((q) => !q.open)) {
    const d = p.door;
    const walk = plan.sidewalks.find((s) => inside(s, d.sx, d.sz) && inside(s, d.x, d.z, 0.3));
    assert.ok(walk, `${p.key}: its door is not on a sidewalk`);
    // a few metres further out along the door's normal is road
    const out = [2, 3, 4, 5].map((k) => [d.sx + d.nx * k, d.sz + d.nz * k]);
    assert.ok(out.some(([x, z]) => plan.roads.some((r) => inside(r, x, z))), `${p.key}: its door does not face a road`);
    // the facade runs along the sidewalk: its whole width is within 1 m of it
    const F = p.facade, a = F.toWorld(-F.w / 2, 0), b = F.toWorld(F.w / 2, 0);
    for (const q of [a, b]) assert.ok(plan.sidewalks.some((s) => inside(s, q.x, q.z, 1)), `${p.key}: its front is not along a sidewalk`);
  }
});

test('the road network is connected', () => {
  const R = plan.roads, seen = new Set([0]), todo = [0];
  while (todo.length) { const i = todo.pop(); R.forEach((r, j) => { if (!seen.has(j) && overlap(R[i], r, -EPS)) { seen.add(j); todo.push(j); } }); }
  assert.equal(seen.size, R.length, 'some roads are cut off');
  assert.ok(R.length >= 2);
});
