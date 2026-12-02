// The town's vehicles in 3D: Model T-style cars, the light trucks (street_truck.js) and a horse cart, low-poly and
// built from primitives, each merged to a few meshes (one per material) plus wheels that spin and front wheels that
// steer. The cart's horse is a rigged, animated model (street_horse.js). Whoever sits in a vehicle (traffic's hired
// drivers, you) is a real townsperson drawn by the crowd, seated by seatPose(). Origin at the vehicle's centre on the
// ground, front toward +z, so a mesh's rotation.y = the vehicle's heading (vendor/3d_engine/vehicles.js).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { makeTruck } from './street_truck.js';
import { loadHorse, makeHorse } from './street_horse.js';

// per kind: seatY / seatX the seat's top and how far off the centre line (m); floor: where the feet rest; grip: the
// driver's hands from the seat (m ahead, up, apart): the wheel's rim, or the reins
export const CARS = {
  car: { track: 0.66, wb: 2.54, r: 0.36, seatY: 0.98, seatX: 0.3, floor: 0.55, grip: { ahead: 0.38, up: 0.4, apart: 0.26 } },
  truck: { offset: 0.3, seatY: 0.98, seatX: 0.25, floor: 0.62, grip: { ahead: 0.52, up: 0.26, apart: 0.26 } }, // the truck model's centre is this far behind the footprint's
  cart: { r: 0.62, track: 0.72, seatY: 1.35, seatX: 0.25, floor: 0.94, grip: { ahead: 0.36, up: 0.22, apart: 0.2 },
    horseAt: 1.3, cartAt: -1.05, shafts: { x: 0.43, y: 0.95, from: -0.4, to: 2.05, rise: 0.25 }, reins: { r: 0.008, color: 0x2a1c12 } },
  look: { ahead: 12, eye: 0.72 }, // a seated head looks this far ahead (m), from this high over the seat
};

const std = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.6, side: THREE.FrontSide, ...o });

/** Merge every mesh under root (except under the keep groups) into one mesh per material; keep groups merge on their own. */
export function bake(root, keep = []) {
  root.updateMatrixWorld(true);
  const keepSet = new Set(keep);
  const inKeep = (o) => { for (let p = o; p; p = p.parent) if (keepSet.has(p)) return p; return null; };
  const groups = new Map([[root, new Map()]]); for (const k of keep) groups.set(k, new Map());
  root.traverse((m) => {
    if (!m.isMesh) return;
    const owner = inKeep(m) ?? root, bins = groups.get(owner);
    const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
    // into the owner's frame
    const mat = new THREE.Matrix4().copy(owner.matrixWorld).invert().multiply(m.matrixWorld); g.applyMatrix4(mat);
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    if (!g.attributes.normal) g.computeVertexNormals();
    (bins.get(m.material) ?? bins.set(m.material, []).get(m.material)).push(g);
  });
  const toRemove = []; root.traverse((m) => { if (m.isMesh) toRemove.push(m); });
  for (const m of toRemove) { m.removeFromParent(); m.geometry.dispose(); }
  for (const [owner, bins] of groups) for (const [mat, geos] of bins) {
    const merged = mergeGeometries(geos, false); geos.forEach((g) => g.dispose());
    const mesh = new THREE.Mesh(merged, mat); mesh.castShadow = true; mesh.receiveShadow = true; owner.add(mesh);
  }
  return root;
}

function spokedWheel(r, width, mats, spokes = 10) {
  const w = new THREE.Group();
  const add = (geo, mat, f) => { const m = new THREE.Mesh(geo, mat); f?.(m); w.add(m); return m; };
  add(new THREE.TorusGeometry(r - width * 0.5, width * 0.5, 8, 24), mats.rubber, (m) => { m.rotation.y = Math.PI / 2; });
  add(new THREE.TorusGeometry(r - width * 1.15, 0.02, 6, 24), mats.rim, (m) => { m.rotation.y = Math.PI / 2; });
  for (let i = 0; i < spokes; i++) { const a = (i / spokes) * Math.PI * 2; add(new THREE.CylinderGeometry(0.016, 0.022, r - width, 5), mats.spoke, (m) => { m.position.set(0, Math.cos(a) * (r - width) / 2, Math.sin(a) * (r - width) / 2); m.rotation.x = a; }); }
  add(new THREE.CylinderGeometry(0.06, 0.06, 0.12, 10), mats.hub, (m) => { m.rotation.z = Math.PI / 2; });
  return w;
}

