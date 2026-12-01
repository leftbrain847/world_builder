import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, step, applyNudge, die, actAvailable, TICKS_PER_DAY } from '../engine/mold.js';
import { boomtown as lens } from '../lens/boomtown.js';

const run = (st, n) => { for (let i = 0; i < n; i++) step(st, lens); };

test('over two game months people are born, grow up and die, and the city stays a sane size', () => {
  const st = createWorld(lens, 'life');
  run(st, 60 * TICKS_PER_DAY);
  const alive = st.beings.filter((b) => !b.gone).length;
  const births = st.events.filter((e) => e.type === 'birth').length;
  const deaths = st.events.filter((e) => e.type === 'death').length;
  assert.ok(births >= 2, `births ${births}`);
  assert.ok(deaths >= 1, `deaths ${deaths}`);
  assert.ok(alive >= 40 && alive <= st.tuning.life.maxPopulation, `alive ${alive}`);
  JSON.parse(JSON.stringify(st));
});

test('a death leaves an estate to a partner or kin and grief in the people who were close', () => {
  const st = createWorld(lens, 'estate');
  const [a, b] = st.beings;
  const bd = st.bonds[a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`] ?? (st.bonds[a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`] = { trust: 0, grudge: 0, met: 1, kin: 0, romance: 0 });
  bd.couple = true; bd.trust = 0.9;
  a.cash = 77; const before = b.cash;
  die(st, lens, a);
  assert.ok(a.gone);
  assert.equal(b.cash, before + 77);
  assert.ok(b.memories.some((m) => m.kind === 'grief'));
  assert.ok(st.events.some((e) => e.type === 'death' && e.heir === b.id));
});

test('dying while you run them lets go of the hand', () => {
  const st = createWorld(lens, 'handdeath');
  const me = st.beings[2];
  applyNudge(st, lens, { id: 1, t: st.tick, type: 'possess', being: me.id });
  die(st, lens, me);
  assert.equal(st.possessed, null);
});

test('children only talk: no grifts, fights, loans or courting with or by a child', () => {
  const st = createWorld(lens, 'kids');
  const [a, kid] = st.beings;
  kid.age = 9;
  for (const k of ['swindle', 'fight', 'loan', 'court', 'tip']) assert.equal(actAvailable(st, a, kid, k), false, k);
  assert.equal(actAvailable(st, a, kid, 'chat'), true);
});

test('newborns inherit a head start in their parents\' best skills and are family to them', () => {
  const st = createWorld(lens, 'heir');
  const [a, b] = st.beings.filter((x) => x.age >= 20 && x.age <= 42);
  const k = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`;
  st.bonds[k] = { trust: 0.9, grudge: 0, met: 5, kin: 0, romance: 1, couple: true };
  st.tuning.life.birthChancePerDay = 1;
  const n0 = st.beings.length;
  run(st, TICKS_PER_DAY);
  const kid = st.beings.slice(n0).find((x) => x.parents?.includes(a.id));
  assert.ok(kid, 'no child born');
  assert.equal(kid.age, 0);
  const best = Object.entries(a.skills).sort((x, y) => y[1].xp - x[1].xp)[0][0];
  assert.ok(kid.skills[best].level >= 2);
  assert.ok(st.events.some((e) => e.type === 'birth'));
});

test('dynasty trophies: an heir is born to someone you ran, then you run the heir', () => {
  const st = createWorld(lens, 'dyn');
  const [a, b] = st.beings.filter((x) => x.age >= 20 && x.age <= 42);
  applyNudge(st, lens, { id: 1, t: st.tick, type: 'possess', being: a.id });
  const k = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`;
  st.bonds[k] = { trust: 0.9, grudge: 0, met: 5, kin: 0, romance: 1, couple: true };
  st.tuning.life.birthChancePerDay = 1;
  run(st, TICKS_PER_DAY + 6);
  const kid = st.beings.find((x) => x.parents?.includes(a.id));
  assert.ok(kid);
  assert.ok(st.meta.milestones.heir_born);
  applyNudge(st, lens, { id: 2, t: st.tick, type: 'possess', being: kid.id });
  run(st, 7);
  assert.ok(st.meta.milestones.dynasty);
});
