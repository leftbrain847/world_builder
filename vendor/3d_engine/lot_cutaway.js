// Walls Up / Cutaway / Down for free-form lot walls. Pure (no three.js, no DOM).
//
// Ported from world_builder web/walls.js (commit a5d559c): WALLS (modes, start, skirt, ease), nextWallMode,
// wallModeOf and easeTo are copied as they are there. world_builder's roomWallCuts() works on a box room with four
// named walls; a lot has any number of straight and 45-degree walls bounding any number of rooms, so lotWallCuts()
// below replaces it with a per-wall rule: in Cutaway a wall drops when the camera looks at its face squarely enough
// (|cos| > WALLS.face) and the side away from the camera is a room, so you see into rooms but outside walls with only
// yard behind them stay up. The drawing (vertex heights clamped and eased, nothing rebuilt) follows world_builder
// web/room_cut.js and lives in src/lot_view.js.

export const WALLS = {
  modes: ['up', 'cutaway', 'down'],
  start: 'up', // a new player's setting
  skirt: 0.4, // m: how high a lowered wall stands
  ease: 7, // 1/s: lowered walls follow their target height at this exponential rate (a smooth drop and rise)
  face: 0.25, // Cutaway: a wall drops when the camera's direction to it is more square-on than this (cos of the angle)
};

/** The next setting round the cycle Up -> Cutaway -> Down -> Up. */
export function nextWallMode(m, C = WALLS) { const i = C.modes.indexOf(m); return C.modes[(i + 1) % C.modes.length]; }

/** A stored setting, or the start one when it isn't a known mode. */
export const wallModeOf = (m, C = WALLS) => (C.modes.includes(m) ? m : C.start);

/** One step of a lowered wall's height toward its target (exponential, frame-rate independent); snaps when close. */
export function easeTo(h, target, dt, C = WALLS) {
  const k = 1 - Math.exp(-C.ease * Math.max(0, dt)), v = h + (target - h) * k;
  return Math.abs(v - target) < 0.005 ? target : v;
}

/**
 * Which walls of a level are lowered for a camera at cam {x, z} (lot coordinates).
 * walls: the level's walls ({ id, x0, z0, x1, z1 }); sides: rooms.wallSides() for the level ({ [id]: { a, b } },
 * a room index or -1 for outdoors). Up: none; Down: all; Cutaway: see the header. Returns { [wallId]: true|false }.
 */
export function lotWallCuts(walls, sides, cam, mode, C = WALLS) {
  const out = {};
  for (const w of walls) {
    if (mode === 'down') { out[w.id] = true; continue; }
    if (mode !== 'cutaway') { out[w.id] = false; continue; }
    const L = Math.hypot(w.x1 - w.x0, w.z1 - w.z0) || 1;
    const nx = -(w.z1 - w.z0) / L, nz = (w.x1 - w.x0) / L; // side a's normal
    const vx = cam.x - (w.x0 + w.x1) / 2, vz = cam.z - (w.z0 + w.z1) / 2;
    const d = (vx * nx + vz * nz) / (Math.hypot(vx, vz) || 1); // > 0: the camera is on side a
    const s = sides[w.id] || { a: -1, b: -1 };
    const far = d > 0 ? s.b : s.a;
    out[w.id] = Math.abs(d) > C.face && far >= 0;
  }
  return out;
}

/** Target height of each wall: full (any height at or above the tallest wall: as built) or C.skirt when lowered. */
export const wallTargets = (walls, cuts, full, C = WALLS) => walls.map((w) => (cuts[w.id] ? C.skirt : full));
