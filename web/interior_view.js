// A place's inside, in 3D: the engine's room kit (buildInterior) dressed in the town's own PBR materials, in a scene of
// its own that the street view swaps in (one renderer, one WebGL context). Lit by the room's lamps, a soft sky fill by
// day and a warmer one at night. Everything built here is freed again by dispose(); the town's textures are shared,
// not copied, and are left alone.
import './engine_kit.js'; // the engine starts empty: register the 1924 kit first
import * as THREE from 'three';
import { buildInterior } from '../vendor/3d_engine/interiors.js';
import { roomGrid } from './interior_plan.js';

export const ROOM_ART = {
  // per kind: wall, floor and ceiling (town material name + tint), the booth fabric
  look: {
    diner: { wall: ['plaster', 0xf0e4c6], floor: ['wood3', 0xc9b79c], ceil: ['plaster', 0xf4ecda], fabric: 0x8e2a22, metal: 0xb9b4aa },
    bar: { wall: ['wood', 0x6e5540], floor: ['wood3', 0x8a7058], ceil: ['wood3', 0x5a4636], fabric: 0x2c3e5a, metal: 0x8a7d66 },
    shop: { wall: ['plaster', 0xd9cba8], floor: ['wood3', 0xb59c7c], ceil: ['plaster', 0xeee4cc], fabric: 0x5a4a38, metal: 0x7a756c },
    office: { wall: ['plaster', 0xd6ccb4], floor: ['wood3', 0xa58a6a], ceil: ['plaster', 0xf0e8d6], fabric: 0x3f4a3c, metal: 0x5d6660 },
    bank: { wall: ['stone', 0xe6dcc6], floor: ['stone', 0xbdb2a0], ceil: ['plaster', 0xf2ead8], fabric: 0x5a2a24, metal: 0xa08a52 },
    home: { wall: ['plaster', 0xc9b08c], floor: ['wood3', 0x9c8266], ceil: ['plaster', 0xe6dccb], fabric: 0x7a5a48, metal: 0x2e2c2a },
    church: { wall: ['plaster', 0xf2ebdc], floor: ['stone', 0xc4baa8], ceil: ['wood3', 0x7a6048], fabric: 0x7c2420, metal: 0xb09a5a },
    workshop: { wall: ['brick2', 0xffffff], floor: ['walk', 0xb8b0a4], ceil: ['wood3', 0x8a7a68], fabric: 0x4a4038, metal: 0x6f6b66 },
  },
  wood: 0xa88462, // furniture: the town's door planks, lighter
  uvTile: 1, // UVs in units of this many metres, as street3d's box() makes them (the materials' own repeat does the rest)
  fill: { day: 2.4, night: 1.2, sky: 0xdfe6ee, ground: 0x6a5444, nightSky: 0x6a6a80 }, // hemisphere fill
  window: { day: 2.2, color: 0xfff1dc }, // daylight in through the front windows (a directional light), by day only
  lamps: { day: 18, night: 30, refH: 3.2, maxK: 5 }, // the room's own lamps (candela), stronger in high rooms (x (h / refH)^2, at most maxK)
  bg: { day: 0xc9d2d8, night: 0x10141c }, // what you see through the glass and the door
  exposure: 1.0,
};

/** Box-project UVs in metres (u, v = the two axes across each face), so the town's textures keep their real scale. */
function metreUVs(geo, tile) {
  const p = geo.attributes.position, n = geo.attributes.normal; if (!p || !n) return;
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i)), x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const [u, v] = ay >= ax && ay >= az ? [x, z] : ax >= az ? [z, y] : [x, y];
    uv[i * 2] = u / tile; uv[i * 2 + 1] = v / tile;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

