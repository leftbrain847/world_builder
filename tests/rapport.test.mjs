// The end of the waking-up journey is a fork decided by rapport with the hand (J, 2026-12-01):
// be good to a trusting, curious person and they become a partner; mistreat them and they turn wary.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, step, applyNudge, fingerprint, beingById, momentOdds, api, TICKS_PER_DAY } from '../engine/mold.js';
import { boomtown as lens } from '../lens/boomtown.js';
import { temperOf } from '../lens/boomtown_rapport.js';
import { arcProbe } from '../tools/arc_probe.mjs';

const TRUSTING = { warmth: 0.85, curiosity: 0.85, nerve: 0.35, ambition: 0.3, piety: 0.3, honesty: 0.6, intuition: 0.5 }; // intuition 0.5: a neutral x1 on rapport
const GUARDED = { warmth: 0.15, curiosity: 0.3, nerve: 0.85, ambition: 0.8, piety: 0.3, honesty: 0.6, intuition: 0.5 };

function world(seed = 'rapport') {
  const st = createWorld(lens, seed);
  const b = st.beings.find((x) => x.age >= 25 && !x.tags.includes('stranger'));
  return { st, b };
}
// a life already lived: enough vivid memories to be Reflecting soon. Steady/Survivor-style perks (stoic) blunt hurt,
// so losses alone are slow to make memories vivid; priming keeps these tests about the fork, not about pacing
const lived = (b) => { b.notable = Math.max(b.notable, 14); };

// a scripted hand: every 36 ticks, one touch in a cycle of fortune, rumor, stir, move
function drive(st, b, good, days, onDay) {
  const food = st.places.filter((p) => p.props.includes('food'));
  const work = st.places.filter((p) => p.props.includes('work') && !p.props.includes('food'));
  let id = 1, round = 0;
  for (let i = 0; i < days * TICKS_PER_DAY; i++) {
    if (st.tick % 36 === 0) {
      const r = round++ % 4;
      const n = r === 0 ? { type: 'fortune', being: b.id, amount: good ? 40 : -25 }
        : r === 1 ? { type: 'rumor', being: b.id, claim: good ? 'good' : 'bad' }
        : r === 2 ? { type: 'stir', being: b.id, amount: 1.5 }
        : { type: 'move', being: b.id, place: (good ? food[0] : work[0]).id };
      applyNudge(st, lens, { id: id++, t: st.tick, ...n });
    }
    step(st, lens);
    if (st.tick % TICKS_PER_DAY === 0) onDay?.(st, b);
    if (b.fork && !onDay) break;
  }
  return b;
}

test('kind touches to a trusting, curious person end in Partnering', () => {
  const { st, b } = world();
  Object.assign(b.traits, TRUSTING);
  drive(st, b, true, 40);
  assert.equal(b.awareness, 4);
  assert.equal(b.fork, 'partner');
  assert.ok(b.rapport >= st.tuning.rapport.partner);
  assert.ok(st.events.some((e) => e.type === 'wake' && e.rung === 4 && e.fork === 'partner'));
});

test('harmful touches to the same person end Wary instead', () => {
  const { st, b } = world();
  Object.assign(b.traits, TRUSTING);
  lived(b);
  drive(st, b, false, 60);
  assert.equal(b.awareness, 4);
  assert.equal(b.fork, 'wary');
  assert.ok(b.rapport <= st.tuning.rapport.wary);
});

test('perks that shrug off the hand do not force the wary ending on their own', () => {
  const { st, b } = world();
  Object.assign(b.traits, TRUSTING);
  b.mods.resistHand = 0.6; // Unmovable
  drive(st, b, true, 40);
  assert.equal(b.fork, 'partner');
});

test('temperament changes how fast rapport moves', () => {
  const touch = (traits, amount) => {
    const { st, b } = world();
    Object.assign(b.traits, traits);
    applyNudge(st, lens, { id: 1, t: st.tick, type: 'fortune', being: b.id, amount });
    return b.rapport;
  };
  const warmGood = touch(TRUSTING, 40), guardedGood = touch(GUARDED, 40);
  const warmBad = touch(TRUSTING, -25), guardedBad = touch(GUARDED, -25);
  assert.ok(warmGood > 0 && guardedGood > 0 && warmGood > guardedGood * 2, `kindness: trusting ${warmGood}, guarded ${guardedGood}`);
  assert.ok(warmBad < 0 && guardedBad < 0 && -guardedBad > -warmBad * 1.5, `hurt: trusting ${warmBad}, guarded ${guardedBad}`);
  // the same table, read directly
  assert.ok(temperOf({ traits: TRUSTING }, true) > temperOf({ traits: GUARDED }, true));
  assert.ok(temperOf({ traits: GUARDED }, false) > temperOf({ traits: TRUSTING }, false));
});

