/**
 * Broadcast cameras for a field game: pure maths on {x, y, z} (no three.js), so it is tested without WebGL. The game
 * says what matters each frame (a focus point, points that must stay in the frame, how tight to be) and the rig
 * answers with an eased camera: { pos, look, fov }.
 *
 *   const cam = createBroadcast({ variant: 'auto', field: field.plan });
 *   // every frame:
 *   const shot = cam.update({ focus: carrier, keep: [qb, ...receivers], zoom: 0.8, dir: +1, aspect: w / h }, dt);
 *   camera.position.set(shot.pos.x, shot.pos.y, shot.pos.z); camera.lookAt(shot.look.x, shot.look.y, shot.look.z);
 *   camera.fov = shot.fov; camera.updateProjectionMatrix();
 *
 * Variants (frame: the field plan's, long axis on z, side A at -x; `dir` is the way the play goes along z):
 *   'sideline'  the broadcast camera: high in the stands on side A, dollying along a rail with the play and zooming
 *               its lens (fov) to frame it. Reads best on a landscape screen.
 *   'endzone'   high behind the end line the play is going away from, looking down the field.
 *   'behind'    high behind the play and above it (an all-22 / skycam view): the field runs up the screen.
 *   'auto'      'behind' on a portrait screen, 'sideline' on a landscape one (BROADCAST.portrait_variant).
 * Why 'behind' on a portrait phone: the downfield axis, where routes, runs and throws happen, then runs up the tall
 * side of the screen, and the field's 53 yd width fits the narrow side at a readable size. A sideline view in
 * portrait shows only about 25 yd of length, so a deep route leaves the frame.
 *
 * Smoothness: the focus has a dead zone (small wobbles of the carrier don't move the shot), the framing extent and
 * the camera move with critically damped springs (no overshoot, no jitter, frame-rate independent), and the fov is
 * eased in log space (zoom speed feels even). `snap()` jumps (a new play).
 */
export const BROADCAST = {
  portrait_variant: 'behind', landscape_variant: 'sideline',
  sideline: { side: -1, rail: 78, height: 30, lead: 0.12 }, // m from the middle (side * rail), above the ground; look a little ahead of the play
  // with a stadium plan: the camera platform sits this share of the way up the lowest tier, this high over its row
  platform: { share: 0.7, over: 7 },
  endzone: { back: 32, height: 26, beyond: 10 }, // m behind the end line (or the focus, whichever is further), height
  behind: { back: 30, height: 34, ahead: 8, follow_x: 0.6 }, // m behind the focus, above it; look ahead of it; share of its x
  frame: { tight: 14, wide: 40, margin: 1.08, ground: 1 }, // m of ground across the frame at zoom 1 and 0; keep points this far inside; look height
  fov: { min: 4, max: 62 }, // degrees, vertical: a broadcast lens zooms a long way
  dead_zone: 1.2, // m the focus may wobble before the shot follows
  ease: { pos: 0.55, look: 0.35, fov: 0.45, extent: 0.4 }, // seconds to settle (spring smooth time)
  max_speed: { pos: 60, look: 80 }, // m/s
};

