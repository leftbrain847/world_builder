// Wants (three small wishes at a time), aspiration milestones, the lifetime wish and reward points.
import { SIM } from './config.js';
import { ASPIRATIONS, WANTS, TRAIT_WANTS, REWARDS, GAME } from './game.js';
import { rand } from './rng.js';
import { emit, fullName, earn } from './world.js';
import { addMoodlet } from './mood.js';
import { friendCount, labelsOf } from './relationships.js';

// a want template with skill: '<id>' asks for the next level of that skill ({level} in its text)
const SKILL_OF = new Proxy({}, { get: (_, id) => WANTS[id]?.skill });

function wantAllowed(world, nb, id) {
  const w = WANTS[id];
  if (!w) return false;
  if (w.ages && !w.ages.includes(nb.age)) return false;
  if (w.needsCareer && !nb.career) return false;
  const hh = world.households[nb.household];
  if (w.needsBills && !(hh?.bills > 0)) return false;
  if (w.needsBaby && !(hh?.members || []).some((m) => world.neighbors[m]?.age === 'baby')) return false;
  if (w.romantic && !(nb.age === 'teen' || nb.age === 'adult' || nb.age === 'elder')) return false;
  if (SKILL_OF[id] && Math.floor(nb.skills[SKILL_OF[id]]) >= SIM.skills.max) return false;
  if (nb.wants.some((x) => x.id === id)) return false;
  return true;
}

function makeWant(world, nb, id) {
  const tpl = WANTS[id];
  const want = { id, text: tpl.text, points: tpl.points, since: world.t };
  const skill = SKILL_OF[id];
  if (skill) {
    want.level = Math.floor(nb.skills[skill]) + 1;
    want.text = tpl.text.replace('{level}', String(want.level));
    want.points = tpl.points + 40 * want.level;
  }
  if (tpl.deed.type === 'earn') want.progress = 0;
  return want;
}

export function rollWants(world, nb) {
  if (nb.age === 'baby' || nb.deceased || nb.npc) return;
  const asp = ASPIRATIONS[nb.aspiration];
  const pool = [...(asp?.wants || [])];
  for (const t of nb.traits) for (const w of TRAIT_WANTS[t] || []) pool.push(w);
  pool.push(...GAME.commonWants); // wants anyone can roll
  let guard = 0;
  while (nb.wants.length < SIM.wants.slots && guard++ < 40) {
    const id = pool[Math.floor(rand(world) * pool.length)];
    if (wantAllowed(world, nb, id)) nb.wants.push(makeWant(world, nb, id));
  }
}

// a new morning: maybe swap an old want
export function morningWants(world, nb) {
  if (nb.age === 'baby' || nb.npc) return;
  nb.wants = nb.wants.filter((w) => !(world.t - w.since > 1440 && rand(world) < SIM.wants.rerollChanceMorning));
  rollWants(world, nb);
}

function deedMatches(want, deed) {
  const tpl = WANTS[want.id];
  if (!tpl) return false;
  const d = tpl.deed;
  if (d.type !== deed.type) return false;
  switch (d.type) {
    case 'do': case 'social': return d.id === deed.id;
    case 'skill_up': return (!d.skill || d.skill === deed.skill) && (!want.level || deed.level >= want.level);
    case 'rel': return d.label === deed.label;
    case 'earn': want.progress = (want.progress || 0) + (deed.amount || 0); return want.progress >= d.amount;
    default: return true;
  }
}

// something happened to nb: fulfil matching wants
export function noteDeed(world, nb, deed) {
  if (!nb || nb.npc || nb.age === 'baby') return;
  const done = nb.wants.filter((w) => deedMatches(w, deed));
  if (!done.length) return;
  nb.wants = nb.wants.filter((w) => !done.includes(w));
  for (const w of done) {
    nb.points += w.points;
    addMoodlet(world, nb, 'want_fulfilled');
    emit(world, 'want', nb.id, { points: w.points, goal: w.text });
  }
  nb.wantRefillAt = world.t + SIM.wants.refillAfter;
}

