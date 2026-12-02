// The designer's 3D stage: one townsperson large on a turning disc, shaped live by build.js (or a capsule stand-in
// when the street's assets are not there). Drag to turn, pinch or wheel to zoom; the camera eases to the face for the
// face tabs. Everything it makes is freed on dispose (its own WebGL context included), so opening and closing the
// designer leaves nothing behind.
import * as THREE from 'three';
import { CHARACTER, shapeBones, boneShapes, controlValue, setTint, tintable } from '../../vendor/3d_engine/index.js';
import { WB_CONTROLS } from './controls.js';

export const STAGE3D = {
  camera: { fov: 30, body: { y: 0.95, dist: 4.6 }, face: { y: 1.62, dist: 1.25 }, faceUp: 0.08, ease: 0.12, zoom: [0.25, 2.2] },
  spin: { idle: 0.35, after: 2.5 },
  colors: { bg: 0x1d2026, floor: 0x2a2e35, ring: 0x3a3f48 },
  maxPixelRatio: 2,
};

/** host: the stage element. o: { base, assets: () => import('./build.js') | null, cast }. */
export function createStage(host, o) {
  const C = STAGE3D;
  let alive = true, raf = 0, last = 0, dirty = true, idleT = 0, yaw = 0.35, camY = C.camera.body.y, camD = C.camera.body.dist, zoom = 1;
  let fig = null, shaper = null, build = null, mixer = null, action = null, clipsBase = null, restHip = 0, lastClipKey = '', loadSeq = 0, spec = null;
  let tab = 'body', walking = false, face = false, loaded = false;
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, C.maxPixelRatio)); renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
  renderer.domElement.className = 'dz-canvas'; host.prepend(renderer.domElement);
  const scene = new THREE.Scene(); scene.background = new THREE.Color(C.colors.bg);
  scene.add(new THREE.HemisphereLight(0xfff6ea, 0x40444c, 1.6));
  const key = new THREE.DirectionalLight(0xffffff, 2.2); key.position.set(1.6, 3.2, 2.6); scene.add(key);
  const rim = new THREE.DirectionalLight(0xc8d6ff, 1.2); rim.position.set(-2.2, 2.4, -2.4); scene.add(rim);
  const floor = new THREE.Mesh(new THREE.CircleGeometry(1.4, 48), new THREE.MeshStandardMaterial({ color: C.colors.floor, roughness: 0.9 })); floor.rotation.x = -Math.PI / 2; scene.add(floor);
  const ring = new THREE.Mesh(new THREE.RingGeometry(1.38, 1.42, 64), new THREE.MeshBasicMaterial({ color: C.colors.ring })); ring.rotation.x = -Math.PI / 2; ring.position.y = 0.002; scene.add(ring);
  const turn = new THREE.Group(); scene.add(turn);
  const cam = new THREE.PerspectiveCamera(C.camera.fov, 1, 0.05, 50);

  const cv = renderer.domElement, ptrs = new Map(); let pinch0 = 0, zoom0 = 1;
  const clampZ = (z) => Math.max(C.camera.zoom[0], Math.min(C.camera.zoom[1], z));
  cv.addEventListener('pointerdown', (e) => { cv.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY }); idleT = 0; if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch0 = Math.hypot(a.x - b.x, a.y - b.y); zoom0 = zoom; } });
  cv.addEventListener('pointermove', (e) => {
    const p = ptrs.get(e.pointerId); if (!p) return; idleT = 0;
    if (ptrs.size === 1) { yaw += (e.clientX - p.x) * 0.012; camY = Math.max(0.2, Math.min(2.2, camY - (e.clientY - p.y) * 0.004)); }
    p.x = e.clientX; p.y = e.clientY;
    if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; zoom = clampZ(zoom0 * pinch0 / Math.max(10, Math.hypot(a.x - b.x, a.y - b.y))); }
  });
  const up = (e) => ptrs.delete(e.pointerId);
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  cv.addEventListener('wheel', (e) => { e.preventDefault(); zoom = clampZ(zoom * (1 + Math.sign(e.deltaY) * 0.1)); idleT = 0; }, { passive: false });
  // the camera frames the head where the shapes put it (a giant, a goblin): the head bone's height, each frame
  const _hv = new THREE.Vector3(); let headBone = null;
  const headY = () => { if (!headBone && fig) fig.traverse((b) => { if (!headBone && b.isBone && b.name === 'Head') headBone = b; }); return headBone ? headBone.getWorldPosition(_hv).y : null; };
  const faceOn = () => face || (CHARACTER.faceGroups.includes(tab) && tab !== 'hair');
  const wantCam = () => {
    const hy = headY();
    if (hy == null) return faceOn() ? C.camera.face : C.camera.body;
    return faceOn() ? { y: hy + C.camera.faceUp, dist: C.camera.face.dist * Math.max(0.6, Math.min(2.5, (hy + 0.25) / 1.7)) } : { y: (hy + 0.25) * 0.52, dist: C.camera.body.dist * Math.max(0.6, (hy + 0.25) / 1.7) };
  };

  async function load(s) {
    spec = s; const seq = ++loadSeq; loaded = false; drop();
    if (o.assets && o.base) {
      build ??= await o.assets();
      const model = o.cast.includes(s.base) ? s.base : o.cast[0];
      const [g, data, lib] = await Promise.all([build.loadPersonModel(o.base, model), build.loadPerson(o.base, model), build.loadLibrary(o.base)]);
      if (!alive || seq !== loadSeq) { freeTree(g.scene); return; }
      build.prepPerson(g.scene);
      restHip = build.hipY(g.scene); clipsBase = g.animations;
      fig = g.scene; shaper = build.makeShaper(fig, data, lib, { base: o.base });
      mixer = new THREE.AnimationMixer(fig); lastClipKey = '';
    } else fig = standIn();
    fig.traverse((m) => { if (m.isMesh) m.frustumCulled = false; });
    turn.add(fig); loaded = true; dirty = true;
  }
  function drop() {
    headBone = null;
    if (mixer && fig) { mixer.stopAllAction(); mixer.uncacheRoot(fig); } mixer = null; action = null;
    if (shaper) { shaper.dispose(); shaper = null; }
    if (fig) { fig.removeFromParent(); freeTree(fig); fig = null; }
  }
  function reshape() {
    if (!fig || !spec) return;
    if (shaper) {
      const sh = shaper; sh.wear(spec).then((added) => { if (added && sh === shaper) dirty = true; }, () => {}); // a wardrobe item loads, then shows
      const rep = shaper.apply(spec);
      const k = `${(rep.lift || 0).toFixed(4)}|${rep.hips.toArray().map((x) => x.toFixed(4))}|${walking}`;
      if (k !== lastClipKey && clipsBase) {
        lastClipKey = k; const t = action ? action.time / (action.getClip().duration || 1) : 0;
        if (action) { action.stop(); mixer.uncacheAction(action.getClip()); }
        const clip = build.shapedClips(clipsBase.filter((c) => c.name === (walking ? 'walk' : 'idle')), rep, restHip)[0];
        if (clip) { action = mixer.clipAction(clip); action.play(); action.time = t * clip.duration; }
      }
    } else {
      shapeBones(fig, boneShapes(spec, WB_CONTROLS));
      const V = (id) => controlValue(spec, WB_CONTROLS.find((c) => c.id === id));
      fig.traverse((m) => { if (m.isMesh && m.userData.slot) setTint(m.material, { color: V(m.userData.slot === 'skin' ? 'skin' : `${m.userData.slot}_color`), mix: 1, hue: m.userData.slot === 'skin' ? V('skin_hue') : 0 }); });
    }
  }
  function size() { const w = host.clientWidth || 1, h = host.clientHeight || 1; renderer.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix(); }
  const ro = new ResizeObserver(size); ro.observe(host); size();
  function frame(t) {
    if (!alive) return; raf = requestAnimationFrame(frame);
    const dt = last ? Math.min(0.1, (t - last) / 1000) : 0; last = t; idleT += dt;
    if (dirty) { dirty = false; reshape(); }
    if (idleT > C.spin.after && !ptrs.size && !faceOn()) yaw += C.spin.idle * dt; // the face tabs hold the face to the camera
    turn.rotation.y = yaw; mixer?.update(dt);
    const w = wantCam(), e = C.camera.ease; camY += (w.y - camY) * e; camD += (w.dist * zoom - camD) * e;
    cam.position.set(0, camY + camD * 0.08, camD); cam.lookAt(0, camY, 0);
    renderer.render(scene, cam);
  }
  raf = requestAnimationFrame(frame);
  return {
    kind: '3d', load,
    /** The live shaper (UAT: tools/street/designer_shots.cjs reads how far each mesh moved). */
    get shaper() { return shaper; },
    get loaded() { return loaded; },
    apply(s) { spec = s; dirty = true; },
    set(x) { if ('tab' in x) { tab = x.tab; if (faceOn()) { yaw = Math.round(yaw / (Math.PI * 2)) * Math.PI * 2; idleT = 0; } } if ('walking' in x) { walking = x.walking; lastClipKey = ''; dirty = true; } if ('face' in x) { face = x.face; if (face) yaw = Math.round(yaw / (Math.PI * 2)) * Math.PI * 2; } },
    note: () => (o.assets && o.base ? '' : 'Stand-in figure: faces and clothes show in the 3D town'),
    dispose() {
      alive = false; cancelAnimationFrame(raf); ro.disconnect(); drop();
      for (const m of [floor, ring]) { m.geometry.dispose(); m.material.dispose(); }
      renderer.dispose(); renderer.forceContextLoss(); cv.remove();
    },
  };
}

