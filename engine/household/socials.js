// Social interactions between neighbors: availability, acceptance, outcomes, and the big life steps
// (partner, engaged, married, moving in, trying for a baby).
import { actionLabel } from './text.js';
import { SIM } from './config.js';
import { SOCIALS } from './game.js';
import { TRAITS } from './game.js';
import { REWARDS } from './game.js';
import { rand, chance, randInt } from './rng.js';
import { clamp, dist } from './util.js';
import { emit, fullName, traitsOf, hasTrait, presentOn, traitFlag } from './world.js';
import { getRel, hasFlag, setFlag, adjustRel, romanceEligible, partnerOf, isFamily } from './relationships.js';
import { addNeed } from './needs.js';
import { addMoodlet } from './mood.js';
import { practice } from './skills.js';
import { noteDeed } from './wants.js';
import { endAction, makeOrder } from './actions.js';
import { INTERACTIONS } from './interactions.js';
import { moveIn, conceive } from './life.js';
import { sendHome } from './visitors.js';

function busyReason(other) {
  if (other.age === 'baby') return 'too_young';
  if (other.away) return 'not_here';
  const a = other.action;
  if (!a) return null;
  if (a.sleeping) return 'sleeping';
  const def = INTERACTIONS[a.base];
  if (def?.uninterruptible || def?.urgent) return 'busy';
  if (a.base === 'respond' || def?.category === 'social' && a.phase === 'do') return 'busy_talking';
  if (def?.private && a.phase === 'do') return 'busy';
  return null;
}

// can actor do social s with other? null or a reason
export function socialGate(world, nb, other, s, id) {
  if (!other || other.id === nb.id) return 'not_possible';
  const r = getRel(world, nb.id, other.id, false);
  const f = r?.friendship || 0, ro = r?.romance || 0;
  // who may be romantic with whom comes first, so menus hide these rather than show them greyed out
  if (s.romantic && !romanceEligible(world, nb, other)) return 'not_appropriate';
  if (s.maxKnown && hasFlag(r, 'met') && f > 10) return 'already_met';
  if (s.minFriendship != null && f < s.minFriendship) return 'not_close';
  if (s.maxFriendship != null && f > s.maxFriendship) return 'no_need';
  if (s.minRomance != null && ro < s.minRomance) return 'not_enough_romance';
  if (s.needsGrudge && !hasFlag(r, 'grudge') && f >= 0) return 'no_grudge';
  switch (s.needs) {
    case 'partner': if (!hasFlag(r, 'partner') || hasFlag(r, 'engaged') || hasFlag(r, 'married')) return 'need_partner'; break;
    case 'engaged': if (!hasFlag(r, 'engaged')) return 'need_engaged'; break;
    case 'close':
      if (nb.household === other.household) return 'live_together';
      if (!(hasFlag(r, 'partner') || f >= SIM.social.labels.bestFriend)) return 'need_close';
      if ((world.households[nb.household]?.members.length || 0) >= SIM.social.householdMax) return 'household_full';
      if (nb.at !== nb.lot) return 'only_home';
      break;
    case 'couple_home':
      if (!hasFlag(r, 'partner')) return 'need_partner';
      if (nb.household !== other.household) return 'need_live_together';
      if (nb.age !== 'adult' || other.age !== 'adult') return 'need_adults';
      if (nb.pregnant || other.pregnant || world.pending.some((p) => p.kind === 'adoption' && p.household === nb.household)) return 'expecting';
      if ((world.households[nb.household]?.members.length || 0) >= SIM.social.householdMax) return 'household_full';
      break;
    case 'visitor': if (!other.visit) return 'not_guest'; break;
    default: break;
  }
  return busyReason(other);
}

export function acceptChance(world, nb, other, s, id) {
  if (s.always) return 1;
  const S = SIM.social;
  const r = getRel(world, nb.id, other.id, false);
  let p = (s.accept ?? S.acceptBase) + (r?.friendship || 0) * S.acceptPerFriendship + other.mood * S.acceptPerMood;
  if (s.romantic || s.category === 'romantic') p += (r?.romance || 0) * S.acceptPerRomance;
  for (const t of traitsOf(other)) {
    p += t.social?.accept || 0;
    if (t.likes?.[id]) p += (t.likes[id] - 1) * 0.12;
  }
  for (const perk of nb.perks || []) p += REWARDS[perk]?.perk?.accept || 0;
  p += Math.min(10, nb.skills[SIM.social.skill] || 0) * 0.015;
  if (nb.needs.hygiene < 20) p -= S.smellyPenalty;
  if (s.romantic) {
    const op = partnerOf(world, other.id);
    if (op && op !== nb.id) p -= 0.55;
  }
  return clamp(p, 0.03, 0.97);
}

