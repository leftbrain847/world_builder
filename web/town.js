// The real town in 3D, at person scale, from the map: one builder for every view. The City view (city_art.js) looks at
// it from above with a tilted orthographic camera; Behind, Eyes and Explore (street3d.js mountStreet) walk it.
// Layout, doors and where people can walk come from the pure plan (town_plan.js); this module only draws.
// Everything here is in metres: map cell (x, y) is at (x*U, y*U) as (x, z). Facades are street3d's building(): real wall
// openings with rooms behind, signs and awnings. The whole town is merged into one mesh per material, props are
// instanced, and the townsfolk are baked poses drawn instanced, with only the nearest few rigged and animated.
import * as THREE from 'three';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { pbr, box, plane, building, clutter, awningTex, gradTex, rng, prepPerson, dress, outfit, capTextures, BUDGET, ASSET, signTex } from './street3d.js';
import { makeTruckVehicle, makeCar, makeCart } from './street_vehicles.js';
import { lookFor } from './street_cast.js';
import { createBodies, POSE } from './body_pose.js';
import { floorsHeight, blockRect } from './town_plan.js';
import { createRigPool } from './rig_pool.js';
import { lookKey, designForKey, isLookKey } from './character/looks.js';
// a component of an attribute, interleaved or not (three r160's InterleavedBufferAttribute has no getComponent; a
// borrowed garment's skin weights come interleaved, and building a look with one failed)
const comp = (a, i, k) => (k === 0 ? a.getX(i) : k === 1 ? a.getY(i) : k === 2 ? a.getZ(i) : a.getW(i));

export const TOWN_ART = {
  pad: 40, // cells of land drawn past each map edge, so no view shows the void
  lampsAt: 6.5, // cells between street lamps
  poles: { every: 22, height: 9, cross: 2.4, sag: 1.1, inset: 1.6 }, // inset: m back from the road's edge, on the sidewalk // m: telegraph poles along one side of each road, and their wires
  sun: 3.0,
  night: { dim: 0.55, ramp: 7 }, // share of the exposure taken away at full night
  windows: { day: 0.04, night: 0.22 }, // rooms behind the glass (emissive, warm): an empty room at night is only faintly lit
  lit: { color: 0xffb466, room: 1.4, glass: 0.9, per: 0.15 }, // occupied places at night: room glow, dark-glass glow, + per person inside (up to x2)
  kerb: 0.375, // m in from the road's edge: street lamps and hydrants stand at the kerb, off the walking line
  wallProp: 0.55, // m out from a wall: crates, cans and barrels stand against the building, off the walking line
  stacksBack: 0.5, // the ironworks' stacks stand this share of its depth back from the front, so from the City camera they don't rise over the lot across the street
  plaque: { w: 1.9, h: 0.5, at: 1.45 }, // m: the name board on posts by the door of houses, the church and the works
};
const DECK = { docks: 0.5, rail: 0.08, park: 0.12, market: 0.1 }; // m: what open places are floored with, so feet land on it
const PROPS = ['street_lamp_01', 'fire_hydrant', 'metal_trash_can', 'wooden_barrels_01', 'wooden_crate_01', 'wooden_crate_02', 'painted_wooden_bench', 'barrel_03', 'cardboard_box_01', 'hand_truck'];

// ---------------------------------------------------------------- merging: the whole town becomes one mesh per material
// lit: the place's number + 1 (0 = none) stamped on the geometry of window materials, so each place's windows can glow on
// their own (occupied at night) while the town stays one mesh per material
// bld: the place's number + 1 (0 = not a building) stamped on every vertex, so walls can be cut away per building (cutaway)
function collect(bins, obj, lit = 0, bld = 0) {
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
    if (bins.litMats?.has(m)) g.setAttribute('lit', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count).fill(lit), 1));
    g.setAttribute('bld', new THREE.BufferAttribute(new Uint8Array(g.attributes.position.count).fill(bld), 1));
    if (!bins.has(m)) bins.set(m, { geos: [], cast: false, cut: false });
    const b = bins.get(m); b.geos.push(g); b.cast ||= o.castShadow; b.cut ||= bld > 0;
  });
}
function flush(bins, parent) {
  for (const [m, b] of bins) {
    const mesh = new THREE.Mesh(mergeGeometries(b.geos), m);
    mesh.castShadow = b.cast && !m.transparent; mesh.receiveShadow = true; parent.add(mesh);
    if (b.cut && bins.cut) bins.cut.take(mesh);
    for (const g of b.geos) g.dispose();
  }
  bins.clear();
}
/**
 * Per-place window glow: mats get uniforms uLit[n] (0..2 per place, how lit it is) and their glow colour; a vertex's
 * 'lit' attribute (place number + 1, 0 = none) picks its place. Returns { lit: Float32Array(n), set(night) }.
 */
function litGlow(mats, n, L) {
  const lit = new Float32Array(Math.max(1, n)), glow = mats.map(() => ({ value: new THREE.Color(0, 0, 0) }));
  mats.forEach((m, k) => {
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uLit = { value: lit }; sh.uniforms.uGlow = glow[k];
      sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>\nattribute float lit; uniform float uLit[${lit.length}]; varying float vLit;`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>\nvLit = lit > 0.5 ? uLit[int(lit + 0.5) - 1] : 0.0;`);
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec3 uGlow; varying float vLit;')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += uGlow * vLit;');
    };
    m.customProgramCacheKey = () => `litglow${lit.length}`;
    m.needsUpdate = true;
  });
  const base = new THREE.Color(L.color), K = [L.room, L.glass];
  return { lit, set(night) { glow.forEach((g, k) => g.value.copy(base).multiplyScalar(night * (K[k] ?? L.glass))); } };
}
/**
 * Per-building cutaway (Walls Cutaway / Down, web/walls.js): every material a building is drawn with discards what lies
 * above its building's cut height (uCut[place number], world y). Off (no WB_CUT define, no discard) until a building is
 * cut, so the town costs nothing extra with the walls up. The sun's shadow uses a depth material cut the same way, so a
 * cut-away roof casts no shadow into the room under it. Returns { heights (Float32Array, set them), take(mesh), set(on) }.
 */
function cutaway(n) {
  const heights = new Float32Array(Math.max(1, n)).fill(CUT_OFF), uCut = { value: heights }, mats = new Set();
  const patch = (m) => {
    const before = m.onBeforeCompile, key = m.customProgramCacheKey?.bind(m);
    m.onBeforeCompile = (sh, r) => {
      before?.call(m, sh, r);
      sh.uniforms.uCut = uCut;
      sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>\n#ifdef WB_CUT\nattribute float bld; uniform float uCut[${heights.length}]; varying float vCut; varying float vCutY;\n#endif`)
        .replace('#include <project_vertex>', '#include <project_vertex>\n#ifdef WB_CUT\nvCut = bld > 0.5 ? uCut[int(bld + 0.5) - 1] : 1e5; vCutY = (modelMatrix * vec4(transformed, 1.0)).y;\n#endif');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\n#ifdef WB_CUT\nvarying float vCut; varying float vCutY;\n#endif')
        .replace('#include <clipping_planes_fragment>', '#ifdef WB_CUT\nif (vCutY > vCut) discard;\n#endif\n#include <clipping_planes_fragment>');
    };
    m.customProgramCacheKey = () => `${key ? key() : ''}|cut${heights.length}`;
    m.needsUpdate = true; mats.add(m);
  };
  let depth = null, on = false;
  return {
    heights,
    take(mesh) {
      if (!mats.has(mesh.material)) patch(mesh.material);
      if (mesh.castShadow) { if (!depth) { depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }); patch(depth); } mesh.customDepthMaterial = depth; }
    },
    /** Turn the cut on (some building is cut) or off: the shaders switch once, not every frame. */
    set(v) {
      if (!!v === on) return; on = !!v;
      for (const m of mats) { m.defines ??= {}; if (on) m.defines.WB_CUT = ''; else delete m.defines.WB_CUT; m.needsUpdate = true; }
    },
    get on() { return on; },
  };
}
export const CUT_OFF = 1e4; // a cut height that cuts nothing
const shadows = (o) => { o.traverse((m) => { if (m.isMesh) { m.castShadow = !m.material.transparent; m.receiveShadow = true; } }); return o; };

