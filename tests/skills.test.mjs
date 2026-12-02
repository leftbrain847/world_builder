import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, step, applyNudge, runTo, fingerprint, xpForLevel, totalLevel, actOdds, TICKS_PER_DAY } from '../engine/mold.js';
import { boomtown as lens } from '../lens/boomtown.js';
import { playSession, npcCurve } from '../tools/pacing.mjs';

const fresh = (seed = 'sk') => createWorld(lens, seed);
const run = (st, n) => { for (let i = 0; i < n; i++) step(st, lens); };
let nid = 1000;
const nudge = (st, n) => { n.id = nid++; n.t = st.tick; applyNudge(st, lens, n); return n; };
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

test('everyone is born with all eight skills, and the perks their levels have earned', () => {
  const st = fresh();
  for (const b of st.beings) {
    assert.equal(Object.keys(b.skills).length, 8);
    for (const s of lens.skills) {
      const lvl = b.skills[s.id].level;
      assert.ok(lvl >= 1 && lvl <= st.tuning.skills.startMax);
      const earned = s.perks.filter((t) => t.level <= lvl).length;
      assert.equal(b.perks.filter((p) => p.skill === s.id).length, earned, `${b.name} ${s.id}`);
    }
  }
  JSON.parse(JSON.stringify(st)); // still one serialisable object
});

test('the XP curve is steep: level 10 costs far more than the early levels', () => {
  const st = fresh();
  const xs = Array.from({ length: 10 }, (_, i) => xpForLevel(st, i + 1));
  for (let i = 1; i < xs.length; i++) assert.ok(xs[i] > xs[i - 1]);
  assert.ok(xs[9] - xs[8] > 8 * (xs[2] - xs[1]), 'late levels should cost many early levels');
});

test('the city levels up on its own, and some people become standouts', () => {
  const curve = npcCurve('curve', [1, 10, 20]);
  assert.ok(curve[1].medianTotal >= curve[0].medianTotal + 2, JSON.stringify(curve));
  assert.ok(curve[2].maxSkill >= 6, JSON.stringify(curve));
  assert.ok(curve[2].maxSkill < 10, 'nobody should max a skill on autopilot in 20 days');
});

test('the city picks perks by temperament (warm people lean Silver Tongue)', () => {
  const warmth = { silver_tongue: [], crowd_pleaser: [] };
  for (const seed of ['t1', 't2', 't3']) {
    const st = fresh(seed);
    for (const b of st.beings) for (const p of b.perks) if (warmth[p.id]) warmth[p.id].push(b.traits.warmth);
  }
  const avg = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
  assert.ok(warmth.silver_tongue.length > 3 && warmth.crowd_pleaser.length > 3);
  assert.ok(avg(warmth.silver_tongue) > avg(warmth.crowd_pleaser));
});

test('perks change the odds: Detective is harder to rob, Brawler wins more', () => {
  const st = fresh();
  const [a, b] = st.beings;
  b.traits.curiosity = 0.3; a.mods.stealth = 0; b.mods.catch = 0; // mid-range odds, so a perk can move them (the cast's traits depend on the seed's draws)
  const base = actOdds(st, a, b, 'swindle').p;
  b.mods.catch = 0.3;
  assert.ok(actOdds(st, a, b, 'swindle').p < base);
  const fight = actOdds(st, a, b, 'fight').p;
  a.mods.fight = 0.15;
  assert.ok(actOdds(st, a, b, 'fight').p > fight);
});