test('nobody reaches either fork without a day at Noticing', () => {
  for (const good of [true, false]) {
    const { st, b } = world('gate');
    Object.assign(b.traits, TRUSTING);
    lived(b);
    let prev = b.awareness, seen3 = false;
    drive(st, b, good, 60, (s, x) => {
      if (x.awareness === 3) seen3 = true;
      assert.ok(!(x.awareness === 4 && prev < 3), `jumped from ${prev} to the fork`);
      prev = x.awareness;
    });
    assert.ok(b.fork, 'reached a fork');
    assert.ok(seen3, 'spent a day at Noticing');
  }
  // everything else in place and rapport maxed: still Noticing for one day first
  const { st, b } = world('gate2');
  Object.assign(b.traits, TRUSTING);
  Object.assign(b, { notable: 30, oddities: 10, rapport: 1 });
  b.beliefs.sky = { claim: lens.watcherClaim, strength: 0.9, since: 0, source: b.id };
  for (let i = 0; i < TICKS_PER_DAY; i++) step(st, lens);
  assert.equal(b.awareness, 3);
  assert.equal(b.fork, null);
  for (let i = 0; i < TICKS_PER_DAY; i++) step(st, lens);
  assert.equal(b.fork, 'partner');
});

test('in between, they stay at Noticing until rapport tips one way', () => {
  const { st, b } = world('between');
  Object.assign(b.traits, TRUSTING);
  Object.assign(b, { notable: 30, oddities: 10, awareness: 3, rapport: 0.2 });
  b.beliefs.sky = { claim: lens.watcherClaim, strength: 0.9, since: 0, source: b.id };
  for (let i = 0; i < 2 * TICKS_PER_DAY; i++) step(st, lens);
  assert.equal(b.awareness, 3);
  b.rapport = -0.9;
  for (let i = 0; i < TICKS_PER_DAY; i++) step(st, lens);
  assert.equal(b.fork, 'wary');
});

test('partners go along with moves and stay; the wary walk out', () => {
  const { st, b } = world('moves');
  const park = st.places.find((p) => p.key === 'park');
  Object.assign(b, { awareness: 4, fork: 'partner', rapport: 0.8 });
  applyNudge(st, lens, { id: 1, t: st.tick, type: 'move', being: b.id, place: park.id });
  assert.equal(b.at, park.id);
  assert.ok(b.lockUntil >= st.tick + 9 + st.tuning.rapport.partnerStay);
  let walked = 0;
  for (let k = 0; k < 40; k++) {
    const w = world('wary' + k).st;
    const x = w.beings.find((y) => y.age >= 25);
    Object.assign(x, { awareness: 4, fork: 'wary', rapport: -0.8 });
    applyNudge(w, lens, { id: 1, t: w.tick, type: 'move', being: x.id, place: w.places.find((p) => p.key === 'park').id });
    if (w.events.some((e) => e.type === 'resist')) walked++;
  }
  assert.ok(walked >= 20 && walked <= 38, `wary walked out ${walked}/40`);
});

test('a partner asks for a favour, and granting it is noticed', () => {
  const { st, b } = world('ask');
  Object.assign(b, { awareness: 4, fork: 'partner', rapport: 0.6 });
  let asked = null;
  for (let i = 0; i < 20 * TICKS_PER_DAY && !asked; i++) { step(st, lens); if (b.ask) asked = b.ask; }
  assert.ok(asked, 'no favour asked in 20 days');
  const before = b.rapport;
  const n = { id: 9, t: st.tick };
  if (asked.kind === 'luck') applyNudge(st, lens, { ...n, type: 'fortune', being: b.id, amount: 20 });
  else if (asked.kind === 'word') applyNudge(st, lens, { ...n, type: 'rumor', being: b.id, claim: 'good' });
  else if (asked.kind === 'visit') applyNudge(st, lens, { ...n, type: 'possess', being: b.id });
  else applyNudge(st, lens, { ...n, type: 'gather', place: st.places.find((p) => p.key === 'park').id, beings: [b.id, ...st.beings.filter((x) => x !== b && x.age >= 16).slice(0, 3).map((x) => x.id)] });
  assert.ok(st.events.some((e) => e.type === 'ask_kept' && e.who[0] === b.id), `ask ${asked.kind} not kept`);
  assert.equal(b.ask, null);
  assert.ok(b.rapport > before);
});

