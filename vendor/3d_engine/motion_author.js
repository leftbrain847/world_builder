// Authored motion: poses written as anatomical joint angles (degrees) and body-space targets (metres), keyframed or
// generated, turned into bone rotations on the rig and baked to clips; captured clips (frames already on the rig, see
// frameClips) bake alongside them. kits/football/motion/ is the football set.
//
//   const keys = [{ t: 0, hips: [0, 0.95, 0], legL: [20, 0, 0] }, { t: 0.5, ... }]     // keys carry forward
//   const ch = sampleKeys(keys, 0.25)                                                    // pure: channels at a time
//   const poser = createPoser(skeleton)                                                  // three: the rig in its rest pose
//   const frame = poser.pose(ch)                                                         // -> { hips: [x,y,z], q: { bone: [x,y,z,w] } }
//   const { clips, meta } = bakeClips(defs, poser)                                       // AnimationClips + motions.json facts
//   const { json, bin } = motionGltf(clips, poser)                                       // a motions.gltf a game loads as before
//
// Channels (all optional; body space: +x the body's left, +y up, +z forward; feet on y = 0):
//   hips [x, y, z]             the Hips joint (m)
//   pelvis, back, spine, chest, neck, head [fwd, turnL, tiltR]     trunk joints: bend forward, turn to the left, tilt to the right
//   clavL/R [up, fwd]          shoulder girdle: shrug, reach forward
//   armL/R [fwd, out, twistIn] shoulder: raise forward, raise to the side (outer), rotate inward (innermost)
//   elbowL/R [flex, pronate]   wristL/R [flex, dev]    gripL/R 0..1 (fingers and thumb curl)
//   legL/R [fwd, out, twistOut] hip joint     kneeL/R flex     ankleL/R [up, roll] (relative to the shin)     toeL/R up
//   footL/R [x, y, z] | null   the ankle joint's target (IK through the leg; the FK knee is the pole)
//   soleL/R [pitch, yaw, w]    the foot's world attitude when planted: pitch + toes up, yaw + toes to the left; w blends it
//                              in over the FK ankle (1: flat on the turf whatever the shin does)
//   handL/R [x, y, z] | null   the wrist's target (IK through the arm); poleL/R [x, y, z]: the elbow's direction from the shoulder
//   ground 0..1                rest the lowest body part on the turf (lying, diving): the hips move by that much of the gap
//   floor 0 | 1                (and whenever ground > 0) nothing under the turf: after IK the body is lifted out (AUTHOR.floor)
import * as THREE from 'three';
import { MOTION_RIG, twoBoneIK } from './motion.js';

export const AUTHOR = {
  /** Bake rate (frames per second) and the key reduction tolerance (degrees; a key a straight slerp can stand in for goes). */
  fps: 30,
  tolerance: 0.25,
  /**
   * The neutral pose every angle is measured from: standing tall, legs straight under the hips, arms hanging with a
   * soft elbow, feet forward. Directions (body space) each listed bone points in; others keep the rest pose's shape.
   */
  neutral: {
    LeftUpLeg: [0.035, -1, 0.01], LeftLeg: [0.0, -1, -0.015], LeftFoot: [0.07, -0.31, 0.95],
    LeftArm: [0.13, -0.99, -0.03], LeftForeArm: [0.05, -0.99, 0.12],
  },
  /** Forearm twist (degrees, about its own axis) that brings the palms to face the thighs in the neutral pose. */
  palmTwist: 35,
  /** Joint limits (degrees) for every channel component: authored keys and generated poses must stay inside them. */
  limits: {
    pelvis: [[-180, 180], [-400, 400], [-180, 180]],
    back: [[-30, 60], [-40, 40], [-30, 30]], spine: [[-30, 50], [-40, 40], [-30, 30]], chest: [[-30, 45], [-40, 40], [-25, 25]],
    neck: [[-50, 50], [-60, 60], [-35, 35]], head: [[-45, 40], [-60, 60], [-30, 30]],
    clav: [[-15, 40], [-25, 35]],
    arm: [[-70, 185], [-25, 185], [-100, 110]], elbow: [[-2, 150], [-80, 90]], wrist: [[-70, 80], [-30, 35]], grip: [[0, 1]],
    leg: [[-40, 135], [-35, 70], [-45, 50]], knee: [[-2, 155]], ankle: [[-55, 35], [-25, 25]], toe: [[-15, 60]],
  },
  /** How far (m) a grounded body (ground > 0) may sink its surface under the turf before the whole body is lifted out. */
  floor: 0.02,
  /** How far (m) a grabbing hand's joint (the wrist) stays off the surface of the body it grabs: the hand's own thickness. */
  grip: 0.05,
  /** Foot contact (footContacts): a toe within `height` m of its lowest, moving over the ground slower than `slip` m/s (a travelling loop) or up and down slower than `vy` m/s, for `minFrames` frames or more. */
  contact: { height: 0.03, slip: 0.8, vy: 0.3, minFrames: 2 },
  /** Body radius at each joint (m): grounding rests the body's surface, not its joints, on the turf. */
  radius: { Hips: 0.13, LowerBack: 0.13, Spine: 0.13, Spine1: 0.12, Neck: 0.07, Neck1: 0.07, Head: 0.13, LeftShoulder: 0.08, RightShoulder: 0.08,
    LeftArm: 0.07, RightArm: 0.07, LeftForeArm: 0.05, RightForeArm: 0.05, LeftHand: 0.035, RightHand: 0.035, LeftUpLeg: 0.1, RightUpLeg: 0.1,
    LeftLeg: 0.07, RightLeg: 0.07, LeftFoot: 0.06, RightFoot: 0.06, LeftToeBase: 0.03, RightToeBase: 0.03 },
};

/** The limits row for a channel name (armL -> arm), or null. */
export function limitsOf(name) { return AUTHOR.limits[name.replace(/[LR]$/, '')] || null; }

const ANGLE = new Set(['pelvis', 'back', 'spine', 'chest', 'neck', 'head', 'clavL', 'clavR', 'armL', 'armR', 'elbowL', 'elbowR', 'wristL', 'wristR', 'gripL', 'gripR',
  'legL', 'legR', 'kneeL', 'kneeR', 'ankleL', 'ankleR', 'toeL', 'toeR']);
