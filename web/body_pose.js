// Procedural body layers over the mocap clip: sit, kneel, lie, lean on a counter, and the hands (cup to mouth, hands on
// a desk, wiping a counter, stirring a pot, praying, carrying, sweeping, handing over, reaching, a fighter's guard), plus
// a head that turns toward whoever it is looking at, within limits. Which layers apply comes from body_map.js; each eases
// in and out over BODY.blend seconds (a slerp from the clip's pose toward the layer's), so nothing pops.
// Deterministic: every rhythm is body_map's cycle()/wave() of the being's id and the street clock passed in.
import * as THREE from 'three';
import { BODY, bodyFor, blend, ease, cycle, wave, lookAngles } from './body_map.js';

/** Where things sit on a body (m, before the person's scale) and how layers bend it (rad). */
export const POSE = {
  sit: { thigh: [1, -0.08], shin: [0.12, -1], hip: 0.1, under: 0.16, knee: 0.1, maxDrop: 0.85, minReach: 0.25, floor: 0.04 },
  kneel: { ahead: 0.22, thigh: 0.12, knee: 0.06, bow: 0.12 }, // kneeling: shift ahead of the seat (m), thigh lean forward, knee off the floor (m), spine bow (rad)
  lie: { top: 0.5, lift: 0.1, feet: 0.9 }, // on a bed: mattress top (m, when unknown), back above it, feet this far from the bed's middle
  lean: { bow: 0.22, reach: 0.04, apart: 0.2 }, // on a counter: spine bow, hands past its front edge (m), hands apart
  desk: { bow: 0.2, reach: 0.02, apart: 0.17, far: 0.5 }, // hands on a desk or table; no surface nearer than `far`: hands in the lap
  mouth: { fwd: 0.1, up: 0.04, wrist: [0.14, 0.05, 0.02] }, // from the head bone; the wrist this far below, to the side and ahead of it, so the cup is at the lips
  reach: 0.44, // m: the furthest a resting hand goes ahead of the shoulders (beyond it, short of the surface)
  hands: { lap: 0.62, chest: 0.28, carry: [0.34, 0.12, 0.21], waist: 0.98, give: 0.45, guard: 0.3, point: 0.5 },
  wipe: [0.12, 0.06], stir: 0.05, write: [0.035, 0.012], bench: 0.07, sweep: { reach: 0.75, swing: 0.32 },
  near: 1.2, // m: a rigged body jumping less than this (onto a seat, off it) slides over the blend time instead of popping
  // walking and running: the mocap sets the feet almost on one line, so a shoe's inner edge crossed the line of travel on
  // every step. The gait layer swings each leg out at the hip just enough that the foot's middle stays `half` (a shoe's
  // half width) + `clear` off the centreline, at most `max` rad, and rolls the foot back so its sole stays flat.
  gait: { half: 0.09, clear: 0.045, max: 0.22 },
};

// small shared props for the hands
const SHARED_PROPS = (() => { // every crowd's props (each crowd adds its own: createBodies' extend)
  const m = (c, r = 0.6) => new THREE.MeshStandardMaterial({ color: c, roughness: r });
  const P = {
    cup: [new THREE.CylinderGeometry(0.038, 0.032, 0.095, 12), m(0xe9e2d2, 0.35), [0, -0.05, 0.03]],
    pen: [new THREE.CylinderGeometry(0.005, 0.005, 0.14, 6).rotateX(Math.PI / 2), m(0x1d1a17, 0.4), [0, -0.02, 0.05]],
    rag: [new THREE.BoxGeometry(0.16, 0.015, 0.12), m(0xd8d2c0, 0.95), [0, -0.05, 0]],
    pan: [new THREE.CylinderGeometry(0.008, 0.008, 0.32, 6), m(0x6e5a44, 0.7), [0, -0.12, 0.02]],
    pot: [new THREE.CylinderGeometry(0.13, 0.11, 0.14, 14), m(0x3a3632, 0.45), null],
    crate: [new THREE.BoxGeometry(0.46, 0.3, 0.34), m(0x8a6a44, 0.85), [0, 0, 0]],
    bills: [new THREE.BoxGeometry(0.14, 0.008, 0.07), m(0x8fa27c, 0.9), [0, -0.03, 0.05]],
    broom: [new THREE.CylinderGeometry(0.014, 0.014, 1, 6), m(0x9a7a52, 0.8), null],
    bristles: [new THREE.BoxGeometry(0.3, 0.12, 0.07), m(0x6b5a3a, 1), null],
  };
  for (const v of Object.values(P)) v[0].userData.shared = 1;
  return P;
})();
export const PROP_NAMES = Object.keys(SHARED_PROPS);

const BONES = { hips: 'Hips', low: 'LowerBack', spine: 'Spine', chest: 'Spine1', neck: 'Neck', neck1: 'Neck1', head: 'Head',
  lu: 'LeftUpLeg', ll: 'LeftLeg', lf: 'LeftFoot', lt: 'LeftToeBase', ru: 'RightUpLeg', rl: 'RightLeg', rf: 'RightFoot', rt: 'RightToeBase',
  la: 'LeftArm', lfa: 'LeftForeArm', lh: 'LeftHand', lfi: 'LeftFingerBase', ra: 'RightArm', rfa: 'RightForeArm', rh: 'RightHand', rfi: 'RightFingerBase' };

