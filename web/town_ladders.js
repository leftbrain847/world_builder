// Ladders onto roofs: iron fire escapes on the tenements, a ladder up the side of the ironworks to the catwalk over
// its sawtooth roof, and the rail yard's water tower. Pure (no three.js, no DOM), so it runs in node tests.
// Each ladder is the shared engine's makeLadder (vendor/3d_engine/ladders.js): its foot stands on the pavement beside a
// wall, its top lands on the roof, and up there you're held in the roof's bounds, which come from the footprint.
import { makeLadder, LADDER } from '../vendor/3d_engine/ladders.js';
import { floorsHeight } from './town_plan.js';

export const LADDERS = {
  footOff: 0.7, // m from the wall to the ladder's foot (where you stand to climb)
  parapet: 0.55, // m of parapet and gutter kept between a roof walker and the roof's edge
  roofLift: 0.16, // m: the roof slab over the walls' top (town.js lays it there)
  fire: ['tenA', 'tenB'], // places with an iron fire escape up a side wall
  works: { key: 'ironworks', walls: 8, peak: 2.75, catwalk: 1.3 }, // the ironworks' walls (m), its catwalk over the roof teeth (m above the walls), the catwalk's width (m)
  tower: { place: 'railyard', at: [0.27, 0.75], r: 2.2, legs: 9, tank: 4, deck: 1.2, clear: 2.4 }, // where in the rail yard (share of its width, depth), tank radius, legs' height, tank height (m), half the roof walk (m), obstacle half size round the legs (m)
  level: 1, // the roofs' nav level
};

/** The engine's ladder timing, with the step off at the top long enough to clear a wall's thickness and the parapet. */
export const CLIMB = { ...LADDER, stepOff: LADDERS.footOff + LADDERS.parapet + 0.5, reach: 1.6 };

const inset = (r, m) => ({ minX: r[0] + m, minZ: r[1] + m, maxX: r[2] - m, maxZ: r[3] - m });
const inRect = (r, x, z, m = 0) => x > r[0] - m && x < r[2] + m && z > r[1] - m && z < r[3] + m;

/** Which side wall (E or W, or N/S for a building facing E/W) of a footprint has open pavement outside it. */
function sideWall(plan, pl, cfg) {
  const [x0, z0, x1, z1] = pl.footprint.rect, ew = pl.facing === 'E' || pl.facing === 'W';
  const cands = ew ? [['N', (x0 + x1) / 2, z0 - cfg.footOff, 0], ['S', (x0 + x1) / 2, z1 + cfg.footOff, Math.PI]] // [side, foot x, foot z, heading toward the wall]
    : [['W', x0 - cfg.footOff, z0 + (z1 - z0) * 0.6, Math.PI / 2], ['E', x1 + cfg.footOff, z0 + (z1 - z0) * 0.6, -Math.PI / 2]];
  // the side with room outside it: no other building there; a side by the road is fine (fire escapes face streets)
  const free = cands.filter(([, x, z]) => !plan.footprints.some((f) => f !== pl.footprint && inRect(f.rect, x, z, 1.2)));
  const [side, x, z, toward] = (free.length ? free : cands)[0];
  return { side, x, z, facing: toward }; // the climber faces the wall
}

/**
 * The ladders and what they lead to. Returns { ladders: [ladder + {id, kind: 'ladder', what, wall, place}], tower: {x, z, ...} | null,
 * obstacles: [[x0, z0, x1, z1]] (the tower's legs) }.
 */
export function placeLadders(plan, cfg = LADDERS) {
  const out = [], R = plan.C.road.curb;
  const add = (o) => { const l = makeLadder({ ...o, id: `ladder${out.length}` }); l.what = o.what; l.place = o.place ?? null; l.side = o.side ?? null; out.push(l); return l; };
  for (const key of cfg.fire) {
    const pl = plan.places.find((p) => p.key === key); if (!pl?.footprint) continue;
    const w = sideWall(plan, pl, cfg), top = R + floorsHeight(pl.look.floors) + cfg.roofLift;
    add({ x: w.x, z: w.z, base: R, top, facing: w.facing, baseLevel: 0, topBounds: { level: cfg.level, ...inset(pl.footprint.rect, cfg.parapet), y: top }, what: 'fire', place: pl.id, side: w.side });
  }
  const wk = plan.places.find((p) => p.key === cfg.works.key);
  if (wk?.footprint) {
    const w = sideWall(plan, wk, cfg), [x0, z0, x1, z1] = wk.footprint.rect, top = R + cfg.works.walls + cfg.works.peak, c = cfg.works.catwalk, m = 0.25;
    // the catwalk runs the length of the roof just inside the wall the ladder is on
    const b = w.side === 'W' ? { minX: x0 + m, maxX: x0 + m + c } : w.side === 'E' ? { minX: x1 - m - c, maxX: x1 - m } : { minX: x0 + m, maxX: x1 - m };
    const bz = w.side === 'N' ? { minZ: z0 + m, maxZ: z0 + m + c } : w.side === 'S' ? { minZ: z1 - m - c, maxZ: z1 - m } : { minZ: z0 + m, maxZ: z1 - m };
    add({ x: w.x, z: w.z, base: R, top, facing: w.facing, baseLevel: 0, topBounds: { level: cfg.level, ...b, ...bz, y: top }, what: 'works', place: wk.id, side: w.side });
  }
  let tower = null;
  const yard = plan.places.find((p) => p.key === cfg.tower.place);
  if (yard) {
    const T = cfg.tower, [x0, z0, x1, z1] = yard.rect, x = x0 + (x1 - x0) * T.at[0], z = z0 + (z1 - z0) * T.at[1], top = T.legs + T.tank;
    tower = { x, z, r: T.r, legs: T.legs, tank: T.tank, top, rect: [x - T.clear, z - T.clear, x + T.clear, z + T.clear] };
    // the ladder climbs the tank's east side from the ground to its roof
    add({ x: x + T.r + cfg.footOff, z, base: 0, top, facing: -Math.PI / 2, baseLevel: 0, topBounds: { level: cfg.level, minX: x - T.deck, maxX: x + T.deck, minZ: z - T.deck, maxZ: z + T.deck, y: top }, what: 'tower', side: 'E' });
  }
  return { ladders: out, tower, obstacles: tower ? [tower.rect] : [] };
}

/** The ladder whose top bounds hold this point (someone on that roof), or null. */
export const roofOf = (ladders, a) => ladders.find((l) => (a.level ?? 0) === l.topLevel && a.bounds === l.topBounds) ?? null;

/** Ground bounds check for tests: is this point outside every building and on the plan? */
export function onGround(plan, x, z) {
  const b = plan.bounds;
  return x > b.minX && x < b.maxX && z > b.minZ && z < b.maxZ && !plan.footprints.some((f) => inRect(f.rect, x, z));
}