/** Channels that are angles (limits apply), as opposed to positions, targets and weights. */
export const isAngleChannel = (n) => ANGLE.has(n);

// ---------------------------------------------------------------- keys (pure)

const num = (v) => (Array.isArray(v) ? v : [v]);
/**
 * Channel tracks from keys: each key's values carry forward to later keys that leave them out; a value of null on an
 * IK channel (foot, hand) lets go (its weight goes to 0, the target holds). -> { name: { t: [], v: [[...]], w?: [] } }.
 */
export function keyTracks(keys, base = {}) {
  const names = new Set(Object.keys(base)); for (const k of keys) for (const n of Object.keys(k)) if (n !== 't') names.add(n);
  const tracks = {};
  for (const n of names) {
    const first = [base[n], ...keys.map((k) => k[n])].find((x) => x != null);
    let cur = base[n] ?? null, last = cur ?? first; const t = [], v = [], w = [];
    for (const k of keys) {
      if (n in k) { cur = k[n]; if (cur != null) last = cur; }
      t.push(k.t); v.push(num(cur ?? last ?? 0)); w.push(cur == null ? 0 : 1);
    }
    if (v.every((x) => x.length === v[0].length)) tracks[n] = { t, v, w: w.some((x) => x === 0) ? w : null, scalar: !Array.isArray(first) };
  }
  return tracks;
}

/** Monotone cubic (Fritsch-Carlson): smooth, and a value held between two keys stays exactly held (a planted foot). */
function monotone(ts, ys, t, loop, period, flow) {
  const n = ts.length; if (n === 1) return ys[0];
  let T = ts, Y = ys;
  if (loop) { T = [ts[n - 2] - period, ...ts, ts[1] + period]; Y = [ys[n - 2], ...ys, ys[1]]; }
  const m = T.length; if (t <= T[0]) return Y[0]; if (t >= T[m - 1]) return Y[m - 1];
  let i = 0; while (i < m - 2 && t > T[i + 1]) i++;
  const d = (k) => (T[k + 1] - T[k] > 1e-9 ? (Y[k + 1] - Y[k]) / (T[k + 1] - T[k]) : 0);
  const tan = (k) => {
    if (k <= 0) return 0; if (k >= m - 1) return 0;
    const a = d(k - 1), b = d(k);
    if (flow) return (Y[k + 1] - Y[k - 1]) / Math.max(1e-9, T[k + 1] - T[k - 1]); // Catmull-Rom: speed carries through the key
    if (a * b <= 0) return 0;
    const h0 = T[k] - T[k - 1], h1 = T[k + 1] - T[k]; return (3 * (h0 + h1)) / ((2 * h1 + h0) / a + (h1 + 2 * h0) / b);
  };
  const h = T[i + 1] - T[i]; if (h <= 1e-9) return Y[i + 1];
  const s = (t - T[i]) / h, s2 = s * s, s3 = s2 * s;
  return (2 * s3 - 3 * s2 + 1) * Y[i] + (s3 - 2 * s2 + s) * h * tan(i) + (-2 * s3 + 3 * s2) * Y[i + 1] + (s3 - s2) * h * tan(i + 1);
}

/**
 * Channels at time t from keyTracks(). loop: the last key is the first one again at `period`. lag: { channel: s }
 * (overlap). flow: channels whose speed carries through their keys (Catmull-Rom; a whip through a release) instead of
 * easing into each key.
 */
export function sampleTracks(tracks, t, o = {}) {
  const out = {};
  for (const [n, tr] of Object.entries(tracks)) {
    let tt = t - (o.lag?.[n] ?? 0); if (o.loop) tt = ((tt % o.period) + o.period) % o.period; else tt = Math.max(tr.t[0], tt);
    const flow = o.flow?.includes(n);
    out[n] = tr.v[0].map((_, c) => monotone(tr.t, tr.v.map((v) => v[c]), tt, o.loop, o.period, flow));
    if (tr.scalar) out[n] = out[n][0];
    if (tr.w) out[`${n}.w`] = Math.min(1, Math.max(0, monotone(tr.t, tr.w, tt, o.loop, o.period)));
  }
  return out;
}

/** Channels of a keyed clip at time t (keys: [{ t, ...channels }], base: the pose before the first key). */
export function sampleKeys(keys, t, o = {}) { return sampleTracks(keyTracks(keys, o.base), t, o); }

/**
 * A clip definition (for bakeClips) from a keyed clip: { name, duration, loop, keys, base, lag, flow }. Tracks are
 * built once; lag delays channels (s) for overlap (arms trail the trunk); a loop's last key should equal its first.
 */
export function keyedClip(k, o = {}) {
  const tracks = keyTracks(k.keys, { ...o.base, ...k.base }), lag = k.lag === false ? null : { ...o.lag, ...k.lag };
  return { name: k.name, loop: !!k.loop, duration: k.duration, speed: k.speed ?? 0, info: k.info,
    sample: (t) => sampleTracks(tracks, t, { loop: !!k.loop, period: k.duration, lag, flow: k.flow }) };
}

// ---------------------------------------------------------------- poser (three)

const D2R = Math.PI / 180;
const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1);
const qa = (axis, deg) => new THREE.Quaternion().setFromAxisAngle(axis, deg * D2R);
const prod = (...qs) => qs.reduce((a, b) => a.multiply(b), new THREE.Quaternion());

