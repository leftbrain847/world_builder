import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, step, applyNudge, runTo, fingerprint } from '../engine/mold.js';
import { boomtown as lens } from '../lens/boomtown.js';

const fresh = (seed = 'wish') => createWorld(lens, seed);
const unique = (st) => st.beings.filter((b) => st.beings.filter((o) => o.name.split(' ')[0] === b.name.split(' ')[0]).length === 1);

test('the reader understands the core kinds of wish', () => {
  const st = fresh();
  const [a, b] = st.beings;
  const cases = [
    ['Make it rain', 'rain'], ['flood the city', 'rain'], ['a stranger comes to town', 'stranger'],
    ['throw a party at the diner', 'party'], ['jobs for everyone', 'jobs'], ['business booms at the market', 'boom'],
    [`make ${a.name} and ${b.name} meet`, 'meet'], [`make ${a.name} rich`, 'rich'], [`I want people to distrust ${a.name}`, 'doubt'],
    [`make ${a.name} notice me`, 'wake'], [`send ${a.name} to the park`, 'send'],
  ];
  for (const [text, intent] of cases) {
    const r = lens.readWish(st, text);
    assert.ok(r.ok, `${text}: ${r.why}`);
    assert.equal(r.intent, intent, text);
    assert.ok(r.steps.length >= 1 && r.readAs);
  }
});

test('first names work when they are unique; missing pieces get a useful question', () => {
  const st = fresh();
  const u = unique(st)[0];
  const r = lens.readWish(st, `make ${u.name.split(' ')[0]} rich`);
  assert.ok(r.ok && r.steps[0].being === u.id);
  assert.match(lens.readWish(st, 'burn it down').why, /Where/);
  assert.match(lens.readWish(st, 'make them rich').why, /Who/);
  assert.match(lens.readWish(st, `make ${u.name} meet`).why, /two people/);
  const no = lens.readWish(st, 'turn everyone into frogs');
  assert.equal(no.ok, false);
  assert.ok(no.suggestions.length > 0);
});

test('a party gathers a crowd in one place and they get to know each other', () => {
  const st = fresh();
  for (let i = 0; i < 30; i++) step(st, lens);
  const r = lens.readWish(st, 'throw a party at the park');
  const park = st.places.find((p) => p.key === 'park');
  applyNudge(st, lens, { id: 1, t: st.tick, type: 'wish', text: 'throw a party at the park', steps: r.steps });
  const there = st.beings.filter((b) => b.at === park.id).length;
  assert.ok(there >= 10, `only ${there} at the park`);
  assert.ok(st.events.some((e) => e.type === 'gathering'));
  assert.equal(st.meta.appliedNudges.length, 1, 'a wish counts as one touch, however many steps it has');
});

test('wishes replay exactly from their stored steps', () => {
  const start = lens.startHour * 6;
  const st = fresh('wr');
  const a = st.beings[6];
  const wishes = ['make it rain', `make ${a.name} notice me`, 'a stranger comes to town'].map((text, i) => ({ id: i + 1, t: start + 10 + i * 20, type: 'wish', text, steps: lens.readWish(st, text).steps }));
  const x = runTo(lens, 'wr', wishes, start + 200), y = runTo(lens, 'wr', wishes, start + 200);
  assert.equal(fingerprint(x), fingerprint(y));
  assert.ok(x.beings.find((b) => b.id === a.id).oddities >= 1.5);
  assert.ok(x.events.filter((e) => e.type === 'wish').length === 3);
});

test('every suggested example is a wish the city understands', () => {
  for (const seed of ['e1', 'e2', 'e3']) {
    const st = fresh(seed);
    for (const ex of lens.wishExamples(st)) assert.ok(lens.readWish(st, ex).ok, `${seed}: ${ex}`);
  }
});
