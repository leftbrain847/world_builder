import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, runTo, fingerprint, TICKS_PER_DAY } from '../engine/mold.js';
import { boomtown } from '../lens/boomtown.js';

const start = boomtown.startHour * 6;
const w0 = createWorld(boomtown, 'seed-1');
const P = (key) => w0.places.find((p) => p.key === key).id;
const B = (i) => w0.beings[i].id;
const nudges = [
  { id: 1, t: start + 10, type: 'move', being: B(5), place: P('backroom') },
  { id: 2, t: start + 30, type: 'fortune', being: B(12), amount: 60 },
  { id: 3, t: start + 60, type: 'rumor', being: B(20), claim: 'bad' },
  { id: 4, t: start + 90, type: 'luck', place: P('market'), kind: 'fire' },
  { id: 5, t: start + 120, type: 'move', being: B(33), place: P('jazz') },
];

test('a fresh world has 50+ people across real places', () => {
  const st = createWorld(boomtown, 'seed-1');
  assert.ok(st.beings.length >= 50, `only ${st.beings.length}`);
  assert.ok(st.places.length >= 15);
  JSON.parse(JSON.stringify(st)); // the whole world is serialisable
});

test('same seed and same nudges give the same history', () => {
  const a = runTo(boomtown, 'seed-1', nudges, start + 2 * TICKS_PER_DAY);
  const b = runTo(boomtown, 'seed-1', nudges, start + 2 * TICKS_PER_DAY);
  assert.equal(fingerprint(a), fingerprint(b));
  assert.equal(a.events.length, b.events.length);
});

test('removing one earlier nudge changes history, and the replay is itself reproducible', () => {
  const full = runTo(boomtown, 'seed-1', nudges, start + 2 * TICKS_PER_DAY);
  const without3 = nudges.map((n) => (n.id === 3 ? { ...n, removed: true } : n));
  const r1 = runTo(boomtown, 'seed-1', without3, start + 2 * TICKS_PER_DAY);
  const r2 = runTo(boomtown, 'seed-1', without3, start + 2 * TICKS_PER_DAY);
  assert.notEqual(fingerprint(full), fingerprint(r1));
  assert.equal(fingerprint(r1), fingerprint(r2));
  // later nudges still happen in the replay
  assert.ok(r1.meta.appliedNudges.includes(4) && r1.meta.appliedNudges.includes(5));
  assert.ok(!r1.meta.appliedNudges.includes(3));
});

test('replaying from a checkpoint matches replaying from the start', () => {
  const mid = runTo(boomtown, 'seed-1', nudges, start + 70);
  const fromMid = runTo(boomtown, 'seed-1', nudges, start + 200, undefined, mid);
  const fromZero = runTo(boomtown, 'seed-1', nudges, start + 200);
  assert.equal(fingerprint(fromMid), fingerprint(fromZero));
});

test('five-minute surprise: a fresh world produces big drama in its first 300 ticks', () => {
  for (const seed of ['s1', 's2', 's3', 's4', 's5']) {
    const st = runTo(boomtown, seed, [], start + 300);
    const big = st.events.filter((e) => e.weight >= 3);
    assert.ok(big.length >= 2, `seed ${seed} had ${big.length} big events`);
  }
});

test('the hand is misread: a moved villager forms a belief about it', () => {
  const st = runTo(boomtown, 'seed-1', nudges.slice(0, 1), start + 12);
  const b = st.beings.find((x) => x.id === B(5));
  assert.ok(Object.keys(b.beliefs).length > 0);
  assert.ok(b.oddities >= 1);
  assert.ok(b.memories.some((m) => m.kind === 'oddity'));
});

test('leaders emerge: a mayor is elected without being scripted', () => {
  const st = runTo(boomtown, 'seed-1', [], start + 5 * TICKS_PER_DAY);
  assert.ok(st.roles.mayor);
  assert.ok(st.events.some((e) => e.type === 'election'));
});

test('a rewind ripple is felt by the more awake', () => {
  const st = runTo(boomtown, 'seed-1', [{ id: 9, t: start + 5, type: 'ripple' }], start + 6);
  assert.equal(st.meta.ripples, 1);
  assert.ok(st.events.some((e) => e.type === 'ripple'));
});

test('repeated touches can grow a movement', () => {
  const ns = [];
  let id = 100;
  const st0 = createWorld(boomtown, 'seed-1');
  const pious = st0.beings.filter((b) => b.traits.piety > 0.62).slice(0, 6);
  const church = st0.places.find((p) => p.key === 'church').id;
  for (let k = 0; k < 3; k++) for (const b of pious) ns.push({ id: id++, t: start + 5 + k * 40, type: 'move', being: b.id, place: church });
  const st = runTo(boomtown, 'seed-1', ns, start + 2 * TICKS_PER_DAY);
  assert.ok(st.movements.length >= 1, 'no movement formed');
});