/** The body-space rotation one channel gives its joint (in the parent's carried frame). side: +1 left, -1 right. */
function delta(kind, v, s) {
  const [a = 0, b = 0, c = 0] = num(v);
  switch (kind) {
    case 'trunk': return prod(qa(Y, b), qa(X, a), qa(Z, c));
    case 'clav': return prod(qa(Z, s * a), qa(Y, -s * b));
    case 'arm': return prod(qa(Z, s * b), qa(X, -a), qa(Y, -s * c));
    case 'elbow': return prod(qa(X, -a), qa(Y, -s * b));
    case 'wrist': return prod(qa(Z, -s * a), qa(X, -b));
    case 'leg': return prod(qa(Z, s * b), qa(X, -a), qa(Y, s * c));
    case 'knee': return qa(X, a);
    case 'ankle': return prod(qa(X, -a), qa(Z, -s * b));
    case 'toe': return qa(X, -a);
    default: return new THREE.Quaternion();
  }
}
const JOINT = {
  Hips: ['pelvis', 'trunk', 1], LowerBack: ['back', 'trunk', 1], Spine: ['spine', 'trunk', 1], Spine1: ['chest', 'trunk', 1],
  Neck: ['neck', 'trunk', 0.5], Neck1: ['neck', 'trunk', 0.5], Head: ['head', 'trunk', 1],
};
for (const [S, s] of [['Left', 1], ['Right', -1]]) {
  const c = S[0];
  Object.assign(JOINT, {
    [`${S}Shoulder`]: [`clav${c}`, 'clav', 1, s], [`${S}Arm`]: [`arm${c}`, 'arm', 1, s], [`${S}ForeArm`]: [`elbow${c}`, 'elbow', 1, s], [`${S}Hand`]: [`wrist${c}`, 'wrist', 1, s],
    [`${S}UpLeg`]: [`leg${c}`, 'leg', 1, s], [`${S}Leg`]: [`knee${c}`, 'knee', 1, s], [`${S}Foot`]: [`ankle${c}`, 'ankle', 1, s], [`${S}ToeBase`]: [`toe${c}`, 'toe', 1, s],
  });
}
const GRIP = { FingerBase: 38, HandFinger1: 62, Thumb: 25 };

/**
 * The rig in its rest pose (skeleton: a THREE.Skeleton or a bone list on the library rig) and a function from channels
 * to bone rotations. The rig is copied: posing never touches the caller's bones.
 */