test('taking someone over: they stop wandering, walk where you send them, and wait for your perk choice', () => {
  const st = fresh();
  run(st, 20);
  // quiet the director and the river so only the hand moves them
  st.director.beatsDone = 99; st.director.lastDrama = 1e9; st.land.surge = 0; st.land.level = st.land.baseLevel;
  const me = st.beings.find((b) => b.at != null && b.at === b.goal && b.jailedUntil <= st.tick && !st.places.find((p) => p.id === b.at).flooded);
  nudge(st, { type: 'possess', being: me.id });
  const spot = me.at;
  run(st, 30);
  if (me.jailedUntil <= st.tick) assert.equal(me.at, spot, 'possessed should not wander off');
  const park = st.places.find((p) => p.key === 'park');
  nudge(st, { type: 'walk', place: park.id });
  run(st, 20);
  assert.equal(me.at, park.id);
  // force a level-up at a perk tier and check it waits
  const sk = me.skills.grit;
  const target = [3, 6, 9].find((l) => l > sk.level);
  me.skills.grit.xp = xpForLevel(st, target) - 1;
  me.skills.grit.level = target - 1;
  nudge(st, { type: 'solo', act: 'train' });
  assert.ok(me.pending.some((p) => p.skill === 'grit' && p.level === target), 'perk choice should wait for the player');
  const before = me.perks.length;
  const opt = lens.skills.find((s) => s.id === 'grit').perks.find((t) => t.level === target).options[1].id;
  nudge(st, { type: 'perk', skill: 'grit', level: target, option: opt });
  assert.equal(me.perks.length, before + 1);
  assert.ok(me.perks.some((p) => p.id === opt));
  assert.equal(me.pending.length, 0);
});

test('letting go hands the perk choice back to temperament', () => {
  const st = fresh();
  const me = st.beings[10];
  nudge(st, { type: 'possess', being: me.id });
  const target = [3, 6, 9].find((l) => l > me.skills.faith.level);
  me.skills.faith.level = target - 1;
  me.skills.faith.xp = xpForLevel(st, target) - 0.5;
  nudge(st, { type: 'solo', act: 'pray' }); // not at church: ignored
  me.skills.faith.xp = xpForLevel(st, target);
  me.pending.push({ skill: 'faith', level: target });
  nudge(st, { type: 'release' });
  assert.equal(st.possessed, null);
  assert.equal(me.pending.length, 0);
  assert.ok(me.perks.some((p) => p.skill === 'faith' && p.level === target));
});

test('acting teaches; spamming the same act on the same person teaches almost nothing', () => {
  const st = fresh();
  run(st, 40);
  const place = st.places.find((p) => st.beings.filter((b) => b.at === p.id && b.at === b.goal).length >= 2);
  const [me, other] = st.beings.filter((b) => b.at === place.id && b.at === b.goal);
  nudge(st, { type: 'possess', being: me.id });
  const xp0 = me.skills.curiosity.xp;
  nudge(st, { type: 'act', target: other.id, kind: 'investigate' });
  const first = me.skills.curiosity.xp - xp0;
  st.meta.lastActTick = -1e9; // no streak
  // the same second act on a copy of the world where it is not a repeat: same dice, so the same outcome
  const alt = structuredClone(st), altMe = alt.beings.find((b) => b.id === me.id);
  altMe.cool[`investigate:${other.id}`] = -1e9;
  const xa = altMe.skills.curiosity.xp;
  applyNudge(alt, lens, { id: nid, t: alt.tick, type: 'act', target: other.id, kind: 'investigate' });
  const unrepeated = altMe.skills.curiosity.xp - xa;
  const xp1 = me.skills.curiosity.xp;
  nudge(st, { type: 'act', target: other.id, kind: 'investigate' });
  const second = me.skills.curiosity.xp - xp1;
  assert.ok(first > 0);
  assert.ok(unrepeated > 0);
  assert.ok(second <= unrepeated * 0.1 + 1e-9, `${second} vs ${unrepeated}`);
});

test('a streak of quick acts pays more per act', () => {
  const st = fresh();
  const me = st.beings[3];
  st.possessed = me.id;
  const church = st.places.find((p) => p.key === 'church');
  me.at = me.goal = church.id; me.x = church.x + church.w / 2; me.y = church.y + church.h / 2;
  const gains = [];
  for (let i = 0; i < 6; i++) {
    const x0 = me.skills.faith.xp;
    me.cool = {};
    nudge(st, { type: 'solo', act: 'pray' });
    gains.push(me.skills.faith.xp - x0);
    step(st, lens);
  }
  assert.ok(gains[5] > gains[0] * 1.3, gains.join(','));
  assert.ok(st.meta.bestCombo >= 6);
});

