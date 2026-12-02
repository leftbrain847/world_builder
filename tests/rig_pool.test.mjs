// The rigged-people pool (web/rig_pool.js) and the crowd that uses it (web/town.js createCrowd): walking past many
// people keeps the number of live rigs and cloned materials bounded, and a dropped rig frees what it holds.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createRigPool } from '../web/rig_pool.js';

globalThis.document ??= { createElement: () => ({ width: 1, height: 1, getContext: () => null, style: {} }) };
const { createCrowd, CROWD } = await import('../web/town.js');

function fakePool() {
  const log = { made: 0, dropped: [], assigned: [] };
  const pool = createRigPool({ make: (key) => ({ id: ++log.made, key }), assign: (r, owner) => log.assigned.push([r.id, owner]), drop: (r) => log.dropped.push(r.id) });
  return { pool, log };
}

test('pool: an owner keeps their rig across frames', () => {
  const { pool, log } = fakePool();
  pool.begin(); const a = pool.take('ann', 'm', 4);
  pool.begin(); assert.equal(pool.take('ann', 'm', 4), a);
  assert.equal(log.made, 1);
});

test('pool: never holds more than the limit once trimmed, and drops the least recently used', () => {
  const { pool, log } = fakePool();
  for (let f = 0; f < 50; f++) { pool.begin(); for (let k = 0; k < 3; k++) pool.take(`p${f * 3 + k}`, `m${(f + k) % 5}`, 5); pool.trim(5); assert.ok(pool.stats().live <= 5); }
  assert.ok(log.dropped.length > 0);
  // the most recent three are still pooled with their owners
  for (let k = 0; k < 3; k++) assert.ok(pool.of(`p${49 * 3 + k}`));
});

test('pool: a full pool hands an idle rig of the same model to someone new rather than building one', () => {
  const { pool, log } = fakePool();
  pool.begin(); const a = pool.take('ann', 'm', 1);
  pool.begin(); const b = pool.take('bob', 'm', 1);
  assert.equal(a, b); assert.equal(log.made, 1); assert.equal(pool.of('ann'), null); assert.equal(pool.of('bob'), a);
  assert.equal(pool.stats().reused, 1);
});

test('pool: rigs in use this frame are never handed over or dropped', () => {
  const { pool } = fakePool();
  pool.begin(); const a = pool.take('ann', 'm', 1), b = pool.take('bob', 'm', 1);
  assert.notEqual(a, b); pool.trim(1); assert.equal(pool.stats().live, 2);
});

// ---- the crowd, with a stand-in person model (a skinned body, a suit and a hat) and stand-in clips
function person() {
  const hips = new THREE.Bone(); hips.name = 'Hips'; const spine = new THREE.Bone(); spine.position.y = 0.5; hips.add(spine);
  const skel = new THREE.Skeleton([hips, spine]);
  const scene = new THREE.Group(); scene.add(hips);
  for (const name of ['body', 'suit', 'hat']) {
    const g = new THREE.BoxGeometry(0.4, 1.7, 0.3); g.translate(0, 0.85, 0);
    const n = g.attributes.position.count; g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Uint16Array(n * 4), 4)); g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(new Float32Array(n * 4).map((_, i) => (i % 4 ? 0 : 1)), 4));
    const m = new THREE.SkinnedMesh(g, new THREE.MeshStandardMaterial()); m.name = name; m.bind(skel); scene.add(m);
  }
  const clip = (name) => new THREE.AnimationClip(name, 1, [new THREE.QuaternionKeyframeTrack('Hips.quaternion', [0, 1], [0, 0, 0, 1, 0, 0, 0, 1])]);
  return { scene, animations: ['walk', 'idle', 'run', 'talk'].map(clip) };
}
async function crowdWith(models) {
  globalThis.fetch = async () => ({ json: async () => ({ people: models }) });
  const parent = new THREE.Group();
  const crowd = createCrowd(parent, { gl: { loadAsync: async () => person() }, base: './', alive: () => true });
  await new Promise((r) => setTimeout(r, 0));
  return { crowd, parent };
}

test('crowd: walking past 200 people keeps live rigs and cloned materials bounded', async () => {
  const { crowd, parent } = await crowdWith(['amos']);
  const beings = Array.from({ length: 200 }, (_, i) => ({ id: i + 1, name: 'Amos', age: 40 }));
  for (const b of beings) crowd.person(b);
  await new Promise((r) => setTimeout(r, 0));
  for (let i = 0; i < 20; i++) crowd.work(); // bake the far poses
  const near = 6, limit = near + CROWD.spare;
  let peak = 0;
  for (let f = 0; f < 60; f++) { // the camera moves along: each frame a different 10 are nearest
    const items = beings.slice((f * 3) % 190, (f * 3) % 190 + 10).map((b, k) => ({ b, x: k, y: 0, z: f, heading: 0, speed: 0, sc: 1 }));
    crowd.draw(items, near, 1 / 30, f * 33);
    const s = crowd.stats(); peak = Math.max(peak, s.live);
    assert.ok(s.live <= limit, `frame ${f}: ${s.live} rigs live (limit ${limit})`);
    assert.equal(s.materials, s.live * 2, 'two cloned materials (suit, hat) per live rig');
  }
  const s = crowd.stats();
  assert.equal(peak, limit); assert.ok(s.dropped + s.reused > 0, 'rigs were handed over or dropped');
  const rigged = parent.children.filter((c) => c.isGroup).length; // rigs in the scene; the rest are the instanced far poses
  assert.equal(rigged, s.live);
  crowd.dispose(); assert.equal(crowd.stats().live, 0); assert.equal(crowd.stats().materials, 0);
});


test('crowd: rigged people are frustum culled by a grown bounding sphere', async () => {
  const { crowd, parent } = await crowdWith(['amos']);
  const b = { id: 7, name: 'Amos', age: 40 }; crowd.person(b); await new Promise((r) => setTimeout(r, 0)); for (let i = 0; i < 20; i++) crowd.work();
  crowd.draw([{ b, x: 0, y: 0, z: 0, heading: 0, speed: 0, sc: 1 }], 1, 1 / 30, 0);
  const root = crowd.rootOf(7); assert.ok(root);
  let n = 0; root.traverse((m) => { if (!m.isSkinnedMesh) return; n++; assert.equal(m.frustumCulled, true); m.geometry.computeBoundingSphere(); assert.ok(m.boundingSphere.radius >= m.geometry.boundingSphere.radius * CROWD.cullGrow - 1e-6); });
  assert.equal(n, 3);
  crowd.dispose();
});
