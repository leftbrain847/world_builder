// Skills, XP, perk trees, possession quests and milestones.
// Lens-agnostic: the lens supplies skill ids, perk trees (pure data), XP tables, quest kinds and words.
// Perks are numeric modifiers on generic keys (see MOD_KEYS); the engine reads them where outcomes are rolled.
import { rand, pickWeighted, logEvent, remember, beingById, TICKS_PER_DAY } from './mold.js';

export const MOD_KEYS = [
  'trustGain', 'firstTrust', 'social', 'charm', 'persuade', 'reconcile', 'forgive', 'eavesdrop', 'insight', 'catch',
  'stealth', 'take', 'fight', 'stoic', 'resistHand', 'perceive', 'recruit', 'tipMult', 'cut', 'wage', 'boss',
  'standing', 'campaign', 'xp', 'bribe', 'smuggle', 'sell', // plus 'w:<kind>' encounter-choice weights
];

const clamp = (v, lo = 0, hi = 1) => (v < lo ? lo : v > hi ? hi : v);

// cumulative XP needed to reach a level (level 1 = 0)
export function xpForLevel(st, level) {
  const c = st.tuning.skills;
  return level <= 1 ? 0 : Math.round((c.base * (Math.pow(c.growth, level - 1) - 1)) / (c.growth - 1));
}

export function skillDefs(lens) {
  // strip to plain data so the world stays serialisable
  return lens.skills.map((s) => ({ id: s.id, name: s.name, seed: s.seed, perks: s.perks.map((t) => ({ level: t.level, options: t.options.map((o) => ({ id: o.id, mods: o.mods, fit: o.fit ?? {} })) })) }));
}

export function initSkills(st, b) {
  if (!st.skillDefs) return;
  b.skills = {};
  b.perks = [];
  b.mods = {};
  b.pending = [];
  b.cool = {};
  for (const s of st.skillDefs) {
    let aff = 0, n = 0;
    for (const [trait, w] of Object.entries(s.seed ?? {})) {
      const t = trait === 'age' ? clamp((b.age - 18) / 45) : b.traits[trait] ?? 0.5;
      aff += w >= 0 ? t * w : (1 - t) * -w; n += Math.abs(w);
    }
    aff = n ? aff / n : 0.3;
    const lvl = Math.max(1, Math.min(st.tuning.skills.startMax, 1 + Math.floor(aff * st.tuning.skills.startMax + rand(st) * 0.9)));
    b.skills[s.id] = { xp: xpForLevel(st, lvl), level: lvl, gained: 0 };
  }
  // perks for levels already reached at birth are picked by temperament
  for (const s of st.skillDefs) for (const tier of s.perks) if (b.skills[s.id].level >= tier.level) applyPerk(st, b, s.id, tier.level, autoChoice(st, b, tier));
}

export const skillLevel = (b, id) => b.skills?.[id]?.level ?? 0;
export const mod = (b, key) => b.mods?.[key] ?? 0;
export const totalLevel = (b) => (b.skills ? Object.values(b.skills).reduce((s, x) => s + x.level, 0) : 0);

export function gainXp(st, lens, b, skill, amt) {
  const sk = b.skills?.[skill];
  if (!sk || amt <= 0 || b.gone) return;
  const T = st.tuning.skills;
  const mult = (b.id === st.possessed ? (T.possessedMult + handBonus(st, 'possessedMult')) * (st.xpScale ?? 1) : T.npcMult) * (1 + mod(b, 'xp'));
  const gain = amt * mult;
  sk.xp += gain;
  sk.gained += gain;
  if (b.id === st.possessed) { st.meta.handXp = (st.meta.handXp ?? 0) + gain; handLevelCheck(st, lens); }
  while (sk.level < T.maxLevel && sk.xp >= xpForLevel(st, sk.level + 1)) levelUp(st, lens, b, skill);
}

function levelUp(st, lens, b, skill) {
  const sk = b.skills[skill];
  sk.level++;
  const def = st.skillDefs.find((s) => s.id === skill);
  const hand = b.id === st.possessed;
  const weight = hand ? 1.5 : sk.level >= 9 ? 3 : sk.level >= 6 ? 1.6 : 0.4;
  st.meta.levelUps = (st.meta.levelUps ?? 0) + 1;
  if (hand) st.meta.handLevelUps = (st.meta.handLevelUps ?? 0) + 1;
  logEvent(st, { type: 'levelup', who: [b.id], where: b.at, weight, skill, level: sk.level, hand, text: lens.text.levelUp(b, def, sk.level) });
  b.drama += sk.level >= 6 ? 1 : 0.2;
  const tier = def.perks.find((t) => t.level === sk.level);
  if (tier) {
    if (hand) b.pending.push({ skill, level: sk.level });
    else applyPerk(st, b, skill, sk.level, autoChoice(st, b, tier), lens);
  }
}