function freeTree(root) {
  root.traverse((m) => {
    if (m.isMesh) { m.geometry.dispose(); for (const mt of [].concat(m.material)) { for (const t of Object.values(mt)) if (t?.isTexture) t.dispose(); mt.dispose(); } }
    if (m.isSkinnedMesh) m.skeleton.dispose();
  });
}

/** A figure without the street's assets: capsules on a small skeleton with the cast's bone names. */
function standIn() {
  const B = (n, x, y, z, parent) => { const b = new THREE.Bone(); b.name = n; b.position.set(x, y, z); parent?.add(b); return b; };
  const hips = B('Hips', 0, 0.95, 0), spine = B('Spine', 0, 0.12, 0, hips), spine1 = B('Spine1', 0, 0.2, 0, spine), neck = B('Neck', 0, 0.2, 0, spine1), head = B('Head', 0, 0.1, 0, neck);
  const bones = [hips, spine, spine1, neck, head];
  const limb = (s, sx) => { const sh = B(`${s}Shoulder`, sx * 0.05, 0.16, 0, spine1), ar = B(`${s}Arm`, sx * 0.15, 0, 0, sh), fa = B(`${s}ForeArm`, 0, -0.28, 0, ar), ha = B(`${s}Hand`, 0, -0.25, 0, fa);
    const hj = B(sx > 0 ? 'LHipJoint' : 'RHipJoint', 0, 0, 0, hips), ul = B(`${s}UpLeg`, sx * 0.1, -0.05, 0, hj), lg = B(`${s}Leg`, 0, -0.42, 0, ul), ft = B(`${s}Foot`, 0, -0.42, 0, lg); bones.push(sh, ar, fa, ha, hj, ul, lg, ft); };
  limb('Left', 1); limb('Right', -1);
  const root = new THREE.Group(); root.add(hips); root.updateMatrixWorld(true);
  const skel = new THREE.Skeleton(bones), mats = {};
  const mat = (slot) => (mats[slot] ??= tintable(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.7 })));
  const part = (bone, child, r, slot) => {
    const a = new THREE.Vector3().setFromMatrixPosition(bone.matrixWorld), b = child ? new THREE.Vector3().setFromMatrixPosition(child.matrixWorld) : a.clone().add(new THREE.Vector3(0, 0.22, 0));
    const len = Math.max(0.05, a.distanceTo(b)), g = new THREE.CapsuleGeometry(r, len, 4, 10), q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
    g.applyQuaternion(q); g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
    const n = g.attributes.position.count, i = bones.indexOf(bone);
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Uint16Array(n * 4).map((_, k) => (k % 4 ? 0 : i)), 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(new Float32Array(n * 4).map((_, k) => (k % 4 ? 0 : 1)), 4));
    const m = new THREE.SkinnedMesh(g, mat(slot)); m.userData.slot = slot; root.add(m); m.bind(skel, new THREE.Matrix4());
  };
  part(head, null, 0.1, 'skin'); part(neck, head, 0.05, 'skin'); part(spine1, neck, 0.15, 'suit'); part(spine, spine1, 0.14, 'suit'); part(hips, spine, 0.15, 'suit');
  for (const s of ['Left', 'Right']) { const f = (n) => bones.find((b) => b.name === `${s}${n}`); part(f('Arm'), f('ForeArm'), 0.05, 'suit'); part(f('ForeArm'), f('Hand'), 0.045, 'suit'); part(f('Hand'), null, 0.04, 'skin'); part(f('UpLeg'), f('Leg'), 0.07, 'suit'); part(f('Leg'), f('Foot'), 0.055, 'suit'); part(f('Foot'), null, 0.05, 'shoes'); }
  return root;
}
