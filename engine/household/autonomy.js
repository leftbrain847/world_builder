// Free will. Every object advertises what it does for each need; a neighbor scores each option by how much the
// advertised gains would ease its current needs (urgency curve), adjusted for traits, mood, wants and distance,
// then picks among the top few with a little seeded randomness.
import { SIM, NEEDS } from './config.js';
import { rand, pickWeighted, randRange, randInt } from './rng.js';
import { dist } from './util.js';
import { itemOf, objectsOn, presentOn, traitsOf, traitFlag } from './world.js';
import { INTERACTIONS, labelOf } from './interactions.js';
import { gainScore, discomfort, decayMul } from './needs.js';
import { makeOrder, makeCtx, availability } from './actions.js';
import { centerOf, nearestOpen } from './grid.js';
import { freeSpots, isKind } from './objects.js';
import { socialAppeal, acceptChance } from './socials.js';
import { SOCIALS } from './game.js';
import { WANTS } from './game.js';

const A = SIM.autonomy;

function traitLike(nb, def) {
  let m = 1;
  for (const t of traitsOf(nb)) {
    if (t.likes?.[def.id] != null) m *= t.likes[def.id];
    if (def.category === 'skill' && t.likes?.skill) m *= t.likes.skill;
  }
  return m;
}

function wantBonus(nb, def, arg) {
  let b = 0;
  for (const w of nb.wants) {
    const d = WANTS[w.id]?.deed;
    if (!d) continue;
    if ((d.type === 'do' || d.type === 'social') && d.id === def.id) b += 9;
    if (d.type === 'skill_up' && def.skill && (!d.skill || d.skill === def.skill.name)) b += 5;
    if (d.type === 'skill_up' && def.argIsSkill && arg && d.skill === arg) b += 6;
  }
  return b;
}

// score of advertised gains for this neighbor right now
export function scoreAds(nb, ads, like = 1) {
  let s = 0;
  for (const [need, gain] of Object.entries(ads || {})) {
    if (!gain) continue;
    if (NEEDS.includes(need)) s += gainScore(nb, need, gain * (gain > 0 ? like : 1));
    else s += gain * 0.6; // direct scores (e.g. baby care)
  }
  return s;
}

const PHYSIO = ['hunger', 'energy', 'bladder'];

function candidateScore(world, nb, def, ctx, d) {
  let ads = {};
  try { ads = { ...(typeof def.ads === 'function' ? def.ads(ctx) : def.ads || {}) }; } catch { ads = {}; }
  const est = def.est ?? A.defaultEstimate;
  // what it costs: draining effects count against it
  for (const [need, v] of Object.entries(def.fx || {})) if (v < 0) ads[need] = (ads[need] || 0) + v * Math.min(est, 60);
  const like = Math.min(A.maxLike, traitLike(nb, def));
  let s = scoreAds(nb, ads, like);
  // mood: an unhappy neighbor chases fun a little more
  if (nb.mood < -20 && ads.fun > 0) s *= 1.15;
  const bonus = def.bonus ? def.bonus(ctx) : 0;
  s += bonus * (bonus > 0 ? like : 1) + wantBonus(nb, def, ctx.arg);
  // body first: when hungry, exhausted or bursting, hobbies, chores and chit-chat wait
  const servesBody = PHYSIO.some((n) => (ads[n] || 0) > 0) || def.urgent;
  if (!servesBody) {
    const low = Math.min(...PHYSIO.map((n) => nb.needs[n]));
    s *= Math.max(A.bodyGateMin, Math.min(1, (low - 8) / A.bodyGateRange));
  }
  // lookahead: needs keep falling while this takes its time; and a body need already near empty is being neglected
  s -= lookahead(world, nb, def, ads, est);
  for (const n of PHYSIO) if ((ads[n] || 0) <= 0 && nb.needs[n] < SIM.needs.urgentBelow) s -= discomfort(n, nb.needs[n]) * A.neglectWeight;
  // variety: the same activity again and again loses its shine (needs are exempt)
  if (def.category !== 'need' && def.category !== 'care' && !def.urgent) s /= 1 + (nb.recent?.[def.id] || 0) / A.boredomMinutes;
  if (s <= 0) return 0;
  s *= A.distanceHalf / (A.distanceHalf + d);
  s *= 1 + A.noise * (rand(world) * 2 - 1);
  return s;
}