function fitScore(b, fit) {
  let s = 0;
  for (const [trait, w] of Object.entries(fit)) {
    const t = b.traits[trait] ?? 0.5;
    s += w >= 0 ? t * w : (1 - t) * -w;
  }
  return s;
}
export function autoChoice(st, b, tier) {
  return pickWeighted(st, tier.options, (o) => 0.2 + fitScore(b, o.fit) ** 2)?.id ?? tier.options[0].id;
}

export function applyPerk(st, b, skill, level, optionId, lens) {
  const def = st.skillDefs.find((s) => s.id === skill);
  const tier = def?.perks.find((t) => t.level === level);
  const opt = tier?.options.find((o) => o.id === optionId);
  if (!opt || b.perks.some((p) => p.skill === skill && p.level === level)) return false;
  b.perks.push({ skill, level, id: opt.id, t: st.tick });
  for (const [k, v] of Object.entries(opt.mods)) b.mods[k] = Math.round(((b.mods[k] ?? 0) + v) * 1000) / 1000;
  if (lens && level >= 6) logEvent(st, { type: 'perk', who: [b.id], where: b.at, weight: level >= 9 ? 2.5 : 1, perk: opt.id, text: lens.text.perk(b, def, opt.id) });
  return true;
}

export function choosePendingPerk(st, lens, b, skill, level, optionId) {
  const i = b.pending.findIndex((p) => p.skill === skill && p.level === level);
  if (i < 0) return false;
  if (!applyPerk(st, b, skill, level, optionId, lens)) return false;
  b.pending.splice(i, 1);
  return true;
}

export function resolvePending(st, lens, b) {
  for (const p of [...b.pending]) {
    const tier = st.skillDefs.find((s) => s.id === p.skill).perks.find((t) => t.level === p.level);
    applyPerk(st, b, p.skill, p.level, autoChoice(st, b, tier), lens);
  }
  b.pending = [];
}

// XP for both sides of an encounter, from the lens's table. Failing still teaches, at half rate.
export function awardXp(st, lens, a, b, kind, ok) {
  if (ok) { a.tally ??= {}; a.tally[kind] = (a.tally[kind] ?? 0) + 1; }
  const row = lens.xpTable?.[kind];
  if (!row) return;
  const f = ok ? 1 : 0.5;
  for (const [s, v] of Object.entries(row.a ?? {})) gainXp(st, lens, a, s, v * f);
  for (const [s, v] of Object.entries(row.b ?? {})) gainXp(st, lens, b, s, v);
}

// ---------------------------------------------------------------- quests for the possessed
export function tickQuests(st, lens, api) {
  const b = beingById(st, st.possessed);
  if (!b || b.gone || !lens.quests) return;
  b.quests ??= [];
  // progress
  for (const q of b.quests) {
    if (q.done || q.failed) continue;
    const def = lens.quests.find((d) => d.kind === q.kind);
    q.progress = Math.min(q.goal, def.progress(st, api, b, q));
    if (q.progress >= q.goal) completeQuest(st, lens, b, q, def);
    else if (q.expires && st.tick > q.expires) { q.failed = true; logEvent(st, { type: 'quest_failed', who: [b.id], weight: 0.8, hand: true, text: lens.text.questFailed(b, q) }); }
  }
  // keep three open
  const open = b.quests.filter((q) => !q.done && !q.failed);
  const hardOpen = open.some((q) => lens.quests.find((d) => d.kind === q.kind)?.hard);
  if (open.length < st.tuning.skills.openQuests + handBonus(st, 'openQuests')) {
    const candidates = lens.quests.filter((d) => !(d.hard && hardOpen) && !open.some((q) => q.kind === d.kind) && !b.quests.some((q) => q.kind === d.kind && st.tick - q.t < d.cooldown));
    const def = pickWeighted(st, candidates, (d) => d.weight(st, api, b));
    if (def) {
      const made = def.make(st, api, b);
      if (made) {
        const q = { id: st.nextId++, kind: def.kind, t: st.tick, progress: 0, done: false, ...made };
        q.expires = made.days ? st.tick + made.days * TICKS_PER_DAY : null;
        b.quests.push(q);
        if (b.quests.length > 40) b.quests.splice(0, b.quests.length - 40);
      }
    }
  }
}

