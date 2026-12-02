// Down on the street: Behind, Eyes and Explore walk the real town, the same one the City view shows from above
// (town.js builds it from the map; town_plan.js says where the doors are and where people can walk).
// Townsfolk stand where the sim puts them: inside a building they are indoors (hidden); when the sim sends them
// somewhere they come out of that building's door and walk the streets to the next door, and go in.
// Movement, cameras, picking: the shared 3D engine (vendor/3d_engine). Loaded lazily; never in the Play or demo builds.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { setBase, loadSky, streetMaterials, texturesReady, makeComposer, PHONE, BUDGET, releaseScene, uploadAndFree, rng, shadowClock } from './street3d.js';
import { makePlan, nearestWalkable, cameraClamp, placeOf } from './town_plan.js';
import { createWalkers } from './town_walkers.js';
import { beingById } from '../engine/mold.js';
import { buildTown, townMaterials, createCrowd, skyAt, TOWN_ART } from './town.js';
import { CAMERA, createRig, makeAgent, setGait, goTo, step as navStep, steer, createStick, stickToWorld, PICK, toNdc, pickColumn, pickGround } from '../vendor/3d_engine/index.js';
import { STICK_UI, STICK_PREFS, onStickSide, isTap, groundTap } from './stick_input.js';
import { buildRoom } from './interior_view.js';
import { createTalks, talkSpot, BODY } from './body_map.js';
import { createRide } from './street_ride.js'; // vehicles, traffic and ladders
import { createDollhouse } from './dollhouse.js';
import { WALLS, wallModeOf, roomCameraBox } from './walls.js';
import { createRoomCut } from './room_cut.js';
import { createMinimap, MINIMAP } from './minimap.js';
import { interiorSpecOf, assignSpots, activityOf, exitPoint, doorWalkedInto, walkingOut, roomPath, nearestFree, roomCamera, settleCrowd, clearPoint, legRoom, bodyAt, roomFrame, ghostRoom, INSIDE } from './interior_plan.js';

/** Day and night on the street (the town's own lights come from town.js; this is the sky and the frame). */
export const DAYLIGHT = { dim: 0.55, skyDim: 0.85, fogDim: 0.8 };

export const STREET = {
  exposure: 0.95,
  fov: 52,
  glass: { opacity: 0.14, env: 0.7 }, // shop windows down here: clear enough to see the room behind
  dpr: { small: 1.25, big: 1.5 }, // small: a phone (the engine's PHONE, one test for textures, AO and everything else here)
  fog: { color: 0xb6c0c8, density: 0.0042 },
  shadow: { size: 4096, box: 30 }, // the sun's shadow box (m) follows whoever the camera is with
  hills: { r: 240, h: 16 }, // a ring of low hills far beyond the town, so the horizon isn't the land's edge
  personScale: 1, kidScale: 0.7, // true scale down here
  near: { small: 14, big: 28 }, // the nearest this many people are rigged and animated, the rest are baked poses
  drawDist: 110, // m: people further than this aren't drawn
  groundEye: 0.15, // the camera can come down to this height (m) above the street, no lower
  lookHeight: 1.35, // m: the camera clamp measures from this high on the person it looks at
  camRise: [0, 1.5, 3, 5, 8], // m: how far the chase camera may rise to see past a wall that's in its way
  syncEvery: 300, // ms between reads of the sim (who goes in, who comes out, who sets off where)
  ring: { r: 0.42, color: 0xd9b45b },
  pin: { r: 0.3, color: 0xf4efe3 }, // where you tapped to go
  // inside a place (interior_view.js): a fade between the street and the room, who's drawn rigged, how seats are tapped
  inside: { fade: 260, near: { small: 14, big: 24 }, seat: { halfWidth: 0.34, over: 0.55 }, door: { depth: 0.15 }, seatedDrop: 0.42, lookHeight: 1.2, walkIn: 1.8, rise: 1.8, fov: 62, closeEnough: 0.7, ghostWall: 0.3 }, // ghostWall: m the Explore ghost's eye keeps inside the walls // rise: m the chase camera climbs when the walls pull it in close
  sittable: ['sit', 'pray', 'drink', 'work'], // spot verbs with a seat you can take
  // bodies (body_map.js decides what they do): where a head is (m above the feet standing, above the seat sitting),
  // how fast someone turns to face whoever they're talking to (rad/s)
  head: { stand: 1.58, seat: 0.8, lie: 0.25 }, turn: 5,
  // the camera's own controls (game side; the engine's rig keeps its limits, CAMERA.lift and CAMERA.zoom):
  // lift: held arrows glide the Explore eye up or down, easing in over accel s to max m/s and out over release s; a
  // quick tap nudges it by `nudge` m, eased (rate 1/s); a step moves at most maxDt s of glide, so a slow frame never
  // jumps; a two-finger vertical drag sets a target the eye follows (damp 1/s), not 1:1
  lift: { max: 2, accel: 0.5, release: 0.35, nudge: 0.25, nudgeRate: 7, maxDt: 0.02, damp: 6, tap: 0.12 },
  // zoom: held +/- zoom smoothly at `rate` (log units per second, eased in over accel s); one per camera mode, remembered
  zoom: { rate: 0.9, accel: 0.3, maxDt: 0.05 },
  convertPinchMs: 900, // a second finger on the stick's side this soon after a stick touch that hasn't moved turns both into a pinch
  talkTries: [0, 0.5, -0.5, 1, -1, 1.6, -1.6, 3.14], talkSnap: 0.15, // rad round the other to look for open ground to stand on; how far off it may be (m)
};
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const angleTo = (h, want) => { let d = want - h; d = Math.atan2(Math.sin(d), Math.cos(d)); return d; };

/**
 * Mount the live street into host. o: { base, world: () => the world, being (who to follow first), mode, streetsX,
 * streetsY, short (place key -> sign name), timeScale, hour, onReady, onPick(id, {inside}), onDoor({place, x, z, inside}),
 * onInside(place or null), onMoved(state), onLost, onThing({kind, id, title, verbs}) (a vehicle or ladder tapped) }. Returns the controller (setMode, follow, select, setGait, walkTo,
 * goIn, enter, leave, setStick, ...). o.stick: the move-stick settings (stick_input.js STICK_PREFS).
 */
