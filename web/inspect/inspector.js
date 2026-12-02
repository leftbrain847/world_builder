// The character inspector: a diagnostic tool for UAT, not part of the game. Only the GitHub Pages (testing) build
// carries it: web/app.js imports this module behind the build-time flag VITE_INSPECT, which only `npm run build:pages`
// sets, so the friends, Play and demo bundles never contain it (tests/inspect_bundles.test.mjs checks).
//
// One townsperson on a plain stage (or in place on the street): each garment on or off, the body through the clothes,
// the bones, any clip or body pose frame by frame, and the leg measures for the paused frame (inspect_math.js).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { ASSET, setBase, prepPerson, dress, capTextures, BUDGET } from '../street3d.js';
import { lookFor } from '../street_cast.js';
import { lookKey, designOf } from '../character/looks.js';
import { createBodies } from '../body_pose.js';
import { BODY } from '../body_map.js';
import { INSPECT, readLegs, scanFlags, nextFlag, splitIslands, leftSide } from './inspect_math.js';
import './inspect.css';

/** The bundle test looks for this text: it is in the Pages build and in no other. */
export const INSPECTOR_MARK = 'wb-character-inspector';

const CLIPS = ['walk', 'walk2', 'run', 'idle', 'talk']; // the mocap every townsperson carries
const POSES = Object.keys(BODY.behaviours).filter((k) => !CLIPS.includes(k)); // the sim-driven bodies: a clip and layers
const JOINTS = { hips: 'Hips', lu: 'LeftUpLeg', ll: 'LeftLeg', lf: 'LeftFoot', lt: 'LeftToeBase', ru: 'RightUpLeg', rl: 'RightLeg', rf: 'RightFoot', rt: 'RightToeBase' };
const VIEWS = [['front', 'Front'], ['back', 'Back'], ['left', 'Left'], ['right', 'Right'], ['top', 'Top'], ['three', '¾']];
const NOTE_BAKED = 'Walk and run: the game adds nothing to the legs at runtime. Foot locking (two-bone IK) and knee_plane are baked into each clip when the cast is packed (tools/street/build_human.py), so the clip here is what the game plays. The correction switch turns off the runtime body layers (sit, kneel, lie, hands, head).';
const NOTE_WEIGHTS = 'Garment-following skin weights (#51) are baked into the packed body, not switchable at load. Masks off shows the body as it would sit without the per-garment shrink (fitBody).';

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const btn = (text, cls, label) => { const b = el('button', cls, text); b.type = 'button'; if (label) b.setAttribute('aria-label', label); return b; };

/**
 * Open the inspector over the page. o: { base (street asset folder), world: () => world, id (a being, or null to pick),
 * people: () => [{ id, name }], street: () => the street controller or null, inPlace(id) (show them on the street;
 * true when it could), stage() (the stage is back: pause the street), onClose() }.
 */
// how much of the inspector shows: full, bar (play bar only) or clear (the person alone); remembered per browser
const UI_LEVELS = ['full', 'bar', 'clear'], UI_KEY = 'wb_inspect_ui';
const loadUi = () => { try { const u = localStorage.getItem(UI_KEY); return UI_LEVELS.includes(u) && u !== 'clear' ? u : 'full'; } catch { return 'full'; } };
const saveUi = (u) => { try { if (u !== 'clear') localStorage.setItem(UI_KEY, u); } catch { /* storage off: not remembered */ } };

