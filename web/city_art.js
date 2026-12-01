// The city from above, drawn with the street's art: Poly Haven PBR materials, the HDRI sky, sun shadows, bloom and the
// grade, the street's procedural facades, its props, and the rigged townsfolk walking where the sim puts them.
// The camera is the same tilted orthographic one as city3d.js (no yaw), so a ground point (x, y) in map cells lands at
// screen (ox + x*s, oy + y*s*k) and the 2D canvas above (taps, rings, labels) lines up to the pixel.
// It shares the street's assets in public/street, so it is loaded lazily and never ships in the Play or demo builds;
// those keep the light city in city3d.js. This module only draws; it never changes the world.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { setBase, loadSky, streetMaterials, texturesReady, pbr, box, plane, building, clutter, awningTex, gradTex, rng, makeComposer, prepPerson, dress, outfit, capTextures, BUDGET, PHONE, releaseScene, ASSET, uploadAndFree } from './street3d.js';
import { lookFor } from './street_cast.js';

export const CITY_ART = {
  pitchDeg: 45, // camera tilt: 90 is straight down
  metresPerCell: 2.5, // one map cell is this many metres of street
  personScale: 1.3, // townsfolk a touch larger than life, so they read from above on a phone
  kidScale: 0.7,
  smallWidth: 700, // narrower than this (CSS px) counts as a phone
  dpr: { small: 1.5, big: 1.5 },
  shadowMap: { small: 2048, big: 4096 },
  exposure: 0.95,
  pad: 40, // cells of land drawn past each map edge, so the view never shows the void
  road: { width: 2.6, curb: 0.15, apron: 0.45 }, // road width and sidewalk apron in cells, curb height in metres
  floors: { home: 2, work: 2, civic: 3 },
  // people: rigged and animated when they are at least nearPx tall on screen, otherwise baked poses drawn instanced
  lod: { perModel: 96, grid: 0.05, nearPx: 34, farPx: 28, maxNear: { small: 24, big: 48 }, walkSpeed: 1.2, stepHz: 1.7, poses: [0.12, 0.62] },
  sun: 3.0,
  night: { dim: 0.55, ramp: 7 }, // share of the exposure taken away at full night
  windows: { day: 0.04, night: 1.3 }, // lit rooms behind the glass (emissive, warm)
  lampsAt: 6.5, // cells between street lamps
  propGrid: 0.05, // metres: props are simplified to this grid (they are only ever seen from above)
};

// how each place looks: a facade spec for the street's building(), or a special kind; keyed by the lens's place keys
const LOOK = {
  cityhall: { floors: 3, wall: 'stone', trim: 'stone', sign: ['#e9e0c8', '#3a1d16'] },
  bank: { floors: 2, wall: 'stone', trim: 'stone', sign: ['#14202c', '#d9c38a'] },
  clarion: { floors: 2, wall: 'brick2', trim: 'stone', sign: ['#1f2a24', '#e8d9a8'] },
  precinct: { floors: 2, wall: 'brick', trim: 'stone', sign: ['#14202c', '#d9c38a'] },
  diner: { floors: 1, wall: 'plaster', trim: 'stone', sign: ['#5b1f18', '#f0e2b6'], awning: ['#7c2a22', '#e9dfc8'] },
  jazz: { floors: 2, wall: 'brick2', trim: 'stone', sign: ['#14202c', '#d9c38a'], awning: ['#24364f', '#e8e0cb'] },
  backroom: { floors: 1, wall: 'wood', trim: 'wood3', sign: ['#1f2a24', '#e8d9a8'], awning: ['#2f4b3a', '#e6dcc3'] },
  warehouse: { floors: 2, wall: 'wood2', trim: 'wood3', sign: ['#e9e0c8', '#3a1d16'] },
  board1: { floors: 2, wall: 'wood', trim: 'wood3' },
  board2: { floors: 2, wall: 'wood2', trim: 'wood3' },
  tenA: { floors: 2, wall: 'brick', trim: 'stone' },
  tenB: { floors: 2, wall: 'brick2', trim: 'stone' },
  elm1: { floors: 2, wall: 'plaster', trim: 'stone', awning: ['#2f4b3a', '#e6dcc3'] },
  elm2: { kind: 'houses' }, hill: { kind: 'houses' },
  church: { kind: 'church' }, ironworks: { kind: 'works' }, docks: { kind: 'docks' }, railyard: { kind: 'rail' }, park: { kind: 'park' }, market: { kind: 'market' },
};
const OPEN = new Set(['park', 'docks', 'railyard', 'market']); // places people stand in the open (no building over them)
const PROPS = ['street_lamp_01', 'fire_hydrant', 'metal_trash_can', 'wooden_barrels_01', 'wooden_crate_01', 'wooden_crate_02', 'painted_wooden_bench', 'barrel_03', 'cardboard_box_01', 'hand_truck'];

// ---------------------------------------------------------------- merging: the whole town becomes one mesh per material
function collect(bins, obj) {
  obj.updateMatrixWorld(true);
  obj.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh || o.isSkinnedMesh || o.userData.keep) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    if (mats.length > 1) return; // not used by the town pieces
    const m = mats[0];
    let g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    if (!g.attributes.normal) g.computeVertexNormals();
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    g.applyMatrix4(o.matrixWorld);
    if (!bins.has(m)) bins.set(m, { geos: [], cast: false });
    const b = bins.get(m); b.geos.push(g); b.cast ||= o.castShadow;
  });
}
function flush(bins, parent) {
  for (const [m, b] of bins) {
    const mesh = new THREE.Mesh(mergeGeometries(b.geos), m);
    mesh.castShadow = b.cast && !m.transparent; mesh.receiveShadow = true; parent.add(mesh);
    for (const g of b.geos) g.dispose();
  }
  bins.clear();
}
const shadows = (o) => { o.traverse((m) => { if (m.isMesh) { m.castShadow = !m.material.transparent; m.receiveShadow = true; } }); return o; };

