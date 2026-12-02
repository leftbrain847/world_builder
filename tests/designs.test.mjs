// Character designs are looks only: a 'design' nudge stores a being's design in st.designs and nothing in the sim reads
// it. Same seed + the same other nudges, with or without design nudges among them, gives an identical history (every
// being, event, bond, belief and the random stream), and the design replays from the save.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, runTo, fingerprint, TICKS_PER_DAY } from '../engine/mold.js';
import { boomtown } from '../lens/boomtown.js';

const DAYS = 4, SEED = 'designs-1';
const strip = (st) => { const { designs, meta, ...rest } = structuredClone(st); return rest; };

test('design nudges never change the sim: identical history with and without them', () => {
  const w0 = createWorld(boomtown, SEED), T = w0.tick; // the world starts mid-morning; nudges before then are never applied
  const [, p2, p3, p4] = w0.beings.map((b) => b.id), place = w0.places[3].id;
  const plain = [
    { id: 1, t: T + 30, type: 'fortune', being: p3, amount: 80 },
    { id: 2, t: T + 70, type: 'rumor', being: p4, good: true },
    { id: 3, t: T + TICKS_PER_DAY + 10, type: 'move', being: p2, place },
  ];
  const spec = { kind: 'character', version: 2, base: 'amos', values: { height: 2.5, b_head: 1.8, ear_elf: 2 }, colors: { skin: '#3a6fd8' }, choices: { hat: 'none' } };
  const designs = [
    { id: 10, t: T + 5, type: 'design', being: p3, spec },
    { id: 11, t: T + 31, type: 'design', being: p4, spec: { ...spec, values: { weight: -2 } } },
    { id: 12, t: T + TICKS_PER_DAY * 2, type: 'design', being: p4, spec: null }, // back to their own look
    { id: 13, t: T + 40, type: 'design', being: 99999, spec }, // nobody: a miss, quietly
  ];
  const end = T + TICKS_PER_DAY * DAYS;
  const a = runTo(boomtown, SEED, plain, end), b = runTo(boomtown, SEED, [...plain, ...designs], end);
  assert.equal(fingerprint(a), fingerprint(b));
  assert.deepEqual(strip(a), strip(b));
  assert.deepEqual(Object.keys(b.designs), [String(p3)]);
  assert.equal(b.designs[p3].values.height, 2.5);
  assert.deepEqual(a.designs, {});
  // the design is a copy: changing the nudge afterwards can't reach into the world
  designs[0].spec.values.height = -1; assert.equal(b.designs[p3].values.height, 2.5);
  // and it replays: the same nudges give the same designs
  const c = runTo(boomtown, SEED, [...plain, ...designs.map((d) => (d.id === 10 ? { ...d, spec: { ...spec, values: { height: 2.5, b_head: 1.8, ear_elf: 2 } } } : d))], end);
  assert.deepEqual(c.designs, b.designs);
});