function deltaMul(world, nb, other, s, id) {
  let f = 1, ro = 1;
  for (const t of traitsOf(other)) {
    if (t.likes?.[id]) f *= t.likes[id] > 1 ? 1 + (t.likes[id] - 1) * 0.4 : t.likes[id];
    if (s.category === 'mean') f *= t.social?.meanMul || 1;
  }
  for (const t of traitsOf(nb)) {
    f *= t.social?.friendshipMul || 1;
    ro *= t.social?.romanceMul || 1;
    if (isFamily(world, nb.id, other.id)) f *= t.social?.familyMul || 1;
  }
  f *= 1 + Math.min(10, nb.skills[SIM.social.skill] || 0) * 0.04;
  return { f, ro };
}

function socialDuration(world, s) {
  if (s.minutes) return s.minutes;
  const [a, b] = SIM.social.durationMinutes;
  return randInt(world, a, b);
}

export function socialDefs() {
  const defs = {};
  for (const [id, s] of Object.entries(SOCIALS)) {
    defs[id] = {
      label: s.label, anim: s.anim, ages: ['child', 'teen', 'adult', 'elder'], category: 'social', on: 'neighbor',
      autonomous: !!s.autonomous, player: !s.autonomous, social: s,
      applies: (other) => other.age !== 'baby',
      check: (ctx) => socialGate(ctx.world, ctx.nb, ctx.other, s, id),
      ads: (ctx) => ({ social: 24 * (s.social || 1), fun: s.fun ? 16 : 0 }),
      plan: (ctx) => [{ neighbor: ctx.other.id, dur: socialDuration(ctx.world, s), anim: s.anim }],
      arrive: (ctx, act) => socialArrive(ctx, act, s, id),
      tick: (ctx, act, m) => {
        const S = SIM.social;
        const k = (s.social || 1) * (act.data.accepted ? 1 : 0.3);
        addNeed(ctx.nb, 'social', S.socialPerMinute * k * m);
        if (ctx.other) addNeed(ctx.other, 'social', S.socialPerMinute * k * m);
        if (s.fun && act.data.accepted) { addNeed(ctx.nb, 'fun', s.fun * S.funPerMinuteFunny * m); if (ctx.other) addNeed(ctx.other, 'fun', s.fun * S.funPerMinuteFunny * m); }
        if (s.category === 'mean') addNeed(ctx.other || ctx.nb, 'fun', -0.3 * m);
        if (SIM.social.skill) practice(ctx.world, ctx.nb, SIM.social.skill, m, SIM.social.skillRate);
      },
      done: (ctx, act) => socialDone(ctx, act, s, id),
    };
  }
  return defs;
}

function socialArrive(ctx, act, s, id) {
  const { world, nb, other } = ctx;
  if (!other) return 'gone';
  const gate = socialGate(world, nb, other, s, id);
  if (gate) return gate;
  const p = acceptChance(world, nb, other, s, id);
  act.data.accepted = chance(world, p);
  const st = act.stages[act.stage];
  if (!act.data.accepted) { st.dur = Math.max(2, Math.round(st.dur / 2)); act.anim = s.romantic ? 'talk' : s.anim; }
  // pull the other neighbor in
  if (other.action) {
    const prev = other.action;
    if (prev.by === 'player') other.queue.unshift(makeOrder(world, other, prev.id, prev.target, 'player'));
    endAction(world, other, 'social');
  }
  const reply = act.data.accepted ? s.reply : (s.category === 'romantic' || s.category === 'special' ? 'wave' : 'argue');
  other.action = {
    uid: world.nextId++, id: 'respond', base: 'respond', arg: null, target: { kind: 'neighbor', id: nb.id }, by: 'auto', label: actionLabel('respond', { first: nb.first }),
    stages: [{ here: true, dur: st.dur + 0.5, anim: reply, goal: { ...other.pos } }], stage: 0, main: 0, phase: 'do', anim: reply,
    elapsed: 0, data: {}, started: world.t, doSince: world.t, partner: nb.id, sleeping: false, decayMul: null, repaths: 0,
  };
  other.path = [];
  other.facing = Math.atan2(nb.pos.x - other.pos.x, nb.pos.z - other.pos.z);
  act.partner = other.id;
  return null;
}

function socialDone(ctx, act, s, id) {
  const { world, nb, other } = ctx;
  if (!other) return;
  if (other.action?.base === 'respond' && other.action.partner === nb.id) { other.action = null; other.thinkAt = world.t; }
  const r = getRel(world, nb.id, other.id);
  const firstMeet = !hasFlag(r, 'met');
  const ok = act.data.accepted;
  const { f, ro } = deltaMul(world, nb, other, s, id);
  const M = s.moodlets || {};
  if (ok) {
    adjustRel(world, nb.id, other.id, { friendship: (s.friendship || 0) * (s.friendship > 0 ? f : f), romance: (s.romance || 0) * ro });
    if (M.actor) addMoodlet(world, nb, M.actor);
    if (M.target) addMoodlet(world, other, M.target);
    noteDeed(world, nb, { type: 'social', id });
  } else {
    adjustRel(world, nb.id, other.id, { friendship: s.rejectFriendship || 0, romance: s.rejectRomance || 0 });
    if (M.actorReject) addMoodlet(world, nb, M.actorReject);
    if (M.targetReject) addMoodlet(world, other, M.targetReject);
    if (s.category === 'romantic' || s.category === 'special') {
      emit(world, 'rejected', nb.id, { with: other.id, social: s.label, id });
    }
  }
  if (firstMeet) for (const x of [nb, other]) noteDeed(world, x, { type: 'meet' });
  if (s.category === 'mean') setFlag(getRel(world, nb.id, other.id), 'grudge');
  if (s.forgives && ok) setFlag(getRel(world, nb.id, other.id), 'grudge', false);
  if (ok) lifeSteps(world, nb, other, s);
  if (ok && (s.category === 'romantic') ) jealousy(world, nb, other);
}

