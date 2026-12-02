/**
 * A floating analog stick for touch screens: put a thumb down anywhere in the stick's area and the base appears under
 * it; drag to push the knob. Pure (no DOM, no three.js, no clock): the game feeds it pointer positions in px and
 * draws it from view().
 *
 *   const s = createStick();
 *   s.start(x, y); s.move(x2, y2);
 *   s.value()   // {x, y, mag, active}: x right, y up (screen up), both -1..1 and already shaped by the curve; mag 0..1
 *   s.view()    // {bx, by, kx, ky, active}: where to draw the base and the knob (px)
 *   s.end();
 *   stickToWorld(s.value(), cameraYaw)  // {x, z, speed, heading}: a ground direction (unit) and a speed factor 0..1
 *
 * Shaping: a deflection inside deadZone (a fraction of radius) reads 0; past it the rest of the travel maps to 0..1
 * and is raised to `curve` (above 1: fine control near the middle, full speed at the rim). Past the rim the value
 * clamps at 1; with `follow` the base slides after the thumb so a long drag never leaves the thumb far off the stick.
 */

export const STICK = {
  radius: 52, // px from the base to full deflection
  deadZone: 0.14, // fraction of radius that reads as no input (a resting thumb wobbles)
  curve: 1.5, // response exponent past the dead zone: 1 linear, higher gentler near the middle
  follow: true, // the base slides after a thumb dragged past the rim
};

const clamp01 = (v) => Math.max(0, Math.min(1, v));

/** Shape a raw deflection r (0..1 of radius, may be above 1) into a speed factor 0..1. */
export function stickCurve(r, cfg = STICK) {
  const dz = clamp01(cfg.deadZone), t = clamp01(r);
  if (t <= dz) return 0;
  return Math.pow((t - dz) / (1 - dz || 1), cfg.curve);
}

/** A stick. cfg overrides STICK. */
export function createStick(cfg = {}) {
  const C = { ...STICK, ...cfg };
  const st = { active: false, bx: 0, by: 0, kx: 0, ky: 0 };
  return {
    cfg: C,
    get active() { return st.active; },
    /** A thumb came down at (x, y) px: the base appears there. */
    start(x, y) { st.active = true; st.bx = st.kx = x; st.by = st.ky = y; },
    /** The thumb moved to (x, y) px. */
    move(x, y) {
      if (!st.active) return;
      let dx = x - st.bx, dy = y - st.by;
      const d = Math.hypot(dx, dy), R = C.radius;
      if (d > R && C.follow) { const k = (d - R) / d; st.bx += dx * k; st.by += dy * k; dx = x - st.bx; dy = y - st.by; }
      st.kx = x; st.ky = y;
    },
    /** The thumb lifted: no input. */
    end() { st.active = false; st.kx = st.bx; st.ky = st.by; },
    /** {x, y, mag, active}: x right, y up (screen up), shaped, inside the unit circle; mag = their length. */
    value() {
      if (!st.active) return { x: 0, y: 0, mag: 0, active: false };
      const dx = st.kx - st.bx, dy = st.ky - st.by, d = Math.hypot(dx, dy);
      const mag = stickCurve(d / C.radius, C);
      if (mag <= 0) return { x: 0, y: 0, mag: 0, active: true };
      return { x: (dx / d) * mag, y: (-dy / d) * mag, mag, active: true };
    },
    /** For drawing: the base centre and the knob centre (px), the knob held inside the rim. */
    view() {
      const dx = st.kx - st.bx, dy = st.ky - st.by, d = Math.hypot(dx, dy), R = C.radius, k = d > R ? R / d : 1;
      return { bx: st.bx, by: st.by, kx: st.bx + dx * k, ky: st.by + dy * k, active: st.active };
    },
  };
}

/**
 * A stick value to a direction on the ground, relative to the camera. cameraYaw: the heading the camera looks along
 * (radians as in nav.js: 0 faces +z, PI/2 faces +x). Stick up walks away from the camera, right walks to the
 * camera's right. Returns {x, z, speed, heading}: unit direction (0, 0 with no input), speed factor 0..1, and the
 * heading of that direction (null with no input).
 */
export function stickToWorld(value, cameraYaw) {
  const speed = clamp01(value?.mag ?? Math.hypot(value?.x ?? 0, value?.y ?? 0));
  if (!(speed > 0)) return { x: 0, z: 0, speed: 0, heading: null };
  const fx = Math.sin(cameraYaw), fz = Math.cos(cameraYaw); // forward
  const rx = -fz, rz = fx; // the camera's right (screen right with +y up)
  const dx = fx * value.y + rx * value.x, dz = fz * value.y + rz * value.x, d = Math.hypot(dx, dz) || 1;
  return { x: dx / d, z: dz / d, speed, heading: Math.atan2(dx, dz) };
}
