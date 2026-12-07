/**
 * The dollhouse camera: a top-down-ish orbit round a focus point on the ground, for building and watching a lot (a
 * life sim's house, a room, a yard). Pure maths on plain numbers (no three); only bindPointer touches the DOM.
 *
 *   const rig = createDollhouseRig(cfg?);      // orbit, pan, zoom, tilt limits, bounds, follow, easing, save state
 *   const g = createDollhouseGestures(rig);    // pointer state machine: one finger / left mouse pans, right or middle
 *                                              // mouse rotates and tilts, two fingers pinch-zoom, twist and pan
 *   const unbind = bindPointer(canvas, g, { tap(e), long(e) });   // DOM wiring, wheel zoom, drags never click
 *   dollhouseKeys(rig, heldActions, dt);       // keyboard pan / rotate / zoom
 *   each frame: const { pos, look } = rig.update(dt); camera.position.copy(pos); camera.lookAt(look.x, look.y, look.z);
 *
 * Wall-cutaway aware: rig.setWalls(mode) with lot_cutaway.js's 'up' | 'cutaway' | 'down'. With walls up the camera
 * keeps above cfg.wallsUp.pitch so it looks over the walls into the rooms instead of at their faces; the cut modes
 * free the full tilt range. rig.eye is the eased camera position (lot coordinates when the rig works in the lot's
 * frame): pass it to lotWallCuts(walls, sides, rig.eye, mode) when you cut walls without a three camera.
 * Frame: camera position = focus + dist * (sin(yaw) cos(pitch), sin(pitch), cos(yaw) cos(pitch)).
 * The rig has createRig()'s drag / pinch / update surface (mode 'dollhouse'), so it can sit beside behind / pov /
 * explore. Ported from life_simulator src/render/camera.js.
 */
export const DOLLHOUSE = {
  dist: { min: 6, max: 70, start: 30 }, // metres from the focus
  pitch: { min: 0.32, max: 1.42, start: 0.78 }, // radians above the horizon
  yaw: { start: -0.62 },
  ease: 9, // 1/s: how fast the camera catches up with its goal
  panPerPx: 0.0016, // world metres per pixel per metre of distance
  rotatePerPx: 0.006, // radians per pixel (right/middle mouse drag)
  tiltPerPx: 0.004,
  wheelZoom: 0.0012, // zoom per wheel delta unit (exp)
  tapSlop: 10, // px of movement that still counts as a tap
  longPress: 520, // ms held still for a long press
  wallsUp: { pitch: 0.62 }, // walls up: the lowest tilt (rad), so the camera looks over them
  keys: { pan: 0.9, rotate: 1.8, zoom: 1.6 }, // dollhouseKeys: focus lengths per second per metre of distance, rad/s, zoom/s
};

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

