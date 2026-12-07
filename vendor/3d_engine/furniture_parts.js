/**
 * The furniture toolkit: what a kit's furniture recipe models with. A recipe is build(k, shape, color) and works in a
 * centred frame (x in [-W/2, W/2], z in [-D/2, D/2], y up from the floor, front facing +z, metres); k.build() shifts
 * everything so the origin sits at the footprint's north-west corner and merges parts per material.
 *
 *   k.m(kind, color?, opts?)        a shared material (furniture_materials.js kinds); color defaults to the swatch
 *   k.box / cyl / sphere / lathe / torus / tube / bar / extrude / bentBox / plane / cushion / legs   parts
 *   k.add(geometry, material, o)    any geometry; o: x y z rx ry rz sx sy sz, name (its own mesh, for states), hidden
 *   k.light({ x, y, z, color, intensity, distance })   a lamp's light anchor (furniture_state.js lights it when on)
 *   k.meta                          facts for the states: { screen: 'tv'|'pc', surface: top height, wet: can leak }
 *   k.W, k.D, k.q (quality), k.cfg (ceilingHeight, wallGap, openingWall), k.device, k.color
 *   k.THREE                         the three classes a recipe may need (FURNITURE_THREE), so kits import no three
 *   k.roundedRect(w, h, r), k.archShape(w, h)   2D shapes for extrude
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { furnitureMaterial } from './furniture_materials.js';

/** Furniture tunables: per-device quality, placement facts, lights, animation and the placement ghost. */
export const FURNITURE = {
  // per device class: rounded-box segments, curve / lathe / tube segments, texture size (px), bump maps, physical
  // materials (clearcoat, sheen), triangle budget per item
  quality: {
    phone: { name: 'phone', seg: 2, curve: 10, lathe: 14, tube: 6, tex: 256, bump: false, maxTris: 6000, physical: false },
    desktop: { name: 'desktop', seg: 3, curve: 20, lathe: 28, tube: 10, tex: 512, bump: true, maxTris: 16000, physical: true },
  },
  maxDrawCalls: 16, // meshes per item (parts merge per material; named parts stay apart)
  ceilingHeight: 2.8, // m: ceiling items are built hanging from here (pass ceilingHeight to buildFurniture to change)
  wallGap: 0.08, // m from the tile edge to the back of a wall item (half a wall's thickness)
  openingWall: 0.15, // wall thickness that door and window frames wrap
  textureMetres: 1, // procedural textures cover this many metres (box-projected UVs keep texel density even)
  lights: {
    scale: 4, // shape light.intensity -> candela
    max: { phone: 3, desktop: 8 }, // real point lights at once; other lit lamps only glow
    castShadow: false,
    fire: 6, // fire light candela
    flicker: 0.12, // fire light flicker amount
  },
  screenFps: 10, // animated screen redraws per second
  anim: { sparkEvery: 0.7, flameSpeed: 9, waterSpeed: 2.2 },
  ghost: { ok: '#57d38c', bad: '#ff5d55', opacity: 0.5 },
};

/** The quality settings for a device class ('phone' or anything else = desktop). */
export const furnitureQuality = (device) => FURNITURE.quality[device === 'phone' ? 'phone' : 'desktop'];

/** The three classes a recipe gets as k.THREE (named, so a bundle keeps only these). */
export const FURNITURE_THREE = {
  Color: THREE.Color, Shape: THREE.Shape, Path: THREE.Path, Vector2: THREE.Vector2, Vector3: THREE.Vector3,
  PlaneGeometry: THREE.PlaneGeometry, ShapeGeometry: THREE.ShapeGeometry, TorusKnotGeometry: THREE.TorusKnotGeometry,
  BufferGeometry: THREE.BufferGeometry, Float32BufferAttribute: THREE.Float32BufferAttribute,
  FrontSide: THREE.FrontSide, BackSide: THREE.BackSide, DoubleSide: THREE.DoubleSide,
};

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _v = new THREE.Vector3(), _s = new THREE.Vector3();

