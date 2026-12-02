// world_builder mold: the engine every lens pours into.
// Eight primitives in three groups:
//   world   - land, things
//   people  - beings, bonds, beliefs
//   history - events, time and chance, the director
// Everything else (leaders, feuds, movements, enterprises) is a combination of these.
// The whole world is one plain, serialisable object. Same seed + same nudges = same history.

import { initSkills, skillDefs, gainXp, awardXp, mod, skillLevel, totalLevel, tickQuests, checkMilestones, choosePendingPerk, resolvePending, handBonus, tickMoments, chooseMoment, setAmbition, tickAmbition, cityRoads } from './skills.js';
export { xpForLevel, skillLevel, totalLevel, mod, MOD_KEYS, handLevelOf, handXpFor, handBonus, momentOdds } from './skills.js';

import { lifeStep, childSafe, setLifeApi } from './life.js';
import { eraStep } from './eras.js';
export { die } from './life.js';

// bump whenever the same seed and touches would play out differently (shared links say so when they differ)
export const HISTORY_VERSION = 3; // 2: family rules (canCouple, first jobs, unique names); 3: rapport with the hand, and the top rung forks
export const TICKS_PER_DAY = 144; // one tick = 10 game minutes

// ---------------------------------------------------------------- time and chance
export function makeRng(seed) {
  let s = (hashString(String(seed)) || 1) >>> 0;
  return { s };
}
export function rand(state) {
  // mulberry32, state lives inside the world so replays reproduce every roll
  let t = (state.rng.s = (state.rng.s + 0x6d2b79f5) >>> 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
export const chance = (st, p) => rand(st) < p;
export const pick = (st, arr) => arr[Math.floor(rand(st) * arr.length)];
export function pickWeighted(st, items, weightOf) {
  let total = 0;
  for (const it of items) total += Math.max(0, weightOf(it));
  if (total <= 0) return null;
  let r = rand(st) * total;
  for (const it of items) {
    r -= Math.max(0, weightOf(it));
    if (r <= 0) return it;
  }
  return items[items.length - 1];
}
export function hashString(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}
const clamp = (v, lo = 0, hi = 1) => (v < lo ? lo : v > hi ? hi : v);
export const hourOf = (tick) => Math.floor((tick % TICKS_PER_DAY) / 6);
export const dayOf = (tick) => Math.floor(tick / TICKS_PER_DAY);

// ---------------------------------------------------------------- knobs (all reconfigurable)
export const DEFAULT_TUNING = {
  walkTilesPerTick: 5,
  encounterChance: 0.035, // per being per tick while at a place with others
  gossipChance: 0.5,
  hungerPerTick: 1 / 60,
  restPerTick: 1 / 110,
  socialPerTick: 1 / 80,
  memoryCap: 40,
  traitDrift: 0.04, // how far one formative memory can move a trait (rung 2+)
  ladder: { remember: 6, reflect: 16, noticeOddities: 2, forkOddities: 5, forkBelief: 0.5, sense: { trait: 'intuition', base: 0.5, weight: 1 } }, // the top rung is a fork (see climbLadder); sense: every rung's bar is divided by (base + weight * trait), so the keen wake sooner
  // rapport: what the hand has been to each person. The lens scores each touch (onNudgeOutcome); the mold keeps the number in bounds
  rapport: {
    min: -1, max: 1,
    partner: 0.5, wary: -0.5, // at the top rung, rapport past these decides the fork; in between they stay Noticing
    fadeGood: 1, fadeBad: 0.99, // daily: old hurts fade a little, kindness is kept
    canTurn: true, // someone at the top can turn the other way if rapport crosses the other threshold
    waryRefuse: 0.7, // chance a wary person walks out of a move
    partnerResistMult: 0.25, // perks that shrug off the hand (resistHand) work this much on a partner: they choose to go along
    partnerStay: 18, // extra ticks a moved partner stays put: they follow through
    momentBonus: 0.1, momentPenalty: 0.1, // choice-card checks: easier for a partner, harder for the wary
  },
  director: {
    newPlayerTicks: 2 * TICKS_PER_DAY, // guaranteed drama window for a fresh world
    newPlayerBeats: [14, 50, 100, 170, 240],
    quietTicksBeforeDrama: 70,
    tensionDecay: 0.97,
  },
  electionEveryDays: 5,
  firstElectionDay: 3,
  movementMinMembers: 4,
  skills: {
    base: 20, // XP from level 1 to 2; each level after costs `growth` times the one before
    growth: 1.75,
    npcMult: 3, // the city grows on its own, slower than under the hand
    maxLevel: 10,
    startMax: 4, // natural talent: starting levels run 1..startMax from temperament
    possessedMult: 1.5, // the hand is a good coach
    openQuests: 3,
    actCooldown: 6, // ticks before the same act on the same person teaches again
    soloCooldown: 12,
    comboWindow: 4, // ticks between acts that keep a streak alive
    comboStep: 0.1, // +10% XP per streak step
    comboMax: 11, // up to double XP
  },
  hand: { base: 600, growth: 1.8, maxLevel: 10 },
  tidy: { eventMax: 2500, eventTrim: 500, settleDays: 7, deadMemories: 5 }, // keeps long saves small: the dead keep their life story, family, spouse and a few vivid memories
  story: { minWeight: 2, cap: 32, keepFirst: 4, skip: ['week', 'era', 'era_goal', 'argue', 'race'], retold: ['birth', 'come_of_age', 'couple', 'friends', 'feud', 'reconcile', 'forgiven', 'boss', 'election', 'levelup', 'perk', 'death', 'possess'], always: ['possess', 'come_of_age', 'friends', 'reconcile'], keep: ['winner', 'heir', 'estate', 'skill', 'level', 'perk', 'kind', 'quest'] }, // the big beats of each life, kept past the event-log trim
  nudges: { maxAmount: 1000, maxStir: 3 }, // the hand's limits, so no touch (or shared link) can break the numbers
  couples: { minAge: 19, familyDepth: 3 }, // who may pair off (see canCouple)
  eras: { enabled: true, lengthDays: 70 }, // a chapter closes every ten game years (a week is a year)
  roads: { npcShare: 0.45, npcReward: 0.5 }, // how many of the city walk a road, and how much a step pays them
  life: { enabled: true, daysPerYear: 7, adultAge: 16, parentAge: [20, 42], birthChancePerDay: 0.08, maxPopulation: 90, deathAge: 70, deathSpread: 12, dailyDeathPastSpan: 0.12, traitNoise: 0.3, graceYears: 4, nameTries: 12 }, // a game week is a year of age
  moments: { firstAfter: 12, gapMin: 45, gapMax: 100, ttl: 24, perLevel: 0.07, floor: 0.05, ceil: 0.95 }, // choice cards while you run someone // the player's own level, fed by XP earned under the hand
};

// ---------------------------------------------------------------- world creation
export function createWorld(lens, seed, tuning = {}) {
  const st = {
    v: 1,
    lens: lens.id,
    seed: String(seed),
    tick: (lens.startHour ?? 0) * 6,
    rng: makeRng(seed),
    tuning: deepMerge(structuredClone(DEFAULT_TUNING), tuning),
    land: null,
    places: [],
    things: [],
    beings: [],
    bonds: {},
    events: [],
    nextId: 1,
    director: { tension: 0, lastDrama: 0, beatsDone: 0, log: [], start: (lens.startHour ?? 0) * 6 },
    roles: {}, // emergent: who holds what, e.g. roles.mayor
    movements: [],
    designs: {}, // being id -> character design (the 'design' nudge): looks only, never read by the sim
    meta: { ripples: 0, appliedNudges: [] },
    possessed: null,
    skillDefs: lens.skills ? skillDefs(lens) : null,
    blockedActs: [...(lens.blockedActs ?? [])], // acts this lens's tone rules out
    roadIds: lens.ambitions ? lens.ambitions.map((a) => a.id) : [],
    handLevels: lens.handLevels ? structuredClone(lens.handLevels.map(({ level, effect }) => ({ level, effect }))) : [],
  };
  lens.build(st, api);
  // seed bonds: lens can pre-link kin/coworkers; everyone else starts as strangers
  return st;
}

// ---------------------------------------------------------------- bonds
// RULE: create bonds only through bond(), and drop the index (ADJ.delete) before deleting any; the index is derived
const bondKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);
// who each being has a bond with: derived from st.bonds, never saved, rebuilt in the same key order after a load
const ADJ = new WeakMap();
function bondIndex(st) {
  let m = ADJ.get(st);
  if (!m) {
    m = new Map();
    for (const k in st.bonds) { const i = k.indexOf('|'); const x = +k.slice(0, i), y = +k.slice(i + 1); (m.get(x) ?? m.set(x, []).get(x)).push(k); (m.get(y) ?? m.set(y, []).get(y)).push(k); }
    ADJ.set(st, m);
  }
  return m;
}
const keysOf = (st, id) => bondIndex(st).get(id) ?? [];
export function bond(st, a, b) {
  const k = bondKey(a, b);
  let bd = st.bonds[k];
  if (!bd) {
    bd = st.bonds[k] = { trust: 0, grudge: 0, met: 0, kin: 0, romance: 0 };
    const m = ADJ.get(st);
    if (m) for (const id of [a, b]) (m.get(id) ?? m.set(id, []).get(id)).push(k);
  }
  return bd;
}
export const peekBond = (st, a, b) => st.bonds[bondKey(a, b)];
export function bondsOf(st, id) {
  const out = [];
  for (const k of keysOf(st, id)) {
    const [a, b] = k.split('|').map(Number);
    out.push({ other: a === id ? b : a, ...st.bonds[k] });
  }
  return out;
}

// ---------------------------------------------------------------- beings
export function addBeing(st, spec) {
  const b = {
    id: st.nextId++,
    name: spec.name,
    age: spec.age ?? 30,
    job: spec.job ?? null,
    work: spec.work ?? null,
    home: spec.home,
    traits: { ...spec.traits },
    born: { ...spec.traits },
    needs: { hunger: rand(st) * 0.5, rest: rand(st) * 0.4, social: rand(st) * 0.5 },
    cash: spec.cash ?? 10,
    owes: {}, // id -> amount
    x: spec.x, y: spec.y,
    at: spec.at ?? spec.home,
    goal: spec.at ?? spec.home,
    lockUntil: 0,
    jailedUntil: 0,
    memories: [],
    life: [], // big beats only: {t, id, type, age, text}
    notable: 0,
    formative: 0,
    oddities: 0,
    awareness: 0,
    rapport: 0, // with the hand, in tuning.rapport bounds
    fork: null, // at the top rung: 'partner' or 'wary'
    beliefs: {}, // key -> {claim, strength, since, source}
    avoid: {}, // placeId -> weight
    likes: {}, // placeId -> weight
    movement: null,
    gone: false,
    tags: spec.tags ?? [],
    drama: 0, // how much story has happened to them (for surfacing nobodies)
  };
  const home = placeById(st, b.home);
  if (home) { b.x = home.x + home.w / 2; b.y = home.y + home.h / 2; }
  st.beings.push(b);
  initSkills(st, b);
  return b;
}
// RULE: never replace or remove beings (mark them gone). Beings are only ever appended, so an id index stays valid while its size matches; derived, never saved
const BYID = new WeakMap();
export const beingById = (st, id) => {
  let m = BYID.get(st);
  if (!m || m.n !== st.beings.length) { m = { n: st.beings.length, map: new Map(st.beings.map((b) => [b.id, b])) }; BYID.set(st, m); }
  return m.map.get(id);
};
export const placeById = (st, id) => st.places.find((p) => p.id === id);
export const present = (st, placeId) => st.beings.filter((b) => !b.gone && b.at === placeId && b.goal === placeId);

export function remember(st, b, m) {
  const felt = m.valence; // rapport reads the memory as it happened: stoic softens the hurt for mood, not for rapport
  if ((m.valence ?? 0) < 0 && mod(b, 'stoic')) m = { ...m, valence: m.valence * (1 - Math.min(0.8, mod(b, 'stoic'))) };
  const mem = { t: st.tick, ...m };
  b.memories.push(mem);
  // what the hand caused (during a touch) or what life under the hand brought (while run) shapes rapport
  if (handDepth > 0 || b.id === st.possessed) feltByHand(st, LENSES.get(st), b, handDepth > 0 ? 'felt' : 'lived', { ...mem, valence: felt });
  if (Math.abs(m.valence ?? 0) >= 0.5) b.notable++;
  b.drama += Math.abs(m.valence ?? 0) * (m.weight ?? 1);
  if (b.memories.length > st.tuning.memoryCap) {
    // forget the least vivid old memory, keep the strong ones
    let idx = 0, low = Infinity;
    for (let i = 0; i < b.memories.length - 5; i++) {
      const v = Math.abs(b.memories[i].valence ?? 0);
      if (v < low) { low = v; idx = i; }
    }
    b.memories.splice(idx, 1);
  }
  // rung 1+: memories bend routine
  if (b.awareness >= 1 && m.where != null && m.valence != null) {
    if (m.valence <= -0.5) b.avoid[m.where] = (b.avoid[m.where] ?? 0) + -m.valence;
    if (m.valence >= 0.5) b.likes[m.where] = (b.likes[m.where] ?? 0) + m.valence * 0.6;
  }
  // rung 2+: memories reshape traits
  if (b.awareness >= 2 && m.shapes) {
    for (const [trait, dir] of Object.entries(m.shapes)) {
      b.traits[trait] = clamp(b.traits[trait] + dir * st.tuning.traitDrift);
    }
    b.formative++;
  }
}

// ---------------------------------------------------------------- rapport with the hand
// The lens scores what a touch did to someone (lens.onNudgeOutcome returns a change); the mold only adds and clamps.
// Signals: 'felt' and 'lived' (a memory, during a touch / while run), and direct touches: 'moved', 'refused', 'fortune', 'rumor', 'gathered', 'stirred', 'boom', 'possessed', 'released'.
const LENSES = new WeakMap(); // the lens a world is running under, so remember() can ask it; derived, never saved
let handDepth = 0; // > 0 while a nudge is being applied
export function addRapport(st, b, d) {
  const R = st.tuning.rapport;
  if (!R || !b || b.gone || !Number.isFinite(d) || !d) return;
  b.rapport = clamp((b.rapport ?? 0) + d, R.min, R.max);
}
function feltByHand(st, lens, b, signal, ctx = {}) {
  if (!b || b.gone || !lens?.onNudgeOutcome) return;
  addRapport(st, b, lens.onNudgeOutcome(st, api, b, signal, ctx));
}

export function believe(st, b, key, claim, strength, source) {
  const cur = b.beliefs[key];
  if (!cur || cur.claim === claim) {
    b.beliefs[key] = { claim, strength: clamp((cur?.strength ?? 0) + strength), since: cur?.since ?? st.tick, source };
  } else if (strength > cur.strength) {
    b.beliefs[key] = { claim, strength: clamp(strength - cur.strength * 0.5), since: st.tick, source };
  } else {
    cur.strength = clamp(cur.strength - strength * 0.3);
  }
}

// ---------------------------------------------------------------- events (history)
function lifeNote(st, ev) {
  const T = st.tuning.story;
  if (!T || !ev.text || T.skip.includes(ev.type) || (ev.weight < T.minWeight && !T.always.includes(ev.type))) return;
  for (const id of new Set(ev.who)) {
    const b = beingById(st, id);
    if (!b) continue;
    b.life ??= [];
    const note = { t: ev.t, id: ev.id, type: ev.type, age: b.age, w: ev.weight, lead: ev.who[0] === id, with: ev.who.filter((x) => x !== id), where: ev.where ?? null };
    if (!T.retold.includes(ev.type)) note.text = ev.text; // mold events with enough fields to retell drop their text, keeping saves small
    for (const k of T.keep) if (ev[k] != null) note[k] = ev[k];
    b.life.push(note);
    if (b.life.length > T.cap) b.life.splice(T.keepFirst, 1); // keep how it began and the latest
  }
}

export function logEvent(st, e) {
  // ids keep counting even when old events are trimmed from the log, so 'events after id N' stays true
  st.eventSeq = Math.max(st.eventSeq ?? 0, st.events.length ? st.events[st.events.length - 1].id : 0) + 1;
  const ev = { id: st.eventSeq, t: st.tick, weight: 1, who: [], ...e };
  st.events.push(ev);
  st.director.tension += ev.weight;
  lifeNote(st, ev);
  const TD = st.tuning.tidy;
  if (st.events.length > TD.eventMax) st.events.splice(0, TD.eventTrim); // keep the log bounded
  return ev;
}

// ---------------------------------------------------------------- things
export function addThing(st, spec) {
  const t = { id: st.nextId++, kind: spec.kind, props: spec.props ?? [], value: spec.value ?? 0, place: spec.place ?? null, holder: spec.holder ?? null };
  st.things.push(t);
  return t;
}

// ---------------------------------------------------------------- the step
export function step(st, lens) {
  LENSES.set(st, lens);
  const T = st.tuning;
  const hour = hourOf(st.tick);

  // land: water rises and falls (floods are just land + flow)
  if (st.land) landStep(st, lens);

  for (const b of st.beings) {
    if (b.gone) continue;
    b.needs.hunger = clamp(b.needs.hunger + T.hungerPerTick);
    b.needs.rest = clamp(b.needs.rest + (hour >= 22 || hour < 6 ? T.restPerTick * 1.5 : T.restPerTick));
    b.needs.social = clamp(b.needs.social + T.socialPerTick);
    if (st.tick >= b.lockUntil && st.tick >= b.jailedUntil && b.id !== st.possessed) {
      if (b.at === b.goal || st.tick % 3 === b.id % 3) chooseGoal(st, lens, b, hour);
    }
    move(st, b);
    if (b.at === b.goal) satisfy(st, lens, b);
  }

  // encounters: people who share a place collide
  const byPlace = new Map();
  for (const b of st.beings) {
    if (b.gone || b.at !== b.goal || b.at == null) continue;
    if (!byPlace.has(b.at)) byPlace.set(b.at, []);
    byPlace.get(b.at).push(b);
  }
  for (const [placeId, group] of byPlace) {
    if (group.length < 2) continue;
    const place = placeById(st, placeId);
    const asleep = (hour >= 23 || hour < 6) && place.props?.includes('home');
    for (const a of group) {
      if (a.id === st.possessed) continue; // the hand chooses for them
      if (!chance(st, T.encounterChance * (place.social ?? 1) * (asleep ? 0.1 : 1) * (1 + mod(a, 'social')))) continue;
      const others = group.filter((o) => o !== a);
      const b = pickWeighted(st, others, (o) => 1 + (peekBond(st, a.id, o.id)?.trust ?? 0) * 2 + (peekBond(st, a.id, o.id)?.grudge ?? 0));
      if (b) encounter(st, lens, a, b, place);
    }
  }

  lens.tick?.(st, api);
  if (st.possessed != null && st.tick % 3 === 0) tickQuests(st, lens, api);
  if (st.possessed != null) tickMoments(st, lens, api);
  if (st.possessed != null && st.tick % 3 === 1) tickAmbition(st, lens, api);
  if (st.tick % 6 === 0) checkMilestones(st, lens, api);

  // daily rhythms: wages, ladder, roles, movements, elections
  if (st.tick % TICKS_PER_DAY === TICKS_PER_DAY - 1) endOfDay(st, lens);

  director(st, lens);
  st.tick++;
}

function landStep(st, lens) {
  const L = st.land;
  if (L.surge > 0) {
    L.level = Math.min(L.level + 0.02, L.baseLevel + L.surge);
    if (L.level >= L.baseLevel + L.surge - 1e-6) L.surge = 0;
  } else if (L.level > L.baseLevel) {
    L.level = Math.max(L.baseLevel, L.level - 0.004);
  }
  const newly = [];
  for (const p of st.places) {
    const h = L.height[Math.floor(p.y + p.h / 2) * L.w + Math.floor(p.x + p.w / 2)] ?? 1;
    const wasFlooded = p.flooded;
    p.flooded = h < L.level;
    if (p.flooded && !wasFlooded) {
      newly.push(p);
      for (const b of present(st, p.id)) { b.goal = b.home === p.id ? lens.refugeFor?.(st, b) ?? b.home : b.home; remember(st, b, { kind: 'flood', text: `Waded out of the ${p.name} as the river came in`, valence: -0.7, where: p.id, shapes: { nerve: +1 } }); }
    }
  }
  if (newly.length) logEvent(st, { type: 'flood', where: newly[0].id, places: newly.map((p) => p.id), weight: 2 + newly.length, text: lens.text.flooded(newly) });
  for (const p of st.places) if (p.burning > 0) {
    p.burning--;
    if (p.burning === 0) logEvent(st, { type: 'rebuilt', where: p.id, weight: 1, text: lens.text.reopened(p) });
  }
}

const placeOpen = (p) => !p.flooded && !(p.burning > 0) && !p.closed;

function chooseGoal(st, lens, b, hour) {
  const T = st.tuning;
  // rest wins at night, work in shift hours, then food, then leisure
  let goal = null;
  if (b.jailedUntil > st.tick) return;
  const work = placeById(st, b.work);
  const shift = lens.shiftFor(b);
  const onShift = work && shift && hour >= shift[0] && hour < shift[1] && placeOpen(work);
  if (b.age < (st.tuning.life?.adultAge ?? 0)) { const park = st.places.find((p) => p.props?.includes('leisure') && placeOpen(p) && lens.playground?.(p)); b.goal = hour >= 9 && hour < 18 && park && b.age >= 5 ? park.id : b.home; return; }
  if (b.needs.rest > 0.85 || hour >= 23 || hour < 6) goal = b.home;
  else if (onShift && b.needs.hunger < 0.9) goal = b.work;
  else if (b.needs.hunger > 0.6) {
    const food = st.places.filter((p) => p.props?.includes('food') && placeOpen(p));
    const pull = bondPull(st, b);
    goal = pickWeighted(st, food, (p) => scorePlace(st, b, p, pull) / (1 + dist(b, p) / 20))?.id ?? b.home;
  } else {
    const hall = b.movement ? movementHall(st, b) : null;
    const opts = st.places.filter((p) => placeOpen(p) && (p.props?.includes('leisure') || p.id === b.home || (hall != null && p.id === hall)));
    const pull = bondPull(st, b);
    goal = pickWeighted(st, opts, (p) => (scorePlace(st, b, p, pull) * lens.affinity(b, p, hour)) / (1 + dist(b, p) / 25))?.id ?? b.home;
  }
  if (goal != null && goal !== b.goal) b.goal = goal;
}

function movementHall(st, b) {
  return st.movements.find((m) => m.id === b.movement)?.hall;
}

// bonds pull: friends draw you to where they are, enemies push you away. One pass over b's own bonds, by place.
function bondPull(st, b) {
  const pull = new Map();
  if (b.awareness < 1) return pull;
  for (const k of keysOf(st, b.id)) {
    const i = k.indexOf('|'), x = +k.slice(0, i), y = +k.slice(i + 1);
    const o = beingById(st, x === b.id ? y : x);
    if (!o || o.gone || o.at == null) continue;
    const bd = st.bonds[k];
    pull.set(o.at, (pull.get(o.at) ?? 0) + bd.trust * 0.5 + bd.romance - bd.grudge * (1 - b.traits.nerve) * 0.6);
  }
  return pull;
}

function scorePlace(st, b, p, pull = bondPull(st, b)) {
  let s = 1;
  if (b.awareness >= 1) s += (b.likes[p.id] ?? 0) - (b.avoid[p.id] ?? 0) * 1.5 + (pull.get(p.id) ?? 0);
  return Math.max(0.05, s);
}

const dist = (b, p) => Math.hypot(b.x - (p.x + p.w / 2), b.y - (p.y + p.h / 2));

function move(st, b) {
  const p = placeById(st, b.goal);
  if (!p) return;
  const tx = p.x + p.w / 2 + ((b.id * 37) % 7) / 7 * (p.w - 1) - (p.w - 1) / 2;
  const ty = p.y + p.h / 2 + ((b.id * 53) % 5) / 5 * (p.h - 1) - (p.h - 1) / 2;
  const dx = tx - b.x, dy = ty - b.y, d = Math.hypot(dx, dy);
  const sp = st.tuning.walkTilesPerTick;
  if (d <= sp) { b.x = tx; b.y = ty; if (b.at !== b.goal) arrive(st, b, p); }
  else { b.x += (dx / d) * sp; b.y += (dy / d) * sp; b.at = null; }
}

function arrive(st, b, p) {
  b.at = p.id;
  (b.visited ??= {})[p.id] = 1;
}

function satisfy(st, lens, b) {
  const p = placeById(st, b.at);
  if (!p) return;
  if (p.id === b.home) b.needs.rest = clamp(b.needs.rest - 0.03);
  if (p.props?.includes('food') && b.needs.hunger > 0.3 && b.cash >= 1) {
    b.needs.hunger = 0; b.cash -= 1; p.till = (p.till ?? 0) + 1;
  } else if (p.id === b.home && b.needs.hunger > 0.7) {
    b.needs.hunger = clamp(b.needs.hunger - 0.5);
  }
  const others = present(st, p.id).length - 1;
  if (others > 0) b.needs.social = clamp(b.needs.social - 0.02 * Math.min(others, 4));
  if (p.props?.includes('leisure') && b.cash > 2 && chance(st, 0.05)) { b.cash -= 1; p.till = (p.till ?? 0) + 1; }
  // time spent somewhere teaches something
  const px = lens.placeXp?.(st, b, p, hourOf(st.tick));
  if (px) for (const k in px) gainXp(st, lens, b, k, px[k]);
}

// ---------------------------------------------------------------- encounters
// The engine decides what kind of collision happens from traits, skills, perks, bonds, needs and beliefs.
// The lens only supplies words. That keeps every outcome inside the physics.
// `forced` is a kind chosen by the player for a possessed being; the outcome is still rolled.
export const ACTS = ['chat', 'gossip', 'court', 'loan', 'tip', 'collect', 'investigate', 'recruit', 'argue', 'swindle', 'fight', 'reconcile'];

export function actAvailable(st, a, b, kind) {
  if (st.blockedActs?.includes(kind)) return false;
  const adult = st.tuning.life?.adultAge ?? 0;
  if ((a.age < adult || b.age < adult) && !childSafe(kind)) return false;
  const bd = peekBond(st, a.id, b.id);
  switch (kind) {
    case 'loan': return a.cash >= 6;
    case 'tip': return true;
    case 'collect': return (b.owes[a.id] ?? 0) > 0;
    case 'swindle': return b.cash > 0;
    case 'recruit': return !!a.movement && b.movement !== a.movement;
    case 'reconcile': return !!bd && bd.grudge > 0.15;
    case 'court': return !bd?.couple && canCouple(st, a, b);
    case 'gossip': return Object.keys(a.beliefs).some((k) => a.beliefs[k].strength > 0.15 && k !== `about:${b.id}`);
    default: return true;
  }
}

// odds the player sees before acting; the same numbers the roll uses
export function actOdds(st, a, b, kind) {
  const bd = peekBond(st, a.id, b.id) ?? { trust: 0, grudge: 0, romance: 0 };
  const ta = a.traits, tb = b.traits;
  switch (kind) {
    case 'swindle': return { label: 'Get away with it', p: clamp(1 - (0.2 + tb.curiosity * 0.5 + mod(b, 'catch') - mod(a, 'stealth') - skillLevel(a, 'cunning') * 0.03)) };
    case 'fight': return { label: 'Win', p: clamp(0.5 + (ta.nerve - tb.nerve) * 0.5 + (mod(a, 'fight') - mod(b, 'fight')) + (skillLevel(a, 'grit') - skillLevel(b, 'grit')) * 0.03, 0.05, 0.95) };
    case 'court': return { label: 'They warm to you', p: clamp(0.25 + tb.warmth * 0.3 + Math.max(0, bd.trust) * 0.4 + mod(a, 'charm') + skillLevel(a, 'charisma') * 0.025 - bd.grudge * 0.5, 0.03, 0.95) };
    case 'recruit': return { label: 'They join', p: clamp(0.2 + (b.beliefs.sky?.strength ?? 0) * 0.6 + tb.piety * 0.3 + Math.max(0, bd.trust) * 0.3 + mod(a, 'recruit'), 0, 0.9) };
    case 'gossip': return { label: 'They believe you', p: clamp(0.25 + (1 - tb.curiosity) * 0.25 + Math.max(0, bd.trust) * 0.4 + mod(a, 'persuade')) };
    case 'reconcile': return { label: 'They forgive you', p: clamp(0.3 + tb.warmth * 0.4 + mod(a, 'reconcile') + skillLevel(a, 'kindness') * 0.03 - bd.grudge * 0.25, 0.05, 0.95) };
    case 'collect': return { label: 'They can pay', p: b.cash >= (b.owes[a.id] ?? 0) ? 1 : 0 };
    case 'investigate': return { label: 'Learn something', p: clamp(0.45 + ta.curiosity * 0.3 + mod(a, 'insight') + skillLevel(a, 'curiosity') * 0.03, 0.1, 0.98) };
    default: return null;
  }
}

export function encounter(st, lens, a, b, place, forced) {
  const bd = bond(st, a.id, b.id);
  const first = bd.met === 0;
  bd.met++;
  if (first) {
    const ft = mod(a, 'firstTrust') + mod(b, 'firstTrust');
    if (ft) bd.trust = clamp(bd.trust + ft, -1, 1);
  }
  const ta = a.traits, tb = b.traits;
  const opinionOfB = a.beliefs[`about:${b.id}`];
  const sour = (opinionOfB?.claim === 'crook' ? opinionOfB.strength : 0) + bd.grudge;
  const w = (k) => mod(a, 'w:' + k);
  let kind = forced;
  if (!kind) {
    const options = [
      ['chat', 2 + ta.warmth * 2 + bd.trust - sour + w('chat')],
      ['gossip', 1 + ta.curiosity * 1.5 + (Object.keys(a.beliefs).length ? 1 : 0) + w('gossip')],
      ['argue', 0.12 + (1 - ta.warmth) * 0.5 + sour * 1.2 + (a.needs.rest > 0.8 ? 0.3 : 0) + w('argue')],
      ['loan', a.cash > 15 && b.cash < 5 ? 0.6 + ta.warmth + ta.ambition * 0.5 + w('loan') : 0],
      ['tip', ta.ambition > 0.5 ? 0.4 + bd.trust + w('tip') : 0],
      ['swindle', (ta.honesty < 0.3 || mod(a, 'w:swindle') > 0) && b.cash > 3 ? 0.1 + (1 - ta.honesty) * 0.5 + ta.ambition * 0.3 + w('swindle') : 0],
      ['court', !first && ta.warmth > 0.45 && tb.warmth > 0.45 && a.age > 18 && b.age > 18 && Math.abs(a.age - b.age) < 15 && !hasPartner(st, a, b) && !hasPartner(st, b, a) ? 0.3 + bd.trust + w('court') : 0],
      ['fight', bd.grudge > 0.8 && ta.nerve > 0.55 ? bd.grudge * ta.nerve * 1.5 + w('fight') : 0],
      ['recruit', a.movement && !b.movement ? 0.8 + ta.ambition + w('recruit') : 0],
      ['collect', b.owes[a.id] > 0 ? 1.5 : 0],
      ['reconcile', bd.grudge > 0.3 ? mod(a, 'reconcile') * 3 + w('reconcile') : 0],
      ['investigate', ta.curiosity > 0.6 ? 0.3 + w('investigate') : w('investigate')],
    ];
    kind = pickWeighted(st, options, (o) => o[1])?.[0] ?? 'chat';
  } else if (!actAvailable(st, a, b, kind)) {
    kind = 'chat';
  }
  const adult = st.tuning.life?.adultAge ?? 0;
  if ((a.age < adult || b.age < adult) && !childSafe(kind)) kind = 'chat';
  if (st.blockedActs?.includes(kind)) kind = 'chat';
  const ctx = { a, b, place, first, bd };
  const T = lens.text;
  const out = { kind, ok: true, text: '' };
  const odds = actOdds(st, a, b, kind);

  switch (kind) {
    case 'chat': {
      const warmth = (ta.warmth + tb.warmth) / 2;
      bd.trust = clamp(bd.trust + (0.05 + warmth * 0.08) * (1 + mod(a, 'trustGain')), -1, 1);
      if (first) logEvent(st, { type: 'meet', who: [a.id, b.id], where: place.id, weight: 0.3, text: T.meet(ctx) });
      if (bd.trust > 0.6 && !bd.friends) {
        bd.friends = true;
        logEvent(st, { type: 'friends', who: [a.id, b.id], where: place.id, weight: 1.5, text: T.friends(ctx) });
        remember(st, a, { kind: 'friend', who: b.id, where: place.id, valence: 0.6, text: `Became friends with ${b.name}`, shapes: { warmth: +1 } });
        remember(st, b, { kind: 'friend', who: a.id, where: place.id, valence: 0.6, text: `Became friends with ${a.name}`, shapes: { warmth: +1 } });
        out.text = 'friends';
      }
      break;
    }
    case 'gossip': {
      const keys = Object.keys(a.beliefs).filter((k) => a.beliefs[k].strength > 0.15 && k !== `about:${b.id}`);
      if (!keys.length) { bd.trust = clamp(bd.trust + 0.03, -1, 1); break; }
      const key = pickWeighted(st, keys, (k) => a.beliefs[k].strength);
      const bel = a.beliefs[key];
      const credulity = odds.p;
      if (forced || chance(st, st.tuning.gossipChance)) {
        believe(st, b, key, bel.claim, bel.strength * credulity, a.id);
        bd.trust = clamp(bd.trust + 0.03, -1, 1);
        if (key.startsWith('sky')) { b.oddities += 0.34; }
        const wt = key.startsWith('sky') ? 1.2 : 0.6;
        logEvent(st, { type: 'gossip', who: [a.id, b.id], where: place.id, weight: wt, key, claim: bel.claim, text: T.gossip(ctx, key, bel.claim, st) });
        // eavesdroppers pick it up too
        for (const o of present(st, place.id)) {
          if (o === a || o === b || !mod(o, 'eavesdrop')) continue;
          if (chance(st, mod(o, 'eavesdrop'))) { believe(st, o, key, bel.claim, bel.strength * 0.5, a.id); gainXp(st, lens, o, 'curiosity', 2); }
        }
      }
      break;
    }
    case 'argue': {
      if (!forced && mod(a, 'reconcile') && chance(st, mod(a, 'reconcile'))) { kind = out.kind = 'reconcile'; return finishReconcile(st, lens, a, b, place, bd, ctx, out, true); }
      bd.trust = clamp(bd.trust - 0.15, -1, 1);
      bd.grudge = clamp(bd.grudge + 0.25 + (1 - tb.warmth) * 0.15, 0, 2);
      const ev = logEvent(st, { type: 'argue', who: [a.id, b.id], where: place.id, weight: bd.grudge > 1 ? 2.2 : 1, text: T.argue(ctx) });
      remember(st, a, { kind: 'argue', who: b.id, where: place.id, valence: bd.grudge > 1 ? -0.6 : -0.3, text: `Words with ${b.name} at the ${place.name}`, weight: ev.weight });
      remember(st, b, { kind: 'argue', who: a.id, where: place.id, valence: bd.grudge > 1 ? -0.6 : -0.3, text: `${a.name} picked a fight at the ${place.name}`, weight: ev.weight });
      if (bd.grudge > 1 && !bd.feud) {
        bd.feud = true;
        logEvent(st, { type: 'feud', who: [a.id, b.id], where: place.id, weight: 3, text: T.feud(ctx) });
        a.beliefs[`about:${b.id}`] = { claim: 'enemy', strength: 0.8, since: st.tick };
        b.beliefs[`about:${a.id}`] = { claim: 'enemy', strength: 0.8, since: st.tick };
      }
      break;
    }
    case 'reconcile':
      return finishReconcile(st, lens, a, b, place, bd, ctx, out, chance(st, odds.p));
    case 'loan': {
      const amt = Math.max(1, Math.min(Math.floor(a.cash * 0.4), 10 + Math.floor(rand(st) * 15)));
      a.cash -= amt; b.cash += amt;
      b.owes[a.id] = (b.owes[a.id] ?? 0) + amt;
      bd.trust = clamp(bd.trust + 0.15 * (1 + mod(a, 'trustGain')), -1, 1);
      logEvent(st, { type: 'loan', who: [a.id, b.id], where: place.id, weight: 1.2, amt, text: T.loan(ctx, amt) });
      remember(st, b, { kind: 'debt', who: a.id, where: place.id, valence: 0.4, text: `Borrowed $${amt} from ${a.name}` });
      out.text = `$${amt}`;
      break;
    }
    case 'collect': {
      const due = b.owes[a.id];
      if (b.cash >= due) {
        b.cash -= due; a.cash += due; delete b.owes[a.id];
        bd.trust = clamp(bd.trust + 0.1, -1, 1);
        logEvent(st, { type: 'repaid', who: [b.id, a.id], where: place.id, weight: 0.8, text: T.repaid(ctx, due) });
      } else if (mod(a, 'forgive')) {
        delete b.owes[a.id];
        bd.trust = clamp(bd.trust + 0.35, -1, 1);
        logEvent(st, { type: 'forgiven', who: [a.id, b.id], where: place.id, weight: 2, text: T.forgiven(ctx, due) });
        remember(st, b, { kind: 'mercy', who: a.id, where: place.id, valence: 0.9, text: `${a.name} forgave my $${due}`, shapes: { warmth: +1 }, weight: 2 });
      } else {
        out.ok = false;
        bd.grudge = clamp(bd.grudge + 0.3, 0, 2);
        bd.trust = clamp(bd.trust - 0.2, -1, 1);
        logEvent(st, { type: 'default', who: [a.id, b.id], where: place.id, weight: 1.8, text: T.defaulted(ctx, due) });
        remember(st, a, { kind: 'stiffed', who: b.id, where: place.id, valence: -0.6, text: `${b.name} couldn't pay back $${due}`, shapes: { warmth: -1 } });
        remember(st, b, { kind: 'shame', who: a.id, where: place.id, valence: -0.5, text: `Couldn't pay ${a.name} back`, shapes: { nerve: -1 } });
      }
      break;
    }
    case 'tip': {
      const amt = Math.round((3 + Math.floor(rand(st) * 12)) * (1 + mod(a, 'tipMult')));
      b.cash += amt;
      bd.trust = clamp(bd.trust + 0.12, -1, 1);
      logEvent(st, { type: 'tip', who: [a.id, b.id], where: place.id, weight: 0.9, amt, text: T.tip(ctx, amt) });
      remember(st, b, { kind: 'tip', who: a.id, where: place.id, valence: 0.5, text: `A tip from ${a.name} paid $${amt}`, shapes: { ambition: +1 } });
      if (mod(a, 'cut')) a.cash += Math.round(amt * mod(a, 'cut'));
      out.text = `$${amt}`;
      break;
    }
    case 'swindle': {
      const amt = Math.min(b.cash, Math.round((2 + Math.floor(rand(st) * 10)) * (1 + mod(a, 'take'))));
      b.cash -= amt; a.cash += amt;
      a.drama += 0.5;
      const caught = !chance(st, odds.p);
      out.ok = !caught; out.text = `$${amt}`;
      if (caught) {
        bd.grudge = clamp(bd.grudge + 0.8, 0, 2);
        bd.trust = clamp(bd.trust - 0.6, -1, 1);
        believe(st, b, `about:${a.id}`, 'crook', 0.9, b.id);
        logEvent(st, { type: 'swindle_caught', who: [a.id, b.id], where: place.id, weight: 2.5, amt, text: T.swindleCaught(ctx, amt) });
        remember(st, b, { kind: 'robbed', who: a.id, where: place.id, valence: -0.9, text: `Caught ${a.name} lifting $${amt}`, shapes: { warmth: -1, nerve: +1 }, weight: 2 });
        remember(st, a, { kind: 'caught', who: b.id, where: place.id, valence: -0.6, text: `${b.name} caught me`, shapes: { honesty: +1 } });
      } else {
        remember(st, a, { kind: 'score', who: b.id, where: place.id, valence: 0.5, text: `Lifted $${amt} off ${b.name}`, shapes: { honesty: -1 } });
        remember(st, b, { kind: 'loss', where: place.id, valence: -0.5, text: `Lost $${amt} at the ${place.name}, somehow` });
      }
      break;
    }
    case 'court': {
      const warm = forced ? chance(st, odds.p) : true;
      if (!warm) {
        out.ok = false;
        bd.trust = clamp(bd.trust - 0.05, -1, 1);
        logEvent(st, { type: 'rebuff', who: [a.id, b.id], where: place.id, weight: 0.8, text: T.rebuff(ctx) });
        remember(st, a, { kind: 'rebuff', who: b.id, where: place.id, valence: -0.4, text: `${b.name} turned me down` });
        break;
      }
      if (!canCouple(st, a, b)) break; // never between family, never someone already spoken for
      bd.romance = clamp(bd.romance + (0.2 + rand(st) * 0.15) * (1 + mod(a, 'charm')));
      if (bd.romance >= 0.8 && !bd.couple) {
        bd.couple = true;
        logEvent(st, { type: 'couple', who: [a.id, b.id], where: place.id, weight: 2.5, text: T.couple(ctx) });
        remember(st, a, { kind: 'love', who: b.id, where: place.id, valence: 0.9, text: `Fell for ${b.name}`, shapes: { warmth: +1 }, weight: 2 });
        remember(st, b, { kind: 'love', who: a.id, where: place.id, valence: 0.9, text: `Fell for ${a.name}`, shapes: { warmth: +1 }, weight: 2 });
        out.text = 'couple';
      }
      break;
    }
    case 'fight': {
      const aWins = chance(st, odds.p);
      const [wn, l] = aWins ? [a, b] : [b, a];
      out.ok = aWins;
      l.needs.rest = 1; l.lockUntil = st.tick + 12; if (l.id !== st.possessed) l.goal = l.home;
      bd.grudge = clamp(bd.grudge + 0.4, 0, 2);
      const ev = logEvent(st, { type: 'fight', who: [wn.id, l.id], where: place.id, weight: 3.5, text: T.fight({ ...ctx, w: wn, l }) });
      remember(st, wn, { kind: 'fight', who: l.id, where: place.id, valence: -0.4, text: `Put ${l.name} down at the ${place.name}`, shapes: { nerve: +1, warmth: -1 }, weight: ev.weight });
      remember(st, l, { kind: 'beaten', who: wn.id, where: place.id, valence: -0.9, text: `${wn.name} beat me at the ${place.name}`, shapes: { nerve: -1 }, weight: ev.weight });
      gainXp(st, lens, wn, 'grit', 6); gainXp(st, lens, l, 'grit', 3);
      lens.onFight?.(st, api, wn, l, place);
      break;
    }
    case 'recruit': {
      const m = st.movements.find((x) => x.id === a.movement);
      if (m && chance(st, odds.p)) {
        joinMovement(st, lens, b, m, a);
      } else if (m) {
        out.ok = false;
        bd.trust = clamp(bd.trust - 0.05, -1, 1);
        believe(st, b, `about:${a.id}`, 'zealot', 0.3, b.id);
      }
      break;
    }
    case 'investigate': {
      const ok = chance(st, odds.p);
      out.ok = ok;
      if (ok) {
        a.known ??= {};
        a.known[b.id] = st.tick;
        // learn their strongest belief and what they really think of you
        const top = Object.entries(b.beliefs).sort((x, y) => y[1].strength - x[1].strength)[0];
        if (top) believe(st, a, top[0], top[1].claim, top[1].strength * 0.3, b.id);
        if (tb.honesty < 0.3) believe(st, a, `about:${b.id}`, 'crook', 0.5, a.id);
        out.text = top ? top[1].claim : '';
        logEvent(st, { type: 'investigate', who: [a.id, b.id], where: place.id, weight: 0.5, text: T.investigate(ctx, top) });
      } else {
        bd.trust = clamp(bd.trust - 0.08, -1, 1);
        logEvent(st, { type: 'nosy', who: [a.id, b.id], where: place.id, weight: 0.6, text: T.nosy(ctx) });
      }
      break;
    }
  }
  awardXp(st, lens, a, b, kind, out.ok);
  a.needs.social = clamp(a.needs.social - 0.1);
  b.needs.social = clamp(b.needs.social - 0.1);
  return out;
}

function finishReconcile(st, lens, a, b, place, bd, ctx, out, ok) {
  out.ok = ok;
  if (ok) {
    bd.grudge = Math.max(0, bd.grudge - 0.6);
    bd.trust = clamp(bd.trust + 0.2, -1, 1);
    if (bd.feud && bd.grudge < 0.6) { bd.feud = false; delete a.beliefs[`about:${b.id}`]; delete b.beliefs[`about:${a.id}`]; }
    logEvent(st, { type: 'reconcile', who: [a.id, b.id], where: place.id, weight: 1.6, text: lens.text.reconcile(ctx) });
    remember(st, b, { kind: 'peace', who: a.id, where: place.id, valence: 0.6, text: `Made peace with ${a.name}`, shapes: { warmth: +1 } });
    remember(st, a, { kind: 'peace', who: b.id, where: place.id, valence: 0.6, text: `Made peace with ${b.name}`, shapes: { warmth: +1 } });
  } else {
    bd.grudge = clamp(bd.grudge + 0.1, 0, 2);
    logEvent(st, { type: 'cold', who: [a.id, b.id], where: place.id, weight: 0.8, text: lens.text.coldShoulder(ctx) });
  }
  awardXp(st, lens, a, b, 'reconcile', ok);
  return out;
}

// family never pairs off: no kin bond, no shared ancestor within three generations (siblings, cousins, parents
// and grandparents with their descendants), both grown, and both free. Every couple in the city passes this.
function lineage(st, b, depth) {
  const out = new Set([b.id]);
  let gen = [b];
  for (let d = 0; d < depth; d++) { gen = gen.flatMap((x) => (x.parents ?? []).map((id) => beingById(st, id)).filter(Boolean)); for (const x of gen) out.add(x.id); }
  return out;
}
export function canCouple(st, a, b) {
  if (!a || !b || a === b || a.gone || b.gone) return false;
  const C = st.tuning.couples;
  if (a.age < C.minAge || b.age < C.minAge) return false;
  if (peekBond(st, a.id, b.id)?.kin) return false;
  const A = lineage(st, a, C.familyDepth), B = lineage(st, b, C.familyDepth);
  for (const x of A) if (B.has(x)) return false;
  return !hasPartner(st, a, b) && !hasPartner(st, b, a);
}

function hasPartner(st, a, except) {
  const ex = bondKey(a.id, except.id);
  for (const k of keysOf(st, a.id)) {
    if (k === ex || !st.bonds[k].couple) continue;
    const i = k.indexOf('|'), x = +k.slice(0, i), y = +k.slice(i + 1);
    if (!beingById(st, x === a.id ? y : x)?.gone) return true; // a late spouse doesn't count: widows may marry again
  }
  return false;
}

// ---------------------------------------------------------------- beliefs -> movements
function joinMovement(st, lens, b, m, by) {
  b.movement = m.id;
  m.members.push(b.id);
  believe(st, b, 'sky', m.claim, 0.5, by?.id ?? null);
  logEvent(st, { type: 'joined', who: [b.id, by?.id].filter(Boolean), where: m.hall, weight: 1.5, text: lens.text.joined(b, m, by) });
  remember(st, b, { kind: 'faith', where: m.hall, valence: 0.6, text: `Joined ${m.name}`, shapes: { piety: +1 } });
}

function maybeFormMovement(st, lens) {
  const T = st.tuning;
  const groups = {};
  for (const b of st.beings) {
    if (b.gone || b.movement) continue;
    const s = b.beliefs.sky;
    if (s && s.strength >= 0.45) (groups[s.claim] ??= []).push(b);
  }
  for (const [claim, members] of Object.entries(groups)) {
    if (members.length < T.movementMinMembers) continue;
    if (st.movements.some((m) => m.claim === claim && !m.dissolved)) {
      const m = st.movements.find((x) => x.claim === claim && !x.dissolved);
      for (const b of members) if (chance(st, 0.4)) joinMovement(st, lens, b, m, null);
      continue;
    }
    members.sort((x, y) => x.beliefs.sky.since - y.beliefs.sky.since || x.id - y.id);
    const founder = members[0];
    const hall = lens.hallFor(st, founder, claim) ?? founder.home;
    const m = { id: st.nextId++, claim, name: lens.movementName(st, claim, founder), founder: founder.id, leader: founder.id, hall, members: [], born: st.tick };
    st.movements.push(m);
    logEvent(st, { type: 'movement', who: [founder.id], where: hall, weight: 4.5, text: lens.text.movement(m, founder, st) });
    for (const b of members) joinMovement(st, lens, b, m, b === founder ? null : founder);
  }
}

// ---------------------------------------------------------------- the waking ladder
// 0 looping, 1 remembering, 2 reflecting, 3 noticing, 4 the fork: 'partner' or 'wary', decided by rapport with the hand
function climbLadder(st, lens, b) {
  const L = st.tuning.ladder, R = st.tuning.rapport;
  const k = L.sense ? L.sense.base + L.sense.weight * (b.traits[L.sense.trait] ?? 0.5) : 1; // how keenly they sense the hand
  const lean = b.rapport >= R.partner ? 'partner' : b.rapport <= R.wary ? 'wary' : null;
  // checked before today's climb, so everyone spends at least one day Noticing; with no clear lean they stay there
  if (b.awareness === 3 && lean && b.oddities >= L.forkOddities / k && (b.beliefs.sky?.strength ?? 0) > L.forkBelief) {
    b.awareness = 4;
    b.fork = lean;
    logEvent(st, { type: 'wake', who: [b.id], where: b.at, weight: 5, rung: 4, fork: lean, text: lens.text.wake(b, 4, lean) });
    remember(st, b, { kind: 'wake', valence: 0.3 * 4, text: lens.text.wakeMemory(4, lean) });
    return;
  }
  if (b.awareness === 4 && R.canTurn && lean && lean !== b.fork) {
    const from = b.fork;
    b.fork = lean;
    if (from === 'wary' && lean === 'partner') st.meta.mended = (st.meta.mended ?? 0) + 1;
    logEvent(st, { type: 'fork_turn', who: [b.id], where: b.at, weight: 3, fork: lean, from, text: lens.text.forkTurn?.(b, lean) ?? '' });
    remember(st, b, { kind: 'fork_turn', valence: lean === 'partner' ? 0.6 : -0.6, text: lens.text.wakeMemory(4, lean) });
    return;
  }
  let rung = 0;
  if (b.notable >= L.remember / k) rung = 1;
  if (rung === 1 && b.notable >= L.reflect / k) rung = 2;
  if (rung === 2 && b.oddities >= L.noticeOddities / k && b.traits.curiosity + b.traits.nerve > 0.9) rung = 3;
  if (rung > b.awareness) {
    b.awareness = rung;
    const w = [0, 0.4, 1, 3][rung];
    logEvent(st, { type: 'wake', who: [b.id], where: b.at, weight: w, rung, text: lens.text.wake(b, rung) });
    remember(st, b, { kind: 'wake', valence: 0.3 * rung, text: lens.text.wakeMemory(rung) });
    if (rung === 3) believe(st, b, 'sky', lens.watcherClaim, 0.6, b.id);
  }
}

// ---------------------------------------------------------------- end of day: wages, roles, elections
// a week after someone dies, let the city settle: keep their story, kin, spouse and strongest memories; drop the rest
function tidy(st) {
  const TD = st.tuning.tidy;
  const settled = new Set();
  for (const b of st.beings) {
    if (!b.gone || b.settled || st.tick - (b.died ?? st.tick) < TD.settleDays * TICKS_PER_DAY) continue;
    b.memories = b.memories.map((m, i) => [m, i]).sort((x, y) => Math.abs(y[0].valence ?? 0) - Math.abs(x[0].valence ?? 0) || x[1] - y[1]).slice(0, TD.deadMemories).sort((x, y) => x[1] - y[1]).map((x) => x[0]);
    b.beliefs = {}; b.likes = {}; b.avoid = {}; b.needs = { hunger: 0, rest: 0, social: 0 };
    b.settled = true; settled.add(b.id);
  }
  if (!settled.size) return;
  ADJ.delete(st); // bonds are about to go: rebuild the index on next use
  for (const k in st.bonds) {
    const [a, c] = k.split('|').map(Number);
    if ((settled.has(a) || settled.has(c)) && !st.bonds[k].kin && !st.bonds[k].couple) delete st.bonds[k]; // family and spouses stay: succession and widowhood read them
  }
}

function endOfDay(st, lens) {
  tidy(st);
  for (const b of st.beings) {
    if (b.gone) continue;
    const w = Math.round(lens.wage(st, b) * (1 + mod(b, 'wage')));
    if (w > 0) b.cash += w;
    const dx = lens.dailyXp?.(st, b);
    if (dx) for (const k in dx) gainXp(st, lens, b, k, dx[k]);
    if (b.cash < 0) b.cash = 0;
    const R = st.tuning.rapport;
    if (b.rapport) b.rapport *= b.rapport < 0 ? R.fadeBad : R.fadeGood;
    climbLadder(st, lens, b);
    for (const k in b.beliefs) { b.beliefs[k].strength *= 0.985; if (b.beliefs[k].strength < 0.05) delete b.beliefs[k]; }
    for (const k in b.avoid) { b.avoid[k] *= 0.95; }
  }
  for (const k in st.bonds) { st.bonds[k].grudge *= 0.97; }
  maybeFormMovement(st, lens);
  // movement leaders: whoever is most trusted inside it
  for (const m of st.movements) {
    if (m.dissolved) continue;
    m.members = m.members.filter((id) => !beingById(st, id)?.gone && beingById(st, id)?.movement === m.id);
    if (m.members.length < 2) { m.dissolved = true; logEvent(st, { type: 'movement_end', where: m.hall, weight: 2, text: lens.text.movementEnd(m) }); continue; }
    const best = topBy(m.members.map((id) => beingById(st, id)), (b) => standingInside(st, b, m.members));
    if (best && best.id !== m.leader) {
      const old = beingById(st, m.leader);
      m.leader = best.id;
      logEvent(st, { type: 'movement_leader', who: [best.id, old?.id].filter(Boolean), where: m.hall, weight: 3, text: lens.text.newLeader(m, best, old) });
      remember(st, best, { kind: 'rise', valence: 0.8, text: `Took the lead of ${m.name}`, shapes: { ambition: +1 } });
      if (old) remember(st, old, { kind: 'fall', valence: -0.7, text: `Lost ${m.name} to ${best.name}`, shapes: { ambition: -1 } });
    }
  }
  // bosses: at each workplace, standing decides who calls the shots
  for (const p of st.places) {
    if (!p.props?.includes('work')) continue;
    const staff = st.beings.filter((b) => !b.gone && b.work === p.id);
    const top = topBy(staff, (b) => standing(st, b) + b.traits.ambition + mod(b, 'boss'));
    const cur = beingById(st, p.boss);
    const margin = cur && !cur.gone && cur.work === p.id ? standing(st, cur) + cur.traits.ambition + mod(cur, 'boss') + 0.6 : -Infinity;
    if (top && p.boss !== top.id && staff.length > 1 && standing(st, top) + top.traits.ambition + mod(top, 'boss') > margin) {
      const old = beingById(st, p.boss);
      p.boss = top.id;
      if (old) logEvent(st, { type: 'boss', who: old.gone ? [top.id] : [top.id, old.id], where: p.id, weight: 2, text: lens.text.newBoss(p, top, old) });
      else p.boss = top.id;
    }
  }
  const day = dayOf(st.tick);
  const E = st.tuning;
  const isElection = (d) => d >= E.firstElectionDay && (d - E.firstElectionDay) % E.electionEveryDays === 0;
  if (isElection(day + 1)) announceRace(st, lens, day + 1);
  if (isElection(day)) election(st, lens);
  checkMilestones(st, lens, api);
  cityRoads(st, lens, api);
  lifeStep(st, lens, api);
  eraStep(st, lens);
  if (day % 7 === 6 && lens.text.week) {
    const m = st.meta, prev = m.weeks?.at(-1) ?? { handXp: 0, levelUps: 0, handLevelUps: 0, questsDone: 0, momentsDone: 0 };
    const now = { day, handXp: m.handXp ?? 0, levelUps: m.levelUps ?? 0, handLevelUps: m.handLevelUps ?? 0, questsDone: m.questsDone ?? 0, momentsDone: m.momentsDone ?? 0 };
    const diff = Object.fromEntries(Object.keys(now).map((k) => [k, now[k] - (prev[k] ?? 0)]));
    (m.weeks ??= []).push(now);
    const top = [...st.beings].filter((b) => !b.gone).sort((x, y) => totalLevel(y) - totalLevel(x) || x.id - y.id)[0];
    logEvent(st, { type: 'week', who: top ? [top.id] : [], weight: 3.5, week: m.weeks.length, text: lens.text.week(m.weeks.length, diff, top, st) });
  }
}

export function standing(st, b) {
  let s = 0;
  for (const k of keysOf(st, b.id)) s += st.bonds[k].trust - st.bonds[k].grudge * 0.5;
  return s + Math.log10(1 + b.cash) * 0.5 + mod(b, 'standing') + totalLevel(b) * 0.05;
}
function standingInside(st, b, ids) {
  let s = b.traits.ambition;
  for (const id of ids) if (id !== b.id) s += peekBond(st, b.id, id)?.trust ?? 0;
  return s;
}
const topBy = (arr, f) => { let best = null, bv = -Infinity; for (const x of arr) { if (!x) continue; const v = f(x); if (v > bv) { bv = v; best = x; } } return best; };

function candidates(st) {
  const alive = st.beings.filter((b) => !b.gone && b.age >= 25 && !(b.jailedUntil > st.tick));
  const ranked = alive.filter((b) => b.traits.ambition > 0.45).map((b) => ({ b, s: standing(st, b) })).sort((x, y) => y.s - x.s || x.b.id - y.b.id);
  const cands = ranked.slice(0, 3).map((r) => r.b);
  const incumbent = beingById(st, st.roles.mayor);
  if (incumbent && !incumbent.gone && !cands.includes(incumbent)) cands.push(incumbent);
  return cands;
}
function announceRace(st, lens, day) {
  const cands = candidates(st);
  if (cands.length < 2) return;
  st.roles.race = { day, cands: cands.map((c) => c.id) };
  logEvent(st, { type: 'race', who: cands.map((c) => c.id), where: lens.cityHall?.(st), weight: 3, text: lens.text.race(cands, st) });
  for (const c of cands) c.drama += 1;
}
function election(st, lens) {
  const alive = st.beings.filter((b) => !b.gone && b.age >= 25);
  const announced = (st.roles.race?.cands ?? []).map((id) => beingById(st, id)).filter((b) => b && !b.gone);
  const cands = announced.length >= 2 ? announced : candidates(st);
  if (cands.length < 2) return;
  const votes = new Map(cands.map((c) => [c.id, 0]));
  for (const v of alive) {
    const choice = topBy(cands, (c) => (c === v ? 2 : 0) + (peekBond(st, v.id, c.id)?.trust ?? 0) - (peekBond(st, v.id, c.id)?.grudge ?? 0) + (v.beliefs[`about:${c.id}`]?.claim === 'crook' ? -1 : 0) + (v.movement && c.movement === v.movement ? 0.8 : 0) + mod(c, 'campaign') * 0.25 + rand(st) * 0.3);
    votes.set(choice.id, votes.get(choice.id) + 1);
  }
  const winner = topBy(cands, (c) => votes.get(c.id) + c.id * 1e-6);
  const prev = st.roles.mayor;
  st.roles.mayor = winner.id;
  st.roles.race = null;
  const tally = cands.map((c) => ({ id: c.id, votes: votes.get(c.id) }));
  logEvent(st, { type: 'election', who: cands.map((c) => c.id), where: lens.cityHall?.(st), weight: prev === winner.id ? 3 : 5, tally, winner: winner.id, text: lens.text.election(winner, beingById(st, prev), tally, st) });
  remember(st, winner, { kind: 'elected', valence: 0.9, text: 'Won the mayor\'s race', shapes: { ambition: +1, nerve: +1 }, weight: 3 });
  for (const c of cands) if (c !== winner) remember(st, c, { kind: 'lost', valence: -0.6, text: `Lost the mayor's race to ${winner.name}`, weight: 2 });
}

// ---------------------------------------------------------------- the director (dungeon master)
function director(st, lens) {
  const D = st.director, T = st.tuning.director;
  D.tension *= T.tensionDecay;
  let fire = false;
  const age = st.tick - D.start;
  if (age < T.newPlayerTicks) {
    const beat = T.newPlayerBeats[D.beatsDone];
    if (beat != null && age >= beat) { fire = true; D.beatsDone++; }
  } else if (st.tick - D.lastDrama > T.quietTicksBeforeDrama && D.tension < 3 && chance(st, 0.05)) {
    fire = true;
  }
  if (!fire) return;
  const recent = (id) => D.log.some((x) => x.drama === id && st.tick - x.t < 2 * 144);
  const drama = pickWeighted(st, lens.dramas, (d) => d.weight(st, api) * (recent(d.id) ? 0.1 : 1));
  if (!drama) return;
  D.lastDrama = st.tick;
  D.log.push({ t: st.tick, drama: drama.id });
  drama.run(st, api);
}

// ---------------------------------------------------------------- nudges (the player's hand)
// Every nudge is an unexplained event. The engine applies it; villagers interpret it.
export function applyNudge(st, lens, n) {
  LENSES.set(st, lens);
  handDepth++;
  try { touch(st, lens, n); } finally { handDepth--; }
}
function touch(st, lens, n) {
  st.meta.appliedNudges.push(n.id);
  const h = lens.hand;
  switch (n.type) {
    case 'move': {
      const b = beingById(st, n.being), p = placeById(st, n.place);
      if (!b || b.gone || !p) return logEvent(st, { type: 'nudge_miss', weight: 0, nudge: n.id, text: 'The hand closed on nothing.' });
      const R = st.tuning.rapport;
      const shrug = mod(b, 'resistHand') * (b.fork === 'partner' ? R.partnerResistMult : 1);
      if ((b.fork === 'wary' && chance(st, R.waryRefuse)) || (b.id !== st.possessed && shrug && chance(st, shrug))) {
        // the wary (and anyone the hand slides off) feel it coming and refuse to stay put
        b.lockUntil = 0; b.goal = b.home;
        feltByHand(st, lens, b, 'refused', { place: p });
        b.oddities++;
        believe(st, b, 'sky', lens.watcherClaim, 0.4, b.id);
        logEvent(st, { type: 'resist', who: [b.id], where: p.id, weight: 4, nudge: n.id, text: h.resisted(b, p) });
        remember(st, b, { kind: 'resist', where: p.id, valence: 0.4, text: h.resistMemory(p), shapes: { nerve: +1 } });
        return;
      }
      const from = b.at;
      b.x = p.x + p.w / 2; b.y = p.y + p.h / 2; b.at = p.id; b.goal = p.id; b.lockUntil = st.tick + 9 + (b.fork === 'partner' ? R.partnerStay : 0); b.jailedUntil = Math.min(b.jailedUntil, st.tick);
      feltByHand(st, lens, b, 'moved', { place: p, from });
      oddity(st, lens, b, p, 'moved', n);
      logEvent(st, { type: 'moved', who: [b.id], where: p.id, weight: 1, nudge: n.id, text: b.fork === 'partner' && h.partnered ? h.partnered(b, p) : h.moved(b, p) });
      return;
    }
    case 'fortune': {
      const b = beingById(st, n.being);
      if (!b || b.gone) return;
      const M = st.tuning.nudges.maxAmount;
      const amt = Number.isFinite(n.amount) ? Math.round(clamp(n.amount, -M, M)) : 40;
      if (amt >= 0) b.cash += amt; else b.cash = Math.max(0, b.cash + amt);
      feltByHand(st, lens, b, 'fortune', { amount: amt });
      oddity(st, lens, b, placeById(st, b.at), amt >= 0 ? 'windfall' : 'loss', n);
      logEvent(st, { type: amt >= 0 ? 'windfall' : 'loss', who: [b.id], where: b.at, weight: 1.5, nudge: n.id, text: amt >= 0 ? h.windfall(b, amt) : h.loss(b, -amt) });
      remember(st, b, { kind: amt >= 0 ? 'windfall' : 'loss', where: b.at, valence: amt >= 0 ? 0.7 : -0.7, text: amt >= 0 ? `Found $${amt}, no idea from where` : `$${-amt} gone, just gone`, shapes: amt >= 0 ? { ambition: +1 } : { nerve: -1 } });
      return;
    }
    case 'rumor': {
      // plant a belief about someone in the people who know them
      const target = beingById(st, n.being);
      if (!target || target.gone) return;
      const claim = n.claim === 'good' ? 'good sort' : 'crook';
      const hearers = bondsOf(st, target.id).filter((x) => x.met > 0).sort((x, y) => y.met - x.met || x.other - y.other).slice(0, 4);
      for (const hb of hearers) {
        const o = beingById(st, hb.other);
        if (o && !o.gone) believe(st, o, `about:${target.id}`, claim, 0.6, null);
      }
      feltByHand(st, lens, target, 'rumor', { claim });
      logEvent(st, { type: 'rumor', who: [target.id], where: target.at, weight: 1.2, nudge: n.id, text: h.rumor(target, claim) });
      return;
    }
    case 'wish': {
      // a wish is a list of ordinary touches, read from words once and stored, so replays never re-read them
      logEvent(st, { type: 'wish', weight: 1.5, hand: true, nudge: n.id, text: lens.hand.wish?.(n.text) ?? n.text });
      const mark = st.meta.appliedNudges.length;
      (Array.isArray(n.steps) ? n.steps : []).forEach((stp, i) => { if (stp && typeof stp === 'object' && stp.type !== 'wish') applyNudge(st, lens, { ...stp, id: `${n.id}.${i}`, t: n.t }); }); // no wishes inside wishes
      st.meta.appliedNudges.length = mark; // steps are part of the wish, not touches of their own
      return;
    }
    case 'gather': {
      // many people find themselves in one place at once
      const p = placeById(st, n.place);
      if (!p) return;
      const mark = st.meta.appliedNudges.length;
      const crowd = Array.isArray(n.beings) ? n.beings : [];
      for (const id of crowd) applyNudge(st, lens, { type: 'move', being: id, place: p.id, id: `${n.id}.g${id}`, t: n.t });
      st.meta.appliedNudges.length = mark;
      for (const id of crowd) { const b = beingById(st, id); if (b?.at === p.id) feltByHand(st, lens, b, 'gathered', { place: p }); }
      for (const a of present(st, p.id)) for (const b of present(st, p.id)) if (a.id < b.id) { const bd = bond(st, a.id, b.id); bd.met = Math.max(1, bd.met); bd.trust = clamp(bd.trust + 0.08, -1, 1); }
      logEvent(st, { type: 'gathering', where: p.id, who: crowd.slice(0, 6), weight: 3, hand: true, nudge: n.id, text: lens.hand.gathering?.(p, crowd.length) ?? `A crowd gathers at the ${p.name}.` });
      return;
    }
    case 'drama': {
      const d = lens.dramas.find((x) => x.id === n.drama);
      if (d) { st.director.lastDrama = st.tick; d.run(st, api); }
      return;
    }
    case 'stir': {
      // something in them shifts toward noticing the hand
      const b = beingById(st, n.being);
      if (!b || b.gone) return;
      feltByHand(st, lens, b, 'stirred', {});
      oddity(st, lens, b, placeById(st, b.at), 'stirred', n);
      b.oddities += (Number.isFinite(n.amount) ? clamp(n.amount, 0, st.tuning.nudges.maxStir) : 1.5) - 1;
      logEvent(st, { type: 'stir', who: [b.id], where: b.at, weight: 1.2, hand: true, nudge: n.id, text: lens.hand.stir?.(b) ?? `${b.name} looks up, suddenly sure of something.` });
      return;
    }
    case 'luck': {
      const p = placeById(st, n.place);
      if (!p) return;
      if (n.kind === 'fire') {
        burn(st, lens, p, true);
      } else {
        p.prosperity = (p.prosperity ?? 1) + 0.5;
        for (const b of st.beings) if (b.work === p.id && !b.gone) { b.cash += 15; feltByHand(st, lens, b, 'boom', { place: p }); oddity(st, lens, b, p, 'boom', n); }
        logEvent(st, { type: 'boom', where: p.id, weight: 2, nudge: n.id, text: h.boom(p) });
      }
      return;
    }
    case 'possess': {
      const b = beingById(st, n.being);
      if (!b || b.gone) return;
      const prev = beingById(st, st.possessed);
      if (prev && prev !== b) release(st, lens, prev);
      st.possessed = b.id;
      st.moment = null;
      st.meta.nextMoment = st.tick + st.tuning.moments.firstAfter;
      b.possessedTimes = (b.possessedTimes ?? 0) + 1;
      b.goal = b.at ?? b.goal; b.lockUntil = 0;
      feltByHand(st, lens, b, 'possessed', {});
      if (b.awareness >= 3) { b.oddities += 0.5; remember(st, b, { kind: 'possessed', valence: 0.2, text: lens.hand.possessedMemory() }); }
      logEvent(st, { type: 'possess', who: [b.id], where: b.at, weight: 1, hand: true, nudge: n.id, text: lens.hand.possess(b) });
      return;
    }
    case 'ambition': {
      const b = beingById(st, st.possessed);
      if (b && n.arc == null) b.ambition = null; // back to choosing; progress on every road is kept
      else if (b) setAmbition(st, lens, b, n.arc);
      return;
    }
    case 'choose': {
      chooseMoment(st, lens, api, n.option);
      return;
    }
    case 'release': {
      st.moment = null;
      const b = beingById(st, st.possessed);
      if (b) release(st, lens, b, n.id);
      return;
    }
    case 'design': {
      // a being's look (a character design: shapes, colours, clothes). Purely visual: nothing in the sim reads
      // st.designs, and this draws no randomness and logs no event, so a history with or without design nudges is the
      // same (tests/designs.test.mjs). A null spec puts their own look back.
      if (!beingById(st, n.being)) return;
      st.designs ??= {};
      if (n.spec == null || typeof n.spec !== 'object') delete st.designs[n.being];
      else st.designs[n.being] = JSON.parse(JSON.stringify(n.spec));
      return;
    }
    case 'walk': {
      const b = beingById(st, st.possessed), p = placeById(st, n.place);
      if (!b || !p || b.jailedUntil > st.tick) return;
      b.goal = p.id;
      return;
    }
    case 'act': {
      const a = beingById(st, st.possessed), b = beingById(st, n.target);
      if (!a || !b || b.gone || a.at == null || a.at !== b.at || a.jailedUntil > st.tick) return;
      const key = n.kind + ':' + b.id;
      const fresh = st.tick - (a.cool[key] ?? -1e9) >= st.tuning.skills.actCooldown;
      a.cool[key] = st.tick;
      // repeating the same move on the same person right away teaches little; digging twice into one person too
      const combo = comboStep(st);
      st.xpScale = (fresh ? 1 : 0.1) * (n.kind === 'investigate' && a.known?.[b.id] ? 0.25 : 1) * combo;
      const out = encounter(st, lens, a, b, placeById(st, a.at), n.kind);
      delete st.xpScale;
      if (!out.ok) st.meta.combo = 0;
      st.meta.lastAct = { t: st.tick, kind: out.kind, ok: out.ok, text: out.text, target: b.id, nudge: n.id };
      return;
    }
    case 'solo': {
      const a = beingById(st, st.possessed), p = placeById(st, a?.at);
      const def = lens.soloActs?.find((x) => x.id === n.act);
      if (!a || !p || !def || !def.where(p) || a.jailedUntil > st.tick) return;
      const fresh = st.tick - (a.cool['solo:' + def.id] ?? -1e9) >= st.tuning.skills.soloCooldown;
      a.cool['solo:' + def.id] = st.tick;
      const combo = comboStep(st);
      const res = def.run(st, api, a, p) ?? {};
      for (const [k, v] of Object.entries(def.xp)) gainXp(st, lens, a, k, (fresh ? v : v * 0.1) * combo);
      if (res.ok === false) st.meta.combo = 0;
      logEvent(st, { type: 'solo', who: [a.id], where: p.id, weight: res.weight ?? 0.5, act: def.id, text: res.text ?? def.text(a, p) });
      st.meta.lastAct = { t: st.tick, kind: def.id, ok: res.ok ?? true, text: res.short ?? '', nudge: n.id };
      return;
    }
    case 'perk': {
      const b = beingById(st, n.being ?? st.possessed);
      if (b) choosePendingPerk(st, lens, b, n.skill, n.level, n.option);
      return;
    }
    case 'ripple': {
      // a rewind: the world was replayed without one of the hand's touches. Some feel it.
      st.meta.ripples++;
      for (const b of st.beings) {
        if (b.gone) continue;
        if (b.awareness >= 2 || b.traits.curiosity > 0.8) {
          b.oddities += 1;
          remember(st, b, { kind: 'dejavu', valence: -0.3, text: h.dejavuMemory() });
          if (b.awareness >= 3) believe(st, b, 'sky', lens.watcherClaim, 0.3, b.id);
        }
      }
      logEvent(st, { type: 'ripple', weight: 2, nudge: n.id, text: h.ripple(st) });
      return;
    }
  }
}

// acting again soon after the last act builds a streak; each step adds XP, a miss or a lull breaks it
function comboStep(st) {
  const C = st.tuning.skills;
  const m = st.meta;
  m.combo = st.tick - (m.lastActTick ?? -1e9) <= C.comboWindow + handBonus(st, 'comboWindow') ? Math.min(C.comboMax, (m.combo ?? 0) + 1) : 1;
  m.lastActTick = st.tick;
  m.bestCombo = Math.max(m.bestCombo ?? 0, m.combo);
  return 1 + (m.combo - 1) * (C.comboStep + handBonus(st, 'comboStep'));
}

function release(st, lens, b, nudgeId) {
  resolvePending(st, lens, b);
  st.possessed = null;
  b.lockUntil = 0;
  feltByHand(st, lens, b, 'released', {});
  logEvent(st, { type: 'release', who: [b.id], where: b.at, weight: 1, hand: true, nudge: nudgeId, text: lens.hand.release(b) });
  remember(st, b, { kind: 'release', valence: 0.1, text: lens.hand.releaseMemory() });
}

function oddity(st, lens, b, p, kind, n) {
  b.oddities += 1 + mod(b, 'perceive');
  b.drama += 1;
  // misreading: what they think it means depends on who they are and how awake they are
  const reading = lens.interpret(st, b, kind, api);
  if (reading) {
    believe(st, b, reading.key, reading.claim, reading.strength, null);
    remember(st, b, { kind: 'oddity', where: p?.id, valence: reading.valence ?? 0, text: reading.memory });
  }
}

export function burn(st, lens, p, byHand) {
  p.burning = 2 * TICKS_PER_DAY;
  p.till = 0;
  logEvent(st, { type: 'fire', where: p.id, weight: 4.5, byHand, text: lens.text.fire(p) });
  for (const b of present(st, p.id)) {
    remember(st, b, { kind: 'fire', where: p.id, valence: -0.9, text: `Got out of the ${p.name} fire`, shapes: { nerve: +1 }, weight: 3 });
    b.goal = b.home;
  }
  for (const b of st.beings) if (b.work === p.id && !b.gone) remember(st, b, { kind: 'fire', where: p.id, valence: -0.6, text: `The ${p.name} burned; no shifts for a while` });
}

// ---------------------------------------------------------------- replay (remove a nudge, re-run history)
// A replay you can run in slices (so a page can show progress instead of freezing). runTo is the one-shot form.
export function replayer(lens, seed, nudges, tick, tuning, from) {
  const st = from ? structuredClone(from) : createWorld(lens, seed, tuning);
  const queue = [...nudges].filter((n) => !n.removed).sort((a, b) => a.t - b.t || a.id - b.id);
  let qi = 0;
  while (qi < queue.length && queue[qi].t < st.tick) qi++;
  const t0 = st.tick;
  return {
    st,
    get done() { return st.tick >= tick; },
    get progress() { return tick <= t0 ? 1 : Math.min(1, (st.tick - t0) / (tick - t0)); },
    run(maxTicks = Infinity) {
      for (let i = 0; i < maxTicks && st.tick < tick; i++) {
        while (qi < queue.length && queue[qi].t === st.tick) {
          const n = queue[qi++];
          try { applyNudge(st, lens, n); } catch (err) { st.meta.badNudges = (st.meta.badNudges ?? 0) + 1; } // the same touch fails the same way every replay
        }
        step(st, lens);
      }
      return st.tick >= tick;
    },
  };
}

export function runTo(lens, seed, nudges, tick, tuning, from) {
  const r = replayer(lens, seed, nudges, tick, tuning, from);
  r.run();
  return r.st;
}

export function fingerprint(st) {
  const core = st.beings.map((b) => [b.id, Math.round(b.x * 10), Math.round(b.y * 10), b.cash, b.awareness, b.fork, (b.rapport ?? 0).toFixed(3), b.movement, b.memories.length, Object.entries(b.beliefs).map(([k, v]) => k + v.claim + v.strength.toFixed(3)).join('/')].join(',')).join(';');
  return hashString(core + '|' + st.events.length + '|' + st.rng.s + '|' + Object.keys(st.bonds).length).toString(16);
}

function deepMerge(a, b) {
  for (const k in b) {
    if (b[k] && typeof b[k] === 'object' && !Array.isArray(b[k])) a[k] = deepMerge(a[k] ?? {}, b[k]);
    else a[k] = b[k];
  }
  return a;
}

// handed to lenses so they never reach into engine internals
export const api = { canCouple, rand, chance, pick, pickWeighted, addBeing, addThing, logEvent, remember, believe, bond, peekBond, bondsOf, burn, addRapport, placeById, beingById, present, standing, gainXp, mod, skillLevel, totalLevel, TICKS_PER_DAY, hourOf, dayOf };
setLifeApi(api);
