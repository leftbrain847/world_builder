// Contact checks for a paired clip (bake-time tooling and tests): the two bodies as capsules (each bone a segment with
// the body radius at its ends, src/motion_author.js AUTHOR.radius) in one space, to measure how deep they pass into
// each other, how far a hand is from the bone it grabs, and whether a body hangs in the air with nothing under it.
import * as THREE from 'three';
import { AUTHOR } from './motion_author.js';

/** Bone segments with radii, from a poser's joints: [{ a, b, ra, rb, names: [parent, child] }]. */
export function capsules(poser, joints) {
  const out = [];
  for (const b of poser.order) {
    const r = AUTHOR.radius[b.name]; if (r == null) continue;
    const kid = b.children.find((k) => k.isBone && AUTHOR.radius[k.name] != null);
    if (kid) out.push({ a: joints[b.name], b: joints[kid.name], ra: r, rb: AUTHOR.radius[kid.name], names: [b.name, kid.name] });
    else out.push({ a: joints[b.name], b: joints[b.name], ra: r, rb: r, names: [b.name, b.name] });
  }
  return out;
}

const V = (a) => new THREE.Vector3(...a);
/** Closest points between segments p1-q1 and p2-q2: [s, t] along each (0..1). */
function closest(p1, q1, p2, q2) {
  const d1 = q1.clone().sub(p1), d2 = q2.clone().sub(p2), r = p1.clone().sub(p2);
  const a = d1.dot(d1), e = d2.dot(d2), f = d2.dot(r); let s, t;
  if (a < 1e-9 && e < 1e-9) return [0, 0];
  if (a < 1e-9) { s = 0; t = Math.min(1, Math.max(0, f / e)); } else {
    const c = d1.dot(r);
    if (e < 1e-9) { t = 0; s = Math.min(1, Math.max(0, -c / a)); } else {
      const b = d1.dot(d2), den = a * e - b * b;
      s = den > 1e-9 ? Math.min(1, Math.max(0, (b * f - c * e) / den)) : 0;
      t = (b * s + f) / e;
      if (t < 0) { t = 0; s = Math.min(1, Math.max(0, -c / a)); } else if (t > 1) { t = 1; s = Math.min(1, Math.max(0, (b - c) / a)); }
    }
  }
  return [s, t];
}

/** Deepest overlap (m) between two capsule sets, skipping bones in `skip` on either side; -> { depth, a, b, dir (unit: B to A) }. */
export function overlap(A, B, skip = () => false) {
  let best = { depth: -Infinity, a: null, b: null };
  for (const x of A) {
    if (skip(x.names[0], 'a')) continue;
    for (const y of B) {
      if (skip(y.names[0], 'b')) continue;
      const p1 = V(x.a), q1 = V(x.b), p2 = V(y.a), q2 = V(y.b), [s, t] = closest(p1, q1, p2, q2);
      const pa = p1.lerp(q1, s), pb = p2.lerp(q2, t), d = pa.distanceTo(pb), depth = x.ra + (x.rb - x.ra) * s + y.ra + (y.rb - y.ra) * t - d;
      if (depth > best.depth) best = { depth, a: x.names.join('-'), b: y.names.join('-'), dir: d > 1e-6 ? pa.sub(pb).divideScalar(d).toArray() : [0, 1, 0] };
    }
  }
  return best;
}

/** Lowest body surface (m) of a capsule set. */
export const lowest = (C) => Math.min(...C.map((c) => Math.min(c.a[1] - c.ra, c.b[1] - c.rb)));

/** Where a clip's own recorded travel (info.travel: [[x, z]] per frame, body space; the stumble) has moved its root at t. */
export function travelOf(def, t) {
  const p = def.info?.travel; if (!p?.length) return [0, 0];
  const u = Math.min(p.length - 1, Math.max(0, (t / def.duration) * (p.length - 1))), k = Math.min(p.length - 2, Math.floor(u)), f = u - k;
  return [p[k][0] + (p[k + 1][0] - p[k][0]) * f, p[k][1] + (p[k + 1][1] - p[k][1]) * f];
}

/**
 * A pair's two bodies at time t in b's body space: { A, B, jointsA, jointsB } (A: a's capsules moved by align).
 * delay: b starts this much later. defs: { a, b } clip definitions (sample(t) -> channels); poser: any poser on the rig.
 * A b whose clip records its own travel (info.travel) is moved along it, as the game moves him.
 */
export function pairAt(poser, defs, align, t, delay = 0) {
  const tb = Math.min(Math.max(0, t - delay), defs.b.duration), [bx, bz] = travelOf(defs.b, tb);
  poser.pose(defs.b.sample(tb)); const jb = Object.fromEntries(Object.entries(poser.joints()).map(([k, [x, y, z]]) => [k, [x + bx, y, z + bz]]));
  poser.pose(defs.a.sample(Math.min(t, defs.a.duration))); const ja = poser.joints();
  const c = Math.cos(align.yaw), s = Math.sin(align.yaw), place = ([x, y, z]) => [align.x + c * x + s * z, y, align.z - s * x + c * z];
  const jA = Object.fromEntries(Object.entries(ja).map(([k, v]) => [k, place(v)]));
  return { A: capsules(poser, jA), B: capsules(poser, jb), jointsA: jA, jointsB: jb };
}

