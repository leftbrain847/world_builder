// Pacing lab: how often does the game pay out?
// A bot "player" takes someone over and plays greedily at 1x speed (1 tick = 1 real second), acting at most
// once per tick like a person tapping. We measure the reward rhythm a real player would feel.
//   node tools/pacing.mjs [seed] [minutes]
import { createWorld, step, applyNudge, TICKS_PER_DAY, hourOf, ACTS, actAvailable, actOdds, totalLevel, peekBond, momentOdds } from '../engine/mold.js';
import { boomtown as lens } from '../lens/boomtown.js';

export function playSession({ seed = 'pace', minutes = 20, tapEvery = 2, pick = 'median' } = {}) {
  const st = createWorld(lens, seed);
  let nid = 1;
  const log = [];
  const nudge = (n) => { n.id = nid++; n.t = st.tick; log.push({ ...n }); applyNudge(st, lens, n); };
  // the player picks an ordinary nobody, like a real player browsing
  const pool = [...st.beings].sort((a, b) => totalLevel(a) - totalLevel(b) || a.id - b.id);
  const me = pick === 'median' ? pool[Math.floor(pool.length / 2)] : pool[0];
  for (let i = 0; i < 20; i++) step(st, lens); // a few seconds of watching first
  nudge({ type: 'possess', being: me.id });
  nudge({ type: 'ambition', arc: 'selfmade' });
  const startTick = st.tick;
  const rewards = [];
  const seen = new Set();
  const social = ['jazz', 'diner', 'market', 'backroom', 'park', 'church'];
  let s = 0;
  for (s = 0; s < minutes * 60; s++) {
    const evFrom = st.events.length ? st.events[st.events.length - 1].id : 0;
    if (s % tapEvery === 0) botTurn();
    step(st, lens);
    for (const e of st.events.filter((x) => x.id > evFrom)) if (e.hand && ['levelup', 'quest_done', 'milestone', 'arc_step', 'arc_done'].includes(e.type) && !seen.has(e.id)) { seen.add(e.id); rewards.push({ s, type: e.type, text: e.text }); }
    // perk choices are a reward moment too: the player picks right away
    while (me.pending.length) {
      const p = me.pending[0];
      const tier = lens.skills.find((x) => x.id === p.skill).perks.find((t) => t.level === p.level);
      rewards.push({ s, type: 'perk', text: `${p.skill} ${p.level}` });
      nudge({ type: 'perk', skill: p.skill, level: p.level, option: tier.options[0].id });
    }
  }
  function botTurn() {
    if (st.moment) {
      // a player reads the card and takes the best odds among the checks, else the first option
      const opts = st.moment.options;
      const best = opts.filter((o) => o.check).sort((a, b) => momentOdds(st, me, b.check) - momentOdds(st, me, a.check))[0] ?? opts[0];
      const ev0 = st.events.length ? st.events[st.events.length - 1].id : 0;
      nudge({ type: 'choose', option: best.id });
      rewards.push({ s, type: 'moment', text: st.events.filter((x) => x.id > ev0).find((e) => e.type === 'moment')?.text ?? '' });
      return;
    }
    if (me.jailedUntil > st.tick) return;
    const here = st.places.find((p) => p.id === me.at);
    if (!here) return; // walking
    const others = st.beings.filter((o) => !o.gone && o !== me && o.at === me.at);
    if (me.needs.hunger > 0.8 && here.props.includes('food') && me.cash >= 1) return nudge({ type: 'solo', act: 'eat' });
    if (me.needs.hunger > 0.8 && me.cash >= 1) return nudge({ type: 'walk', place: st.places.find((p) => p.key === 'diner').id });
    if (me.needs.rest > 0.95) { if (here.id === me.home) return nudge({ type: 'solo', act: 'sleep' }); return nudge({ type: 'walk', place: me.home }); }
    // best fresh act on someone here, by expected XP
    let best = null;
    for (const o of others) for (const k of ACTS) {
      if (!actAvailable(st, me, o, k)) continue;
      if (['fight', 'swindle', 'argue'].includes(k) && (peekBond(st, me.id, o.id)?.grudge ?? 0) < 0.5 && k !== 'swindle') continue;
      const fresh = st.tick - (me.cool[k + ':' + o.id] ?? -1e9) >= st.tuning.skills.actCooldown;
      if (!fresh) continue;
      const row = lens.xpTable[k]?.a ?? (k === 'fight' ? { grit: 6 } : {});
      const odds = actOdds(st, me, o, k)?.p ?? 1;
      const v = Object.values(row).reduce((a, b) => a + b, 0) * (0.5 + odds * 0.5) + (k === 'investigate' && !me.known?.[o.id] ? 2 : 0);
      if (!best || v > best.v) best = { v, o, k };
    }
    const solo = lens.soloActs.filter((d) => d.where(here) && Object.keys(d.xp).length && st.tick - (me.cool['solo:' + d.id] ?? -1e9) >= st.tuning.skills.soloCooldown);
    if (best && best.v >= 3) return nudge({ type: 'act', target: best.o.id, kind: best.k });
    if (solo.length) return nudge({ type: 'solo', act: solo[0].id });
    if (best) return nudge({ type: 'act', target: best.o.id, kind: best.k });
    // nobody fresh here: go where people are
    const h = hourOf(st.tick);
    const counts = st.places.filter((p) => social.includes(p.key) && !p.closed && !p.burning && !p.flooded).map((p) => ({ p, n: st.beings.filter((o) => o.at === p.id).length }));
    counts.sort((a, b) => b.n - a.n || a.p.id - b.p.id);
    const target = counts.find((c) => c.p.id !== here.id && c.n > 0)?.p;
    if (target && (h >= 7 && h < 23)) nudge({ type: 'walk', place: target.id });
  }
  const gaps = rewards.map((r, i) => r.s - (i ? rewards[i - 1].s : 0));
  return { nudges: log,
    who: me.name,
    meId: me.id,
    total: totalLevel(me),
    rewards,
    firstLevelUp: rewards.find((r) => r.type === 'levelup')?.s ?? null,
    levelUps: rewards.filter((r) => r.type === 'levelup').length,
    quests: rewards.filter((r) => r.type === 'quest_done').length,
    perks: rewards.filter((r) => r.type === 'perk').length,
    milestones: rewards.filter((r) => r.type === 'milestone').length,
    moments: rewards.filter((r) => r.type === 'moment').length,
    perMinute: rewards.length / minutes,
    longestDrought: Math.max(0, ...gaps, minutes * 60 - (rewards.at(-1)?.s ?? 0)),
    medianGap: gaps.length ? [...gaps].sort((a, b) => a - b)[Math.floor(gaps.length / 2)] : null,
    gameDays: (st.tick - startTick) / TICKS_PER_DAY,
    world: st,
  };
}

export function npcCurve(seed = 'curve', days = [1, 5, 10, 20]) {
  const st = createWorld(lens, seed);
  const out = [];
  let d = 0;
  for (const target of days) {
    while (d < target) { for (let i = 0; i < TICKS_PER_DAY; i++) step(st, lens); d++; }
    const tl = st.beings.filter((b) => !b.gone).map(totalLevel).sort((a, b) => a - b);
    const top = st.beings.filter((b) => !b.gone).map((b) => Math.max(...Object.values(b.skills).map((s) => s.level))).sort((a, b) => a - b);
    out.push({ day: target, minTotal: tl[0], medianTotal: tl[Math.floor(tl.length / 2)], maxTotal: tl.at(-1), maxSkill: top.at(-1), sixPlus: top.filter((x) => x >= 6).length, perks: st.beings.reduce((s, b) => s + b.perks.length, 0) });
  }
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const seed = process.argv[2] ?? 'pace';
  const minutes = Number(process.argv[3] ?? 20);
  const r = playSession({ seed, minutes });
  const { world, rewards, ...summary } = r;
  console.log(summary);
  for (const x of rewards.slice(0, 30)) console.log(String(x.s).padStart(5), x.type.padEnd(10), x.text);
  console.log(npcCurve(seed));
}