test('the Together moment resolves for a partner, with a check bonus', () => {
  const { st, b } = world('together');
  Object.assign(b, { awareness: 4, fork: 'partner', rapport: 0.7 });
  applyNudge(st, lens, { id: 1, t: st.tick, type: 'possess', being: b.id });
  const def = lens.moments.find((m) => m.kind === 'together');
  assert.ok(def.when(st, api, b));
  assert.ok(!lens.moments.find((m) => m.kind === 'the_hand').when(st, api, b));
  const made = def.make(st, api, b);
  for (const o of made.options) for (const ok of [true, false]) assert.ok(def.resolve(st, api, b, made, o.id, ok).text.length > 5);
  st.moment = { id: 99, kind: 'together', t: st.tick, expires: st.tick + 10, being: b.id, ...made };
  applyNudge(st, lens, { id: 2, t: st.tick, type: 'choose', option: 'plan' });
  assert.equal(st.meta.lastMoment?.kind, 'together');
  const check = made.options.find((o) => o.id === 'plan').check;
  const plain = { ...b, fork: null };
  assert.ok(momentOdds(st, b, check) > momentOdds(st, plain, check));
});

test('same seed and same touches give the same rapport and forks', () => {
  const a = arcProbe('det', 25, 3), c = arcProbe('det', 25, 3);
  assert.equal(fingerprint(a.st), fingerprint(c.st));
  assert.deepEqual(a.kind, c.kind);
  assert.deepEqual(a.hard, c.hard);
});

test('a long run with a scripted hand makes both partners and wary townsfolk', () => {
  const r = arcProbe('arc', 40, 4);
  assert.ok((r.city.partner ?? 0) >= 1, JSON.stringify(r.city));
  assert.ok((r.city.wary ?? 0) >= 1, JSON.stringify(r.city));
  assert.ok(r.kind.every((x) => x.fork !== 'wary'), 'someone treated kindly turned wary');
  assert.ok(r.hard.every((x) => x.fork !== 'partner'), 'someone treated badly became a partner');
  // with no hand at all, nobody is pushed to either fork
  const st = createWorld(lens, 'arc');
  for (let i = 0; i < 20 * TICKS_PER_DAY; i++) step(st, lens);
  assert.ok(st.beings.every((x) => !x.fork));
  assert.ok(beingById(st, st.beings[0].id));
});

// ---------------------------------------------------------------- intuition (J, PR #56): how keenly someone senses the hand
test('intuition is a trait of everyone, from the seed', () => {
  const a = createWorld(lens, 'intu'), c = createWorld(lens, 'intu'), d = createWorld(lens, 'intu-2');
  assert.ok(a.beings.every((b) => b.traits.intuition >= 0 && b.traits.intuition <= 1));
  assert.deepEqual(a.beings.map((b) => b.traits.intuition), c.beings.map((b) => b.traits.intuition));
  assert.notDeepEqual(a.beings.map((b) => b.traits.intuition), d.beings.map((b) => b.traits.intuition));
  assert.ok(new Set(a.beings.map((b) => b.traits.intuition)).size > 10, 'intuition varies across the city');
});

test('higher intuition reaches either fork sooner under the same touches', () => {
  const dayOfFork = (intuition, good) => {
    const { st, b } = world('keen');
    Object.assign(b.traits, TRUSTING, { intuition });
    if (!good) lived(b);
    let day = null;
    drive(st, b, good, 60, (s, x) => { if (x.fork && day == null) day = s.tick / TICKS_PER_DAY; });
    return day ?? Infinity;
  };
  for (const good of [true, false]) {
    const keen = dayOfFork(0.95, good), dull = dayOfFork(0.1, good);
    assert.ok(keen < dull, `${good ? 'kind' : 'harsh'}: keen day ${keen}, oblivious day ${dull}`);
  }
});

test('intuition scales how far a touch moves rapport, both ways', () => {
  const touch = (intuition, amount) => {
    const { st, b } = world();
    Object.assign(b.traits, TRUSTING, { intuition });
    applyNudge(st, lens, { id: 1, t: st.tick, type: 'fortune', being: b.id, amount });
    return b.rapport;
  };
  assert.ok(touch(0.9, 40) > touch(0.1, 40) * 2);
  assert.ok(-touch(0.9, -25) > -touch(0.1, -25) * 2);
});

test('stoic softens hurt for mood but not for rapport', () => {
  const hurt = (stoic) => {
    const { st, b } = world();
    Object.assign(b.traits, TRUSTING);
    b.mods.stoic = stoic;
    applyNudge(st, lens, { id: 1, t: st.tick, type: 'fortune', being: b.id, amount: -25 });
    return { rapport: b.rapport, mood: b.memories.find((m) => m.kind === 'loss').valence };
  };
  const plain = hurt(0), steady = hurt(0.6);
  assert.equal(steady.rapport, plain.rapport);
  assert.ok(steady.mood > plain.mood, 'stoic still softens the memory');
});
