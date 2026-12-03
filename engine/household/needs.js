// Needs: decay, the urgency curve free will uses, and the room score.
import { needText } from './text.js';
import { SIM, NEEDS } from './config.js';
import { clamp } from './util.js';
import { itemOf, objectsOn, traitsOf, traitFlag } from './world.js';
import { REWARDS, GAME } from './game.js';
import { gridFor, centerOf } from './grid.js';
import { hourOf } from './clock.js';

export { NEEDS };
export const needLabel = (n) => needText(n);

// discomfort of a need at value v (0..100): convex, steep near 0
export function discomfort(need, v) {
  const N = SIM.needs;
  return N.weight[need] * Math.pow(clamp(100 - v, 0, 100) / 100, N.power[need]) * 100;
}

// how much free will values raising `need` by `gain` right now
export function gainScore(nb, need, gain) {
  const v = nb.needs[need];
  if (gain >= 0) return discomfort(need, v) - discomfort(need, Math.min(100, v + gain));
  return -(discomfort(need, Math.max(0, v + gain)) - discomfort(need, v)) * 0.6;
}

export function perkMul(nb, need) {
  let m = 1;
  for (const p of nb.perks || []) m *= REWARDS[p]?.perk?.decay?.[need] ?? 1;
  return m;
}

// energy drains slower in the hours a neighbor is wired for (night owls at night, early birds in the morning)
function rhythmMul(world, nb) {
  const shift = traitFlag(nb, 'sleepShift', 0);
  if (!shift) return 1;
  const h = hourOf(world.t);
  if (shift > 0) return h >= 20 || h < 3 ? 0.8 : h >= 6 && h < 11 ? 1.2 : 1;
  return h >= 5 && h < 12 ? 0.8 : h >= 20 ? 1.2 : 1;
}

export function decayMul(world, nb, need) {
  let m = SIM.needs.ageMul[nb.age]?.[need] ?? 1;
  for (const t of traitsOf(nb)) m *= t.decay?.[need] ?? 1;
  m *= perkMul(nb, need);
  if (nb.pregnant && (need === 'hunger' || need === 'energy' || need === 'bladder')) m *= 1.2;
  if (need === 'energy') m *= rhythmMul(world, nb);
  const act = nb.action;
  if (act?.sleeping) m *= SIM.needs.sleepingMul[need] ?? 1;
  if (act?.decayMul?.[need] != null) m *= act.decayMul[need];
  return m;
}

export function decayNeeds(world, nb, minutes) {
  const base = SIM.needs.decayPerHour;
  for (const n of NEEDS) {
    if (n === 'room') continue;
    if (n === 'bladder' && nb.age === 'baby') { nb.needs.bladder = 100; continue; }
    nb.needs[n] = clamp(nb.needs[n] - (base[n] / 60) * minutes * decayMul(world, nb, n), 0, 100);
  }
  // comfort: standing and walking wear it down; seats restore it (handled by the action's seat comfort)
  // room: drift toward the score of the room the neighbor is in
  const target = roomTargetFor(world, nb);
  const step = (SIM.needs.roomDriftPerHour / 60) * minutes;
  const r = nb.needs.room;
  nb.needs.room = r < target ? Math.min(target, r + step) : Math.max(target, r - step);
}

export function addNeed(nb, need, amount) { nb.needs[need] = clamp(nb.needs[need] + amount, 0, 100); }

// ---------------------------------------------------------------- room score

const ROOM_CACHE_MINUTES = 10;

export function roomScores(world, lotId, level = 0) {
  const grid = gridFor(world, lotId, level);
  const cache = grid._scores;
  const stamp = Math.floor(world.t / ROOM_CACHE_MINUTES);
  if (cache && cache.stamp === stamp) return cache.scores;
  const O = SIM.objects;
  const env = new Float64Array(grid.rooms.length);
  const mess = new Float64Array(grid.rooms.length);
  for (const o of objectsOn(world, lotId)) {
    if ((o.level || 0) !== level) continue;
    const item = itemOf(world, o);
    const c = centerOf(o, item);
    const tx = Math.floor(c.x), tz = Math.floor(c.z);
    if (tx < 0 || tz < 0 || tx >= grid.w || tz >= grid.d) continue;
    const r = grid.room[tz * grid.w + tx];
    env[r] += item?.environment || 0;
    const s = o.state || {};
    if (o.item === 'puddle') mess[r] += O.puddleRoomPenalty;
    if ((s.dirt || 0) > O.dirtyAt) mess[r] += O.messRoomPenalty;
    if (s.broken) mess[r] += O.brokenRoomPenalty;
    if (s.fire) mess[r] += O.fireRoomPenalty;
    if (GAME.messOf) mess[r] += GAME.messOf(world, o, item) || 0; // the game's own kinds of mess
  }
  const scores = grid.rooms.map((room, i) => {
    const R = SIM.room;
    const base = room.outdoor ? R.outdoorBase : R.indoorBase;
    const sizeK = clamp(R.sizeRef / Math.max(1, room.size), R.sizeMin, R.sizeMax);
    return { base: clamp(base + R.perEnvironment * env[i] * sizeK, 0, 100), mess: mess[i] };
  });
  grid._scores = { stamp, scores };
  return scores;
}

export function roomTargetFor(world, nb) {
  if (!nb.at || !world.lots[nb.at]) return nb.needs.room;
  const grid = gridFor(world, nb.at, nb.pos.level || 0);
  const tx = Math.floor(nb.pos.x), tz = Math.floor(nb.pos.z);
  if (tx < 0 || tz < 0 || tx >= grid.w || tz >= grid.d) return SIM.room.outdoorBase;
  const s = roomScores(world, nb.at, nb.pos.level || 0)[grid.room[tz * grid.w + tx]];
  if (!s) return SIM.room.outdoorBase;
  let messMul = 1;
  for (const t of traitsOf(nb)) messMul *= t.mess ?? 1;
  return clamp(s.base - s.mess * messMul, 0, 100);
}
