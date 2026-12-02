/**
 * Camera rig for a person-scale world. Modes:
 *   'behind'  raised chase camera
 *   'pov'     through the target's eyes
 *   'explore' a bodiless explorer: same as pov, at eye height, on an invisible agent
 *   'vehicle' the behind chase tuned for driving or riding: further back, higher, looking further ahead (pass the
 *             vehicle as the target: {x, y, z, heading})
 * The player's drag angle (yaw/pitch) is kept until they change it: the rig never swings back on its own.
 * clamp(pos) (optional) keeps the camera out of walls. Pure maths on {x,y,z}; the game copies the result into its camera.
 */
export const CAMERA = {
  behind: { dist: 3.6, height: 2.2, look: 1.35, ahead: 1.25, ease: 4 },
  pov: { eye: 1.6, ahead: 0.14, pitch: -0.06, ease: 10 },
  explore: { eye: 1.65, ahead: 0, pitch: -0.04, ease: 6 },
  vehicle: { dist: 7.5, height: 3.6, look: 1.4, ahead: 4, ease: 3 },
  pitchLimit: [-1.45, 1.45], // eyes/explore: look almost straight down or up
  orbit: [-0.6, 1.4], // behind: drag up/down swings the camera from down at the ground to almost overhead (radians of elevation change)
  minElevation: -0.42, // behind: lowest camera angle (rad below the look point's level); with clamp() keeping y above the ground this reaches ground level
  lift: { min: -1.45, max: 40, step: 1.5, perPx: 0.04 }, // min: down to about ankle height // explore: raise or lower the eye (m); two-finger drag up/down, or step buttons
  zoom: { min: 0.45, max: 2.6 }, // two-finger pinch: behind pulls in/out (distance), eyes/explore narrow/widen the view (fov)
  dragYaw: 160, // px per radian
  dragPitch: 220,
};

