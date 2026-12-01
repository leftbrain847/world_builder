import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, step, applyNudge, runTo, fingerprint, TICKS_PER_DAY } from '../engine/mold.js';
import { boomtown as lens } from '../lens/boomtown.js';

const run = (st, days) => { for (let i = 0; i < days * TICKS_PER_DAY; i++) step(st, lens); };

test('a decade closes on schedule with a chronicle, a title and a fresh set of goals', () => {
  const st = createWorld(lens, 'era1');
  run(st, st.tuning.eras.lengthDays + 1);
  assert.equal(st.eras.length, 1);
  const c = st.eras[0];
  for (const k of ['title', 'births', 'deaths', 'top', 'yours', 'goals', 'stars', 'headlines']) assert.ok(k in c, k);
  assert.equal(c.goals.length, 3);
  assert.ok(c.headlines.length > 0 && typeof c.title === 'string');
  assert.ok(st.events.some((e) => e.type === 'era'));
  assert.equal(st.era.n, 2);
  assert.equal(st.era.goals.length, 3);
});

test('era goals are met by what happens, and count as stars', () => {
  const st = createWorld(lens, 'era2');
  st.era = null;
  step(st, lens); // opens era 1 at the next day boundary check
  run(st, 1);
  st.era.goals = [{ id: 'mayor', done: null }, { id: 'road', done: null }, { id: 'parties', done: null }];
  const me = st.beings[3];
  applyNudge(st, lens, { id: 1, t: st.tick, type: 'possess', being: me.id });
  st.roles.mayor = me.id;
  run(st, 1);
  assert.ok(st.era.goals.find((g) => g.id === 'mayor').done);
  assert.ok(st.events.some((e) => e.type === 'era_goal'));
});

test('different cities get different goal sets; the same city always gets the same', () => {
  const sets = new Set();
  for (const seed of ['g1', 'g2', 'g3', 'g4', 'g5']) { const st = createWorld(lens, seed); run(st, 1); sets.add(st.era.goals.map((g) => g.id).sort().join(',')); }
  assert.ok(sets.size >= 2);
  const a = runTo(lens, 'g1', [], lens.startHour * 6 + 3 * TICKS_PER_DAY), b = runTo(lens, 'g1', [], lens.startHour * 6 + 3 * TICKS_PER_DAY);
  assert.deepEqual(a.era, b.era);
  assert.equal(fingerprint(a), fingerprint(b));
});

test('every era title rule produces a title', () => {
  const base = { births: 0, deaths: 0, elections: [], counts: {} };
  assert.equal(lens.eraTitle(base), 'The Quiet Years');
  assert.equal(lens.eraTitle({ ...base, births: 9 }), 'The Cradle Years');
  assert.equal(lens.eraTitle({ ...base, counts: { gathering: 3 } }), 'The Party Years');
});

test('event ids keep rising after the log is trimmed', () => {
  const st = createWorld(lens, 'ids');
  run(st, 40);
  const ids = st.events.map((e) => e.id);
  for (let i = 1; i < ids.length; i++) assert.ok(ids[i] > ids[i - 1]);
  assert.ok(st.eventSeq >= ids[ids.length - 1]);
});

test('the epilogue headlines are stories, not weekly tallies', () => {
  const st = createWorld(lens, 'heads');
  run(st, st.tuning.eras.lengthDays + 1);
  assert.ok(st.eras.length >= 1);
  for (const h of st.eras[0].headlines) assert.ok(!/IN REVIEW/.test(h), h);
});

test('a lens with no era goals simply has no eras', () => {
  const bare = { ...lens, eraGoals: undefined };
  const st = createWorld(bare, 'bare');
  for (let i = 0; i < 3 * TICKS_PER_DAY; i++) step(st, bare);
  assert.equal(st.era ?? null, null);
});