export function goalMet(world, nb, goal) {
  switch (goal.type) {
    case 'skill': return (nb.skills[goal.skill] || 0) >= goal.level;
    case 'skills': return Object.values(nb.skills).filter((v) => v >= goal.level).length >= goal.count;
    case 'funds': return (world.households[nb.household]?.funds || 0) >= goal.amount;
    case 'friends': return friendCount(world, nb.id) >= goal.count;
    case 'career': return (nb.career?.level || 0) >= goal.level;
    case 'stat': return (nb.stats[goal.stat] || 0) >= goal.count;
    case 'children': return Object.values(world.neighbors).filter((n) => n.parents.includes(nb.id)).length >= goal.count;
    case 'rel':
      return Object.values(world.rels).some((r) => (r.a === nb.id || r.b === nb.id) && labelsOf(world, r).includes(goal.label));
    default: return false;
  }
}

// a new person's milestones and wish that are already true (a parent's "have a child") are simply done
export function settleAspiration(world, nb) {
  const asp = ASPIRATIONS[nb.aspiration];
  if (!asp || nb.npc) return;
  asp.milestones.forEach((m, i) => { if (!nb.milestones.includes(i) && goalMet(world, nb, m.goal)) nb.milestones.push(i); });
  const wish = asp.wishes.find((w) => w.id === nb.lifetimeWish);
  if (wish && goalMet(world, nb, wish.goal)) nb.wishDone = true;
}

export function checkAspiration(world, nb) {
  if (nb.npc || nb.age === 'baby' || nb.deceased) return;
  const asp = ASPIRATIONS[nb.aspiration];
  if (!asp) return;
  asp.milestones.forEach((m, i) => {
    if (nb.milestones.includes(i) || !goalMet(world, nb, m.goal)) return;
    nb.milestones.push(i);
    nb.points += m.points;
    addMoodlet(world, nb, 'milestone');
    emit(world, 'milestone', nb.id, { points: m.points, goal: m.text });
  });
  const wish = asp.wishes.find((w) => w.id === nb.lifetimeWish);
  if (wish && !nb.wishDone && goalMet(world, nb, wish.goal)) {
    nb.wishDone = true;
    nb.points += 5000;
    addMoodlet(world, nb, 'lifetime_wish');
    emit(world, 'wish', nb.id, { points: 5000, goal: wish.text });
  }
}

export function aspirationOf(world, nid) {
  const nb = world.neighbors[nid];
  const asp = ASPIRATIONS[nb?.aspiration];
  if (!asp) return null;
  const wish = asp.wishes.find((w) => w.id === nb.lifetimeWish);
  return {
    id: nb.aspiration, label: asp.label, desc: asp.desc, points: nb.points,
    milestones: asp.milestones.map((m, i) => ({ text: m.text, points: m.points, done: nb.milestones.includes(i) })),
    wish: wish ? { id: wish.id, text: wish.text, done: nb.wishDone } : null,
    wants: nb.wants.map((w) => ({ id: w.id, text: w.text, points: w.points })),
  };
}

// spend reward points: returns { ok, reason }
export function buyReward(world, nid, rid) {
  const nb = world.neighbors[nid];
  const r = REWARDS[rid];
  if (!nb || !r) return { ok: false, reason: 'unknown_reward' };
  if (r.perk && nb.perks.includes(rid)) return { ok: false, reason: 'have_it' };
  if (nb.points < r.cost) return { ok: false, reason: 'need_points' };
  nb.points -= r.cost;
  if (r.perk) nb.perks.push(rid);
  if (r.gift?.funds) earn(world, nb.household, r.gift.funds, null);
  if (r.gift?.moodlet) addMoodlet(world, nb, r.gift.moodlet);
  emit(world, 'reward', nid, { reward: r.id || null, label: r.label });
  return { ok: true };
}