// ---------------------------------------------------------------- special places (all sizes in metres)
function gable(w, rise, depth, mat) { // a pitched roof whose ridge runs front to back
  const s = new THREE.Shape(); s.moveTo(-w / 2, 0); s.lineTo(w / 2, 0); s.lineTo(0, rise); s.lineTo(-w / 2, 0);
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false }); g.translate(0, 0, -depth);
  return new THREE.Mesh(g, mat);
}
function house(M, w, d, wall, r) {
  const g = new THREE.Group(), add = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); g.add(m); return m; };
  const h = 5.6, pitch = w * 0.42;
  add(box(w, h, d, 2), wall, 0, h / 2, -d / 2);
  add(gable(w - 0.02, pitch * 0.96, d - 0.04, wall).geometry, wall, 0, h, -0.02);
  // roof slopes: two tilted slabs over the gable
  const slope = Math.hypot(w / 2, pitch), a = Math.atan2(pitch, w / 2);
  for (const s of [-1, 1]) { const m = add(box(slope + 0.35, 0.14, d + 0.6, 2), M.roofShingle, s * w / 4, h + pitch / 2 + 0.06, -d / 2); m.rotation.z = -s * a; }
  add(box(w + 0.2, 0.18, 0.2, 1), M.stone, 0, h, 0.05);
  // windows, door and a porch
  for (const [x, y] of [[-w / 4, 1.7], [w / 4, 1.7], [-w / 4, 4.3], [w / 4, 4.3], [0, h + pitch * 0.38]]) {
    if (x === -w / 4 && y === 1.7) continue; // the door goes here
    add(box(0.95, 1.45, 0.08, 1), M.glassDark, x, y, 0.02); add(box(1.15, 0.1, 0.16, 1), M.stone, x, y - 0.78, 0.06); add(box(1.15, 0.12, 0.12, 1), M.frame, x, y + 0.78, 0.04);
    if (r() < 0.6) add(box(0.9, 1.3, 0.02, 1), M.blind, x, y + 0.05, 0.065);
  }
  add(box(1.0, 2.2, 0.1, 1), M.door, -w / 4, 1.1 + 0.3, 0.04);
  add(box(w * 0.62, 0.3, 1.8, 1), M.wood3, -w * 0.12, 0.15, 0.9);
  for (const x of [-w * 0.42, w * 0.18]) add(box(0.14, 2.7, 0.14, 1), M.wood3, x, 1.65, 1.7);
  const pr = add(box(w * 0.7, 0.12, 2.1, 1), M.roofShingle, -w * 0.12, 3.05, 0.95); pr.rotation.x = 0.18;
  add(box(0.6, 1.8, 0.6, 1), M.brick, w * 0.25, h + pitch * 0.55, -d * 0.6);
  return shadows(g);
}
function church(M, w, d) {
  const g = new THREE.Group(), add = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); g.add(m); return m; };
  const bw = Math.min(12, w * 0.8), bd = d - 4.2;
  add(box(bw, 8, bd, 3), M.plaster, 0, 4, -4.2 - bd / 2);
  add(gable(bw + 0.6, 5, bd + 0.6, M.roofShingle).geometry, M.roofShingle, 0, 8, -3.9);
  add(gable(bw - 0.1, 4.8, 0.2, M.plaster).geometry, M.plaster, 0, 8, -4.0);
  add(box(4, 15, 4, 2), M.plaster, 0, 7.5, -2.0);
  const sp = add(new THREE.ConeGeometry(2.7, 8.5, 4), M.roofShingle, 0, 15 + 4.25, -2.0); sp.rotation.y = Math.PI / 4;
  add(box(1.8, 3.2, 0.2, 1), M.door, 0, 1.6, 0.02);
  add(box(1.6, 2.0, 0.2, 1), M.glassDark, 0, 12.4, 0.02);
  for (const x of [-bw / 2 - 0.02, bw / 2 + 0.02]) for (let z = -6; z > -4.2 - bd + 1.5; z -= 3.2) { const m = add(box(0.12, 3.0, 1.1, 1), M.glassDark, x, 4.2, z); m.material = M.glassDark; }
  for (const x of [-3.6, 3.6]) add(box(1.1, 3.0, 0.2, 1), M.glassDark, x, 4.2, -4.12);
  add(box(4.6, 0.3, 4.6, 1), M.stone, 0, 15, -2.0);
  return shadows(g);
}
function works(M, w, d, r) { // the ironworks: a brick shed with a sawtooth roof and three stacks
  const g = new THREE.Group(), add = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); g.add(m); return m; };
  const h = 8;
  add(box(w, h, d, 3), M.brick2, 0, h / 2, -d / 2);
  const teeth = Math.max(3, Math.round(d / 5)), tz = d / teeth;
  for (let i = 0; i < teeth; i++) { // ridges run east-west so the glazed faces look at the camera
    const s = new THREE.Shape(); s.moveTo(0, 0); s.lineTo(tz, 0); s.lineTo(tz, 2.6); s.lineTo(0, 0);
    const geo = new THREE.ExtrudeGeometry(s, { depth: w, bevelEnabled: false }); geo.rotateY(Math.PI / 2); geo.translate(-w / 2, 0, 0);
    add(geo, M.roofShingle, 0, h, -(i + 1) * tz + tz); // slope rises toward the front
    add(box(w - 0.4, 2.2, 0.08, 1), M.glassDark, 0, h + 1.2, -i * tz - 0.05);
  }
  add(box(w * 0.4, 5.2, 0.2, 1), M.door, -w * 0.18, 2.6, 0.02);
  for (let x = w * 0.08; x < w / 2 - 1; x += 2.4) for (const y of [2.4, 5.6]) add(box(1.3, 2.0, 0.1, 1), M.glassDark, x, y, 0.03);
  add(box(w + 0.3, 0.5, 0.4, 1), M.stone, 0, h - 0.2, 0.1);
  for (let i = 0; i < 3; i++) { const sx = w / 2 - 1.6 - i * 2.4; add(new THREE.CylinderGeometry(0.7, 0.95, 8, 16), M.brick, sx, h + 4, -d * 0.3); add(new THREE.CylinderGeometry(0.82, 0.82, 0.5, 16), M.metal, sx, h + 8, -d * 0.3); }
  return shadows(g);
}
function docks(M, w, d, toWater) {
  const g = new THREE.Group(), add = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); g.add(m); return m; };
  add(box(w, 0.5, d, 1.8), M.wood3, 0, 0.25, 0);
  const jl = toWater, jw = 3.2; // a jetty out over the river
  add(box(jl, 0.4, jw, 1.8), M.wood3, -w / 2 - jl / 2, 0.3, -d * 0.1);
  for (let x = -w / 2 - jl + 0.6; x < -w / 2; x += 2.2) for (const z of [-d * 0.1 - jw / 2 + 0.2, -d * 0.1 + jw / 2 - 0.2]) add(new THREE.CylinderGeometry(0.16, 0.16, 2.4, 8), M.pole, x, -0.6, z);
  // crane: mast, jib and a hanging crate
  const cx = -w / 2 + 1.2, cz = -d * 0.1 - jw / 2 - 0.6;
  add(box(0.45, 9, 0.45, 1), M.wood3, cx, 4.5, cz); const jib = add(box(7, 0.35, 0.35, 1), M.wood3, cx - 2.6, 8.4, cz); jib.rotation.z = 0.12;
  add(box(0.04, 3.2, 0.04, 1), M.wire, cx - 5.4, 6.6, cz);
  // a moored boat
  const hull = new THREE.Shape(); hull.moveTo(-1.4, 0); hull.lineTo(1.4, 0); hull.lineTo(1.7, 1.2); hull.lineTo(-1.7, 1.2); hull.lineTo(-1.4, 0);
  const hg = new THREE.ExtrudeGeometry(hull, { depth: 9, bevelEnabled: false }); hg.translate(0, -0.7, -4.5);
  add(hg, M.wood2, -w / 2 - jl * 0.55, 0, -d * 0.1 + jw / 2 + 2.2);
  add(box(2.2, 1.6, 2.6, 1), M.plaster, -w / 2 - jl * 0.55, 1.3, -d * 0.1 + jw / 2 + 1.6);
  return shadows(g);
}
function railyard(M, w, d) {
  const g = new THREE.Group(), add = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); g.add(m); return m; };
  add(box(w, 0.08, d, 3), M.dirt, 0, 0.04, 0);
  for (const tx of [-w * 0.22, w * 0.22]) {
    for (let z = -d / 2 + 0.4; z < d / 2; z += 0.75) add(box(2.4, 0.12, 0.24, 1), M.wood3, tx, 0.12, z);
    for (const s of [-0.72, 0.72]) add(box(0.09, 0.14, d, 1), M.metal, tx + s, 0.24, 0);
  }
  // boxcars on one track, a little engine on the other
  for (let i = 0; i < 2; i++) { const z = -d / 2 + 4 + i * 6.6; add(box(2.7, 2.9, 6.2, 2), M.wood, -w * 0.22, 0.75 + 1.45, z); add(box(2.9, 0.16, 6.4, 1), M.roofShingle, -w * 0.22, 3.7, z);
    for (const wz of [-2, 2]) add(box(2.2, 0.6, 1.2, 1), M.frame, -w * 0.22, 0.5, z + wz); }
  const ex = w * 0.22, ez = d * 0.1;
  add(new THREE.CylinderGeometry(0.95, 0.95, 5.2, 18).rotateX(Math.PI / 2), M.frame, ex, 2.0, ez + 1);
  add(box(2.5, 2.7, 2.4, 1), M.frame, ex, 2.3, ez - 2.8); add(box(2.7, 0.15, 2.6, 1), M.roofShingle, ex, 3.7, ez - 2.8);
  add(new THREE.CylinderGeometry(0.32, 0.4, 1.4, 12), M.frame, ex, 3.3, ez + 2.8);
  add(box(2.6, 0.7, 7.5, 1), M.frame, ex, 0.8, ez);
  return shadows(g);
}
function park(M, w, d, r) {
  const g = new THREE.Group(), add = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); g.add(m); return m; };
  add(box(w, 0.12, d, 3), M.lawn, 0, 0.06, 0);
  add(box(w, 0.13, 1.6, 2), M.path, 0, 0.065, 0); add(box(1.6, 0.13, d, 2), M.path, 0, 0.066, 0);
  // bandstand at the crossing
  add(new THREE.CylinderGeometry(2.2, 2.3, 0.6, 8), M.stone, 0, 0.3, 0);
  for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4 + Math.PI / 8; add(new THREE.CylinderGeometry(0.07, 0.07, 2.4, 6), M.frame, Math.cos(a) * 2, 1.8, Math.sin(a) * 2); }
  const roof = add(new THREE.ConeGeometry(2.7, 1.4, 8), M.roofShingle, 0, 3.7, 0); roof.rotation.y = Math.PI / 8;
  // trees: lumpy crowns on worn trunks
  for (let i = 0; i < 7; i++) {
    const qx = (i % 2 ? 1 : -1) * (2.6 + r() * (w / 2 - 3.6)), qz = (i % 3 - 1) * (d / 3) + (r() - 0.5) * 1.5;
    if (Math.abs(qx) < 2.4 && Math.abs(qz) < 2.4) continue;
    add(new THREE.CylinderGeometry(0.16, 0.24, 2.6, 8), M.pole, qx, 1.3, qz);
    for (let k = 0; k < 4; k++) { const geo = new THREE.IcosahedronGeometry(1.1 + r() * 0.6, 2); const p = geo.attributes.position, ph = i * 1.7 + k * 2.3;
      for (let v = 0; v < p.count; v++) { const x = p.getX(v), y = p.getY(v), z = p.getZ(v), j = 1 + 0.13 * Math.sin(x * 3.1 + ph) * Math.cos(z * 2.7 - ph) + 0.08 * Math.sin(y * 4.3 + ph); p.setXYZ(v, x * j, y * j * 0.85, z * j); }
      geo.computeVertexNormals(); add(geo, M.leaves[(i + k) % M.leaves.length], qx + (r() - 0.5) * 1.6, 3.0 + r() * 1.2, qz + (r() - 0.5) * 1.6); }
  }
  return shadows(g);
}
function market(M, w, d, r) {
  const g = new THREE.Group(), add = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); g.add(m); return m; };
  add(box(w, 0.1, d, 2.5), M.street, 0, 0.05, 0);
  const stripes = [['#7c2a22', '#e9dfc8'], ['#2f4b3a', '#e6dcc3'], ['#24364f', '#e8e0cb'], ['#8a6a20', '#efe4c8']];
  const sw = Math.min(4, w / 2 - 1), sd = 2.4;
  for (let i = 0; i < 4; i++) {
    const x = (i % 2 ? 1 : -1) * w / 4, z = (i < 2 ? -1 : 1) * d / 4;
    add(box(sw, 0.95, 0.9, 1), M.wood3, x, 0.5, z + 0.4);
    for (const [px, pz] of [[-sw / 2, -sd / 2], [sw / 2, -sd / 2], [-sw / 2, sd / 2], [sw / 2, sd / 2]]) add(box(0.09, 2.6, 0.09, 1), M.wood3, x + px, 1.3, z + pz);
    const am = new THREE.MeshStandardMaterial({ map: awningTex(...stripes[i]), roughness: 0.9, side: THREE.DoubleSide }); am.map.repeat.set(sw / 2.2, 1);
    const a = add(new THREE.PlaneGeometry(sw + 0.3, sd + 0.6), am, x, 2.75, z); a.rotation.x = -Math.PI / 2 + 0.22;
    for (let k = 0; k < 5; k++) add(box(0.32, 0.18, 0.28, 1), M.goods[(i * 5 + k) % M.goods.length], x - sw / 2 + 0.4 + k * (sw - 0.8) / 4, 1.07, z + 0.35);
  }
  return shadows(g);
}