export function createPoser(skeleton, o = {}) {
  const src = skeleton.bones || skeleton;
  const rigRoot = src[0].parent; rigRoot?.updateMatrixWorld(true);
  const bones = {}, order = [];
  for (const b of src) { const c = new THREE.Bone(); c.name = b.name; c.position.copy(b.position); c.quaternion.copy(b.quaternion); c.scale.copy(b.scale); bones[b.name] = c; order.push(c); }
  const top = new THREE.Object3D(); top.name = 'rig';
  if (rigRoot) { rigRoot.updateMatrixWorld(true); rigRoot.matrixWorld.decompose(top.position, top.quaternion, top.scale); }
  for (const b of src) (b.parent && bones[b.parent.name] ? bones[b.parent.name] : top).add(bones[b.name]);
  top.updateMatrixWorld(true);
  const rest = {}, restLocal = {}, restLocalPos = {}, N = {}, C = {}, restPos = {};
  const wq = (b) => b.getWorldQuaternion(new THREE.Quaternion()), wp = (b) => b.getWorldPosition(new THREE.Vector3());
  const childOf = (b) => b.children.find((k) => k.isBone);
  for (const b of order) { rest[b.name] = wq(b); restLocal[b.name] = b.quaternion.clone(); restLocalPos[b.name] = b.position.clone(); restPos[b.name] = wp(b); }
  const neutral = { ...AUTHOR.neutral, ...o.neutral };
  for (const [n, d] of Object.entries(neutral)) if (n.startsWith('Left')) { const r = `Right${n.slice(4)}`; if (!neutral[r]) neutral[r] = [-d[0], d[1], d[2]]; }
  for (const b of order) {
    const parent = b.parent?.isBone ? b.parent.name : null;
    let c = parent ? C[parent].clone() : new THREE.Quaternion();
    if (neutral[b.name] && childOf(b)) {
      const from = restPos[childOf(b).name].clone().sub(restPos[b.name]).normalize();
      const to = new THREE.Vector3(...neutral[b.name]).normalize();
      c = new THREE.Quaternion().setFromUnitVectors(from, to);
      if (/ForeArm$/.test(b.name)) c.premultiply(new THREE.Quaternion().setFromAxisAngle(to, (b.name.startsWith('Left') ? 1 : -1) * AUTHOR.palmTwist * D2R));
    }
    C[b.name] = c; N[b.name] = c.clone().multiply(rest[b.name]);
  }
  const topQ = wq(top), topInv = topQ.clone().invert(), topM = top.matrixWorld.clone(), topMInv = topM.clone().invert();
  // the neutral pose's joint positions (body space): the zero every angle is measured from
  const W = {}, A = {};
  function fk(ch) {
    for (const b of order) {
      const j = JOINT[b.name]; const parent = b.parent?.isBone ? b.parent.name : null;
      let d = new THREE.Quaternion();
      if (j && ch[j[0]] != null) d = j[2] === 1 ? delta(j[1], ch[j[0]], j[3] ?? 1) : new THREE.Quaternion().slerp(delta(j[1], ch[j[0]], 1), j[2]);
      const m = /^(Left|Right|L|R)(FingerBase|HandFinger1|Thumb)$/.exec(b.name);
      if (m) { const g = ch[`grip${m[1][0]}`] ?? 0, s = m[1][0] === 'L' ? 1 : -1; d = m[2] === 'Thumb' ? qa(Y, s * g * GRIP.Thumb) : qa(Z, -s * g * GRIP[m[2]]); }
      A[b.name] = (parent ? A[parent].clone() : new THREE.Quaternion()).multiply(d);
      W[b.name] = A[b.name].clone().multiply(N[b.name]);
      const pw = parent ? W[parent] : topQ;
      b.quaternion.copy(pw.clone().invert().multiply(W[b.name]));
    }
    const hp = ch.hips ? new THREE.Vector3(...ch.hips) : restPos.Hips.clone();
    bones.Hips.position.copy(hp.applyMatrix4(topMInv));
    top.updateMatrixWorld(true);
  }
  const setWorldQ = (b, q) => { b.quaternion.copy(wq(b.parent).invert().multiply(q)); b.updateMatrixWorld(true); };
  function legIK(S, ch) {
    const c = S[0], tgt = ch[`foot${c}`], w = ch[`foot${c}.w`] ?? (tgt ? 1 : 0);
    const up = bones[`${S}UpLeg`], lo = bones[`${S}Leg`], ft = bones[`${S}Foot`], toe = bones[`${S}ToeBase`];
    if (tgt && w > 0) {
      // pole: ahead of the FK knee along the thigh's own front (keeps the authored hip twist; a knee never bends backwards)
      const pole = wp(lo).add(new THREE.Vector3(0, 0, 0.5).applyQuaternion(A[up.name]));
      twoBoneIK(up, lo, ft, new THREE.Vector3(...tgt), pole, w);
    }
    const sole = ch[`sole${c}`];
    if (sole) {
      const [pitch = 0, yaw = 0, sw = 1] = num(sole); const k = Math.min(1, Math.max(0, sw));
      if (k > 0) {
        const want = prod(qa(Y, yaw), qa(X, -pitch)).multiply(N[ft.name]);
        setWorldQ(ft, wq(ft).slerp(want, k));
        // on the toes the toes stay flat on the turf
        if (pitch < 0) { const tw = prod(qa(Y, yaw), qa(X, -Math.max(pitch, -8))).multiply(N[toe.name]); setWorldQ(toe, wq(toe).slerp(tw, k)); }
      }
    }
  }
  function armIK(S, ch) {
    const c = S[0], tgt = ch[`hand${c}`], w = ch[`hand${c}.w`] ?? (tgt ? 1 : 0);
    if (!tgt || w <= 0) return;
    const [u, l, e] = MOTION_RIG.arms[S === 'Left' ? 'left' : 'right'].map((n) => bones[n]);
    const po = ch[`pole${c}`] || MOTION_RIG.pole[S === 'Left' ? 'left' : 'right'];
    twoBoneIK(u, l, e, new THREE.Vector3(...tgt), wp(u).add(new THREE.Vector3(...po)), w);
  }
  function ground(k, ch) {
    // limbs an IK target places are left out: where they end up is the target's business, not the turf's
    const skip = (n) => { const m = /^(Left|Right)(Arm|ForeArm|Hand|UpLeg|Leg|Foot|ToeBase)$/.exec(n); if (!m) return false;
      const c = m[1][0], arm = /Arm|Hand/.test(m[2]), w = ch[`${arm ? 'hand' : 'foot'}${c}.w`] ?? (ch[`${arm ? 'hand' : 'foot'}${c}`] ? 1 : 0); return w > 0.05; };
    let low = Infinity;
    for (const b of order) { const r = AUTHOR.radius[b.name]; if (r == null || skip(b.name)) continue; low = Math.min(low, wp(b).y - r); const kid = childOf(b); if (kid && AUTHOR.radius[kid.name] != null && !skip(kid.name)) low = Math.min(low, wp(b).lerp(wp(kid), 0.5).y - (r + AUTHOR.radius[kid.name]) / 2); }
    if (Number.isFinite(low)) { const p = wp(bones.Hips); p.y -= low * k; bones.Hips.position.copy(p.applyMatrix4(topMInv)); top.updateMatrixWorld(true); }
  }
  // a body on or going to the turf never passes through it: after IK, anything under the turf lifts the whole body
  function floor() {
    let low = Infinity;
    for (const b of order) { const r = AUTHOR.radius[b.name]; if (r != null) low = Math.min(low, wp(b).y - r); }
    if (low < -AUTHOR.floor) { const p = wp(bones.Hips); p.y -= low + AUTHOR.floor; bones.Hips.position.copy(p.applyMatrix4(topMInv)); top.updateMatrixWorld(true); }
  }
  const poser = {
    bones, order, top, restPos, neutralWorld: N,
    /** The anatomical frame each bone carries in the current pose (world rotation x neutral^-1): +x is a knee's or elbow's hinge. */
    frame(name) { return wq(bones[name]).multiply(N[name].clone().invert()); },
    /** Channels -> { hips: [x, y, z] (local to the rig), q: { bone: [x, y, z, w] } } (the rig is left in the pose). */
    pose(ch) {
      if (ch._frame) return poser.apply(ch._frame);
      fk(ch);
      if (ch.ground) ground(ch.ground, ch);
      legIK('Left', ch); legIK('Right', ch); armIK('Left', ch); armIK('Right', ch);
      if (ch.ground || ch.floor) floor(ch);
      const q = {}; for (const b of order) q[b.name] = b.quaternion.toArray();
      return { hips: bones.Hips.position.toArray(), q };
    },
    /** Put the rig in a pose given as bone rotations (local, [x, y, z, w]) and the Hips position (a captured frame). */
    apply(f) {
      for (const b of order) if (f.q[b.name]) b.quaternion.fromArray(f.q[b.name]);
      bones.Hips.position.fromArray(f.hips); top.updateMatrixWorld(true);
      const q = {}; for (const b of order) q[b.name] = b.quaternion.toArray();
      return { hips: bones.Hips.position.toArray(), q };
    },
    /** Put the rig back in its rest pose (the skeleton it was made from). */
    rest() { for (const b of order) { b.quaternion.copy(restLocal[b.name]); b.position.copy(restLocalPos[b.name]); } top.updateMatrixWorld(true); return poser; },
    /** World (body-space) positions of every joint in the current pose. */
    joints() { top.updateMatrixWorld(true); const out = {}; for (const b of order) out[b.name] = wp(b).toArray(); return out; },
    /** The neutral pose's joints (channels all zero). */
    neutralJoints() { fk({}); return poser.joints(); },
  };
  void topInv; void topM;
  return poser;
}

// ---------------------------------------------------------------- captured clips

/**
 * Clip definitions (for bakeClips) from staged frames: meta { fps, bones, clips: { name: { frames, loop, duration,
 * speed, hips, rot, ... } } } and the binary they point into (hips: float32 x, y, z per frame; rot: int16 quaternions,
 * frames x bones x 4). A frame's pose goes to the rig as it is (poser.apply); between frames rotations slerp. A loop's
 * frames span its duration (frame n is frame 0 again); a one-shot's are 1 / fps apart.
 */
