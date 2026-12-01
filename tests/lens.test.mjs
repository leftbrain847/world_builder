import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('the engine stays lens-agnostic', () => {
  const src = readFileSync(new URL('../engine/mold.js', import.meta.url), 'utf8') + readFileSync(new URL('../engine/skills.js', import.meta.url), 'utf8') + readFileSync(new URL('../engine/life.js', import.meta.url), 'utf8');
  for (const word of ['Boomtown', 'speakeasy', 'Ironworks', 'Clarion', '1924']) assert.ok(!src.includes(word), `engine mentions ${word}`);
});

test('no Math.random or wall-clock time in engine or lens', () => {
  for (const f of ['../engine/mold.js', '../engine/skills.js', '../engine/life.js', '../lens/boomtown_moments.js', '../lens/boomtown.js', '../lens/boomtown_skills.js']) {
    const src = readFileSync(new URL(f, import.meta.url), 'utf8');
    assert.ok(!/Math\.random|Date\.now|new Date\(/.test(src), `${f} uses non-seeded randomness or time`);
  }
});

test('no external fonts', () => {
  const src = readFileSync(new URL('../src/client/styles.css', import.meta.url), 'utf8') + readFileSync(new URL('../src/client/markup.ts', import.meta.url), 'utf8');
  assert.ok(!/fonts\.googleapis|@font-face|fonts\.gstatic/.test(src));
});

test('gentle tone: no grifts, fights, raids, smuggling or blackmail anywhere in a long run', async () => {
  const { createWorld, step, TICKS_PER_DAY } = await import('../engine/mold.js');
  const { boomtown } = await import('../lens/boomtown.js');
  assert.equal(boomtown.tone.crime, false);
  const st = createWorld(boomtown, 'gentle');
  for (let i = 0; i < 20 * TICKS_PER_DAY; i++) step(st, boomtown);
  const bad = st.events.filter((e) => ['swindle_caught', 'fight', 'raid', 'shipment', 'smuggle', 'arrest', 'bribe'].includes(e.type));
  assert.deepEqual(bad.map((e) => e.type), []);
  assert.ok(!boomtown.moments.some((m) => ['crate_job', 'secret'].includes(m.kind)));
  assert.ok(boomtown.ambitions.some((a) => a.id === 'family') && !boomtown.ambitions.some((a) => a.id === 'kingpin'));
  assert.equal(boomtown.skills.find((s) => s.id === 'cunning').name, 'Wits');
});

test('gentle tone leaves no theft option and no fight wording', async () => {
  const { boomtown } = await import('../lens/boomtown.js');
  const { createWorld, api } = await import('../engine/mold.js');
  const st = createWorld(boomtown, 'gentle2');
  const b = st.beings[0];
  const wallet = boomtown.moments.find((m) => m.kind === 'wallet').make(st, api, b);
  assert.ok(!wallet.options.some((o) => o.id === 'keep'));
  const foe = st.beings[1]; api.bond(st, b.id, foe.id).grudge = 1;
  const q = boomtown.quests.find((x) => x.kind === 'rival').make(st, api, b);
  assert.ok(q && !/fight/.test(q.text), q?.text);
});
