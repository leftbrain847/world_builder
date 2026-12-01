// Down on the street: Behind, Eyes and Explore walk the real town, the same one the City view shows from above
// (town.js builds it from the map; town_plan.js says where the doors are and where people can walk).
// Townsfolk stand where the sim puts them: inside a building they are indoors (hidden); when the sim sends them
// somewhere they come out of that building's door and walk the streets to the next door, and go in.
// Movement, cameras, picking: the shared 3D engine (vendor/3d_engine). Loaded lazily; never in the Play or demo builds.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { setBase, loadSky, streetMaterials, texturesReady, makeComposer, PHONE, BUDGET, releaseScene, uploadAndFree, rng } from './street3d.js';
import { makePlan, nearestWalkable, clampOut, cameraClamp } from './town_plan.js';
import { createWalkers } from './town_walkers.js';
import { buildTown, townMaterials, createCrowd, skyAt, TOWN_ART } from './town.js';
import { createRig, makeAgent, setGait, PICK, toNdc, pickColumn, pickGround } from '../vendor/3d_engine/index.js';

/** Day and night on the street (the town's own lights come from town.js; this is the sky and the frame). */
export const DAYLIGHT = { dim: 0.55, skyDim: 0.85, fogDim: 0.8 };

export const STREET = {
  exposure: 0.95,
  fov: 52,
  glass: { opacity: 0.14, env: 0.7 }, // shop windows down here: clear enough to see the room behind
  smallWidth: 700, // narrower than this (CSS px) counts as a phone
  dpr: { small: 1.25, big: 1.5 },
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
};

/**
 * Mount the live street into host. o: { base, world: () => the world, being (who to follow first), mode, streetsX,
 * streetsY, short (place key -> sign name), timeScale, hour, onReady, onPick(id), onDoor({place, x, z}),
 * onMoved(state), onLost }. Returns the controller (setMode, follow, select, setGait, walkTo, ...).
 */