export function frameClips(meta, bin) {
  const buf = bin instanceof ArrayBuffer ? bin : bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength);
  const J = meta.bones.length, defs = [];
  for (const [name, c] of Object.entries(meta.clips)) {
    const n = c.frames, hips = new Float32Array(buf, c.hips, n * 3), raw = new Int16Array(buf, c.rot, n * J * 4);
    const rot = new Float32Array(raw.length); for (let i = 0; i < raw.length; i++) rot[i] = raw[i] / 32767;
    const at = (t) => {
      let x = c.loop ? ((t / c.duration) * n) % n : Math.min(n - 1, Math.max(0, t * meta.fps));
      if (Math.abs(x - Math.round(x)) < 1e-6) x = Math.round(x) % (c.loop ? n : Infinity);
      const a = Math.floor(x), b = c.loop ? (a + 1) % n : Math.min(n - 1, a + 1), k = x - a, q = {}, out = [0, 0, 0, 0];
      meta.bones.forEach((bn, j) => {
        THREE.Quaternion.slerpFlat(out, 0, rot, (a * J + j) * 4, rot, (b * J + j) * 4, k);
        const l = Math.hypot(...out); q[bn] = out.map((v) => v / l);
      });
      const h = [0, 1, 2].map((i) => hips[a * 3 + i] + (hips[b * 3 + i] - hips[a * 3 + i]) * k);
      return { _frame: { hips: h, q } };
    };
    const { frames, hips: _h, rot: _r, duration, loop, speed, ...info } = c; void frames; void _h; void _r;
    defs.push({ name, loop: !!loop, frames: loop ? n : n - 1, duration: loop ? duration : (n - 1) / meta.fps, speed: speed ?? 0, info: { ...info, captured: true }, sample: at });
  }
  return defs;
}

// ---------------------------------------------------------------- foot contacts

/**
 * When each foot is planted in a clip definition, measured on the poser: the toe joint (what the capture pipeline locks
 * and src/motion_layers.js plants) within `height` m of its lowest in the clip and, in a loop that travels, moving over
 * the ground slower than `slip` m/s (the clip stays put while the ground runs back under it at the clip's speed, along
 * whichever way its low toes move: forward, back or sideways); in a one-shot or a loop in place, moving up or down slower
 * than `vy` m/s. o: { height, slip, vy, minFrames, frames (default the def's own, or duration x AUTHOR.fps) }.
 * -> { left: [[on, off], ...], right: [...] }: fractions of the clip's duration in time order; a loop's window across
 * its seam has on > off, a foot down all through a loop is [[0, 1]]. Runs shorter than `minFrames` frames are dropped.
 */
export function footContacts(def, poser, o = {}) {
  const cfg = { ...AUTHOR.contact, ...o }, loop = !!def.loop;
  const n = o.frames ?? def.frames ?? Math.max(2, Math.round(def.duration * AUTHOR.fps)), count = loop ? n : n + 1, dtf = def.duration / n;
  const toes = { left: [], right: [] };
  for (let k = 0; k < count; k++) {
    poser.pose(def.sample(loop ? k * dtf : Math.min(def.duration, k * dtf)));
    const j = poser.joints(); toes.left.push(j.LeftToeBase); toes.right.push(j.RightToeBase);
  }
  const out = {}, r3 = (x) => Math.round(x * 1000) / 1000, m = count;
  const lowOf = (P) => Math.min(...P.map((p) => p[1]));
  const velOf = (P, k) => {
    const a = loop ? (k - 1 + m) % m : Math.max(0, k - 1), b = loop ? (k + 1) % m : Math.min(m - 1, k + 1), span = loop ? 2 : b - a;
    return span ? [0, 1, 2].map((c) => (P[b][c] - P[a][c]) / (dtf * span)) : [0, 0, 0];
  };
  // the way the ground runs under a travelling loop (forward, back or sideways): the mean heading of the low toe
  // frames that move at about the clip's speed (mostly the planted ones), then each frame is held to that velocity
  const v = loop ? def.speed ?? 0 : 0, mean = [0, 0];
  for (const P of Object.values(toes)) {
    const low = lowOf(P);
    P.forEach((p, k) => { const u = velOf(P, k), s = Math.hypot(u[0], u[2]); if (p[1] - low < cfg.height && Math.abs(s - v) < cfg.slip && s > 0) { mean[0] += u[0] / s; mean[1] += u[2] / s; } });
  }
  const len = Math.hypot(...mean) || 1, g = [(mean[0] / len) * v, (mean[1] / len) * v];
  for (const [side, P] of Object.entries(toes)) {
    const low = lowOf(P), vel = (k) => velOf(P, k);
    const on = P.map((p, k) => {
      if (p[1] - low >= cfg.height) return false;
      const u = vel(k);
      return v > 0 ? Math.hypot(u[0] - g[0], u[2] - g[1]) < cfg.slip : Math.abs(u[1]) < cfg.vy;
    });
    const runs = [];
    if (loop && on.every(Boolean)) runs.push([0, m]);
    else {
      const start = loop ? on.findIndex((x) => !x) : 0;
      for (let i = 0; i < m;) {
        if (!on[(start + i) % m]) { i++; continue; }
        let j = i; while (j < m && on[(start + j) % m]) j++;
        runs.push([start + i, start + j]); i = j;
      }
    }
    out[side] = runs.filter(([a, b]) => b - a >= cfg.minFrames)
      .map(([a, b]) => (loop ? (b - a >= m ? [0, 1] : [r3((a % m) / m), r3((b % m) / m)]) : [r3(a / (m - 1)), r3(Math.min(1, (b - 1) / (m - 1)))]))
      .sort((x, y) => x[0] - y[0]);
  }
  return out;
}

/** A loop definition started k frames (of its n) later: the same cycle, phase 0 moved (frames stay on the bake's grid). */
export function shiftLoop(def, k) {
  const n = def.frames ?? Math.max(2, Math.round(def.duration * AUTHOR.fps)), off = (((k % n) + n) % n) * (def.duration / n);
  if (!def.loop || !off) return def;
  return { ...def, frames: n, sample: (t) => def.sample((t + off) % def.duration), info: { ...(def.info || {}), shift: ((k % n) + n) % n } };
}

/** The middle of a foot's first window (fraction of the cycle; a window across the seam wraps), or null. */
export function stanceMiddle(windows) {
  const w = windows?.[0]; if (!w) return null;
  const [a, b] = w; return (b >= a ? (a + b) / 2 : (a + b + 1) / 2) % 1;
}