function lookahead(world, nb, def, ads, est) {
  let pen = 0;
  const sleeping = !!def.sleeps;
  for (const n of PHYSIO) {
    if ((ads[n] || 0) > 0) continue;
    let rate = (SIM.needs.decayPerHour[n] / 60) * decayMul(world, nb, n);
    if (sleeping) rate *= SIM.needs.sleepingMul[n] ?? 1;
    const v = nb.needs[n];
    pen += discomfort(n, Math.max(0, v - rate * est)) - discomfort(n, v);
  }
  return pen * A.lookaheadWeight;
}

function failedRecently(nb, key, t) { return nb.autoFail && nb.autoFail[key] > t; }

export function chooseAction(world, nb) {
  const lotObjs = objectsOn(world, nb.at);
  const fire = lotObjs.find((o) => o.state?.fire);
  if (fire && (nb.age === 'child' || !!nb.visit)) return panicOrder(world, nb, fire);
  const cands = candidates(world, nb, lotObjs);
  const order = pickFrom(world, nb, cands, fire);
  // during a fire, anyone not fighting it runs from it
  if (fire && !INTERACTIONS[order.base]?.urgent) return panicOrder(world, nb, fire);
  return order;
}

// every option free will sees right now, scored: [{ s, order, key }] (also handy for a debug overlay)
export function scoreOptions(world, nid) {
  const nb = world.neighbors[nid];
  const saved = world.rng.s;
  const out = candidates(world, nb, objectsOn(world, nb.at)).sort((a, b) => b.s - a.s)
    .map((c) => ({ id: c.order.id, target: c.order.target, score: Math.round(c.s * 10) / 10 }));
  world.rng.s = saved; // looking must not change the future
  return out;
}

function candidates(world, nb, lotObjs) {
  const cands = [];
  const guest = !!nb.visit;
  const consider = (id, target, d, extra = {}) => {
    const def = INTERACTIONS[id.split(':')[0]];
    if (!def || !def.autonomous || def.player || def.hidden) return;
    if (guest && !def.guests && def.category !== 'social') return;
    if (nb.npc && !guest) return;
    const key = `${id}@${target.id || target.kind}`;
    if (failedRecently(nb, key, world.t)) return;
    const order = { id, base: def.id, arg: extra.arg ?? null, target, by: 'auto' };
    const ctx = makeCtx(world, nb, order);
    if (def.resolveArg && !ctx.arg) { ctx.arg = def.resolveArg(ctx); order.arg = ctx.arg; if (!ctx.arg) return; }
    if (availability(def, ctx)) return;
    let s = candidateScore(world, nb, def, ctx, d);
    if (extra.mul) s *= extra.mul;
    if (s > 0) cands.push({ s, order, key });
  };

  // objects
  for (const o of lotObjs) {
    const item = itemOf(world, o);
    if (!item) continue;
    const d = dist(nb.pos, centerOf(o, item)) + Math.abs((o.level || 0) - (nb.pos.level || 0)) * SIM.move.levelTiles;
    const ids = new Set(item.interactions || []);
    for (const def of Object.values(INTERACTIONS)) if (def.implicit && def.applies?.(o, world)) ids.add(def.id);
    const anyFree = freeSpots(world, o, nb.id).length > 0;
    for (const id of ids) {
      const def = INTERACTIONS[id];
      if (!def) continue;
      // most things need a free spot on the object itself (anySpot: it finds a seat elsewhere, like watching a screen)
      if (!anyFree && !def.anySpot) continue;
      consider(id, { kind: 'object', id: o.id }, d);
      // argument variants free will may pick (e.g. studying the skill a want asks for)
      for (const arg of def.autoArgs?.(world, nb) || []) consider(`${id}:${arg}`, { kind: 'object', id: o.id }, d, { arg });
    }
  }
  // self (things done where one stands)
  for (const def of Object.values(INTERACTIONS)) {
    if (!def.on || !String(def.on).split('|').includes('self') && def.on !== 'any') continue;
    consider(def.id, { kind: 'self' }, 0);
  }
  // other neighbors: socials, and the game's care interactions for babies
  for (const other of presentOn(world, nb.at)) {
    if (other.id === nb.id) continue;
    const d = dist(nb.pos, other.pos);
    if (other.age === 'baby') {
      if (guest || nb.household !== other.household) continue;
      for (const def of Object.values(INTERACTIONS)) if (def.on === 'neighbor' && def.applies?.(other)) consider(def.id, { kind: 'neighbor', id: other.id }, d);
      continue;
    }
    if (other.action?.sleeping || other.away) continue;
    for (const id of Object.keys(SOCIALS)) {
      const appeal = socialAppeal(world, nb, other, id);
      if (!appeal) continue;
      const p = acceptChance(world, nb, other, SOCIALS[id], id);
      consider(id, { kind: 'neighbor', id: other.id }, d, { mul: appeal * (0.4 + 0.6 * p) * A.socialBase });
    }
  }

  return cands;
}