// vertex clustering: snap vertices to a grid of q metres (kept apart by which way they face) and average them.
// Linear time, no dependencies; at city distances a 30 000-triangle lamp or person reads the same with a tenth of that.
function simplify(geo, q) {
  const pos = geo.attributes.position, nor = geo.attributes.normal, n = pos.count, names = Object.keys(geo.attributes);
  const keyOf = new Map(), remap = new Uint32Array(n), sums = [], counts = [];
  for (let i = 0; i < n; i++) {
    const oct = nor ? (nor.getX(i) > 0 ? 1 : 0) | (nor.getY(i) > 0 ? 2 : 0) | (nor.getZ(i) > 0 ? 4 : 0) : 0;
    const extra = geo.attributes.cloth ? geo.attributes.cloth.getX(i) * 8 : 0;
    const key = (((Math.floor(pos.getX(i) / q) + 2048) * 4096 + Math.floor(pos.getY(i) / q) + 2048) * 4096 + Math.floor(pos.getZ(i) / q) + 2048) * 64 + oct + extra; // a number key: much faster than a string
    let j = keyOf.get(key);
    if (j === undefined) { j = sums.length; keyOf.set(key, j); sums.push(names.map((a) => new Float64Array(geo.attributes[a].itemSize))); counts.push(0); }
    remap[i] = j; counts[j]++;
    names.forEach((a, ai) => { const at = geo.attributes[a]; for (let c = 0; c < at.itemSize; c++) sums[j][ai][c] += at.getComponent(i, c); });
  }
  const out = new THREE.BufferGeometry();
  names.forEach((a, ai) => { const at = geo.attributes[a], Arr = at.array.constructor, arr = new Arr(sums.length * at.itemSize);
    for (let j = 0; j < sums.length; j++) for (let c = 0; c < at.itemSize; c++) arr[j * at.itemSize + c] = a === 'cloth' ? Math.round(sums[j][ai][c] / counts[j]) : at.normalized ? Math.round((sums[j][ai][c] / counts[j]) * 255) : sums[j][ai][c] / counts[j]; // getComponent gives normalised 0..1
    out.setAttribute(a, new THREE.BufferAttribute(arr, at.itemSize, at.normalized)); });
  const src = geo.index ? geo.index.array : Uint32Array.from({ length: n }, (_, i) => i), idx = [];
  for (let t = 0; t < src.length; t += 3) { const a = remap[src[t]], b = remap[src[t + 1]], c = remap[src[t + 2]]; if (a !== b && b !== c && a !== c) idx.push(a, b, c); }
  out.setIndex(idx);
  if (out.attributes.normal) { const nn = out.attributes.normal; for (let i = 0; i < nn.count; i++) { const v = new THREE.Vector3().fromBufferAttribute(nn, i).normalize(); nn.setXYZ(i, v.x, v.y, v.z); } }
  return out;
}