test('possession is replayable: same nudges, same city; take one back and it changes', () => {
  const start = lens.startHour * 6;
  const w0 = fresh('rp');
  const me = w0.beings[7];
  const park = w0.places.find((p) => p.key === 'park').id;
  const ns = [
    { id: 1, t: start + 5, type: 'possess', being: me.id },
    { id: 2, t: start + 6, type: 'walk', place: park },
    { id: 3, t: start + 30, type: 'solo', act: 'train' },
    { id: 4, t: start + 40, type: 'solo', act: 'train' },
    { id: 5, t: start + 80, type: 'release' },
  ];
  const a = runTo(lens, 'rp', ns, start + 200);
  const b = runTo(lens, 'rp', ns, start + 200);
  assert.equal(fingerprint(a), fingerprint(b));
  assert.deepEqual(a.beings[7].skills, b.beings[7].skills);
  const c = runTo(lens, 'rp', ns.map((n) => (n.id === 2 ? { ...n, removed: true } : n)), start + 200);
  assert.notDeepEqual(a.beings[7].skills, c.beings[7].skills);
});

test('quests appear for whoever you run, and finishing them pays', () => {
  // across a few cities, not one: any change to history can make a single seed unlucky
  const runs = ['q1', 'q2', 'q3'].map((seed) => playSession({ seed, minutes: 8 }));
  for (const r of runs) {
    assert.ok(r.world.beings.find((b) => b.id === r.meId).quests.length >= 3);
    assert.ok(r.world.meta.milestones.first_hand);
  }
  const done = runs.map((r) => r.quests);
  assert.ok(done.reduce((a, b) => a + b, 0) >= 3, `goals finished: ${done}`);
  assert.ok(done.filter((n) => n >= 1).length >= 2, `most cities should give a greedy player a win in 8 minutes: ${done}`);
});

// The pacing contract: what a player feels at 1x. Fast enough to hook, slow enough to last.
test('pacing: first level-up inside a minute, a reward every minute or so, no long droughts, no instant max', () => {
  for (const seed of ['p1', 'p2', 'p3']) {
    const r = playSession({ seed, minutes: 10 });
    const me = r.world.beings.find((b) => b.id === r.meId);
    const msg = `${seed}: ${JSON.stringify({ first: r.firstLevelUp, perMin: r.perMinute, drought: r.longestDrought, total: r.total })}`;
    assert.ok(r.firstLevelUp != null && r.firstLevelUp <= 60, msg);
    assert.ok(r.perMinute >= 0.8, msg);
    assert.ok(r.longestDrought <= 240, msg);
    assert.ok(Object.values(me.skills).every((s) => s.level < 10), `${msg}: maxed a skill in 10 minutes`);
  }
});

test('your Hand levels up from XP earned under it, and its bonuses apply', async () => {
  const { handLevelOf, handBonus } = await import('../engine/mold.js');
  const st = fresh('hand');
  const me = st.beings[4];
  nudge(st, { type: 'possess', being: me.id });
  assert.equal(handLevelOf(st), 1);
  const { gainXp } = await import('../engine/skills.js');
  gainXp(st, lens, me, 'craft', 3000);
  assert.ok((st.meta.handLevel ?? 1) >= 3, `hand level ${st.meta.handLevel}`);
  assert.ok(handBonus(st, 'possessedMult') >= 0.25);
  assert.ok(st.events.some((e) => e.type === 'hand_level'));
});

test('at most one hard goal is open at a time, so easy goals keep flowing', () => {
  const r = playSession({ seed: 'hard', minutes: 15 });
  const me = r.world.beings.find((b) => b.id === r.meId);
  const hard = new Set(lens.quests.filter((q) => q.hard).map((q) => q.kind));
  const open = me.quests.filter((q) => !q.done && !q.failed);
  assert.ok(open.filter((q) => hard.has(q.kind)).length <= 1);
});