// what an accepted social does to the pair, by its effect: kiss, engage, marry, move_in, conceive, send_home;
// romanceStep: it can turn a close pair into partners
function lifeSteps(world, nb, other, s) {
  const r = getRel(world, nb.id, other.id);
  const S = SIM.social;
  const fx = s.effect;
  if (fx === 'kiss') {
    nb.stats.kisses++; other.stats.kisses++;
    if (!hasFlag(r, 'kissed')) {
      setFlag(r, 'kissed');
      addMoodlet(world, nb, 'first_kiss'); addMoodlet(world, other, 'first_kiss');
      emit(world, 'kiss', nb.id, { with: other.id });
    }
  }
  if (s.romanceStep && !hasFlag(r, 'partner') && r.romance >= S.partnerAt.romance && r.friendship >= S.partnerAt.friendship) {
    const pa = partnerOf(world, nb.id), pb = partnerOf(world, other.id);
    if (!pa && !pb) {
      setFlag(r, 'partner');
      emit(world, 'partner', nb.id, { with: other.id });
      noteDeed(world, nb, { type: 'rel', label: 'partner' }); noteDeed(world, other, { type: 'rel', label: 'partner' });
    }
  }
  if (fx === 'engage') {
    setFlag(r, 'engaged');
    emit(world, 'engaged', nb.id, { with: other.id });
    noteDeed(world, nb, { type: 'rel', label: 'engaged' }); noteDeed(world, other, { type: 'rel', label: 'engaged' });
  }
  if (fx === 'marry') {
    setFlag(r, 'engaged', false); setFlag(r, 'married');
    emit(world, 'married', nb.id, { with: other.id });
    noteDeed(world, nb, { type: 'rel', label: 'married' }); noteDeed(world, other, { type: 'rel', label: 'married' });
  }
  if (fx === 'move_in') moveIn(world, other.id, nb.household);
  if (fx === 'conceive') {
    if (chance(world, SIM.family.pregnancyChance)) conceive(world, nb, other);
    else emit(world, 'try_baby', nb.id, { with: other.id });
  }
  if (fx === 'send_home' && other.visit) sendHome(world, other);
}

function jealousy(world, nb, other) {
  for (const [a, b] of [[nb, other], [other, nb]]) {
    const p = partnerOf(world, a.id);
    if (!p || p === b.id) continue;
    const P = world.neighbors[p];
    if (!P || P.at !== a.at || dist(P.pos, a.pos) > 10) continue;
    adjustRel(world, P.id, a.id, { friendship: -15, romance: -20 });
    addMoodlet(world, P, 'angry');
    emit(world, 'jealous', P.id, { with: a.id, third: b.id });
  }
}

// free will: which socials make sense with this person, and how much it wants them
export function socialAppeal(world, nb, other, id) {
  const s = SOCIALS[id];
  const r = getRel(world, nb.id, other.id, false);
  const f = r?.friendship || 0, ro = r?.romance || 0;
  const met = hasFlag(r, 'met');
  if (s.introduces) return met ? 0 : 1.6; // the one social for strangers
  if (!met) return 0;
  let w = s.autoWeight ?? 1;
  if (s.category === 'romantic') {
    const committed = partnerOf(world, nb.id);
    if (committed && committed !== other.id) return 0;
    if (partnerOf(world, other.id) && partnerOf(world, other.id) !== nb.id) return 0;
    const lean = ro >= 15 || traitFlag(nb, 'romanceLean', false) || (f >= 45 && rand(world) < 0.25);
    if (!lean) return 0;
    w = 0.7 + ro / 60;
  }
  if (s.category === 'mean') {
    const nasty = traitFlag(nb, 'meanLean', false);
    if (!(f < -25 || (nasty && (f < 10 || nb.mood < -20)))) return 0;
    w = 0.6;
  }
  if (s.forgives) w *= traitFlag(nb, 'forgiveMul', 1);
  // small talk is for acquaintances (smallTalk); deeper things grow with friendship (closeness)
  if (s.smallTalk && f > 50) w *= 0.7;
  if (s.closeness) w *= 0.8 + f / 100;
  for (const t of traitsOf(nb)) if (t.likes?.social) w *= t.likes.social;
  return w;
}

export { SOCIALS, TRAITS };
