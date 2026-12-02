// A room's walls lowered for Cutaway and Down (web/walls.js decides which). The room kit (vendor interiors.js) builds
// each wall as one mesh of boxes from the floor up, so a wall is lowered by clamping its vertices' heights: a box cut
// that way is still a box, a skirting with its top on. The front wall's door frame and the window glass go down with
// their wall. Ceilings and the lamps hanging from them hide whenever any wall is down. Heights ease (WALLS.ease), so
// walls drop and rise smoothly; nothing is rebuilt, and the vertices are only touched while a wall is moving.
import { WALLS, SIDES, roomWallCuts, easeTo } from './walls.js';

const SLAB = 0.06; // m past a wall's faces that still counts as on the wall (sills, the door frame)

/**
 * room: buildInterior's result. Returns { update(cam, mode, dt) (cam: the camera in the room's frame), cuts (which
 * walls are down now), lowered (any), heights }.
 */
export function createRoomCut(room, C = WALLS) {
  const { w, d, h } = room.size, t = 0.15, full = h + 0.5;
  const planes = { front: ['z', d / 2 - t / 2], back: ['z', -d / 2 + t / 2], left: ['x', -w / 2 + t / 2], right: ['x', w / 2 - t / 2] };
  const sideOf = (x, z) => { // the wall a point is on, or -1
    for (let k = 0; k < SIDES.length; k++) { const [ax, v] = planes[SIDES[k]]; if (Math.abs((ax === 'x' ? x : z) - v) <= t / 2 + SLAB) return k; }
    return -1;
  };
  const parts = []; // { pos (attribute), y0 (Float32Array), side (Int8Array) }
  const take = (mesh, only) => {
    const pos = mesh?.geometry?.attributes.position; if (!pos) return;
    const y0 = new Float32Array(pos.count), side = new Int8Array(pos.count);
    for (let i = 0; i < pos.count; i++) { y0[i] = pos.getY(i); const s = only != null ? only : sideOf(pos.getX(i), pos.getZ(i)); side[i] = only == null && s >= 0 && s !== 0 && mesh.name === 'kit_trim' ? -1 : s; }
    parts.push({ mesh, pos, y0, side });
  };
  const by = (n) => room.group.getObjectByName(n);
  SIDES.forEach((s, k) => take(by(`wall_${s}`), k));
  take(by('windows')); take(by('kit_trim')); // the glass in its wall; the door frame on the front wall (furniture keeps clear of it)
  const hide = ['ceiling', 'kit_lamp_lamp'].map(by).filter(Boolean);
  const heights = SIDES.map(() => full), target = SIDES.map(() => full);
  let cuts = roomWallCuts(room.size, { x: 0, z: 0 }, 'up', C), lowered = false;
  function apply() {
    for (const p of parts) {
      for (let i = 0; i < p.y0.length; i++) { const s = p.side[i]; p.pos.setY(i, s < 0 ? p.y0[i] : Math.min(p.y0[i], heights[s])); }
      p.pos.needsUpdate = true;
    }
  }
  return {
    get cuts() { return cuts; }, get lowered() { return lowered; }, heights,
    update(cam, mode, dt) {
      cuts = roomWallCuts(room.size, cam, mode, C);
      SIDES.forEach((s, k) => { target[k] = cuts[s] ? C.skirt : full; });
      lowered = SIDES.some((s) => cuts[s]);
      for (const m of hide) m.visible = mode === 'up';
      let moved = false;
      for (let k = 0; k < heights.length; k++) { const v = easeTo(heights[k], target[k], dt, C); if (v !== heights[k]) { heights[k] = v; moved = true; } }
      if (moved) apply();
    },
    /** Jump straight to the heights for this camera and mode (a room just built). */
    snap(cam, mode) { this.update(cam, mode, 0); for (let k = 0; k < heights.length; k++) heights[k] = target[k]; apply(); },
  };
}