// ---------------------------------------------------------------- special places (all sizes in metres, facade at z = 0 facing +z)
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
  const slope = Math.hypot(w / 2, pitch), a = Math.atan2(pitch, w / 2);
  for (const s of [-1, 1]) { const m = add(box(slope + 0.35, 0.14, d + 0.6, 2), M.roofShingle, s * w / 4, h + pitch / 2 + 0.06, -d / 2); m.rotation.z = -s * a; }
  add(box(w + 0.2, 0.18, 0.2, 1), M.stone, 0, h, 0.05);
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
  add(box(2.4, 0.3, 0.5, 1), M.stone, 0, 3.35, 0.15); // a lintel over the door
  add(box(1.6, 2.0, 0.2, 1), M.glassDark, 0, 12.4, 0.02);
  for (const x of [-bw / 2 - 0.02, bw / 2 + 0.02]) for (let z = -6; z > -4.2 - bd + 1.5; z -= 3.2) add(box(0.12, 3.0, 1.1, 1), M.glassDark, x, 4.2, z);
  for (const x of [-3.6, 3.6]) add(box(1.1, 3.0, 0.2, 1), M.glassDark, x, 4.2, -4.12);
  add(box(4.6, 0.3, 4.6, 1), M.stone, 0, 15, -2.0);
  for (let i = 0; i < 3; i++) add(box(3.2 - i * 0.5, 0.17, 0.4, 1), M.stone, 0, 0.085 + i * 0.17, 0.5 - i * 0.3); // front steps
  return shadows(g);
}
function works(M, w, d) { // the ironworks: a brick shed with a sawtooth roof and three stacks
  const g = new THREE.Group(), add = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); g.add(m); return m; };
  const h = 8;
  add(box(w, h, d, 3), M.brick2, 0, h / 2, -d / 2);
  const teeth = Math.max(3, Math.round(d / 5)), tz = d / teeth;
  for (let i = 0; i < teeth; i++) {
    const s = new THREE.Shape(); s.moveTo(0, 0); s.lineTo(tz, 0); s.lineTo(tz, 2.6); s.lineTo(0, 0);
    const geo = new THREE.ExtrudeGeometry(s, { depth: w, bevelEnabled: false }); geo.rotateY(Math.PI / 2); geo.translate(-w / 2, 0, 0);
    add(geo, M.roofShingle, 0, h, -(i + 1) * tz + tz);
    add(box(w - 0.4, 2.2, 0.08, 1), M.glassDark, 0, h + 1.2, -i * tz - 0.05);
  }
  add(box(w * 0.4, 5.2, 0.2, 1), M.door, -w * 0.18, 2.6, 0.02);
  for (let x = w * 0.08; x < w / 2 - 1; x += 2.4) for (const y of [2.4, 5.6]) add(box(1.3, 2.0, 0.1, 1), M.glassDark, x, y, 0.03);
  add(box(w + 0.3, 0.5, 0.4, 1), M.stone, 0, h - 0.2, 0.1);
  for (let i = 0; i < 3; i++) { const sx = w / 2 - 1.6 - i * 2.4; add(new THREE.CylinderGeometry(0.7, 0.95, 8, 16), M.brick, sx, h + 4, -d * TOWN_ART.stacksBack); add(new THREE.CylinderGeometry(0.82, 0.82, 0.5, 16), M.metal, sx, h + 8, -d * TOWN_ART.stacksBack); }
  return shadows(g);
}
function docks(M, w, d, toWater) {
  const g = new THREE.Group(), add = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); g.add(m); return m; };
  add(box(w, 0.5, d, 1.8), M.wood3, 0, 0.25, 0);
  const jl = toWater, jw = 3.2;
  add(box(jl, 0.4, jw, 1.8), M.wood3, -w / 2 - jl / 2, 0.3, -d * 0.1);
  for (let x = -w / 2 - jl + 0.6; x < -w / 2; x += 2.2) for (const z of [-d * 0.1 - jw / 2 + 0.2, -d * 0.1 + jw / 2 - 0.2]) add(new THREE.CylinderGeometry(0.16, 0.16, 2.4, 8), M.pole, x, -0.6, z);
  const cx = -w / 2 + 1.2, cz = -d * 0.1 - jw / 2 - 0.6;
  add(box(0.45, 9, 0.45, 1), M.wood3, cx, 4.5, cz); const jib = add(box(7, 0.35, 0.35, 1), M.wood3, cx - 2.6, 8.4, cz); jib.rotation.z = 0.12;
  add(box(0.04, 3.2, 0.04, 1), M.wire, cx - 5.4, 6.6, cz);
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
  add(new THREE.CylinderGeometry(2.2, 2.3, 0.6, 8), M.stone, 0, 0.3, 0);
  for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4 + Math.PI / 8; add(new THREE.CylinderGeometry(0.07, 0.07, 2.4, 6), M.frame, Math.cos(a) * 2, 1.8, Math.sin(a) * 2); }
  const roof = add(new THREE.ConeGeometry(2.7, 1.4, 8), M.roofShingle, 0, 3.7, 0); roof.rotation.y = Math.PI / 8;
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
function market(M, w, d) {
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
// a name board on two posts, beside the door of a place whose facade has no sign of its own
function plaque(M, name, bg, fg) {
  const P = TOWN_ART.plaque, g = new THREE.Group();
  const board = new THREE.Mesh(new THREE.PlaneGeometry(P.w, P.h), new THREE.MeshStandardMaterial({ map: signTex(name, bg, fg, 512, 128), roughness: 0.75, side: THREE.DoubleSide }));
  board.position.set(0, P.at, 0); g.add(board);
  for (const s of [-1, 1]) { const p = new THREE.Mesh(box(0.09, P.at + P.h / 2, 0.09, 1), M.wood3); p.position.set(s * (P.w / 2 + 0.03), (P.at + P.h / 2) / 2, -0.03); g.add(p); }
  return shadows(g);
}

/** One enclosed place's model in its facade frame (x along the front, +z out of it, y up), as buildTown places it;
 * exported so tests can measure what is really drawn. putProp(name, x, z, ry, s) receives the props it scatters. */
export function placeModel(M, pl, p, name, r, inset, putProp = () => {}) {
  const F = pl.facade, fw = F.w, fd = F.d, full = fw + 2 * inset, look = pl.look;
  let obj = null, h = 0, shop = null;
  const world3 = (lx, lz) => F.toWorld(lx, lz);
  if (look.kind === 'houses') {
    obj = new THREE.Group(); const n = Math.max(1, Math.round(fw / 6.5)), hw = fw / n; // as town_plan.doorAlong
    for (let i = 0; i < n; i++) { const hs = house(M, hw - 1.0, fd - 2.4, [M.wood, M.wood2, M.plaster][(p.id + i) % 3], r); hs.position.set(-full / 2 + inset + hw * (i + 0.5), 0, -2.2); obj.add(hs); }
    h = 5.6 + full * 0.2;
    const q = world3(-fw / 2 + 0.3, TOWN_ART.wallProp); putProp('metal_trash_can', q.x, q.z);
  } else if (look.kind === 'church') { obj = church(M, fw, fd); h = 19; }
  else if (look.kind === 'works') { obj = works(M, fw, fd); h = 12;
    for (let i = 0; i < 4; i++) { const q = world3(fw / 2 - 0.8 - i * 0.9, TOWN_ART.wallProp); putProp(i % 2 ? 'barrel_03' : 'wooden_crate_02', q.x, q.z, r() * 3); } }
  else {
    const floors = look.floors;
    h = floorsHeight(floors);
    const kind = /wood/.test(look.wall) ? 'wood' : 'masonry', sg = look.sign ?? ['#1f2a24', '#e8d9a8'];
    obj = building(M, { w: fw, h, depth: fd, wall: look.wall, trim: look.trim, floors, kind, sign: name, signBg: sg[0], signFg: sg[1], awning: look.awning ?? null }, r);
    if (fd > 9) clutter(obj, M, { w: fw, h, floors, kind, name }, r);
    const add = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; obj.add(m); return m; };
    add(box(fw, 0.16, fd - 0.3, 3), M.roofs[p.id % M.roofs.length], 0, h + 0.08, -fd / 2 - 0.15);
    for (let i = 0, n = Math.max(1, Math.floor(fw / 5)); i < n; i++) { const sx = -fw / 2 + (i + 0.5) * fw / n;
      add(box(1.6, 0.5, 2.4, 1), M.frame, sx, h + 0.3, -fd * 0.55); add(box(1.4, 0.06, 2.2, 1), M.skylight, sx, h + 0.56, -fd * 0.55); }
    add(box(0.9, 0.35, 0.9, 1), M.wood3, fw / 2 - 1.4, h + 0.3, -fd + 1.4);
    for (const s of [-1, 1]) if (r() < 0.7) add(box(0.7, 1.6, 0.9, 1), M[look.wall === 'stone' || look.wall === 'plaster' ? 'brick' : look.wall], s * (fw / 2 - 0.6), h + 0.8, -fd * 0.3 - r() * fd * 0.4);
    add(box(0.3, 0.6, fd - 0.3, 2), M[look.wall], -fw / 2 + 0.15, h + 0.3, -fd / 2 - 0.15); add(box(0.3, 0.6, fd - 0.3, 2), M[look.wall], fw / 2 - 0.15, h + 0.3, -fd / 2 - 0.15);
    add(box(fw, 0.6, 0.3, 2), M[look.wall], 0, h + 0.3, -fd + 0.15);
    for (let i = 0; i < 2; i++) add(new THREE.CylinderGeometry(0.3, 0.3, 0.7, 10), M.metal, (r() - 0.5) * (fw - 3), h + 0.5, -1.5 - r() * (fd - 3));
    shop = { w: fw - 1.4 };
    if (p.props.includes('food') || p.props.includes('leisure') || r() < 0.5) { const q = world3((r() < 0.5 ? -1 : 1) * (fw / 2 - 0.1), TOWN_ART.wallProp); putProp(['metal_trash_can', 'barrel_03', 'wooden_crate_01', 'cardboard_box_01'][Math.floor(r() * 4)], q.x, q.z, r() * 3); }
  }
  if (look.kind) { // a name board by the door: houses, the church and the works have no shop sign
    const bd = plaque(M, name, '#e9e0c8', '#3a1d16'); bd.position.set(pl.door.along + (look.kind === 'church' ? 2.6 : 1.7), 0, 1.15); obj.add(bd);
  }
  return { obj, h, shop };
}

