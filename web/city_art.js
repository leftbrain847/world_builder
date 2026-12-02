// The city from above, drawn with the street's art: Poly Haven PBR materials, the HDRI sky, sun shadows, bloom and the
// grade, the street's procedural facades, its props, and the rigged townsfolk walking where the sim puts them.
// The camera is the same tilted orthographic one as city3d.js (no yaw), so a ground point (x, y) in map cells lands at
// screen (ox + x*s, oy + y*s*k) and the 2D canvas above (taps, rings, labels) lines up to the pixel.
// It shares the street's assets in public/street, so it is loaded lazily and never ships in the Play or demo builds;
// those keep the light city in city3d.js. This module only draws; it never changes the world.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { setBase, loadSky, streetMaterials, texturesReady, makeComposer, BUDGET, PHONE, releaseScene, uploadAndFree, shadowClock } from './street3d.js';
import { makePlan, TOWN } from './town_plan.js';
import { buildTown, townMaterials, createCrowd, skyAt, TOWN_ART } from './town.js';
import { parkedFleet } from './town_traffic.js';
import { placeLadders } from './town_ladders.js';
import { buildLadders } from './street_ladders.js';
import { createDollhouse } from './dollhouse.js';
import { wallModeOf } from './walls.js';

export const CITY_ART = {
  pitchDeg: 45, // camera tilt: 90 is straight down
  personScale: 1.3, // townsfolk a touch larger than life, so they read from above on a phone
  kidScale: 0.7,
  dpr: { small: 1.5, big: 1.5 }, // small: a phone (the engine's PHONE)
  shadowMap: 4096, // px, desktop; phones take BUDGET.shadow
  exposure: 0.95,
  // people: rigged and animated when they are at least nearPx tall on screen, otherwise baked poses drawn instanced
  lod: { nearPx: 34, farPx: 28, maxNear: { small: 24, big: 48 } },
  propGrid: 0.05, // metres: props are simplified to this grid (they are only ever seen from above)
};
// the town's layout, scale (TOWN.metresPerCell), roads and buildings are shared with the street views: town_plan.js, town.js

/**
 * Mount the art city into host (behind the 2D #map canvas). Resolves once the first frame can be drawn with its textures;
 * the townsfolk models keep loading after that. Same interface as createCity3D: { k, kc, heightPx, personHeight, render, dispose }.
 */