/**
 * Loops shifted so they step in phase with a reference loop: each of o.clips starts the whole frames later that put
 * its left foot's mid-stance (footContacts) where the reference's (o.to) is, so a blend between them never mixes a
 * planted foot with a swinging one. -> the defs, those shifted (shiftLoop; info.shift says by how many frames).
 */
export function alignLoops(defs, poser, o = {}) {
  const ref = defs.find((d) => d.name === o.to); if (!ref || !o.clips?.length) return defs;
  const at = stanceMiddle(footContacts(ref, poser).left); if (at == null) return defs;
  return defs.map((d) => {
    if (!d.loop || !o.clips.includes(d.name)) return d;
    const mid = stanceMiddle(footContacts(d, poser).left); if (mid == null) return d;
    const n = d.frames ?? Math.max(2, Math.round(d.duration * AUTHOR.fps));
    return shiftLoop(d, Math.round((((mid - at) % 1) + 1) % 1 * n));
  });
}

// ---------------------------------------------------------------- bake

/**
 * Bake clip definitions on a poser. def: { name, duration, loop, speed (m/s of ground the cycle covers; 0 in place),
 * sample(t) -> channels, frames (optional: how many; default duration x fps) }. -> { clips: { name: AnimationClip }, meta: { clips: { name: { frames, fps, speed, loop } } } }.
 */
export function bakeClips(defs, poser, o = {}) {
  const fps0 = o.fps ?? AUTHOR.fps, clips = {}, meta = { clips: {} };
  for (const d of defs) {
    const frames = d.frames ?? Math.max(2, Math.round(d.duration * fps0)), fps = d.loop ? frames / d.duration : fps0, n = d.loop ? frames : frames + 1;
    const times = new Float32Array(n), hips = new Float32Array(n * 3), rot = {};
    for (const b of poser.order) rot[b.name] = new Float32Array(n * 4);
    let prev = {};
    for (let k = 0; k < n; k++) {
      const t = d.loop ? (k * d.duration) / frames : Math.min(d.duration, k / fps); times[k] = t;
      const f = poser.pose(d.sample(t)); hips.set(f.hips, k * 3);
      for (const b of poser.order) {
        const q = f.q[b.name], p = prev[b.name];
        if (p && p[0] * q[0] + p[1] * q[1] + p[2] * q[2] + p[3] * q[3] < 0) for (let c = 0; c < 4; c++) q[c] = -q[c]; // shortest path
        rot[b.name].set(q, k * 4); prev[b.name] = q;
      }
    }
    const tracks = [new THREE.VectorKeyframeTrack('Hips.position', times, hips)];
    for (const b of poser.order) tracks.push(new THREE.QuaternionKeyframeTrack(`${b.name}.quaternion`, times, rot[b.name]));
    clips[d.name] = new THREE.AnimationClip(d.name, d.loop ? d.duration : times[n - 1], tracks);
    meta.clips[d.name] = { frames: d.loop ? frames : n - 1, fps, speed: d.speed ?? 0, loop: !!d.loop, ...(d.info || {}) };
  }
  return { clips, meta };
}

/** Indices of the keys a track keeps: a key goes when slerping (lerping) its neighbours stays within tol (deg / m). */
export function reduceKeys(times, values, size, tol) {
  const n = times.length; if (n <= 2) return [...Array(n).keys()];
  const keep = [0]; let a = 0;
  const err = (a, b, k) => {
    const s = (times[k] - times[a]) / (times[b] - times[a]);
    if (size === 4) {
      const qa_ = new THREE.Quaternion().fromArray(values, a * 4), qb = new THREE.Quaternion().fromArray(values, b * 4), qk = new THREE.Quaternion().fromArray(values, k * 4);
      return qa_.slerp(qb, s).angleTo(qk) / D2R;
    }
    let e = 0; for (let c = 0; c < size; c++) e = Math.max(e, Math.abs(values[a * size + c] + (values[b * size + c] - values[a * size + c]) * s - values[k * size + c]));
    return e;
  };
  for (let b = 2; b < n; b++) {
    let ok = true; for (let k = a + 1; k < b; k++) if (err(a, b, k) > tol) { ok = false; break; }
    if (!ok) { keep.push(b - 1); a = b - 1; }
  }
  keep.push(n - 1);
  // a track that never moves keeps one key
  function dist0(k) {
    if (size === 4) return new THREE.Quaternion().fromArray(values, 0).angleTo(new THREE.Quaternion().fromArray(values, k * 4)) / D2R;
    let e = 0; for (let c = 0; c < size; c++) e = Math.max(e, Math.abs(values[k * size + c] - values[c])); return e;
  }
  for (let k = 1; k < n; k++) if (dist0(k) > tol) return keep;
  return [0];
}

/**
 * A motions.gltf (JSON + one binary buffer) holding the rig (rest pose, as a skin's joints so a loader makes bones) and
 * the clips: rotations as normalized int16 (KHR_mesh_quantization), the hips' position as float, keys reduced.
 */