/** The room's materials for a place's look: the town's PBR materials, tinted. own: every material made here (to free). */
export function roomMaterials(spec, M, C = ROOM_ART, o = {}) {
  const look = C.look[spec.variant === 'bank' ? 'bank' : spec.kind] ?? C.look.shop, own = [], env = o.env ?? 0;
  const mine = (m) => { own.push(m); return m; };
  const tinted = ([name, tint], extra = {}) => { const m = mine((M[name] ?? M.plaster).clone()); m.color.set(tint); m.envMapIntensity = env; Object.assign(m, extra); return m; };
  const plain = (color, q = {}) => mine(new THREE.MeshStandardMaterial({ color, roughness: 0.8, envMapIntensity: env || 1, ...q }));
  const wood = mine(M.door.clone()); wood.envMapIntensity = env; wood.color.set(C.wood);
  const mats = {
    wall: tinted(look.wall), floor: tinted(look.floor), ceiling: tinted(look.ceil), trim: plain(0x3d2f24, { roughness: 0.6 }), wood,
    metal: plain(look.metal, { roughness: 0.45, metalness: 0.3 }), fabric: plain(look.fabric, { roughness: 0.9 }),
    glass: plain(0xb8c4cc, { transparent: true, opacity: 0.18, roughness: 0.05, depthWrite: false }), goods: plain(0xffffff, { roughness: 0.75 }),
    lamp: plain(0xfff0d0, { emissive: 0xffd49a, emissiveIntensity: 1.6 }),
  };
  return { mats, own };
}

/**
 * The room itself, with no scene round it: buildInterior dressed in roomMaterials (or o.mats, shared and not freed
 * here), metre UVs. o.lights === false takes the room's lamps' lights out (the town's dollhouse lights rooms by the sun).
 * Returns { group, room, grid, spec, lamps (lights), dispose() }.
 */
export function buildRoomModel(spec, M, C = ROOM_ART, o = {}) {
  const made = o.mats ? { mats: o.mats, own: [] } : roomMaterials(spec, M, C);
  const room = buildInterior(spec.kind, { w: spec.w, d: spec.d, h: spec.h, variant: spec.variant, doorX: spec.doorX, palette: ['#7a4a2a', '#a8452d', '#c9a45b', '#5a6a48', '#d8ccb0', '#3f4a5a'] }, made.mats, spec.seed);
  room.group.traverse((q) => { if (q.isMesh) metreUVs(q.geometry, C.uvTile); });
  let lamps = room.lights.map((l) => l.light).filter(Boolean);
  if (o.lights === false) { for (const l of lamps) { l.removeFromParent(); l.dispose?.(); } lamps = []; }
  return {
    group: room.group, room, spec, grid: roomGrid(room), lamps,
    dispose() { room.group.removeFromParent(); room.group.traverse((q) => { q.geometry?.dispose(); if (q.isInstancedMesh) q.dispose(); }); for (const m of made.own) m.dispose(); for (const l of lamps) l.dispose?.(); },
  };
}

/**
 * Build the inside of a place. spec: interior_plan.interiorSpecOf. M: the street's materials (townMaterials).
 * Returns { scene, room (buildInterior's result), grid (walk grid), spec, light(S), dispose() }.
 */
export function buildRoom(spec, M, C = ROOM_ART) {
  const R = buildRoomModel(spec, M, C), room = R.room;
  const scene = new THREE.Scene();
  scene.add(room.group);
  const hemi = new THREE.HemisphereLight(C.fill.sky, C.fill.ground, C.fill.day); scene.add(hemi);
  const sun = new THREE.DirectionalLight(C.window.color, C.window.day); sun.position.set(spec.doorX * 0.3, room.size.h * 1.6, room.size.d * 1.2); sun.target.position.set(0, 0, -room.size.d * 0.2); scene.add(sun, sun.target);
  const lamps = R.lamps;
  const bg = new THREE.Color(); scene.background = bg;
  const day = new THREE.Color(C.bg.day), night = new THREE.Color(C.bg.night), skyDay = new THREE.Color(C.fill.sky), skyNight = new THREE.Color(C.fill.nightSky);
  return {
    scene, room, spec, grid: R.grid,
    /** Light for the hour (S: town.skyAt). */
    light(S) {
      const n = S.night;
      hemi.intensity = C.fill.day * (1 - n) + C.fill.night * n; hemi.color.copy(skyDay).lerp(skyNight, n);
      sun.intensity = C.window.day * (1 - n) * Math.min(1, S.day * 3);
      const hk = Math.min(C.lamps.maxK, (spec.h / C.lamps.refH) ** 2);
      for (const l of lamps) l.intensity = (C.lamps.day * (1 - n) + C.lamps.night * n) * hk;
      bg.copy(day).lerp(night, n);
    },
    dispose() {
      R.dispose();
      hemi.dispose?.(); sun.dispose?.();
      scene.clear();
    },
  };
}
