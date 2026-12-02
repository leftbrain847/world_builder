// Character inspector, the measuring part. Pure (no three.js, no DOM), so node tests run it. A diagnostic tool:
// only the GitHub Pages (testing) build carries it (see web/inspect/inspector.js).
//
// Every measure is taken in the person's own frame: the root at the origin, facing +z, y up, metres. The centreline
// is the line of travel (x = 0 in that frame). `left` is +1 when the person's left hip is on +x, else -1.

/** Knobs for the inspector. Change them here, not inline. */
export const INSPECT = {
  fps: 30, // the mocap's frame rate: one step of the frame buttons
  yawJump: 8, // degrees: a foot that turns more than this between two frames is flagged (the "click back out")
  crossMargin: 0, // m: a foot this far past the centreline (toward the other side) counts as crossing
  speeds: [1, 0.5, 0.25, 0.125],
  poseSpan: 8, // s: how long the scrub bar runs for a body pose (its rhythm, a cup raised every few seconds)
  minorGrid: 0.1, majorGrid: 1, gridSize: 4, // m: the stage's floor grid (10 cm squares)
  camera: { dist: 3.1, lookY: 0.92, fov: 35, topY: 4.2, threeQuarter: [0.68, 0.38, 0.62], compareDist: 3.9 },
  colors: { bg: 0x9ea3a8, floor: 0xb9bdc1, minor: 0x8e9398, major: 0x5d6166, line: 0xf2b64e, left: 0x2ec5ff, right: 0xff4fa3, hips: 0xffe14d, knee: 0xff9b3d, foot: 0xff4d4d, xray: 0x33e0ff },
  xrayOpacity: 0.5,
  joint: 0.022, // m: radius of the joint markers on the skeleton overlay
  compareGap: 0.9, // m between the two people in Compare
  // the clothes a person may wear (mesh names as packed) and what they are; 'suit' is often a jacket and trousers in
  // one mesh, so the inspector splits it at its pieces (connected islands): above the hips or below them
  garments: { suit: 'Suit', shirt: 'Shirt / sweater', shoes: 'Shoes', hat: 'Hat', hair: 'Hair' },
  split: { suit: ['Jacket / top', 'Trousers / skirt'] },
  // stand-ins for the furniture a body pose reaches for (m): a seat, a table or counter ahead, a bed
  pose: { seat: 0.46, table: { ahead: 0.35, top: 0.74 }, counter: { ahead: 0.32, top: 0.98 }, bed: { top: 0.5, len: 2, w: 0.9 }, grip: { ahead: 0.38, up: 1.0, apart: 0.18 } },
};

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const deg = (r) => (r * 180) / Math.PI;
const r1 = (v) => Math.round(v * 10) / 10;

/** Which side of x the person's left is: +1 or -1, from the hip joints (lu: left up-leg, ru: right). */
export const leftSide = (J) => (J.lu[0] >= J.ru[0] ? 1 : -1);

/**
 * One leg. hip, knee, ankle, toe: [x, y, z] (m, the person's frame). side: +1 for the leg on +x, -1 for the one on -x.
 * knee: how far it bends (deg, 0 = straight). yaw: the foot's heading on the floor against the line of travel (deg,
 * + = toes out). off: the foot's middle from the centreline (cm, + = on its own side, - = past the middle).
 * kneeOut: the knee off the hip-ankle line, sideways (cm, + = out, - = in toward the other leg).
 */
export function legRead(hip, knee, ankle, toe, side) {
  const th = sub(knee, hip), sh = sub(ankle, knee);
  const c = dot(th, sh) / ((len(th) * len(sh)) || 1);
  const bend = deg(Math.acos(Math.max(-1, Math.min(1, c))));
  const fx = toe[0] - ankle[0], fz = toe[2] - ankle[2];
  const yaw = deg(Math.atan2(fx * side, fz));
  const mid = [(ankle[0] + toe[0]) / 2, (ankle[1] + toe[1]) / 2, (ankle[2] + toe[2]) / 2];
  // the knee against the straight line from hip to ankle, at the knee's height along it
  const ha = sub(ankle, hip), k = dot(sub(knee, hip), ha) / (dot(ha, ha) || 1);
  const onLine = [hip[0] + ha[0] * k, hip[1] + ha[1] * k, hip[2] + ha[2] * k];
  return { knee: r1(bend), yaw: r1(yaw), off: r1(mid[0] * side * 100), kneeOut: r1((knee[0] - onLine[0]) * side * 100), x: mid[0] };
}