const V = (x = 0, y = 0, z = 0) => ({ x, y, z });
const sub = (a, b) => V(a.x - b.x, a.y - b.y, a.z - b.z), dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a, b) => V(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
const norm = (a) => { const l = Math.hypot(a.x, a.y, a.z) || 1; return V(a.x / l, a.y / l, a.z / l); };
const lerp = (a, b, t) => a + (b - a) * t;

/**
 * One step of a critically damped spring toward `target` (Unity's SmoothDamp): never overshoots a still target,
 * independent of frame rate. state: { v } (velocity, kept between calls). Returns the new value.
 */
export function smoothDamp(cur, target, state, smoothTime, dt, maxSpeed = Infinity) {
  const st = Math.max(1e-4, smoothTime), omega = 2 / st, x = omega * dt, exp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
  let change = cur - target; const maxChange = maxSpeed * st; change = Math.max(-maxChange, Math.min(maxChange, change));
  const to = cur - change, temp = (state.v + omega * change) * dt;
  state.v = (state.v - omega * temp) * exp;
  let out = to + (change + temp) * exp;
  if ((target - cur > 0) === (out > target)) { out = target; state.v = (out - target) / dt || 0; } // don't pass the target
  return out;
}

/** Which variant 'auto' means for this aspect (width / height). */
export const variantFor = (variant, aspect, cfg = BROADCAST) => (variant && variant !== 'auto' ? variant : aspect < 1 ? cfg.portrait_variant : cfg.landscape_variant);

/**
 * The vertical fov (degrees) that keeps every point inside the frame, seen from pos looking at look, with margin.
 * Points behind the camera are ignored.
 */
export function fovToFit(pos, look, points, aspect, margin = 1, cfg = BROADCAST) {
  const fov = (2 * Math.atan(tanToFit(pos, look, points, aspect) * margin) * 180) / Math.PI;
  return Math.max(cfg.fov.min, Math.min(cfg.fov.max, fov || cfg.fov.min));
}

/** tan(half the vertical fov) that keeps every point in view from pos looking at look (unclamped). */
export function tanToFit(pos, look, points, aspect) {
  const f = norm(sub(look, pos)), r = norm(cross(f, V(0, 1, 0))), u = cross(r, f);
  let t = 0;
  for (const p of points) { const d = sub(p, pos), z = dot(d, f); if (z <= 0.5) continue; t = Math.max(t, Math.abs(dot(d, u)) / z, Math.abs(dot(d, r)) / z / aspect); }
  return t;
}

/** Where the camera wants to be for a framing: { pos, look } (unsmoothed). */
export function placeShot(variant, center, dir, field, cfg = BROADCAST) {
  const d = dir >= 0 ? 1 : -1, look = V(center.x, cfg.frame.ground, center.z);
  if (variant === 'endzone') {
    const E = cfg.endzone, end = field ? (d > 0 ? field.play.minZ : field.play.maxZ) : -d * 55;
    const z = d > 0 ? Math.min(end - E.back, center.z - E.back - E.beyond) : Math.max(end + E.back, center.z + E.back + E.beyond);
    return { pos: V(center.x * 0.25, E.height, z), look: V(center.x, look.y, center.z + d * 4) };
  }
  if (variant === 'behind') {
    const B = cfg.behind;
    return { pos: V(center.x * B.follow_x, B.height, center.z - d * B.back), look: V(center.x, look.y, center.z + d * B.ahead) };
  }
  const S = cfg.sideline; // sideline: on the rail, level with the play, looking a touch ahead of it
  return { pos: V(S.side * S.rail, S.height, center.z + d * S.lead * 10), look: V(center.x * 0.5, look.y, center.z + d * S.lead * 6) };
}

/**
 * The sideline camera's rail and height for a stadium: on a platform part way up the lowest tier on side A, high
 * enough over the rows in front to see the near sideline. stadiumPlan: planStadium()'s result.
 */
export function cameraPlatform(stadiumPlan, cfg = BROADCAST) {
  const t = stadiumPlan?.tiers?.[0], side = stadiumPlan?.runs?.flat().find((p) => p.nx < -0.99);
  if (!t || !side) return { rail: cfg.sideline.rail, height: cfg.sideline.height };
  const o = t.front + (t.back - t.front) * cfg.platform.share, y = t.base + ((o - t.front) / Math.max(1e-6, t.back - t.front)) * (t.top - t.base);
  return { rail: Math.round((-side.x + o) * 100) / 100, height: Math.round((y + cfg.platform.over) * 100) / 100 };
}

/**
 * A broadcast rig. opts: { variant: 'auto' | 'sideline' | 'endzone' | 'behind', field: a field plan, stadium: a
 * stadium plan (puts the sideline camera on a platform in the stands), cfg }.
 */
export function createBroadcast(opts = {}) {
  const base = opts.cfg || BROADCAST, field = opts.field || null;
  const cfg = opts.stadium ? { ...base, sideline: { ...base.sideline, ...cameraPlatform(opts.stadium, base) } } : base;
  const st = { variant: opts.variant || 'auto', anchor: null, pos: null, look: null, fov: null, extent: null, sp: {}, ready: false };
  const spring = (key) => (st.sp[key] ||= { v: 0 });
  const damp = (obj, key, target, time, dt, maxSpeed) => { for (const a of ['x', 'y', 'z']) obj[a] = smoothDamp(obj[a], target[a], spring(`${key}${a}`), time, dt, maxSpeed); };
  return {
    get variant() { return st.variant; },
    setVariant(v) { if (v !== st.variant) { st.variant = v; st.ready = false; } },
    /** Jump to the next shot instead of easing (a new play, a replay cut). */
    snap() { st.ready = false; },
    /**
     * input: { focus: {x, z}, keep: [{x, y?, z}] (stay in frame), zoom: 0 wide .. 1 tight, dir: +1 / -1 (the way the
     * play goes along z), aspect (width / height) }. Returns { pos, look, fov, variant }.
     */
    update(input, dt = 1 / 60) {
      const aspect = input.aspect || 9 / 19.5, variant = variantFor(st.variant, aspect, cfg), dir = input.dir ?? 1, zoom = Math.max(0, Math.min(1, input.zoom ?? 0.5));
      const f = input.focus || V(), keep = (input.keep || []).filter(Boolean);
      // the dead zone: the anchor only follows the focus once it leaves a small circle
      if (!st.ready || !st.anchor) st.anchor = { x: f.x, z: f.z };
      else { const dx = f.x - st.anchor.x, dz = f.z - st.anchor.z, d = Math.hypot(dx, dz), out = d - cfg.dead_zone; if (out > 0) { st.anchor.x += (dx / d) * out; st.anchor.z += (dz / d) * out; } }
      // centre: the anchor, pulled toward the middle of the points to keep
      let cx = st.anchor.x, cz = st.anchor.z;
      if (keep.length) {
        let minX = cx, maxX = cx, minZ = cz, maxZ = cz; for (const p of keep) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z); }
        cx = lerp((minX + maxX) / 2, cx, zoom); cz = lerp((minZ + maxZ) / 2, cz, zoom);
      }
      const want = placeShot(variant, V(cx, 0, cz), dir, field, cfg);
      // the framing: a strip of ground `extent` metres across round the centre, plus every kept point
      const extent = lerp(cfg.frame.wide, cfg.frame.tight, zoom);
      // a lens at its widest can't hold them all: the moving cameras dolly back (the sideline one stays on its rail)
      if (variant !== 'sideline') {
        const tMax = Math.tan((cfg.fov.max * Math.PI) / 360) / cfg.frame.margin;
        for (let k = 0; k < 3; k++) {
          const fw = norm(sub(want.look, want.pos)), rt = norm(cross(fw, V(0, 1, 0))), e = extent / 2;
          const pts = [V(want.look.x + rt.x * e, 0, want.look.z + rt.z * e), V(want.look.x - rt.x * e, 0, want.look.z - rt.z * e), ...keep.map((p) => V(p.x, p.y ?? 1, p.z))];
          const need = tanToFit(want.pos, want.look, pts, aspect) / tMax; if (need <= 1.001) break;
          for (const a of ['x', 'y', 'z']) want.pos[a] = want.look[a] + (want.pos[a] - want.look[a]) * need;
        }
      }
      if (!st.ready) { st.pos = { ...want.pos }; st.look = { ...want.look }; st.extent = extent; st.sp = {}; }
      else {
        damp(st.pos, 'p', want.pos, cfg.ease.pos, dt, cfg.max_speed.pos);
        damp(st.look, 'l', want.look, cfg.ease.look, dt, cfg.max_speed.look);
        st.extent = smoothDamp(st.extent, extent, spring('e'), cfg.ease.extent, dt);
      }
      const fwd = norm(sub(st.look, st.pos)), right = norm(cross(fwd, V(0, 1, 0))), h = st.extent / 2;
      const pts = [V(st.look.x + right.x * h, 0, st.look.z + right.z * h), V(st.look.x - right.x * h, 0, st.look.z - right.z * h), ...keep.map((p) => V(p.x, p.y ?? 1, p.z))];
      const fovWant = fovToFit(st.pos, st.look, pts, aspect, cfg.frame.margin, cfg);
      if (!st.ready || st.fov == null) st.fov = fovWant;
      else st.fov = Math.exp(smoothDamp(Math.log(st.fov), Math.log(fovWant), spring('f'), cfg.ease.fov, dt));
      st.ready = true;
      return { pos: { ...st.pos }, look: { ...st.look }, fov: st.fov, variant };
    },
  };
}