export async function mountStreet(host, o) {
  const { base, onReady, onPick, onDoor, onMoved, onLost } = o;
  const timeScale = o.timeScale ?? (() => 1);
  setBase(base);
  const W0 = o.world();
  const plan = makePlan(W0, { streetsX: o.streetsX, streetsY: o.streetsY });
  const small = host.clientWidth < STREET.smallWidth;
  const W = () => host.clientWidth, H = () => host.clientHeight;
  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, small ? STREET.dpr.small : STREET.dpr.big)); renderer.setSize(W(), H());
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = STREET.exposure;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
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
    const T = await buildTown(W0, plan, M, { base, gl, short: o.short, propGrid: 0 });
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
    const crowd = createCrowd(scene, { gl, base, alive: () => alive });

    const cam = new THREE.PerspectiveCamera(STREET.fov, W() / H(), 0.08, 900);
    const comp = makeComposer(renderer, scene, cam, W() * renderer.getPixelRatio(), H() * renderer.getPixelRatio(), { ao: !small });
    const grade = comp.passes.find((q) => q.uniforms?.vig);

    // ---- the townsfolk on foot: one walker per being, driven by the sim (town_walkers.js)
    const walkers = createWalkers(plan, o.world);
    const B = (id) => o.world().beings.find((x) => x.id === id);
    let target = walkers.setTarget(o.being?.id ?? o.world().beings.find((x) => !x.gone)?.id);
    // the explorer: a bodiless agent for the Explore camera
    const explorer = makeAgent({ x: target.agent.x, z: target.agent.z, heading: 0, gait: 'stop' });
    // ---- markers: a brass ring under whoever is selected, a small pale ring where you tapped to go
    const ringOf = (r, color) => { const m = new THREE.Mesh(new THREE.RingGeometry(r - 0.05, r, 48), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85, depthWrite: false })); m.rotation.x = -Math.PI / 2; m.visible = false; scene.add(m); return m; };
    const ring = ringOf(STREET.ring.r, STREET.ring.color), pin = ringOf(STREET.pin.r, STREET.pin.color);
    const rig = createRig(); rig.setMode(o.mode === 'pov' ? 'pov' : o.mode === 'explore' ? 'explore' : 'behind');
    let picked = null;
    const controlled = () => (rig.mode === 'explore' ? explorer : target.agent);
    // ---- input: one finger drags to look or taps; two fingers pinch to zoom
    const el = renderer.domElement, touches = new Map(); let downAt = null, moved = false;
    const pinchD = () => { const [a, b] = [...touches.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
    const pinchY = () => { const [a, b] = [...touches.values()]; return (a.y + b.y) / 2; };
    el.addEventListener('webglcontextlost', (e) => { e.preventDefault(); if (alive) onLost?.(); });
    el.addEventListener('pointerdown', (e) => {
      touches.set(e.pointerId, { x: e.clientX, y: e.clientY }); el.setPointerCapture?.(e.pointerId);
      if (touches.size === 2) { rig.pinchStart(pinchD(), pinchY()); downAt = null; moved = true; return; }
      downAt = { x: e.clientX, y: e.clientY }; moved = false; rig.dragStart(e.clientX, e.clientY);
    });
    el.addEventListener('pointermove', (e) => {
      if (!touches.has(e.pointerId)) return; touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touches.size >= 2) { rig.pinchMove(pinchD(), pinchY()); return; }
      if (downAt && Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > PICK.slop) moved = true;
      rig.dragMove(e.clientX, e.clientY);
    });
    const lift = (e) => { const was = touches.size; touches.delete(e.pointerId);
      if (was === 2) { rig.pinchEnd(); return; }
      rig.dragEnd(); if (e.type === 'pointerup' && downAt && !moved) tap(e.clientX, e.clientY); downAt = null; };
    el.addEventListener('pointerup', lift); el.addEventListener('pointercancel', lift);
    el.addEventListener('wheel', (e) => { e.preventDefault(); rig.pinchStart(100); rig.pinchMove(100 * Math.exp(-e.deltaY / 400)); rig.pinchEnd(); }, { passive: false });
    const doorItems = plan.doors.map((d) => ({ x: d.x, y: T.onTop(d.x, d.z), z: d.z, halfWidth: plan.C.door.halfWidth, height: plan.C.door.height, d }));
    const shown = []; // who is drawn this frame: [{ w, x, y, z }]
    function tap(cx, cy) {
      const ndc = toNdc(cx, cy, el.getBoundingClientRect());
      const who = pickColumn(cam, shown.filter((s) => !(rig.mode === 'pov' && s.w === target)), ndc);
      if (who) { onPick?.(who.w.id); return; }
      const door = pickColumn(cam, doorItems, ndc);
      if (door) { const p = o.world().places.find((q) => q.id === door.d.placeId); if (p) { onDoor?.({ place: { id: p.id, name: p.name }, x: door.d.sx, z: door.d.sz }); return; } }
      const g = pickGround(cam, ndc, plan.C.road.curb * 0.5);
      if (g) walkTo(g.x, g.z);
    }
    /** Send whoever you're moving to (x, z): round the buildings, along the streets. The explorer jumps there. */
    function walkTo(x, z, gait) {
      if (rig.mode === 'explore') {
        const q = clampOut(plan, x, z), s = nearestWalkable(plan, q.x, q.z);
        explorer.heading = Math.atan2(s.x - explorer.x, s.z - explorer.z) - rig.yaw; explorer.x = s.x; explorer.z = s.z; explorer.dest = null; rig.snap(); return;
      }
      const s = walkers.walkTo(x, z, gait); if (!s) return;
      pin.position.set(s.x, T.onTop(s.x, s.z) + 0.02, s.z); pin.visible = true; onMoved?.(state());
    }
    const state = () => { const a = controlled(); return { gait: a.gait, going: !!a.dest || a.cruise, mode: rig.mode }; };
    const ro = new ResizeObserver(() => { if (!W() || !H()) return; renderer.setSize(W(), H()); comp.setSize(W(), H()); cam.aspect = W() / H(); cam.updateProjectionMatrix(); }); ro.observe(host);
    // keep the camera out of buildings: from the person it looks at toward where it wants to be, stop before any wall
    let tp = { x: 0, y: 0, z: 0, heading: 0 };
    // in a narrow gap between buildings the chase camera rises over the shoulder rather than crowding the back of the head
    const clamp = (q) => {
      const from = { x: tp.x, y: tp.y + STREET.lookHeight, z: tp.z }, far = Math.hypot(q.x - from.x, q.z - from.z);
      let best = null;
      for (const up of rig.mode === 'behind' ? STREET.camRise : [0]) {
        const c = cameraClamp(plan, from, { x: q.x, y: q.y + up, z: q.z }), kept = far < 1e-6 ? 1 : Math.hypot(c.x - from.x, c.z - from.z) / far;
        if (!best || kept > best.kept + 0.05) best = { c, kept };
        if (kept > 0.8) break;
      }
      return { x: best.c.x, y: Math.max(STREET.groundEye, best.c.y), z: best.c.z };
    };
    let paused = false, last = performance.now(), raf = 0, lastFree = 0, lastSync = -1e9;
    const sunDir = new THREE.Vector3(), fogBase = new THREE.Color(STREET.fog.color);
    function frame(now) {
      if (!alive) return;
      const dt = Math.min(0.1, (now - last) / 1000); last = now;
      if (!paused) {
        const sdt = dt * Math.max(0, timeScale()); // the street's clock follows the game's speed: 0 freezes it
        if (sdt > 0) {
          if (now - lastSync > STREET.syncEvery) { lastSync = now; walkers.sync(cam.position); }
          const { done, mine } = walkers.step(sdt, [explorer]);
          if (mine || (done.has(explorer) && rig.mode === 'explore')) { pin.visible = false; onMoved?.(state()); }
        }
        const ta = rig.mode === 'explore' ? explorer : target.agent;
        tp = { x: ta.x, y: T.onTop(ta.x, ta.z), z: ta.z, heading: ta.heading };
        const f = rig.update(tp, dt, clamp);
        cam.position.set(f.pos.x, f.pos.y, f.pos.z); cam.lookAt(f.look.x, f.look.y, f.look.z);
        const fov = rig.fov(STREET.fov); if (Math.abs(cam.fov - fov) > 0.01) { cam.fov = fov; cam.updateProjectionMatrix(); }
        // light from the hour, as in the City view
        const S = skyAt(o.hour ? o.hour() : 12);
        sunDir.set(...S.sunDir).normalize(); sun.intensity = TOWN_ART.sun * S.sunK; sun.color.set(S.sunColor);
        sun.target.position.set(tp.x, 0, tp.z); sun.position.copy(sun.target.position).addScaledVector(sunDir, 80); sun.target.updateMatrixWorld();
        renderer.toneMappingExposure = STREET.exposure * (1 - DAYLIGHT.dim * S.night); moon.intensity = S.night * 0.8;
        scene.backgroundIntensity = 1 - DAYLIGHT.skyDim * S.night; fog.color.copy(fogBase).multiplyScalar(1 - DAYLIGHT.fogDim * S.night);
        if (grade) { grade.uniforms.warm.value = 0.03 - 0.07 * S.night; grade.uniforms.sat.value = 1.08 - 0.3 * S.night; }
        const world = o.world(), burning = T.update(world, now, S.night);
        burnLight.intensity = burning ? 60 * (0.75 + 0.25 * Math.sin(now / 70)) : 0;
        if (burning) { const r = burning.rect; burnLight.position.set((r[0] + r[2]) / 2, burning.h * 0.5, r[3] + 2); }
        // people: everyone out of doors within sight, nearest first; the nearest few rigged
        crowd.work();
        const items = []; shown.length = 0;
        for (const w of walkers.all.values()) {
          if (w.inside != null || (rig.mode === 'pov' && w === target)) continue;
          const b = B(w.id); if (!b || !crowd.person(b)) continue;
          const a = w.agent, d = Math.hypot(a.x - cam.position.x, a.z - cam.position.z); if (d > STREET.drawDist) continue;
          const y = T.onTop(a.x, a.z);
          items.push({ b, x: a.x, y, z: a.z, heading: a.heading, speed: a.moving ? a.speed : 0, sc: STREET.personScale * (b.age < 16 ? STREET.kidScale : 1), d });
          shown.push({ w, x: a.x, y, z: a.z });
        }
        items.sort((p, q) => p.d - q.d);
        crowd.draw(items, small ? STREET.near.small : STREET.near.big, sdt, now);
        const pw = picked != null ? walkers.get(picked) : null;
        if (pw && pw.inside == null) { ring.visible = true; ring.position.set(pw.agent.x, T.onTop(pw.agent.x, pw.agent.z) + 0.02, pw.agent.z); } else ring.visible = false;
        comp.render();
        if (PHONE && now - lastFree > 2000) { lastFree = now; uploadAndFree(renderer, scene); }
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
        if (m === rig.mode) return;
        if (m === 'explore') { const a = target.agent, h = a.heading + rig.yaw, q = nearestWalkable(plan, a.x - Math.sin(h) * 2.5, a.z - Math.cos(h) * 2.5); explorer.x = q.x; explorer.z = q.z; explorer.heading = a.heading; explorer.gait = 'stop'; explorer.dest = null; }
        rig.setMode(m); pin.visible = false; onMoved?.(state());
      },
      /** follow a townsperson: everyone is somewhere in the town; someone indoors steps out of their door */
      follow(id) {
        const w = walkers.setTarget(id); if (!w) return false;
        target = w; rig.snap(); pin.visible = false; onMoved?.(state()); return true;
      },
      select(id) { picked = id ?? null; },
      has(id) { const b = B(id); return !!b && !b.gone; },
      /** Walk, Run or Stop for whoever you're moving (the followed person, or the explorer). Walk/Run with nowhere to go keeps going ahead. */
      setGait(g) {
        if (rig.mode === 'explore') { setGait(explorer, g); if (g !== 'stop' && !explorer.dest) explorer.cruise = true; if (g === 'stop') explorer.cruise = false; }
        else walkers.gait(g);
        if (g === 'stop') pin.visible = false;
        onMoved?.(state());
      },
      walkTo,
      /** Flip the drag directions (player setting). */
      setInvert(x, y) { rig.setInvert(x, y); },
      /** Explore: raise (+1) or lower (-1) the eye one step. */
      raise(dir) { rig.raise(dir); },
      get state() { return state(); },
      setPaused(v) { paused = !!v; if (!paused) last = performance.now(); },
      /** For tests and screenshots: the plan, and where someone stands on it. */
      debug: { plan, walkers, camera: () => cam.position.clone(), rig, tap: (cx, cy) => tap(cx, cy),
        /** where a ground point is on screen (client px) */
        screen(x, y, z) { const v = new THREE.Vector3(x, y, z).project(cam), r = el.getBoundingClientRect(); return { x: r.left + (v.x + 1) / 2 * r.width, y: r.top + (1 - v.y) / 2 * r.height }; },
        /** stand whoever the camera is with at (x, z) facing heading, stopped (screenshots, UAT) */
        put(x, z, heading) { const a = controlled(); a.x = x; a.z = z; a.heading = heading; a.dest = null; a.cruise = false; if (rig.mode !== 'explore') { target.ctl = true; target.route = null; target.inside = null; a.fixed = true; } rig.snap(); } },
      dispose() { alive = false; cancelAnimationFrame(raf); ro.disconnect(); el.remove(); comp.dispose?.(); releaseScene(scene); renderer.renderLists?.dispose(); renderer.dispose(); renderer.forceContextLoss?.(); },
    };
  } catch (err) { alive = false; renderer.dispose(); renderer.forceContextLoss?.(); renderer.domElement.remove(); throw err; }
}