export function createRig(cfg = CAMERA) {
  const st = { mode: 'behind', yaw: 0, pitch: 0, pos: null, look: null, drag: null, zoom: 1, pinch: null, lift: 0, invertX: false, invertY: false };
  const cam = (m) => (m === 'behind' ? cfg.behind : m === 'vehicle' ? cfg.vehicle : m === 'explore' ? cfg.explore : cfg.pov);
  const chase = (m) => m === 'behind' || m === 'vehicle'; // the orbiting third-person modes
  return {
    get mode() { return st.mode; },
    get yaw() { return st.yaw; },
    get pitch() { return st.pitch; },
    setMode(m) { if (m !== st.mode) { const keep = chase(m) && chase(st.mode); st.mode = m; st.pos = keep ? st.pos : null; if (!keep) st.pitch = 0; } }, // up/down means orbit in behind, look in eyes: don't carry it over
    /** Jump to the new target next frame instead of gliding (a new person, a teleport). */
    snap() { st.pos = null; },
    dragStart(px, py) { st.drag = { px, py, yaw: st.yaw, pitch: st.pitch }; },
    dragMove(px, py) {
      if (!st.drag) return;
      const sx = st.invertX ? -1 : 1, sy = st.invertY ? -1 : 1; // the player's flip settings
      st.yaw = st.drag.yaw - sx * (px - st.drag.px) / cfg.dragYaw;
      const lim = chase(st.mode) ? cfg.orbit : cfg.pitchLimit;
      st.pitch = Math.max(lim[0], Math.min(lim[1], st.drag.pitch + sy * (chase(st.mode) ? 1 : -1) * (py - st.drag.py) / cfg.dragPitch));
    },
    dragEnd() { st.drag = null; },
    /**
     * The target turned by dh radians but the camera should keep looking the same way in the world (a stick turns
     * the body, not the view): yaw is relative to the target's heading, so take dh back off it (and off a drag in
     * progress, so the drag doesn't jump).
     */
    hold(dh) { if (!Number.isFinite(dh) || !dh) return; st.yaw -= dh; if (st.drag) st.drag.yaw -= dh; },
    /** Flip the drag directions (left/right, up/down): a player setting the game stores. */
    setInvert(x, y) { st.invertX = !!x; st.invertY = !!y; },
    get invert() { return { x: st.invertX, y: st.invertY }; },
    /** Two-finger pinch: call with the distance between the fingers (px); 1 = no zoom, larger = closer. */
    pinchStart(d, midY = 0) { st.pinch = { d, zoom: st.zoom, midY, lift: st.lift }; st.drag = null; },
    /** d: finger distance (zoom). midY: the fingers' midpoint (px); in explore, moving both fingers up raises the eye. */
    pinchMove(d, midY = null) {
      if (!st.pinch) return;
      if (st.pinch.d > 0) st.zoom = Math.max(cfg.zoom.min, Math.min(cfg.zoom.max, st.pinch.zoom * d / st.pinch.d));
      if (st.mode === 'explore' && midY != null) st.lift = Math.max(cfg.lift.min, Math.min(cfg.lift.max, st.pinch.lift + (st.invertY ? -1 : 1) * (st.pinch.midY - midY) * cfg.lift.perPx));
    },
    /** Explore: raise (+1) or lower (-1) the eye by one step, or set it (metres above eye height). */
    raise(dir) { st.lift = Math.max(cfg.lift.min, Math.min(cfg.lift.max, st.lift + dir * cfg.lift.step)); },
    get lift() { return st.lift; },
    pinchEnd() { st.pinch = null; },
    get zoom() { return st.zoom; },
    /** Field of view to use in eyes/explore (pinch narrows it like a lens); behind keeps base. */
    fov(base) { return chase(st.mode) ? base : Math.max(20, Math.min(80, base / st.zoom)); },
    /**
     * target: {x, y, z, heading}. Returns {pos, look} for this frame (eased), with clamp applied to pos.
     * A jump of more than `snapDist` metres (a walker looping round) snaps instead of sweeping.
     */
    update(target, dt, clamp = null, snapDist = 12) {
      const c = cam(st.mode), h = target.heading + st.yaw, fx = Math.sin(h), fz = Math.cos(h);
      let want, look;
      if (chase(st.mode)) {
        // an orbit around the look point: full turn sideways (yaw), and up/down (pitch) from near the ground to overhead
        const zd = 1 / (st.zoom || 1); // pinch: closer or further
        const r = Math.hypot(c.dist, c.height - c.look) * zd, el = Math.atan2(c.height - c.look, c.dist) + st.pitch;
        const e = Math.max(cfg.minElevation, Math.min(1.5, el));
        want = { x: target.x - fx * r * Math.cos(e), y: target.y + c.look + r * Math.sin(e), z: target.z - fz * r * Math.cos(e) };
        look = { x: target.x + fx * c.ahead, y: target.y + c.look, z: target.z + fz * c.ahead };
      } else {
        want = { x: target.x + fx * c.ahead, y: target.y + c.eye + (st.mode === 'explore' ? st.lift : 0), z: target.z + fz * c.ahead };
        const p = c.pitch + st.pitch;
        look = { x: want.x + fx * 4, y: want.y + Math.tan(p) * 4, z: want.z + fz * 4 };
      }
      if (clamp) want = clamp(want);
      const far = st.pos && Math.hypot(st.pos.x - want.x, st.pos.y - want.y, st.pos.z - want.z) > snapDist;
      if (!st.pos || far) { st.pos = { ...want }; st.look = { ...look }; }
      else {
        const k = 1 - Math.exp(-dt * c.ease);
        for (const a of ['x', 'y', 'z']) { st.pos[a] += (want[a] - st.pos[a]) * k; st.look[a] += (look[a] - st.look[a]) * k; }
      }
      if (clamp) st.pos = clamp(st.pos);
      return { pos: st.pos, look: st.look };
    },
  };
}