/** A Model T-style tourer: black body and fenders, brass radiator, spoked wheels, a windscreen and a folded-up top. */
export function makeCar(M, color = 0x1c1f22) {
  const C = CARS.car, g = new THREE.Group();
  const paint = new THREE.MeshPhysicalMaterial({ color, roughness: 0.38, metalness: 0.15, clearcoat: 0.6, clearcoatRoughness: 0.3 });
  const fender = std(0x0e0e0e, { roughness: 0.5, side: THREE.DoubleSide });
  const black = std(0x0e0e0e, { roughness: 0.5 }), brass = std(0xb08a4a, { roughness: 0.32, metalness: 1 }), nickel = std(0xc9c6bd, { roughness: 0.25, metalness: 1 });
  const leather = std(0x3a2418, { roughness: 0.75 }), canvas = std(0x2b2925, { roughness: 0.9 }), glass = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.05, transparent: true, opacity: 0.2 });
  const wheelM = { rubber: std(0x161412, { roughness: 0.92 }), rim: black, spoke: M.door ?? std(0x6b4a2a), hub: nickel };
  const add = (geo, mat, x, y, z, rx = 0, ry = 0, rz = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.set(rx, ry, rz); g.add(m); return m; };
  const wb = C.wb / 2;
  // chassis rails and running boards
  for (const s of [-1, 1]) { add(new THREE.BoxGeometry(0.06, 0.1, 3.2), black, s * 0.36, 0.46, 0); add(new THREE.BoxGeometry(0.24, 0.03, 1.2), black, s * 0.78, 0.42, -0.05); }
  // fenders: a curved strip over each wheel
  for (const s of [-1, 1]) for (const z of [wb, -wb]) {
    const arc = new THREE.CylinderGeometry(C.r + 0.08, C.r + 0.08, 0.2, 14, 1, true, -0.1, Math.PI + 0.2).rotateZ(Math.PI / 2); // axis across the car, over the top half
    add(arc, fender, s * C.track, C.r, z);
  }
  // hood, radiator, cowl
  add(new THREE.BoxGeometry(0.62, 0.42, 0.95), paint, 0, 0.86, wb - 0.05);
  add(new THREE.CylinderGeometry(0.31, 0.31, 0.95, 12, 1, false, 0, Math.PI), paint, 0, 1.07, wb - 0.05, Math.PI / 2, 0, -Math.PI / 2).scale.set(1, 1, 0.35);
  add(new THREE.BoxGeometry(0.6, 0.62, 0.1), brass, 0, 0.92, wb + 0.47);
  add(new THREE.BoxGeometry(0.48, 0.5, 0.02), black, 0, 0.92, wb + 0.53);
  for (const s of [-1, 1]) { add(new THREE.SphereGeometry(0.1, 10, 8), black, s * 0.45, 1.02, wb + 0.45); add(new THREE.CircleGeometry(0.085, 12), glass, s * 0.45, 1.02, wb + 0.551); }
  // the tub: an open body with a curved back
  // the shape's x runs along the car (0 = the cowl, negative = back), y up; extruded across the car's width
  const tub = new THREE.Shape(); tub.moveTo(-2.25, 0); tub.lineTo(0, 0); tub.lineTo(0, 0.5); tub.quadraticCurveTo(-0.3, 0.62, -0.6, 0.62); tub.lineTo(-2.0, 0.66); tub.quadraticCurveTo(-2.3, 0.6, -2.25, 0);
  const tg = new THREE.ExtrudeGeometry(tub, { depth: 1.22, bevelEnabled: true, bevelSize: 0.03, bevelThickness: 0.03, bevelSegments: 1 }); tg.rotateY(-Math.PI / 2); tg.translate(0.61, 0.5, wb - 0.6); // across: -1.22..0 -> centred
  add(tg, paint, 0, 0, 0);
  add(new THREE.BoxGeometry(1.1, 0.06, 1.3), black, 0, 1.13, -0.55); // the tub's open top, dark inside
  for (const z of [-0.15, -1.0]) { add(new THREE.BoxGeometry(1.05, 0.14, 0.42), leather, 0, 0.98, z); add(new THREE.BoxGeometry(1.05, 0.42, 0.1), leather, 0, 1.2, z - 0.24); }
  // windscreen, steering column and wheel (left-hand drive)
  add(new THREE.BoxGeometry(1.0, 0.45, 0.02), glass, 0, 1.42, wb - 0.6);
  add(new THREE.BoxGeometry(1.04, 0.03, 0.03), nickel, 0, 1.65, wb - 0.6);
  for (const s of [-1, 1]) add(new THREE.BoxGeometry(0.03, 0.5, 0.03), nickel, s * 0.51, 1.4, wb - 0.6);
  add(new THREE.CylinderGeometry(0.015, 0.015, 0.55, 6), black, C.seatX, 1.15, wb - 0.85, -0.7, 0, 0);
  add(new THREE.TorusGeometry(0.17, 0.014, 6, 20), black, C.seatX, 1.33, wb - 1.0, -0.9, 0, 0);
  // the top: up, on four bows
  for (const [x, z] of [[-0.55, wb - 0.62], [0.55, wb - 0.62], [-0.55, -1.25], [0.55, -1.25]]) add(new THREE.CylinderGeometry(0.015, 0.015, 0.85, 5), black, x, 1.55, z);
  add(new THREE.BoxGeometry(1.2, 0.04, 2.25), canvas, 0, 1.98, -0.45);
  add(new THREE.BoxGeometry(1.2, 0.36, 0.04), canvas, 0, 1.8, -1.55);
  add(new THREE.BoxGeometry(0.46, 0.14, 0.01), std(0x9aa3a6, { roughness: 0.2, metalness: 0.2 }), 0, 1.82, -1.575); // the celluloid back window
  // spare tyre and a tail lamp
  add(new THREE.TorusGeometry(C.r - 0.05, 0.05, 8, 20), wheelM.rubber, 0, 0.9, -1.72);
  add(new THREE.CylinderGeometry(0.04, 0.04, 0.06, 8), std(0x7a0e0a, { emissive: 0x200000 }), -0.5, 0.7, -1.72, Math.PI / 2, 0, 0);
  const wheels = [[1, wb], [-1, wb], [1, -wb], [-1, -wb]].map(([s, z]) => { const w = spokedWheel(C.r, 0.09, wheelM); w.position.set(s * C.track, C.r, z); g.add(w); return w; });
  bake(g, wheels);
  g.userData.wheels = wheels; g.userData.front = wheels.slice(0, 2); g.userData.r = C.r;
  return g;
}