/**
 * Both legs and the hips for one frame. J: { hips, lu, ll, lf, lt, ru, rl, rf, rt } (joint positions). Returns
 * { hip (cm above the floor), width (cm between the feet, sideways), L, R (legRead), cross (a foot past the centreline) }.
 */
export function readLegs(J, C = INSPECT) {
  const s = leftSide(J);
  const L = legRead(J.lu, J.ll, J.lf, J.lt ?? J.lf, s), R = legRead(J.ru, J.rl, J.rf, J.rt ?? J.rf, -s);
  const m = C.crossMargin * 100;
  return { hip: r1(J.hips[1] * 100), width: r1(Math.abs(L.x - R.x) * 100), L, R, cross: L.off < -m || R.off < -m };
}

/** The signed difference b - a between two angles in degrees, wrapped to (-180, 180]. */
export const angleDiff = (a, b) => { let d = (b - a) % 360; if (d > 180) d -= 360; if (d <= -180) d += 360; return d; };

/**
 * Flags over a looping clip: reads[i] is readLegs of frame i. cross: frames with a foot past the centreline.
 * jump: frames whose foot yaw changed more than C.yawJump from the frame before (frame 0 against the last one, as the
 * loop wraps), with the leg and the change. Returns { cross: [i], jump: [{ f, leg, d }] }.
 */
export function scanFlags(reads, C = INSPECT, loop = true) {
  const cross = [], jump = [];
  reads.forEach((r, i) => {
    if (r.cross) cross.push(i);
    const p = i ? reads[i - 1] : loop && reads.length > 1 ? reads[reads.length - 1] : null;
    if (!p) return;
    for (const leg of ['L', 'R']) { const d = angleDiff(p[leg].yaw, r[leg].yaw); if (Math.abs(d) > C.yawJump) jump.push({ f: i, leg, d: r1(d) }); }
  });
  return { cross, jump };
}

/** The flagged frame nearest after (dir +1) or before (dir -1) frame f, wrapping round; null when nothing is flagged. */
export function nextFlag(flags, f, n, dir) {
  const all = [...new Set([...flags.cross, ...flags.jump.map((j) => j.f)])].sort((a, b) => a - b);
  if (!all.length) return null;
  if (dir > 0) return all.find((x) => x > f) ?? all[0];
  return [...all].reverse().find((x) => x < f) ?? all[all.length - 1];
}

/**
 * Split a mesh's triangles into two parts at its pieces: index: the triangle list; key(v): a vertex's position key (so
 * vertices split at UV seams join); y(v): its height; cut: the height between the parts. A piece (connected island)
 * whose middle is above cut goes to part 0, else part 1. Returns [part0 indices, part1 indices].
 */
export function splitIslands(index, nVerts, key, y, cut) {
  const parent = new Int32Array(nVerts).map((_, i) => i);
  const find = (a) => { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; } return a; };
  const join = (a, b) => { a = find(a); b = find(b); if (a !== b) parent[a] = b; };
  const seen = new Map();
  for (let v = 0; v < nVerts; v++) { const k = key(v); const o = seen.get(k); if (o === undefined) seen.set(k, v); else join(v, o); }
  for (let i = 0; i < index.length; i += 3) { join(index[i], index[i + 1]); join(index[i], index[i + 2]); }
  const sum = new Map();
  for (let v = 0; v < nVerts; v++) { const r = find(v), s = sum.get(r) ?? [0, 0]; s[0] += y(v); s[1]++; sum.set(r, s); }
  const top = new Map([...sum].map(([r, s]) => [r, s[0] / s[1] > cut]));
  const a = [], b = [];
  for (let i = 0; i < index.length; i += 3) (top.get(find(index[i])) ? a : b).push(index[i], index[i + 1], index[i + 2]);
  return [a, b];
}
