// The cart's horse: Quaternius' CC0 rigged horse (public/street/animals/horse, tools/street/horse.py), one skinned clone
// per cart, its clips (idle, a walk, and a trot made from the walk) picked and paced from the cart's speed by
// horse_gait.js. A collar, hames and a girth strap ride on its bones; it casts and takes shadows like everything else.
import * as THREE from 'three';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { GAIT, gaitFor, gaitRate } from './horse_gait.js';
import { phonePath } from '../vendor/3d_engine/index.js';

export const HORSE = {
  model: 'horse',
  height: 2.2, // m: ear tips above the ground at rest (a 15-hand draught horse carries its head about this high)
  smooth: true, // smooth the low-poly model's faceted normals (one geometry, once, at load)
  // the coat: the model's colour slots -> a PBR colour (Main takes the cart's horse colour; the rest are shades of it)
  coat: { roughness: 0.62, sheen: 0.35, shade: { Main: 1, Main_Dark: 0.6, Main_Light: 1.35 } },
  colors: { Hair: 0x18110c, Hooves: 0x2a2520, Muzzle: 0x1f1813, Eye_White: 0x6b6258, Eye_Black: 0x050505 },
  // harness on the bones (m, in the horse's rest frame, from the bone): leather and brass
  harness: { leather: 0x2a1c12, brass: 0xa88848,
    collar: { bone: 'Neck1', r: 0.27, tube: 0.09, tilt: -0.55, at: [0, 0.02, 0.0] }, // a padded collar round the base of the neck
    girth: { bone: 'Torso2', r: 0.36, tube: 0.03, at: [0, 0.06, 0] }, // a band round the barrel behind the shoulders
    bit: { bone: 'Head', at: [0, -0.22, 0.42] } }, // where the reins meet the mouth, from the head bone
};

/**
 * A copy of clip with the tracks of bones matching legs played shift of a cycle later (a looping clip, resampled at n
 * keys so the wrap is seamless): a walk's front legs moved into step with their diagonal hind legs is a trot.
 */
export function shiftClip(clip, name, legs, shift, n) {
  const D = clip.duration, tracks = clip.tracks.map((tr) => {
    if (!legs.test(tr.name.split('.')[0])) return tr.clone();
    const it = tr.createInterpolant(), size = tr.getValueSize(), times = new Float32Array(n + 1), values = new Float32Array((n + 1) * size);
    for (let i = 0; i <= n; i++) { times[i] = (D * i) / n; const t = (((times[i] - shift * D) % D) + D) % D; values.set(it.evaluate(t), i * size); }
    return new tr.constructor(tr.name, times, values);
  });
  return new THREE.AnimationClip(name, D, tracks);
}

/** Load the horse once: resolve(model) or null if it's unavailable. o: { gl (GLTFLoader), base }. */
export function loadHorse(o, H = HORSE) {
  const url = phonePath(`${o.base}animals/${H.model}/${H.model}.gltf`);
  return o.gl.loadAsync(url).then((g) => {
    g.scene.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(g.scene), k = H.height / Math.max(1e-6, box.max.y - box.min.y);
    g.scene.traverse((m) => {
      if (!m.isSkinnedMesh || !H.smooth) return;
      const geo = m.geometry; geo.deleteAttribute('normal');
      const sm = mergeVertices(geo, 1e-4); sm.computeVertexNormals(); m.geometry = sm; geo.dispose();
    });
    const T = GAIT.trotFrom, walk = g.animations.find((a) => a.name === T.clip);
    if (walk && !g.animations.some((a) => a.name === 'trot')) g.animations.push(shiftClip(walk, 'trot', new RegExp(T.legs), T.shift, T.samples));
    return { gltf: g, scale: k, length: (box.max.z - box.min.z) * k, centre: ((box.max.z + box.min.z) / 2) * k };
  }).catch((err) => { console.warn('horse model unavailable', err); return null; });
}

