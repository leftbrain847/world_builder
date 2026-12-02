// fitBody (web/street3d.js) sinks covered skin along its normal. Townsfolk meshes are quantized: positions are
// normalized Int16 in [-1, 1], and the soles sit at -1. Sinking a sole must clamp there, not wrap round to +1
// (which drew long spikes from each person's feet up past their head in the street views).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import './_town_models.mjs'; // the stub canvas street3d.js needs in node
const { fitBody } = await import('../web/street3d.js');

function person() {
  // three vertices: the edge of a sole at the bottom of the range (its normal leans out and a little up, as on the
  // real models), a hip, a crown
  const P = new Int16Array([0, -32767, 0, 0, 0, 0, 0, 32767, 0]), N = new Int16Array([-22900, 3300, -22900, 32767, 0, 0, 0, 32767, 0]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(P, 3, true));
  g.setAttribute('normal', new THREE.BufferAttribute(N, 3, true));
  g.setAttribute('skinIndex', new THREE.BufferAttribute(new Uint8Array(12), 4));
  g.setAttribute('skinWeight', new THREE.BufferAttribute(new Uint8Array([255, 0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0]), 4, true));
  g.setAttribute('_shrink', new THREE.BufferAttribute(new Uint8Array([255, 0, 0, 0, 255, 0, 0, 0, 0, 0, 0, 0]), 4, true));
  const bone = new THREE.Bone(), body = new THREE.SkinnedMesh(g, new THREE.MeshBasicMaterial());
  body.name = 'body'; body.userData = { shrink_channels: 'suit', shrink_scale: 0.04 }; body.scale.setScalar(0.9);
  const root = new THREE.Group(), suit = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial());
  suit.name = 'suit'; root.add(bone, body, suit); root.updateMatrixWorld(true); body.bind(new THREE.Skeleton([bone]));
  return { root, pos: g.attributes.position };
}

test('sinking a sole at the bottom of the quantized range clamps instead of wrapping to the top', () => {
  const { root, pos } = person();
  fitBody(root);
  assert.ok(pos.getY(0) >= -1 && pos.getY(0) <= -0.99, `the sole jumped to y ${pos.getY(0).toFixed(3)}`);
  assert.ok(pos.getX(0) > 0 && pos.getZ(0) > 0, 'the sole still sank inward');
  assert.ok(pos.getX(1) < 0 && pos.getX(1) > -0.1, 'the hip sank a little along its normal');
  assert.ok(Math.abs(pos.getY(2) - 1) < 1e-3, 'skin no garment covers stays put');
});
