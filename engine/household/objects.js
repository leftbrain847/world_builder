// Object helpers: what kind of thing an item is, whether it works, free spots, finding the nearest one.
import { itemOf, objectsOn } from './world.js';
import { GAME } from './game.js';
import { spotsOf, spotPoint, centerOf, spotIsOn } from './grid.js';
import { dist, clamp } from './util.js';
import { SIM } from './config.js';

// What kind of thing an item is: its catalog tags, plus the game's rules (game.kinds):
//   { byId: [[kind, RegExp on item id]], implies: { kind: [kinds it also is] }, byCategory: [categories that are kinds] }
// The engine itself relies on a few kinds: 'seat' and 'bed' (also any item offering 'sit' / 'sleep'), 'crib', 'puddle'.
// The cache is keyed by the game, so a second game re-derives kinds.
export function kindsOf(item) {
  if (!item) return [];
  const rules = GAME.kinds || {};
  if (item._kinds && item._kinds.rules === rules) return item._kinds.list;
  const out = new Set(item.tags || []);
  if (item.id === 'puddle') out.add('puddle');
  for (const [k, re] of rules.byId || []) if (re.test(item.id)) out.add(k);
  for (const c of rules.byCategory || []) if (item.category === c) out.add(c);
  for (let pass = 0; pass < 2; pass++) for (const k of [...out]) for (const x of rules.implies?.[k] || []) out.add(x);
  const list = [...out];
  try { Object.defineProperty(item, '_kinds', { value: { rules, list }, enumerable: false, configurable: true }); } catch { /* frozen item */ }
  return list;
}
export const isKind = (item, k) => kindsOf(item).includes(k);
export const isSeat = (item) => isKind(item, 'seat') || (item?.interactions || []).includes('sit');
export const isBed = (item) => isKind(item, 'bed') || (item?.interactions || []).includes('sleep');

export const working = (obj) => !obj.state?.broken && !obj.state?.fire;

// quality of an item for a need relative to a baseline ad: 0.6 .. 1.6
export function quality(item, need, base) {
  const v = item?.ads?.[need];
  if (v == null || !base) return 1;
  return clamp(v / base, 0.6, 1.6);
}

export function spotFree(world, obj, spot, nid) {
  const u = obj.state?.users?.[spot.id];
  return !u || u === nid || !world.neighbors[u]?.action;
}

export function freeSpots(world, obj, nid, filter) {
  const item = itemOf(world, obj);
  return spotsOf(item).filter((s) => (!filter || filter(s, item)) && spotFree(world, obj, s, nid));
}

export function reserve(obj, spotId, nid) {
  obj.state.users = obj.state.users || {};
  obj.state.users[spotId] = nid;
}
export function release(world, nid) {
  for (const o of Object.values(world.objects)) {
    const u = o.state?.users;
    if (!u) continue;
    for (const k of Object.keys(u)) if (u[k] === nid) delete u[k];
    if (!Object.keys(u).length) delete o.state.users;
  }
}

// nearest object on the neighbor's current lot passing pred(obj, item); optionally needing a free spot
export function nearest(world, nb, pred, { free = false, from = nb.pos, spotFilter, maxDist = Infinity } = {}) {
  let best = null;
  const fromLevel = from.level ?? nb.pos.level ?? 0;
  for (const o of objectsOn(world, nb.at)) {
    const item = itemOf(world, o);
    if (!item || !pred(o, item)) continue;
    if (free && !freeSpots(world, o, nb.id, spotFilter).length) continue;
    const d = dist(from, centerOf(o, item)) + Math.abs((o.level || 0) - fromLevel) * SIM.move.levelTiles;
    if (d <= maxDist && (!best || d < best.d)) best = { obj: o, item, d };
  }
  return best;
}

export function all(world, nb, pred) {
  return objectsOn(world, nb.at).map((o) => ({ obj: o, item: itemOf(world, o) })).filter(({ obj, item }) => item && pred(obj, item));
}

// the closest free spot of obj to a point
export function closestSpot(world, obj, nid, from, filter) {
  const item = itemOf(world, obj);
  let best = null;
  for (const s of freeSpots(world, obj, nid, filter)) {
    const d = dist(from, spotPoint(obj, item, s));
    if (!best || d < best.d) best = { spot: s, d };
  }
  return best?.spot || null;
}

// seats (chairs, sofas) near a point, each with a free seat spot
export function seatsNear(world, nb, center, radius, extra = () => true) {
  const out = [];
  const level = center.level ?? nb.pos.level ?? 0;
  for (const o of objectsOn(world, nb.at)) {
    if ((o.level || 0) !== level) continue; // a chair upstairs is not "near" the table below it
    const item = itemOf(world, o);
    if (!item || !isSeat(item) || !working(o) || !extra(o, item)) continue;
    const c = centerOf(o, item);
    const d = dist(center, c);
    if (d > radius) continue;
    const spot = closestSpot(world, o, nb.id, center, (s, it) => spotIsOn(it, s) || !it.spots);
    if (spot) out.push({ obj: o, item, spot, d });
  }
  return out.sort((a, b) => a.d - b.d);
}