/** One horse for a cart, its coat in color. Returns { root, update(dt, speed), gait, dispose() }. */
export function makeHorse(model, color, H = HORSE, G = GAIT) {
  const root = SkeletonUtils.clone(model.gltf.scene); root.scale.setScalar(model.scale); root.userData.animal = true; // not a townsperson (mem_budget counts people's rigs)
  const base = new THREE.Color(color), own = [];
  const mats = new Map();
  root.traverse((m) => {
    if (!m.isMesh) return;
    m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false; // a skinned body's bones move it out of its rest sphere
    const list = [].concat(m.material).map((src) => {
      if (mats.has(src.name)) return mats.get(src.name);
      const shade = H.coat.shade[src.name], c = shade != null ? base.clone().multiplyScalar(shade) : new THREE.Color(H.colors[src.name] ?? src.color.getHex());
      const mat = new THREE.MeshPhysicalMaterial({ color: c, roughness: H.coat.roughness, metalness: 0, sheen: shade != null ? H.coat.sheen : 0, sheenColor: c.clone().multiplyScalar(1.6), sheenRoughness: 0.5, shadowSide: THREE.BackSide }); // back faces into the shadow map: no self-shadow stair-steps on the smoothed low-poly body
      mats.set(src.name, mat); own.push(mat); return mat;
    });
    m.material = Array.isArray(m.material) ? list : list[0];
  });
  // harness: meshes parented to bones, sized in metres (the bones carry the model's own scale, undone here)
  const leather = new THREE.MeshStandardMaterial({ color: H.harness.leather, roughness: 0.7 }), brass = new THREE.MeshStandardMaterial({ color: H.harness.brass, roughness: 0.35, metalness: 1 });
  own.push(leather, brass);
  const geos = [];
  root.updateMatrixWorld(true);
  const onBone = (name, mesh, at) => { // at: m from the bone in the horse's frame (the root is unturned at load)
    const bone = root.getObjectByName(name); if (!bone) return null;
    const ws = new THREE.Vector3(); bone.getWorldScale(ws); const wq = new THREE.Quaternion(); bone.getWorldQuaternion(wq);
    const p = new THREE.Vector3(); bone.getWorldPosition(p); p.add(new THREE.Vector3(at[0], at[1], at[2]));
    bone.add(mesh); mesh.scale.set(1 / ws.x, 1 / ws.y, 1 / ws.z);
    mesh.quaternion.copy(wq.invert()); // upright in the horse's rest frame
    mesh.position.copy(bone.worldToLocal(p));
    mesh.castShadow = true; if (mesh.geometry) geos.push(mesh.geometry); return mesh;
  };
  const C = H.harness.collar, collar = new THREE.Group();
  const pad = new THREE.Mesh(new THREE.TorusGeometry(C.r, C.tube, 10, 28), leather); pad.scale.set(0.78, 1.12, 1); collar.add(pad);
  for (const s of [-1, 1]) { const hame = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, C.r * 2.3, 6), brass); hame.position.set(s * C.r * 0.82, 0.04, 0.03); hame.rotation.z = s * 0.12; collar.add(hame); geos.push(hame.geometry); }
  collar.rotation.x = C.tilt; geos.push(pad.geometry);
  const cw = new THREE.Group(); cw.add(collar); onBone(C.bone, cw, C.at); pad.castShadow = true;
  const Gt = H.harness.girth, girth = new THREE.Mesh(new THREE.TorusGeometry(Gt.r, Gt.tube, 6, 28), leather); girth.scale.set(0.82, 1.02, 1.6);
  onBone(Gt.bone, girth, Gt.at);
  const bit = new THREE.Object3D(); onBone(H.harness.bit.bone, bit, H.harness.bit.at);
  const mixer = new THREE.AnimationMixer(root), clip = (n) => model.gltf.animations.find((a) => a.name === n);
  const act = Object.fromEntries(Object.entries(G.clips).map(([gait, c]) => { const a = mixer.clipAction(clip(c.clip)); a.play(); a.weight = gait === 'idle' ? 1 : 0; return [gait, a]; }));
  const w = { idle: 1, walk: 0, trot: 0 };
  const api = {
    root, bit, gait: 'idle',
    /** Pick and pace the gait from the cart's speed (m/s); dt: street seconds. */
    update(dt, speed) {
      api.gait = gaitFor(speed, api.gait, G);
      const k = G.fade > 0 ? Math.min(1, dt / G.fade) : 1;
      for (const g of Object.keys(w)) { w[g] += ((g === api.gait ? 1 : 0) - w[g]) * k; act[g].weight = w[g]; act[g].timeScale = gaitRate(g, speed, G); }
      mixer.update(dt);
    },
    dispose() { mixer.stopAllAction(); mixer.uncacheRoot(root); root.removeFromParent(); for (const m of own) m.dispose(); for (const g of geos) g.dispose(); root.traverse((m) => { if (m.isSkinnedMesh) m.skeleton.dispose(); }); },
  };
  return api;
}
