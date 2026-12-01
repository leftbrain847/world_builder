// Test helper: build every enclosed place's real model (web/town.js placeModel) in node, with a stub canvas for the
// sign textures and stand-in materials, and measure where its vertices really are in the world.
import * as THREE from 'three';
const ctx = new Proxy({}, { get: (t, k) => (k === 'measureText' ? () => ({ width: 10 }) : k === 'createLinearGradient' || k === 'createRadialGradient' || k === 'createPattern' ? () => ({ addColorStop() {} }) : k === 'getImageData' || k === 'createImageData' ? (...a) => ({ data: new Uint8ClampedArray(4 * (a[2] ?? 1) * (a[3] ?? 1)) }) : () => {}), set: () => true });
globalThis.document ??= { createElement: () => ({ width: 1, height: 1, getContext: () => ctx, style: {} }) };
const { placeModel, buildTown } = await import('../web/town.js');
const { rng } = await import('../web/street3d.js');

const mat = new THREE.MeshStandardMaterial({ map: new THREE.Texture(), normalMap: new THREE.Texture(), roughnessMap: new THREE.Texture() });
const M = new Proxy({}, { get: (t, k) => (k === 'curtains' || k === 'roofs' ? [mat, mat, mat] : mat) });

/** For each enclosed place: { key, pl (its plan entry), meshes: [[[x, y, z], ...] per mesh] }: the world vertices of its model */
export function townModels(world, plan) {
  const r = rng(1924), out = [];
  for (const pl of plan.places) {
    if (pl.open) continue;
    const p = world.places.find((q) => q.id === pl.id);
    const { obj } = placeModel(M, pl, p, p.name, r, plan.C.inset);
    obj.position.set(pl.facade.x, plan.C.road.curb, pl.facade.z); obj.rotation.y = pl.rot; obj.updateMatrixWorld(true);
    const meshes = [], v = new THREE.Vector3();
    obj.traverse((m) => { const a = m.geometry?.attributes?.position; if (!a) return; const pts = [];
      for (let i = 0; i < a.count; i++) { v.fromBufferAttribute(a, i).applyMatrix4(m.matrixWorld); pts.push([v.x, v.y, v.z]); }
      meshes.push(pts); });
    out.push({ key: pl.key, pl, meshes });
  }
  return out;
}

/** The whole town as buildTown lays it out, with stand-in models for the props: { props: {name: [[x, z, ry, s]]}, poles: [[x, z, ry]] } */
export async function townLayout(world, plan) {
  const gl = { loadAsync: async () => { const g = new THREE.Group(), m = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2), mat); m.name = 'aged'; g.add(m); return { scene: g }; } };
  return buildTown(world, plan, M, { base: '', gl, short: {}, propGrid: 0 });
}
