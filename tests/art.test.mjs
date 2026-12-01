import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ART, darkness, windowsFor, litWindows, isRaining } from '../web/art.js';
import { createWorld, step, applyNudge, TICKS_PER_DAY } from '../engine/mold.js';
import { boomtown as lens } from '../lens/boomtown.js';

test('the sky darkens smoothly through dusk and lightens through dawn', () => {
  assert.equal(darkness(12), 0);
  assert.equal(darkness(23), ART.night.max);
  assert.equal(darkness(2), ART.night.max);
  let prev = 0;
  for (let h = 18; h <= 20; h += 0.25) { const d = darkness(h); assert.ok(d >= prev - 1e-9); prev = d; }
  for (let h = 5; h <= 7; h += 0.25) { const d = darkness(h); assert.ok(d <= prev + 1e-9); prev = d; }
  for (let h = 0; h < 24; h += 0.1) { const d = darkness(h); assert.ok(d >= 0 && d <= ART.night.max); }
});

test('buildings have windows inside their walls; open-air places have none', () => {
  const st = createWorld(lens, 'art');
  for (const p of st.places) {
    const ws = windowsFor(p);
    if (ART.noWindows.includes(p.key)) { assert.equal(ws.length, 0, p.key); continue; }
    for (const w of ws) assert.ok(w.x > p.x && w.x < p.x + p.w && w.y > p.y && w.y < p.y + p.h, `${p.key} window outside`);
  }
  assert.ok(st.places.filter((p) => windowsFor(p).length).length >= 10);
});

test('lights: none by day or in an empty building, more with more people, same windows every night', () => {
  const st = createWorld(lens, 'art');
  const p = st.places.find((x) => windowsFor(x).length >= 6);
  assert.equal(litWindows(p, 5, 0).length, 0);
  assert.equal(litWindows(p, 0, 0.3).length, 0);
  const few = litWindows(p, 1, 0.3), many = litWindows(p, 30, 0.3);
  assert.ok(few.length >= 1 && many.length > few.length);
  assert.deepEqual(litWindows(p, 1, 0.3), few);
  for (const w of few) assert.ok(many.some((m) => m.x === w.x && m.y === w.y), 'more people only adds lamps');
});

test('wishing for rain makes it rain on the map until the river settles', () => {
  const st = createWorld(lens, 'rain');
  for (let i = 0; i < TICKS_PER_DAY / 2; i++) step(st, lens);
  assert.equal(isRaining(st.land), false);
  const w = lens.readWish(st, 'Make it rain');
  assert.ok(w.ok);
  applyNudge(st, lens, { id: 1, t: st.tick, type: 'wish', text: 'Make it rain', readAs: w.readAs, intent: w.intent, steps: w.steps });
  for (let i = 0; i < 6; i++) step(st, lens);
  assert.equal(isRaining(st.land), true);
  for (let i = 0; i < 6 * TICKS_PER_DAY; i++) step(st, lens);
  assert.equal(isRaining(st.land), false, 'the rain should stop once the water goes down');
});

test('no lamps in a flooded, shut or burning building', () => {
  const st = createWorld(lens, 'art');
  const p = st.places.find((x) => windowsFor(x).length >= 6);
  for (const k of [{ flooded: true }, { closed: true }, { burning: 3 }]) assert.equal(litWindows({ ...p, ...k }, 10, 0.3).length, 0, JSON.stringify(k));
});