export async function mountStreet(host, o) {
  const { base, onReady, onPick, onDoor, onMoved, onLost, onInside } = o;
  const timeScale = o.timeScale ?? (() => 1);
  setBase(base);
  const W0 = o.world();
  const plan = makePlan(W0, { streetsX: o.streetsX, streetsY: o.streetsY });
  const small = PHONE; // the engine's test (vendor/3d_engine/budget.js), so a screen never gets phone textures with desktop AO
  const W = () => host.clientWidth, H = () => host.clientHeight;
  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, small ? STREET.dpr.small : STREET.dpr.big)); renderer.setSize(W(), H());
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = STREET.exposure;
  renderer.shadowMap.enabled = true; const shadows = shadowClock(renderer); // phones: PCF, redrawn every few frames
  renderer.domElement.className = 'street3d'; host.appendChild(renderer.domElement);
  let alive = true;
  try {
    const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    const scene = new THREE.Scene();
    const sky = await loadSky();
    scene.background = sky.hdr; scene.environment = sky.hdr;
    const fog = new THREE.FogExp2(STREET.fog.color, STREET.fog.density); scene.fog = fog;
    const M = townMaterials(streetMaterials(aniso), aniso, { glass: STREET.glass });
    const gl = new GLTFLoader(); // no meshopt/draco: their decoders need WebAssembly, which the host CSP forbids
    const T = await buildTown(W0, plan, M, { base, gl, short: o.short, propGrid: 0, parked: false });
    scene.add(T.group);
    const mid = { x: plan.W * plan.U / 2, z: plan.H * plan.U / 2 };
    { // far hills and the plain under them
      const hills = new THREE.Mesh(new THREE.CylinderGeometry(STREET.hills.r, STREET.hills.r, 60, 64, 4, true), M.hills);
      const hp = hills.geometry.attributes.position, hr = rng(3);
      for (let i = 0; i < hp.count; i++) { const y = hp.getY(i); if (y > 0) { const a = Math.atan2(hp.getZ(i), hp.getX(i)); hp.setY(i, 4 + STREET.hills.h * (0.5 + 0.5 * Math.sin(a * 3 + 1)) * (0.6 + 0.4 * Math.sin(a * 11)) + hr() * 3); } else hp.setY(i, -2); }
      hills.geometry.computeVertexNormals(); hills.material.side = THREE.BackSide; hills.position.set(mid.x, 0, mid.z); scene.add(hills);
      const plain = new THREE.Mesh(new THREE.CircleGeometry(STREET.hills.r + 10, 48), M.ground); plain.rotation.x = -Math.PI / 2; plain.position.set(mid.x, -0.05, mid.z); plain.receiveShadow = true; scene.add(plain);
    }
    // light: the same sun, moon and lit windows as the City view
    const sun = new THREE.DirectionalLight(0xfff0dc, TOWN_ART.sun); sun.castShadow = true;
    const sm = PHONE ? BUDGET.shadow : STREET.shadow.size; sun.shadow.mapSize.set(sm, sm);
    const sc = sun.shadow.camera; sc.left = sc.bottom = -STREET.shadow.box; sc.right = sc.top = STREET.shadow.box; sc.near = 1; sc.far = 160;
    sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.03; sun.shadow.radius = 2;
    scene.add(sun, sun.target);
    const moon = new THREE.HemisphereLight(0x8aa0d8, 0x2a2a30, 0); scene.add(moon);
    const burnLight = new THREE.PointLight(0xff7a30, 0, 30, 2); scene.add(burnLight);
    // the townsfolk and the markers live in one group that goes wherever the camera is: the street, or a room
    const folk = new THREE.Group(); scene.add(folk);
    const crowd = createCrowd(folk, { gl, base, alive: () => alive });

    const cam = new THREE.PerspectiveCamera(STREET.fov, W() / H(), 0.08, 900);
    const comp = makeComposer(renderer, scene, cam, W() * renderer.getPixelRatio(), H() * renderer.getPixelRatio(), { ao: BUDGET.ao });
    const grade = comp.passes.find((q) => q.uniforms?.vig);

    // ---- the townsfolk on foot: one walker per being, driven by the sim (town_walkers.js)
    const walkers = createWalkers(plan, o.world);
    // walls Up / Cutaway / Down (web/walls.js): the town's buildings cut away round you, rooms open like a dollhouse
    let walls = wallModeOf(o.walls);
    // the minimap (web/minimap.js): on in Explore, an option in Behind and Eyes (o.minimap: { explore, street, north })
    let mmPrefs = { ...MINIMAP.prefs, ...(o.minimap ?? {}) };
    const mmNames = plan.places.filter((pp) => pp.door).map((pp) => ({ id: pp.id, x: pp.door.sx, z: pp.door.sz, text: o.short?.[pp.key] ?? pp.name }));
    const mm = createMinimap(host, { plan, small, names: mmNames, prefs: { on: false, north: mmPrefs.north },
      onJump: (x, z) => { if (inside && !inside.me.ghost) return; if (inside) leaveNow({ ghost: true }); walkTo(x, z); o.onMap?.({ x, z }); },
      onPlace: (id) => { const pp = placeOf(plan, id); if (!pp?.door) return; if (rig.mode === 'explore') { if (inside) leaveNow({ ghost: true }); walkTo(pp.door.sx, pp.door.sz); } else goIn(id); o.onMap?.({ place: id }); } });
    const mmOn = () => (rig.mode === 'explore' ? mmPrefs.explore : mmPrefs.street);
    function mmSync() { mm.set({ on: mmOn(), north: mmPrefs.north }); host.classList.toggle('mm-on', mmOn()); }
    const doll = createDollhouse({ plan, world: o.world, M, T, parent: scene, small, sittable: STREET.sittable, syncEvery: STREET.syncEvery, indoors: (id, pid) => walkers.get(id)?.inside === pid });
    doll.setMode(walls);
    let wantSeat = null; // a seat tapped in an open room: once you're in, you take it
    const B = (id) => beingById(o.world(), id); // the engine's id -> being Map (beings are only appended), not a scan per walker per frame
    // who is talking to whom (body_map.js): the sim's encounters, and events acted out for Watch
    const talks = createTalks(); let sclock = 0; // s: the street clock (stops when the game is paused)
    const hourNow = () => (o.hour ? o.hour() : 12);
    const placeAt = (id) => (id == null ? null : o.world().places.find((q) => q.id === id));
    let target = walkers.setTarget(o.being?.id ?? o.world().beings.find((x) => !x.gone)?.id);
    // the explorer: a bodiless agent for the Explore camera
    // a ghost: through walls, people and vehicles, nobody steers round it, never bounded (the engine's nav `ghost`)
    const explorer = makeAgent({ x: target.agent.x, z: target.agent.z, heading: 0, gait: 'stop' }); explorer.ghost = true;
    const NOBODY = [], soloExplorer = [explorer]; // the street's crowd step takes no extra agents; the explorer steps alone
    // the rooms the ghost can float into: each enterable place's room, lined up on its door (interior_plan.js)
    const ghostFrames = plan.places.map((pp) => { const spec = interiorSpecOf(pp, W0.places.find((q) => q.id === pp.id)); return spec ? roomFrame(pp, spec) : null; }).filter(Boolean);
    const frameOf = (id) => ghostFrames.find((f) => f.id === id) ?? null;
    // ---- markers: a brass ring under whoever is selected, a small pale ring where you tapped to go
    const ringOf = (r, color) => { const m = new THREE.Mesh(new THREE.RingGeometry(r - 0.05, r, 48), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85, depthWrite: false })); m.rotation.x = -Math.PI / 2; m.visible = false; folk.add(m); return m; };
    const ring = ringOf(STREET.ring.r, STREET.ring.color), pin = ringOf(STREET.pin.r, STREET.pin.color);
    const rig = createRig(); rig.setMode(o.mode === 'pov' ? 'pov' : o.mode === 'explore' ? 'explore' : 'behind');
    mmSync();
    const ride = createRide({ plan, walkers, parent: scene, M, rig, stickClimb: () => prefs.move === 'stick', horse: { gl, base }, target: () => target, onThing: o.onThing, onChange: () => onMoved?.(state()), walkTo: (x, z) => walkTo(x, z), pin: (x, y, z) => { pin.position.set(x, y, z); pin.visible = x != null; } });
    let picked = null;
    let inside = null, goingIn = null, fading = false, cur = scene; // the room you're in (see enterNow), a door you're walking to go in by
    const controlled = () => (inside ? inside.me : rig.mode === 'explore' ? explorer : target.agent);
    // ---- input. With the move stick (the default): a thumb down on the stick's side (STICK_UI.side of the width) puts a
    // floating stick under it and drags move whoever you control; every other finger looks around (one drags, two
    // pinch), so stick and camera work together. A touch that doesn't move past PICK.slop is a tap, on either side.
    // Moving by tapping instead: every finger looks around or taps, as before.
    const el = renderer.domElement, touches = new Map(); // pointerId -> { x, y, role: 'stick' | 'look', down, moved }
    let prefs = { ...STICK_PREFS, ...(o.stick ?? {}) }, stickId = null;
    const stick = createStick(), stickEl = document.createElement('div'), knobEl = document.createElement('i');
    stickEl.className = 'movestick'; stickEl.setAttribute('aria-hidden', 'true'); stickEl.append(knobEl); host.appendChild(stickEl);
    const SR = stick.cfg.radius, KD = SR * 2 * STICK_UI.knob; // CSSOM, not style attributes (the host CSP)
    stickEl.style.width = stickEl.style.height = `${SR * 2}px`; knobEl.style.width = knobEl.style.height = `${KD}px`;
    function drawStick() {
      const v = stick.view();
      stickEl.style.transform = `translate(${(v.bx - SR).toFixed(1)}px, ${(v.by - SR).toFixed(1)}px)`;
      knobEl.style.transform = `translate(${(v.kx - v.bx + SR - KD / 2).toFixed(1)}px, ${(v.ky - v.by + SR - KD / 2).toFixed(1)}px)`;
    }
    const stickLive = () => prefs.move === 'stick'; // walking, driving (throttle and steering) and climbing alike
    let stickDrove = false; // the stick is driving: letting go lets the vehicle coast
    function stickUp() { if (stickId == null) return; stickId = null; stick.end(); drawStick(); stickEl.classList.remove('on'); if (stickDrove) { stickDrove = false; ride.pad(0, 0); } }
    const looks = () => { const L = []; for (const t of touches.values()) if (t.role === 'look') L.push(t); return L; };
    const pinchD = (L) => Math.hypot(L[0].x - L[1].x, L[0].y - L[1].y);
    const pinchY = (L) => (L[0].y + L[1].y) / 2;
    el.addEventListener('webglcontextlost', (e) => { e.preventDefault(); if (alive) onLost?.(); });
    el.addEventListener('pointerdown', (e) => {
      const r = el.getBoundingClientRect(), lx = e.clientX - r.left, ly = e.clientY - r.top;
      const role = stickId == null && stickLive() && onStickSide(lx, r.width, prefs) ? 'stick' : 'look';
      const t = { x: e.clientX, y: e.clientY, role, down: { x: e.clientX, y: e.clientY }, moved: false, at: performance.now() };
      if (role === 'look' && stickId != null) { // a second finger: if the stick touch is fresh and still, both are a pinch (zoom works anywhere)
        const st = touches.get(stickId);
        if (st && !st.moved && t.at - st.at < STREET.convertPinchMs && onStickSide(lx, r.width, prefs)) { stickUp(); st.role = 'look'; } // both fingers on the stick's side: a pinch; a thumb on each side stays stick + look
      }
      touches.set(e.pointerId, t); el.setPointerCapture?.(e.pointerId);
      if (role === 'stick') { stickId = e.pointerId; stick.start(lx, ly); drawStick(); stickEl.classList.add('on'); return; }
      const L = looks();
      if (L.length === 2) { rig.pinchStart(pinchD(L)); cctl.pinch = { y: pinchY(L), lift: rig.lift }; for (const q of L) q.moved = true; return; }
      if (L.length === 1) rig.dragStart(e.clientX, e.clientY);
    });
    el.addEventListener('pointermove', (e) => {
      const t = touches.get(e.pointerId); if (!t) return;
      t.x = e.clientX; t.y = e.clientY; if (!t.moved && !isTap(t.down, t, PICK.slop)) t.moved = true;
      if (t.role === 'stick') { const r = el.getBoundingClientRect(); stick.move(e.clientX - r.left, e.clientY - r.top); drawStick(); return; }
      const L = looks();
      if (L.length >= 2) { rig.pinchMove(pinchD(L)); if (cctl.pinch && rig.mode === 'explore') cctl.liftTo = Math.max(CAMERA.lift.min, Math.min(CAMERA.lift.max, cctl.pinch.lift + (rig.invert.y ? -1 : 1) * (cctl.pinch.y - pinchY(L)) * CAMERA.lift.perPx)); return; }
      rig.dragMove(e.clientX, e.clientY);
    });
    const lift = (e) => {
      const t = touches.get(e.pointerId); if (!t) return;
      const was = looks().length; touches.delete(e.pointerId);
      const tapped = e.type === 'pointerup' && !t.moved;
      if (t.role === 'stick') { stickUp(); if (tapped) tap(e.clientX, e.clientY); return; }
      if (was === 2) { rig.pinchEnd(); cctl.pinch = null; saveZoom(); return; }
      rig.dragEnd(); if (tapped && was === 1) tap(e.clientX, e.clientY);
    };
    el.addEventListener('pointerup', lift); el.addEventListener('pointercancel', lift);
    el.addEventListener('wheel', (e) => { e.preventDefault(); rig.pinchStart(100); rig.pinchMove(100 * Math.exp(-e.deltaY / 400)); rig.pinchEnd(); saveZoom(); }, { passive: false });
    // ---- the camera's own controls: glide the Explore eye up and down, zoom with +/- (STREET.lift, STREET.zoom)
    const cctl = { held: 0, liftHold: 0, liftV: 0, nudge: 0, liftTo: null, pinch: null, zoomHold: 0, zoomV: 0 };
    let zooms = { ...(o.zooms ?? {}) }; // per camera mode, remembered by the app (onZoom)
    function setZoom(z) { const from = rig.zoom; if (!(from > 0)) return; rig.pinchStart(100); rig.pinchMove(100 * z / from); rig.pinchEnd(); }
    function saveZoom() { zooms = { ...zooms, [rig.mode]: +rig.zoom.toFixed(3) }; o.onZoom?.(zooms); }
    if (zooms[rig.mode]) setZoom(zooms[rig.mode]);
    function camControls(dt) {
      const Lc = STREET.lift, Z = STREET.zoom;
      // lift: velocity eases toward the held direction, a tap's nudge eases out, a two-finger drag's target is followed
      const ld = Math.min(dt, Lc.maxDt); if (cctl.liftHold) cctl.held += ld; // held: glide seconds the arrow has been held (tests)
      if (cctl.liftHold) cctl.liftV = Math.max(-Lc.max, Math.min(Lc.max, cctl.liftV + cctl.liftHold * (Lc.max / Lc.accel) * ld));
      else if (cctl.liftV) { const dv = (Lc.max / Lc.release) * ld; cctl.liftV = Math.abs(cctl.liftV) <= dv ? 0 : cctl.liftV - Math.sign(cctl.liftV) * dv; }
      let dy = cctl.liftV * ld;
      if (cctl.nudge) { const m = cctl.nudge * (1 - Math.exp(-Lc.nudgeRate * ld)); dy += Math.abs(cctl.nudge) < 0.002 ? cctl.nudge : m; cctl.nudge = Math.abs(cctl.nudge) < 0.002 ? 0 : cctl.nudge - m; }
      if (cctl.liftTo != null) { const d = cctl.liftTo - rig.lift; dy += d * (1 - Math.exp(-Lc.damp * ld)); if (!cctl.pinch && Math.abs(d) < 0.005) cctl.liftTo = null; }
      if (dy && rig.mode === 'explore') rig.raise(dy / CAMERA.lift.step);
      // zoom: held +/- (log rate, eased in)
      const zd = Math.min(dt, Z.maxDt), want = cctl.zoomHold * Z.rate;
      cctl.zoomV += (want - cctl.zoomV) * Math.min(1, zd / Z.accel);
      if (!cctl.zoomHold && Math.abs(cctl.zoomV) < 1e-3) { if (cctl.zoomV) { cctl.zoomV = 0; saveZoom(); } }
      else setZoom(Math.max(CAMERA.zoom.min, Math.min(CAMERA.zoom.max, rig.zoom * Math.exp(cctl.zoomV * zd))));
    }
    const doorItems = plan.doors.map((d) => ({ x: d.x, y: T.onTop(d.x, d.z), z: d.z, halfWidth: plan.C.door.halfWidth, height: plan.C.door.height, d }));
    const shown = []; // who is drawn this frame: [{ w, x, y, z }]
    const still = (w) => !w.route && !w.wantRoute && !w.agent.dest && !w.agent.cruise && !(w.agent.steerV > 0);
    /** Out of doors: two people talking stand BODY.talk.dist apart; someone indoors steps out of the door to talk. */
    function talkOut() {
      for (const [id, tk] of talks.all) {
        if (tk.role !== 0 || tk.with == null) continue;
        let anchor = walkers.get(id), mover = walkers.get(tk.with); if (!anchor || !mover) continue;
        if (mover === target || (mover.inside == null && anchor.inside != null)) [anchor, mover] = [mover, anchor];
        if (anchor.inside != null || !still(anchor) || mover.meeting || (mover === target && target.ctl)) continue;
        if (mover.inside == null && (!still(mover) || Math.hypot(mover.agent.x - anchor.agent.x, mover.agent.z - anchor.agent.z) > BODY.talk.reach)) continue;
        if (mover.inside != null && B(mover.id)?.at !== B(anchor.id)?.at) continue; // indoors somewhere else
        const from = mover.inside != null ? { x: anchor.agent.x + Math.sin(anchor.agent.heading), z: anchor.agent.z + Math.cos(anchor.agent.heading) } : mover.agent;
        walkers.meet(mover.id, standTo(anchor.agent, from), tk.until != null); // a Watched event cuts straight to the two of them together
      }
      for (const w of walkers.all.values()) if (w.meeting && !talks.of(w.id)) walkers.part(w.id);
    }
    /** Where to stand to talk to a (from the side of `from`): BODY.talk.dist away on open ground, trying round a tree or a post. */
    function standTo(a, from) {
      const base = talkSpot(a, from), dx = base.x - a.x, dz = base.z - a.z;
      for (const k of STREET.talkTries) {
        const c = Math.cos(k), s = Math.sin(k), x = a.x + dx * c + dz * s, z = a.z - dx * s + dz * c, q = nearestWalkable(plan, x, z);
        if (Math.hypot(q.x - x, q.z - z) < STREET.talkSnap) return { x: q.x, z: q.z, heading: Math.atan2(a.x - q.x, a.z - q.z) };
      }
      return base;
    }
    /** Face whoever they're talking to (agent a, partner p), turning at STREET.turn. */
    function face(a, p, dt) { const d = angleTo(a.heading, Math.atan2(p.x - a.x, p.z - a.z)); a.heading += Math.sign(d) * Math.min(Math.abs(d), STREET.turn * dt); }
    const headAt = (x, y, z, sc, sit) => ({ x, y: y + (sit != null ? sit + STREET.head.seat : STREET.head.stand) * sc, z });
    function tap(cx, cy) {
      const ndc = toNdc(cx, cy, el.getBoundingClientRect());
      if (fading) return;
      if (inside) { tapInside(ndc); return; }
      const who = pickColumn(cam, shown.filter((s) => !(rig.mode === 'pov' && s.w === target)), ndc);
      if (who) { onPick?.(who.w.id); return; }
      const inRoom = walls !== 'up' ? doll.pick(cam, ndc) : null; // the open rooms: someone in there, or a free seat
      if (inRoom?.kind === 'person') { onPick?.(inRoom.id, { inside: true, place: inRoom.place }); return; }
      if (inRoom?.kind === 'seat') { wantSeat = { place: inRoom.place, name: inRoom.name }; if (!goIn(inRoom.place)) wantSeat = null; return; }
      if (rig.mode !== 'explore' && ride.tap(cam, ndc)) return;
      const door = pickColumn(cam, doorItems, ndc);
      if (door) { const p = o.world().places.find((q) => q.id === door.d.placeId); if (p) { onDoor?.({ place: { id: p.id, name: p.name }, x: door.d.sx, z: door.d.sz }); return; } }
      const g = pickGround(cam, ndc, plan.C.road.curb * 0.5);
      if (g && groundTap(prefs, rig.mode) !== 'none') { goingIn = null; walkTo(g.x, g.z); } // with the stick, a tap on the street doesn't walk you
    }
    /** Send whoever you're moving to (x, z): round the buildings, along the streets. The explorer jumps there. */
    function walkTo(x, z, gait) {
      if (inside) { walkInside(x, z, gait); return; }
      if (rig.mode !== 'explore' && ride.walkTo(x, z, gait)) return;
      if (rig.mode === 'explore') { // the ghost jumps there, walls or no walls (into a building: its room, next frame)
        explorer.heading = Math.atan2(x - explorer.x, z - explorer.z) - rig.yaw; explorer.x = x; explorer.z = z; explorer.dest = null; explorer.steerV = 0; rig.snap(); return;
      }
      const s = walkers.walkTo(x, z, gait); if (!s) return;
      pin.position.set(s.x, T.onTop(s.x, s.z) + 0.02, s.z); pin.visible = true; onMoved?.(state());
    }

    // ---- inside a place: its room in a scene of its own (interior_view.js), swapped in behind a short fade, so the
    // phone keeps one renderer and one WebGL context. You come in at the door; the townsfolk the sim puts here sit,
    // stand and work at the room's spots; you leave by the same door and stand on the pavement outside it.
    const veil = document.createElement('div'); veil.className = 'streetveil'; host.appendChild(veil);
    function setScene(sc) { for (const p of comp.passes) if (p.scene) p.scene = sc; sc.add(folk); cur = sc; }
    function fade(fn) {
      if (fading) return; fading = true; veil.classList.add('on');
      setTimeout(() => { try { if (alive) fn(); } finally { veil.classList.remove('on'); fading = false; } }, STREET.inside.fade);
    }
    const mover = (agent) => ({ agent, route: null });
    function follow(x, pts, gait) { x.route = pts.length ? pts : null; x.agent.fixed = false; if (x.route) goTo(x.agent, x.route[0].x, x.route[0].z, gait); }
    function next(x) { if (x.route && x.route.length > 1) { x.route.shift(); goTo(x.agent, x.route[0].x, x.route[0].z); return false; } x.route = null; return true; }
    function settle(f) { // at their spot: on the seat, or standing there
      const a = f.agent, s = f.a; a.dest = null; a.fixed = true; a.heading = s.heading;
      if (s.pose === 'sit') { a.x = s.seat.x; a.z = s.seat.z; f.seated = true; } else { a.x = s.x; a.z = s.z; }
    }
    /** how: { ghost: true } = the Explore ghost floated in through a wall: it stands where it was, in the room's frame. */
    function enterNow(id, how = null) {
      const pp = placeOf(plan, id), wp = o.world().places.find((q) => q.id === id), spec = interiorSpecOf(pp, wp);
      if (!spec || inside) return false;
      const R = buildRoom(spec, M), d = R.room.door;
      const me = makeAgent({ x: d.inside.x, z: d.inside.z, heading: Math.PI, gait: 'walk' });
      const body = rig.mode !== 'explore';
      me.ghost = !body;
      const gf = how?.ghost && !body ? roomFrame(pp, spec) : null;
      if (body) walkers.hold(true);
      inside = { id, name: wp.name, pp, R, me, mx: mover(me), body, folk: new Map(), first: true, seat: null, wantSeat: null, cut: createRoomCut(R.room) };
      { const g = new THREE.Mesh(new THREE.CircleGeometry(WALLS.room.pull + Math.max(R.room.size.w, R.room.size.d), 32), new THREE.MeshStandardMaterial({ color: WALLS.room.ground, roughness: 1 })); // the ground round the room, seen past lowered walls
        g.rotation.x = -Math.PI / 2; g.position.y = -0.11; g.name = 'cut_ground'; R.scene.add(g); inside.ground = g; inside.cut.snap({ x: d.inside.x, z: d.inside.z + 3 }, walls); g.visible = walls !== 'up'; }
      goingIn = null; pin.visible = false; ring.visible = false; lastSync = -1e9;
      setScene(R.scene); syncInside(); rig.snap();
      const step0 = nearestFree(R.grid, d.inside.x, d.inside.z - STREET.inside.walkIn); // a few steps in, so the camera has room behind you
      if (gf) { const q = gf.toRoom(explorer.x, explorer.z); me.x = q.x; me.z = q.z; me.heading = gf.hToRoom(explorer.heading); me.steerV = explorer.steerV ?? 0; explorer.steerV = 0; } // the view carries on where it was
      else if (rig.mode !== 'explore') follow(inside.mx, roomPath(R.grid, me, step0), 'walk'); else { me.x = step0.x; me.z = step0.z; }
      if (wantSeat?.place === id) { const s = R.room.spots.find((q) => q.name === wantSeat.name); if (s && seatFree(s)) sitOn(s); } wantSeat = null; // a seat tapped from the street, in the open room
      onInside?.({ id, name: wp.name }); onMoved?.(state());
      return true;
    }
    /** how: { ghost: true } = the Explore ghost floated out through a wall: back on the street at that point, not the door. */
    function leaveNow(how = null) {
      if (!inside) return;
      const ex = exitPoint(inside.pp), gf = how?.ghost && inside.me.ghost ? frameOf(inside.id) : null;
      if (inside.body) walkers.hold(false, ex);
      if (gf) { const me = inside.me, q = gf.toStreet(me.x, me.z); explorer.x = q.x; explorer.z = q.z; explorer.heading = gf.hToStreet(me.heading); explorer.steerV = me.steerV ?? 0; }
      else { explorer.x = ex.x; explorer.z = ex.z; explorer.heading = ex.heading - rig.yaw; explorer.steerV = 0; }
      explorer.dest = null; explorer.cruise = false;
      setScene(scene); inside.ground.geometry.dispose(); inside.ground.material.dispose(); inside.R.dispose(); inside = null; rig.snap();
      onInside?.(null); onMoved?.(state());
    }
    const enter = (id) => fade(() => enterNow(id));
    const leave = () => fade(leaveNow);
    /** Read the sim for the room: who has come in (to their spot), who is leaving (out of the door). */
    function syncInside() {
      const I = inside, R = I.R, w = o.world(), place = w.places.find((q) => q.id === I.id), hour = o.hour ? o.hour() : 12;
      const here = new Set();
      for (const b of w.beings) if (!b.gone && b.at === I.id && b.goal === I.id && !(I.body && b.id === target.id)) here.add(b.id);
      for (const f of I.folk.values()) if (!here.has(f.id) && !f.leaving) { f.leaving = true; f.seated = false; follow(f, roomPath(R.grid, f.agent, R.room.door.inside), 'walk'); }
      const room = INSIDE.cap - I.folk.size;
      const fresh = [...here].filter((id) => !I.folk.has(id)).slice(0, Math.max(0, room)).map((id) => ({ id, activity: activityOf(B(id), place, hour) }));
      if (fresh.length) {
        const live = [...I.folk.values()].filter((f) => !f.leaving);
        const taken = live.map((f) => f.a.spot).filter(Boolean).concat(I.seat ? [I.seat.name] : []);
        const at = live.map((f) => bodyAt(f.a)).concat(I.body ? [{ x: I.me.x, z: I.me.z }] : []); // nobody is put down on top of anyone, you included
        for (const a of assignSpots(R.room, fresh, { taken, at })) {
          const d = clearPoint(R.grid, [I.me, ...[...I.folk.values()].map((q) => q.agent)], R.room.door.inside.x, R.room.door.inside.z), f = { id: a.id, a, agent: makeAgent({ x: d.x, z: d.z, heading: Math.PI, id: a.id }), route: null, seated: false, leaving: false };
          if (I.first) settle(f); else follow(f, roomPath(R.grid, f.agent, a), 'walk'); // already here when you came in, or coming in now
          I.folk.set(a.id, f);
        }
      }
      I.first = false;
      talkIn();
    }
    /** Inside: two people talking face each other BODY.talk.dist apart; the one standing walks over (seated pairs stay put). */
    function talkIn() {
      const I = inside, R = I.R;
      const meF = I.body ? { id: target.id, agent: I.me, me: true, get seated() { return !!I.seat; } } : null;
      const get = (id) => I.folk.get(id) ?? (meF && id === meF.id ? meF : null);
      for (const [id, tk] of talks.all) {
        if (tk.role !== 0 || tk.with == null) continue;
        const a = get(id), b = get(tk.with); if (!a || !b || a.leaving || b.leaving || a.talkGo || b.talkGo) continue;
        const m = [b, a].find((x) => !x.me && !x.seated && !x.route); if (!m) continue; // both sat down: they talk across the table
        const anchor = m === b ? a : b, ap = anchor.agent;
        if (Math.hypot(m.agent.x - ap.x, m.agent.z - ap.z) > BODY.talk.reach) continue;
        const sp = talkSpot(ap, m.agent), others = [I.me, ...[...I.folk.values()].map((q) => q.agent)].filter((q) => q !== m.agent && q !== ap);
        const q = clearPoint(R.grid, others, sp.x, sp.z);
        m.talkGo = true;
        if (tk.until != null) { Object.assign(m.agent, { x: q.x, z: q.z, heading: Math.atan2(ap.x - q.x, ap.z - q.z), dest: null, fixed: true }); m.route = null; m.atTalk = true; m.seated = false; } // a Watched event: already there
        else follow(m, roomPath(R.grid, m.agent, q), 'walk');
      }
      for (const f of I.folk.values()) if (f.talkGo && !talks.of(f.id) && !f.leaving) { f.talkGo = false; f.atTalk = false; follow(f, roomPath(R.grid, f.agent, f.a), 'walk'); }
    }
    function stepInside(dt) {
      const I = inside, me = I.me;
      // one crowd: you (when you have a body) and the townsfolk; people at their spots are fixed, the rest steer round
      // them (the engine's nav), then settleCrowd keeps everyone a personal space apart and off the furniture
      const crowdIn = [...(I.body ? [me] : []), ...[...I.folk.values()].map((f) => f.agent)];
      const done = new Set(navStep(crowdIn, dt, I.R.room.bounds[0]));
      if (!I.body && !me.ghost) navStep([me], dt, I.R.room.bounds[0]).forEach((a) => done.add(a)); // a ghost steps in frame(), on real time
      settleCrowd(crowdIn, I.R.grid);
      if (!I.body && !I.seat && !me.ghost) { const q = nearestFree(I.R.grid, me.x, me.z); me.x = q.x; me.z = q.z; }
      const near = (x, tgt) => !x.leaving && x.route?.length === 1 && Math.hypot(x.agent.x - tgt.x, x.agent.z - tgt.z) < STREET.inside.closeEnough;
      for (const f of [...I.folk.values()]) {
        if (f.talkGo && done.has(f.agent) && next(f)) { f.route = null; f.agent.dest = null; f.agent.fixed = true; f.atTalk = true; continue; } // at the talk: stand there
        if (!f.talkGo && ((done.has(f.agent) && next(f)) || (near(f, f.a) && f.agent.dest))) { f.route = null; if (f.leaving) I.folk.delete(f.id); else settle(f); } // at their spot (or as near as the crowd lets them)
        else if (f.leaving && done.has(f.agent)) I.folk.delete(f.id);
      }
      let arrived = false;
      if ((done.has(me) && next(I.mx)) || (I.wantSeat && I.mx.route?.length === 1 && Math.hypot(me.x - I.wantSeat.x, me.z - I.wantSeat.z) < STREET.inside.closeEnough)) { arrived = true; I.mx.route = null; me.dest = null; if (I.wantSeat) sitMe(I.wantSeat); I.wantSeat = null; }
      if (!I.seat && !me.ghost && walkingOut(I.R.room, me)) leave(); // the ghost leaves through any wall (ghostStep)
      return arrived;
    }
    const takenSpot = (name) => (inside.seat?.name === name) || [...inside.folk.values()].some((f) => !f.leaving && f.a.spot === name);
    function standUp() { const I = inside; if (!I?.seat) return; I.me.x = I.seat.x; I.me.z = I.seat.z; I.me.fixed = false; I.seat = null; }
    // a seat you can take: nobody's spot, and nobody (there now or on their way to a spot) within personal space of it
    const seatFree = (s) => !takenSpot(s.name) && [...inside.folk.values()].every((f) => f.leaving || [f.agent, bodyAt(f.a)].every((q) => Math.hypot(q.x - s.seat.x, q.z - s.seat.z) >= INSIDE.space));
    function sitMe(s) { const I = inside, me = I.me; if (!seatFree(s)) return; I.legs = legRoom(I.R.room, s.seat, s.heading); me.x = s.seat.x; me.z = s.seat.z; me.heading = s.heading; me.dest = null; me.cruise = false; me.fixed = true; I.seat = s; I.mx.route = null; pin.visible = false; onMoved?.(state()); }
    function sitOn(s) {
      const I = inside; standUp(); I.wantSeat = s;
      if (rig.mode === 'explore') { sitMe(s); I.wantSeat = null; return; }
      follow(I.mx, roomPath(I.R.grid, I.me, s), I.me.gait === 'run' ? 'run' : 'walk'); onMoved?.(state());
    }
    function walkInside(x, z, gait) {
      const I = inside; standUp(); I.wantSeat = null;
      const q = I.me.ghost ? { x, z } : nearestFree(I.R.grid, x, z); // the ghost goes anywhere, out through a wall too
      if (rig.mode === 'explore') { I.me.x = q.x; I.me.z = q.z; I.me.dest = null; I.me.steerV = 0; I.mx.route = null; rig.snap(); return; }
      follow(I.mx, roomPath(I.R.grid, I.me, q), gait || (I.me.gait === 'stop' ? 'walk' : I.me.gait));
      pin.position.set(q.x, 0.02, q.z); pin.visible = true; onMoved?.(state());
    }
    const shownIn = []; // who is drawn in the room this frame: [{ id, x, y, z }]
    function tapInside(ndc) {
      const I = inside;
      const who = pickColumn(cam, shownIn, ndc);
      if (who) { onPick?.(who.id, { inside: true }); return; }
      const seats = I.R.room.spots.filter((s) => s.seat && STREET.sittable.includes(s.verb) && seatFree(s))
        .map((s) => ({ x: s.seat.x, y: 0, z: s.seat.z, halfWidth: STREET.inside.seat.halfWidth, height: s.seat.y + STREET.inside.seat.over, s }));
      const seat = pickColumn(cam, seats, ndc);
      if (seat) { sitOn(seat.s); return; }
      const d = I.R.room.door;
      if (pickColumn(cam, [{ x: d.x, y: 0, z: d.z - STREET.inside.door.depth, halfWidth: d.width / 2, height: d.height }], ndc)) { onDoor?.({ place: { id: I.id, name: I.name }, inside: true }); return; }
      const g = pickGround(cam, ndc, 0);
      if (g && groundTap(prefs, rig.mode) !== 'none') walkInside(g.x, g.z);
    }
    function drawInside(dt, now, rdt = dt) { // dt: street seconds (stops when paused); rdt: the frame's real seconds
      const I = inside, me = I.me, items = [], room = I.R.room, spec = I.R.spec, place = placeAt(I.id), hour = hourNow();
      shownIn.length = 0;
      const sc = (b) => STREET.personScale * (b.age < 16 ? STREET.kidScale : 1);
      // where everyone's head is, for look-at: you (with a body) and the townsfolk
      const heads = new Map();
      const tbb = I.body ? B(target.id) : null;
      if (tbb) heads.set(tbb.id, headAt(me.x, 0, me.z, sc(tbb), I.seat ? I.seat.seat.y : null));
      for (const f of I.folk.values()) { const b = B(f.id); if (b) heads.set(f.id, f.seated && f.a.verb === 'sleep' ? null : headAt(f.agent.x, 0, f.agent.z, sc(b), f.seated ? f.a.seat.y : null)); }
      const partnerHead = (id) => { const tk = talks.of(id); return tk?.with != null ? heads.get(tk.with) ?? null : null; };
      const youHead = tbb && rig.mode !== 'explore' ? heads.get(tbb.id) : { x: cam.position.x, y: cam.position.y, z: cam.position.z };
      const nearYou = (id, x, z) => (id !== tbb?.id && youHead && Math.hypot(youHead.x - x, youHead.z - z) < BODY.look.player ? youHead : null);
      // you face whoever you're talking to, when you're standing still
      if (tbb && !I.seat && !me.moving && !I.mx.route) { const p = partnerHead(tbb.id); if (p) face(me, p, rdt); }
      const tb = I.body && rig.mode === 'behind' ? tbb : null;
      if (tb && crowd.person(tb)) {
        const ctx = { activity: place ? activityOf(tb, place, hour) : null, verb: I.seat ? I.seat.verb : null, room: spec.kind, variant: spec.variant, talk: talks.of(tb.id) };
        items.push({ b: tb, x: me.x, y: 0, z: me.z, heading: me.heading, speed: me.moving ? me.speed : 0, sc: sc(tb), sit: I.seat ? I.seat.seat.y : null, legs: I.seat ? I.legs : null, front: I.seat ? I.legs : null,
          bed: I.seat?.verb === 'sleep' ? { x: I.seat.seat.x, z: I.seat.seat.z, top: I.seat.seat.y, head: I.seat.heading + Math.PI } : null, lookAt: partnerHead(tb.id), ctx, d: 0 });
      }
      for (const f of I.folk.values()) {
        const b = B(f.id); if (!b || !crowd.person(b)) continue;
        const a = f.agent, tk = talks.of(f.id), at = !f.route && !f.talkGo && !f.leaving; // at their spot
        if (f.atTalk && !a.moving) { const p = partnerHead(f.id); if (p) face(a, p, rdt); }
        f.front ??= f.a.pose === 'sit' ? f.a.legs : legRoom(room, { x: f.a.x, z: f.a.z }, f.a.heading);
        const ph = partnerHead(f.id), close = !!ph && Math.hypot(ph.x - a.x, ph.z - a.z) < (f.seated ? BODY.talk.seatedReach : BODY.talk.dist * 1.8);
        const ctx = { activity: f.a.activity, verb: at ? f.a.verb : null, room: spec.kind, variant: spec.variant, talk: tk && !f.route && (tk.with == null || close) ? tk : null };
        items.push({ b, x: a.x, y: 0, z: a.z, heading: a.heading, speed: a.moving ? a.speed : 0, sc: sc(b), sit: f.seated ? f.a.seat.y : null, legs: f.seated ? f.a.legs : null, front: at ? f.front : null,
          bed: f.seated && f.a.verb === 'sleep' ? { x: f.a.seat.x, z: f.a.seat.z, top: f.a.seat.y, head: f.a.heading + Math.PI } : null,
          lookAt: partnerHead(f.id) ?? nearYou(f.id, a.x, a.z), ctx, d: Math.hypot(a.x - cam.position.x, a.z - cam.position.z) });
        shownIn.push({ id: f.id, x: a.x, y: 0, z: a.z });
      }
      items.sort((p, q) => p.d - q.d);
      crowd.draw(items, small ? STREET.inside.near.small : STREET.inside.near.big, dt, now);
      const pf = picked != null ? I.folk.get(picked) : null;
      ring.visible = !!pf; if (pf) ring.position.set(pf.agent.x, 0.02, pf.agent.z);
    }
    /** Go into a place: in Explore at once; with a person, they walk to its door first (and go in there). */
    function goIn(id) {
      if (inside || fading) return false;
      const pp = placeOf(plan, id); if (!pp?.door) return false;
      if (rig.mode === 'explore' || timeScale() <= 0) { enter(id); return true; } // exploring, or time stands still: straight in
      const a = target.agent;
      if (Math.hypot(a.x - pp.door.sx, a.z - pp.door.sz) < INSIDE.enter.reach + 0.6) { enter(id); return true; }
      walkTo(pp.door.sx, pp.door.sz, 'walk'); goingIn = id; return true;
    }

    const state = () => { const a = controlled(); return { gait: a.gait, going: !!a.dest || a.cruise, mode: rig.mode, inside: inside ? inside.id : null, seated: !!inside?.seat, ...ride.state }; };
    const ro = new ResizeObserver(() => { if (!W() || !H()) return; renderer.setSize(W(), H()); comp.setSize(W(), H()); cam.aspect = W() / H(); cam.updateProjectionMatrix(); }); ro.observe(host);
    // keep the camera out of buildings: from the person it looks at toward where it wants to be, stop before any wall
    let tp = { x: 0, y: 0, z: 0, heading: 0 };
    // in a narrow gap between buildings the chase camera rises over the shoulder rather than crowding the back of the head
    const clamp = (q) => {
      if (rig.mode === 'explore' || walls !== 'up') return { x: q.x, y: Math.max(STREET.groundEye, q.y), z: q.z }; // the ghost's eye goes through walls; with the walls cut away nothing is in the way; never under the ground
      const from = { x: tp.x, y: tp.y + STREET.lookHeight, z: tp.z }, far = Math.hypot(q.x - from.x, q.z - from.z);
      let best = null;
      for (const up of rig.mode === 'behind' ? STREET.camRise : [0]) {
        const c = cameraClamp(plan, from, { x: q.x, y: q.y + up, z: q.z }), kept = far < 1e-6 ? 1 : Math.hypot(c.x - from.x, c.z - from.z) / far;
        if (!best || kept > best.kept + 0.05) best = { c, kept };
        if (kept > 0.8) break;
      }
      return { x: best.c.x, y: Math.max(STREET.groundEye, best.c.y), z: best.c.z };
    };
    /** The stick, each frame: whoever you control heads where it points, relative to the camera (the engine's steer). */
    function stickInput() {
      if (stickId == null || !stickLive()) return;
      const v = stick.value();
      if (!inside && rig.mode !== 'explore' && ride.aboard) { // in a vehicle: up is throttle, down brakes then reverses, left/right steers
        if (ride.driving) { ride.pad(v.y, v.x); stickDrove = true; if (pin.visible) { pin.visible = false; onMoved?.(state()); } }
        return;
      }
      if (!inside && rig.mode !== 'explore' && target.agent.climb) { ride.climbInput(v.y); return; } // on a ladder: up/down climbs, let go to stop
      if (!(v.mag > 0)) return; // inside the dead zone: no input (a walk you sent keeps going)
      const a = controlled(), d = stickToWorld(v, a.heading + rig.yaw); // the rig's yaw is relative to the heading
      if (inside) { const I = inside; if (I.seat) standUp(); I.wantSeat = null; I.mx.route = null; steer(I.me, d.x, d.z, d.speed); }
      else if (rig.mode === 'explore') steer(explorer, d.x, d.z, d.speed);
      else if (!walkers.steer(d.x, d.z, d.speed)) return;
      goingIn = null; if (pin.visible) { pin.visible = false; onMoved?.(state()); }
    }
    /**
     * The Explore ghost moves on real time (even with the game paused) and floats into a room when it goes more than
     * INSIDE.ghost.enter inside its walls, and back out onto the street, where it is, once it goes past
     * INSIDE.ghost.leave outside them. Swapped behind the usual fade.
     */
    function ghostStep(dt) {
      if (rig.mode !== 'explore' || fading) return;
      if (!inside) {
        navStep(soloExplorer, dt);
        const id = ghostRoom(ghostFrames, explorer.x, explorer.z, null);
        if (id != null && walls === 'down' && doll.open.includes(id)) return; // its room is open in the town already: float over it
        if (id != null) fade(() => { if (!inside && rig.mode === 'explore') enterNow(id, { ghost: true }); });
        return;
      }
      const me = inside.me; if (!me.ghost) return;
      navStep([me], dt);
      const f = frameOf(inside.id); if (!f) return;
      const q = f.toStreet(me.x, me.z);
      if (ghostRoom(ghostFrames, q.x, q.z, inside.id) !== inside.id) fade(() => leaveNow({ ghost: true }));
    }
    let paused = false, last = performance.now(), raf = 0, lastFree = 0, lastSync = -1e9;
    let shot = null; // debug.view: () => { pos, look } each frame, for screenshots
    const sunDir = new THREE.Vector3(), fogBase = new THREE.Color(STREET.fog.color);
    function frame(now) {
      if (!alive) return;
      const dt = Math.min(0.1, (now - last) / 1000); last = now;
      if (!inside) ride.warm(); // the traffic's lanes are built a slice a frame until done
      if (!paused) {
        const mover0 = controlled(), h0 = mover0.heading;
        camControls(dt);
        stickInput();
        const sdt = dt * Math.max(0, timeScale()); // the street's clock follows the game's speed: 0 freezes it
        if (sdt > 0) {
          sclock += sdt;
          if (now - lastSync > STREET.syncEvery) { lastSync = now; walkers.sync(inside ? null : cam.position); talks.sync(o.world(), sclock); if (inside) syncInside(); else talkOut(); }
          const door = inside?.pp.door; // indoors the street is out of sight: only those near the door step with the crowd
          const { mine } = walkers.step(sdt, NOBODY, inside ? (door ? { x: door.sx, z: door.sz } : null) : cam.position);
          if (!inside) ride.step(sdt, cam.position);
          if (inside) { if (stepInside(sdt)) { pin.visible = false; onMoved?.(state()); } }
          else {
            if (mine) { pin.visible = false; onMoved?.(state()); }
            if (mine && goingIn != null) enter(goingIn);
            else if (!fading && rig.mode !== 'explore' && target.ctl && !ride.aloft) { const into = doorWalkedInto(plan.doors, controlled()); if (into != null) enter(into); } // only someone you're moving (the ghost floats in anywhere: ghostStep)
          }
        }
        ghostStep(dt);
        const mover1 = controlled(); if (mover1 === mover0 && mover1.steerV > 0) rig.hold(wrap(mover1.heading - h0)); // the stick turns the body, not the view
        if (inside) {
          const me = inside.me, drop = inside.seat ? -STREET.inside.seatedDrop : 0;
          tp = { x: me.x, y: drop, z: me.z, heading: me.heading };
          const room = inside.R.room;
          const gx = room.size.w / 2 - STREET.inside.ghostWall, gz = room.size.d / 2 - STREET.inside.ghostWall; // the ghost's eye stays in the room while it's in it (past the walls is empty)
          const cut = inside.cut; cut.update({ x: cam.position.x, z: cam.position.z }, walls, dt); inside.ground.visible = walls !== 'up';
          const box = cut.lowered ? roomCameraBox(room.size, cut.cuts) : null, gap = STREET.inside.ghostWall;
          const f = rig.update(tp, dt, box ? (q) => ({ x: Math.max(box.minX + gap, Math.min(box.maxX - gap, q.x)), y: Math.max(STREET.groundEye, q.y + (me.ghost ? 0 : WALLS.room.rise)), z: Math.max(box.minZ + gap, Math.min(box.maxZ - gap, q.z)) }) : me.ghost ? (q) => ({ x: Math.max(-gx, Math.min(gx, q.x)), y: Math.max(STREET.groundEye, q.y), z: Math.max(-gz, Math.min(gz, q.z)) }) : (q) => roomCamera(room, { x: tp.x, y: tp.y + STREET.inside.lookHeight, z: tp.z }, q, 0.25, STREET.inside.rise));
          cam.position.set(f.pos.x, f.pos.y, f.pos.z); cam.lookAt(f.look.x, f.look.y, f.look.z);
          { const gf = frameOf(inside.id), q = gf ? gf.toStreet(me.x, me.z) : null; if (q) mm.draw({ x: q.x, z: q.z, heading: gf.hToStreet(me.heading), view: gf.hToStreet(Math.atan2(f.look.x - f.pos.x, f.look.z - f.pos.z)) }); }
          const fov = rig.fov(STREET.inside.fov); if (Math.abs(cam.fov - fov) > 0.01) { cam.fov = fov; cam.updateProjectionMatrix(); }
          const S = skyAt(o.hour ? o.hour() : 12);
          inside.R.light(S); renderer.toneMappingExposure = STREET.exposure;
          if (grade) { grade.uniforms.warm.value = 0.04; grade.uniforms.sat.value = 1.05; }
          crowd.work(); drawInside(sdt, now, dt);
          comp.render();
          if (PHONE && now - lastFree > 2000) { lastFree = now; uploadAndFree(renderer, cur); }
          raf = requestAnimationFrame(frame); return;
        }
        const ta = rig.mode === 'explore' ? explorer : target.agent;
        tp = (rig.mode !== 'explore' && ride.camTarget()) || { x: ta.x, y: T.onTop(ta.x, ta.z), z: ta.z, heading: ta.heading };
        const f = rig.update(tp, dt, clamp), sv = shot?.();
        if (sv) { cam.position.set(sv.pos.x, sv.pos.y, sv.pos.z); cam.lookAt(sv.look.x, sv.look.y, sv.look.z); tp = { x: sv.look.x, y: 0, z: sv.look.z, heading: 0 }; } // a screenshot's camera (debug.view); the sun's shadow box follows it
        else { cam.position.set(f.pos.x, f.pos.y, f.pos.z); cam.lookAt(f.look.x, f.look.y, f.look.z); }
        const fov = rig.fov(STREET.fov); if (Math.abs(cam.fov - fov) > 0.01) { cam.fov = fov; cam.updateProjectionMatrix(); }
        // light from the hour, as in the City view
        const S = skyAt(o.hour ? o.hour() : 12);
        sunDir.set(...S.sunDir).normalize(); sun.intensity = TOWN_ART.sun * S.sunK; sun.color.set(S.sunColor);
        sun.target.position.set(tp.x, 0, tp.z); sun.position.copy(sun.target.position).addScaledVector(sunDir, 80); sun.target.updateMatrixWorld(); shadows.frame(tp, sunDir, cur);
        renderer.toneMappingExposure = STREET.exposure * (1 - DAYLIGHT.dim * S.night); moon.intensity = S.night * 0.8;
        scene.backgroundIntensity = 1 - DAYLIGHT.skyDim * S.night; fog.color.copy(fogBase).multiplyScalar(1 - DAYLIGHT.fogDim * S.night);
        if (grade) { grade.uniforms.warm.value = 0.03 - 0.07 * S.night; grade.uniforms.sat.value = 1.08 - 0.3 * S.night; }
        const world = o.world(), burning = T.update(world, now, S.night);
        burnLight.intensity = burning ? 60 * (0.75 + 0.25 * Math.sin(now / 70)) : 0;
        if (burning) { const r = burning.rect; burnLight.position.set((r[0] + r[2]) / 2, burning.h * 0.5, r[3] + 2); }
        const look = { x: tp.x, y: tp.y + WALLS.town.lookHeight, z: tp.z };
        mm.draw({ x: tp.x, z: tp.z, heading: tp.heading, view: Math.atan2(f.look.x - f.pos.x, f.look.z - f.pos.z) });
        doll.update({ dt, sdt, focus: tp, cam: cam.position, look, now, hour: hourNow() });
        // people: everyone out of doors within sight, nearest first; the nearest few rigged
        crowd.work();
        const items = []; shown.length = 0;
        const hour = hourNow(), youId = rig.mode === 'explore' ? null : target.id;
        const headOf = (w) => { const b = B(w.id); return b ? headAt(w.agent.x, T.onTop(w.agent.x, w.agent.z), w.agent.z, STREET.personScale * (b.age < 16 ? STREET.kidScale : 1), null) : null; };
        const youHead = rig.mode === 'explore' ? { x: cam.position.x, y: cam.position.y, z: cam.position.z } : headOf(target);
        for (const w of walkers.all.values()) {
          if (w.inside != null || (rig.mode === 'pov' && w === target)) continue;
          const b = B(w.id); if (!b || !crowd.person(b)) continue;
          const a = w.agent, d = Math.hypot(a.x - cam.position.x, a.z - cam.position.z); if (d > STREET.drawDist) continue;
          const y = T.onTop(a.x, a.z), tk = talks.of(w.id), pw = tk?.with != null ? walkers.get(tk.with) : null;
          const with_ = pw && pw.inside == null && Math.hypot(pw.agent.x - a.x, pw.agent.z - a.z) < BODY.talk.dist * 2 ? pw : null; // the one they're talking to is here
          if (with_ && still(w)) face(a, with_.agent, dt);
          const settled = b.at != null && b.at === b.goal && still(w), pl = settled ? placeAt(b.at) : null;
          const ctx = { activity: pl ? activityOf(b, pl, hour) : null, place: pl ? placeOf(plan, pl.id)?.key : null, talk: tk && (with_ || tk.with == null) ? tk : null };
          const lookAt = with_ ? headOf(with_) : (w.id !== youId && youHead && Math.hypot(youHead.x - a.x, youHead.z - a.z) < BODY.look.player ? youHead : null);
          const it = ride.dress({ b, x: a.x, y, z: a.z, heading: a.heading, speed: a.moving ? a.speed : 0, sc: STREET.personScale * (b.age < 16 ? STREET.kidScale : 1), ctx, lookAt, d }, w); // a driver or climber is placed by the ride
          items.push(it); shown.push({ w, x: it.x, y: it.y, z: it.z });
        }
        for (const it of ride.drivers(cam.position, STREET.drawDist, crowd.models(), (b) => crowd.person(b), STREET.personScale)) items.push(it); // traffic's hired drivers, seated
        if (walls !== 'up') for (const it of doll.items((id) => { const b = B(id); return b && crowd.person(b) ? b : null; }, (b) => STREET.personScale * (b.age < 16 ? STREET.kidScale : 1), cam.position)) if (it.d <= STREET.drawDist) items.push(it); // the people in the open rooms
        items.sort((p, q) => p.d - q.d);
        crowd.draw(items, small ? STREET.near.small : STREET.near.big, sdt, now);
        const pw = picked != null ? walkers.get(picked) : null;
        if (pw && pw.inside == null) { ring.visible = true; ring.position.set(pw.agent.x, T.onTop(pw.agent.x, pw.agent.z) + 0.02, pw.agent.z); } else ring.visible = false;
        comp.render();
        if (PHONE && now - lastFree > 2000) { lastFree = now; uploadAndFree(renderer, cur); }
      }
      raf = requestAnimationFrame(frame);
    }
    await texturesReady();
    raf = requestAnimationFrame(frame);
    onReady?.();
    return {
      get mode() { return rig.mode; },
      get following() { return target.id; },
      /** 'behind' | 'pov' | 'explore' (Explore starts a step behind the person the camera is with) */
      setMode(m) {
        if (!inside) m = ride.mode(m); // aboard a vehicle, Behind is the vehicle chase
        if (m === rig.mode) return;
        if (inside) { // in a room: the same spot, another camera; your person comes in with you when you stop exploring
          if (m !== 'explore' && !inside.body) { walkers.hold(true); inside.body = true; inside.folk.delete(target.id); }
          rig.setMode(m); inside.me.ghost = m === 'explore' && !inside.body; pin.visible = false; onMoved?.(state()); return;
        }
        if (m === 'explore') { const a = target.agent, h = a.heading + rig.yaw, q = nearestWalkable(plan, a.x - Math.sin(h) * 2.5, a.z - Math.cos(h) * 2.5); explorer.x = q.x; explorer.z = q.z; explorer.heading = a.heading; explorer.gait = 'stop'; explorer.dest = null; explorer.steerV = 0; }
        stickUp(); saveZoom();
        rig.setMode(m); if (zooms[m]) setZoom(zooms[m]); else setZoom(1); mmSync(); pin.visible = false; onMoved?.(state());
      },
      /** follow a townsperson: everyone is somewhere in the town; someone indoors steps out of their door */
      follow(id) {
        if (inside && inside.body && id !== target.id) leaveNow(); // walking with someone else: back out on the street with them
        const w = walkers.setTarget(id); if (!w) return false;
        target = w; rig.snap(); pin.visible = false; onMoved?.(state()); return true;
      },
      select(id) { picked = id ?? null; },
      /**
       * Act out an event ({ type, who: [actor, other?] }) for Watch: the two face each other and do what body_map says
       * for that kind (a hand slipping toward a pocket, money handed over, an argument) for BODY.perform.seconds.
       */
      perform(ev) {
        const [a, b] = ev?.who ?? []; if (a == null) return false;
        talks.start(a, b ?? null, ev.type, o.world().tick, sclock + BODY.perform.seconds);
        if (inside) talkIn(); else talkOut(); // pair them up now, even while the game is paused
        return true;
      },
      has(id) { const b = B(id); return !!b && !b.gone; },
      /** Walk, Run or Stop for whoever you're moving (the followed person, or the explorer). Walk/Run with nowhere to go keeps going ahead. */
      setGait(g) {
        if (!inside && rig.mode !== 'explore' && ride.aboard) { if (g === 'stop') ride.stop(); onMoved?.(state()); return; } // in a vehicle: Stop brakes
        if (inside) { const me = inside.me; if (g !== 'stop') standUp(); setGait(me, g); if (g !== 'stop' && !me.dest) me.cruise = true; if (g === 'stop') { me.cruise = false; inside.mx.route = null; } }
        else if (rig.mode === 'explore') { setGait(explorer, g); if (g !== 'stop' && !explorer.dest) explorer.cruise = true; if (g === 'stop') explorer.cruise = false; }
        else walkers.gait(g);
        if (g === 'stop') pin.visible = false;
        onMoved?.(state());
      },
      walkTo,
      goIn,
      /** A verb from a vehicle's or a ladder's menu (onThing): drive, ride, get_out, climb. */
      act: (kind, id, verb) => ride.act(kind, id, verb),
      /** The pedal and steering pad while driving: throttle, steer -1..1. */
      pad: (throttle, steer) => ride.pad(throttle, steer),
      /** Go into a place now (behind a fade); leave by its door. */
      enter(id) { if (!inside) enter(id); },
      leave() { if (inside) leave(); },
      get inside() { return inside ? { id: inside.id, name: inside.name } : null; },
      /** The move-stick settings ({ move: 'stick' | 'tap', hand: 'left' | 'right' }), stick_input.js. */
      setStick(p) { prefs = { ...prefs, ...p }; if (!stickLive()) stickUp(); },
      /** Walls Up / Cutaway / Down (web/walls.js; player setting). */
      setWalls(m) { walls = wallModeOf(m); doll.setMode(walls); },
      get walls() { return walls; },
      /** Flip the drag directions (player setting). */
      setInvert(x, y) { rig.setInvert(x, y); },
      /** Explore: raise (+1) or lower (-1) the eye: a small eased nudge (STREET.lift.nudge). */
      raise(dir) { cctl.nudge += Math.sign(dir) * STREET.lift.nudge; },
      /** Explore: hold the up (+1) or down (-1) arrow, or let go (0): the eye glides (STREET.lift). */
      liftHold(dir) { const d = Math.sign(dir || 0); if (!d && cctl.liftHold && cctl.held < STREET.lift.tap) { cctl.nudge += cctl.liftHold * STREET.lift.nudge; cctl.liftV = 0; } cctl.liftHold = d; if (d) cctl.held = 0; }, // let go within lift.tap s of glide: a tap, a small eased nudge
      /** Hold zoom in (+1) or out (-1), or let go (0): every camera mode, remembered per mode. */
      zoomHold(dir) { cctl.zoomHold = Math.sign(dir || 0); if (!cctl.zoomHold) { cctl.zoomV = 0; saveZoom(); } },
      get zoom() { return rig.zoom; },
      get fov() { return cam.fov; },
      /** The minimap's settings: { explore, street, north } (shown in Explore, shown in Behind and Eyes, north-up). */
      setMinimap(p) { mmPrefs = { ...mmPrefs, ...p }; mmSync(); },
      get minimap() { return { ...mmPrefs, shown: mmOn() }; },
      get state() { return state(); },
      setPaused(v) { paused = !!v; if (!paused) last = performance.now(); },
      /** For tests and screenshots: the plan, and where someone stands on it. */
      debug: { minimap: mm, camCtl: () => ({ lift: rig.lift, held: cctl.held, v: cctl.liftV, zoom: rig.zoom, fov: cam.fov }), plan, walkers, talks, ride, scene, cam, explorer, ghostFrames, renderer, doll, town: T, roomCut: () => inside?.cut ?? null, roomScene: () => inside?.R.scene ?? null, // the GPU census (tools/street/mem_budget.cjs)
        stick: () => ({ ...stick.value(), id: stickId, prefs: { ...prefs } }), controlled: () => { const a = controlled(); return { x: a.x, z: a.z, heading: a.heading, speed: a.speed, moving: a.moving, steerV: a.steerV ?? 0, ghost: !!a.ghost }; }, camera: () => cam.position.clone(), rig, tap: (cx, cy) => tap(cx, cy), clock: (s) => crowd.advanceClock(s),
        /** rigged people alive and their cloned materials (tools/street/mem_budget.cjs) */
        crowd: () => crowd.stats(),
        crowdModels: () => crowd.modelRoots(),
        /** how high someone's hips are now (m): kneeling, sitting, standing (screenshots, UAT) */
        body: (id) => crowd.bodyOf(id),
        /** the rigged model root of someone drawn near now, or null (the character inspector's live read) */
        rootOf: (id) => crowd.rootOf(id),
        joints(id) { const r = crowd.rootOf(id); if (!r) return null; const v = new THREE.Vector3(); return Object.fromEntries(['Hips', 'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'Head', 'RightHand'].map((k) => { r.getObjectByName(k)?.getWorldPosition(v); return [k, [+v.x.toFixed(2), +v.y.toFixed(2), +v.z.toFixed(2)]]; })); },
        hips(id) { const r = crowd.rootOf(id), h = r?.getObjectByName('Hips'); if (!h) return null; const v = new THREE.Vector3(); h.getWorldPosition(v); return +v.y.toFixed(2); },
        /** where a ground point is on screen (client px) */
        screen(x, y, z) { const v = new THREE.Vector3(x, y, z).project(cam), r = el.getBoundingClientRect(); return { x: r.left + (v.x + 1) / 2 * r.width, y: r.top + (1 - v.y) / 2 * r.height }; },
        /** stand whoever the camera is with at (x, z) facing heading, stopped (screenshots, UAT) */
        /** the room you're in: its spots, furniture, door and who is where (screenshots, tests) */
        room() { if (!inside) return null; const R = inside.R.room; return { id: inside.id, spec: inside.R.spec, spots: R.spots, door: R.door, size: R.size, stats: R.stats, me: { x: inside.me.x, z: inside.me.z, seat: inside.seat?.name ?? null }, folk: [...inside.folk.values()].map((f) => ({ id: f.id, spot: f.a.spot, verb: f.a.verb, pose: f.a.pose, seated: f.seated, x: f.agent.x, z: f.agent.z, leaving: f.leaving })) }; },
        sit(name) { const s = inside?.R.room.spots.find((q) => q.name === name); if (s) sitMe(s); return !!inside?.seat && inside.seat === s; },
        /** the free seats you could take now (names) */
        freeSeats() { return inside ? inside.R.room.spots.filter((q) => q.seat && STREET.sittable.includes(q.verb) && seatFree(q)).map((q) => q.name) : []; },
        /** hold the camera where fn says each frame (() => { pos: {x, y, z}, look: {x, y, z} }), or null to give it back (screenshots) */
        view(fn) { shot = typeof fn === 'function' ? fn : null; },
        /** Explore: put the ghost at street point (x, z), mapped into the room's frame while it is in one (tests). */
        ghostTo(x, z) { if (inside?.me.ghost) { const f = frameOf(inside.id), q = f.toRoom(x, z); inside.me.x = q.x; inside.me.z = q.z; inside.me.steerV = 0; } else { explorer.x = x; explorer.z = z; explorer.steerV = 0; } },
        put(x, z, heading) { if (inside?.me.ghost && rig.mode === 'explore') leaveNow({ ghost: true }); // (x, z) is a street point: the Explore ghost leaves its room first (it floats into another next frame if (x, z) is in one)
          const a = controlled(); if (inside) { standUp(); const q = clearPoint(inside.R.grid, [...inside.folk.values()].map((f) => ({ x: f.agent.x, z: f.agent.z })), x, z); x = q.x; z = q.z; } a.x = x; a.z = z; a.heading = heading; a.dest = null; a.cruise = false; if (rig.mode !== 'explore' && !inside) { target.ctl = true; target.route = null; target.inside = null; a.fixed = true; a.steerV = 0; walkers.rest(); } rig.snap(); } },
      dispose() { alive = false; cancelAnimationFrame(raf); ro.disconnect(); el.remove(); veil.remove(); stickEl.remove(); if (inside) { setScene(scene); inside.R.dispose(); inside = null; } ride.dispose(); doll.dispose(); mm.dispose(); crowd.dispose(); comp.dispose?.(); releaseScene(scene); renderer.renderLists?.dispose(); renderer.dispose(); renderer.forceContextLoss?.(); },
    };
  } catch (err) { alive = false; renderer.dispose(); renderer.forceContextLoss?.(); renderer.domElement.remove(); throw err; }
}