export function openInspector(o) {
  setBase(o.base);
  const C = INSPECT, K = C.colors;
  const S = { id: null, model: null, clip: 'walk', phase: 0, T: 0, playing: true, speed: 1, layers: true, xray: 'off', skel: false, masks: 'on', hidden: new Set(), place: 'stage', view: 'front', more: false, ui: loadUi() };
  let autoMore = false; // the settings opened only to pick someone: they close once someone is picked
  let alive = true, raf = 0, last = 0, fig = null, twin = null, gltf = null, loadSeq = 0, reads = [], flags = { cross: [], jump: [] }, side = 1, inLast = null;

  // ---------- the page
  const root = el('div', 'insp'); root.dataset.tool = INSPECTOR_MARK; root.setAttribute('role', 'dialog'); root.setAttribute('aria-label', 'Character inspector');
  const stageEl = el('div', 'insp-stage'), top = el('div', 'insp-top glass'), title = el('b', 'insp-title', 'Inspect'), sub = el('span', 'insp-sub', '');
  const close = btn('×', 'insp-x', 'Close the inspector');
  const bClear = btn('Clear', 'insp-clear', 'Clear the screen: only the person shows');
  top.append(el('span', 'insp-tag', 'Diagnostic'), title, sub, bClear, close);
  const cams = el('div', 'insp-cams glass seg'); cams.setAttribute('role', 'group'); cams.setAttribute('aria-label', 'Camera');
  for (const [k, t] of VIEWS) { const b = btn(t); b.dataset.view = k; cams.append(b); }
  const wait = el('p', 'insp-wait', 'Loading…');
  // clear mode: everything but the person goes; this one pill brings it back (tap, or press H)
  const bShow = btn('Controls', 'insp-show glass', 'Show the controls');
  stageEl.append(wait, top, cams, bShow);
  const panel = el('div', 'insp-panel glass');
  const bar = el('div', 'insp-bar');
  const bPrevFlag = btn('⏮', '', 'Previous flagged frame'), bBack = btn('◀', '', 'One frame back'), bPlay = btn('❚❚', 'pri', 'Play or pause'), bFwd = btn('▶', '', 'One frame forward'), bNextFlag = btn('⏭', '', 'Next flagged frame');
  const speedName = (s) => ({ 1: '1×', 0.5: '½×', 0.25: '¼×', 0.125: '⅛×' })[s] ?? `${s}×`;
  const bSpeed = btn('1×', 'insp-speed', 'Speed: tap for 1×, ½×, ¼×, ⅛×');
  const bMore = btn('▴', 'insp-morebtn', 'More settings');
  const bFold = btn('⌄', 'insp-fold', 'Fold the panel to the play bar');
  bar.append(bPrevFlag, bBack, bPlay, bFwd, bNextFlag, bSpeed, bMore, bFold);
  const scrub = el('input', 'insp-scrub'); scrub.type = 'range'; scrub.min = '0'; scrub.step = '1'; scrub.setAttribute('aria-label', 'Frame');
  const strip = el('canvas', 'insp-strip'); strip.height = 36; strip.setAttribute('aria-label', 'Flagged frames: red, a foot past the centreline; amber, a foot yaw jump; violet underline, a shoe edge past it');
  const readEl = el('div', 'insp-read'), flagEl = el('p', 'insp-flags');
  const more = el('div', 'insp-more'); more.hidden = true;
  panel.append(bar, scrub, strip, readEl, flagEl, more);
  root.append(stageEl, panel);
  document.body.append(root);

  // the settings (More)
  const row = (label, ...kids) => { const r = el('div', 'insp-row'); r.append(el('span', 'insp-lbl', label), ...kids); more.append(r); return r; };
  const seg = (items, key) => { const g = el('div', 'seg insp-seg'); for (const [v, t] of items) { const b = btn(t); b.dataset[key] = v; g.append(b); } return g; };
  const whoSel = el('select', 'insp-sel'); whoSel.setAttribute('aria-label', 'Person');
  row('Person', whoSel);
  const clipSel = el('select', 'insp-sel'); clipSel.setAttribute('aria-label', 'Clip or body pose');
  const og1 = el('optgroup'); og1.label = 'Clips'; for (const c of CLIPS) { const op = el('option', null, c); op.value = c; og1.append(op); }
  const og2 = el('optgroup'); og2.label = 'Body poses (sim)'; for (const c of POSES) { const op = el('option', null, c); op.value = c; og2.append(op); }
  const og3 = el('optgroup'); og3.label = 'Game blends (crowd)'; for (const [k, b] of Object.entries(C.blends)) { const op = el('option', null, b.label); op.value = k; og3.append(op); }
  clipSel.append(og1, og2, og3);
  row('Clip', clipSel);
  const phaseIn = el('input', 'insp-phase'); phaseIn.type = 'range'; phaseIn.min = '0'; phaseIn.step = '1'; phaseIn.value = '0'; phaseIn.setAttribute('aria-label', 'Blend start phase (frame of the first clip)');
  const phaseOut = el('span', 'insp-lbl', 'f0');
  const phaseRow = row('Phase', phaseIn, phaseOut);
  row('Where', seg([['stage', 'Stage'], ['street', 'In place']], 'place'));
  const clothes = el('div', 'insp-chips'); row('Clothes', clothes);
  row('X-ray', seg([['off', 'Off'], ['body', 'Body'], ['wire', 'Wire'], ['both', 'Both']], 'xray'));
  const bSkel = btn('Skeleton', 'chip'), bLayers = btn('Corrections', 'chip');
  row('Overlay', bSkel, bLayers);
  row('Masks', seg([['on', 'On'], ['off', 'Off'], ['both', 'Side by side']], 'masks'));
  more.append(el('p', 'insp-note', NOTE_BAKED), el('p', 'insp-note', NOTE_WEIGHTS));

  // ---------- the stage: plain ground, a 10 cm grid, soft even light
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.domElement.className = 'insp-canvas';
  stageEl.prepend(renderer.domElement);
  const scene = new THREE.Scene(); scene.background = new THREE.Color(K.bg);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x9a9a9a, 2.2));
  const key = new THREE.DirectionalLight(0xffffff, 0.9); key.position.set(1.5, 3, 2.5); scene.add(key);
  const fill = new THREE.DirectionalLight(0xffffff, 0.5); fill.position.set(-2, 2, -2.5); scene.add(fill);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(C.gridSize * 2, C.gridSize * 2), new THREE.MeshLambertMaterial({ color: K.floor }));
  floor.rotation.x = -Math.PI / 2; scene.add(floor);
  const minor = new THREE.GridHelper(C.gridSize, Math.round(C.gridSize / C.minorGrid), K.minor, K.minor); minor.position.y = 0.001; scene.add(minor);
  const major = new THREE.GridHelper(C.gridSize, Math.round(C.gridSize / C.majorGrid), K.major, K.major); major.position.y = 0.002; scene.add(major);
  const centre = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0.003, -C.gridSize / 2), new THREE.Vector3(0, 0.003, C.gridSize / 2)]), new THREE.LineBasicMaterial({ color: K.line }));
  scene.add(centre);
  const people = new THREE.Group(); scene.add(people);
  const cam = new THREE.PerspectiveCamera(C.camera.fov, 1, 0.05, 50);
  const orbit = new OrbitControls(cam, renderer.domElement); orbit.target.set(0, C.camera.figureMid, 0); orbit.enableDamping = false;
  const bodies = createBodies(people);
  orbit.addEventListener('start', () => { if (S.view !== 'free') { S.view = 'free'; sync(); } }); // a hand on the camera: presets let go

  // overlay: bones, joints, foot direction on the floor
  const overlay = new THREE.Group(); overlay.renderOrder = 20; scene.add(overlay);
  const dot = (c, r = C.joint) => { const m = new THREE.Mesh(new THREE.SphereGeometry(r, 12, 8), new THREE.MeshBasicMaterial({ color: c, depthTest: false, transparent: true })); m.renderOrder = 21; overlay.add(m); return m; };
  const marks = { hips: dot(K.hips, C.joint * 1.4), lu: dot(K.hips), ru: dot(K.hips), ll: dot(K.knee), rl: dot(K.knee), lf: dot(K.foot), rf: dot(K.foot), lt: dot(K.foot, C.joint * 0.7), rt: dot(K.foot, C.joint * 0.7) };
  const footLine = (c) => { const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]), new THREE.LineBasicMaterial({ color: c, depthTest: false, transparent: true })); l.renderOrder = 22; overlay.add(l); return l; };
  const feetOnFloor = { L: footLine(K.left), R: footLine(K.right) };
  let skelHelper = null;
  const xrayM = new THREE.MeshBasicMaterial({ color: K.xray, transparent: true, opacity: C.xrayOpacity, depthTest: false, depthWrite: false });

  const gl = new GLTFLoader();
  let manifest = null;
  const getManifest = () => manifest ? Promise.resolve(manifest) : fetch(`${o.base}manifest.json`).then((x) => x.json()).then((m) => (manifest = m));
  const B = (id) => o.world().beings.find((b) => b.id === id);

  // ---------- a person on the stage
  /** Turn one model scene into a figure: its mixer, its meshes, its body and the clothes as parts (suit split in two). */
  // what a mesh first wore and the copies made here (never in userData: clones copy that as JSON)
  const mat0 = new WeakMap(), geo0 = new WeakMap(), wires = new WeakMap(), owned = new Set();
  function makeFig(sceneRoot, x0, masksOn) {
    const meshes = [];
    sceneRoot.traverse((m) => { if (m.isMesh) { meshes.push(m); m.frustumCulled = false; m.castShadow = false; if (!mat0.has(m)) mat0.set(m, Array.isArray(m.material) ? m.material[0] : m.material); } });
    const body = meshes.find((m) => m.name === 'body');
    if (body) {
      if (!geo0.has(body)) geo0.set(body, body.geometry);
      if (body.geometry !== geo0.get(body)) { owned.delete(body.geometry); body.geometry.dispose(); body.geometry = geo0.get(body); }
      if (!masksOn) { // the body without the outfit's shrink: a copy of its geometry at the rest positions fitBody kept
        const g = body.geometry.clone(), rest = geo0.get(body).userData.rest, pos = g.attributes.position;
        if (rest) { for (let i = 0; i < pos.count; i++) pos.setXYZ(i, rest[i * 3], rest[i * 3 + 1], rest[i * 3 + 2]); pos.needsUpdate = true; }
        body.geometry = g; owned.add(g);
      }
    }
    const mixer = new THREE.AnimationMixer(sceneRoot);
    people.add(sceneRoot);
    const furniture = new THREE.Group(); people.add(furniture);
    return { root: sceneRoot, x0, mixer, meshes, body, n: { root: sceneRoot }, action: null, furniture, masksOn };
  }
  /** The clothes' parts: { key, label, mesh, group (null = the whole mesh) }. A suit that is a jacket and trousers in one mesh is split at its islands. */
  function partsOf(F) {
    const out = [];
    for (const m of F.meshes) {
      const label = C.garments[m.name]; if (!label) continue;
      const sp = C.split[m.name], g = m.geometry;
      if (sp && g.index && !g.userData.split) {
        F.root.updateMatrixWorld(true);
        const hips = F.root.getObjectByName('Hips'), cut = hips ? hips.getWorldPosition(new THREE.Vector3()).y : 0.95;
        const pos = g.attributes.position, v = new THREE.Vector3(), ys = new Float32Array(pos.count);
        for (let i = 0; i < pos.count; i++) ys[i] = m.getVertexPosition(i, v).applyMatrix4(m.matrixWorld).y; // skinned: the quantization's scale lives in the bind matrices
        const [a, b] = splitIslands(g.index.array, pos.count, (i) => `${pos.getX(i)},${pos.getY(i)},${pos.getZ(i)}`, (i) => ys[i], cut);
        g.userData.split = a.length && b.length ? [a.length, b.length] : 'whole';
        if (a.length && b.length) g.setIndex([...a, ...b]);
      }
      const s = g.userData.split;
      if (Array.isArray(s)) { out.push({ key: `${m.name}:0`, label: sp[0], mesh: m, group: [0, s[0]] }, { key: `${m.name}:1`, label: sp[1], mesh: m, group: [s[0], s[1]] }); }
      else out.push({ key: m.name, label, mesh: m, group: null });
    }
    return out;
  }
  function disposeFig(F) {
    if (!F) return;
    F.mixer.stopAllAction(); F.mixer.uncacheRoot(F.root); F.root.removeFromParent(); F.furniture.removeFromParent();
    bodies.hide(F.n);
  }
  function freeGltf() {
    if (!gltf) return;
    disposeFig(fig); disposeFig(twin);
    const seen = new Set();
    const free = (x) => { if (x && !seen.has(x)) { seen.add(x); x.dispose?.(); } };
    for (const F of [fig, twin]) F?.root.traverse((m) => {
      if (!m.isMesh) return;
      free(m.geometry); free(geo0.get(m));
      for (const mt of [mat0.get(m), wires.get(mat0.get(m))]) { if (!mt) continue; for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'alphaMap']) free(mt[k]); free(mt); }
    });
    for (const g of owned) free(g); owned.clear();
    gltf.shaper?.dispose();
    fig = twin = null; gltf = null;
  }

  async function load(id) {
    const seq = ++loadSeq, b = B(id); if (!b) return;
    S.id = id; wait.hidden = false; title.textContent = b.name; sub.textContent = '';
    const man = await getManifest();
    const own = b.look && man.people.includes(b.look) ? b.look : lookFor(b, man.people);
    // a designed look (the 'design' nudge) is inspected as the street draws it: built on its base by character/build.js
    const key = lookKey(b.id), design = key ? designOf(b.id) : null;
    let g, model = own;
    if (design) { const m = await import('../character/build.js'); g = await m.buildLook(design, { gl, base: o.base, people: man.people, fallback: man.people[0] }); model = `${g.base} · designed`; }
    else g = await gl.loadAsync(ASSET.person(o.base, own));
    if (!alive || seq !== loadSeq) { g.shaper?.dispose(); return; }
    freeGltf();
    capTextures(g.scene, BUDGET.people); prepPerson(g.scene); dress(g.scene, design ? key : own, b.id); // as the crowd draws them (town.js)
    gltf = g; S.model = model; sub.textContent = `${model} · ${b.age}`;
    fig = makeFig(g.scene, 0, true);
    side = leftSide(joints(fig));
    S.parts = partsOf(fig);
    buildChips(); setMasks(S.masks); setClip(S.clip); setView(S.view); wait.hidden = true; sync();
  }

  // ---------- clips, poses and time
  const clipOf = (name) => gltf?.animations.find((a) => a.name === name) ?? gltf?.animations.find((a) => a.name === 'idle') ?? gltf?.animations[0];
  const behaviour = () => (POSES.includes(S.clip) ? { name: S.clip, ...BODY.behaviours[S.clip] } : null);
  const blendOf = () => C.blends[S.clip] ?? null; // a cross-fade between two clips, as the crowd settles its weights
  const baseClip = () => clipOf(blendOf()?.from ?? behaviour()?.clip ?? S.clip);
  const span = () => (blendOf() ? C.blendSpan : behaviour() ? C.poseSpan : baseClip()?.duration ?? 1);
  const frames = () => Math.max(1, Math.round(span() * C.fps));
  const frameAt = (T) => Math.round(T * C.fps) % frames();
  function setClip(name) {
    S.clip = name; clipSel.value = name;
    for (const F of [fig, twin]) if (F) startClip(F);
    furnish(); S.T = 0; scan(); sync();
  }
  function startClip(F) {
    F.mixer.stopAllAction(); bodies.hide(F.n); F.n.lw = new Map();
    const bl = blendOf();
    F.acts = bl ? [clipOf(bl.from), clipOf(bl.to)].map((c) => { const a = F.mixer.clipAction(c); a.play(); return a; }) : [F.mixer.clipAction(baseClip())];
    if (!bl) F.acts[0].play();
  }
  /** The draw item body_pose.js reads for a figure: where it stands and what is around it (seat, table, bed). */
  function itemOf(F) {
    const bh = behaviour(), L = bh?.layers ?? [], P = C.pose;
    const seated = L.includes('sit') || bh?.name === 'drive' || bh?.name === 'ride';
    const it = { x: F.x0, y: 0, z: 0, heading: 0, sc: 1, speed: 0, seed: S.id ?? 0, moving: bh?.clip === 'walk', seated, floor: 0, legs: null };
    if (seated) it.sit = P.seat;
    if (L.some((l) => ['table', 'write', 'lean', 'wipe', 'stir', 'bench', 'browse'].includes(l))) it.front = seated ? P.table : P.counter;
    if (L.includes('lie')) it.bed = { x: F.x0, z: 0, top: P.bed.top, head: Math.PI };
    if (L.includes('grip')) it.grip = { l: { x: F.x0 + P.grip.apart, y: P.grip.up, z: P.grip.ahead }, r: { x: F.x0 - P.grip.apart, y: P.grip.up, z: P.grip.ahead } };
    if (bh?.look === 'down') it.lookAt = null;
    return it;
  }
  /** Grey stand-ins for what a pose reaches for, so a seated or lying body reads. */
  function furnish() {
    const m = new THREE.MeshLambertMaterial({ color: 0x6f747a, transparent: true, opacity: 0.55 });
    for (const F of [fig, twin]) {
      if (!F) continue;
      F.furniture.children.forEach((c) => c.geometry.dispose()); F.furniture.clear();
      const it = itemOf(F), box = (w, h, d, x, y, z) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); b.position.set(x, y, z); F.furniture.add(b); };
      if (it.sit != null && !it.bed) box(0.42, it.sit, 0.4, F.x0, it.sit / 2, -0.08);
      if (it.front) box(0.9, it.front.top, 0.5, F.x0, it.front.top / 2, it.front.ahead + 0.25);
      if (it.bed) box(C.pose.bed.w, it.bed.top, C.pose.bed.len, F.x0, it.bed.top / 2, 0);
    }
  }
  /** Put a figure at time T (s): the clip, then (corrections on) the body layers, as the crowd does (town.js draw). */
  function poseFig(F, T) {
    const clip = baseClip(); if (!F || !clip) return;
    bodies.restore(F.n);
    F.root.position.set(F.x0, 0, 0); F.root.quaternion.identity();
    const bl = blendOf();
    if (bl && F.acts?.length === 2) { // the crowd's settle: the first clip's weight falls by e^(-rate t), each clip runs at its own rate
      const [a, b] = F.acts, k = Math.exp(-C.blendRate * T), da = a.getClip().duration, db = b.getClip().duration;
      const pa = bl.phase === 'to' ? 0 : S.phase / C.fps, pb = bl.phase === 'to' ? S.phase / C.fps : 0;
      a.time = (pa + T * bl.fromScale) % da; b.time = (pb + T * bl.toScale) % db;
      a.setEffectiveWeight(k); b.setEffectiveWeight(1 - k); F.mixer.update(0);
    } else F.mixer.setTime(T % clip.duration);
    F.root.updateMatrixWorld(true);
    const bh = behaviour();
    if (S.layers && bh) bodies.apply(F.n, itemOf(F), bh, 10, T); // dt 10: every layer fully in
    else bodies.hide(F.n);
    F.root.updateMatrixWorld(true);
  }
  const v = new THREE.Vector3();
  /** The leg joints of a figure in its own frame (root at the origin, facing +z, metres). */
  const qi = new THREE.Quaternion();
  function joints(F, rootObj = F.root) {
    const J = {};
    for (const [k, name] of Object.entries(JOINTS)) { const b = rootObj.getObjectByName(name); if (!b) return null; b.getWorldPosition(v); rootObj.worldToLocal(v).multiplyScalar(rootObj.scale.x); J[k] = [v.x, v.y, v.z]; }
    rootObj.getWorldQuaternion(qi).invert();
    for (const [k, name] of [['lfx', 'LeftFoot'], ['rfx', 'RightFoot']]) { v.setFromMatrixColumn(rootObj.getObjectByName(name).matrixWorld, 0).normalize().applyQuaternion(qi); J[k] = [v.x, v.y, v.z]; } // the foot's side axis
    shoeEdges(rootObj, J);
    return J;
  }
  /** Each shoe's innermost point from the centreline (m, + = own side), from the skinned shoe mesh. */
  const shoeSide = new WeakMap(); // per shoe geometry: +1 a left-shoe vertex, -1 a right one (by its skin weights)
  function sidesOf(m) {
    if (shoeSide.has(m.geometry)) return shoeSide.get(m.geometry);
    const si = m.geometry.attributes.skinIndex, sw = m.geometry.attributes.skinWeight, bones = m.skeleton.bones, out = new Int8Array(si.count);
    for (let i = 0; i < si.count; i++) { let l = 0, r = 0; const get = ['getX', 'getY', 'getZ', 'getW']; for (let k = 0; k < 4; k++) { const n = bones[si[get[k]](i)]?.name ?? '', w = sw[get[k]](i); if (/^Left|^L[A-Z]/.test(n)) l += w; else if (/^Right|^R[A-Z]/.test(n)) r += w; } out[i] = l > r ? 1 : r > l ? -1 : 0; }
    shoeSide.set(m.geometry, out); return out;
  }
  function shoeEdges(rootObj, J) {
    let m = null; rootObj.traverse((x) => { if (!m && x.isSkinnedMesh && x.name === 'shoes') m = x; }); if (!m) return;
    const pos = m.geometry.attributes.position, step = Math.max(1, Math.floor(pos.count / C.shoeSamples)), s = leftSide(J), sides = sidesOf(m);
    let L = Infinity, R = Infinity;
    for (let i = 0; i < pos.count; i += step) {
      if (!sides[i]) continue;
      m.getVertexPosition(i, v); v.applyMatrix4(m.matrixWorld); rootObj.worldToLocal(v).multiplyScalar(rootObj.scale.x);
      if (sides[i] > 0) L = Math.min(L, v.x * s); else R = Math.min(R, -v.x * s);
    }
    if (Number.isFinite(L)) J.lshoe = L; if (Number.isFinite(R)) J.rshoe = R;
  }

  /** Read every frame of the clip (or the pose's span) once: the flags for the strip. */
  function scan() {
    reads = []; if (!fig) return;
    const n = frames();
    for (let f = 0; f < n; f++) { poseFig(fig, f / C.fps); const J = joints(fig); if (J) reads.push(readLegs(J)); }
    flags = scanFlags(reads, C, !behaviour() && !blendOf());
    scrub.max = String(n - 1);
    poseFig(fig, S.T);
  }

  // ---------- what's shown
  function applyLook() {
    const wire = S.xray === 'wire' || S.xray === 'both', thru = S.xray === 'body' || S.xray === 'both';
    for (const F of [fig, twin]) {
      if (!F) continue;
      for (const m of F.meshes) {
        const base = mat0.get(m), isBody = m === F.body;
        let mat = base;
        if (isBody && thru) mat = xrayM;
        else if (!isBody && wire && C.garments[m.name]) { if (!wires.has(base)) { const w = base.clone(); w.wireframe = true; w.onBeforeCompile = base.onBeforeCompile; w.customProgramCacheKey = base.customProgramCacheKey; wires.set(base, w); } mat = wires.get(base); }
        m.renderOrder = isBody && thru ? 10 : 0;
        const parts = (S.parts ?? []).filter((p) => p.mesh.name === m.name);
        const split = parts.length > 1;
        if (split) {
          const g = m.geometry; g.clearGroups();
          for (const p of parts) if (!S.hidden.has(p.key)) g.addGroup(p.group[0], p.group[1], 0);
          m.material = [mat]; m.visible = g.groups.length > 0;
        } else { m.material = mat; m.visible = !(parts[0] && S.hidden.has(parts[0].key)); }
      }
    }
    overlay.visible = S.skel; if (skelHelper) skelHelper.visible = S.skel;
  }
  function setMasks(mode) {
    S.masks = mode;
    if (!gltf) return;
    const wantTwin = mode === 'both';
    // one figure: masks on (as the game) or off (a copy of the body with the rest positions); side by side: both
    disposeFig(twin); twin = null;
    disposeFig(fig);
    gltf.scene.traverse((m) => { if (m.isMesh && mat0.has(m)) m.material = mat0.get(m); }); // a clone copies what is worn now
    if (mode === 'off') { fig = makeFig(gltf.scene, 0, false); }
    else { fig = makeFig(gltf.scene, wantTwin ? -C.compareGap / 2 : 0, true); }
    if (wantTwin) twin = makeFig(SkeletonUtils.clone(gltf.scene), C.compareGap / 2, false);
    skelHelper?.removeFromParent(); skelHelper = new THREE.SkeletonHelper(fig.root); skelHelper.material.depthTest = false; skelHelper.renderOrder = 20; overlay.add(skelHelper);
    for (const F of [fig, twin]) if (F) startClip(F);
    furnish(); applyLook(); setView(S.view); scan(); sync();
  }
  /** Frame the person (or both, side by side) in the part of the stage under the header and the camera buttons. */
  function placeCam() {
    if (S.view === 'free') return; // moved by hand (orbit, pinch): left where it is until a preset is tapped
    const w = stageEl.clientWidth || 1, h = stageEl.clientHeight || 1, CC = C.camera;
    const head = Math.min(h * 0.5, cams.offsetTop + cams.offsetHeight + 6), free = 1 - head / h;
    const t = Math.tan(THREE.MathUtils.degToRad(CC.fov / 2)), need = CC.figure / free, wide = CC.width + (S.masks === 'both' ? C.compareGap : 0);
    const d = Math.max(need / (2 * t), wide / (2 * t * (w / h))) * CC.margin, y = CC.figureMid + (2 * d * t * head / h) / 2;
    const at = { front: [0, CC.rise, 1], back: [0, CC.rise, -1], left: [side, CC.rise, 0], right: [-side, CC.rise, 0], three: CC.threeQuarter }[S.view];
    if (S.view === 'top' || !at) { cam.position.set(0, d * 1.15, 0.001); orbit.target.set(0, 0, 0); }
    else { const [a, b, c] = at, l = Math.hypot(a, b, c); cam.position.set((a / l) * d, y + (b / l) * d, (c / l) * d); orbit.target.set(0, y, 0); }
    cam.lookAt(orbit.target); orbit.update();
  }
  function setView(name) { S.view = name; placeCam(); sync(); }

  function buildChips() {
    clothes.replaceChildren();
    for (const p of S.parts ?? []) { const b = btn(p.label, 'chip'); b.dataset.part = p.key; clothes.append(b); }
  }

  // ---------- readouts
  const fmt = (x, u = '') => (x > 0 ? '+' : '') + x.toFixed(1) + u;
  function readout(r, f, n, extra) {
    readEl.replaceChildren();
    if (!r) { readEl.append(el('p', 'insp-note', 'No legs to read.')); return; }
    const g = el('div', 'insp-grid');
    const cell = (t, cls) => g.append(el('span', cls, t));
    cell('', 'h'); cell('Left', 'h l'); cell('Right', 'h r');
    const line = (name, a, b, bad) => { cell(name, 'k'); cell(a, bad?.[0] ? 'bad' : ''); cell(b, bad?.[1] ? 'bad' : ''); };
    line('Knee bend', `${r.L.knee.toFixed(1)}°`, `${r.R.knee.toFixed(1)}°`);
    line('Foot yaw (+ out)', fmt(r.L.yaw, '°'), fmt(r.R.yaw, '°'), [jumpAt(f, 'L'), jumpAt(f, 'R')]);
    line('From centreline', fmt(r.L.off, ' cm'), fmt(r.R.off, ' cm'), [r.L.off < 0, r.R.off < 0]);
    if (r.L.shoe != null) line('Shoe inner edge', fmt(r.L.shoe, ' cm'), fmt(r.R.shoe, ' cm'), [r.L.shoe < 0, r.R.shoe < 0]);
    line('Knee off hip-ankle', fmt(r.L.kneeOut, ' cm'), fmt(r.R.kneeOut, ' cm'));
    readEl.append(g);
    const s = el('p', 'insp-sum');
    s.textContent = `Hips ${r.hip.toFixed(1)} cm · feet ${r.width.toFixed(1)} cm apart · ${f == null ? 'live' : `frame ${f}/${n - 1}`}${extra ?? ''}${r.cross ? ' · FOOT CROSSES' : r.shoeCross ? ' · SHOE EDGE CROSSES' : ''}`;
    if (r.cross) s.classList.add('bad');
    readEl.append(s);
  }
  const jumpAt = (f, leg) => f != null && flags.jump.some((j) => j.f === f && j.leg === leg);
  function flagText() {
    if (S.place === 'street') { flagEl.textContent = 'Live on the street: the game plays the clip. Pause the street to read a frame.'; return; }
    const runs = (list) => { const out = []; for (const f of list) { const l = out[out.length - 1]; if (l && f === l[1] + 1) l[1] = f; else out.push([f, f]); } return out.map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`)).join(', '); };
    const c = (flags.cross.length ? `A foot's middle crosses the centreline: frames ${runs(flags.cross)}` : "No foot's middle crosses the centreline")
      + (flags.shoe?.length ? `; a shoe's inner edge does: frames ${runs(flags.shoe)}` : '; no shoe edge does');
    const j = flags.jump.length ? `Yaw jumps over ${C.yawJump}°: ${flags.jump.map((x) => `f${x.f} ${x.leg} ${fmt(x.d, '°')}`).join(', ')}` : `No foot yaw jump over ${C.yawJump}°`;
    flagEl.textContent = `${c}. ${j}.`;
  }
  function drawStrip(f) {
    const n = reads.length, w = strip.clientWidth || 300, dpr = Math.min(2, window.devicePixelRatio || 1);
    if (strip.width !== Math.round(w * dpr)) strip.width = Math.round(w * dpr);
    const x = strip.getContext('2d'), W = strip.width, H = strip.height; x.clearRect(0, 0, W, H);
    if (!n || S.place === 'street') return;
    const cw = W / n, jumps = new Set(flags.jump.map((j) => j.f)), cross = new Set(flags.cross), shoe = new Set(flags.shoe ?? []);
    for (let i = 0; i < n; i++) {
      x.fillStyle = cross.has(i) ? '#ff5b4d' : jumps.has(i) ? '#f2b64e' : 'rgba(255,255,255,.12)';
      x.fillRect(i * cw + 1, cross.has(i) && jumps.has(i) ? H / 2 : 4, Math.max(1, cw - 2), cross.has(i) && jumps.has(i) ? H / 2 - 4 : H - 8);
      if (cross.has(i) && jumps.has(i)) { x.fillStyle = '#f2b64e'; x.fillRect(i * cw + 1, 4, Math.max(1, cw - 2), H / 2 - 4); }
      if (shoe.has(i)) { x.fillStyle = '#b48cff'; x.fillRect(i * cw + 1, H - 6, Math.max(1, cw - 2), 4); } // a shoe's inner edge past the middle
    }
    if (f != null) { x.strokeStyle = '#fff'; x.lineWidth = 2 * dpr; x.strokeRect(f * cw + 1, 1, Math.max(2, cw - 2), H - 2); }
  }

  // ---------- the controls' state on screen
  function sync() {
    const on = (b, v) => { b.classList.toggle('on', !!v); b.setAttribute('aria-pressed', String(!!v)); };
    bPlay.textContent = S.playing ? '❚❚' : '▶︎';
    bSpeed.textContent = speedName(S.speed);
    phaseRow.hidden = !blendOf(); phaseIn.max = String(Math.max(0, Math.round((clipOf((blendOf()?.phase === 'to' ? blendOf()?.to : blendOf()?.from) ?? 'walk')?.duration ?? 1) * C.fps) - 1)); phaseIn.value = String(S.phase); phaseOut.textContent = `f${S.phase}`;
    cams.querySelectorAll('button').forEach((b) => on(b, b.dataset.view === S.view));
    more.querySelectorAll('[data-place]').forEach((b) => on(b, b.dataset.place === S.place));
    more.querySelectorAll('[data-xray]').forEach((b) => on(b, b.dataset.xray === S.xray));
    more.querySelectorAll('[data-masks]').forEach((b) => on(b, b.dataset.masks === S.masks));
    clothes.querySelectorAll('[data-part]').forEach((b) => on(b, !S.hidden.has(b.dataset.part)));
    on(bSkel, S.skel); on(bLayers, S.layers); bLayers.textContent = `Corrections ${S.layers ? 'on' : 'off'}`;
    // panel levels: full (everything), bar (play bar only), clear (nothing but the person and the Controls pill)
    root.dataset.ui = S.ui; bShow.hidden = S.ui !== 'clear';
    bFold.textContent = S.ui === 'bar' ? '☰' : '⌄'; bMore.hidden = S.ui === 'bar'; bFold.setAttribute('aria-label', S.ui === 'bar' ? 'Unfold the panel' : 'Fold the panel to the play bar');
    more.hidden = !S.more || S.ui !== 'full'; bMore.textContent = S.more ? '▾' : '▴'; bMore.setAttribute('aria-expanded', String(S.more));
    root.classList.toggle('inplace', S.place === 'street');
    for (const b of [bPrevFlag, bBack, bFwd, bNextFlag]) b.disabled = S.place === 'street';
    scrub.disabled = S.place === 'street';
    const list = o.people();
    if (whoSel.options.length !== list.length + (S.id == null ? 1 : 0)) {
      whoSel.replaceChildren(); if (S.id == null) { const op = el('option', null, 'Pick someone…'); op.value = ''; whoSel.append(op); }
      for (const p of list) { const op = el('option', null, p.name); op.value = String(p.id); whoSel.append(op); }
    }
    whoSel.value = S.id == null ? '' : String(S.id);
    flagText(); resize(); dirty = true;
  }

  // ---------- input
  const stepFrame = (d) => { S.playing = false; const n = frames(); S.T = (((frameAt(S.T) + d) % n) + n) % n / C.fps; sync(); };
  const gotoFrame = (f) => { S.playing = false; S.T = f / C.fps; sync(); };
  bPlay.addEventListener('click', () => {
    if (S.place === 'street') { const st = o.street(); S.playing = !S.playing; st?.setPaused(!S.playing); sync(); return; }
    S.playing = !S.playing; if (S.playing) S.T = frameAt(S.T) / C.fps; sync();
  });
  bBack.addEventListener('click', () => stepFrame(-1)); bFwd.addEventListener('click', () => stepFrame(1));
  bPrevFlag.addEventListener('click', () => { const f = nextFlag(flags, frameAt(S.T), frames(), -1); if (f != null) gotoFrame(f); });
  bNextFlag.addEventListener('click', () => { const f = nextFlag(flags, frameAt(S.T), frames(), 1); if (f != null) gotoFrame(f); });
  bSpeed.addEventListener('click', () => { S.speed = C.speeds[(C.speeds.indexOf(S.speed) + 1) % C.speeds.length]; sync(); });
  cams.addEventListener('click', (e) => { const b = e.target.closest('[data-view]'); if (b) setView(b.dataset.view); });
  scrub.addEventListener('input', () => gotoFrame(Number(scrub.value)));
  strip.addEventListener('click', (e) => { const r = strip.getBoundingClientRect(), n = reads.length; if (n && S.place === 'stage') gotoFrame(Math.max(0, Math.min(n - 1, Math.floor((e.clientX - r.left) / r.width * n)))); });
  bMore.addEventListener('click', () => { S.more = !S.more; if (S.more) S.ui = 'full'; setUi(S.ui); });
  bFold.addEventListener('click', () => setUi(S.ui === 'bar' ? 'full' : 'bar'));
  bClear.addEventListener('click', () => setUi('clear'));
  bShow.addEventListener('click', () => setUi(prevUi));
  const onKey = (e) => { if (e.target.closest?.('input,select,textarea') || e.key.toLowerCase() !== 'h' || e.metaKey || e.ctrlKey || e.altKey) return; setUi(S.ui === 'clear' ? prevUi : 'clear'); };
  window.addEventListener('keydown', onKey);
  let prevUi = S.ui === 'clear' ? 'full' : S.ui;
  function setUi(u) { if (!UI_LEVELS.includes(u)) return; if (u !== 'clear') prevUi = u; S.ui = u; saveUi(u); sync(); }
  close.addEventListener('click', () => api.close());
  clipSel.addEventListener('change', () => setClip(clipSel.value));
  phaseIn.addEventListener('input', () => { S.phase = Number(phaseIn.value); scan(); sync(); });
  whoSel.addEventListener('change', () => { if (whoSel.value) api.pick(Number(whoSel.value)); });
  more.addEventListener('click', (e) => {
    const t = e.target.closest('button'); if (!t) return;
    if (t.dataset.place) setPlace(t.dataset.place);
    else if (t.dataset.xray) { S.xray = t.dataset.xray; applyLook(); }
    else if (t.dataset.masks) setMasks(t.dataset.masks);
    else if (t.dataset.part) { S.hidden.has(t.dataset.part) ? S.hidden.delete(t.dataset.part) : S.hidden.add(t.dataset.part); applyLook(); }
    else if (t === bSkel) { S.skel = !S.skel; applyLook(); }
    else if (t === bLayers) { S.layers = !S.layers; scan(); }
    sync();
  });
  function setPlace(p) {
    if (p === 'street') { if (S.id == null || !o.inPlace(S.id)) { p = 'stage'; } }
    if (p === 'stage' && S.place === 'street') o.stage?.();
    S.place = p; S.playing = true; inLast = null; sync();
  }

  // ---------- sizing and the frame loop
  let sw = 0, sh = 0;
  function resize() {
    const w = stageEl.clientWidth, h = stageEl.clientHeight;
    if (!w || !h || (w === sw && h === sh)) return; sw = w; sh = h;
    renderer.setSize(w, h); cam.aspect = w / h; cam.updateProjectionMatrix(); placeCam();
  }
  const ro = new ResizeObserver(() => { resize(); drawStrip(S.playing ? null : frameAt(S.T)); }); ro.observe(stageEl); ro.observe(panel);
  let lastF = -1, dirty = true;
  function frame(now) {
    if (!alive) return;
    const dt = last ? Math.min(0.1, (now - last) / 1000) : 0; last = now;
    if (S.place === 'street') { liveRead(dt); raf = requestAnimationFrame(frame); return; }
    if (fig) {
      if (S.playing) S.T = (S.T + dt * S.speed) % span();
      for (const F of [fig, twin]) poseFig(F, S.T);
      const f = frameAt(S.T);
      if (S.skel) placeMarks();
      if (f !== lastF || dirty) { readout(readLegs(joints(fig)), S.playing ? null : f, frames()); drawStrip(S.playing ? null : f); scrub.value = String(f); lastF = f; dirty = false; }
    }
    resize();
    renderer.render(scene, cam);
    raf = requestAnimationFrame(frame);
  }
  function placeMarks() {
    for (const [k, m] of Object.entries(marks)) { const b = fig.root.getObjectByName(JOINTS[k]); if (b) b.getWorldPosition(m.position); }
    for (const [leg, a, t] of [['L', 'lf', 'lt'], ['R', 'rf', 'rt']]) {
      const p = feetOnFloor[leg].geometry.attributes.position, A = marks[a].position, Tt = marks[t].position, d = new THREE.Vector3().subVectors(Tt, A).setY(0).normalize().multiplyScalar(0.3);
      p.setXYZ(0, A.x, 0.004, A.z); p.setXYZ(1, A.x + d.x, 0.004, A.z + d.z); p.needsUpdate = true;
    }
  }
  /** In place: the measures of the person as the street draws them, and how fast they are turning. */
  function liveRead(dt) {
    const r = S.id != null ? o.street()?.debug?.rootOf?.(S.id) : null;
    const J = r ? joints(null, r) : null;
    if (!J) { S.live = null; readout(null); return; }
    const turn = inLast != null && dt > 0 ? Math.abs(Math.atan2(Math.sin(r.rotation.y - inLast), Math.cos(r.rotation.y - inLast))) / dt * 180 / Math.PI : null;
    inLast = r.rotation.y;
    const rd = readLegs(J); S.live = { read: rd, turn };
    readout(rd, null, 0, turn == null ? '' : ` · turning ${Math.round(turn)}°/s`); drawStrip(null);
  }


  const api = {
    get open() { return alive; },
    get place() { return S.place; },
    /** Inspect this being (a tap on the street, the People list, a menu). */
    pick(id) { if (id == null || !B(id)) return; S.hidden.clear(); if (autoMore) { S.more = false; autoMore = false; } load(id); if (S.place === 'street') o.inPlace(id); },
    close() {
      if (!alive) return; alive = false; cancelAnimationFrame(raf); ro.disconnect();
      window.removeEventListener('keydown', onKey); freeGltf(); orbit.dispose(); skelHelper?.dispose?.();
      scene.traverse((x) => { if (x.isMesh || x.isLine) { if (!x.geometry.userData.shared) x.geometry.dispose(); [].concat(x.material).forEach((m) => m.dispose()); } });
      xrayM.dispose(); renderer.dispose(); renderer.forceContextLoss?.(); root.remove(); o.onClose?.();
    },
    /** For screenshots and tests: the state, the reads and flags, and the controls by name. */
    debug: {
      state: () => ({ id: S.id, model: S.model, clip: S.clip, phase: S.phase, T: S.T, frame: frameAt(S.T), frames: frames(), playing: S.playing, speed: S.speed, xray: S.xray, skel: S.skel, layers: S.layers, masks: S.masks, hidden: [...S.hidden], parts: (S.parts ?? []).map((p) => ({ key: p.key, label: p.label })), view: S.view, place: S.place, ui: S.ui }),
      /** each mesh's design tint as drawn (tools/street/inspect_shots.cjs: a design must reach the inspector) */
      tints: () => (fig?.meshes ?? []).map((m) => { const mt = mat0.get(m), t = mt?.userData?.tint; return { name: m.name, color: t ? `#${t.color.getHexString()}` : null, keyed: String(mt?.customProgramCacheKey?.() ?? '').includes('tint') }; }),
      reads: () => reads, live: () => S.live ?? null, flags: () => flags, read: () => (fig ? readLegs(joints(fig)) : null),
      ready: () => !!fig && wait.hidden,
      clip: (c) => setClip(c), phase: (f) => { S.phase = f; scan(); sync(); }, frame: (f) => gotoFrame(f), view: (v) => setView(v), xray: (x) => { S.xray = x; applyLook(); sync(); },
      skeleton: (on) => { S.skel = !!on; applyLook(); sync(); }, layers: (on) => { S.layers = !!on; scan(); sync(); }, masks: (m) => setMasks(m),
      look: (pos, at) => { S.view = 'free'; cam.position.set(...pos); orbit.target.set(...at); cam.lookAt(orbit.target); orbit.update(); sync(); },
      hide: (keys) => { S.hidden = new Set(keys); applyLook(); sync(); }, more: (on) => { S.more = !!on; sync(); }, speed: (s) => { S.speed = s; sync(); }, place: (p) => setPlace(p), ui: (u) => setUi(u),
    },
  };
  sync(); raf = requestAnimationFrame(frame);
  if (o.id != null && B(o.id)) load(o.id); else { wait.textContent = 'Pick someone under More ▴, or tap them on the street.'; S.more = true; autoMore = true; sync(); }
  return api;
}
