// The real map (lens/boomtown.js places + STREETS in web/app.js) laid out at person scale: every building beside a
// real road, behind its sidewalk, with its door on that sidewalk, and one connected road network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createWorld } from '../engine/mold.js';
import { boomtown as lens } from '../lens/boomtown.js';
import { makePlan, TOWN } from '../web/town_plan.js';
import { townModels } from './_town_models.mjs';
import { CITY_ART } from '../web/city_art.js';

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

test('no two places overlap, and buildings keep a gap between their walls', () => {
  const ps = plan.places;
  for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) assert.ok(!overlap(ps[i].rect, ps[j].rect, EPS), `${ps[i].key} overlaps ${ps[j].key}`);
  const fs = plan.places.filter((p) => p.footprint), g = TOWN.minGap / 2;
  const grow = (r) => [r[0] - g, r[1] - g, r[2] + g, r[3] + g];
  for (let i = 0; i < fs.length; i++) for (let j = i + 1; j < fs.length; j++) assert.ok(!overlap(grow(fs[i].footprint.rect), grow(fs[j].footprint.rect), EPS), `${fs[i].key} and ${fs[j].key} are closer than ${TOWN.minGap} m`);
});

// the models town.js really draws, measured vertex by vertex
const models = townModels(world, plan);

test('every drawn building stays inside its own lot: back and sides within it, front fittings only over the sidewalk', () => {
  assert.equal(models.length, plan.places.filter((p) => !p.open).length);
  for (const m of models) {
    const r = m.pl.rect, f = m.pl.facing, out = { W: r[0], N: r[1], E: r[2], S: r[3] };
    for (const pts of m.meshes) for (const [x, , z] of pts) {
      const past = { W: out.W - x, N: out.N - z, E: x - out.E, S: z - out.S };
      for (const side of ['W', 'N', 'E', 'S']) assert.ok(past[side] <= (side === f ? TOWN.frontReach : EPS), `${m.key} reaches ${past[side].toFixed(2)} m past its ${side} lot line`);
    }
  }
});

test('from the City camera, no building rises over another place', () => {
  // the City view's camera is orthographic, tilted CITY_ART.pitchDeg with no yaw: a point at height y shows where the
  // ground point y / tan(pitch) further north is. Each mesh's shadow on the ground that way must stay off other places.
  const k = 1 / Math.tan((CITY_ART.pitchDeg * Math.PI) / 180);
  for (const m of models) for (const pts of m.meshes) {
    const xs = pts.map((q) => q[0]), zs = pts.map((q) => q[2] - q[1] * k);
    const seen = [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)];
    for (const o of plan.places) if (o.id !== m.pl.id) assert.ok(!overlap(seen, o.open ? o.rect : o.footprint.rect, EPS), `${m.key} is drawn over ${o.key} in the City view`);
  }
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