/** A light truck (street_truck.js), re-centred on its footprint and merged. */
export function makeTruckVehicle(M, color) {
  const g = new THREE.Group(), t = makeTruck(M, { color }); t.position.z = CARS.truck.offset; g.add(t);
  const wheels = t.userData.wheels; bake(g, wheels);
  g.userData.wheels = wheels; g.userData.front = wheels.slice(0, 2); g.userData.r = 0.38;
  return g;
}

/** A two-wheeled cart: a plank bed, a bench and shafts out to where the horse (street_horse.js) is put in. */
export function makeCart(M) {
  const C = CARS.cart, S = C.shafts, g = new THREE.Group();
  const wood = M.wood3 ?? std(0x6b4a2a), iron = std(0x2a2a2a, { metalness: 0.6, roughness: 0.4 });
  const add = (parent, geo, mat, x, y, z, rx = 0, ry = 0, rz = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.set(rx, ry, rz); parent.add(m); return m; };
  const cart = new THREE.Group(); cart.position.z = C.cartAt; g.add(cart);
  add(cart, new THREE.BoxGeometry(1.4, 0.08, 2.0), wood, 0, 0.9, 0);
  for (const s of [-1, 1]) add(cart, new THREE.BoxGeometry(0.05, 0.35, 2.0), wood, s * 0.7, 1.1, 0);
  add(cart, new THREE.BoxGeometry(1.4, 0.35, 0.05), wood, 0, 1.1, -1.0);
  add(cart, new THREE.BoxGeometry(1.3, 0.08, 0.4), wood, 0, 1.3, 0.75); add(cart, new THREE.BoxGeometry(1.3, 0.35, 0.06), wood, 0, 1.47, 0.55);
  add(cart, new THREE.BoxGeometry(1.3, 0.05, 0.42), wood, 0, 0.97, 1.2, 0.25, 0, 0); // the footboard, tipped up toward the horse
  add(cart, new THREE.BoxGeometry(0.9, 0.5, 0.7), std(0x8a7a5a, { roughness: 0.95 }), 0.1, 1.2, -0.4); // a load under canvas
  add(cart, new THREE.CylinderGeometry(0.04, 0.04, C.track * 2 + 0.2, 6), iron, 0, C.r, 0, 0, 0, Math.PI / 2);
  // the shafts: from under the bed out along the horse's flanks, tipped up a little toward its shoulders
  const len = Math.hypot(S.to - S.from, S.rise), tip = Math.atan2(S.rise, S.to - S.from);
  for (const s of [-1, 1]) add(g, new THREE.CylinderGeometry(0.028, 0.04, len, 8), wood, s * S.x, S.y + S.rise / 2, (S.from + S.to) / 2, Math.PI / 2 - tip, 0, 0);
  const wheels = [1, -1].map((s) => { const w = spokedWheel(C.r, 0.07, { rubber: iron, rim: wood, spoke: wood, hub: iron }, 12); w.position.set(s * C.track, C.r, C.cartAt); g.add(w); return w; });
  bake(g, wheels);
  g.userData.wheels = wheels; g.userData.front = []; g.userData.r = C.r;
  return g;
}