// ---------------------------------------------------------------- people: one baked pose per model, drawn instanced
const SKIP = /brows|lashes|eyes|teeth|tongue/;
const samplers = new WeakMap();
function sampler(map) {
  const img = map?.image; if (!img || !img.width) return null;
  if (samplers.has(map)) return samplers.get(map);
  if (samplers.has(map.source)) return samplers.get(map.source); // a clone of a map already sampled
  const N = 128, c = document.createElement('canvas'); c.width = c.height = N; const x = c.getContext('2d', { willReadFrequently: true });
  if (!x) return null;
  try { x.drawImage(img, 0, 0, N, N); } catch { return null; } // its picture was already freed after upload (phones)
  const d = x.getImageData(0, 0, N, N).data; c.width = c.height = 0;
  const f = (u, v) => { const px = ((Math.floor(u * N) % N) + N) % N, py = ((Math.floor(v * N) % N) + N) % N, i = (py * N + px) * 4; return [d[i] / 255, d[i + 1] / 255, d[i + 2] / 255, d[i + 3] / 255]; };
  samplers.set(map, f); samplers.set(map.source, f); return f;
}
// bake a posed, skinned model into one static geometry with vertex colours; 'cloth' marks suit (1) and hat (2) vertices
function bakePose(root, slots, q) {
  root.updateMatrixWorld(true);
  const parts = [], v = new THREE.Vector3(), col = new THREE.Color();
  root.traverse((o) => {
    if (!o.isSkinnedMesh || SKIP.test(o.name)) return;
    const g = o.geometry, pos = g.attributes.position, uv = g.attributes.uv, n = pos.count, m = o.material;
    const P = new Float32Array(n * 3), C = new Uint8Array(n * 3), K = new Uint8Array(n);
    const slot = slots.get(o.name) ?? 0, smp = sampler(m.map), tint = slot ? new THREE.Color(1, 1, 1) : m.color;
    for (let i = 0; i < n; i++) {
      v.fromBufferAttribute(pos, i); o.applyBoneTransform(i, v); v.applyMatrix4(o.matrixWorld); P.set([v.x, v.y, v.z], i * 3);
      const s = smp && uv ? smp(uv.getX(i), uv.getY(i)) : [1, 1, 1, 1];
      col.setRGB(s[0], s[1], s[2], THREE.SRGBColorSpace).multiply(tint);
      C[i * 3] = Math.min(255, col.r * 255); C[i * 3 + 1] = Math.min(255, col.g * 255); C[i * 3 + 2] = Math.min(255, col.b * 255); K[i] = slot;
    }
    let idx = Array.from(g.index ? g.index.array : [...Array(n).keys()]);
    if (/hair/.test(o.name) && smp && uv) { // cut-out hair: keep only the triangles that are mostly hair
      const keep = []; for (let t = 0; t < idx.length; t += 3) { let a = 0; for (let k = 0; k < 3; k++) a += smp(uv.getX(idx[t + k]), uv.getY(idx[t + k]))[3]; if (a / 3 > 0.5) keep.push(idx[t], idx[t + 1], idx[t + 2]); } idx = keep;
    }
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(P, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(C, 3, true)); geo.setAttribute('cloth', new THREE.BufferAttribute(K, 1));
    geo.setIndex(idx); geo.computeVertexNormals(); parts.push(simplify(geo, q));
  });
  return mergeGeometries(parts);
}
function crowdMaterial() {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75 });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float cloth; attribute vec3 iSuit; attribute vec3 iHat;')
      .replace('#include <color_vertex>', '#include <color_vertex>\n vColor.rgb *= cloth < 0.5 ? vec3(1.0) : (cloth < 1.5 ? iSuit : iHat);');
  };
  m.customProgramCacheKey = () => 'crowd';
  return m;
}

/**
 * Mount the art city into host (behind the 2D #map canvas). Resolves once the first frame can be drawn with its textures;
 * the townsfolk models keep loading after that. Same interface as createCity3D: { k, kc, heightPx, personHeight, render, dispose }.
 */
