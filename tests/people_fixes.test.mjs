// Fixes from a game that wears these people (Neighborhood): shaped clones own their inverse binds, a held body layer
// does not flicker, a game can extend the body layers, and a failed load is tried again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import './_town_models.mjs'; // the stub canvas the character modules need in node
import { blend } from '../web/body_map.js';
import { createBodies } from '../web/body_pose.js';
const { ownInverses, keep } = await import('../web/character/build.js');

function rig() {
  const a = new THREE.Bone(), b = new THREE.Bone(); b.position.y = 1; a.add(b);
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, 1, 0, 1, 0, 0], 3));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute([0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0], 4));
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], 4));
  const m = new THREE.SkinnedMesh(g, new THREE.MeshBasicMaterial()), root = new THREE.Group(); root.add(a, m); root.updateMatrixWorld(true);
  m.bind(new THREE.Skeleton([a, b])); return root;
}
const skel = (r) => { let s = null; r.traverse((m) => { if (m.isSkinnedMesh) s = m.skeleton; }); return s; };

test('SkeletonUtils clones share inverse binds; ownInverses gives each its own, so shaping one leaves the rest', () => {
  const src = rig(), c1 = SkeletonUtils.clone(src), c2 = SkeletonUtils.clone(src);
  assert.equal(skel(c1).boneInverses[1], skel(c2).boneInverses[1], 'the bug: one Matrix4 behind both clones');
  ownInverses(c1);
  assert.notEqual(skel(c1).boneInverses[1], skel(c2).boneInverses[1]);
  skel(c1).boneInverses[1].makeTranslation(0, -2, 0);
  assert.equal(skel(c2).boneInverses[1].elements[13], skel(src).boneInverses[1].elements[13], 'the other clone is untouched');
});

test('a layer held at full weight stays there (it used to drop by a step every other frame)', () => {
  const w = new Map(); const seen = [];
  for (let i = 0; i < 40; i++) { blend(w, ['sit'], 1 / 30); seen.push(w.get('sit')); }
  assert.deepEqual(seen.slice(-10), Array(10).fill(1));
  blend(w, [], 1 / 30); assert.ok(w.get('sit') < 1);
});

test('createBodies(parent, C, P, extend): a game adds a layer and a prop with the same tools', () => {
  let kit = null;
  const bodies = createBodies(new THREE.Group(), undefined, undefined, (k) => { kit = k; return { layers: { shrug: () => {} }, props: { mug: [new THREE.BoxGeometry(0.1, 0.1, 0.1), new THREE.MeshBasicMaterial(), null] } }; });
  assert.ok(bodies && kit, 'extend is called once, with the kit');
  for (const k of ['aim', 'turn', 'ik', 'weighted', 'L']) assert.ok(k in kit, k);
  assert.equal(typeof kit.L.shrug, 'function');
  assert.ok(createBodies(new THREE.Group()), 'and without extend nothing changes');
});

test('keep(): a load that fails is forgotten (the next call tries again); one that works is kept', async () => {
  const m = new Map(); let n = 0;
  await assert.rejects(keep(m, 'a', () => { n++; return Promise.reject(new Error('404')); }));
  await Promise.resolve(); assert.equal(m.has('a'), false);
  assert.equal(await keep(m, 'a', () => { n++; return Promise.resolve(7); }), 7); assert.equal(n, 2);
  assert.equal(await keep(m, 'a', () => { n++; return Promise.resolve(8); }), 7); assert.equal(n, 2);
});