/** Settings for clearedClip: bones left out (they grab), a margin kept between the bodies, passes per sample, smoothing,
 *  and how much of the arm's length a grabbing hand may need while it closes (from its window's start to `hold` s after
 *  it's in: the push gives way there; later the push wins and the hand slides off short). */
export const CLEAR = { skip: /Hand|ForeArm|Thumb|Finger/, margin: 0.01, step: 0.9, passes: 12, rate: 60, smooth: 0.02, reach: 0.97, hold: 0.1 };

/**
 * One body of a pair moved out of the other: at each moment the deepest overlap between the two bodies pushes this
 * body's hips (the whole body) out along the contact's normal, a few passes, and the push is smoothed over time so the
 * body doesn't jitter. def: this body's clip (channels with hips), pair: { partner, align, delay, contacts }, poser: one
 * of its own.
 * Turf contact stays the poser's business (ground/floor lift it out).
 */
export function clearedClip(def, pair, poser, cfg = CLEAR) {
  const n = Math.max(2, Math.ceil(def.duration * cfg.rate) + 1), dt = def.duration / (n - 1), raw = [];
  const c = Math.cos(pair.align.yaw), s = Math.sin(pair.align.yaw), skip = (b) => cfg.skip.test(b);
  const place = ([x, y, z]) => [pair.align.x + c * x + s * z, y, pair.align.z - s * x + c * z];
  poser.pose({}); const R = poser.joints(), len = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
  const reach = len(R.LeftArm, R.LeftForeArm) + len(R.LeftForeArm, R.LeftHand);
  for (let k = 0; k < n; k++) {
    const t = k * dt;
    const tb = Math.min(Math.max(0, t - (pair.delay ?? 0)), pair.partner.duration), [bx, bz] = travelOf(pair.partner, tb);
    poser.pose(pair.partner.sample(tb));
    const B = capsules(poser, Object.fromEntries(Object.entries(poser.joints()).map(([j, [x, y, z]]) => [j, [x + bx, y, z + bz]]))), off = [0, 0, 0], ch = def.sample(t), h = ch.hips || [0, 0.975, 0];
    const moved = (o) => ({ ...ch, hips: h.map((v, j) => v + o[j]), floor: 1, ...Object.fromEntries(['footL', 'footR'].filter((n) => Array.isArray(ch[n])).map((n) => [n, ch[n].map((v, j) => v + (j === 1 ? 0 : o[j]))])) });
    // a grabbing hand must still reach its spot: the push gives way where it would take the hand out of reach
    const holding = (S) => (pair.contacts || []).some((g) => g.hand === S && t >= g.from && t <= (g.to ?? g.from) + cfg.hold);
    const reaches = (o) => { poser.pose(moved(o)); const J = poser.joints(); return ['L', 'R'].every((S) => { const tg = ch[`hand${S}`], w = ch[`hand${S}.w`] ?? (tg ? 1 : 0); if (!tg || w < 0.5 || !holding(S)) return true; const a = J[S === 'L' ? 'LeftArm' : 'RightArm']; return Math.hypot(tg[0] - a[0], tg[1] - a[1], tg[2] - a[2]) <= reach * cfg.reach; }); };
    for (let i = 0; i < cfg.passes; i++) {
      poser.pose(moved(off));
      const J = Object.fromEntries(Object.entries(poser.joints()).map(([b, p]) => [b, place(p)]));
      const o = overlap(capsules(poser, J), B, skip); if (o.depth <= -cfg.margin) break;
      const m = (o.depth + cfg.margin) * cfg.step, [dx, dy, dz] = o.dir;   // b's space -> this body's: R(-yaw)
      off[0] += m * (c * dx - s * dz); off[1] += m * dy; off[2] += m * (s * dx + c * dz);
    }
    if (!reaches(off) && reaches([0, 0, 0])) { let lo = 0, hi = 1; for (let i = 0; i < 8; i++) { const m = (lo + hi) / 2; if (reaches(off.map((v) => v * m))) lo = m; else hi = m; } off.forEach((v, j) => { off[j] = v * lo; }); }
    raw.push(off);
  }
  const w = Math.max(0, Math.round(cfg.smooth / dt)), sm = raw.map((_, k) => {
    const o = [0, 0, 0]; let sum = 0;
    for (let j = -w; j <= w; j++) { const r = raw[Math.min(n - 1, Math.max(0, k + j))], g = 1 - Math.abs(j) / (w + 1); sum += g; for (let i = 0; i < 3; i++) o[i] += r[i] * g; }
    return o.map((v) => v / sum);
  });
  return {
    ...def, info: { ...def.info, cleared: true },
    sample(t) {
      const ch = def.sample(t), u = Math.min(n - 1, Math.max(0, t / dt)), k = Math.min(n - 2, Math.floor(u)), f = u - k, h = ch.hips || [0, 0.975, 0];
      const o = [0, 1, 2].map((i) => sm[k][i] + (sm[k + 1][i] - sm[k][i]) * f), out = { ...ch, hips: h.map((v, i) => v + o[i]), floor: 1 };
      // planted feet go with the body over the turf (a short slide), so a pushed body doesn't lock its knees
      for (const n of ['footL', 'footR']) if (Array.isArray(ch[n])) out[n] = ch[n].map((v, i) => v + (i === 1 ? 0 : o[i]));
      return out;
    },
  };
}
