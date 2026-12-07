// Prices: what an edit costs and what a lot is worth. Pure.
import { LOT } from './lot_config.js';
import { wallUnits, itemOf, listObjects, wallLen } from './lot_geom.js';

const wallPrice = (m) => LOT.prices.wall[m] || 0;
const floorPrice = (m) => LOT.prices.floor[m] || 0;
export function openingPrice(item, catalog) {
  const c = itemOf(item, catalog);
  return c?.price ?? LOT.prices.openings[item] ?? 0;
}
export function stairsPrice(item, catalog) {
  const c = itemOf(item, catalog);
  return c?.price ?? LOT.prices.stairs[item] ?? 0;
}

/** Price of building this many metres of new wall. */
export const wallCost = (metres) => Math.round(metres * LOT.costs.wallPerMetre);
export const floorCost = (material, tiles = 1) => floorPrice(material) * tiles;
export const paintCost = (material, metres) => Math.round(metres * (LOT.costs.paintPerMetre + wallPrice(material)));

function unitSet(lot) {
  const m = new Map();
  lot.levels.forEach((lv, li) => {
    for (const w of lv.walls) for (const u of wallUnits(w)) m.set(`${li}|${u.key}`, { len: u.s1 - u.s0, w });
  });
  return m;
}

/**
 * editCost(before, after, catalog?) -> { cost, refund, net }
 * cost: what the new things cost (new wall metres, floors laid, doors/windows/stairs added, wall sides repainted);
 * refund: LOT.costs.refundRate of what was removed. net = cost - refund (charge it; negative = money back).
 */
export function editCost(before, after, catalog) {
  let cost = 0, refund = 0;
  const ua = unitSet(before), ub = unitSet(after);
  for (const [k, u] of ub) if (!ua.has(k)) cost += u.len * LOT.costs.wallPerMetre;
  for (const [k, u] of ua) if (!ub.has(k)) refund += u.len * LOT.costs.wallPerMetre * LOT.costs.refundRate;
  const levels = Math.max(before.levels.length, after.levels.length);
  for (let li = 0; li < levels; li++) {
    const a = before.levels[li] || { floors: {}, openings: [], stairs: [], walls: [] };
    const b = after.levels[li] || { floors: {}, openings: [], stairs: [], walls: [] };
    for (const [k, m] of Object.entries(b.floors)) if (a.floors[k] !== m) cost += floorPrice(m);
    for (const [k, m] of Object.entries(a.floors)) if (!b.floors[k]) refund += floorPrice(m) * LOT.costs.refundRate;
    const ida = new Set(a.openings.map((o) => o.id)), idb = new Set(b.openings.map((o) => o.id));
    // openings re-homed on a split wall keep their id: only truly new/removed ones count
    for (const o of b.openings) if (!ida.has(o.id)) cost += openingPrice(o.item, catalog);
    for (const o of a.openings) if (!idb.has(o.id)) refund += openingPrice(o.item, catalog) * LOT.costs.refundRate;
    const sa = new Set(a.stairs.map((s) => s.id)), sb = new Set(b.stairs.map((s) => s.id));
    for (const s of b.stairs) if (!sa.has(s.id)) cost += stairsPrice(s.item, catalog);
    for (const s of a.stairs) if (!sb.has(s.id)) refund += stairsPrice(s.item, catalog) * LOT.costs.refundRate;
    // repainted wall sides (by wall id; a wall that was split keeps its paint, so compare per id)
    const wa = new Map(a.walls.map((w) => [w.id, w]));
    for (const w of b.walls) {
      const old = wa.get(w.id);
      for (const side of ['a', 'b']) {
        const m = w.paint?.[side];
        if (m && old && old.paint?.[side] !== m) cost += paintCost(m, wallLen(w));
      }
    }
  }
  cost = Math.round(cost);
  refund = Math.round(refund);
  return { cost, refund, net: cost - refund };
}

/** Structure value: walls, wall finishes, floors, openings, stairs. */
export function structureValue(lot, catalog) {
  let v = 0;
  for (const lv of lot.levels) {
    for (const w of lv.walls) {
      const L = wallLen(w);
      v += L * LOT.costs.wallPerMetre;
      for (const side of ['a', 'b']) if (w.paint?.[side]) v += L * wallPrice(w.paint[side]);
    }
    for (const m of Object.values(lv.floors)) v += floorPrice(m);
    for (const o of lv.openings) v += openingPrice(o.item, catalog);
    for (const s of lv.stairs || []) v += stairsPrice(s.item, catalog);
  }
  return Math.round(v);
}

/** lotValue(lot, objects, catalog) -> dollars: land + structure + furniture. */
export function lotValue(lot, objects = [], catalog) {
  const land = lot.w * lot.d * LOT.costs.landPerTile;
  let furniture = 0;
  for (const o of listObjects(objects)) {
    if (o.lot && lot.id && o.lot !== lot.id) continue;
    furniture += itemOf(o.item, catalog)?.price || 0;
  }
  return Math.round(land + structureValue(lot, catalog) + furniture);
}