/** The layer machinery for one crowd. parent: the group the people stand in (props are drawn there). */
// extend(kit) -> { layers?: { name: fn(n, it, w, t) }, props?: { name: [geometry, material, offset | null, place?(m, n, it, kit)] } }
// lets a game add layers and hand props in this module's own style (kit: aim, turn, ik, weighted, the body frame and
// the bone lists) without forking it. With no extend, nothing changes.
export function createBodies(parent, C = BODY, P = POSE, extend = null) {
  let kit = null; // the tools extend() is handed (set below, once they exist)
  const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3(), dir = new THREE.Vector3();
  const qa = new THREE.Quaternion(), qb = new THREE.Quaternion(), qc = new THREE.Quaternion();
  const UP = new THREE.Vector3(0, 1, 0), DOWN = new THREE.Vector3(0, -1, 0);
  const saved = []; for (let i = 0; i < 12; i++) saved.push(new THREE.Quaternion());

  function bonesOf(n) {
    if (n.bones !== undefined) return n.bones;
    const b = {}; for (const [k, name] of Object.entries(BONES)) b[k] = n.root.getObjectByName(name) ?? null;
    n.bones = ['hips', 'chest', 'head', 'la', 'lfa', 'lh', 'ra', 'rfa', 'rh', 'lu', 'll', 'lf', 'ru', 'rl', 'rf'].every((k) => b[k]) ? b : null;
    return n.bones;
  }
  const wp = (o, out) => o.getWorldPosition(out);
  /** Turn bone so its direction toward child points along want (world). */
  function aim(bone, child, want) {
    wp(bone, v1); wp(child, v2); dir.subVectors(v2, v1); if (dir.lengthSq() < 1e-10) return; dir.normalize();
    qa.setFromUnitVectors(dir, want); bone.getWorldQuaternion(qb); qb.premultiply(qa);
    bone.parent.getWorldQuaternion(qc); bone.quaternion.copy(qc.invert().multiply(qb)); bone.updateMatrixWorld(true);
  }
  /** Rotate bone by angle about a world axis. */
  function turn(bone, axis, angle) {
    if (!angle) return;
    qa.setFromAxisAngle(axis, angle); bone.getWorldQuaternion(qb); qb.premultiply(qa);
    bone.parent.getWorldQuaternion(qc); bone.quaternion.copy(qc.invert().multiply(qb)); bone.updateMatrixWorld(true);
  }
  const E = new THREE.Vector3(), A = new THREE.Vector3(), T = new THREE.Vector3(), pl = new THREE.Vector3();
  /** Two-bone IK: put the end of upper -> lower -> end at target, the elbow (or knee) bent toward pole (world dir). */
  function ik(upper, lower, end, target, pole) {
    wp(upper, A); wp(lower, v1); wp(end, v2);
    const l1 = A.distanceTo(v1), l2 = v1.distanceTo(v2);
    T.subVectors(target, A); let d = T.length(); if (d < 1e-6) return; T.divideScalar(d);
    d = Math.min(d, (l1 + l2) * 0.999); d = Math.max(d, Math.abs(l1 - l2) + 1e-3);
    const a = (l1 * l1 - l2 * l2 + d * d) / (2 * d), h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
    pl.copy(pole).addScaledVector(T, -pole.dot(T)); if (pl.lengthSq() < 1e-8) pl.set(0, -1, 0).addScaledVector(T, T.y); pl.normalize();
    E.copy(A).addScaledVector(T, a).addScaledVector(pl, h);
    aim(upper, lower, dir.subVectors(E, A).normalize().clone());
    wp(lower, v1); aim(lower, end, dir.subVectors(target, v1).normalize().clone());
  }

  // ---------- the body frame for this frame: forward, right, up; joints in world space
  const F = new THREE.Vector3(), R = new THREE.Vector3(), PITCH = new THREE.Vector3();
  function frame(n, it) {
    F.set(Math.sin(it.heading), 0, Math.cos(it.heading));
    const b = n.bones; wp(b.ra, v1); wp(b.la, v2); R.subVectors(v1, v2); R.y = 0;
    if (R.lengthSq() < 1e-8) R.set(-F.z, 0, F.x); R.normalize();
    PITCH.crossVectors(F, UP).normalize(); // turning about this by +a tips the face up
  }

  // ---------- run one layer at weight w: from the clip's pose (saved) toward the layer's, slerped by the eased weight
  function weighted(n, list, w, fn) {
    const b = n.bones, bones = list.map((k) => b[k]).filter(Boolean);
    if (w >= 0.999) { fn(1); return; }
    bones.forEach((x, i) => saved[i].copy(x.quaternion));
    fn(w);
    bones.forEach((x, i) => { qa.copy(x.quaternion); x.quaternion.copy(saved[i]).slerp(qa, w); });
    n.root.updateMatrixWorld(true);
  }
  const LEGS = ['lu', 'll', 'lf', 'ru', 'rl', 'rf', 'lt', 'rt'], ARMS = ['la', 'lfa', 'lh', 'ra', 'rfa', 'rh'], SPINE = ['low', 'spine', 'chest'], HEAD = ['neck', 'neck1', 'head'];

  // ---------- the gait layer: widen the walking stance (POSE.gait), weighted by how much of the walk/run clip plays
  const gF = new THREE.Vector3(), gH = new THREE.Vector3(), gA = new THREE.Vector3(), gO = new THREE.Vector3();
  function gait(n, it, w) {
    const b = n.bones, G = P.gait, sc = it.sc || 1;
    gF.set(Math.sin(it.heading), 0, Math.cos(it.heading)); gO.set(gF.z, 0, -gF.x); // gO: the person's left (F x down)
    n.root.getWorldPosition(gA); wp(b.lu, gH); wp(b.ru, fp);
    const sL = (gH.x - fp.x) * gO.x + (gH.z - fp.z) * gO.z >= 0 ? 1 : -1; // which way the left hip lies (the rig's left, measured)
    for (const [u, f, side] of [[b.lu, b.lf, sL], [b.ru, b.rf, -sL]]) {
      wp(u, gH); wp(f, fp);
      const off = ((fp.x - gA.x) * gO.x + (fp.z - gA.z) * gO.z) * side / sc; // the foot's middle off the centreline, on its own side (+)
      const need = G.half + G.clear - off; if (need <= 0) continue;
      const drop = Math.max(0.3, (gH.y - fp.y) / sc), a = Math.min(G.max, Math.atan2(need, drop)) * w * side;
      turn(u, gF, a); turn(f, gF, -a);
    }
  }
  // ---------- the layers
  const kp = new THREE.Vector3(), fp = new THREE.Vector3(), hp = new THREE.Vector3();
  function sitLegs(n, it, s) {
    const b = n.bones, S = P.sit, lg = it.legs, d0 = new THREE.Vector2(S.thigh[0], -S.thigh[1]).normalize();
    for (const [u, l, f] of [[b.lu, b.ll, b.lf], [b.ru, b.rl, b.rf]]) {
      wp(u, v3); wp(l, kp); wp(f, fp);
      const L = v3.distanceTo(kp), Sh = kp.distanceTo(fp), hipAhead = (v3.x - it.x) * F.x + (v3.z - it.z) * F.z;
      let h = L * d0.x, drop = L * d0.y;
      if (lg && Number.isFinite(lg.ahead)) {
        if (lg.open) { const maxKnee = it.y + lg.top - S.under; if (v3.y - drop > maxKnee) { drop = Math.min(S.maxDrop * L, v3.y - maxKnee); h = Math.sqrt(L * L - drop * drop); } }
        else { const room = lg.ahead - hipAhead - S.knee; if (h > room) { h = Math.max(S.minReach * L, room); drop = Math.sqrt(Math.max(0, L * L - h * h)); } }
      }
      aim(u, l, dir.copy(F).multiplyScalar(h).addScaledVector(DOWN, drop).normalize().clone());
      const kneeY = v3.y - drop - (it.floor ?? it.y); // above the floor the feet rest on (a vehicle's is above the street)
      let shin;
      if (kneeY >= Sh) shin = F.clone().multiplyScalar(lg && !lg.open && Number.isFinite(lg.ahead) ? 0 : S.shin[0]).add(DOWN).normalize();
      else { const v = Math.max(0, kneeY - S.floor), back = Math.sqrt(Math.max(0, Sh * Sh - v * v)); shin = F.clone().multiplyScalar(-back).addScaledVector(DOWN, v).normalize(); }
      aim(l, f, shin);
    }
    void s;
  }
  const L = {
    // seated: hips lowered onto the seat (it.sit: the seat's height), thighs forward, shins down
    sit(n, it, w) {
      if (it.sit == null) return;
      const b = n.bones; wp(b.hips, v1);
      n.root.position.y += (it.y + it.sit + P.sit.hip * it.sc - v1.y) * w; n.root.updateMatrixWorld(true);
      weighted(n, LEGS, w, () => sitLegs(n, it));
    },
    // both hands to it.grip ({ l, r }, world points: a steering wheel's rim, the reins), elbows down and out
    grip(n, it, w) {
      const b = n.bones, g = it.grip; if (!g) return;
      weighted(n, ARMS, w, () => {
        ik(b.la, b.lfa, b.lh, v3.set(g.l.x, g.l.y, g.l.z).clone(), dir.copy(R).multiplyScalar(-0.6).addScaledVector(DOWN, 1).normalize().clone());
        ik(b.ra, b.rfa, b.rh, v3.set(g.r.x, g.r.y, g.r.z).clone(), dir.copy(R).multiplyScalar(0.6).addScaledVector(DOWN, 1).normalize().clone());
      });
    },
    // kneeling just ahead of the seat: thighs down, shins back along the floor, a small bow
    kneel(n, it, w) {
      const b = n.bones, K = P.kneel;
      n.root.position.addScaledVector(F, K.ahead * it.sc * w); n.root.updateMatrixWorld(true);
      wp(b.lu, v1); wp(b.ll, v2); const thigh = v1.distanceTo(v2);
      wp(b.hips, v3); const hipsOverJoint = v3.y - v1.y;
      const want = it.y + K.knee * it.sc + thigh * Math.cos(K.thigh) + hipsOverJoint;
      n.root.position.y += (want - v3.y) * w; n.root.updateMatrixWorld(true);
      weighted(n, LEGS, w, () => {
        for (const [u, l, f, t] of [[b.lu, b.ll, b.lf, b.lt], [b.ru, b.rl, b.rf, b.rt]]) {
          aim(u, l, dir.copy(DOWN).addScaledVector(F, Math.tan(K.thigh)).normalize().clone());
          aim(l, f, dir.copy(F).multiplyScalar(-1).addScaledVector(DOWN, 0.08).normalize().clone());
          if (t) aim(f, t, dir.copy(F).multiplyScalar(-1).addScaledVector(DOWN, 0.6).normalize().clone());
        }
      });
      weighted(n, SPINE, w, () => turn(b.chest, PITCH, -K.bow));
    },
    // lying on the back on a bed, head toward the bed's head end (it.bed: { x, z, top, head: heading of the head end })
    lie(n, it, w) {
      const bed = it.bed; if (!bed) return;
      const hd = bed.head, ax = Math.sin(hd), az = Math.cos(hd);
      const feet = new THREE.Vector3(bed.x - ax * P.lie.feet, it.y + (bed.top ?? P.lie.top) + P.lie.lift, bed.z - az * P.lie.feet);
      // tip over backwards (local +y to -z, the face up), then yaw so the head points along the bed's head end
      qa.setFromEuler(new THREE.Euler(-Math.PI / 2, Math.atan2(-ax, -az), 0, 'YXZ'));
      qb.setFromEuler(new THREE.Euler(0, it.heading, 0)); n.root.quaternion.copy(qb).slerp(qa, w);
      n.root.position.lerp(feet, w); n.root.updateMatrixWorld(true);
      const b = n.bones; wp(b.hips, v1); wp(b.chest, v2); const belly = v1.lerp(v2, 0.55).addScaledVector(UP, 0.14 * it.sc); // hands folded on the stomach
      const side = new THREE.Vector3(Math.cos(hd), 0, -Math.sin(hd));
      weighted(n, ARMS, w, () => {
        ik(b.la, b.lfa, b.lh, belly.clone().addScaledVector(side, 0.05 * it.sc), dir.copy(side).addScaledVector(DOWN, 0.5).normalize().clone());
        ik(b.ra, b.rfa, b.rh, belly.clone().addScaledVector(side, -0.05 * it.sc), dir.copy(side).multiplyScalar(-1).addScaledVector(DOWN, 0.5).normalize().clone());
      });
    },
    // forearms on the counter ahead (it.front: { ahead, top })
    lean(n, it, w) { surfaceHands(n, it, w, P.lean, true); },
    table(n, it, w) { surfaceHands(n, it, w, P.desk, true); },
    lap(n, it, w) {
      const b = n.bones;
      weighted(n, ARMS, w, () => {
        for (const [a, fa, h, u, l, s] of [[b.la, b.lfa, b.lh, b.lu, b.ll, -1], [b.ra, b.rfa, b.rh, b.ru, b.rl, 1]]) {
          wp(u, v1); wp(l, v2); hp.lerpVectors(v1, v2, P.hands.lap).addScaledVector(UP, 0.06 * it.sc).addScaledVector(R, -s * 0.02);
          ik(a, fa, h, hp.clone(), dir.copy(R).multiplyScalar(s * 0.6).addScaledVector(F, -0.8).clone());
        }
      });
    },
    drink(n, it, w, t) {
      const b = n.bones, k = cycle(it.seed, t, C.rhythm.drink);
      wp(b.head, v1); const [wd, ws, wf] = P.mouth.wrist;
      const mouth = v1.clone().addScaledVector(F, (P.mouth.fwd + wf) * it.sc).addScaledVector(UP, (P.mouth.up - wd) * it.sc).addScaledVector(R, ws * it.sc);
      wp(b.rh, v2); const rest = it.seated ? null : v2.clone();
      weighted(n, ['ra', 'rfa', 'rh'], w, () => {
        const from = rest ?? restPoint(n, it, 1);
        ik(b.ra, b.rfa, b.rh, from.lerp(mouth, k), dir.copy(R).multiplyScalar(0.5).addScaledVector(DOWN, 1).addScaledVector(F, -0.2).normalize().clone());
      });
      n.cupTilt = k;
    },
    pray(n, it, w) {
      const b = n.bones; wp(b.chest, v1);
      const c = v1.clone().addScaledVector(F, P.hands.chest * it.sc).addScaledVector(UP, 0.04 * it.sc);
      weighted(n, ARMS, w, () => {
        ik(b.la, b.lfa, b.lh, c.clone().addScaledVector(R, -0.025 * it.sc), dir.copy(R).multiplyScalar(-1).addScaledVector(DOWN, 1).normalize().clone());
        ik(b.ra, b.rfa, b.rh, c.clone().addScaledVector(R, 0.025 * it.sc), dir.copy(R).addScaledVector(DOWN, 1).normalize().clone());
      });
    },
    write(n, it, w, t) {
      const b = n.bones, s = surface(it, P.desk); if (!s) return;
      weighted(n, SPINE, w, () => turn(b.chest, PITCH, -P.desk.bow));
      const [ax, az] = P.write, dx = wave(it.seed, t, C.rhythm.write) * ax, dz = wave(it.seed, t * 0.23, C.rhythm.write, 1) * az;
      weighted(n, ARMS, w, () => {
        ik(b.la, b.lfa, b.lh, within(n, it, s.clone().addScaledVector(R, -0.2 * it.sc)), dir.copy(R).multiplyScalar(-1).addScaledVector(F, -0.5).normalize().clone());
        ik(b.ra, b.rfa, b.rh, within(n, it, s.clone().addScaledVector(R, (0.1 + dx) * it.sc).addScaledVector(F, dz * it.sc).addScaledVector(UP, 0.03 * it.sc)), dir.copy(R).addScaledVector(F, -0.5).normalize().clone());
      });
    },
    wipe(n, it, w, t) {
      const b = n.bones, s = surface(it, P.lean); if (!s) return;
      const a = (t / C.rhythm.wipe[0] + it.seed * 0.13) * Math.PI * 2, [rx, rz] = P.wipe;
      weighted(n, SPINE, w, () => turn(b.chest, PITCH, -P.lean.bow * 0.5));
      weighted(n, ARMS, w, () => {
        ik(b.la, b.lfa, b.lh, s.clone().addScaledVector(R, -0.24 * it.sc), dir.copy(R).multiplyScalar(-1).addScaledVector(DOWN, 0.6).normalize().clone());
        ik(b.ra, b.rfa, b.rh, s.clone().addScaledVector(R, (0.16 + Math.cos(a) * rx) * it.sc).addScaledVector(F, Math.sin(a) * rz * it.sc).addScaledVector(UP, 0.02 * it.sc), dir.copy(R).addScaledVector(DOWN, 0.6).normalize().clone());
      });
    },
    stir(n, it, w, t) {
      const b = n.bones, s = surface(it, P.lean); if (!s) return;
      const a = (t / C.rhythm.stir[0] + it.seed * 0.17) * Math.PI * 2, r = P.stir;
      within(n, it, s); n.potAt = s.clone().addScaledVector(R, 0.1 * it.sc);
      weighted(n, ARMS, w, () => {
        ik(b.la, b.lfa, b.lh, s.clone().addScaledVector(R, -0.22 * it.sc).addScaledVector(UP, 0.06 * it.sc), dir.copy(R).multiplyScalar(-1).addScaledVector(DOWN, 0.7).normalize().clone());
        ik(b.ra, b.rfa, b.rh, s.clone().addScaledVector(R, (0.1 + Math.cos(a) * r) * it.sc).addScaledVector(F, Math.sin(a) * r * it.sc).addScaledVector(UP, 0.12 * it.sc), dir.copy(R).addScaledVector(DOWN, 0.7).normalize().clone());
      });
    },
    bench(n, it, w, t) {
      const b = n.bones, s = surface(it, P.lean); if (!s) return;
      const up = Math.max(0, wave(it.seed, t, C.rhythm.bench)) * P.bench;
      weighted(n, SPINE, w, () => turn(b.chest, PITCH, -P.lean.bow * 0.6));
      weighted(n, ARMS, w, () => {
        ik(b.la, b.lfa, b.lh, s.clone().addScaledVector(R, -0.18 * it.sc).addScaledVector(UP, 0.03 * it.sc), dir.copy(R).multiplyScalar(-1).addScaledVector(DOWN, 0.6).normalize().clone());
        ik(b.ra, b.rfa, b.rh, s.clone().addScaledVector(R, 0.15 * it.sc).addScaledVector(UP, (0.04 + up) * it.sc), dir.copy(R).addScaledVector(DOWN, 0.6).normalize().clone());
      });
    },
    carry(n, it, w) {
      const b = n.bones, [fw, , half] = P.hands.carry;
      const c = n.root.position.clone().addScaledVector(F, fw * it.sc).addScaledVector(UP, P.hands.waist * it.sc);
      weighted(n, ARMS, w, () => {
        ik(b.la, b.lfa, b.lh, c.clone().addScaledVector(R, -half * it.sc), dir.copy(R).multiplyScalar(-1).addScaledVector(DOWN, 1).normalize().clone());
        ik(b.ra, b.rfa, b.rh, c.clone().addScaledVector(R, half * it.sc), dir.copy(R).addScaledVector(DOWN, 1).normalize().clone());
      });
      n.carryAt = c;
    },
    sweep(n, it, w, t) {
      const b = n.bones, S = P.sweep; wp(b.chest, v1);
      const top = v1.clone().addScaledVector(F, 0.2 * it.sc).addScaledVector(R, -0.12 * it.sc).addScaledVector(DOWN, 0.08 * it.sc);
      const foot = n.root.position.clone().addScaledVector(F, S.reach * it.sc).addScaledVector(R, wave(it.seed, t, C.rhythm.sweep) * S.swing * it.sc);
      foot.y = it.y + 0.06;
      const low = top.clone().lerp(foot, 0.36);
      weighted(n, SPINE, w, () => turn(b.chest, PITCH, -0.12));
      weighted(n, ARMS, w, () => {
        ik(b.la, b.lfa, b.lh, top, dir.copy(R).multiplyScalar(-1).addScaledVector(DOWN, 0.5).normalize().clone());
        ik(b.ra, b.rfa, b.rh, low, dir.copy(R).addScaledVector(F, -0.4).normalize().clone());
      });
      n.broom = { top, foot };
    },
    browse(n, it, w, t) {
      const b = n.bones, k = cycle(it.seed, t, C.rhythm.browse); if (k <= 0) return;
      wp(b.chest, v1); const c = v1.clone().addScaledVector(F, 0.48 * it.sc).addScaledVector(R, 0.12 * it.sc).addScaledVector(DOWN, 0.1 * it.sc);
      weighted(n, ['ra', 'rfa', 'rh'], w * k, () => ik(b.ra, b.rfa, b.rh, c, dir.copy(R).addScaledVector(DOWN, 1).normalize().clone()));
    },
    give(n, it, w) {
      const b = n.bones; wp(b.chest, v1);
      const c = v1.clone().addScaledVector(F, P.hands.give * it.sc).addScaledVector(R, 0.08 * it.sc).addScaledVector(DOWN, 0.12 * it.sc);
      weighted(n, ['ra', 'rfa', 'rh'], w, () => ik(b.ra, b.rfa, b.rh, c, dir.copy(R).addScaledVector(DOWN, 1).normalize().clone()));
    },
    lift(n, it, w) { // a hand slipping toward the other's coat pocket, low and to the side
      const b = n.bones, c = n.root.position.clone().addScaledVector(F, 0.62 * it.sc).addScaledVector(R, 0.22 * it.sc).addScaledVector(UP, 0.92 * it.sc);
      weighted(n, ['ra', 'rfa', 'rh'], w, () => ik(b.ra, b.rfa, b.rh, c, dir.copy(R).addScaledVector(UP, 0.3).normalize().clone()));
    },
    guard(n, it, w, t) {
      const b = n.bones; wp(b.head, v1); const bob = wave(it.seed, t, [0.7]) * 0.02;
      const c = v1.clone().addScaledVector(F, P.hands.guard * it.sc).addScaledVector(DOWN, (0.1 + bob) * it.sc);
      weighted(n, ARMS, w, () => {
        ik(b.la, b.lfa, b.lh, c.clone().addScaledVector(R, -0.1 * it.sc).addScaledVector(F, 0.05 * it.sc), dir.copy(R).multiplyScalar(-1).addScaledVector(DOWN, 1).normalize().clone());
        ik(b.ra, b.rfa, b.rh, c.clone().addScaledVector(R, 0.12 * it.sc).addScaledVector(DOWN, 0.04 * it.sc), dir.copy(R).addScaledVector(DOWN, 1).normalize().clone());
      });
    },
    point(n, it, w, t) {
      const k = cycle(it.seed, t, C.rhythm.point); if (k <= 0) return;
      const b = n.bones; wp(b.chest, v1); const c = v1.clone().addScaledVector(F, P.hands.point * it.sc).addScaledVector(UP, 0.12 * it.sc).addScaledVector(R, 0.1 * it.sc);
      weighted(n, ['ra', 'rfa', 'rh'], w * k, () => ik(b.ra, b.rfa, b.rh, c, dir.copy(R).addScaledVector(DOWN, 1).normalize().clone()));
    },
    hand_talk(n, it, w, t) {
      const k = cycle(it.seed, t, C.rhythm.hand_talk); if (k <= 0) return;
      const b = n.bones; wp(b.chest, v1); const c = v1.clone().addScaledVector(F, 0.3 * it.sc).addScaledVector(DOWN, 0.14 * it.sc).addScaledVector(R, 0.16 * it.sc);
      weighted(n, ['ra', 'rfa', 'rh'], w * k, () => ik(b.ra, b.rfa, b.rh, c, dir.copy(R).addScaledVector(DOWN, 1).normalize().clone()));
    },
  };
  /** The point on the furniture ahead where hands go (it.front: { ahead, top } from the spot or seat), or null. */
  function surface(it, S) {
    const f = it.front; if (!f || !Number.isFinite(f.ahead) || f.ahead > (S.far ?? 0.9)) return null;
    const ox = it.sx ?? it.x, oz = it.sz ?? it.z; // the seat or spot the surface was measured from
    return new THREE.Vector3(ox + F.x * (f.ahead + S.reach), it.y + f.top + 0.03, oz + F.z * (f.ahead + S.reach));
  }
  function restPoint(n, it, side) { // where a resting hand goes: on the table ahead, else on the thigh
    const s = surface(it, P.desk); if (s) return within(n, it, s.addScaledVector(R, side * P.desk.apart * it.sc));
    const b = n.bones; wp(side > 0 ? b.ru : b.lu, v1); wp(side > 0 ? b.rl : b.ll, v2); return v1.clone().lerp(v2, P.hands.lap).addScaledVector(UP, 0.06 * it.sc);
  }
  /** Pull a hand target back toward the body when it's further ahead of the shoulders than P.reach. */
  function within(n, it, p) {
    const b = n.bones; wp(b.la, v1); wp(b.ra, v2); v1.add(v2).multiplyScalar(0.5);
    const ahead = (p.x - v1.x) * F.x + (p.z - v1.z) * F.z, max = P.reach * it.sc;
    if (ahead > max) p.addScaledVector(F, max - ahead);
    return p;
  }
  function surfaceHands(n, it, w, S, bow) {
    const b = n.bones, s = surface(it, S);
    if (!s) { if (S === P.desk && it.sit != null) L.lap(n, it, w); return; } // nothing to rest on: hands in the lap
    if (bow) weighted(n, SPINE, w, () => turn(b.chest, PITCH, -S.bow));
    weighted(n, ARMS, w, () => {
      ik(b.la, b.lfa, b.lh, within(n, it, s.clone().addScaledVector(R, -S.apart * it.sc)), dir.copy(R).multiplyScalar(-0.7).addScaledVector(DOWN, 0.6).addScaledVector(F, -0.3).normalize().clone());
      ik(b.ra, b.rfa, b.rh, within(n, it, s.clone().addScaledVector(R, S.apart * it.sc)), dir.copy(R).multiplyScalar(0.7).addScaledVector(DOWN, 0.6).addScaledVector(F, -0.3).normalize().clone());
    });
  }

  // ---------- the head: toward a point (it.lookAt), down at the work, or away
  function look(n, it, w, mode) {
    const b = n.bones, LK = C.look; let yaw = 0, pitch = 0;
    if (mode === 'down') pitch = -LK.down;
    else if (mode === 'away') yaw = LK.away * (it.seed % 2 ? 1 : -1);
    else if (it.lookAt) { wp(b.head, v1); const a = lookAngles(v1, it.heading, it.lookAt, C); if (!a) return; yaw = a.yaw; pitch = a.pitch; }
    else return;
    weighted(n, HEAD, w, () => {
      const nb = b.neck ?? b.head;
      turn(nb, UP, yaw * LK.neck);
      turn(b.head, UP, yaw * (1 - LK.neck));
      const ax = PITCH.clone().applyAxisAngle(UP, yaw);
      turn(b.neck1 ?? nb, ax, pitch * LK.neck); // the pitch shared down the neck, so the head doesn't hinge at the skull
      turn(b.head, ax, pitch * (1 - LK.neck));
    });
  }

  // ---------- props in the hands
  // this crowd's props are the shared ones plus any extend() adds
  const PROPS = { ...SHARED_PROPS };
  function prop(n, name, on) {
    n.props ??= {};
    let m = n.props[name];
    if (!m && on) {
      const [g, mat] = PROPS[name]; m = new THREE.Mesh(g, mat); m.castShadow = true; m.userData.prop = 1; parent.add(m); n.props[name] = m;
      if (name === 'broom') { const [bg, bm] = PROPS.bristles; m.bristles = new THREE.Mesh(bg, bm); m.bristles.castShadow = true; parent.add(m.bristles); }
      if (name === 'pan') { const [pg, pm] = PROPS.pot; m.bristles = new THREE.Mesh(pg, pm); m.bristles.castShadow = true; parent.add(m.bristles); } // the pot on the stove under the ladle
    }
    if (m) { m.visible = !!on; if (m.bristles) m.bristles.visible = !!on; }
    return on ? m : null;
  }
  function placeProps(n, it, want) {
    for (const k of Object.keys(PROPS)) if (k !== 'bristles' && k !== 'pot' && k !== want) prop(n, k, false);
    if (!want) return;
    const m = prop(n, want, true), b = n.bones; m.scale.setScalar(it.sc);
    if (want === 'crate') { m.position.copy(n.carryAt ?? wp(b.rh, v1)); m.position.addScaledVector(UP, 0.04 * it.sc); m.rotation.set(0, it.heading, 0); return; }
    if (want === 'broom') {
      const { top, foot } = n.broom ?? {}; if (!top) { m.visible = false; m.bristles.visible = false; return; }
      const d = foot.clone().sub(top), len = d.length() + 0.2;
      m.position.copy(top).addScaledVector(d.normalize(), len / 2 - 0.1); m.quaternion.setFromUnitVectors(UP, d.clone().negate()); m.scale.set(it.sc, len, it.sc);
      m.bristles.position.copy(foot).addScaledVector(UP, 0.02); m.bristles.rotation.set(0, it.heading, 0); m.bristles.scale.setScalar(it.sc); return;
    }
    const [, , off, place] = PROPS[want]; if (place) { place(m, n, it, kit); return; } // a prop may place itself
    wp(b.rh, v1);
    if (b.rfi) { wp(b.rfi, v2); v1.lerp(v2, 0.6); }
    m.position.copy(v1).addScaledVector(F, off[2] * it.sc).addScaledVector(UP, off[1] * it.sc).addScaledVector(R, off[0] * it.sc);
    m.rotation.set(0, it.heading, 0);
    if (want === 'cup') m.rotateOnWorldAxis(PITCH, -(n.cupTilt ?? 0) * 0.9);
    if (want === 'pan') { if (n.potAt) { m.bristles.position.copy(n.potAt).addScaledVector(UP, 0.04 * it.sc); m.bristles.scale.setScalar(it.sc); } else m.bristles.visible = false; }
  }

  // a game's own layers, written with the same tools
  kit = { aim, turn, ik, weighted, wp, surface, within, restPoint, F, R, PITCH, UP, DOWN, LEGS, ARMS, SPINE, HEAD, L, P, C };
  if (extend) { const x = extend(kit) || {}; Object.assign(L, x.layers || {}); Object.assign(PROPS, x.props || {}); }

  const off = new THREE.Vector3();
  return {
    /** The behaviour for an item (body_map.bodyFor of its ctx). */
    behaviour: (it) => bodyFor(it.ctx ?? {}, C),
    /**
     * After the clip has played this frame: ease the layers toward what it.body asks and apply them. n: the rigged
     * person ({ root, mixer, ... }); it: the draw item ({ x, y, z, heading, sc, sit, legs, front, bed, lookAt, seed }).
     * dt: street seconds; t: the street clock (s).
     */
    apply(n, it, body, dt, t) {
      if (!bonesOf(n)) return;
      // the mixer only writes a bone when the clip moves it, so keep the clip's own pose: restore() puts it back next frame
      const list = n.boneList ??= Object.values(n.bones).filter(Boolean);
      n.clipPose ??= list.map(() => new THREE.Quaternion());
      list.forEach((x, i) => n.clipPose[i].copy(x.quaternion));
      // a short hop (onto a seat, to a kneeler) slides over the blend time rather than jumping
      if (n.last && !it.moving) { off.set(n.last.x - it.x, 0, n.last.z - it.z); const d = off.length(); if (d > 1e-3 && d < P.near) n.slide = (n.slide ?? new THREE.Vector3()).copy(off); }
      if (n.slide) { n.root.position.add(n.slide); n.slide.multiplyScalar(Math.max(0, 1 - dt / C.blend)); if (n.slide.lengthSq() < 1e-6) n.slide = null; }
      n.last = { x: it.x, z: it.z };
      n.lw ??= new Map();
      const want = body.layers.filter((l) => (l !== 'sit' || it.sit != null) && (l !== 'lie' || it.bed));
      const lookMode = ['player', 'partner', 'ahead'].includes(body.look) ? (it.lookAt ? 'at' : null) : body.look ?? null;
      if (lookMode) want.push('look');
      blend(n.lw, want, dt, C);
      n.root.quaternion.setFromEuler(new THREE.Euler(0, it.heading, 0));
      n.root.updateMatrixWorld(true);
      frame(n, it);
      n.carryAt = null; n.broom = null; n.cupTilt = 0; n.potAt = null;
      if (it.gait > 0.01 && it.sit == null && !it.bed) gait(n, it, Math.min(1, it.gait)); // under every other layer
      const order = ['lie', 'sit', 'kneel', ...Object.keys(L).filter((k) => !['lie', 'sit', 'kneel'].includes(k))];
      for (const l of order) { const w = n.lw.get(l); if (w > 0 && L[l]) L[l](n, it, ease(w), t); }
      const lw = n.lw.get('look'); if (lw > 0) look(n, it, ease(lw), lookMode ?? n.lastLook); if (lookMode) n.lastLook = lookMode;
      const pw = body.prop && ease(n.lw.get(body.layers[body.layers.length - 1]) ?? 0) > 0.5 ? body.prop : null;
      placeProps(n, it, pw);
    },
    /** Before the mixer runs: put back the clip's pose under last frame's layers (call every frame, before mixer.update). */
    restore(n) { if (n?.clipPose) n.boneList.forEach((x, i) => x.quaternion.copy(n.clipPose[i])); },
    /** Hide a person's props (they're not drawn rigged this frame). */
    hide(n) { if (n?.props) for (const m of Object.values(n.props)) { m.visible = false; if (m.bristles) m.bristles.visible = false; } },
    weights: (n) => n.lw ?? new Map(),
    layers: Object.keys(L).concat('look'),
  };
}
