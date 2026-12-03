// The game poured into the household engine. The engine holds no words, no catalog and no interaction table:
// setGame() (or createWorld({ game })) fills these live tables from the caller, the way a lens fills the mold.
//
// A game:
//   traits:      { id: { decay, likes, skillMul, social, mood, moodlets, mess, flags, conflicts } }
//   maxTraits:   traits a new person gets (default 3)
//   skills:      [skill ids]  (levels 0..10, practised by interactions)
//   moodlets:    { id: { amount, minutes, label, text } }
//   socials:     { id: social def }  (see socials.js for the fields the engine reads)
//   careers:     { id: { label, levels: [{ level, title, pay, days, start, hours, needs: { skills, friends } }], workNeeds } }
//   aspirations, wants, traitWants, rewards, commonWants: goals (see wants.js)
//   names:       { first(rng, gender), last(rng) }  rng: () -> [0, 1)
//   interactions:{ id: interaction def }  (see interactions.js for the definition shape)
//   texts:       { EVENT_TEXT, ACTION_LABELS, REASONS, STATUS, SKILL_LABELS, NEED_LABELS, MOOD_LABELS, STAGE_LABELS, ... }
//   tuning:      deep-merged over the engine's SIM defaults (a game adds its own knobs, e.g. SIM.cooking)
//   hideReasons: [reason] menus leave out instead of greying out
//   pending:     { kind: (world, p) => void }  game-scheduled deliveries (world.pending items with that kind)
//   messOf:      (world, obj, item) -> extra room mess for game-specific object state
//   hourly / daily: (world, householdId) => void  extra per-household rhythms
//   kinds:       { byId, implies, byCategory, walkOver }  how catalog items map to kinds (objects.js); walkOver: RegExp
//                of item ids people walk over (grid.js)

export const TRAITS = {};
export const TRAIT_IDS = [];
export const SKILLS = [];
export const MOODLETS = {};
export const SOCIALS = {};
export const CAREERS = {};
export const CAREER_IDS = [];
export const ASPIRATIONS = {};
export const ASPIRATION_IDS = [];
export const WANTS = {};
export const TRAIT_WANTS = {};
export const REWARDS = {};
export const GAME = { maxTraits: 3, names: null, texts: {}, hideReasons: new Set(), pending: {}, messOf: null, hourly: null, daily: null, interactions: {}, kinds: {}, commonWants: [] };

import { SIM } from './config.js';

// the engine's own defaults, kept so a second game starts from them rather than from the first game's tuning
const DEFAULTS = JSON.parse(JSON.stringify(SIM));
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
function mergeInto(dst, src) {
  for (const [k, v] of Object.entries(src)) {
    if (isObj(v) && isObj(dst[k])) mergeInto(dst[k], v);
    else dst[k] = isObj(v) ? JSON.parse(JSON.stringify(v)) : v;
  }
}
// back to the defaults in place, so modules holding a section (const A = SIM.autonomy) keep seeing the live one
function resetInPlace(dst, def) {
  for (const k of Object.keys(dst)) if (!(k in def)) delete dst[k];
  for (const [k, v] of Object.entries(def)) {
    if (isObj(v) && isObj(dst[k])) resetInPlace(dst[k], v);
    else dst[k] = isObj(v) || Array.isArray(v) ? JSON.parse(JSON.stringify(v)) : v;
  }
}
function resetTuning(tuning) {
  resetInPlace(SIM, DEFAULTS);
  if (tuning) mergeInto(SIM, tuning);
}

const fill = (obj, src) => { for (const k of Object.keys(obj)) delete obj[k]; Object.assign(obj, src || {}); };
const fillList = (arr, src) => { arr.length = 0; arr.push(...(src || [])); };

let current = null;
const listeners = [];
export const onGame = (fn) => listeners.push(fn);
export const currentGame = () => current;

export function setGame(game) {
  if (!game || game === current) return;
  current = game;
  resetTuning(game.tuning);
  fill(TRAITS, game.traits); fillList(TRAIT_IDS, Object.keys(game.traits || {}));
  fillList(SKILLS, game.skills);
  fill(MOODLETS, game.moodlets);
  fill(SOCIALS, game.socials);
  fill(CAREERS, game.careers); fillList(CAREER_IDS, Object.keys(game.careers || {}));
  fill(ASPIRATIONS, game.aspirations); fillList(ASPIRATION_IDS, Object.keys(game.aspirations || {}));
  fill(WANTS, game.wants); fill(TRAIT_WANTS, game.traitWants); fill(REWARDS, game.rewards);
  GAME.maxTraits = game.maxTraits ?? 3;
  GAME.names = game.names || null;
  GAME.texts = game.texts || {};
  GAME.hideReasons = new Set(game.hideReasons || []);
  GAME.pending = game.pending || {};
  GAME.messOf = game.messOf || null;
  GAME.hourly = game.hourly || null;
  GAME.daily = game.daily || null;
  GAME.interactions = game.interactions || {};
  GAME.kinds = game.kinds || {};
  GAME.commonWants = game.commonWants || [];
  for (const fn of listeners) fn(game);
}

// true if the set has no conflicting pair
export function traitsCompatible(ids) {
  for (const a of ids) for (const b of TRAITS[a]?.conflicts || []) if (ids.includes(b)) return false;
  return true;
}

// n compatible traits with a passed rng () -> [0, 1)
export function randomTraits(rng, n = GAME.maxTraits) {
  const out = [];
  let guard = 0;
  while (out.length < n && TRAIT_IDS.length && guard++ < 200) {
    const t = TRAIT_IDS[Math.floor(rng() * TRAIT_IDS.length)];
    if (!out.includes(t) && traitsCompatible([...out, t])) out.push(t);
  }
  return out;
}

// names come from the game; without one, people are numbered (no words in the engine)
export const randomFirst = (rng, gender) => GAME.names?.first?.(rng, gender) ?? `#${Math.floor(rng() * 1e4)}`;
export const randomLast = (rng) => GAME.names?.last?.(rng) ?? '';