function completeQuest(st, lens, b, q, def) {
  q.done = true; q.doneAt = st.tick;
  st.meta.questsDone = (st.meta.questsDone ?? 0) + 1;
  for (const [s, v] of Object.entries(q.reward?.xp ?? {})) gainXp(st, lens, b, s, v / st.tuning.skills.possessedMult);
  if (q.reward?.cash) b.cash += q.reward.cash;
  logEvent(st, { type: 'quest_done', who: [b.id], where: b.at, weight: 2, hand: true, quest: q.kind, text: lens.text.questDone(b, q) });
  remember(st, b, { kind: 'pride', valence: 0.7, text: q.memory ?? q.text, weight: 1 });
}

// ---------------------------------------------------------------- milestones (the player's trophy shelf)
export function checkMilestones(st, lens, api) {
  if (!lens.milestones) return;
  st.meta.milestones ??= {};
  for (const m of lens.milestones) {
    if (st.meta.milestones[m.id]) continue;
    if (m.test(st, api)) {
      st.meta.milestones[m.id] = st.tick;
      logEvent(st, { type: 'milestone', weight: 3, hand: true, milestone: m.id, text: lens.text.milestone(m) });
    }
  }
}

// ---------------------------------------------------------------- the hand's own level (the player's long game)
// Every XP earned under your hand also feeds your Hand level; each level unlocks a lens-defined bonus to the rules.
export function handLevelOf(st) {
  const H = st.tuning.hand;
  let lvl = 1;
  while (lvl < H.maxLevel && (st.meta.handXp ?? 0) >= handXpFor(st, lvl + 1)) lvl++;
  return lvl;
}
export function handXpFor(st, level) {
  const H = st.tuning.hand;
  return level <= 1 ? 0 : Math.round((H.base * (Math.pow(H.growth, level - 1) - 1)) / (H.growth - 1));
}
export function handBonus(st, key) {
  let v = 0;
  for (const l of st.handLevels ?? []) if ((st.meta.handLevel ?? 1) >= l.level) v += l.effect[key] ?? 0;
  return v;
}
function handLevelCheck(st, lens) {
  const lvl = handLevelOf(st);
  if (lvl > (st.meta.handLevel ?? 1)) {
    st.meta.handLevel = lvl;
    const unlock = (st.handLevels ?? []).find((l) => l.level === lvl);
    logEvent(st, { type: 'hand_level', weight: 3, hand: true, level: lvl, text: lens.text.handLevel(lvl, unlock) });
  }
}

// ---------------------------------------------------------------- moments: choice cards for whoever you run
// The lens offers situations with options; options may carry a skill check. The engine schedules, rolls and logs.
export function momentOdds(st, b, check) {
  if (!check) return 1;
  const T = st.tuning.moments;
  const R = st.tuning.rapport;
  const lean = b.fork === 'partner' ? R?.momentBonus ?? 0 : b.fork === 'wary' ? -(R?.momentPenalty ?? 0) : 0; // a partner works with you; the wary pull against you
  return clamp(check.base + skillLevel(b, check.skill) * T.perLevel + (check.mod ? mod(b, check.mod) : 0) + lean, T.floor, T.ceil);
}

export function tickMoments(st, lens, api) {
  const b = beingById(st, st.possessed);
  if (!b || b.gone || !lens.moments) return;
  const T = st.tuning.moments;
  const m = st.moment;
  if (m) {
    if (st.tick > m.expires) {
      st.moment = null;
      logEvent(st, { type: 'moment_passed', who: [b.id], weight: 0.3, hand: true, text: lens.text.momentPassed(b, m) });
    }
    return;
  }
  if (b.jailedUntil > st.tick || b.at == null) return;
  if (st.tick < (st.meta.nextMoment ?? 0)) return;
  const recent = (k) => (st.meta.momentLog ?? []).slice(-4).includes(k);
  const cands = lens.moments.filter((d) => d.when(st, api, b));
  const def = pickWeighted(st, cands, (d) => d.weight * (recent(d.kind) ? 0.1 : 1));
  st.meta.nextMoment = st.tick + T.gapMin + Math.floor(rand(st) * (T.gapMax - T.gapMin));
  if (!def) return;
  const made = def.make(st, api, b);
  if (!made) return;
  // perk-gated options only appear for people who have the perk
  const has = (ids) => [].concat(ids).some((id) => b.perks.some((p) => p.id === id));
  made.options = made.options.filter((o) => !o.needs || has(o.needs));
  if (made.options.length < 2) return; // a card with one choice isn't a choice
  st.moment = { id: st.nextId++, kind: def.kind, t: st.tick, expires: st.tick + T.ttl, being: b.id, ...made };
  (st.meta.momentLog ??= []).push(def.kind);
  if (st.meta.momentLog.length > 20) st.meta.momentLog.shift();
}