// vertex clustering: snap vertices to a grid of q metres (kept apart by which way they face) and average them.
export function simplify(geo, q) {
  const pos = geo.attributes.position, nor = geo.attributes.normal, n = pos.count, names = Object.keys(geo.attributes);
  const keyOf = new Map(), remap = new Uint32Array(n), sums = [], counts = [];
  for (let i = 0; i < n; i++) {
    const oct = nor ? (nor.getX(i) > 0 ? 1 : 0) | (nor.getY(i) > 0 ? 2 : 0) | (nor.getZ(i) > 0 ? 4 : 0) : 0;
    const extra = geo.attributes.cloth ? geo.attributes.cloth.getX(i) * 8 : 0;
    const key = (((Math.floor(pos.getX(i) / q) + 2048) * 4096 + Math.floor(pos.getY(i) / q) + 2048) * 4096 + Math.floor(pos.getZ(i) / q) + 2048) * 64 + oct + extra;
    let j = keyOf.get(key);
    if (j === undefined) { j = sums.length; keyOf.set(key, j); sums.push(names.map((a) => new Float64Array(geo.attributes[a].itemSize))); counts.push(0); }
    remap[i] = j; counts[j]++;
    names.forEach((a, ai) => { const at = geo.attributes[a]; for (let c = 0; c < at.itemSize; c++) sums[j][ai][c] += comp(at, i, c); });
  }
  const out = new THREE.BufferGeometry();
  names.forEach((a, ai) => { const at = geo.attributes[a], Arr = at.array.constructor, arr = new Arr(sums.length * at.itemSize);
    for (let j = 0; j < sums.length; j++) for (let c = 0; c < at.itemSize; c++) arr[j * at.itemSize + c] = a === 'cloth' ? Math.round(sums[j][ai][c] / counts[j]) : at.normalized ? Math.round((sums[j][ai][c] / counts[j]) * 255) : sums[j][ai][c] / counts[j];
    out.setAttribute(a, new THREE.BufferAttribute(arr, at.itemSize, at.normalized)); });
  const src = geo.index ? geo.index.array : Uint32Array.from({ length: n }, (_, i) => i), idx = [];
  for (let t = 0; t < src.length; t += 3) { const a = remap[src[t]], b = remap[src[t + 1]], c = remap[src[t + 2]]; if (a !== b && b !== c && a !== c) idx.push(a, b, c); }
  out.setIndex(idx);
  if (out.attributes.normal) { const nn = out.attributes.normal; for (let i = 0; i < nn.count; i++) { const v = new THREE.Vector3().fromBufferAttribute(nn, i).normalize(); nn.setXYZ(i, v.x, v.y, v.z); } }
  return out;
}

/** The town's extra materials (on top of street3d's streetMaterials): tar roofs, lawn, leaves, shop goods, see-through glass. */
export function townMaterials(M, aniso, o = {}) {
  const gl = { opacity: 0.32, env: 1.4, ...(o.glass ?? {}) }; // from above the glass mostly mirrors the sky; at street level you look through it
  M.glassT = new THREE.MeshStandardMaterial({ color: 0x9fb2bc, metalness: 0.1, roughness: 0.05, transparent: true, opacity: gl.opacity, envMapIntensity: gl.env, depthWrite: false }); // no transmission pass: cheaper on phones
  M.lawn = pbr('dirt', { tint: 0x7d9a50 }, aniso);
  M.path = pbr('dirt', { tint: 0xd6c4a0 }, aniso);
  M.land = pbr('dirt', { tint: 0xc4beb2 }, aniso);
  M.leaves = [0x3e5a28, 0x4a662c, 0x354e24].map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.85 }));
  M.roofs = [pbr('brushed_concrete', { tint: 0x6e6862 }, aniso), pbr('brushed_concrete', { tint: 0x8a8278 }, aniso), pbr('rusty_metal_02', { tint: 0x6f6a66 }, aniso)];
  M.skylight = new THREE.MeshStandardMaterial({ color: 0x2c3438, roughness: 0.25, metalness: 0.1, envMapIntensity: 0.6 });
  M.goods = ['#7a4a2a', '#a8452d', '#c9a45b', '#5a6a48', '#d8ccb0', '#3f4a5a'].map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.7 }));
  M.insulator = new THREE.MeshStandardMaterial({ color: 0x5b7a6a, roughness: 0.2 });
  const tile = (m, s) => { for (const key of ['map', 'normalMap', 'roughnessMap', 'aoMap']) if (m[key]) { m[key] = m[key].clone(); m[key].repeat.set(1 / s, 1 / s); m[key].needsUpdate = true; } };
  tile(M.lawn, 4); tile(M.path, 3); tile(M.land, 6); for (const m of M.roofs) tile(m, 3);
  M.land.vertexColors = true;
  M.room.emissive.set(0xffa850);
  return M;
}

