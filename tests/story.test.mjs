import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, step, TICKS_PER_DAY } from '../engine/mold.js';
import { boomtown as lens } from '../lens/boomtown.js';

const run = (st, days) => { for (let i = 0; i < days * TICKS_PER_DAY; i++) step(st, lens); };
const city = (() => { const st = createWorld(lens, 'story'); run(st, 150); return st; })();

test('lives keep their big beats after the event log is trimmed', () => {
  const oldest = city.events[0].t;
  assert.ok(city.beings.some((b) => b.life.some((n) => n.t < oldest)), 'some life beat should predate the trimmed log');
});

test('each life is capped but keeps how it began', () => {
  const T = city.tuning.story;
  for (const b of city.beings) assert.ok(b.life.length <= T.cap);
  const kid = city.beings.find((b) => b.parents?.length && b.life.length);
  assert.ok(kid, 'someone was born in 150 days');
  assert.equal(kid.life[0].type, 'birth');
  assert.match(lens.lifeStory(city, kid).chapters[0].text, /^Born to /);
});

test('the story is told from their side: winners are elected, losers ran', () => {
  const ran = city.beings.filter((b) => b.life.some((n) => n.type === 'election'));
  assert.ok(ran.length >= 2);
  for (const b of ran) {
    const s = lens.lifeStory(city, b);
    const won = b.life.some((n) => n.type === 'election' && n.winner === b.id);
    const lost = b.life.some((n) => n.type === 'election' && n.winner !== b.id);
    if (won) assert.ok(s.chapters.some((c) => /Elected mayor|Held City Hall/.test(c.text)), b.name);
    if (lost) assert.ok(s.chapters.some((c) => /^Ran for mayor; .+ won\.$/.test(c.text)), b.name);
    assert.ok(!s.chapters.some((c) => /race is on/.test(c.text)), 'announcements are dropped');
  }
});

test('repeated beats fold into one line', () => {
  for (const b of city.beings) {
    const ch = lens.lifeStory(city, b).chapters;
    for (let i = 1; i < ch.length; i++) assert.notEqual(ch[i].text, ch[i - 1].text);
  }
});

test('the dead get a span of years; the copy text has every chapter', () => {
  const dead = city.beings.find((b) => b.gone && b.life.length >= 2);
  assert.ok(dead);
  const s = lens.lifeStory(city, dead);
  assert.match(s.title, /, \d{4}–\d{4}$/);
  assert.equal(s.text.split('\n').length, 3 + s.chapters.length);
  assert.match(s.chapters[s.chapters.length - 1].text, /^Died at \d+\.$/);
});

test('same seed, same lives; survives a save', () => {
  const a = createWorld(lens, 'twice'), b = createWorld(lens, 'twice');
  run(a, 30); run(b, 30);
  const c = JSON.parse(JSON.stringify(b));
  for (let i = 0; i < a.beings.length; i++) assert.equal(lens.lifeStory(a, a.beings[i]).text, lens.lifeStory(c, c.beings[i]).text);
});

test('taking someone over goes into their story', async () => {
  const { applyNudge } = await import('../engine/mold.js');
  const st = createWorld(lens, 'hand');
  run(st, 2);
  const me = st.beings[6];
  applyNudge(st, lens, { id: 1, t: st.tick, type: 'possess', being: me.id });
  assert.ok(lens.lifeStory(st, me).chapters.some((c) => c.text === 'You took them over for a while.'));
});

test('debts and estates read from the right side', () => {
  const st = createWorld(lens, 'sides');
  const [a, b] = st.beings;
  a.life = [{ t: 0, id: 1, type: 'forgiven', age: 30, w: 2, lead: true, with: [b.id] }];
  b.life = [{ t: 0, id: 1, type: 'forgiven', age: 30, w: 2, lead: false, with: [a.id] }, { t: 1, id: 2, type: 'death', age: 30, w: 2.5, lead: false, with: [a.id], estate: 0 }];
  assert.equal(lens.lifeStory(st, a).chapters[0].text, `Forgave ${b.name} a debt.`);
  assert.equal(lens.lifeStory(st, b).chapters[0].text, `Was let off a debt by ${a.name}.`);
  assert.equal(lens.lifeStory(st, b).chapters[1].text, `Said goodbye to ${a.name}.`);
});

test('life notes stay small: retold beats carry no copy of the headline', () => {
  const T = city.tuning.story;
  for (const b of city.beings) for (const n of b.life) {
    assert.ok(!T.skip.includes(n.type), n.type);
    if (T.retold.includes(n.type)) assert.equal(n.text, undefined);
  }
});
