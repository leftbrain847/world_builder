import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, step, bond, TICKS_PER_DAY } from '../engine/mold.js';
import { boomtown as lens } from '../lens/boomtown.js';

const run = (st, days) => { for (let i = 0; i < days * TICKS_PER_DAY; i++) step(st, lens); };
function busyCouple(seed) {
  const st = createWorld(lens, seed);
  const [a, b] = st.beings.filter((x) => x.age >= 22 && x.age <= 30);
  Object.assign(bond(st, a.id, b.id), { couple: true, romance: 1, trust: 0.9, met: 5 });
  st.tuning.life.birthChancePerDay = 1;
  return { st, a, b };
}

test('brothers and sisters never share a name', () => {
  const { st, a } = busyCouple('names');
  run(st, 12);
  const kids = (a.children ?? []).map((id) => st.beings.find((x) => x.id === id));
  assert.ok(kids.length >= 8, String(kids.length));
  assert.equal(new Set(kids.map((k) => k.name)).size, kids.length, kids.map((k) => k.name).join(', '));
  const living = st.beings.filter((x) => !x.gone).map((x) => x.name);
  assert.equal(new Set(living).size, living.length, 'no two living people share a full name');
});

test('coming of age means finding work: a parent\'s trade if there is room, else any opening, else drifting', () => {
  const { st, a, b } = busyCouple('work');
  run(st, 1);
  st.tuning.life.birthChancePerDay = 0;
  const kid = st.beings.find((x) => x.parents?.includes(a.id));
  // make room in the first parent's trade
  const trade = a.job;
  const others = st.beings.filter((x) => x.job === trade && x !== a && x !== b);
  for (const o of others) { o.job = 'drifter'; o.work = null; } // hiring can over-fill a trade, so clear it to be sure there is room
  kid.age = st.tuning.life.adultAge - 1;
  run(st, st.tuning.life.daysPerYear + 1);
  assert.equal(kid.age >= st.tuning.life.adultAge, true);
  assert.ok(kid.job, 'everyone who comes of age has a job, even if it is looking for one');
  assert.ok(a.work != null || b.work != null, 'the test needs a working parent');
  { assert.ok([a.job, b.job].includes(kid.job), `${kid.name} (${kid.job}) should follow a parent (${a.job}/${b.job})`); assert.ok(kid.work != null); }
});

test('the city keeps its workforce across generations', () => {
  const st = createWorld(lens, 'workforce');
  run(st, 240);
  const grown = st.beings.filter((x) => x.parents && !x.gone && x.age >= st.tuning.life.adultAge);
  assert.ok(grown.length >= 3, `only ${grown.length} grew up`);
  const working = grown.filter((x) => x.work != null).length;
  assert.ok(working / grown.length >= 0.5, `${working}/${grown.length} of the grown-up children work`);
});

test('family never pairs off: siblings, parents, grandparents and cousins cannot couple', async () => {
  const { canCouple } = await import('../engine/mold.js');
  const st = createWorld(lens, 'kin');
  const adults = st.beings.filter((x) => x.age >= 30).slice(0, 10);
  const [g, p1, p2, c1, c2, cousin, stranger] = adults;
  for (const x of [g, p1, p2, c1, c2, cousin, stranger]) for (const y of [g, p1, p2, c1, c2, cousin, stranger]) if (x !== y) { const bd = bond(st, x.id, y.id); bd.couple = false; }
  p1.parents = [g.id]; p2.parents = [g.id]; c1.parents = [p1.id]; c2.parents = [p1.id]; cousin.parents = [p2.id];
  for (const [x, y, why] of [[p1, p2, 'siblings'], [g, p1, 'parent'], [g, c1, 'grandparent'], [c1, c2, 'siblings'], [c1, cousin, 'cousins'], [p2, c1, 'aunt']]) assert.equal(canCouple(st, x, y), false, why);
  assert.equal(canCouple(st, c1, stranger), true, 'unrelated adults may');
  const kid = st.beings.find((x) => x.age < st.tuning.couples.minAge);
  if (kid) assert.equal(canCouple(st, kid, stranger), false, 'children never');
  Object.assign(bond(st, stranger.id, adults[8].id), { couple: true });
  assert.equal(canCouple(st, c1, stranger), false, 'someone already spoken for');
  adults[8].gone = true; adults[8].died = st.tick;
  assert.equal(canCouple(st, c1, stranger), true, 'a widow may marry again');
});

test('over a long run, no couple is family and nobody has two partners', async () => {
  const { canCouple } = await import('../engine/mold.js');
  const st = createWorld(lens, 'longkin');
  run(st, 260);
  const couples = Object.entries(st.bonds).filter(([, v]) => v.couple).map(([k]) => k.split('|').map(Number));
  assert.ok(couples.length >= 5);
  const partners = new Map();
  for (const [x, y] of couples) { partners.set(x, (partners.get(x) ?? 0) + 1); partners.set(y, (partners.get(y) ?? 0) + 1); }
  // widows may have a late spouse plus a new one; living people have at most one living partner
  for (const [id] of partners) {
    const b = st.beings.find((q) => q.id === id);
    if (b.gone) continue;
    const living = couples.filter(([x, y]) => x === id || y === id).map(([x, y]) => st.beings.find((q) => q.id === (x === id ? y : x))).filter((o) => !o.gone);
    assert.ok(living.length <= 1, `${b.name} has ${living.length} living partners`);
  }
  for (const [x, y] of couples) {
    const a = st.beings.find((q) => q.id === x), b = st.beings.find((q) => q.id === y);
    const bd = st.bonds[`${Math.min(x, y)}|${Math.max(x, y)}`];
    assert.ok(!bd.kin, `${a.name} and ${b.name} are kin`);
    const shared = (a.parents ?? []).some((p) => (b.parents ?? []).includes(p)) || (a.parents ?? []).includes(b.id) || (b.parents ?? []).includes(a.id);
    assert.ok(!shared, `${a.name} and ${b.name} are family`);
  }
});
