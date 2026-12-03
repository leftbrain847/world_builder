// Mood = needs + moodlets + personality. Moodlets are timed buffs/debuffs with text.
import { moodText } from './text.js';
import { SIM, NEEDS } from './config.js';
import { clamp } from './util.js';
import { MOODLETS } from './game.js';
import { traitsOf } from './world.js';

export function addMoodlet(world, nb, id, { minutes, amount, mul = 1 } = {}) {
  const def = MOODLETS[id];
  if (!def) return null;
  const len = minutes ?? (def.minutes || SIM.mood.needMoodletEvery * 2);
  const amt = Math.round((amount ?? def.amount) * mul);
  const until = world.t + len;
  const have = nb.moodlets.find((m) => m.id === id);
  if (have) { have.until = Math.max(have.until, until); have.amount = amt; return have; }
  const m = { id, amount: amt, until, since: world.t };
  nb.moodlets.push(m);
  return m;
}

export function removeMoodlet(nb, id) { nb.moodlets = nb.moodlets.filter((m) => m.id !== id); }
export const hasMoodlet = (nb, id) => nb.moodlets.some((m) => m.id === id);

export function expireMoodlets(world, nb) {
  if (nb.moodlets.some((m) => m.until <= world.t)) nb.moodlets = nb.moodlets.filter((m) => m.until > world.t);
}

// need-driven moodlets, held while the condition lasts
const NEED_MOODLETS = [
  ['hunger', 8, 'starving', 'below'], ['hunger', 22, 'hungry', 'below'],
  ['energy', 8, 'exhausted', 'below'], ['energy', 22, 'sleepy', 'below'],
  ['bladder', 15, 'bursting', 'below'], ['hygiene', 20, 'smelly', 'below'],
  ['fun', 18, 'bored', 'below'], ['social', 18, 'lonely', 'below'], ['comfort', 15, 'uncomfortable', 'below'],
  ['room', 25, 'dreary_room', 'below'], ['room', 85, 'lovely_room', 'above'],
];

export function syncNeedMoodlets(world, nb) {
  const hold = SIM.mood.needMoodletEvery * 2;
  const seen = new Set();
  for (const [need, at, id, dir] of NEED_MOODLETS) {
    // only the strongest of a pair (starving beats hungry)
    const on = dir === 'below' ? nb.needs[need] < at : nb.needs[need] > at;
    if (on && !seen.has(need + dir)) { addMoodlet(world, nb, id, { minutes: hold }); seen.add(need + dir); }
    else if (hasMoodlet(nb, id) && (!on || seen.has(need + dir))) removeMoodlet(nb, id);
  }
}

function needContribution(v) {
  // -1 .. 1, with lows hurting more than highs help
  return v >= 50 ? (v - 50) / 50 : -Math.pow((50 - v) / 50, 0.85);
}

export function computeMood(nb) {
  const M = SIM.mood;
  let wsum = 0, acc = 0, low = 0;
  for (const n of NEEDS) {
    const w = SIM.needs.weight[n];
    wsum += w;
    acc += w * needContribution(nb.needs[n]);
    if (nb.needs[n] < M.lowNeedPenaltyBelow) low += M.lowNeedPenalty;
  }
  let buffs = 0;
  for (const m of nb.moodlets) buffs += m.amount;
  for (const t of traitsOf(nb)) buffs += t.mood || 0;
  // moodlets stack with diminishing returns, so a pile of small buffs can not pin mood at the top
  const cap = M.moodletCap;
  const mood = (acc / wsum) * M.needScale - low + cap * Math.tanh(buffs / cap);
  return clamp(Math.round(mood), -100, 100);
}

export function moodLabel(v) {
  for (const l of SIM.mood.labels) if (v >= l.min) return l;
  return SIM.mood.labels[SIM.mood.labels.length - 1];
}

// for the UI: { value, id, label, moodlets: [{ id, label, text, amount, minutesLeft, good }] }
export function moodOf(world, nid) {
  const nb = world.neighbors[nid];
  if (!nb) return null;
  const l = moodLabel(nb.mood);
  return {
    value: nb.mood, id: l.id, label: moodText(l.id),
    moodlets: nb.moodlets.map((m) => ({
      id: m.id, label: MOODLETS[m.id]?.label || m.id, text: MOODLETS[m.id]?.text || '', amount: m.amount,
      minutesLeft: MOODLETS[m.id]?.minutes ? Math.max(0, Math.round(m.until - world.t)) : null, good: m.amount >= 0,
    })).sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount)),
  };
}
