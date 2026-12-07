// The lot engine (pure, game-agnostic): grid, walls, doors/windows, floors, rooms, stairs, roof plan, placement rules,
// walking, costs. Edits are pure functions that return a new Lot (undo = keep the old one); invalid edits throw a
// LotError whose .reason is a short sentence for the player, and every edit has a check*() twin that does not throw.
// Games set prices, material ids and room rules with configureLot() and their catalog with useCatalog().
import { _setRoomsImpl } from './lot_model.js';
import { rooms } from './lot_rooms.js';

_setRoomsImpl((lot, level) => rooms(lot, level));

export { LOT, configureLot } from './lot_config.js';
export {
  LotError, useCatalog, catalogMap, itemOf, wallLen, wallDir, sideNormal, unitsOf, wallUnits, unitMap, projectOnWall,
  solidPieces, openingSpec, openingSpan, footprintRect, localToWorld, spotsWorld, rotDims, rotFace, edgeOf, layerOf, isSurface,
  tileKey, parseKey, listObjects, catalogMap as _catalogMap,
} from './lot_geom.js';
export {
  emptyLot, normalizeLot, cloneLot, checkWall, addWall, addRoomWalls, removeWall, eraseWalls, findWall, checkOpening,
  addOpening, removeOpening, flipOpening, paintWall, paintWalls, checkFloor, setFloor, setFloors, fillFloor,
  checkStairs, addStairs, removeStairs, stairsRect, stairsEnds, stairsTiles, setRoof, addFence, removeFence,
  addLandscape, removeLandscape, sideMaterial, supportTiles,
} from './lot_model.js';
export { rooms, roomAt, regions, regionAt, wallSides, roomWallSides, triOf } from './lot_rooms.js';
export { WALLS, nextWallMode, wallModeOf, easeTo, lotWallCuts, wallTargets } from './lot_cutaway.js';
export { canPlace, doorTiles } from './lot_place.js';
export { walkGrid, findPath, createNav, unreachableObjects, cellOf, pathLength, DIRS } from './lot_walk.js';
export { roofPlan, roofArea } from './lot_roof.js';
export { editCost, lotValue, structureValue, wallCost, floorCost, paintCost, openingPrice, stairsPrice } from './lot_value.js';
