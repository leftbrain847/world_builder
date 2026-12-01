import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, step, applyNudge, runTo, fingerprint, momentOdds, api, TICKS_PER_DAY } from '../engine/mold.js';
import { boomtown as lens } from '../lens/boomtown.js';

let nid = 5000;
const nudge = (st, n) => { n.id = nid++; n.t = st.tick; applyNudge(st, lens, n); return n; };
const run = (st, n) => { for (let i = 0; i < n; i++) step(st, lens); };

function possessSomeoneSettled(seed) {
  const st = createWorld(lens, seed);
  run(st, 30);
  const me = st.beings.find((b) => b.at != null && b.at === b.goal && b.jailedUntil <= st.tick);
  nudge(st, { type: 'possess', being: me.id });
  return { st, me };
}

test('a moment arrives soon after you take someone over, and choosing resolves it', () => {
  const { st, me } = possessSomeoneSettled('m1');
  let guard = 0;
  while (!st.moment && guard++ < 200) step(st, lens);
  assert.ok(st.moment, 'no moment in 200 ticks');
  assert.ok(st.moment.options.length >= 2 && st.moment.text);
  const opt = st.moment.options[0].id;
  const ev0 = st.events.length;
  nudge(st, { type: 'choose', option: opt });
  assert.equal(st.moment, null);
  assert.ok(st.events.slice(ev0).some((e) => e.type === 'moment' && e.text));
  assert.ok(st.meta.lastMoment && st.meta.lastMoment.text);
});

test('an unanswered moment passes on its own', () => {
  const { st } = possessSomeoneSettled('m2');
  let guard = 0;
  while (!st.moment && guard++ < 200) step(st, lens);
  run(st, st.tuning.moments.ttl + 2);
  assert.ok(st.events.some((e) => e.type === 'moment_passed'));
});

test('skill makes checks easier', () => {
  const { st, me } = possessSomeoneSettled('m3');
  const check = { skill: 'charisma', base: 0.3 };
  me.skills.charisma.level = 1;
  const low = momentOdds(st, me, check);
  me.skills.charisma.level = 8;
  assert.ok(momentOdds(st, me, check) > low + 0.4);
  assert.ok(momentOdds(st, me, { skill: 'charisma', base: 5 }) <= st.tuning.moments.ceil);
});

test('every moment, every option, success or failure, resolves without breaking the world', () => {
  for (const seed of ['f1', 'f2', 'f3']) {
    const base = createWorld(lens, seed);
    run(base, 40);
    for (const def of lens.moments) {
      // find someone the moment applies to, or force a likely spot
      for (const b of base.beings) {
        if (b.at == null) continue;
        base.possessed = b.id;
        if (!def.when(base, api, b)) continue;
        const made = def.make(base, api, b);
        if (!made) continue;
        for (const o of made.options) for (const ok of [true, false]) {
          const st = structuredClone(base);
          const me = st.beings.find((x) => x.id === b.id);
          const res = def.resolve(st, api, me, { ...made, being: me.id }, o.id, ok);
          assert.ok(res && typeof res.text === 'string' && res.text.length > 5, `${def.kind}/${o.id}/${ok}`);
          run(st, 3);
          JSON.parse(JSON.stringify(st));
        }
        break;
      }
      base.possessed = null;
    }
  }
});

test('moments replay exactly: same choices, same city', () => {
  const start = lens.startHour * 6;
  const w0 = createWorld(lens, 'rm');
  const me = w0.beings[12].id;
  const ns = [{ id: 1, t: start + 2, type: 'possess', being: me }];
  // find when the first moment lands, answer it with the first option
  const probe = runTo(lens, 'rm', ns, start + 200);
  const t = probe.events.find((e) => e.type === 'moment_passed')?.t;
  assert.ok(t, 'expected a moment to come and go');
  const shown = runTo(lens, 'rm', ns, t - probe.tuning.moments.ttl);
  assert.ok(shown.moment);
  ns.push({ id: 2, t: shown.tick, type: 'choose', option: shown.moment.options[0].id });
  const a = runTo(lens, 'rm', ns, start + 260), b = runTo(lens, 'rm', ns, start + 260);
  assert.equal(fingerprint(a), fingerprint(b));
  assert.ok(a.events.some((e) => e.type === 'moment'));
});

test('a week in review lands in the paper every seven days', () => {
  const st = createWorld(lens, 'wk');
  run(st, 7 * TICKS_PER_DAY + 10);
  assert.ok(st.events.some((e) => e.type === 'week' && /WEEK 1/.test(e.text)));
});