export function chooseMoment(st, lens, api, optionId) {
  const m = st.moment, b = beingById(st, st.possessed);
  if (!m || !b || b.id !== m.being) return null;
  const def = lens.moments.find((d) => d.kind === m.kind);
  const opt = m.options.find((o) => o.id === optionId);
  if (!def || !opt) return null;
  const p = momentOdds(st, b, opt.check);
  const success = opt.check ? rand(st) < p : true;
  const res = def.resolve(st, api, b, m, opt.id, success) ?? {};
  st.moment = null;
  for (const [k, v] of Object.entries(res.xp ?? {})) gainXp(st, lens, b, k, v);
  if (res.cash) b.cash = Math.max(0, b.cash + res.cash);
  st.meta.momentsDone = (st.meta.momentsDone ?? 0) + 1;
  const ev = logEvent(st, { type: 'moment', who: [b.id, ...(res.who ?? [])], where: b.at, weight: res.weight ?? 1.5, hand: true, kind: m.kind, option: opt.id, success, text: res.text ?? '' });
  remember(st, b, { kind: 'moment', where: b.at, valence: res.valence ?? (success ? 0.5 : -0.4), text: res.memory ?? res.text ?? opt.label });
  st.meta.lastMoment = { id: m.id, kind: m.kind, label: opt.label, check: opt.check ?? null, p, success, text: res.text ?? '', cash: res.cash ?? 0, xp: res.xp ?? {}, event: ev.id };
  return st.meta.lastMoment;
}

// ---------------------------------------------------------------- ambitions: long roads with five steps
export function setAmbition(st, lens, b, id) {
  if (!lens.ambitions?.some((a) => a.id === id)) return false;
  b.arcs ??= {};
  b.arcs[id] ??= 0;
  b.ambition = id;
  return true;
}

export function tickAmbition(st, lens, api, who) {
  const b = who ?? beingById(st, st.possessed);
  if (!b || b.gone || !b.ambition || !lens.ambitions) return;
  const hand = b.id === st.possessed;
  const arc = lens.ambitions.find((a) => a.id === b.ambition);
  let step = b.arcs[arc.id] ?? 0;
  while (step < arc.steps.length && arc.steps[step].test(st, api, b)) {
    const s = arc.steps[step];
    step++;
    b.arcs[arc.id] = step;
    // the city walks roads too, at a fraction of the reward
    const share = hand ? 1 / st.tuning.skills.possessedMult : st.tuning.roads.npcReward;
    for (const [k, v] of Object.entries(s.reward?.xp ?? {})) gainXp(st, lens, b, k, v * share);
    if (s.reward?.cash) b.cash += Math.round(s.reward.cash * (hand ? 1 : st.tuning.roads.npcReward));
    const done = step >= arc.steps.length;
    if (hand) {
      st.meta.arcSteps = (st.meta.arcSteps ?? 0) + 1;
      if (done) (st.meta.arcsDone ??= {})[arc.id] = st.tick;
    }
    if (done) { b.ambition = null; (b.roadsDone ??= []).push(arc.id); }
    const weight = hand ? (done ? 4.5 : 2.5) : done ? 3.5 : step >= 3 ? 1.6 : 0.4;
    logEvent(st, { type: done ? 'arc_done' : 'arc_step', who: [b.id], where: b.at, weight, hand, arc: arc.id, step, text: lens.text.arcStep(b, arc, step, done) });
    remember(st, b, { kind: 'arc', valence: done ? 1 : 0.7, text: s.text, weight: done ? 3 : 1.5 });
    if (done) break;
  }
}

// everyone not under the hand gets checked once a day; some pick a road by temperament
export function cityRoads(st, lens, api) {
  if (!lens.ambitions) return;
  for (const b of st.beings) {
    if (b.gone || b.id === st.possessed) continue;
    if (!b.ambition && !b.roadChecked) {
      b.roadChecked = true;
      const pick = lens.ambitionFor?.(st, api, b);
      if (pick) setAmbition(st, lens, b, pick);
    }
    tickAmbition(st, lens, api, b);
  }
}