/** The seat's position in the vehicle's frame (x: + is the left side, as the engine's 'left' door). */
export function seatLocal(v, seat, seatsAt) {
  const s = seatsAt[Math.min(seat, seatsAt.length - 1)], C = CARS[v.type] ?? CARS.car;
  return { x: (s.side === 'left' ? 1 : -1) * C.seatX, y: C.seatY, z: s.fwd };
}

const toWorld = (v, x, y, z) => { const c = Math.cos(v.heading), n = Math.sin(v.heading); return { x: v.x + x * c + z * n, y, z: v.z - x * n + z * c }; };

/**
 * How someone sits in seat of v, for the crowd (town.js createCrowd draw items): where they stand (x, y: 0, z), the
 * seat's height (sit), the floor their feet rest on, heading, where the head looks (lookAt: ahead), and for the
 * driver's seat (0) where the hands go (grip: { l, r }, world: the wheel's rim or the reins).
 */
export function seatPose(v, seat, seatsAt) {
  const C = CARS[v.type] ?? CARS.car, s = seatLocal(v, seat, seatsAt), L = CARS.look, at = toWorld(v, s.x, 0, s.z);
  const out = { x: at.x, y: 0, z: at.z, heading: v.heading, sit: s.y, floor: C.floor, lookAt: toWorld(v, s.x, s.y + L.eye, s.z + L.ahead), grip: null };
  if (seat === 0 && C.grip) { const G = C.grip; out.grip = { l: toWorld(v, s.x + G.apart / 2, s.y + G.up, s.z + G.ahead), r: toWorld(v, s.x - G.apart / 2, s.y + G.up, s.z + G.ahead) }; }
  return out;
}

