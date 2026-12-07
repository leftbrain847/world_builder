// Engine defaults for the lot model (walls, openings, floors, rooms, walking, costs). Pure data: no three, no DOM.
// Game-agnostic: no prices, material tables or room vocabulary live here. A game calls configureLot({...}) once at
// boot to set its costs, prices, material ids and room rules (a kit can carry these as its `lot` slice, e.g. kits/modern/finishes.js).
// Units: 1 tile = 1 metre.

export const LOT = {
  tile: 1,
  maxLevels: 2,
  // vertical layout: level n's floor top is at n * levelHeight; walls are wall.height tall (the rest is the slab)
  levelHeight: 3.0,
  wall: {
    height: 2.8,
    thickness: 0.15,
    maxLength: 40,
    defaultInside: 'interior', // material ids; the game sets its own
    defaultOutside: 'exterior',
  },
  // opening shapes by item id: metres (width along the wall, height, sill = bottom above the floor) and look
  // (doors: leaf 'slab' | 'glass' | 'double'; windows: mullions at fractions of the width, a transom at a fraction of the height)
  openings: {
    door_basic: { kind: 'door', width: 0.9, height: 2.1, sill: 0, leaf: 'slab' },
    door_glass: { kind: 'door', width: 1.0, height: 2.2, sill: 0, leaf: 'glass' },
    door_double: { kind: 'door', width: 1.6, height: 2.2, sill: 0, leaf: 'double' },
    window_basic: { kind: 'window', width: 1.0, height: 1.2, sill: 0.9, mullions: [0.5] },
    window_tall: { kind: 'window', width: 0.8, height: 2.0, sill: 0.4, transom: 0.7 },
    window_wide: { kind: 'window', width: 2.0, height: 1.2, sill: 0.9, mullions: [1 / 3, 2 / 3] },
  },
  openingMargin: 0.08, // free wall kept at each wall end and between two openings
  openingSnap: 0.25, // build tools snap `at` to this step
  stairs: {
    stairs_straight: { width: 1, length: 4 },
  },
  roof: {
    styles: ['gable', 'hip', 'flat'],
    defaultStyle: 'gable',
    defaultColor: '#4a4f57',
    colors: ['#4a4f57', '#5a4a42', '#7a3e33', '#3f5a4c', '#8a8f96', '#2f3440'],
    pitch: 0.5, // rise per metre of run
    overhang: 0.45,
    flatParapet: 0.35,
  },
  // money: all zero until the game configures it
  costs: {
    wallPerMetre: 0,
    paintPerMetre: 0, // per metre of wall side, on top of the material's own price
    landPerTile: 0,
    refundRate: 0, // share of the price that demolishing gives back (undo always refunds in full)
  },
  // price lists by id: wall/floor materials (per metre of wall side / per tile), openings and stairs (each).
  // A catalog item's own price wins over these for openings and stairs.
  prices: { wall: {}, floor: {}, openings: {}, stairs: {} },
  // allowed material ids (null = any id is accepted)
  materials: { wall: null, floor: null },
  stairsLandingFloor: 'floor', // floor id laid at the top of new stairs when there is none
  // room kinds from contents: [{ kind, any: [tag or item id] }], first match wins
  roomRules: [],
  closetMaxArea: 3, // an empty enclosed space this small is a 'closet'
  walk: {
    res: 0.5, // walk grid cell size (m)
    wallClear: 0.2, // a cell whose centre is closer than this to a solid wall is blocked (diagonal walls)
    goalSearch: 2, // when a target cell is blocked, look this many cells around it for a free one
  },
  // floor objects may not sit on the tiles right next to a door (either side)
  keepDoorsClear: true,
  // upstairs floors must sit over a downstairs room (or this many tiles out from one: a small overhang)
  upperOverhang: 0,
  front: 's', // the street edge of a lot
};

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
function merge(dst, src) {
  for (const [k, v] of Object.entries(src || {})) {
    if (isObj(v) && isObj(dst[k])) merge(dst[k], v);
    else dst[k] = Array.isArray(v) ? v.slice() : isObj(v) ? merge({}, v) : v;
  }
  return dst;
}
/** Deep-merge a game's settings into LOT (costs, prices, materials, roomRules, wall defaults, ...). */
export function configureLot(settings) { merge(LOT, settings); return LOT; }