export function createDollhouseRig(cfg = DOLLHOUSE) {
  const goal = { x: 0, y: 0, z: 0, yaw: cfg.yaw.start, pitch: cfg.pitch.start, dist: cfg.dist.start };
  const cur = { ...goal };
  let bounds = null, follow = null, snapNext = true, walls = 'cutaway';
  const minPitch = () => (walls === 'up' && cfg.wallsUp ? Math.max(cfg.pitch.min, cfg.wallsUp.pitch) : cfg.pitch.min);
  const keep = () => {
    goal.pitch = clamp(goal.pitch, minPitch(), cfg.pitch.max);
    goal.dist = clamp(goal.dist, cfg.dist.min, cfg.dist.max);
    if (bounds) { goal.x = clamp(goal.x, bounds.minX, bounds.maxX); goal.z = clamp(goal.z, bounds.minZ, bounds.maxZ); }
  };
  const rig = {
    goal, cur,
    /** Keep the focus inside a rectangle (the active lot plus a margin). */
    setBounds(b) { bounds = b; keep(); },
    /** Look at a point (snap: jump there instead of gliding). Stops following. */
    setFocus(x, z, snap = false, y = 0) { follow = null; goal.x = x; goal.z = z; goal.y = y; keep(); if (snap) snapNext = true; },
    /** Follow: getter returns {x, y?, z} each frame, or null to let go. */
    follow(getter) { follow = getter; },
    get following() { return !!follow; },
    /** Drag on screen by (dx, dy) pixels: the ground moves with the finger. */
    pan(dx, dy) {
      follow = null;
      const k = cfg.panPerPx * goal.dist, s = Math.sin(goal.yaw), c = Math.cos(goal.yaw);
      // right on the ground = (cos, -sin); forward (into the screen) = (-sin, -cos)
      goal.x += -dx * k * c + dy * k * -s;
      goal.z += dx * k * s + dy * k * -c;
      keep();
    },
    /** Move the focus by world metres relative to the view (right, forward). */
    move(right, forward) { follow = null; const s = Math.sin(goal.yaw), c = Math.cos(goal.yaw); goal.x += right * c - forward * s; goal.z += -right * s - forward * c; keep(); },
    rotate(rad) { goal.yaw = goal.yaw + rad; },
    tilt(rad) { goal.pitch += rad; keep(); },
    /** factor > 1 zooms out, < 1 zooms in. */
    zoom(factor) { goal.dist *= factor; keep(); },
    setView({ yaw, pitch, dist } = {}) { if (yaw != null) goal.yaw = yaw; if (pitch != null) goal.pitch = pitch; if (dist != null) goal.dist = dist; keep(); },
    snap() { snapNext = true; },
    /** The wall mode the scene shows ('up' | 'cutaway' | 'down'): walls up keep the camera above cfg.wallsUp.pitch. */
    setWalls(mode) { walls = mode; keep(); },
    get walls() { return walls; },
    /** The eased camera position after the last update() (for lotWallCuts without a three camera). */
    eye: { x: 0, y: 0, z: 0 },
    /** Ease towards the goal; returns { pos, look } (plain objects). */
    update(a, b, clamp = null) {
      // update(dt) or, engine style, update(target, dt, clamp)
      let dt = a;
      if (typeof a === 'object' && a) { dt = b; goal.x = a.x; goal.z = a.z; goal.y = a.y ?? 0; keep(); }
      if (follow) { const p = follow(); if (p) { goal.x = p.x; goal.z = p.z; goal.y = p.y ?? 0; keep(); } }
      if (snapNext) { Object.assign(cur, goal); snapNext = false; }
      else {
        const k = 1 - Math.exp(-dt * cfg.ease);
        for (const a of ['x', 'y', 'z', 'pitch', 'dist']) cur[a] += (goal[a] - cur[a]) * k;
        cur.yaw += wrap(goal.yaw - cur.yaw) * k;
      }
      const cp = Math.cos(cur.pitch);
      let pos = { x: cur.x + cur.dist * Math.sin(cur.yaw) * cp, y: cur.y + cur.dist * Math.sin(cur.pitch), z: cur.z + cur.dist * Math.cos(cur.yaw) * cp };
      if (clamp) pos = clamp(pos);
      Object.assign(rig.eye, pos);
      return { pos, look: { x: cur.x, y: cur.y, z: cur.z } };
    },
    // ---- the same surface as 3d_engine camera.js createRig(), so the dollhouse can sit beside behind/pov/explore as a
    // mode: drag (pan), pinch (zoom), update(target, dt, clamp) -> { pos, look }. target: {x, z, y?} to keep in view.
    mode: 'dollhouse',
    dragStart(px, py) { rig._drag = { px, py }; },
    dragMove(px, py) { if (!rig._drag) return; rig.pan(px - rig._drag.px, py - rig._drag.py); rig._drag = { px, py }; },
    dragEnd() { rig._drag = null; },
    pinchStart(d) { rig._pinch = d; },
    pinchMove(d) { if (rig._pinch > 0 && d > 0) { rig.zoom(rig._pinch / d); rig._pinch = d; } },
    pinchEnd() { rig._pinch = null; },
    get yaw() { return goal.yaw; },
    get pitch() { return goal.pitch; },
    get zoomLevel() { return cfg.dist.start / goal.dist; },
    /** For saves: the goal view. */
    get state() { return { x: goal.x, z: goal.z, yaw: goal.yaw, pitch: goal.pitch, dist: goal.dist }; },
    set state(s) { if (!s) return; Object.assign(goal, { x: s.x ?? goal.x, z: s.z ?? goal.z, yaw: s.yaw ?? goal.yaw, pitch: s.pitch ?? goal.pitch, dist: s.dist ?? goal.dist }); keep(); snapNext = true; },
  };
  return rig;
}

/**
 * Turn pointer events into rig moves. Pure state machine over pointer records, so it can be tested:
 * feed down/move/up with { id, x, y, button, pointerType } and it calls rig.pan / rotate / tilt / zoom.
 * One finger or left mouse: pan. Right or middle mouse: rotate (x) and tilt (y). Two fingers: pinch zoom, twist
 * rotate, move together to pan. Returns 'tap' from up() when the pointer barely moved (a tap or click).
 */