/**
 * Draw the town's vehicles. parent: the group they stand in. traffic: town_traffic.createTownTraffic. M: materials.
 * o: { groundY(x, z), horse: { gl (GLTFLoader), base } (the cart's horse model; without it carts have none) }.
 * Returns { update(dt), items: pick columns, meshOf(id), gaitOf(id), dispose() }.
 */
export function createVehicleLayer(parent, traffic, M, o = {}) {
  const group = new THREE.Group(); parent.add(group);
  const meshes = new Map(), horses = new Map();
  let alive = true;
  for (const v of traffic.list) {
    const m = v.type === 'truck' ? makeTruckVehicle(M, v.color) : v.type === 'cart' ? makeCart(M) : makeCar(M, v.color);
    group.add(m); meshes.set(v.id, m);
  }
  // the horses come when the model is in; reins run from the bit to the driver's hands while someone drives
  const R = CARS.cart.reins, reinMat = new THREE.MeshStandardMaterial({ color: R.color, roughness: 0.8 }), reinGeo = new THREE.CylinderGeometry(R.r, R.r, 1, 4, 1, true).translate(0, 0.5, 0).rotateX(Math.PI / 2);
  if (o.horse && traffic.list.some((v) => v.type === 'cart')) loadHorse(o.horse).then((model) => {
    if (!model || !alive) return;
    for (const v of traffic.list) {
      if (v.type !== 'cart') continue;
      const h = makeHorse(model, v.color), m = meshes.get(v.id); h.root.position.z = CARS.cart.horseAt - model.centre; m.add(h.root);
      h.reins = [0, 1].map(() => { const r = new THREE.Mesh(reinGeo, reinMat); r.castShadow = true; r.visible = false; group.add(r); return r; });
      horses.set(v.id, h);
    }
  });
  const items = [], kinds = traffic.vehicles.kinds, p0 = new THREE.Vector3(), p1 = new THREE.Vector3();
  return {
    group,
    items,
    meshOf: (id) => meshes.get(id) ?? null,
    /** The cart horse's gait now ('idle' | 'walk' | 'trot'), or null (screenshots, UAT). */
    gaitOf: (id) => horses.get(id)?.gait ?? null,
    /** Pose every vehicle from its state; wheels roll and steer, horses walk or trot with the cart. */
    update(dt) {
      items.length = 0;
      for (const v of traffic.list) {
        const m = meshes.get(v.id), u = m.userData;
        m.position.set(v.x, o.groundY ? o.groundY(v.x, v.z) : 0, v.z); m.rotation.y = v.heading;
        const spin = (v.spin = ((v.spin || 0) + v.speed * dt / u.r) % (Math.PI * 2));
        for (const w of u.wheels) w.rotation.x = spin;
        for (const w of u.front) w.rotation.y = v.steer;
        const h = horses.get(v.id);
        if (h) {
          h.update(dt, v.speed); m.updateMatrixWorld(true);
          const on = v.driver != null && !!h.bit, g = on ? seatPose(v, 0, kinds[v.type].seatsAt).grip : null;
          h.reins.forEach((r, i) => {
            r.visible = on; if (!on) return;
            h.bit.getWorldPosition(p0); const hand = i ? g.r : g.l; p1.set(hand.x, hand.y, hand.z);
            r.position.copy(p1); r.lookAt(p0); r.scale.set(1, 1, p1.distanceTo(p0));
          });
        }
        items.push({ x: v.x, y: 0, z: v.z, halfWidth: 1.3, height: 2.2, v });
      }
    },
    dispose() {
      alive = false;
      for (const h of horses.values()) { h.dispose(); for (const r of h.reins) r.removeFromParent(); }
      reinGeo.dispose(); reinMat.dispose();
      group.removeFromParent(); group.traverse((m) => { if (m.isMesh) m.geometry.dispose(); });
    },
  };
}