function pickFrom(world, nb, cands, fire) {
  if (!cands.length) return fire ? panicOrder(world, nb, fire) : idleOrder(world, nb);
  cands.sort((a, b) => b.s - a.s);
  const best = cands[0].s;
  if (best < A.minScore) return idleOrder(world, nb);
  const top = cands.filter((c) => c.s >= best * A.keepWithin).slice(0, A.topK);
  const chosen = pickWeighted(world, top, (c) => c.s * c.s);
  const o = makeOrder(world, nb, chosen.order.id, chosen.order.target, 'auto');
  o.arg = chosen.order.arg ?? o.arg;
  o.key = chosen.key;
  o.score = Math.round(chosen.s * 10) / 10;
  return o;
}

export function noteAutoFail(world, nb, order) {
  if (!order?.key) return;
  nb.autoFail = nb.autoFail || {};
  nb.autoFail[order.key] = world.t + 30;
  // forget old entries
  for (const k of Object.keys(nb.autoFail)) if (nb.autoFail[k] <= world.t) delete nb.autoFail[k];
}

function idleOrder(world, nb) {
  const [lo, hi] = A.idleMinutes;
  const dur = randRange(world, lo, hi);
  if (rand(world) < 0.5 && nb.at) {
    const target = { x: nb.pos.x + randRange(world, -4, 4), z: nb.pos.z + randRange(world, -4, 4), level: nb.pos.level || 0 };
    const lot = world.lots[nb.at];
    target.x = Math.max(0.5, Math.min(lot.w - 0.5, target.x));
    target.z = Math.max(0.5, Math.min(lot.d - 0.5, target.z));
    const others = presentOn(world, nb.at).filter((n) => n.id !== nb.id);
    const pt = nearestOpen(world, nb.at, nb.pos.level || 0, target, (x, z) => others.some((n) => Math.floor(n.pos.x) === x && Math.floor(n.pos.z) === z));
    return makeOrder(world, nb, 'wander', { kind: 'self' }, 'auto', { pt: { ...pt, level: nb.pos.level || 0 }, dur, anim: pickIdleAnim(world, nb) });
  }
  return makeOrder(world, nb, 'idle', { kind: 'self' }, 'auto', { dur, anim: pickIdleAnim(world, nb) });
}

function pickIdleAnim(world, nb) {
  if (nb.mood < -45) return 'cry';
  if (rand(world) < traitFlag(nb, 'idleLaugh', 0)) return 'laugh';
  return rand(world) < 0.3 ? 'think' : 'idle';
}

function panicOrder(world, nb, fire) {
  const item = itemOf(world, fire);
  const c = centerOf(fire, item);
  const away = { x: nb.pos.x + Math.sign(nb.pos.x - c.x || 1) * randInt(world, 3, 5), z: nb.pos.z + Math.sign(nb.pos.z - c.z || 1) * randInt(world, 3, 5) };
  const lot = world.lots[nb.at];
  away.x = Math.max(0.5, Math.min(lot.w - 0.5, away.x));
  away.z = Math.max(0.5, Math.min(lot.d - 0.5, away.z));
  return makeOrder(world, nb, 'panic', { kind: 'self' }, 'auto', { pt: { ...nearestOpen(world, nb.at, nb.pos.level || 0, away), level: nb.pos.level || 0 } });
}

export { labelOf, isKind };