export function createDollhouseGestures(rig, cfg = DOLLHOUSE) {
  const pts = new Map();
  let mode = null, last = null, moved = 0, startAt = 0;
  const two = () => { const [a, b] = [...pts.values()]; return { d: Math.hypot(a.x - b.x, a.y - b.y), ang: Math.atan2(b.y - a.y, b.x - a.x), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 }; };
  return {
    get active() { return pts.size > 0; },
    get dragged() { return moved > cfg.tapSlop; },
    down(e, now = 0) {
      pts.set(e.id, { x: e.x, y: e.y });
      if (pts.size === 1) { moved = 0; startAt = now; mode = e.pointerType !== 'touch' && (e.button === 2 || e.button === 1) ? 'rotate' : 'pan'; last = { x: e.x, y: e.y }; }
      else if (pts.size === 2) { mode = 'two'; last = two(); moved = Math.max(moved, cfg.tapSlop + 1); }
    },
    move(e) {
      const p = pts.get(e.id); if (!p) return;
      const dx = e.x - p.x, dy = e.y - p.y; p.x = e.x; p.y = e.y;
      if (mode === 'two' && pts.size === 2) {
        const t = two();
        if (last.d > 0 && t.d > 0) rig.zoom(last.d / t.d);
        rig.rotate(-wrap(t.ang - last.ang));
        rig.pan(t.mx - last.mx, t.my - last.my);
        last = t; return;
      }
      moved += Math.hypot(dx, dy);
      if (moved <= cfg.tapSlop) return; // not a drag yet
      if (mode === 'pan') rig.pan(dx, dy);
      else if (mode === 'rotate') { rig.rotate(-dx * cfg.rotatePerPx); rig.tilt(dy * cfg.tiltPerPx); }
    },
    /** Returns 'tap', 'long' (a long press without moving) or null. */
    up(e, now = 0) {
      if (!pts.has(e.id)) return null;
      pts.delete(e.id);
      if (pts.size === 1 && mode === 'two') { const [p] = pts.values(); mode = 'pan'; last = { ...p }; return null; }
      if (pts.size === 0) { const tap = moved <= cfg.tapSlop; mode = null; if (!tap) return null; return now - startAt >= cfg.longPress ? 'long' : 'tap'; }
      return null;
    },
    cancel() { pts.clear(); mode = null; },
    wheel(deltaY) { rig.zoom(Math.exp(deltaY * cfg.wheelZoom)); },
  };
}

/**
 * Wire pointer and wheel events on an element to gestures (the only DOM part). handlers: { tap(e), long(e) }; a right
 * click counts as a long press (context action). A drag never reaches other click listeners on the element.
 * Returns an unbind function.
 */
export function bindPointer(el, gestures, handlers = {}) {
  const ev = (e) => ({ id: e.pointerId, x: e.clientX, y: e.clientY, button: e.button, pointerType: e.pointerType });
  const now = () => (typeof performance !== 'undefined' ? performance.now() : 0);
  const on = {
    pointerdown: (e) => { el.setPointerCapture?.(e.pointerId); gestures.down(ev(e), now()); },
    pointermove: (e) => gestures.move(ev(e)),
    pointerup: (e) => { const r = gestures.up(ev(e), now()); if (r === 'tap' && e.button !== 2) handlers.tap?.(e); else if (r === 'long' || r === 'tap') handlers.long?.(e); },
    pointercancel: () => gestures.cancel(),
    contextmenu: (e) => e.preventDefault(),
  };
  const click = (e) => { if (gestures.dragged) e.stopImmediatePropagation(); };
  const wheel = (e) => { e.preventDefault(); gestures.wheel(e.deltaY * (e.deltaMode === 1 ? 30 : 1)); };
  for (const [k, f] of Object.entries(on)) el.addEventListener(k, f);
  el.addEventListener('click', click, true); el.addEventListener('wheel', wheel, { passive: false });
  return () => { for (const [k, f] of Object.entries(on)) el.removeEventListener(k, f); el.removeEventListener('click', click, true); el.removeEventListener('wheel', wheel); };
}

/**
 * Keyboard camera: held is a Set of actions ('left','right','forward','back','rotL','rotR','in','out'); call each frame.
 * k: { pan, rotate, zoom } (DOLLHOUSE.keys).
 */
export function dollhouseKeys(rig, held, dt, k = DOLLHOUSE.keys) {
  if (!held.size) return;
  const r = (held.has('right') ? 1 : 0) - (held.has('left') ? 1 : 0), f = (held.has('forward') ? 1 : 0) - (held.has('back') ? 1 : 0);
  if (r || f) rig.move(r * k.pan * rig.goal.dist * dt, f * k.pan * rig.goal.dist * dt);
  if (held.has('rotL')) rig.rotate(k.rotate * dt);
  if (held.has('rotR')) rig.rotate(-k.rotate * dt);
  if (held.has('in')) rig.zoom(Math.exp(-k.zoom * dt));
  if (held.has('out')) rig.zoom(Math.exp(k.zoom * dt));
}
