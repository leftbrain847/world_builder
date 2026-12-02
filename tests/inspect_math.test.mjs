// The character inspector's measures (web/inspect/inspect_math.js): knee bend, foot yaw, centreline, flags, islands.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { legRead, readLegs, scanFlags, nextFlag, angleDiff, splitIslands, INSPECT } from '../web/inspect/inspect_math.js';

// a standing person facing +z, left hip on +x
const stand = (o = {}) => ({
  hips: [0, 0.95, 0], lu: [0.09, 0.9, 0], ll: [0.09, 0.5, 0], lf: [0.09, 0.08, 0], lt: [0.09, 0.02, 0.14],
  ru: [-0.09, 0.9, 0], rl: [-0.09, 0.5, 0], rf: [-0.09, 0.08, 0], rt: [-0.09, 0.02, 0.14], ...o,
});

test('a straight leg reads 0 degrees of knee bend; a right angle reads 90', () => {
  assert.equal(legRead([0, 1, 0], [0, 0.5, 0], [0, 0, 0], [0, 0, 0.1], 1).knee, 0);
  assert.equal(legRead([0, 1, 0], [0, 0.5, 0], [0, 0.5, 0.5], [0, 0.5, 0.6], 1).knee, 90);
});

test('foot yaw is + for toes out on either side, and the centreline offset is + on the own side', () => {
  const r = readLegs(stand({ lt: [0.19, 0.02, 0.14], rt: [-0.19, 0.02, 0.14] }));
  assert.ok(r.L.yaw > 30 && r.R.yaw > 30, `toes out: ${r.L.yaw}, ${r.R.yaw}`);
  assert.ok(r.L.off > 0 && r.R.off > 0);
  assert.equal(r.cross, false);
  assert.equal(r.hip, 95);
});

test('foot yaw comes from the foot bone\'s side axis when given: a foot pointing down at toe-off reads steady', () => {
  // toe almost straight below the ankle and a little inward: the floor line says toes in by ~45 degrees; the side axis says straight
  const toeOff = stand({ lf: [0.09, 0.17, 0], lt: [0.088, 0.02, 0.002] });
  assert.ok(readLegs(toeOff).L.yaw < -30);
  assert.equal(readLegs({ ...toeOff, lfx: [1, -0.3, 0], rfx: [1, 0, 0] }).L.yaw, 0);
  assert.ok(readLegs({ ...stand(), lfx: [0.98, 0, -0.17], rfx: [1, 0, 0] }).L.yaw > 9, 'a side axis turned out reads toes out');
});

test('a foot past the middle is flagged as crossing, and the knee caving in reads negative', () => {
  const r = readLegs(stand({ ll: [0.02, 0.5, 0], lf: [-0.04, 0.08, 0], lt: [-0.06, 0.02, 0.14] }));
  assert.ok(r.L.off < 0);
  assert.equal(r.cross, true);
  const k = readLegs(stand({ ll: [0.03, 0.5, 0] }));
  assert.ok(k.L.kneeOut < -4, `knee in: ${k.L.kneeOut}`);
});

test('a shoe whose inner edge is past the middle is flagged apart from the foot', () => {
  const r = readLegs({ ...stand({ lf: [0.03, 0.08, 0], lt: [0.03, 0.02, 0.14] }), lshoe: -0.012, rshoe: 0.04 });
  assert.equal(r.cross, false);
  assert.equal(r.shoeCross, true);
  assert.equal(r.L.shoe, -1.2);
  assert.deepEqual(scanFlags([r, readLegs(stand())]).shoe, [0]);
});

test('the sides follow the hips: a person whose left is on -x reads the same', () => {
  const m = (J) => Object.fromEntries(Object.entries(J).map(([k, v]) => [k, [-v[0], v[1], v[2]]]));
  const a = readLegs(stand({ lt: [0.15, 0.02, 0.14] })), b = readLegs(m(stand({ lt: [0.15, 0.02, 0.14] })));
  assert.deepEqual([a.L.yaw, a.L.off, a.R.off], [b.L.yaw, b.L.off, b.R.off]);
});

test('flags: crossing frames, and a yaw jump between frames including across the loop', () => {
  const rd = (ly, cross = false) => ({ L: { yaw: ly }, R: { yaw: 5 }, cross });
  const f = scanFlags([rd(5), rd(6), rd(7, true), rd(25), rd(6)]);
  assert.deepEqual(f.cross, [2]);
  assert.deepEqual(f.jump.map((j) => j.f), [3, 4]);
  const w = scanFlags([rd(30), rd(10), rd(10)], { ...INSPECT, yawJump: 8 });
  assert.deepEqual(w.jump.map((j) => j.f), [0, 1], 'frame 0 is compared with the last frame: the loop wraps');
  assert.equal(nextFlag(f, 2, 5, 1), 3);
  assert.equal(nextFlag(f, 4, 5, 1), 2);
  assert.equal(nextFlag(f, 2, 5, -1), 4);
  assert.equal(nextFlag({ cross: [], jump: [] }, 0, 5, 1), null);
  assert.equal(angleDiff(170, -170), 20);
});

test('islands: a top piece and a bottom piece split at the cut, joined across seams', () => {
  // two quads: one at y 1.2 (vertices 0-3), one at y 0.5 (4-7); vertex 8 duplicates vertex 0's position (a UV seam)
  const ys = [1.2, 1.2, 1.3, 1.3, 0.5, 0.5, 0.6, 0.6, 1.2], keys = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'a'];
  const index = [0, 1, 2, 8, 2, 3, 4, 5, 6, 4, 6, 7];
  const [top, bottom] = splitIslands(index, 9, (v) => keys[v], (v) => ys[v], 0.95);
  assert.deepEqual(top, [0, 1, 2, 8, 2, 3]);
  assert.deepEqual(bottom, [4, 5, 6, 4, 6, 7]);
});
