// Street furniture keeps off the walking line: nothing stands in a road, lamps and hydrants stand at the kerb, and
// poles, crates, cans and barrels keep to the strips along a sidewalk's edges (TOWN.propStrip), never its middle.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createWorld } from '../engine/mold.js';
import { boomtown as lens } from '../lens/boomtown.js';
import { makePlan, TOWN } from '../web/town_plan.js';
import { townLayout } from './_town_models.mjs';

const src = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
const m = /const STREETS = \{ x: \[([^\]]*)\], y: \[([^\]]*)\] \}/.exec(src);
const num = (s) => s.split(',').map(Number);
const world = createWorld(lens, 'props');
const plan = makePlan(world, { streetsX: num(m[1]), streetsY: num(m[2]) });
const T = await townLayout(world, plan);
const inside = (r, x, z) => x > r[0] && x < r[2] && z > r[1] && z < r[3];
const KERB = ['street_lamp_01', 'fire_hydrant']; // these stand at the kerb; everything else may also stand by the wall
const items = [...Object.entries(T.props).flatMap(([k, v]) => v.map((q) => ({ k, x: q[0], z: q[1] }))), ...T.poles.map((q) => ({ k: 'pole', x: q[0], z: q[1] }))];

test('the town has its street furniture', () => {
  assert.ok(T.props.street_lamp_01?.length > 10 && T.poles.length > 4 && T.props.fire_hydrant?.length > 0);
});

test('no lamp, pole, hydrant or crate stands in a road', () => {
  for (const it of items) assert.ok(!plan.roads.some((r) => inside(r, it.x, it.z)), `${it.k} in a road at ${it.x.toFixed(1)}, ${it.z.toFixed(1)}`);
});

test('on a sidewalk, furniture keeps to the edge strips: lamps and hydrants at the kerb, the rest at either edge', () => {
  const S = TOWN.propStrip;
  let checked = 0;
  for (const it of items) {
    const on = plan.sidewalks.filter((q) => inside(q, it.x, it.z)); if (!on.length) continue; // on a building's apron or open ground
    checked++;
    // where two sidewalks meet at a corner, standing right by either one's edge is fine
    const why = on.map((s) => {
      const alongX = s[2] - s[0] > s[3] - s[1];
      const lo = alongX ? it.z - s[1] : it.x - s[0], hi = alongX ? s[3] - it.z : s[2] - it.x; // distance to each long edge
      const kerbLo = plan.roads.some((r) => (alongX ? Math.abs(r[3] - s[1]) < 0.01 : Math.abs(r[2] - s[0]) < 0.01)); // the edge a road runs along
      const d = KERB.includes(it.k) ? (kerbLo ? lo : hi) : Math.min(lo, hi);
      return { ok: d <= S, d };
    });
    assert.ok(why.some((w) => w.ok), `${it.k} stands in the walking line, ${why.map((w) => w.d.toFixed(2)).join(' / ')} m from ${KERB.includes(it.k) ? 'the kerb' : 'an edge'}, at ${it.x.toFixed(1)}, ${it.z.toFixed(1)}`);
  }
  assert.ok(checked > 20, 'hardly anything was on a sidewalk: the check is not looking');
});