/** Replace UVs with box projection in metres so textures keep one density on every part (grain runs along the long axis). */
function boxUV(geo, salt) {
  const p = geo.attributes.position, n = geo.attributes.normal; if (!p || !n) return;
  geo.computeBoundingBox();
  const bb = geo.boundingBox, sx = bb.max.x - bb.min.x, sy = bb.max.y - bb.min.y, sz = bb.max.z - bb.min.z;
  const vertical = sy > sx * 1.4 && sy > sz * 1.4;
  const k = 1 / FURNITURE.textureMetres, uv = new Float32Array(p.count * 2), o = (salt * 0.37) % 1;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
    let u, v;
    if (ay >= ax && ay >= az) { u = sx >= sz ? x : z; v = sx >= sz ? z : x; }
    else if (ax >= az) { u = vertical ? y : z; v = vertical ? z : y; }
    else { u = vertical ? y : x; v = vertical ? x : y; }
    uv[i * 2] = u * k + o; uv[i * 2 + 1] = v * k + o * 0.5;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

export class FurnitureToolkit {
  /** shape: { footprint: [w, d], colors?, surfaceHeight? }; opts: { device, color, cfg } (cfg overrides FURNITURE). */
  constructor(shape, { device = 'desktop', color, cfg = {} } = {}) {
    this.shape = shape;
    this.device = device === 'phone' ? 'phone' : 'desktop';
    this.q = furnitureQuality(this.device);
    this.cfg = { ceilingHeight: FURNITURE.ceilingHeight, wallGap: FURNITURE.wallGap, openingWall: FURNITURE.openingWall, ...cfg };
    this.THREE = FURNITURE_THREE;
    this.color = color || shape.colors?.[0] || '#cccccc';
    this.W = shape.footprint[0];
    this.D = shape.footprint[1];
    this.parts = [];
    this.lights = [];
    this.origin = [this.W / 2, 0, this.D / 2];
    this.n = 0;
    // recipe facts the state layer uses: { screen: 'tv'|'pc', surface: top height (m), wet: plumbing that can leak }
    this.meta = {};
    if (shape.surfaceHeight) this.meta.surface = shape.surfaceHeight;
  }

  /** A shared material: kind from props_materials, colour (defaults to the chosen swatch). */
  m(kind, color = this.color, opts) { return furnitureMaterial(kind, color, this.q, opts); }

  roundedRect(w, h, r) { return roundedRect(w, h, r); }
  archShape(w, h) { return archShape(w, h); }

  /** Add a geometry with a transform. o: x y z rx ry rz sx sy sz, name (kept as its own mesh), cast, receive, uv: 'keep'. */
  add(geo, mat, o = {}) {
    if (o.uv !== 'keep') boxUV(geo, this.n);
    this.n++;
    _e.set(o.rx || 0, o.ry || 0, o.rz || 0, o.order || 'XYZ');
    _q.setFromEuler(_e);
    _m.compose(_v.set(o.x || 0, o.y || 0, o.z || 0), _q, _s.set(o.sx ?? 1, o.sy ?? 1, o.sz ?? 1));
    this.parts.push({ geo, mat, matrix: _m.clone(), name: o.name || null, cast: o.cast ?? true, receive: o.receive ?? true, hidden: !!o.hidden });
    return this;
  }

  /** Rounded box, bottom at y. o.r corner radius (0 = sharp), o.cy: y is the centre. */
  box(mat, w, h, d, x = 0, y = 0, z = 0, o = {}) {
    const r = Math.min(o.r ?? 0.012, w / 2 - 1e-4, h / 2 - 1e-4, d / 2 - 1e-4);
    // small radii and thin parts get fewer segments: a 1-segment rounded box reads as a soft chamfer at that size
    const seg = o.seg ?? (r < 0.015 || Math.min(w, h, d) < 0.04 ? 1 : this.q.seg);
    const geo = r >= 0.005 ? new RoundedBoxGeometry(w, h, d, seg, r) : new THREE.BoxGeometry(w, h, d);
    return this.add(geo, mat, { ...o, x, y: o.cy ? y : y + h / 2, z });
  }

  /** Cylinder (or cone with o.rt top radius), bottom at y unless o.cy. Rotations turn it about its centre. */
  cyl(mat, r, h, x = 0, y = 0, z = 0, o = {}) {
    const seg = o.seg ?? Math.max(6, Math.round(this.q.curve * Math.min(1, r * 8 + 0.4)));
    const geo = new THREE.CylinderGeometry(o.rt ?? r, r, h, seg, 1, !!o.open);
    return this.add(geo, mat, { ...o, x, y: o.cy ? y : y + h / 2, z });
  }

  sphere(mat, r, x = 0, y = 0, z = 0, o = {}) {
    const ws = o.seg ?? Math.max(8, Math.round(this.q.curve * Math.min(1, r * 6 + 0.4))), hs = Math.max(5, Math.round(ws * 0.6));
    const geo = new THREE.SphereGeometry(r, ws, hs, 0, Math.PI * 2, 0, o.half ? Math.PI / 2 : Math.PI);
    return this.add(geo, mat, { ...o, x, y, z });
  }

  /** Lathe from [[radius, y], ...] about the y axis, at x, y, z. */
  lathe(mat, pts, x = 0, y = 0, z = 0, o = {}) {
    const geo = new THREE.LatheGeometry(pts.map(([r, h]) => new THREE.Vector2(Math.max(0, r), h)), o.seg ?? this.q.lathe);
    return this.add(geo, mat, { ...o, x, y, z });
  }

  torus(mat, R, r, x = 0, y = 0, z = 0, o = {}) {
    const geo = new THREE.TorusGeometry(R, r, o.tseg ?? Math.max(5, this.q.tube), o.seg ?? this.q.curve * 2, o.arc ?? Math.PI * 2);
    return this.add(geo, mat, { ...o, x, y, z });
  }

  /** A smooth tube through points [[x, y, z], ...] (centred frame). */
  tube(mat, pts, radius, o = {}) {
    const curve = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p)), !!o.closed, 'catmullrom', o.tension ?? 0.2);
    const len = curve.getLength();
    const geo = new THREE.TubeGeometry(curve, o.seg ?? Math.max(4, Math.round(len * this.q.curve * 1.5)), radius, o.radial ?? this.q.tube, !!o.closed);
    return this.add(geo, mat, o);
  }

  /** A straight bar between two points (cylinder). */
  bar(mat, a, b, r, o = {}) {
    const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), len = A.distanceTo(B);
    const geo = new THREE.CylinderGeometry(o.rt ?? r, r, len, o.seg ?? Math.max(6, Math.round(this.q.curve * 0.6)), 1);
    geo.translate(0, len / 2, 0);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), B.clone().sub(A).normalize());
    const e = new THREE.Euler().setFromQuaternion(q);
    return this.add(geo, mat, { ...o, x: A.x, y: A.y, z: A.z, rx: e.x, ry: e.y, rz: e.z });
  }

  /** Extrude a 2D shape (THREE.Shape in the xy plane) by depth along +z, with an optional bevel. */
  extrude(mat, shape, depth, o = {}) {
    const bevel = o.bevel ?? 0;
    const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: Math.max(1, this.q.seg), curveSegments: o.curve ?? this.q.curve });
    if (o.center) { geo.translate(0, 0, -depth / 2); }
    return this.add(geo, mat, o);
  }

  /** A box bent around the y axis (backrests, shells, curved screens), edges forward: z += bend * (x / (w/2))^2. Bottom at y. */
  bentBox(mat, w, h, t, bend, x = 0, y = 0, z = 0, o = {}) {
    const geo = new THREE.BoxGeometry(w, h, t, o.cols ?? Math.max(8, this.q.curve), o.rows ?? 1, 1);
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) { const px = p.getX(i), f = px / (w / 2); p.setZ(i, p.getZ(i) + bend * f * f); if (o.bendY) p.setZ(i, p.getZ(i) - o.bendY * (p.getY(i) / (h / 2) + 1) ** 2 / 4); }
    geo.computeVertexNormals();
    return this.add(geo, mat, { ...o, x, y: o.cy ? y : y + h / 2, z });
  }

  /** A plane facing +z (for pictures, screens: keeps its own 0..1 UVs). */
  plane(mat, w, h, x = 0, y = 0, z = 0, o = {}) {
    return this.add(new THREE.PlaneGeometry(w, h), mat, { uv: 'keep', ...o, x, y, z });
  }

  /** A soft cushion: a well rounded box whose top (and sides a little) puff outwards. Bottom at y. */
  cushion(mat, w, h, d, x = 0, y = 0, z = 0, o = {}) {
    const r = Math.min(o.r ?? h * 0.42, w / 2 - 1e-3, d / 2 - 1e-3, h / 2 - 1e-3);
    const geo = new RoundedBoxGeometry(w, h, d, Math.max(2, this.q.seg + (o.extraSeg ?? 0)), r);
    const p = geo.attributes.position, puff = o.puff ?? h * 0.22;
    for (let i = 0; i < p.count; i++) {
      const px = p.getX(i), py = p.getY(i), pz = p.getZ(i);
      const fx = 1 - Math.min(1, (px / (w / 2)) ** 2), fz = 1 - Math.min(1, (pz / (d / 2)) ** 2), fy = py / (h / 2);
      if (o.axis === 'z') { // puff the front face (back cushions)
        if (pz > 0) p.setZ(i, pz + puff * fx * (1 - Math.min(1, (py / (h / 2)) ** 2)));
      } else if (fy > 0) p.setY(i, py + puff * fx * fz * fy);
    }
    geo.computeVertexNormals();
    return this.add(geo, mat, { ...o, x, y: y + h / 2, z });
  }

  /** Four legs at the corners of a w x d rectangle (inset from its edges): radius r at the top, o.foot at the floor
   * (default 0.7 r), o.splay tilts the feet outwards, o.square makes square legs. */
  legs(mat, w, d, h, inset, r, o = {}) {
    const y = o.y ?? 0, splay = o.splay ?? 0, foot = o.foot ?? r * 0.7;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const x = sx * (w / 2 - inset), z = sz * (d / 2 - inset) + (o.z ?? 0);
      if (o.square) this.box(mat, r * 2, h, r * 2, x, y, z, { r: r * 0.3 });
      else if (splay) this.bar(mat, [x + sx * splay, y, z + sz * splay * (o.splayZ ?? 1)], [x, y + h, z], foot, { rt: r });
      else this.cyl(mat, foot, h, x, y, z, { rt: r });
    }
    return this;
  }

  /** Register a point light (attached in build). o: { x, y, z, color, intensity, distance } in the centred frame. */
  light(o) { this.lights.push(o); return this; }

  /** Merge parts per material (named parts stay separate meshes) and return the group, origin at the NW corner. */
  build() {
    const g = new THREE.Group();
    const [ox, oy, oz] = this.origin;
    const shift = new THREE.Matrix4().makeTranslation(ox, oy, oz);
    const buckets = new Map();
    for (const p of this.parts) {
      const key = `${p.name || ''}|${p.mat.uuid}|${p.cast}|${p.receive}|${p.hidden}`;
      if (!buckets.has(key)) buckets.set(key, { mat: p.mat, name: p.name, cast: p.cast, receive: p.receive, hidden: p.hidden, geos: [] });
      const geo = p.geo;
      geo.applyMatrix4(shift.clone().multiply(p.matrix));
      for (const k of Object.keys(geo.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') geo.deleteAttribute(k);
      if (!geo.attributes.uv) geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(geo.attributes.position.count * 2), 2));
      if (!geo.index) { const n = geo.attributes.position.count, idx = new (n > 65535 ? Uint32Array : Uint16Array)(n); for (let i = 0; i < n; i++) idx[i] = i; geo.setIndex(new THREE.BufferAttribute(idx, 1)); }
      buckets.get(key).geos.push(geo);
    }
    const parts = {};
    let tris = 0;
    for (const b of buckets.values()) {
      const geo = b.geos.length === 1 ? b.geos[0] : mergeGeometries(b.geos, false);
      if (b.geos.length > 1) for (const x of b.geos) x.dispose();
      geo.computeBoundingSphere();
      const mesh = new THREE.Mesh(geo, b.mat);
      mesh.castShadow = b.cast && !b.mat.transparent;
      mesh.receiveShadow = b.receive;
      if (b.hidden) mesh.visible = false;
      if (b.name) { // named parts pivot about their own centre so states can spin or scale them
        geo.computeBoundingBox();
        const c = geo.boundingBox.getCenter(new THREE.Vector3());
        geo.translate(-c.x, -c.y, -c.z); geo.computeBoundingSphere();
        mesh.position.copy(c);
        mesh.name = b.name; (parts[b.name] ||= []).push(mesh); }
      if (!b.hidden) tris += geo.index ? geo.index.count / 3 : geo.attributes.position.count / 3;
      g.add(mesh);
    }
    for (const L of this.lights) {
      const anchor = new THREE.Object3D();
      anchor.name = 'light_anchor';
      anchor.position.set((L.x || 0) + ox, (L.y || 0) + oy, (L.z || 0) + oz);
      anchor.userData.light = { color: L.color, intensity: L.intensity, distance: L.distance };
      g.add(anchor);
    }
    g.userData.parts = parts;
    g.userData.meta = { ...this.meta };
    g.userData.tris = tris;
    return g;
  }
}

/** Rounded-rectangle THREE.Shape (centred), for extrusions. */
function roundedRect(w, h, r) {
  const s = new THREE.Shape(), x = -w / 2, y = -h / 2;
  r = Math.min(r, w / 2, h / 2);
  s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r); s.lineTo(x + w, y + h - r);
  s.quadraticCurveTo(x + w, y + h, x + w - r, y + h); s.lineTo(x + r, y + h); s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y);
  return s;
}

/** Arch-topped shape (mirrors, windows): width w, height h, the top a half circle. Bottom-centred. */
function archShape(w, h) {
  const s = new THREE.Shape(), r = w / 2;
  s.moveTo(-r, 0); s.lineTo(r, 0); s.lineTo(r, h - r); s.absarc(0, h - r, r, 0, Math.PI, false); s.lineTo(-r, 0);
  return s;
}
