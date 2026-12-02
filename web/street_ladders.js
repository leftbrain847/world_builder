// Ladders in 3D: iron fire escapes up the tenements' side walls, the ironworks' wall ladder and roof catwalk, and the
// rail yard's water tower (web/town_ladders.js places them). Plus the climb pose: arms reach hand over hand and the
// knees lift in turn, from the engine's climbPhase (vendor/3d_engine/ladders.js), over whatever clip is playing.
import * as THREE from 'three';
import { bake } from './street_vehicles.js';
import { LADDERS } from './town_ladders.js';

export const LADDER_ART = {
  width: 0.5, rung: 0.3, rail: 0.025, offWall: 0.12, // m: the ladder's width, rung spacing, rail radius, gap to the wall
  over: 1.0, // m the rails rise over the roof (a handhold to step off)
  balcony: { depth: 1.1, width: 2.4, every: 3.4, first: 3.8 }, // fire escape landings: m out from the wall, wide, apart, first one up
  railH: 1.0, // m: railing height on landings, the catwalk and the tank's roof
  pose: { reach: 0.55, lift: 0.5, knee: 0.9 }, // climbing: how far the hands alternate (share of up), knee lift (rad) and bend
};

const std = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.55, ...o });

/** A ladder's mesh: two rails and rungs from y0 to y1, in a group whose +z faces the wall. */
function ladderMesh(mat, y0, y1, A = LADDER_ART) {
  const g = new THREE.Group(), h = y1 - y0;
  for (const s of [-1, 1]) { const r = new THREE.Mesh(new THREE.CylinderGeometry(A.rail, A.rail, h, 6), mat); r.position.set(s * A.width / 2, y0 + h / 2, 0); g.add(r); }
  for (let y = y0 + A.rung; y < y1 - A.over + 0.05; y += A.rung) { const r = new THREE.Mesh(new THREE.CylinderGeometry(A.rail * 0.7, A.rail * 0.7, A.width, 5), mat); r.rotation.z = Math.PI / 2; r.position.set(0, y, 0); g.add(r); }
  return g;
}
function railing(g, mat, x0, x1, z0, z1, y, A = LADDER_ART) { // a rail round a rect's outer edges (open where noted by the caller)
  const add = (geo, x, yy, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, yy, z); g.add(m); };
  const w = x1 - x0, d = z1 - z0;
  for (const z of [z0, z1]) add(new THREE.BoxGeometry(w, 0.04, 0.04), (x0 + x1) / 2, y + A.railH, z);
  for (const x of [x0, x1]) add(new THREE.BoxGeometry(0.04, 0.04, d), x, y + A.railH, (z0 + z1) / 2);
  for (const [x, z] of [[x0, z0], [x1, z0], [x0, z1], [x1, z1]]) add(new THREE.BoxGeometry(0.04, A.railH, 0.04), x, y + A.railH / 2, z);
}

/**
 * Build every ladder and what it leads to into parent. L: town_ladders.placeLadders(plan). Returns { group, items
 * (pick columns: one per ladder, foot to top), dispose() }.
 */
export function buildLadders(parent, L, M, A = LADDER_ART) {
  const group = new THREE.Group(); parent.add(group);
  const iron = std(0x23211f, { metalness: 0.5, roughness: 0.45 }), grate = std(0x2c2a27, { metalness: 0.4, roughness: 0.6 });
  const planks = M.wood3 ?? std(0x6b4a2a), staves = M.wood2 ?? std(0x7a5a3a), hoop = std(0x1e1e1e, { metalness: 0.6, roughness: 0.4 });
  const items = [];
  for (const l of L.ladders) {
    const g = new THREE.Group(), fx = Math.sin(l.facing), fz = Math.cos(l.facing), wallAt = LADDERS.footOff - A.offWall;
    g.position.set(l.x + fx * wallAt, 0, l.z + fz * wallAt); g.rotation.y = l.facing; // local +z: into the wall
    g.add(ladderMesh(iron, l.base, l.top + A.over, A));
    if (l.what === 'fire') { // landings at each floor, with railings, the ladder through them
      const B = A.balcony;
      for (let y = l.base + B.first; y < l.top - 1.5; y += B.every) {
        const p = new THREE.Mesh(new THREE.BoxGeometry(B.width, 0.05, B.depth), grate); p.position.set(0, y, A.offWall - B.depth / 2 + 0.05); g.add(p);
        railing(g, iron, -B.width / 2, B.width / 2, A.offWall - B.depth, A.offWall, y, A);
      }
    }
    if (l.what === 'works') { // the catwalk over the roof teeth: planks on posts, a rail along its outer side
      const b = l.topBounds, c = new THREE.Group(), w = b.maxX - b.minX, d = b.maxZ - b.minZ;
      const deck = new THREE.Mesh(new THREE.BoxGeometry(w, 0.06, d), planks); deck.position.set((b.minX + b.maxX) / 2, b.y - 0.03, (b.minZ + b.maxZ) / 2); c.add(deck);
      const long = d > w, n = Math.ceil((long ? d : w) / 2.5);
      for (let i = 0; i <= n; i++) for (const s of [0, 1]) {
        const t = i / n, x = long ? (s ? b.maxX : b.minX) : b.minX + w * t, z = long ? b.minZ + d * t : (s ? b.maxZ : b.minZ);
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.06, LADDERS.works.peak + 0.1, 0.06), iron); post.position.set(x, b.y - (LADDERS.works.peak + 0.1) / 2, z); c.add(post);
      }
      railing(c, iron, b.minX, b.maxX, b.minZ, b.maxZ, b.y, A);
      group.add(c);
    }
    group.add(g);
    items.push({ x: l.x + fx * 0.3, y: l.base, z: l.z + fz * 0.3, halfWidth: 0.5, height: l.top - l.base + 1, ladder: l });
  }
  if (L.tower) { // legs, braces, a staved tank with iron hoops and a flat railed roof
    const T = L.tower, g = new THREE.Group(); g.position.set(T.x, 0, T.z);
    const legAt = T.r * 0.8;
    for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) { const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.18, T.legs, 8), planks); leg.position.set(sx * legAt, T.legs / 2, sz * legAt); g.add(leg); }
    for (const y of [T.legs * 0.35, T.legs * 0.7]) for (const [a, b] of [[[1, 1], [1, -1]], [[-1, 1], [-1, -1]], [[1, 1], [-1, 1]], [[1, -1], [-1, -1]]]) {
      const br = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, legAt * 2), planks); br.position.set((a[0] + b[0]) / 2 * legAt, y, (a[1] + b[1]) / 2 * legAt); if (a[1] === b[1]) br.rotation.y = Math.PI / 2; g.add(br);
    }
    const floor = new THREE.Mesh(new THREE.CylinderGeometry(T.r + 0.3, T.r + 0.3, 0.12, 20), planks); floor.position.y = T.legs; g.add(floor);
    const tank = new THREE.Mesh(new THREE.CylinderGeometry(T.r, T.r * 1.04, T.tank, 24), staves); tank.position.y = T.legs + T.tank / 2; g.add(tank);
    for (let i = 1; i < 4; i++) { const h = new THREE.Mesh(new THREE.TorusGeometry(T.r * 1.02 + 0.01, 0.03, 4, 24), hoop); h.rotation.x = Math.PI / 2; h.position.y = T.legs + (T.tank * i) / 4; g.add(h); }
    const lid = new THREE.Mesh(new THREE.CylinderGeometry(T.r + 0.05, T.r + 0.05, 0.1, 24), planks); lid.position.y = T.top - 0.05; g.add(lid);
    const d = LADDERS.tower.deck + 0.15; railing(g, iron, -d, d, -d, d, T.top, A);
    group.add(g);
  }
  group.traverse((m) => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
  bake(group);
  return { group, items, dispose() { group.removeFromParent(); group.traverse((m) => { if (m.isMesh) m.geometry.dispose(); }); } };
}