export async function createCityArt(host, world, opts) {
  const C = { ...CITY_ART, ...(opts.config ?? {}) };
  const base = opts.base; setBase(base);
  const U = C.metresPerCell, theta = (C.pitchDeg * Math.PI) / 180, k = Math.sin(theta), kc = Math.cos(theta);
  const small = (host.clientWidth || innerWidth) < C.smallWidth;
  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
  const dpr = Math.min(small ? C.dpr.small : C.dpr.big, window.devicePixelRatio || 1);
  renderer.setPixelRatio(dpr);
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = C.exposure;
  const el = renderer.domElement; el.className = 'city3d';
  let alive = true, lastFree = -1e9;
  try {
    const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    const scene = new THREE.Scene();
    const sky = await loadSky();
    scene.environment = sky.hdr; scene.background = new THREE.Color(0xb6c0c8);
    const M = streetMaterials(aniso);
    // the city's own pieces of the same material kit: tar roofs, a lawn, park paths, leaves, a palette for shop goods
    M.glassT = new THREE.MeshStandardMaterial({ color: 0x9fb2bc, metalness: 0.1, roughness: 0.05, transparent: true, opacity: 0.32, envMapIntensity: 1.4, depthWrite: false }); // no transmission pass from above
    M.lawn = pbr('dirt', { tint: 0x7d9a50 }, aniso);
    M.path = pbr('dirt', { tint: 0xd6c4a0 }, aniso);
    M.land = pbr('dirt', { tint: 0xc4beb2 }, aniso);
    M.leaves = [0x3e5a28, 0x4a662c, 0x354e24].map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.85 }));
    M.roofs = [pbr('brushed_concrete', { tint: 0x6e6862 }, aniso), pbr('brushed_concrete', { tint: 0x8a8278 }, aniso), pbr('rusty_metal_02', { tint: 0x6f6a66 }, aniso)];
    M.skylight = new THREE.MeshStandardMaterial({ color: 0x2c3438, roughness: 0.25, metalness: 0.1, envMapIntensity: 0.6 });
    M.goods = ['#7a4a2a', '#a8452d', '#c9a45b', '#5a6a48', '#d8ccb0', '#3f4a5a'].map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.7 }));
    const tile = (m, s) => { for (const key of ['map', 'normalMap', 'roughnessMap', 'aoMap']) if (m[key]) { m[key] = m[key].clone(); m[key].repeat.set(1 / s, 1 / s); m[key].needsUpdate = true; } };
    tile(M.lawn, 4); tile(M.path, 3); tile(M.land, 6); for (const m of M.roofs) tile(m, 3);
    M.land.vertexColors = true;
    M.room.emissive.set(0xffa850);

    const town = new THREE.Group(); scene.add(town); // everything in here is in metres; town.scale turns it into cells
    const L0 = world.land, W = L0.w, H = L0.h, P = C.pad;
    const bins = new Map();

    // ---- land: dirt and grass over the whole map and past its edges, a riverbed under the water
    const vn = (() => { const rr = rng(99), G = 64, t = []; for (let i = 0; i < G * G; i++) t.push(rr());
      const at = (i, j) => t[((j % G + G) % G) * G + ((i % G + G) % G)], sm = (q) => q * q * (3 - 2 * q);
      return (x, y) => { const ix = Math.floor(x), iy = Math.floor(y), fx = sm(x - ix), fy = sm(y - iy); const a = at(ix, iy), b = at(ix + 1, iy), c = at(ix, iy + 1), d = at(ix + 1, iy + 1); return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy; }; })();
    const smoothH = (L, x, y) => { const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
      return (heightAt(L, ix, iy) * (1 - fx) + heightAt(L, ix + 1, iy) * fx) * (1 - fy) + (heightAt(L, ix, iy + 1) * (1 - fx) + heightAt(L, ix + 1, iy + 1) * fx) * fy; };
    const heightAt = (L, x, y) => L.height[Math.min(L.h - 1, Math.max(0, Math.floor(y))) * L.w + Math.min(L.w - 1, Math.max(0, Math.floor(x)))];
    {
      const gw = W + 2 * P, gh = H + 2 * P, g = new THREE.PlaneGeometry(gw * U, gh * U, gw, gh);
      g.rotateX(-Math.PI / 2); g.translate((W / 2) * U, 0, (H / 2) * U);
      const pos = g.attributes.position, uv = g.attributes.uv, col = new Float32Array(pos.count * 3), c = new THREE.Color();
      const grass = new THREE.Color(0xa8b484), dirt = new THREE.Color(0xf0ece4), mud = new THREE.Color(0x5a5244);
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i) / U, y = pos.getZ(i) / U; uv.setXY(i, pos.getX(i) / 6, -pos.getZ(i) / 6);
        const h = heightAt(L0, x, y), n = vn(x / 7, y / 7) * 0.6 + vn(x / 2.3 + 9, y / 2.3) * 0.4;
        if (h < L0.baseLevel + 0.02) c.copy(mud); else c.copy(dirt).lerp(grass, Math.min(1, Math.max(0, (n - 0.35) * 2.2)));
        c.multiplyScalar(0.92 + n * 0.22); col.set([c.r, c.g, c.b], i * 3);
        pos.setY(i, h < L0.baseLevel + 0.02 ? -0.8 : 0);
      }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.computeVertexNormals();
      const m = new THREE.Mesh(g, M.land); m.receiveShadow = true; town.add(m);
    }
    // water: one sheet whose alpha is the cells below the water level, redrawn when the level moves
    const WQ = 4, wc = document.createElement('canvas'); wc.width = (W + 2 * P) * WQ; wc.height = (H + 2 * P) * WQ; const wx = wc.getContext('2d');
    const waterAlpha = new THREE.CanvasTexture(wc); waterAlpha.magFilter = THREE.LinearFilter; waterAlpha.userData.keep = true; // redrawn when the river rises
    const waterM = new THREE.MeshStandardMaterial({ color: 0x2a4248, roughness: 0.08, metalness: 0.1, envMapIntensity: 1.1, transparent: true, alphaMap: waterAlpha, depthWrite: false,
      normalMap: M.dirt.normalMap.clone(), normalScale: new THREE.Vector2(0.18, 0.18) });
    waterM.normalMap.repeat.set(30, 30); waterM.normalMap.needsUpdate = true;
    const water = new THREE.Mesh(new THREE.PlaneGeometry((W + 2 * P) * U, (H + 2 * P) * U), waterM);
    water.rotation.x = -Math.PI / 2; water.position.set((W / 2) * U, 0.05, (H / 2) * U); water.receiveShadow = true; water.renderOrder = 1; town.add(water);
    let lastLevel = null;
    function paintWater(L) {
      const img = wx.createImageData(wc.width, wc.height);
      for (let y = 0; y < wc.height; y++) for (let x = 0; x < wc.width; x++) { const h = smoothH(L, x / WQ - P - 0.5, y / WQ - P - 0.5), a = Math.max(0, Math.min(1, (L.level - h) * 60)); const i = (y * wc.width + x) * 4; img.data[i] = img.data[i + 1] = img.data[i + 2] = a * 255; img.data[i + 3] = 255; }
      wx.putImageData(img, 0, 0); waterAlpha.needsUpdate = true; lastLevel = L.level;
    }
    paintWater(L0);

    // ---- streets: brick paving along the lines the 2D map draws, sidewalks round every building
    const R = C.road, roadM = M.street, tops = []; // tops: raised sidewalk rects [x0, y0, x1, y1] in cells
    for (const x of opts.streetsX ?? []) { const m = new THREE.Mesh(plane(R.width * U, (H + 2 * P) * U, 1), roadM); m.rotation.x = -Math.PI / 2; m.position.set((x + 0.45) * U, 0.03, (H / 2) * U); m.receiveShadow = true; collect(bins, m); }
    for (const y of opts.streetsY ?? []) { const x0 = 3.6, len = W + P - x0; const m = new THREE.Mesh(plane(len * U, R.width * U, 1), roadM); m.rotation.x = -Math.PI / 2; m.position.set((x0 + len / 2) * U, 0.035, (y + 0.45) * U); m.receiveShadow = true; collect(bins, m); }

    // ---- buildings
    const r = rng(1924), short = opts.short ?? {}, recs = [];
    const boardsM = M.door, fireM = new THREE.SpriteMaterial({ map: gradTex('radial'), color: 0xff7a30, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true });
    const smokeM = new THREE.SpriteMaterial({ map: gradTex('radial'), color: 0x3a3430, transparent: true, opacity: 0.6, depthWrite: false });
    const floodM = waterM.clone(); floodM.alphaMap = null; floodM.opacity = 0.75;
    const props = {}; const putProp = (name, x, z, ry = 0, s = 1) => (props[name] ??= []).push([x, z, ry, s]);
    for (const p of world.places) {
      const look = LOOK[p.key] ?? (p.props.includes('home') ? { floors: C.floors.home, wall: 'brick', trim: 'stone' } : { floors: C.floors.work, wall: 'brick2', trim: 'stone' });
      const x0 = p.x * U, z0 = p.y * U, w = p.w * U, d = p.h * U, cx = x0 + w / 2, front = z0 + d, inset = 0.4;
      const open = OPEN.has(p.key);
      const rec = { idx: world.places.indexOf(p), p, x0, z0, w, d, h: 0, front };
      if (!open) { // raised sidewalk apron with a curb
        const a = R.apron * U, ap = new THREE.Mesh(box(w + 2 * a, R.curb, d + 2 * a, 3), M.walk); ap.position.set(cx, R.curb / 2, z0 + d / 2); collect(bins, ap);
        tops.push([p.x - R.apron, p.y - R.apron, p.x + p.w + R.apron, p.y + p.h + R.apron]);
      }
      const y0 = open ? 0 : R.curb;
      let obj, h;
      if (look.kind === 'houses') {
        obj = new THREE.Group(); const n = Math.max(1, Math.round(w / 6.5)), hw = (w - inset * 2) / n;
        for (let i = 0; i < n; i++) { const hs = house(M, hw - 1.0, d - inset * 2 - 2.4, [M.wood, M.wood2, M.plaster][(p.id + i) % 3], r); hs.position.set(-w / 2 + inset + hw * (i + 0.5), 0, -2.2); obj.add(hs); }
        obj.position.set(cx, y0, front - inset); h = 5.6 + w * 0.2;
        putProp('metal_trash_can', x0 + 0.6, front + 0.4);
      } else if (look.kind === 'church') { obj = church(M, w - inset * 2, d - inset * 2); obj.position.set(cx, y0, front - inset); h = 19; }
      else if (look.kind === 'works') { obj = works(M, w - inset * 2, d - inset * 2, r); obj.position.set(cx, y0, front - inset); h = 12;
        for (let i = 0; i < 4; i++) putProp(i % 2 ? 'barrel_03' : 'wooden_crate_02', x0 + w - 1.2 - i * 0.9, front + 0.5, r() * 3); }
      else if (look.kind === 'docks') { obj = docks(M, w, d, Math.max(3, (p.x - 0.6) * U)); obj.position.set(cx, 0, z0 + d / 2); h = 9;
        for (let i = 0; i < 9; i++) putProp(['wooden_crate_01', 'wooden_barrels_01', 'wooden_crate_02', 'barrel_03'][i % 4], x0 + 1.5 + (i % 3) * 2.2 + r() * 0.6, z0 + d * 0.45 + Math.floor(i / 3) * 1.9, r() * 3);
        putProp('hand_truck', x0 + w - 2, z0 + d - 1.5, 0.6); }
      else if (look.kind === 'rail') { obj = railyard(M, w, d); obj.position.set(cx, 0, z0 + d / 2); h = 4; }
      else if (look.kind === 'park') { obj = park(M, w, d, r); obj.position.set(cx, 0, z0 + d / 2); h = 5;
        for (const [bx, bz, ry] of [[-w / 4, -1.4, 0], [w / 4, -1.4, 0], [-w / 4, 1.4, Math.PI], [w / 4, 1.4, Math.PI]]) putProp('painted_wooden_bench', cx + bx, z0 + d / 2 + bz, ry);
        putProp('street_lamp_01', cx - 1.4, z0 + d / 2 - 1.4); putProp('street_lamp_01', cx + 1.4, z0 + d / 2 + 1.4); }
      else if (look.kind === 'market') { obj = market(M, w, d, r); obj.position.set(cx, 0, z0 + d / 2); h = 3;
        for (let i = 0; i < 6; i++) putProp(['wooden_crate_01', 'barrel_03', 'cardboard_box_01'][i % 3], x0 + 0.8 + r() * (w - 1.6), z0 + d / 2 + (r() - 0.5) * 1.2, r() * 3, 0.9); }
      else {
        const floors = look.floors, fw = w - inset * 2, fd = d - inset * 2;
        h = floors === 1 ? 5.4 : 4.2 + (floors - 1) * 3.4 + 0.6;
        const kind = /wood/.test(look.wall) ? 'wood' : 'masonry';
        const sg = look.sign ?? ['#1f2a24', '#e8d9a8'];
        obj = building(M, { w: fw, h, depth: fd, wall: look.wall, trim: look.trim, floors, kind, sign: (short[p.key] ?? p.name), signBg: sg[0], signFg: sg[1], awning: look.awning ?? null }, r);
        if (fd > 9) clutter(obj, M, { w: fw, h, floors, kind, name: short[p.key] ?? p.name }, r);
        // a tar roof with low parapets, and a few vents
        const add = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; obj.add(m); return m; };
        add(box(fw, 0.16, fd - 0.3, 3), M.roofs[p.id % M.roofs.length], 0, h + 0.08, -fd / 2 - 0.15);
        for (let i = 0, n = Math.max(1, Math.floor(fw / 5)); i < n; i++) { const sx = -fw / 2 + (i + 0.5) * fw / n; // skylights and a hatch
          add(box(1.6, 0.5, 2.4, 1), M.frame, sx, h + 0.3, -fd * 0.55); add(box(1.4, 0.06, 2.2, 1), M.skylight, sx, h + 0.56, -fd * 0.55); }
        add(box(0.9, 0.35, 0.9, 1), M.wood3, fw / 2 - 1.4, h + 0.3, -fd + 1.4);
        for (const s of [-1, 1]) if (r() < 0.7) add(box(0.7, 1.6, 0.9, 1), M[look.wall === 'stone' || look.wall === 'plaster' ? 'brick' : look.wall], s * (fw / 2 - 0.6), h + 0.8, -fd * 0.3 - r() * fd * 0.4);
        add(box(0.3, 0.6, fd - 0.3, 2), M[look.wall], -fw / 2 + 0.15, h + 0.3, -fd / 2 - 0.15); add(box(0.3, 0.6, fd - 0.3, 2), M[look.wall], fw / 2 - 0.15, h + 0.3, -fd / 2 - 0.15);
        add(box(fw, 0.6, 0.3, 2), M[look.wall], 0, h + 0.3, -fd + 0.15);
        for (let i = 0; i < 2; i++) add(new THREE.CylinderGeometry(0.3, 0.3, 0.7, 10), M.metal, (r() - 0.5) * (fw - 3), h + 0.5, -1.5 - r() * (fd - 3));
        obj.position.set(cx, y0, front - inset);
        rec.shop = { w: fw - 1.4, z: front - inset };
        if (p.props.includes('food') || p.props.includes('leisure') || r() < 0.5) putProp(['metal_trash_can', 'barrel_03', 'wooden_crate_01', 'cardboard_box_01'][Math.floor(r() * 4)], x0 + (r() < 0.5 ? 0.5 : w - 0.5), front + 0.45, r() * 3);
      }
      collect(bins, obj); rec.h = h;
      // states drawn over the building: boards when closed, water when flooded, fire and smoke when burning
      const top = new THREE.Vector3(cx, y0 + h * 0.6, front - inset + 0.3);
      if (rec.shop) {
        const bg = new THREE.Group(), bm = new THREE.Mesh(box(rec.shop.w, 2.7, 0.08, 1.4), boardsM); bm.position.set(0, 1.9, 0); bg.add(bm);
        for (const s of [-1, 1]) { const x = new THREE.Mesh(box(rec.shop.w * 1.05, 0.22, 0.06, 1), boardsM); x.position.set(0, 1.9, 0.07); x.rotation.z = s * 0.38; bg.add(x); }
        bg.position.set(cx, y0, rec.shop.z + 0.05); bg.visible = false; shadows(bg); town.add(bg); rec.boards = bg;
      }
      const fl = new THREE.Mesh(plane(w + 1.6, d + 1.6, 4), floodM); fl.rotation.x = -Math.PI / 2; fl.position.set(cx, 0.45, z0 + d / 2); fl.visible = false; town.add(fl); rec.flood = fl;
      const fire = new THREE.Sprite(fireM); fire.scale.set(w * 0.9, h * 0.8, 1); fire.position.copy(top); fire.visible = false; town.add(fire); rec.fire = fire;
      rec.smoke = [0, 1, 2, 3].map((i) => { const s = new THREE.Sprite(smokeM); s.visible = false; s.userData.i = i; s.position.set(cx, y0 + h + 2 + i * 3, front - inset - d * 0.3); town.add(s); return s; });
      recs.push(rec);
    }
    // street lamps and hydrants along the roads, off the buildings
    const inPlace = (x, y, m) => world.places.some((p) => x > p.x - m && x < p.x + p.w + m && y > p.y - m && y < p.y + p.h + m);
    let li = 0;
    for (const sx of opts.streetsX ?? []) for (let y = 1; y < H; y += C.lampsAt) { const side = li++ % 2 ? -1 : 1, x = sx + 0.45 + side * (R.width / 2 + 0.15); if (!inPlace(x, y, 0.2)) putProp('street_lamp_01', x * U, y * U, side > 0 ? Math.PI : 0); }
    for (const sy of opts.streetsY ?? []) for (let x = 5; x < W; x += C.lampsAt) { const side = li++ % 2 ? -1 : 1, y = sy + 0.45 + side * (R.width / 2 + 0.15); if (!inPlace(x, y, 0.2) && !(opts.streetsX ?? []).some((q) => Math.abs(q + 0.45 - x) < R.width)) putProp('street_lamp_01', x * U, y * U, side > 0 ? -Math.PI / 2 : Math.PI / 2); }
    for (const sx of opts.streetsX ?? []) for (const sy of opts.streetsY ?? []) if (r() < 0.5) { const x = sx + 0.45 + R.width / 2 + 0.25, y = sy + 0.45 + R.width / 2 + 0.25; if (!inPlace(x, y, 0)) putProp('fire_hydrant', x * U, y * U); }
    flush(bins, town);

    // ---- props: one instanced mesh per prop part
    const gl = new GLTFLoader(); // no meshopt/draco: their decoders need WebAssembly, which the host CSP forbids
    const lampGlass = [];
    await Promise.all(Object.keys(props).filter((n) => PROPS.includes(n)).map(async (n) => {
      const root = (await gl.loadAsync(ASSET.model(base, n))).scene; capTextures(root, BUDGET.props);
      if (n === 'fire_hydrant') { // the pack holds several versions side by side: keep the first aged one
        const keep = root.children.find((c) => /aged/.test(c.name)) ?? root.children[0]; root.children.slice().forEach((c) => { if (c !== keep) c.removeFromParent(); }); keep.position.set(0, keep.position.y, 0);
      }
      root.updateMatrixWorld(true);
      const bb = new THREE.Box3().setFromObject(root), lift = Number.isFinite(bb.min.y) ? -bb.min.y : 0;
      const list = props[n], mat = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
      root.traverse((o) => {
        if (!o.isMesh) return;
        const im = new THREE.InstancedMesh(simplify(o.geometry, C.propGrid / o.matrixWorld.getMaxScaleOnAxis()), o.material, list.length); im.castShadow = true; im.receiveShadow = true;
        if (/glass|bulb/.test(o.material.name)) lampGlass.push(o.material);
        list.forEach(([x, z, ry, s], i) => {
          const onTop = tops.some((t) => x / U > t[0] && x / U < t[2] && z / U > t[1] && z / U < t[3]);
          mat.compose(new THREE.Vector3(x, (onTop ? R.curb : 0) + lift * s, z), q.setFromEuler(e.set(0, ry, 0)), new THREE.Vector3(s, s, s)).multiply(o.matrixWorld);
          im.setMatrixAt(i, mat);
        });
        im.computeBoundingSphere(); town.add(im);
      });
    }));
    for (const m of lampGlass) { m.emissive = new THREE.Color(0xffc47a); m.emissiveIntensity = 0; }
    // pools of lamplight on the ground after dark
    const lamps = props.street_lamp_01 ?? [];
    const poolM = new THREE.MeshBasicMaterial({ map: gradTex('radial'), color: 0xffb060, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
    const pools = new THREE.InstancedMesh(new THREE.PlaneGeometry(7, 7).rotateX(-Math.PI / 2), poolM, Math.max(1, lamps.length));
    lamps.forEach(([x, z], i) => { const on = tops.some((t) => x / U > t[0] && x / U < t[2] && z / U > t[1] && z / U < t[3]); pools.setMatrixAt(i, new THREE.Matrix4().makeTranslation(x, (on ? R.curb : 0) + 0.06, z)); });
    pools.count = lamps.length; pools.renderOrder = 2; town.add(pools);

    // ---- light: the sky's light all day, a sun that crosses it, moonlight and lit windows at night
    const sun = new THREE.DirectionalLight(0xfff0dc, C.sun); sun.castShadow = true;
    const sm = PHONE ? BUDGET.shadow : small ? C.shadowMap.small : C.shadowMap.big; sun.shadow.mapSize.set(sm, sm);
    sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.02; sun.shadow.radius = 2;
    scene.add(sun, sun.target);
    const moon = new THREE.HemisphereLight(0x8aa0d8, 0x2a2a30, 0); scene.add(moon);
    const burnLight = new THREE.PointLight(0xff7a30, 0, 14 / U, 2); scene.add(burnLight);
    town.scale.setScalar(1 / U);

    // ---- people
    const people = new Map(); // being id -> { model, heading, x, y, speed, near }
    const models = new Map(); // name -> { gltf, poses: [InstancedMesh x3], slots }
    let manifest = null;
    const crowdM = crowdMaterial();
    const loading = new Set();
    function loadModel(name) {
      if (loading.has(name)) return; loading.add(name);
      gl.loadAsync(ASSET.person(base, name)).then((g) => {
        if (!alive) return;
        capTextures(g.scene, BUDGET.people);
        prepPerson(g.scene);
        const slots = new Map(); for (const o of outfit(g.scene, name, 1).keys()) slots.set(o.name, /hat/.test(o.name) ? 2 : 1); // recoloured per person
        const rig = SkeletonUtils.clone(g.scene), mixer = new THREE.AnimationMixer(rig);
        const clip = (n) => g.animations.find((a) => a.name === n) ?? g.animations[0];
        const pose = (n, f) => { mixer.stopAllAction(); const a = mixer.clipAction(clip(n)); a.reset().play(); mixer.setTime(f * clip(n).duration); return bakePose(rig, slots, C.lod.grid); };
        const geos = [], cap = C.lod.perModel;
        // baking is done a pose per frame from render(), so loading never stalls the page (and waits while the street is open)
        for (const [n, f] of [['walk', C.lod.poses[0]], ['walk', C.lod.poses[1]], ['idle', 0.3]]) jobs.push(() => { geos.push(pose(n, f)); });
        jobs.push(() => {
          const inst = geos.map((geo) => { geo.setAttribute('iSuit', new THREE.InstancedBufferAttribute(new Float32Array(cap * 3).fill(1), 3)); geo.setAttribute('iHat', new THREE.InstancedBufferAttribute(new Float32Array(cap * 3).fill(1), 3));
            const im = new THREE.InstancedMesh(geo, crowdM, cap); im.count = 0; im.castShadow = true; im.frustumCulled = false; im.instanceMatrix.setUsage(THREE.DynamicDrawUsage); town.add(im); return im; });
          models.set(name, { gltf: g, inst, slots, cap });
        });
      }).catch((err) => console.warn('townsperson model unavailable', name, err));
    }
    const jobs = [];
    fetch(`${base}manifest.json`).then((x) => x.json()).then((m) => { manifest = m; });
    // the outfit a being wears (same as on the street): colours for the suit and hat slots
    const outfits = new Map();
    function outfitOf(b, mod, name) {
      if (outfits.has(b.id)) return outfits.get(b.id);
      const o = { suit: new THREE.Color(1, 1, 1), hat: new THREE.Color(1, 1, 1) };
      for (const [mesh, c] of outfit(mod.gltf.scene, name, b.id)) { const s = mod.slots.get(mesh.name); if (s === 1) o.suit.set(c); else if (s === 2) o.hat.set(c); }
      outfits.set(b.id, o); return o;
    }
    function nearOf(per, mod, b) {
      if (per.near) return per.near;
      const root = SkeletonUtils.clone(mod.gltf.scene); dress(root, per.model, b.id);
      root.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false; } });
      const mixer = new THREE.AnimationMixer(root), clip = (n) => mod.gltf.animations.find((a) => a.name === n) ?? mod.gltf.animations[0];
      const walk = mixer.clipAction(clip('walk')), idle = mixer.clipAction(clip('idle'));
      walk.play(); idle.play(); walk.weight = 0; idle.weight = 1; mixer.setTime((b.id * 0.37) % 1 * clip('idle').duration);
      town.add(root); per.near = { root, mixer, walk, idle, w: 0 };
      return per.near;
    }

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
    const tmp = new THREE.Object3D(), vis = [];
    return {
      k, kc,
      heightPx: (h, view) => h * kc * view.s,
      personHeight: personH,
      render(w, view, t, posOf) {
        if (!alive) return;
        frame(view);
        const dt = lastT == null ? 0 : Math.min(0.1, (t - lastT) / 1000); lastT = t;
        const L = w.land;
        if (L.level !== lastLevel) paintWater(L);
        // daylight from the hour: the sun arcs east to west from the camera's side, so facades stay lit
        const hour = opts.hourOf(w.tick) + (w.tick % 6) / 6;
        const day = Math.max(0, Math.sin(((hour - 6) / 12) * Math.PI)), ang = ((hour - 6) / 12) * Math.PI;
        const night = 1 - Math.min(1, day * C.night.ramp); // dark only once the sun is nearly down
        sunDir.set(Math.cos(ang) * 0.8, 0.3 + day * 0.6, 0.6).normalize();
        sun.intensity = night > 0.9 ? 0.35 : C.sun * (0.35 + 0.65 * Math.min(1, day * 2)); sun.color.set(day < 0.15 ? 0x9fb4e8 : day < 0.35 ? 0xffc08a : 0xfff0dc);
        // three r160 has no scene-wide environment intensity: night dims the exposure, cools the grade and lights the windows
        renderer.toneMappingExposure = C.exposure * (1 - C.night.dim * night); moon.intensity = night * 0.8;
        if (grade) { grade.uniforms.warm.value = 0.03 - 0.07 * night; grade.uniforms.sat.value = 1.08 - 0.3 * night; }
        M.room.emissiveIntensity = C.windows.day + (C.windows.night - C.windows.day) * night;
        for (const m of lampGlass) m.emissiveIntensity = night * 8;
        poolM.opacity = night * 0.55; pools.visible = night > 0.02;
        // building states
        let burning = null;
        for (const b of recs) {
          b.p = w.places[b.idx] ?? b.p; // the world object is replaced on load, rebuild and shared cities
          const on = b.p.burning > 0; if (on && !burning) burning = b;
          b.fire.visible = on; if (on) b.fire.material.opacity = 0.55 + 0.3 * Math.sin(t / 90 + b.p.id);
          for (const s of b.smoke) { s.visible = on; if (on) { const q = ((t / 2600 + s.userData.i / 4) % 1); s.position.y = (b.h + 2) + q * 12; s.scale.setScalar(3 + q * 7); s.material.opacity = 0.6; } }
          if (b.boards) b.boards.visible = !!b.p.closed;
          b.flood.visible = !!b.p.flooded;
        }
        burnLight.intensity = burning ? 30 * (0.75 + 0.25 * Math.sin(t / 70)) : 0;
        if (burning) burnLight.position.set((burning.x0 + burning.w / 2) / U, burning.h * 0.5 / U, (burning.front + 2) / U);

        jobs.shift()?.();
        // people: who is where, which way they face, and how fast they go
        if (manifest) for (const b of w.beings) if (!b.gone && !people.has(b.id)) { const m = lookFor(b, manifest.people); people.set(b.id, { model: m, heading: ((b.id % 5) - 2) * 0.35, x: null, y: null, speed: 0, near: null }); loadModel(m); }
        const pxH = personH * kc * view.s;
        nearMode = nearMode ? pxH >= C.lod.farPx : pxH >= C.lod.nearPx;
        const cap = small ? C.lod.maxNear.small : C.lod.maxNear.big;
        for (const mod of models.values()) for (const im of mod.inst) im.count = 0;
        vis.length = 0;
        const cxv = (cam.left + cam.right) / 2, cyv = -(cam.top + cam.bottom) / 2 / k;
        for (const b of w.beings) {
          const per = people.get(b.id); if (!per) continue;
          const mod = models.get(per.model);
          const [x, y, , lifted] = posOf(b);
          if (per.x != null && dt > 0) { const dx = x - per.x, dy = y - per.y, dist = Math.hypot(dx, dy);
            per.speed += ((dist * U) / dt - per.speed) * Math.min(1, dt * 6);
            if (dist > 1e-4) { const want = Math.atan2(dx, dy); let dh = want - per.heading; dh = Math.atan2(Math.sin(dh), Math.cos(dh)); per.heading += dh * Math.min(1, dt * 10); } }
          per.x = x; per.y = y;
          const hidden = b.gone || lifted || !mod || x < cam.left - 2 || x > cam.right + 2 || y < -cam.top / k - 2 || y > -cam.bottom / k + 4;
          if (per.near) per.near.root.visible = false;
          if (hidden) continue;
          vis.push([b, per, mod, x, y, Math.hypot(x - cxv, y - cyv)]);
        }
        if (nearMode) vis.sort((a, b) => a[5] - b[5]);
        let nn = 0;
        for (const [b, per, mod, x, y] of vis) {
          const sc = C.personScale * (b.age < 16 ? C.kidScale : 1) * (b.id === w.possessed ? 1.12 : 1);
          const onTop = tops.some((q) => x > q[0] && x < q[2] && y > q[1] && y < q[3]) ? R.curb : 0;
          const moving = per.speed > 0.15;
          if (nearMode && nn < cap) {
            nn++;
            const n = nearOf(per, mod, b); n.root.visible = true;
            n.root.position.set(x * U, onTop, y * U); n.root.rotation.y = per.heading; n.root.scale.setScalar(sc);
            n.w += ((moving ? 1 : 0) - n.w) * Math.min(1, dt * 5); n.walk.weight = n.w; n.idle.weight = 1 - n.w;
            n.walk.timeScale = Math.max(0.6, Math.min(2.2, per.speed / C.lod.walkSpeed));
            n.mixer.update(dt);
            continue;
          }
          const pose = moving ? Math.floor(t / 1000 * C.lod.stepHz * Math.max(0.6, Math.min(2.2, per.speed / C.lod.walkSpeed)) + b.id * 0.5) % 2 : 2;
          const im = mod.inst[pose]; if (im.count >= mod.cap) continue;
          const i = im.count++;
          tmp.position.set(x * U, onTop, y * U); tmp.rotation.set(0, per.heading, 0); tmp.scale.setScalar(sc); tmp.updateMatrix(); im.setMatrixAt(i, tmp.matrix);
          const o = outfitOf(b, mod, per.model);
          im.geometry.attributes.iSuit.setXYZ(i, o.suit.r, o.suit.g, o.suit.b); im.geometry.attributes.iHat.setXYZ(i, o.hat.r, o.hat.g, o.hat.b);
        }
        for (const mod of models.values()) for (const im of mod.inst) { im.visible = im.count > 0; if (im.count) { im.instanceMatrix.needsUpdate = true; im.geometry.attributes.iSuit.needsUpdate = true; im.geometry.attributes.iHat.needsUpdate = true; } }
        fitShadow();
        comp.render();
        if (PHONE && t - lastFree > 2000) { lastFree = t; uploadAndFree(renderer, scene); } // phones: drop decoded pictures once they're on the GPU
      },
      dispose() { alive = false; comp.dispose?.(); releaseScene(scene); renderer.renderLists?.dispose(); renderer.dispose(); renderer.forceContextLoss?.(); el.remove(); },
    };
  } catch (err) { alive = false; renderer.dispose(); renderer.forceContextLoss?.(); el.remove(); throw err; }
}
