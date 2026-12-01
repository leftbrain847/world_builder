import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, step, fingerprint, bond, TICKS_PER_DAY } from '../engine/mold.js';
import { boomtown as lens } from '../lens/boomtown.js';

const run = (st, days) => { for (let i = 0; i < days * TICKS_PER_DAY; i++) step(st, lens); };

test('the event log stays under its cap and ids keep rising', () => {
  const st = createWorld(lens, 'cap', { tidy: { eventMax: 300, eventTrim: 100 } });
  run(st, 12);
  assert.ok(st.events.length <= 300, String(st.events.length));
  assert.ok(st.eventSeq > 300);
  for (let i = 1; i < st.events.length; i++) assert.ok(st.events[i].id > st.events[i - 1].id);
});

test('a week after a death the city settles: story, kin and a few vivid memories stay', () => {
  const st = createWorld(lens, 'settle', { tidy: { settleDays: 1 } });
  run(st, 10);
  const old = [...st.beings].filter((b) => !b.gone).sort((x, y) => y.memories.length - x.memories.length || x.id - y.id)[0];
  assert.ok(old.memories.length > st.tuning.tidy.deadMemories, String(old.memories.length));
  // a gentle, deterministic passing for the test: the same fields the life step sets
  old.gone = true; old.died = st.tick; old.at = null;
  const vivid = Math.max(...old.memories.map((m) => Math.abs(m.valence ?? 0)));
  // give them a spouse too, so we can check the widow keeps the tie
  const spouse = st.beings.find((b) => !b.gone && b.id !== old.id && b.age > 18);
  const sk = [old.id, spouse.id].sort((x, y) => x - y).join('|');
  Object.assign(bond(st, old.id, spouse.id), { couple: true, romance: 1, met: 1 });
  const kin = Object.keys(st.bonds).filter((k) => k.split('|').map(Number).includes(old.id) && (st.bonds[k].kin || st.bonds[k].couple));
  const lifeBefore = old.life.length;
  run(st, 2);
  assert.ok(old.settled);
  assert.ok(old.memories.length <= st.tuning.tidy.deadMemories);
  assert.equal(Math.max(...old.memories.map((m) => Math.abs(m.valence ?? 0))), vivid, 'the most vivid memory survives');
  for (let i = 1; i < old.memories.length; i++) assert.ok(old.memories[i].t >= old.memories[i - 1].t, 'kept in order');
  assert.deepEqual(old.beliefs, {});
  assert.equal(old.life.length, lifeBefore, 'their life story is untouched');
  const left = Object.keys(st.bonds).filter((k) => k.split('|').map(Number).includes(old.id));
  assert.deepEqual(left.sort(), kin.sort(), 'only family and spouse ties remain');
  assert.ok(st.bonds[sk]?.couple, 'the widow still has their spouse');
});

test('tidying is part of history: same seed, same city', () => {
  const a = createWorld(lens, 'tidy-det', { tidy: { settleDays: 1 } }), b = createWorld(lens, 'tidy-det', { tidy: { settleDays: 1 } });
  run(a, 20); run(b, 20);
  assert.equal(fingerprint(a), fingerprint(b));
  assert.equal(JSON.stringify(a.bonds), JSON.stringify(b.bonds));
});

test('the bond index never changes history: a save and reload mid-run lands on the same city', async () => {
  const { die } = await import('../engine/mold.js');
  const a = createWorld(lens, 'idx', { tidy: { settleDays: 1 } });
  run(a, 3);
  for (const x of a.beings.filter((b) => !b.gone).slice(0, 4)) die(a, lens, x); // early deaths, so tidy drops bonds
  run(a, 3);
  const dead = a.beings.find((b) => b.gone && b.settled), live = a.beings.find((b) => !b.gone);
  bond(a, dead.id, live.id).met = 1; // a re-added key goes to the end of st.bonds
  run(a, 2);
  const b = JSON.parse(JSON.stringify(a)); // a fresh object: its index is rebuilt from the saved bonds
  const c = structuredClone(a);
  for (const x of a.beings.filter((q) => !q.gone).slice(0, 2)) { die(a, lens, x); die(b, lens, b.beings.find((q) => q.id === x.id)); die(c, lens, c.beings.find((q) => q.id === x.id)); }
  run(a, 25); run(b, 25); run(c, 25);
  assert.equal(fingerprint(a), fingerprint(c));
  assert.equal(fingerprint(a), fingerprint(b));
  assert.equal(JSON.stringify(a.bonds), JSON.stringify(b.bonds));
});