// ---------------------------------------------------------------- the climb pose
const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), dir = new THREE.Vector3(), qa = new THREE.Quaternion(), qb = new THREE.Quaternion(), qc = new THREE.Quaternion();
function aim(bone, child, want) { // turn bone so its child lies along want (world space)
  bone.getWorldPosition(v1); child.getWorldPosition(v2); dir.subVectors(v2, v1).normalize();
  qa.setFromUnitVectors(dir, want); bone.getWorldQuaternion(qb); qb.premultiply(qa);
  bone.parent.getWorldQuaternion(qc); bone.quaternion.copy(qc.invert().multiply(qb)); bone.updateMatrixWorld(true);
}
const bonesOf = (root) => root.userData.climbBones ??= (() => {
  const f = (n) => { let b = null; root.traverse((o) => { if (!b && o.isBone && o.name === n) b = o; }); return b; };
  const b = { la: f('LeftArm'), lf: f('LeftForeArm'), lh: f('LeftHand'), ra: f('RightArm'), rf: f('RightForeArm'), rh: f('RightHand'), lu: f('LeftUpLeg'), ll: f('LeftLeg'), lt: f('LeftFoot'), ru: f('RightUpLeg'), rl: f('RightLeg'), rt: f('RightFoot') };
  return Object.values(b).every(Boolean) ? b : null;
})();

/**
 * Bend a rigged person into a climb (after its clip has played this frame). phase: climbPhase(agent) ({stage, rung}).
 * heading: the way they face (the wall). Hands reach up the rails in turn; the knee on the same side lifts.
 */
export function climbPose(root, phase, heading, A = LADDER_ART) {
  const b = bonesOf(root); if (!b || !phase) return;
  root.updateMatrixWorld(true);
  const P = A.pose, fwd = new THREE.Vector3(Math.sin(heading), 0, Math.cos(heading)), up = new THREE.Vector3(0, 1, 0);
  const t = phase.stage === 'climb' ? Math.sin(phase.rung * Math.PI * 2) : 0; // -1..1: which hand is higher
  for (const [arm, fore, hand, k] of [[b.la, b.lf, b.lh, t], [b.ra, b.rf, b.rh, -t]]) {
    const high = 0.5 + 0.5 * k * P.reach;
    aim(arm, fore, up.clone().multiplyScalar(0.55 + high * 0.4).addScaledVector(fwd, 0.55 - high * 0.25).normalize());
    aim(fore, hand, up.clone().multiplyScalar(0.7 + high * 0.3).addScaledVector(fwd, 0.35).normalize());
  }
  for (const [thigh, shin, foot, k] of [[b.lu, b.ll, b.lt, -t], [b.ru, b.rl, b.rt, t]]) {
    const lift = Math.max(0, k) * P.lift;
    aim(thigh, shin, up.clone().multiplyScalar(-Math.cos(lift)).addScaledVector(fwd, Math.sin(lift) + 0.08).normalize());
    aim(shin, foot, up.clone().multiplyScalar(-1).addScaledVector(fwd, -Math.sin(lift * P.knee) * 0.6).normalize());
  }
}