export async function createCityArt(host, world, opts) {
  const C = { ...CITY_ART, ...(opts.config ?? {}) };
  const base = opts.base; setBase(base);
  const plan = makePlan(world, { streetsX: opts.streetsX, streetsY: opts.streetsY });
  const U = plan.U, theta = (C.pitchDeg * Math.PI) / 180, k = Math.sin(theta), kc = Math.cos(theta);
  const small = PHONE; // the engine's test (vendor/3d_engine/budget.js), the same one the textures and shadows use
  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
  const dpr = Math.min(small ? C.dpr.small : C.dpr.big, window.devicePixelRatio || 1);
  renderer.setPixelRatio(dpr);
  renderer.shadowMap.enabled = true; const shadows = shadowClock(renderer); // phones: PCF, redrawn every few frames
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = C.exposure;
  const el = renderer.domElement; el.className = 'city3d';
  let alive = true, lastFree = -1e9;
  try {
    const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    const scene = new THREE.Scene();
    const sky = await loadSky();
    scene.environment = sky.hdr; scene.background = new THREE.Color(0xb6c0c8);
    const M = townMaterials(streetMaterials(aniso), aniso);
    const gl = new GLTFLoader(); // no meshopt/draco: their decoders need WebAssembly, which the host CSP forbids
    const lads = placeLadders(plan); plan.extraObstacles = lads.obstacles; // the same water tower and fire escapes as the street
    const T = await buildTown(world, plan, M, { base, gl, short: opts.short, propGrid: C.propGrid, parkedAt: parkedFleet(plan) }); // and the vehicles parked where the street parks them
    buildLadders(T.group, lads, M);
    const town = T.group; scene.add(town); // everything in here is in metres; town.scale turns it into cells

    // ---- light: the sky's light all day, a sun that crosses it, moonlight and lit windows at night
    const sun = new THREE.DirectionalLight(0xfff0dc, TOWN_ART.sun); sun.castShadow = true;
    const sm = PHONE ? BUDGET.shadow : C.shadowMap; sun.shadow.mapSize.set(sm, sm);
    sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.02; sun.shadow.radius = 2;
    scene.add(sun, sun.target);
    const moon = new THREE.HemisphereLight(0x8aa0d8, 0x2a2a30, 0); scene.add(moon);
    const burnLight = new THREE.PointLight(0xff7a30, 0, 14 / U, 2); scene.add(burnLight);
    town.scale.setScalar(1 / U);

    // ---- people
    const crowd = createCrowd(town, { gl, base, alive: () => alive });
    const track = new Map(); // being id -> { heading, x, y, speed }
    // walls Cutaway / Down (web/walls.js): the buildings round the middle of the view open up, rooms and people inside
    let curW = world;
    const doll = createDollhouse({ plan, world: () => curW, M, T, parent: town, small, city: true });
    let walls = wallModeOf(opts.walls); doll.setMode(walls);

    // ---- finishing: bloom, the grade, SMAA (no GTAO: three r160's GTAO pass can't take an orthographic camera)
    const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 400);
    const D = 150; cam.up.set(0, kc, -k);
    const comp = makeComposer(renderer, scene, cam, 64, 64, { ao: false });
    const grade = comp.passes.find((q) => q.uniforms?.warm);
    let size = [0, 0];
    function resize(w, h) {
      if (w === size[0] && h === size[1]) return; size = [w, h];
      renderer.setSize(w, h, false); el.style.width = w + 'px'; el.style.height = h + 'px'; comp.setSize(w, h);
    }
    function frame(view) {
      resize(Math.round(view.w), Math.round(view.h));
      cam.position.set(0, D * k, D * kc); cam.lookAt(0, 0, 0);
      cam.left = -view.ox / view.s; cam.right = (view.w - view.ox) / view.s;
      cam.top = view.oy / view.s; cam.bottom = -(view.h - view.oy) / view.s;
      cam.near = 1; cam.far = D * 2.5; cam.updateProjectionMatrix();
    }
    // fit the sun's shadow box to what is on screen (plus what can cast into it)
    const corners = Array.from({ length: 8 }, () => new THREE.Vector3()), lv = new THREE.Matrix4(), sunDir = new THREE.Vector3();
    function fitShadow() {
      const x0 = cam.left - 4, x1 = cam.right + 4, z0 = -cam.top / k - 6, z1 = -cam.bottom / k + 12, y1 = 24 / U;
      const c = new THREE.Vector3((x0 + x1) / 2, 0, (z0 + z1) / 2);
      sun.position.copy(c).addScaledVector(sunDir, 60); sun.target.position.copy(c); sun.updateMatrixWorld(); sun.target.updateMatrixWorld();
      lv.lookAt(sun.position, c, new THREE.Vector3(0, 1, 0)); lv.setPosition(sun.position); lv.invert();
      let i = 0; for (const x of [x0, x1]) for (const y of [0, y1]) for (const z of [z0, z1]) corners[i++].set(x, y, z).applyMatrix4(lv);
      const sc = sun.shadow.camera; let a = Infinity, b = -Infinity, cc = Infinity, d = -Infinity, n = Infinity, f = -Infinity;
      for (const p of corners) { a = Math.min(a, p.x); b = Math.max(b, p.x); cc = Math.min(cc, p.y); d = Math.max(d, p.y); n = Math.min(n, -p.z); f = Math.max(f, -p.z); }
      sc.left = a; sc.right = b; sc.bottom = cc; sc.top = d; sc.near = Math.max(0.1, n - 40); sc.far = f + 5; sc.updateProjectionMatrix();
    }

    await texturesReady();
    host.insertBefore(el, host.firstChild);

    const personH = (1.75 * C.personScale) / U; // in cells
    let lastT = null, nearMode = false;
    const vis = [];
    return {
      k, kc,
      heightPx: (h, view) => h * kc * view.s,
      personHeight: personH,
      render(w, view, t, posOf) {
        if (!alive) return;
        frame(view);
        const dt = lastT == null ? 0 : Math.min(0.1, (t - lastT) / 1000); lastT = t;
        // daylight from the hour: the sun arcs east to west from the camera's side, so facades stay lit
        const S = skyAt(opts.hourOf(w.tick) + (w.tick % 6) / 6);
        sunDir.set(...S.sunDir).normalize();
        sun.intensity = TOWN_ART.sun * S.sunK; sun.color.set(S.sunColor);
        // three r160 has no scene-wide environment intensity: night dims the exposure, cools the grade and lights the windows
        renderer.toneMappingExposure = C.exposure * (1 - TOWN_ART.night.dim * S.night); moon.intensity = S.night * 0.8;
        if (grade) { grade.uniforms.warm.value = 0.03 - 0.07 * S.night; grade.uniforms.sat.value = 1.08 - 0.3 * S.night; }
        const burning = T.update(w, t, S.night);
        burnLight.intensity = burning ? 30 * (0.75 + 0.25 * Math.sin(t / 70)) : 0;
        if (burning) burnLight.position.set((burning.rect[0] + burning.rect[2]) / 2 / U, burning.h * 0.5 / U, (burning.rect[3] + 2) / U);

        crowd.work();
        curW = w;
        const cxm = (cam.left + cam.right) / 2 * U, czm = -(cam.top + cam.bottom) / 2 / k * U; // the middle of the view, on the ground (m)
        doll.update({ dt, sdt: dt, focus: { x: cxm, z: czm }, now: t, hour: S.hour ?? opts.hourOf(w.tick) });
        const held = walls !== 'up' ? doll.held() : null;
        // people: who is where, which way they face, and how fast they go
        const pxH = personH * kc * view.s;
        nearMode = nearMode ? pxH >= C.lod.farPx : pxH >= C.lod.nearPx;
        const cap = small ? C.lod.maxNear.small : C.lod.maxNear.big;
        vis.length = 0;
        const cxv = (cam.left + cam.right) / 2, cyv = -(cam.top + cam.bottom) / 2 / k;
        for (const b of w.beings) {
          if (b.gone || !crowd.person(b) || held?.has(b.id)) continue; // someone in an open room is drawn in it
          let tr = track.get(b.id); if (!tr) { tr = { heading: ((b.id % 5) - 2) * 0.35, x: null, y: null, speed: 0 }; track.set(b.id, tr); }
          const [x, y, , lifted] = posOf(b);
          if (tr.x != null && dt > 0) { const dx = x - tr.x, dy = y - tr.y, dist = Math.hypot(dx, dy);
            tr.speed += ((dist * U) / dt - tr.speed) * Math.min(1, dt * 6);
            if (dist > 1e-4) { const want = Math.atan2(dx, dy); let dh = want - tr.heading; dh = Math.atan2(Math.sin(dh), Math.cos(dh)); tr.heading += dh * Math.min(1, dt * 10); } }
          tr.x = x; tr.y = y;
          if (lifted || x < cam.left - 2 || x > cam.right + 2 || y < -cam.top / k - 2 || y > -cam.bottom / k + 4) continue;
          const sc = C.personScale * (b.age < 16 ? C.kidScale : 1) * (b.id === w.possessed ? 1.12 : 1);
          vis.push({ b, x: x * U, y: T.onTop(x * U, y * U), z: y * U, heading: tr.heading, speed: Math.min(tr.speed, 2.2), sc, d: Math.hypot(x - cxv, y - cyv) });
        }
        if (held) for (const it of doll.items((id) => { const b = w.beings.find((q) => q.id === id); return b && crowd.person(b) ? b : null; }, (b) => C.personScale * (b.age < 16 ? C.kidScale : 1))) { it.d = Math.hypot(it.x / U - cxv, it.z / U - cyv); vis.push(it); }
        if (nearMode) vis.sort((a, b) => a.d - b.d);
        crowd.draw(vis, nearMode ? cap : 0, dt, t);
        fitShadow(); shadows.frame(sun.target.position, sunDir, scene);
        comp.render();
        if (PHONE && t - lastFree > 2000) { lastFree = t; uploadAndFree(renderer, scene); } // phones: drop decoded pictures once they're on the GPU
      },
      /** rigged people alive and their cloned materials (memory checks) */
      crowdStats: () => crowd.stats(),
      /** Walls Up / Cutaway / Down (player setting). */
      setWalls(m) { walls = wallModeOf(m); doll.setMode(walls); },
      dollhouse: () => doll.debug(),
      dispose() { alive = false; doll.dispose(); crowd.dispose(); comp.dispose?.(); releaseScene(scene); renderer.renderLists?.dispose(); renderer.dispose(); renderer.forceContextLoss?.(); el.remove(); },
    };
  } catch (err) { alive = false; renderer.dispose(); renderer.forceContextLoss?.(); el.remove(); throw err; }
}