export function motionGltf(clips, poser, o = {}) {
  const tol = o.tolerance ?? AUTHOR.tolerance, posTol = o.posTolerance ?? 0.002;
  const chunks = []; let size = 0; const seen = new Map();
  const g = { asset: { version: '2.0', generator: '3d_engine src/motion_author.js' }, accessors: [], bufferViews: [], buffers: [], nodes: [], skins: [], animations: [], scenes: [{ nodes: [0] }], scene: 0,
    extensionsUsed: ['KHR_mesh_quantization'], extensionsRequired: ['KHR_mesh_quantization'] };
  const put = (typed, type, componentType, extra = {}) => {
    const bytes = new Uint8Array(typed.buffer, typed.byteOffset, typed.byteLength), key = `${type}|${componentType}|${extra.normalized ? 1 : 0}|${new TextDecoder('latin1').decode(bytes)}`;
    if (seen.has(key)) return seen.get(key);
    while (size % 4) { chunks.push(new Uint8Array(1)); size++; }
    const view = g.bufferViews.length; g.bufferViews.push({ buffer: 0, byteOffset: size, byteLength: bytes.byteLength });
    chunks.push(bytes.slice()); size += bytes.byteLength;
    const comps = { SCALAR: 1, VEC3: 3, VEC4: 4 }[type];
    const acc = { bufferView: view, componentType, count: typed.length / comps, type, ...extra };
    if (type === 'SCALAR') { acc.min = [Math.min(...typed)]; acc.max = [Math.max(...typed)]; }
    g.accessors.push(acc); seen.set(key, g.accessors.length - 1); return g.accessors.length - 1;
  };
  // the rig's nodes hold its rest pose, whatever clip the poser baked last (a library's restHipsY is measured on it)
  poser.rest?.();
  const idx = {}; g.nodes.push({ name: 'rig', children: [] });
  const r6 = (v) => Math.round(v * 1e6) / 1e6;
  for (const b of poser.order) { idx[b.name] = g.nodes.length; g.nodes.push({ name: b.name, translation: b.position.toArray().map(r6), rotation: b.quaternion.toArray().map(r6) }); }
  const restQ = {}; for (const b of poser.order) restQ[b.name] = b.quaternion.clone();
  for (const b of poser.order) { const kids = b.children.filter((k) => k.isBone).map((k) => idx[k.name]); if (kids.length) g.nodes[idx[b.name]].children = kids; if (!b.parent?.isBone) g.nodes[0].children.push(idx[b.name]); }
  const t0 = poser.top; if (t0.position.lengthSq() || Math.abs(t0.quaternion.w) < 1) Object.assign(g.nodes[0], { translation: t0.position.toArray(), rotation: t0.quaternion.toArray() });
  g.skins.push({ name: 'rig', joints: poser.order.map((b) => idx[b.name]) });
  for (const [name, clip] of Object.entries(clips)) {
    const an = { name, channels: [], samplers: [] };
    for (const tr of clip.tracks) {
      const [bone, prop] = tr.name.split('.'), sz = prop === 'quaternion' ? 4 : 3;
      const keep = reduceKeys(tr.times, tr.values, sz, sz === 4 ? tol : posTol);
      const times = new Float32Array(keep.map((k) => tr.times[k]));
      let out;
      if (sz === 4) { out = new Int16Array(keep.length * 4); keep.forEach((k, i) => { for (let c = 0; c < 4; c++) out[i * 4 + c] = Math.max(-32767, Math.min(32767, Math.round(tr.values[k * 4 + c] * 32767))); }); }
      else { out = new Float32Array(keep.length * 3); keep.forEach((k, i) => { for (let c = 0; c < 3; c++) out[i * 3 + c] = tr.values[k * 3 + c]; }); }
      const input = put(times, 'SCALAR', 5126), output = sz === 4 ? put(out, 'VEC4', 5122, { normalized: true }) : put(out, 'VEC3', 5126);
      an.samplers.push({ input, output, interpolation: 'LINEAR' });
      an.channels.push({ sampler: an.samplers.length - 1, target: { node: idx[bone], path: sz === 4 ? 'rotation' : 'translation' } });
    }
    g.animations.push(an);
  }
  const bin = new Uint8Array(size); let o2 = 0; for (const c of chunks) { bin.set(c, o2); o2 += c.byteLength; }
  g.buffers.push({ byteLength: size, uri: o.uri ?? 'motions.bin' });
  void restQ;
  return { json: g, bin };
}

// ---------------------------------------------------------------- mirrored and paired clips

const SIDE_SWAP = (n) => (/[LR]$/.test(n) ? n.slice(0, -1) + (n.endsWith('L') ? 'R' : 'L') : n);
const TRUNK = new Set(['pelvis', 'back', 'spine', 'chest', 'neck', 'head']);
const POSITION = /^(hips|foot[LR]|hand[LR]|pole[LR])$/;
/**
 * Channels mirrored left for right (pure): side channels swap (armL <-> armR), positions flip x, the trunk's turn and
 * tilt change sign, a planted sole's yaw too. Side channels are written per side already (the right arm mirrors the
 * left), so their values carry over as they are.
 */
export function mirrorChannels(ch) {
  const out = {};
  for (const [k, v] of Object.entries(ch)) {
    const [base, w] = k.split('.'), n = SIDE_SWAP(base), key = w ? `${n}.${w}` : n;
    if (w || v == null || typeof v === 'number' || !Array.isArray(v)) { out[key] = v; continue; }
    if (POSITION.test(base)) out[key] = [-v[0], v[1], v[2]];
    else if (TRUNK.has(base)) out[key] = [v[0], -(v[1] ?? 0), -(v[2] ?? 0)];
    else if (/^sole[LR]$/.test(base)) out[key] = [v[0], -(v[1] ?? 0), v[2] ?? 1];
    else out[key] = v;
  }
  return out;
}

/** A keyed clip (keys: [{ t, ...channels }]) mirrored left for right, under a new name. */
export function mirrorKeyed(k, name) {
  return { ...k, name, base: k.base && mirrorChannels(k.base), keys: k.keys.map((key) => ({ ...mirrorChannels(key), t: key.t })) };
}

/**
 * Any clip definition mirrored left for right as it samples, under a new name (a solved pair clip's other side). A
 * captured clip samples bone rotations (`_frame`), not channels: give `poser` (the rig) and each frame is reflected
 * through the body's midplane (mirrorFrame). A recorded travel (info.travel) is mirrored too.
 */
export function mirrorClip(def, name, poser) {
  // a recorded travel (info.travel: [[x, z]] per frame, body space; the stumble) goes the other way across
  // (and a capture's own `mirror` flag says the other thing: a clip reflected at capture, reflected again, is the take as shot)
  let info = def.info;
  if (info?.travel) info = { ...info, travel: info.travel.map(([x, z]) => [-x, z]) };
  if (info && 'mirror' in info) info = { ...info, mirror: !info.mirror };
  return { ...def, name, ...(info ? { info } : {}), sample: (t) => { const ch = def.sample(t); return ch._frame && poser ? { _frame: mirrorFrame(poser, ch._frame) } : mirrorChannels(ch); } };
}

