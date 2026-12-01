/**
 * Turning a tap into "what did they mean": a person, a thing, or a spot on the ground.
 * Uses three.js maths only (no scene raycasts against skinned meshes, which are slow on phones).
 */
import * as THREE from 'three';

export const PICK = {
  person: { halfWidth: 0.32, height: 1.75 }, // a person is a column from feet to head this wide (m)
  maxDist: 60, // ignore anything further than this (m)
  slop: 10, // px of finger movement that still counts as a tap, not a drag
};

const va = new THREE.Vector3(), vb = new THREE.Vector3(), side = new THREE.Vector3();

/** Tap position in pixels relative to the canvas rect -> normalised device coordinates. */
export function toNdc(clientX, clientY, rect) {
  return { x: ((clientX - rect.left) / rect.width) * 2 - 1, y: -((clientY - rect.top) / rect.height) * 2 + 1 };
}

/**
 * The nearest column-shaped object under the tap. items: [{ x, y, z, halfWidth?, height?, ...anything }].
 * Returns the item or null.
 */
export function pickColumn(camera, items, ndc, cfg = PICK) {
  camera.updateMatrixWorld();
  side.setFromMatrixColumn(camera.matrixWorld, 0);
  let best = null, bestD = Infinity;
  for (const it of items) {
    va.set(it.x, it.y ?? 0, it.z); const dist = va.distanceTo(camera.position); if (dist > cfg.maxDist || dist >= bestD) continue;
    const hw = it.halfWidth ?? cfg.person.halfWidth, ht = it.height ?? cfg.person.height;
    vb.copy(va).addScaledVector(side, hw).project(camera); va.project(camera);
    if (va.z > 1) continue; // behind the camera
    const halfW = Math.abs(vb.x - va.x);
    vb.set(it.x, (it.y ?? 0) + ht, it.z).project(camera);
    if (Math.abs(ndc.x - va.x) <= halfW && ndc.y >= Math.min(va.y, vb.y) && ndc.y <= Math.max(va.y, vb.y)) { best = it; bestD = dist; }
  }
  return best;
}

const ray = new THREE.Raycaster(), plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), hit = new THREE.Vector3();
/** Where the tap meets the ground plane y = groundY, or null (tapped the sky). */
export function pickGround(camera, ndc, groundY = 0, cfg = PICK) {
  camera.updateMatrixWorld();
  ray.setFromCamera(new THREE.Vector2(ndc.x, ndc.y), camera);
  plane.constant = -groundY;
  if (!ray.ray.intersectPlane(plane, hit)) return null;
  if (hit.distanceTo(camera.position) > cfg.maxDist) return null;
  return { x: hit.x, y: groundY, z: hit.z };
}