/** Day, dusk and night from the game's hour (fractional): how high the sun is and how dark it is. */
export function skyAt(hour, C = TOWN_ART) {
  const day = Math.max(0, Math.sin(((hour - 6) / 12) * Math.PI)), ang = ((hour - 6) / 12) * Math.PI;
  const night = 1 - Math.min(1, day * C.night.ramp); // dark only once the sun is nearly down
  return { day, night, ang, sunDir: [Math.cos(ang) * 0.8, 0.3 + day * 0.6, 0.6], sunK: night > 0.9 ? 0.35 / C.sun : 0.35 + 0.65 * Math.min(1, day * 2), sunColor: day < 0.15 ? 0x9fb4e8 : day < 0.35 ? 0xffc08a : 0xfff0dc };
}

/**
 * Build the town into a new group (in metres). plan: town_plan.makePlan. M: street materials with townMaterials.
 * o: { base, gl (GLTFLoader), short (place key -> sign name), propGrid (m; 0 = full detail), parkedAt (parked vehicles:
 * [{x, z, heading, kind, color}]), parked (false: don't draw them, the street view drives them) }.
 * Returns { group, recs, onTop(x, z), lampGlass, pools, paintWater, update(world, t, night) }.
 */
export async function buildTown(world, plan, M, o) {
  const C = { ...TOWN_ART, ...(o.config ?? {}) };
  const U = plan.U, R = plan.C.road, L0 = world.land, W = L0.w, H = L0.h, P = C.pad;
  const group = new THREE.Group(), bins = new Map();
  bins.litMats = new Set([M.room, M.glassDark]);
  const cut = bins.cut = cutaway(world.places.length);
  const litOn = litGlow([M.room, M.glassDark], world.places.length, C.lit);
  const heightAt = (L, x, y) => L.height[Math.min(L.h - 1, Math.max(0, Math.floor(y))) * L.w + Math.min(L.w - 1, Math.max(0, Math.floor(x)))];
  const smoothH = (L, x, y) => { const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
    return (heightAt(L, ix, iy) * (1 - fx) + heightAt(L, ix + 1, iy) * fx) * (1 - fy) + (heightAt(L, ix, iy + 1) * (1 - fx) + heightAt(L, ix + 1, iy + 1) * fx) * fy; };
  const vn = (() => { const rr = rng(99), G = 64, t = []; for (let i = 0; i < G * G; i++) t.push(rr());
    const at = (i, j) => t[((j % G + G) % G) * G + ((i % G + G) % G)], sm = (q) => q * q * (3 - 2 * q);
    return (x, y) => { const ix = Math.floor(x), iy = Math.floor(y), fx = sm(x - ix), fy = sm(y - iy); const a = at(ix, iy), b = at(ix + 1, iy), c = at(ix, iy + 1), d = at(ix + 1, iy + 1); return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy; }; })();
  // ---- land: dirt and grass over the whole map and past its edges, a riverbed under the water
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
    const m = new THREE.Mesh(g, M.land); m.receiveShadow = true; group.add(m);
  }
  // water: one sheet whose alpha is the cells below the water level, redrawn when the level moves
  const WQ = 4, wc = document.createElement('canvas'); wc.width = (W + 2 * P) * WQ; wc.height = (H + 2 * P) * WQ; const wx = wc.getContext('2d');
  const waterAlpha = new THREE.CanvasTexture(wc); waterAlpha.magFilter = THREE.LinearFilter; waterAlpha.userData.keep = true;
  const waterM = new THREE.MeshStandardMaterial({ color: 0x2a4248, roughness: 0.08, metalness: 0.1, envMapIntensity: 1.1, transparent: true, alphaMap: waterAlpha, depthWrite: false,
    normalMap: M.dirt.normalMap.clone(), normalScale: new THREE.Vector2(0.18, 0.18) });
  waterM.normalMap.repeat.set(30, 30); waterM.normalMap.needsUpdate = true;
  const water = new THREE.Mesh(new THREE.PlaneGeometry((W + 2 * P) * U, (H + 2 * P) * U), waterM);
  water.rotation.x = -Math.PI / 2; water.position.set((W / 2) * U, 0.05, (H / 2) * U); water.receiveShadow = true; water.renderOrder = 1; group.add(water);
  let lastLevel = null;
  function paintWater(L) {
    const img = wx.createImageData(wc.width, wc.height);
    for (let y = 0; y < wc.height; y++) for (let x = 0; x < wc.width; x++) { const h = smoothH(L, x / WQ - P - 0.5, y / WQ - P - 0.5), a = Math.max(0, Math.min(1, (L.level - h) * 60)); const i = (y * wc.width + x) * 4; img.data[i] = img.data[i + 1] = img.data[i + 2] = a * 255; img.data[i + 3] = 255; }
    wx.putImageData(img, 0, 0); waterAlpha.needsUpdate = true; lastLevel = L.level;
  }
  paintWater(L0);

  // ---- streets: brick paving, raised sidewalks along both sides (cut at crossings) and round every building
  const tops = []; // raised rects [x0, z0, x1, z1, h] in metres: people and props stand on top (curbs, the dock's deck, the lawn)
  plan.roads.forEach((r, i) => { const w = r[2] - r[0], d = r[3] - r[1]; const m = new THREE.Mesh(plane(w, d, 1), M.street); m.rotation.x = -Math.PI / 2; m.position.set((r[0] + r[2]) / 2, w < d ? 0.03 : 0.04, (r[1] + r[3]) / 2); m.receiveShadow = true; collect(bins, m); void i; });
  for (const s of plan.sidewalks) {
    const w = s[2] - s[0], d = s[3] - s[1], h = R.curb - 0.01;
    const m = new THREE.Mesh(box(w, h, d, 3), M.walk); m.position.set((s[0] + s[2]) / 2, h / 2, (s[1] + s[3]) / 2); collect(bins, m); tops.push([...s, R.curb]);
  }
  const onTop = (x, z) => { let y = 0; for (const t of tops) if (x > t[0] && x < t[2] && z > t[1] && z < t[3] && t[4] > y) y = t[4]; return y; };

  // ---- buildings, each turned to face its street (plan.facing), its door where the plan says
  const r = rng(1924), short = o.short ?? {}, recs = [];
  const boardsM = M.door, fireM = new THREE.SpriteMaterial({ map: gradTex('radial'), color: 0xff7a30, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true });
  const smokeM = new THREE.SpriteMaterial({ map: gradTex('radial'), color: 0x3a3430, transparent: true, opacity: 0.6, depthWrite: false });
  const floodM = waterM.clone(); floodM.alphaMap = null; floodM.opacity = 0.75;
  const props = {}; const putProp = (name, x, z, ry = 0, s = 1) => (props[name] ??= []).push([x, z, ry, s]);
  for (const pl of plan.places) {
    const p = world.places.find((q) => q.id === pl.id), look = pl.look, inset = plan.C.inset;
    const [x0, z0, x1, z1] = pl.rect, w = x1 - x0, d = z1 - z0, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    const rec = { idx: world.places.indexOf(p), p, rect: pl.rect, h: 0, open: pl.open };
    if (pl.apron) { const a = pl.apron, ap = new THREE.Mesh(box(a[2] - a[0], R.curb, a[3] - a[1], 3), M.walk); ap.position.set(cx, R.curb / 2, cz); collect(bins, ap); tops.push([...a, R.curb]); }
    const y0 = pl.open ? 0 : R.curb;
    let obj = null, h;
    if (pl.open) {
      tops.push([x0, z0, x1, z1, DECK[look.kind] ?? 0]);
      if (look.kind === 'docks') { obj = docks(M, w, d, Math.max(3, x0 - 0.6 * U)); obj.position.set(cx, 0, cz); h = 9;
        for (let i = 0; i < 9; i++) putProp(['wooden_crate_01', 'wooden_barrels_01', 'wooden_crate_02', 'barrel_03'][i % 4], x0 + 1.5 + (i % 3) * 2.2 + r() * 0.6, z0 + d * 0.45 + Math.floor(i / 3) * 1.9, r() * 3);
        putProp('hand_truck', x0 + w - 2, z0 + d - 1.5, 0.6); }
      else if (look.kind === 'rail') { obj = railyard(M, w, d); obj.position.set(cx, 0, cz); h = 4; }
      else if (look.kind === 'park') { obj = park(M, w, d, r); obj.position.set(cx, 0, cz); h = 5;
        for (const [bx, bz, ry] of [[-w / 4, -1.4, 0], [w / 4, -1.4, 0], [-w / 4, 1.4, Math.PI], [w / 4, 1.4, Math.PI]]) putProp('painted_wooden_bench', cx + bx, cz + bz, ry);
        putProp('street_lamp_01', cx - 1.4, cz - 1.4); putProp('street_lamp_01', cx + 1.4, cz + 1.4); }
      else { obj = market(M, w, d); obj.position.set(cx, 0, cz); h = 3;
        for (let i = 0; i < 6; i++) putProp(['wooden_crate_01', 'barrel_03', 'cardboard_box_01'][i % 3], x0 + 0.8 + r() * (w - 1.6), cz + (r() - 0.5) * 1.2, r() * 3, 0.9); }
    } else {
      const F = pl.facade, name = short[p.key] ?? p.name;
      const pm = placeModel(M, pl, p, name, r, inset, putProp); obj = pm.obj; h = pm.h; if (pm.shop) rec.shop = pm.shop;
      obj.position.set(F.x, y0, F.z); obj.rotation.y = pl.rot;
      pl.footprint.h = y0 + h; // the camera clamp lets the camera over the roof
      // states drawn over the building's front: boards when closed
      if (rec.shop) {
        const bg = new THREE.Group(), bm = new THREE.Mesh(box(rec.shop.w, 2.7, 0.08, 1.4), boardsM); bm.position.set(0, 1.9, 0); bg.add(bm);
        for (const s of [-1, 1]) { const x = new THREE.Mesh(box(rec.shop.w * 1.05, 0.22, 0.06, 1), boardsM); x.position.set(0, 1.9, 0.07); x.rotation.z = s * 0.38; bg.add(x); }
        bg.position.set(F.x, y0, F.z); bg.rotation.y = pl.rot; bg.translateZ(0.05); bg.visible = false; shadows(bg); group.add(bg); rec.boards = bg;
      }
    }
    collect(bins, obj, pl.open ? 0 : rec.idx + 1, pl.open ? 0 : rec.idx + 1); rec.h = h; rec.y0 = y0; rec.id = pl.id;
    const top = pl.facade ? pl.facade.toWorld(0, 0.3) : { x: cx, z: cz };
    const fl = new THREE.Mesh(plane(w + 1.6, d + 1.6, 4), floodM); fl.rotation.x = -Math.PI / 2; fl.position.set(cx, 0.45, cz); fl.visible = false; group.add(fl); rec.flood = fl;
    const fire = new THREE.Sprite(fireM); fire.scale.set(w * 0.9, h * 0.8, 1); fire.position.set(top.x, y0 + h * 0.6, top.z); fire.visible = false; group.add(fire); rec.fire = fire;
    rec.smoke = [0, 1, 2, 3].map((i) => { const s = new THREE.Sprite(smokeM); s.visible = false; s.userData.i = i; s.position.set(cx, y0 + h + 2 + i * 3, cz); group.add(s); return s; });
    recs.push(rec);
  }
  // street lamps and hydrants along the roads, off the buildings
  const inPlace = (x, z, m) => plan.places.some((p) => x > p.rect[0] - m && x < p.rect[2] + m && z > p.rect[1] - m && z < p.rect[3] + m);
  const roadsX = plan.roads.filter((q) => q[3] - q[1] > q[2] - q[0]), roadsZ = plan.roads.filter((q) => q[2] - q[0] >= q[3] - q[1]);
  const edge = R.width * U / 2 + C.kerb;
  let li = 0;
  for (const q of roadsX) { const cx = (q[0] + q[2]) / 2; for (let z = U; z < H * U; z += C.lampsAt * U) { const side = li++ % 2 ? -1 : 1, x = cx + side * edge; if (!inPlace(x, z, 0.2 * U) && !roadsZ.some((h2) => z > h2[1] - 0.5 && z < h2[3] + 0.5)) putProp('street_lamp_01', x, z, side > 0 ? Math.PI : 0); } }
  for (const q of roadsZ) { const cz = (q[1] + q[3]) / 2; for (let x = 5 * U; x < W * U; x += C.lampsAt * U) { const side = li++ % 2 ? -1 : 1, z = cz + side * edge; if (!inPlace(x, z, 0.2 * U) && !roadsX.some((v) => x > v[0] - 0.5 && x < v[2] + 0.5)) putProp('street_lamp_01', x, z, side > 0 ? -Math.PI / 2 : Math.PI / 2); } }
  for (const v of roadsX) for (const hq of roadsZ) if (r() < 0.5) { const x = v[2] + C.kerb, z = hq[3] + C.kerb; if (!inPlace(x, z, 0)) putProp('fire_hydrant', x, z); }

  // ---- telegraph poles and sagging wires down one side of every road (as the old main street had)
  const poles = []; // [x, z, ry] of every pole (tests check they keep off the walking line)
  {
    const PO = C.poles, chains = [], keep = R.apron * U + 0.3; // poles stand clear of the pavement round buildings
    for (const q of roadsX) { const x = q[0] - PO.inset; let run = []; for (let z = q[1] + 6; z < q[3] - 4; z += PO.every) { if (inPlace(x, z, keep) || roadsZ.some((h2) => z > h2[1] - 1.5 && z < h2[3] + 1.5)) { if (run.length) chains.push(run); run = []; continue; } run.push([x, z, 0]); } if (run.length) chains.push(run); }
    for (const q of roadsZ) { const z = q[1] - PO.inset; let run = []; for (let x = q[0] + 8; x < q[2] - 4; x += PO.every) { if (inPlace(x, z, keep) || roadsX.some((v) => x > v[0] - 1.5 && x < v[2] + 1.5)) { if (run.length) chains.push(run); run = []; continue; } run.push([x, z, Math.PI / 2]); } if (run.length) chains.push(run); }
    const poleG = new THREE.Group();
    for (const run of chains) poles.push(...run);
    for (const run of chains) {
      run.forEach(([x, z, ry]) => {
        const p = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.15, PO.height, 10), M.pole); p.position.set(x, PO.height / 2, z); poleG.add(p);
        const cr = new THREE.Mesh(box(PO.cross, 0.12, 0.12, 1), M.pole); cr.position.set(x, PO.height - 0.6, z); cr.rotation.y = ry; poleG.add(cr);
        for (const k of [-0.9, -0.3, 0.3, 0.9]) { const ins = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.045, 0.14, 8), M.insulator); ins.position.set(x + Math.cos(ry) * k, PO.height - 0.47, z - Math.sin(ry) * k); poleG.add(ins); }
      });
      for (let i = 0; i + 1 < run.length; i++) {
        const [ax, az, ry] = run[i], [bx, bz] = run[i + 1], y = PO.height - 0.4;
        for (const k of [-0.9, -0.3, 0.3, 0.9]) { const ox = Math.cos(ry) * k, oz = -Math.sin(ry) * k;
          const curve = new THREE.QuadraticBezierCurve3(new THREE.Vector3(ax + ox, y, az + oz), new THREE.Vector3((ax + bx) / 2 + ox, y - PO.sag, (az + bz) / 2 + oz), new THREE.Vector3(bx + ox, y, bz + oz));
          poleG.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 12, 0.014, 3), M.wire)); }
      }
    }
    shadows(poleG); collect(bins, poleG);
  }
  // ---- parked vehicles where the street's traffic parks them (town_traffic.parkingSpots). The street views drive them
  // (o.parked: false here, street_vehicles.js draws them); the City view shows them standing there.
  if (o.parked !== false && o.parkedAt) {
    for (const p of o.parkedAt) {
      const t = p.kind === 'truck' ? makeTruckVehicle(M, p.color) : p.kind === 'cart' ? makeCart(M, p.color) : makeCar(M, p.color);
      t.position.set(p.x, 0, p.z); t.rotation.y = p.heading; shadows(t); collect(bins, t);
      (plan.vehicles ??= []).push({ x: p.x, z: p.z, r: 2.6 }); blockRect(plan, [p.x - 1.2, p.z - 2.4, p.x + 1.2, p.z + 2.4]);
    }
  }
  flush(bins, group);

  // ---- props: one instanced mesh per prop part
  const lampGlass = [];
  const grid = o.propGrid ?? 0;
  await Promise.all(Object.keys(props).filter((n) => PROPS.includes(n)).map(async (n) => {
    const root = (await o.gl.loadAsync(ASSET.model(o.base, n))).scene; capTextures(root, BUDGET.props);
    if (n === 'fire_hydrant') { const keep = root.children.find((c) => /aged/.test(c.name)) ?? root.children[0]; root.children.slice().forEach((c) => { if (c !== keep) c.removeFromParent(); }); keep.position.set(0, keep.position.y, 0); }
    root.updateMatrixWorld(true);
    const bb = new THREE.Box3().setFromObject(root), lift = Number.isFinite(bb.min.y) ? -bb.min.y : 0;
    const list = props[n], mat = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
    root.traverse((m) => {
      if (!m.isMesh) return;
      const im = new THREE.InstancedMesh(grid ? simplify(m.geometry, grid / m.matrixWorld.getMaxScaleOnAxis()) : m.geometry, m.material, list.length); im.castShadow = true; im.receiveShadow = true;
      if (/glass|bulb/.test(m.material.name)) lampGlass.push(m.material);
      list.forEach(([x, z, ry, s], i) => { mat.compose(new THREE.Vector3(x, onTop(x, z) + lift * s, z), q.setFromEuler(e.set(0, ry, 0)), new THREE.Vector3(s, s, s)).multiply(m.matrixWorld); im.setMatrixAt(i, mat); });
      im.computeBoundingSphere(); group.add(im);
    });
  }));
  for (const m of lampGlass) { m.emissive = new THREE.Color(0xffc47a); m.emissiveIntensity = 0; }
  const lamps = props.street_lamp_01 ?? [];
  const poolM = new THREE.MeshBasicMaterial({ map: gradTex('radial'), color: 0xffb060, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
  const pools = new THREE.InstancedMesh(new THREE.PlaneGeometry(7, 7).rotateX(-Math.PI / 2), poolM, Math.max(1, lamps.length));
  lamps.forEach(([x, z], i) => pools.setMatrixAt(i, new THREE.Matrix4().makeTranslation(x, onTop(x, z) + 0.06, z)));
  pools.count = lamps.length; pools.renderOrder = 2; group.add(pools);
  plan.lamps = lamps.map(([x, z]) => ({ x, z })); // obstacles for walkers

  let burning = null;
  /** Building states, water level and night lights. Call each frame. */
  function update(w, t, night) {
    const L = w.land; if (L.level !== lastLevel) paintWater(L);
    M.room.emissiveIntensity = C.windows.day + (C.windows.night - C.windows.day) * night;
    for (const m of lampGlass) m.emissiveIntensity = night * 8;
    poolM.opacity = night * 0.55; pools.visible = night > 0.02;
    burning = null;
    // windows of places with people in them glow at night; a full place a little brighter
    litOn.lit.fill(0);
    if (night > 0.01) for (const x of w.beings) if (!x.gone && x.at != null && x.at === x.goal) { const i = w.places.findIndex((q) => q.id === x.at); if (i >= 0 && i < litOn.lit.length) litOn.lit[i] = Math.min(2, (litOn.lit[i] || 1 - C.lit.per) + C.lit.per); }
    for (const b of recs) if (b.open) litOn.lit[b.idx] = 0;
    litOn.set(night);
    for (const b of recs) {
      b.p = w.places[b.idx] ?? b.p; // the world object is replaced on load, rebuild and shared cities
      const on = b.p.burning > 0; if (on && !burning) burning = b;
      b.fire.visible = on; if (on) b.fire.material.opacity = 0.55 + 0.3 * Math.sin(t / 90 + b.p.id);
      for (const s of b.smoke) { s.visible = on; if (on) { const q = ((t / 2600 + s.userData.i / 4) % 1); s.position.y = (b.h + 2) + q * 12; s.scale.setScalar(3 + q * 7); s.material.opacity = 0.6; } }
      if (b.boards) b.boards.visible = !!b.p.closed && cut.heights[b.idx] >= CUT_OFF; // a cut-away building shows no boards
      b.flood.visible = !!b.p.flooded;
    }
    return burning;
  }
  // the cutaway (web/walls.js): cut.heights[place index] is the world height above which that building isn't drawn
  const cutApi = { heights: cut.heights, set: (v) => cut.set(v), get on() { return cut.on; }, recOf: (id) => recs.find((q) => q.id === id) ?? null };
  return { group, recs, onTop, lampGlass, pools, update, props, poles, lit: litOn.lit, cut: cutApi, get burning() { return burning; } };
}

// ---------------------------------------------------------------- townsfolk: baked poses drawn instanced, the nearest rigged
const SKIP = /brows|lashes|eyes|teeth|tongue/;
const samplers = new WeakMap();
function sampler(map) {
  const img = map?.image; if (!img || !img.width) return null;
  if (samplers.has(map)) return samplers.get(map);
  if (samplers.has(map.source)) return samplers.get(map.source);
  const N = 128, c = document.createElement('canvas'); c.width = c.height = N; const x = c.getContext('2d', { willReadFrequently: true });
  if (!x) return null;
  try { x.drawImage(img, 0, 0, N, N); } catch { return null; }
  const d = x.getImageData(0, 0, N, N).data; c.width = c.height = 0;
  const f = (u, v) => { const px = ((Math.floor(u * N) % N) + N) % N, py = ((Math.floor(v * N) % N) + N) % N, i = (py * N + px) * 4; return [d[i] / 255, d[i + 1] / 255, d[i + 2] / 255, d[i + 3] / 255]; };
  samplers.set(map, f); samplers.set(map.source, f); return f;
}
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
      col.setRGB(s[0], s[1], s[2], THREE.SRGBColorSpace).multiply(tint); m.userData.bakeTint?.(col); // a designed look's colours
      C[i * 3] = Math.min(255, col.r * 255); C[i * 3 + 1] = Math.min(255, col.g * 255); C[i * 3 + 2] = Math.min(255, col.b * 255); K[i] = slot;
    }
    let idx = Array.from(g.index ? g.index.array : [...Array(n).keys()]);
    if (/hair/.test(o.name) && smp && uv) { const keep = []; for (let t = 0; t < idx.length; t += 3) { let a = 0; for (let k = 0; k < 3; k++) a += smp(uv.getX(idx[t + k]), uv.getY(idx[t + k]))[3]; if (a / 3 > 0.5) keep.push(idx[t], idx[t + 1], idx[t + 2]); } idx = keep; }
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

