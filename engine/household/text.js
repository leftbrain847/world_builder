// The one place the engine turns event kinds, action ids and reason codes into words: through the game's text
// table (game.texts). Without one, the key itself comes back, so the engine never carries words of its own.
import { GAME } from './game.js';

const T = () => GAME.texts || {};

const nameOf = (world) => (id) => {
  const n = world.neighbors[id];
  return n ? `${n.first} ${n.last}`.trim() : '';
};
const firstOf = (world) => (id) => world.neighbors[id]?.first || '';

// EVENT_TEXT[kind](params, { name(id), first(id) }) -> sentence
export function eventText(world, key, params) {
  const f = T().EVENT_TEXT?.[key];
  if (!f) return key;
  try { return f(params, { name: nameOf(world), first: firstOf(world) }); } catch { return key; }
}

// ACTION_LABELS[id]: a string, or (params) -> string
export function actionLabel(id, params = {}) {
  const l = T().ACTION_LABELS?.[id];
  if (l == null) return id;
  return typeof l === 'function' ? l(params) : l;
}

export const reasonText = (code) => (code == null ? code : T().REASONS?.[code] ?? code);
export const status = (k) => T().STATUS?.[k] || k;
export const skillText = (s) => T().SKILL_LABELS?.[s] || s;
export const needText = (n) => T().NEED_LABELS?.[n] || n;
export const moodText = (id) => T().MOOD_LABELS?.[id] || id;
export const stageText = (age) => T().STAGE_LABELS?.[age] || age;
// for games that keep extra word lists in their table (e.g. dish names)
export const textList = (key) => T()[key];
