// Walls Up / Cutaway / Down, as The Sims has them. Pure (no three.js, no DOM): which walls of a room drop for a camera,
// which buildings stand between the camera and the person it is with, and which buildings open up round the camera's
// focus in the dollhouse view. The drawing lives in web/room_cut.js (a room's walls) and web/dollhouse.js (the town).
//
// Up: every wall. Cutaway: inside a room, the walls between the camera and the room's centre drop to skirting height;
// in the town, the buildings between the camera and the person it is with drop to their ground-floor walls at skirting
// height. Down: inside a room, every wall at skirting height; in the town, every enterable building near the camera's
// focus drops to skirting height and shows its real room inside, with its people.

export const WALLS = {
  modes: ['up', 'cutaway', 'down'],
  start: 'up', // a new player's setting
  skirt: 0.4, // m: how high a lowered wall stands
  ease: 7, // 1/s: lowered walls follow their target height at this exponential rate (a smooth drop and rise)
  room: {
    face: 0.15, // Cutaway: a wall drops when the camera is past this share of the room's half-size toward it (from the centre)
    pull: 7, // m: with walls lowered, the camera may pull back this far past them (the Behind camera's clamp relaxes)
    rise: 1.2, // m: and it rises a little higher, to look over the skirting
    ground: 0x6a6258, // the ground round a room you look into from outside its lowered walls
  },
  town: {
    radius: { big: 45, small: 30 }, // m round the camera's focus in which buildings open up (Down); small: a phone
    hyst: 8, // m: an open building stays open until it is this much further out (no flicker at the edge)
    max: { big: 8, small: 4 }, // rooms built at once at most (the nearest)
    builds: 1, // rooms built per frame at most (a hitch-free walk)
    grace: 3, // s: Cutaway keeps a building cut and its room open this long after it was last in the way
    pad: 0.8, // m: Cutaway counts a building as in the way when the sightline passes within this of its walls
    lookHeight: 1.3, // m: Cutaway's sightline ends at this height on the person
    cityCut: 1.1, // m: the City view's Cutaway keeps walls this high (Down: skirting), with the rooms open
    floorTint: 0.92, // the lot floor under an open room: its floor material, a touch darker
    shadows: false, // open rooms cast no shadows of their own (each would cost a second draw call per mesh, the phone's budget)
    env: 0.55, // an open room's materials in the town take this much of the sky's light (rooms indoors take none)
  },
};

/** The next setting round the cycle Up -> Cutaway -> Down -> Up. */
export function nextWallMode(m, C = WALLS) { const i = C.modes.indexOf(m); return C.modes[(i + 1) % C.modes.length]; }

/** A stored setting, or the start one when it isn't a known mode. */
export const wallModeOf = (m, C = WALLS) => (C.modes.includes(m) ? m : C.start);

export const SIDES = ['front', 'back', 'left', 'right']; // the room kit's wall names: front is +z (the door), right is +x

/**
 * Which walls of a room are down, for a camera at (x, z) in the room's own frame (centre 0, 0; size w x d).
 * Up: none. Down: all. Cutaway: those between the camera and the room's centre: a wall is down when the camera is past
 * C.room.face of the room's half-size from the centre toward it (so a camera in a corner drops the two walls there).
 * Returns { front, back, left, right } (true = lowered).
 */
export function roomWallCuts(size, cam, mode, C = WALLS) {
  const all = (v) => Object.fromEntries(SIDES.map((s) => [s, v]));
  if (mode === 'down') return all(true);
  if (mode !== 'cutaway') return all(false);
  const fx = C.room.face * size.w / 2, fz = C.room.face * size.d / 2;
  return { front: cam.z > fz, back: cam.z < -fz, left: cam.x < -fx, right: cam.x > fx };
}

/**
 * Where the camera may go in a room with some walls lowered: the room's inner box, pushed out by C.room.pull past
 * each lowered side. cuts: roomWallCuts. Returns { minX, maxX, minZ, maxZ } in the room's frame (before any gap).
 */
export function roomCameraBox(size, cuts, C = WALLS) {
  const hx = size.w / 2, hz = size.d / 2, P = C.room.pull;
  return { minX: -hx - (cuts.left ? P : 0), maxX: hx + (cuts.right ? P : 0), minZ: -hz - (cuts.back ? P : 0), maxZ: hz + (cuts.front ? P : 0) };
}

/** Does the segment a -> b (x, z) pass within pad of rect [x0, z0, x1, z1]? Returns the entry parameter t in [0, 1], or null. */
function segRect(a, b, r, pad) {
  const dx = b.x - a.x, dz = b.z - a.z; let t0 = 0, t1 = 1;
  for (const [p, d, lo, hi] of [[a.x, dx, r[0] - pad, r[2] + pad], [a.z, dz, r[1] - pad, r[3] + pad]]) {
    if (Math.abs(d) < 1e-9) { if (p < lo || p > hi) return null; continue; }
    let u = (lo - p) / d, v = (hi - p) / d; if (u > v) [u, v] = [v, u];
    t0 = Math.max(t0, u); t1 = Math.min(t1, v); if (t0 > t1) return null;
  }
  return t0;
}

/**
 * Cutaway in the town: the buildings that stand between the camera and the person it is with. footprints:
 * [{ rect: [x0, z0, x1, z1], h (roof height), placeId }]. cam, look: { x, y, z } (look: the person's chest). A building
 * is in the way when the sightline passes through its box (grown by pad) below its roof; one the person stands in or
 * right against is in the way too (they are hidden in its walls). Returns the place ids, nearest the camera first.
 */
export function buildingsBetween(footprints, cam, look, pad = WALLS.town.pad) {
  const out = [];
  for (const f of footprints) {
    const t = segRect(cam, look, f.rect, pad); if (t == null) continue;
    const y = cam.y + (look.y - cam.y) * t; // the sightline's height where it meets the building
    if (y > f.h + pad) continue; // it passes over the roof
    out.push({ id: f.placeId, t });
  }
  return out.sort((a, b) => a.t - b.t).map((q) => q.id);
}

/**
 * Down in the town: which buildings are open (their room built and shown). cands: [{ id, x, z }] (each enterable
 * building's centre); focus: { x, z }; current: the ids open now. A building opens within radius of the focus and
 * stays open until it is past radius + hyst; at most max are open, the nearest first (one already open wins a tie
 * against a new one at the same distance, so the set doesn't swap back and forth). Returns the ids, nearest first.
 */
export function openRooms(cands, focus, current = [], o = {}) {
  const radius = o.radius ?? WALLS.town.radius.big, hyst = o.hyst ?? WALLS.town.hyst, max = o.max ?? WALLS.town.max.big;
  const now = new Set(current);
  const ok = cands.map((c) => ({ id: c.id, d: Math.hypot(c.x - focus.x, c.z - focus.z), open: now.has(c.id) }))
    .filter((c) => c.d <= radius || (c.open && c.d <= radius + hyst));
  ok.sort((a, b) => (a.d - (a.open ? hyst : 0)) - (b.d - (b.open ? hyst : 0)) || a.id - b.id);
  return ok.slice(0, Math.max(0, max)).sort((a, b) => a.d - b.d || a.id - b.id).map((c) => c.id);
}

/** One step of a lowered wall's height toward its target (exponential, frame-rate independent); snaps when close. */
export function easeTo(h, target, dt, C = WALLS) {
  const k = 1 - Math.exp(-C.ease * Math.max(0, dt)), v = h + (target - h) * k;
  return Math.abs(v - target) < 0.005 ? target : v;
}