export const CROWD = { perModel: 96, grid: 0.05, walkSpeed: 1.2, runFrom: 2.4, stepHz: 1.7, poses: [0.12, 0.62],
  sit: POSE.sit, // the seated pose lives with the other body layers (body_pose.js POSE)
  spare: 6, // rigged people pooled beyond the number drawn near (rig_pool.js): someone who steps out of the near set and back keeps theirs
  bakeSit: 0.5, // m: the seat height the far people's seated pose is baked at (shifted to each real seat when drawn)
  blend: { in: 2.8, out: 1.6 }, // 1/s: how fast the walk and run clips fade in and out (out slower: a stop eases into the standing stance)
  cullGrow: 1.6, // a rigged body's bounding sphere is its rest pose's this many times over, so a reach, a seat or a bed stays inside it
};

/**
 * The townsfolk: each being gets a model (street_cast.lookFor) and the same outfit in every view. parent: the group
 * they stand in (metres). Far people are baked poses (walk, walk, idle) in one InstancedMesh per model and pose; near
 * people are rigged and animated. o: { gl, base, alive: () => bool, config }.
 */
export function createCrowd(parent, o) {
  const C = { ...CROWD, ...(o.config ?? {}) };
  const per = new Map(), models = new Map(), loading = new Set(), failed = new Set(), jobs = [], urgent = [], outfits = new Map(); // urgent: a designed look's bakes, ahead of the town's
  let manifest = null;
  const crowdM = crowdMaterial();
  fetch(`${o.base}manifest.json`).then((x) => x.json()).then((m) => { manifest = m; }).catch(() => {});
  // designed looks ('c:<hash>' keys, web/character/): built on their base person by web/character/build.js, loaded
  // only when someone wears one; at most LOOKS.max are kept (the oldest nobody wears goes first)
  const looksMax = C.looks ?? 12;
  function buildModel(name) {
    if (!isLookKey(name)) return o.gl.loadAsync(ASSET.person(o.base, name));
    const d = designForKey(name); if (!d) return Promise.reject(new Error('design gone'));
    return import('./character/build.js').then((m) => m.buildLook(d, { gl: o.gl, base: o.base, people: manifest.people, fallback: manifest.people[0] }));
  }
  function evictLooks() {
    const worn = new Set([...per.values()].flatMap((pp) => [pp.model, pp.want]));
    for (const k of [...models.keys()].filter(isLookKey)) {
      if ([...models.keys()].filter(isLookKey).length < looksMax) break;
      if (worn.has(k)) continue;
      const mod = models.get(k); for (const im of mod.inst) { im.removeFromParent(); im.geometry.dispose(); }
      mod.gltf.shaper?.dispose(); models.delete(k); loading.delete(k);
    }
  }
  function loadModel(name) {
    if (loading.has(name)) return; loading.add(name);
    buildModel(name).then((g) => {
      if (!o.alive()) return;
      capTextures(g.scene, BUDGET.people); prepPerson(g.scene);
      const slots = new Map(); for (const m of outfit(g.scene, name, 1).keys()) slots.set(m.name, /hat/.test(m.name) ? 2 : 1);
      const rig = SkeletonUtils.clone(g.scene), mixer = new THREE.AnimationMixer(rig);
      const clip = (n) => g.animations.find((a) => a.name === n) ?? g.animations[0];
      const pose = (n, f) => { mixer.stopAllAction(); const a = mixer.clipAction(clip(n)); a.reset().play(); mixer.setTime(f * clip(n).duration); return bakePose(rig, slots, C.grid); };
      const geos = [], cap = C.perModel, q = isLookKey(name) ? urgent : jobs; // a design just applied shows first
      for (const [n, f] of [['walk', C.poses[0]], ['walk', C.poses[1]], ['idle', 0.3]]) q.push(() => { geos.push(pose(n, f)); });
      q.push(() => { // seated (hands in the lap): far people in a seat or a vehicle, so nobody stands up through a car
        mixer.stopAllAction(); const a = mixer.clipAction(clip('idle')); a.reset().play(); mixer.setTime(0.3 * clip('idle').duration);
        const n = { root: rig }, it = { x: 0, y: 0, z: 0, heading: 0, sc: 1, sit: C.bakeSit, floor: 0, legs: null, seed: 0 };
        bodies.apply(n, it, bodies.behaviour({ ctx: { ride: 'passenger' } }), 10, 0);
        geos.push(bakePose(rig, slots, C.grid)); rig.position.set(0, 0, 0); rig.quaternion.identity(); rig.updateMatrixWorld(true);
      });
      q.push(() => {
        const inst = geos.map((geo) => { geo.setAttribute('iSuit', new THREE.InstancedBufferAttribute(new Float32Array(cap * 3).fill(1), 3)); geo.setAttribute('iHat', new THREE.InstancedBufferAttribute(new Float32Array(cap * 3).fill(1), 3));
          const im = new THREE.InstancedMesh(geo, crowdM, cap); im.count = 0; im.castShadow = true; im.frustumCulled = false; im.instanceMatrix.setUsage(THREE.DynamicDrawUsage); parent.add(im); return im; });
        models.set(name, { gltf: g, inst, slots, cap });
      });
    }).catch((err) => { failed.add(name); console.warn('townsperson model unavailable', name, err); });
  }
  function outfitOf(b, mod, name) {
    const ok = `${b.id}|${name}`; if (outfits.has(ok)) return outfits.get(ok); // per look: a design changes what they wear
    const of = { suit: new THREE.Color(1, 1, 1), hat: new THREE.Color(1, 1, 1) };
    for (const [mesh, c] of outfit(mod.gltf.scene, name, b.id)) { const s = mod.slots.get(mesh.name); if (s === 1) of.suit.set(c); else if (s === 2) of.hat.set(c); }
    outfits.set(ok, of); return of;
  }
  // the nearest few are rigged: a bounded pool of skinned clones (rig_pool.js); a dropped rig frees what it alone holds
  let liveMats = 0, limit = 0; // limit: the pool's size on the last frame (near + spare)
  const clipOf = (mod, n) => mod.gltf.animations.find((a) => a.name === n) ?? mod.gltf.animations[0];
  const pool = createRigPool({
    make(key) {
      const mod = models.get(key), root = SkeletonUtils.clone(mod.gltf.scene);
      dress(root, key, 0); // clones the clothing it colours, once per rig; assign() only recolours them
      const own = [], skels = new Set();
      root.traverse((m) => {
        if (!m.isMesh) return;
        m.castShadow = true; m.receiveShadow = true; m.frustumCulled = true; // in the camera's and the sun's frustum alike
        if (m.userData.own) own.push(m.material);
        if (m.isSkinnedMesh) { // culled by its rest pose's sphere, grown: the bones move the body, not the geometry
          skels.add(m.skeleton); m.geometry.boundingSphere ?? m.geometry.computeBoundingSphere();
          m.boundingSphere = m.geometry.boundingSphere.clone(); m.boundingSphere.radius *= C.cullGrow;
        }
      });
      liveMats += own.length;
      const mixer = new THREE.AnimationMixer(root);
      const [walk, idle, run, talk] = ['walk', 'idle', 'run', 'talk'].map((n) => mixer.clipAction(clipOf(mod, n)));
      for (const a of [walk, idle, run, talk]) a.play();
      parent.add(root);
      return { root, mixer, walk, idle, run, talk, own, skels, w: 0, r: 0, tk: 0 };
    },
    assign(n, pp) { // someone new: their outfit, and none of the last wearer's motion
      const mod = models.get(pp.model);
      dress(n.root, pp.model, pp.id);
      n.w = 0; n.r = 0; n.tk = 0; n.walk.weight = 0; n.run.weight = 0; n.talk.weight = 0; n.idle.weight = 1;
      n.last = null; n.slide = null; n.lw = new Map(); n.lastLook = undefined; n.body = undefined;
      n.mixer.setTime((pp.id * 0.37) % 1 * clipOf(mod, 'idle').duration);
    },
    drop(n) {
      n.root.removeFromParent(); bodies.hide(n);
      for (const m of Object.values(n.props ?? {})) { m.removeFromParent(); m.bristles?.removeFromParent(); } // their geometry is shared
      n.mixer.stopAllAction(); n.mixer.uncacheRoot(n.root);
      for (const m of n.own) m.dispose(); liveMats -= n.own.length;
      for (const k of n.skels) k.dispose(); // the bone texture
    },
  });
  const tmp = new THREE.Object3D();
  // what bodies do beyond the clips (sit, kneel, lie, hands at work, a head that turns): body_pose.js, from body_map.js
  const bodies = createBodies(parent);
  let clock = 0, lastT = null; // s: the street's own clock (stops when the game is paused), for the bodies' rhythms; the last frame's time (ms)
  return {
    /** The per-being record ({ model, near }), made (and its model loaded) on first sight. null until the manifest is in. */
    person(b) {
      if (!manifest) return null;
      let pp = per.get(b.id);
      if (!pp) { pp = { id: b.id, model: b.look && manifest.people.includes(b.look) ? b.look : lookFor(b, manifest.people) }; pp.own = pp.model; per.set(b.id, pp); loadModel(pp.model); } // b.look: a cast pick of its own (a hired driver, street_cast.driverFor)
      // a designed look (the 'design' nudge): their own model until it is built, then the design's
      const want = lookKey(b.id);
      if (want !== pp.want) { pp.want = want; if (want && !models.has(want) && !loading.has(want)) { if ([...models.keys()].filter(isLookKey).length >= looksMax) evictLooks(); loadModel(want); } }
      pp.model = want && models.has(want) ? want : pp.own;
      return pp;
    },
    /** The townsperson models shipped (the manifest's), or null until it's in. */
    models: () => manifest?.people ?? null,
    /** Move the bodies' clock on by s seconds without the sim (screenshots of a rhythm: a cup raised, a broom swept). */
    advanceClock(s) { clock += s; },
    /** Bake one queued pose (call once a frame, so loading never stalls the page). */
    work() { (urgent.length ? urgent : jobs).shift()?.(); },
    /** What a rigged body is doing now: { body, layers: { name: weight } } (UAT, screenshots), or null. */
    bodyOf(id) { const pp = per.get(id), n = pp && pool.of(pp); return n?.root.visible ? { body: n.body, layers: Object.fromEntries([...(n.lw ?? new Map())].map(([k, v]) => [k, +v.toFixed(2)])) } : null; },
    /** The rigged model root of a being drawn near this frame, if any (for markers). */
    rootOf(id) { const pp = per.get(id), n = pp && pool.of(pp); return n?.root.visible ? n.root : null; },
    /**
     * Rigged people alive now and the clothing materials cloned for them, and how much is still on its way (models
     * loading, poses waiting to bake): { live, made, dropped, reused, materials, limit, models, pending } (memory checks).
     */
    stats() { return { ...pool.stats(), materials: liveMats, limit, models: models.size, looks: [...models.keys()].filter(isLookKey).length, wearing: [...per.values()].filter((pp) => isLookKey(pp.model)).length, pending: [...loading].filter((n) => !models.has(n) && !failed.has(n)).length + jobs.length + urgent.length }; },
    /** The loaded townsperson models' scenes: textures and geometry every rig of a model shares (memory checks). */
    modelRoots: () => [...models.values()].map((m) => m.gltf.scene),
    /** Free every rig (the view is going). */
    dispose() { pool.clear(); },
    /**
     * Draw everyone: items [{ b, x, y, z, heading, speed, sc, sit? (seat height: sat down), legs?, front?, bed?, lookAt?,
     * ctx? (body_map.bodyFor's context: what the sim says they're doing) }], nearest first; the first `near` of them are
     * rigged, and their bodies follow the behaviour (a clip and procedural layers).
     */
    draw(items, near, dt, t) {
      clock += dt;
      const settle = Math.min(0.1, Math.max(dt, lastT == null ? 0 : (t - lastT) / 1000)); lastT = t; // poses settle even while the game is paused
      for (const mod of models.values()) for (const im of mod.inst) im.count = 0;
      pool.begin();
      for (const n of pool.all()) { n.root.visible = false; bodies.hide(n); }
      limit = near + C.spare;
      let nn = 0;
      for (const it of items) {
        const pp = per.get(it.b.id), mod = pp && models.get(pp.model); if (!mod) continue;
        const moving = it.speed > 0.15, running = it.speed > C.runFrom;
        if (nn < near) {
          nn++;
          const n = pool.take(pp, pp.model, limit); n.root.visible = true;
          n.root.position.set(it.x, it.y, it.z); n.root.rotation.y = it.heading; n.root.scale.setScalar(it.sc);
          const kin = Math.min(1, settle * C.blend.in), kout = Math.min(1, settle * C.blend.out); // clip weights settle on the frame's real time, like the layers; a walk fades out slower than it fades in (no snap to the standing stance)
          const ww = moving && !running ? 1 : 0, rw = running ? 1 : 0;
          n.w += (ww - n.w) * (ww > n.w ? kin : kout); n.r += (rw - n.r) * (rw > n.r ? kin : kout);
          const body = bodies.behaviour({ ...it, ctx: { ...(it.ctx ?? {}), moving, running, seated: it.sit != null } });
          n.tk += ((body.clip === 'talk' && !moving ? 1 : 0) - n.tk) * kin;
          const stand = Math.max(0, 1 - n.w - n.r);
          n.walk.weight = n.w; n.run.weight = n.r; n.talk.weight = stand * n.tk; n.idle.weight = stand * (1 - n.tk);
          n.walk.timeScale = Math.max(0.6, Math.min(2.2, it.speed / C.walkSpeed)); n.run.timeScale = Math.max(0.7, Math.min(1.6, it.speed / 3.4));
          n.talk.timeScale = body.gesture ?? 1;
          bodies.restore(n); n.mixer.update(dt);
          bodies.apply(n, { ...it, seed: it.b.id, moving, seated: it.sit != null, gait: n.w + n.r }, body, settle, clock); // after the clip: the layers
          n.body = body.name;
          it.pose?.(n.root, it); // a pose drawn over the clip and layers (climbing a ladder)
          continue;
        }
        const seated = it.sit != null && !it.bed && mod.inst.length > 3; // the baked seated pose, moved onto this seat
        const pose = seated ? 3 : moving ? Math.floor(t / 1000 * C.stepHz * Math.max(0.6, Math.min(2.2, it.speed / C.walkSpeed)) + it.b.id * 0.5) % 2 : 2;
        const im = mod.inst[pose]; if (im.count >= mod.cap) continue;
        const i = im.count++;
        tmp.position.set(it.x, seated ? it.y + it.sit - C.bakeSit * it.sc : it.y, it.z); tmp.rotation.set(0, it.heading, 0); tmp.scale.setScalar(it.sc); tmp.updateMatrix(); im.setMatrixAt(i, tmp.matrix);
        const of = outfitOf(it.b, mod, pp.model);
        im.geometry.attributes.iSuit.setXYZ(i, of.suit.r, of.suit.g, of.suit.b); im.geometry.attributes.iHat.setXYZ(i, of.hat.r, of.hat.g, of.hat.b);
      }
      pool.trim(limit);
      for (const mod of models.values()) for (const im of mod.inst) { im.visible = im.count > 0; if (im.count) { im.instanceMatrix.needsUpdate = true; im.geometry.attributes.iSuit.needsUpdate = true; im.geometry.attributes.iHat.needsUpdate = true; } }
    },
  };
}