/**
 * A captured frame ({ hips, q: { bone: [x, y, z, w] } }, local rotations) reflected left for right through the body's
 * midplane (x = 0, body space): each bone takes its twin's world rotation, reflected and carried onto its own rest
 * frame (the rig's left and right bones need not have mirror-image rest axes), then made local again; the hips' x flips.
 * The joints of the result are the source's with x negated and left and right swapped.
 */
export function mirrorFrame(poser, f) {
  const { bones, order, top } = poser;
  poser.rest(); top.updateMatrixWorld(true);
  const wq = (b) => b.getWorldQuaternion(new THREE.Quaternion());
  const rest = {}; for (const b of order) rest[b.name] = wq(b);
  const reflect = (q) => new THREE.Quaternion(q.x, -q.y, -q.z, q.w);
  poser.apply(f);
  const world = {}; for (const b of order) world[b.name] = wq(b);
  const out = {}, mirrored = {}, topQ = wq(top);
  for (const b of order) {
    const swapped = b.name.replace(/^(Left|Right|L|R)(?=[A-Z])/, (x) => ({ Left: 'Right', Right: 'Left', L: 'R', R: 'L' })[x]);
    const twin = bones[swapped] ? swapped : b.name;
    // reflect(W_twin) x (reflect(R_twin)^-1 x R_b): at rest it is R_b, the bone's own rest frame
    mirrored[b.name] = reflect(world[twin]).multiply(reflect(rest[twin]).invert().multiply(rest[b.name]));
  }
  for (const b of order) {
    const pw = b.parent?.isBone ? mirrored[b.parent.name] : topQ;
    out[b.name] = pw.clone().invert().multiply(mirrored[b.name]).toArray();
  }
  const hp = new THREE.Vector3(...f.hips).applyMatrix4(top.matrixWorld); hp.x = -hp.x;
  return { hips: hp.applyMatrix4(top.matrixWorld.clone().invert()).toArray(), q: out };
}

/** Weight of a contact window at time t: 0 before `from`, eased up to 1 by `to`, held to `until`, eased out over `out`. */
export function windowWeight(t, { from = 0, to = from, until = Infinity, out = 0.1 }) {
  const ease = (k) => { k = Math.min(1, Math.max(0, k)); return k * k * (3 - 2 * k); };
  if (t < from) return 0;
  if (t < to) return ease((t - from) / Math.max(1e-6, to - from));
  if (t <= until) return 1;
  return 1 - ease((t - until) / Math.max(1e-6, out));
}

/** A point given in a partner's body space, in this body's: align is this body's root in the partner's ({ x, z, yaw }). */
export function toOwnSpace([x, y, z], align) {
  const dx = x - align.x, dz = z - align.z, c = Math.cos(align.yaw), s = Math.sin(align.yaw);
  // a body's yaw turns its +z toward +x: own = R(-yaw) (p - root)
  return [c * dx - s * dz, y, s * dx + c * dz];
}

/**
 * Where a grabbing hand goes on a posed body (world): the contact's spot (`at`, in the bone's anatomical frame), pushed
 * out of the body to its surface (the bone's capsule: AUTHOR.radius, tapering to its child's) plus AUTHOR.grip, so the
 * hand closes on the body instead of inside it. c: { on, at, surface (false: the spot as given) }.
 */
export function grabPoint(poser, c) {
  const b = poser.bones[c.on], o = b.getWorldPosition(new THREE.Vector3());
  const p = o.clone().add(new THREE.Vector3(...(c.at || [0, 0, 0])).applyQuaternion(poser.frame(c.on)));
  const r = AUTHOR.radius[c.on]; if (r == null || c.surface === false) return p;
  const kid = b.children.find((k) => k.isBone && AUTHOR.radius[k.name] != null);
  const d = kid ? kid.getWorldPosition(new THREE.Vector3()).sub(o) : new THREE.Vector3(), L2 = d.lengthSq();
  const s = L2 > 1e-9 ? Math.min(1, Math.max(0, p.clone().sub(o).dot(d) / L2)) : 0;
  const axis = o.clone().addScaledVector(d, s), out = p.clone().sub(axis), len = out.length();
  const want = r + ((kid ? AUTHOR.radius[kid.name] : r) - r) * s + AUTHOR.grip;
  return len < want && len > 1e-6 ? axis.addScaledVector(out, want / len) : p;
}

/**
 * One body of a paired clip: its own definition (keyed or captured), with contacts solved against its partner's clip at
 * bake time, so hands land on the partner's body and stay there as both move. pair: { partner: def, align: { x, z, yaw }
 * (this body's root in the partner's body space; both roots hold still while the pair plays), contacts: [{ hand: 'L' |
 * 'R' | 'hips', on: partner bone, at: [x, y, z] (m, in that bone's anatomical frame: body space in the neutral pose),
 * pole, from, to, until, out (s: the window) }], delay (s: the partner's clip starts this much later) }. poser: one of its own (posing the partner moves it). The result
 * samples to channels like any keyed clip.
 */
export function pairedClip(def, pair, poser) {
  const contacts = pair.contacts || [];
  const partnerAt = (t, c) => {
    poser.pose(pair.partner.sample(Math.min(Math.max(0, t - (pair.delay ?? 0)), pair.partner.duration)));
    if (!poser.bones[c.on]) throw new Error(`pairedClip ${def.name}: no partner bone "${c.on}"`);
    return toOwnSpace(grabPoint(poser, c).toArray(), pair.align);
  };
  return {
    ...def, info: { ...def.info, pair: pair.partner.name },
    sample(t) {
      const ch = { ...def.sample(t) };
      for (const c of contacts) {
        const w = windowWeight(t, c); if (w <= 0) continue;
        const p = partnerAt(t, c);
        if (c.hand === 'hips') { const h = ch.hips || [0, 0.975, 0]; ch.hips = h.map((v, k) => v + (p[k] - v) * w); continue; }
        const n = `hand${c.hand}`, have = ch[n], hw = ch[`${n}.w`] ?? (have ? 1 : 0);
        ch[n] = have ? have.map((v, k) => v + (p[k] - v) * w) : p;
        ch[`${n}.w`] = Math.max(hw, w);
        if (c.pole) ch[`pole${c.hand}`] = c.pole;
      }
      return ch;
    },
  };
}
