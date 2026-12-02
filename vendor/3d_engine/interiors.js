/**
 * Interiors: procedural room kits. A game asks for a room of a kind and size, passes its own materials, and gets back
 * a three.js group plus the data its people need: where they can walk, where the door is, and named spots to use.
 *
 *   const room = buildInterior('shop', { w: 8, d: 10, h: 3.4 }, materials, 7);   // a kind a kit registered
 *   scene.add(room.group);
 *   step(agents, dt, room.bounds[0]);                   // nav: stay on the floor
 *   for (const s of room.spots) if (s.verb === 'sit') ...  // place townsfolk
 *
 * Room frame: floor at y = 0, the room centred on x = 0, z = 0. The entrance is in the front wall (+z, the facade
 * side) and you walk in facing -z. Headings follow nav.js: 0 faces +z, PI/2 faces +x.
 *
 * Deterministic: everything random comes from rng (a function returning [0, 1), or a number seed), so the same seed
 * and spec give the same room every visit. No DOM, no textures: the game supplies materials by slot name (see
 * INTERIOR.slots); a missing slot falls back to materials.default, then to a plain grey.
 *
 * Repeated furniture (chairs, stools, goods, crates, lamps) is instanced; one-off pieces are merged per material.
 * Walls stay one mesh per side and the ceiling its own mesh, named wall_front / wall_back / wall_left / wall_right /
 * ceiling, so a game can hide the side facing the camera for a cutaway view.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { PHONE } from './budget.js';
import { CONTENT, registerInteriorKinds } from './content.js';

export { registerInteriorKinds };

export const INTERIOR = {
  kinds: CONTENT.interiorKinds, // registered kind names (registerInteriorKinds / useKit; content.js), live
  // material slots a game can fill; anything missing uses materials.default
  slots: ['wall', 'floor', 'ceiling', 'trim', 'wood', 'metal', 'fabric', 'glass', 'goods', 'lamp'],
  min: { w: 4, d: 4, h: 2.6 }, // smaller specs are clamped up to this
  wall: 0.15, // wall thickness (m), inside the w x d footprint
  door: { w: 1.1, h: 2.2 }, // the entrance gap
  doorClear: 1.6, // m in from the front wall kept free of furniture
  window: { w: 1.0, sill: 0.9, top: 2.2, every: 2.6 }, // front windows: one per `every` metres of wall, split by the door
  walkMargin: 0.25, // bounds stop this far from the walls (a person's half width)
  clearance: 0.18, // a spot must be this far from any furniture
  grid: 0.1, // m: reachability grid used to place spots
  goodsMax: 220, // cap on small goods boxes (shelves, bottles)
  stairs: { w: 0.95, rise: 0.2, run: 0.26 }, // used when spec.floors > 1
  light: { color: 0xffe2b0, intensity: 14, decay: 2, every: 3.6, maxFixtures: 8 },
  budget: {
    phone: { tris: 30000, lights: 2 },
    desktop: { tris: 60000, lights: 4 },
  },
  // per-kind triangle budgets (phone figure; desktop doubles it), from each kind's `tris`; defaults to budget.phone.tris
  tris: CONTENT.interiorTris,
  verbs: CONTENT.spotVerbs, // what people do at spots, from the kits
  windowSides: ['front'], // walls with windows when neither the spec nor the kind says
};

/** A small seeded generator (mulberry32). Same seed, same sequence. */
export function seededRng(seed = 1) {
  let a = (typeof seed === 'string' ? [...seed].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 2654435761) >>> 0, 7) : seed >>> 0) || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0; let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Map a place's tags (props, tags, kind, type or name words) to an interior kind: { kind, variant? }. The rules come
 * from the kits (interiors.rules: the first rule with one of its words wins); no match gives interiors.fallback, or
 * the first registered kind. opts.rules / opts.fallback use your own instead.
 */
export function interiorFor(place = {}, opts = {}) {
  const words = [].concat(place.props || [], place.tags || [], place.kind || [], place.type || [], String(place.name || '').toLowerCase().split(/\W+/))
    .map((s) => String(s).toLowerCase());
  for (const r of opts.rules || CONTENT.interiorRules) if (r.words.some((x) => words.includes(x))) return r.variant ? { kind: r.kind, variant: r.variant } : { kind: r.kind };
  return { kind: opts.fallback ?? CONTENT.interiorFallback.kind ?? CONTENT.interiorKinds[0] ?? null };
}

// ---------------------------------------------------------------------------------------------------------------
// Kit: collects geometry by material, instanced templates, furniture records and spot requests.

const box = (sx, sy, sz, x, y, z) => new THREE.BoxGeometry(sx, sy, sz).translate(x, y, z);
const cyl = (r, h, x, y, z, seg = 8) => new THREE.CylinderGeometry(r, r, h, seg, 1).translate(x, y + h / 2, z);
const M4 = new THREE.Matrix4(), Q = new THREE.Quaternion(), UP = new THREE.Vector3(0, 1, 0);

function makeKit(rng) {
  const statics = new Map(); // slot -> [geometry]
  const templates = new Map(); // name -> { parts: [[slot, geo]], items: [{matrix, color}] }
  const furniture = []; // { kind, x, z, heading, box: {minX,maxX,minZ,maxZ}, top, seat? }
  const seats = []; // spot requests resolved at the end
  return {
    rng, statics, templates, furniture, seats,
    add(slot, geo) { (statics.get(slot) || statics.set(slot, []).get(slot)).push(geo); },
    template(name, parts) { if (!templates.has(name)) templates.set(name, { parts, items: [] }); },
    /** place an instance of a template at x,z with heading; scale optional; color optional (instance tint) */
    put(name, x, y, z, heading = 0, scale = null, color = null) {
      Q.setFromAxisAngle(UP, heading);
      M4.compose(new THREE.Vector3(x, y, z), Q, scale ? new THREE.Vector3(...scale) : new THREE.Vector3(1, 1, 1));
      templates.get(name).items.push({ matrix: M4.clone(), color });
    },
    /** record a piece of furniture: footprint sx (local x) by sz (local z), turned by heading (multiples of PI/2) */
    solid(kind, x, z, heading, sx, sz, top, extra = {}) {
      const q = Math.round(heading / (Math.PI / 2)) & 1; const hx = (q ? sz : sx) / 2, hz = (q ? sx : sz) / 2;
      const f = { kind, x, z, heading, top, box: { minX: x - hx, maxX: x + hx, minZ: z - hz, maxZ: z + hz }, ...extra };
      furniture.push(f); return f;
    },
    /** ask for a spot: the body goes to `at` (a seat, a counter side), facing heading; approach point found later */
    spot(name, verb, at, heading, opts = {}) { seats.push({ name, verb, at, heading, ...opts }); },
  };
}

const overlaps = (a, b, pad = 0) => a.minX < b.maxX + pad && a.maxX > b.minX - pad && a.minZ < b.maxZ + pad && a.maxZ > b.minZ - pad;
/** is a footprint free (inside the region, clear of existing furniture)? */
function fits(kit, region, b, pad = 0.05) {
  if (b.minX < region.x0 - 1e-6 || b.maxX > region.x1 + 1e-6 || b.minZ < region.z0 - 1e-6 || b.maxZ > region.z1 + 1e-6) return false;
  return !kit.furniture.some((f) => overlaps(f.box, b, pad));
}
const footprint = (x, z, heading, sx, sz) => { const q = Math.round(heading / (Math.PI / 2)) & 1; const hx = (q ? sz : sx) / 2, hz = (q ? sx : sz) / 2; return { minX: x - hx, maxX: x + hx, minZ: z - hz, maxZ: z + hz }; };
const fwd = (h) => ({ x: Math.sin(h), z: Math.cos(h) });

// ---------------------------------------------------------------------------------------------------------------
// Templates (local frame: footprint centred on the origin, floor at y = 0, front facing +z).

function templates(kit) {
  kit.template('chair', [
    ['wood', mergeGeometries([box(0.44, 0.05, 0.44, 0, 0.45, 0), box(0.44, 0.45, 0.05, 0, 0.7, -0.2),
      ...[[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([a, b]) => box(0.04, 0.45, 0.04, a * 0.19, 0.225, b * 0.19))])],
  ]);
  kit.template('stool', [['fabric', cyl(0.18, 0.06, 0, 0.68, 0)], ['metal', mergeGeometries([cyl(0.035, 0.68, 0, 0, 0), cyl(0.16, 0.03, 0, 0, 0)])]]);
  kit.template('lamp', [['lamp', mergeGeometries([cyl(0.16, 0.12, 0, -0.12, 0), cyl(0.01, 0.4, 0, 0, 0, 4)])]]);
  kit.template('goods', [['goods', box(1, 1, 1, 0, 0.5, 0)]]);
  kit.template('crate', [['wood', box(1, 1, 1, 0, 0.5, 0)]]);
}

// ---------------------------------------------------------------------------------------------------------------
// Pieces placed by layouts. Each records its footprint (for nav and spot checks) and its geometry.

function counter(kit, x, z, heading, len, depth = 0.6, h = 1.0) {
  const g = mergeGeometries([box(len, h - 0.05, depth, 0, (h - 0.05) / 2, 0)]).rotateY(heading).translate(x, 0, z);
  kit.add('wood', g); kit.add('trim', box(len + 0.06, 0.05, depth + 0.08, 0, h - 0.025, 0).rotateY(heading).translate(x, 0, z));
  return kit.solid('counter', x, z, heading, len, depth, h);
}
function shelf(kit, x, z, heading, len, depth = 0.4, h = 2.0, boards = 4, palette = null) {
  const parts = [box(len, h, 0.03, 0, h / 2, -depth / 2 + 0.015), box(0.03, h, depth, -len / 2, h / 2, 0), box(0.03, h, depth, len / 2, h / 2, 0)];
  const levels = []; for (let i = 0; i < boards; i++) { const y = 0.1 + i * ((h - 0.2) / (boards - 1)); parts.push(box(len, 0.03, depth, 0, y, 0)); levels.push(y + 0.015); }
  kit.add('wood', mergeGeometries(parts).rotateY(heading).translate(x, 0, z));
  // goods: little boxes along each board except the top one
  const f = fwd(heading), side = { x: f.z, z: -f.x };
  for (const y of levels.slice(0, -1)) {
    let u = -len / 2 + 0.06;
    while (u < len / 2 - 0.1 && kit.goods < kit.goodsMax) {
      const gw = 0.1 + kit.rng() * 0.22, gh = 0.12 + kit.rng() * 0.2, gd = depth * (0.55 + kit.rng() * 0.3);
      if (u + gw > len / 2 - 0.04) break;
      if (kit.rng() > 0.12) { const cu = u + gw / 2; kit.put('goods', x + side.x * cu, y, z + side.z * cu, heading, [gw, Math.min(gh, (h - 0.2) / (boards - 1) - 0.04), gd], tint(kit, palette)); kit.goods++; }
      u += gw + 0.02 + kit.rng() * 0.05;
    }
  }
  return kit.solid('shelf', x, z, heading, len, depth, h);
}
function tint(kit, palette) { return palette?.length ? palette[Math.floor(kit.rng() * palette.length)] : null; }
function table(kit, x, z, sx = 0.8, sz = 0.8, round = false) {
  const top = round ? cyl(sx / 2, 0.04, x, 0.72, z, 10) : box(sx, 0.04, sz, x, 0.74, z);
  kit.add('wood', mergeGeometries([top, cyl(0.05, 0.72, x, 0, z, 6), cyl(Math.min(sx, sz) * 0.3, 0.03, x, 0, z, 8)]));
  return kit.solid('table', x, z, 0, sx, sz, 0.76);
}
/** a chair at x,z facing heading; requests a sit spot */
function chair(kit, name, x, z, heading, verb = 'sit') {
  kit.put('chair', x, 0, z, heading);
  const f = kit.solid('chair', x, z, heading, 0.44, 0.44, 0.9, { seat: { x, y: 0.47, z } });
  kit.spot(name, verb, f.seat, heading, { furniture: f });
  return f;
}
function stool(kit, name, x, z, heading, verb = 'sit') {
  kit.put('stool', x, 0, z, heading);
  const f = kit.solid('stool', x, z, heading, 0.36, 0.36, 0.74, { seat: { x, y: 0.74, z } });
  kit.spot(name, verb, f.seat, heading, { furniture: f });
  return f;
}
function bench(kit, x, z, heading, len, slot = 'wood', back = 1.05) {
  const g = mergeGeometries([box(len, 0.45, 0.5, 0, 0.225, 0.02), box(len, back, 0.08, 0, back / 2, -0.23)]).rotateY(heading).translate(x, 0, z);
  kit.add(slot, g);
  return kit.solid('bench', x, z, heading, len, 0.55, back, { seat: { x, y: 0.47, z } });
}
function lights(kit, room, device) {
  const L = INTERIOR.light, out = [];
  const nx = Math.max(1, Math.round((room.ix * 2) / L.every)), nz = Math.max(1, Math.round((room.iz * 2) / L.every));
  const pts = []; for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) pts.push({ x: -room.ix + (i + 0.5) * (2 * room.ix / nx), z: -room.iz + (j + 0.5) * (2 * room.iz / nz) });
  const fixtures = pts.slice(0, L.maxFixtures), y = room.h;
  for (const p of fixtures) kit.put('lamp', p.x, y - 0.4, p.z);
  // real lights: spread over the fixtures (first, last, then the middle ones), up to the device budget
  const n = Math.min(device.lights, fixtures.length), pick = new Set();
  for (let k = 0; k < n; k++) pick.add(n === 1 ? Math.floor(fixtures.length / 2) : Math.round((k * (fixtures.length - 1)) / (n - 1)));
  const range = Math.hypot(room.ix * 2, room.iz * 2, room.h) * 1.2;
  fixtures.forEach((p, i) => {
    let light = null;
    if (pick.has(i)) { light = new THREE.PointLight(L.color, L.intensity, range, L.decay); light.position.set(p.x, y - 0.6, p.z); light.castShadow = false; }
    out.push({ x: p.x, y: y - 0.55, z: p.z, light });
  });
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Layouts. region: where furniture may go {x0,x1,z0,z1} (door zone and stairwell already cut out).

const PI = Math.PI;

/**
 * The toolkit a kind's layout gets as T: layout(kit, region, room, spec, T).
 * - kit: add(slot, geometry) merges a static piece; put(template, x, y, z, heading, scale?, color?) places an instance
 *   of a template (chair, stool, lamp, goods, crate); solid(kind, x, z, heading, sx, sz, top, extra?) records a
 *   furniture footprint (kind is what defaultVerbs() offers verbs for); spot(name, verb, at, heading, opts?) asks for
 *   a named spot; rng() is the room's seeded random.
 * - region {x0, x1, z0, z1}: where furniture may go (door zone and stairwell cut out). room: {w, d, h, ix, iz, door,
 *   windowX}. spec: the buildInterior spec (variant, palette, ...).
 * - T: geometry (box, cyl, merge), pieces (counter, shelf, table, chair, stool, bench: each records its furniture and
 *   chair/stool ask for a sit spot), placement checks (fits, footprint), fwd(heading), tint(kit, palette), PI.
 */
export const TOOLKIT = Object.freeze({ box, cyl, merge: mergeGeometries, counter, shelf, table, chair, stool, bench, fits, footprint, fwd, tint, PI });

// ---------------------------------------------------------------------------------------------------------------
// Shell: walls with openings, floor, ceiling, windows, stairs.

/** One wall along its own axis u in [-len/2, len/2], openings [{u0,u1,y0,y1}] cut out. Returns geometries in wall space. */
function wallPieces(len, h, t, openings) {
  const out = [], ops = [...openings].sort((a, b) => a.u0 - b.u0); let u = -len / 2;
  for (const o of ops) {
    if (o.u0 > u) out.push(box(o.u0 - u, h, t, (u + o.u0) / 2, h / 2, 0));
    if (o.y0 > 0) out.push(box(o.u1 - o.u0, o.y0, t, (o.u0 + o.u1) / 2, o.y0 / 2, 0));
    if (o.y1 < h) out.push(box(o.u1 - o.u0, h - o.y1, t, (o.u0 + o.u1) / 2, (h + o.y1) / 2, 0));
    u = o.u1;
  }
  if (u < len / 2) out.push(box(len / 2 - u, h, t, (u + len / 2) / 2, h / 2, 0));
  return out;
}

function windowsFor(sideLen, door, cfg, count) {
  // evenly spaced window centres along a wall, skipping the door gap
  const n = count ?? Math.max(0, Math.floor(sideLen / cfg.every));
  const out = [];
  for (let i = 0; i < n; i++) {
    const u = -sideLen / 2 + (i + 0.5) * (sideLen / n);
    if (door && Math.abs(u - door.u) < door.w / 2 + cfg.w / 2 + 0.25) continue;
    if (Math.abs(u) > sideLen / 2 - cfg.w / 2 - 0.2) continue;
    out.push(u);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Spots: find each one an approach point on the walkable floor, reachable from the door.

function reachGrid(room, bounds, furniture) {
  const g = INTERIOR.grid, cl = INTERIOR.clearance;
  const nx = Math.ceil((bounds.maxX - bounds.minX) / g) + 1, nz = Math.ceil((bounds.maxZ - bounds.minZ) / g) + 1;
  const free = new Uint8Array(nx * nz);
  const blocked = (x, z) => furniture.some((f) => x > f.box.minX - cl && x < f.box.maxX + cl && z > f.box.minZ - cl && z < f.box.maxZ + cl);
  for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) free[i * nz + j] = blocked(bounds.minX + i * g, bounds.minZ + j * g) ? 0 : 1;
  const cell = (x, z) => { const i = Math.round((x - bounds.minX) / g), j = Math.round((z - bounds.minZ) / g); return i < 0 || j < 0 || i >= nx || j >= nz ? -1 : i * nz + j; };
  const seen = new Uint8Array(nx * nz), start = cell(room.door.inside.x, room.door.inside.z), q = [];
  if (start >= 0 && free[start]) { seen[start] = 1; q.push(start); }
  while (q.length) { const c = q.pop(), i = Math.floor(c / nz), j = c % nz;
    for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const ii = i + a, jj = j + b; if (ii < 0 || jj < 0 || ii >= nx || jj >= nz) continue; const k = ii * nz + jj; if (free[k] && !seen[k]) { seen[k] = 1; q.push(k); } } }
  return { reachable: (x, z) => { const c = cell(x, z); return c >= 0 && !!seen[c] && !blocked(x, z); }, blocked };
}

function resolveSpots(kit, room, bounds) {
  const out = [], grid = reachGrid(room, bounds, kit.furniture);
  const inB = (x, z) => x >= bounds.minX && x <= bounds.maxX && z >= bounds.minZ && z <= bounds.maxZ;
  for (const s of kit.seats) {
    if (s.raised) { out.push({ name: s.name, verb: s.verb, x: s.at.x, y: s.at.y, z: s.at.z, heading: s.heading, raised: true }); continue; }
    let cands;
    if (s.furniture) {
      // step off the seat: toward `from` if given, else front, sides, back
      const b = s.furniture.box, dirs = s.from != null ? [s.from] : [s.heading, s.heading + PI / 2, s.heading - PI / 2, s.heading + PI];
      cands = dirs.map((h) => { const f = fwd(h), ex = Math.abs(f.x) > 0.5 ? (b.maxX - b.minX) / 2 : 0, ez = Math.abs(f.z) > 0.5 ? (b.maxZ - b.minZ) / 2 : 0;
        const cx = Math.abs(f.x) > 0.5 ? (b.minX + b.maxX) / 2 : s.at.x, cz = Math.abs(f.z) > 0.5 ? (b.minZ + b.maxZ) / 2 : s.at.z;
        return { x: cx + f.x * (ex + INTERIOR.clearance + 0.06), z: cz + f.z * (ez + INTERIOR.clearance + 0.06) }; });
    } else cands = [{ x: s.at.x, z: s.at.z }];
    const p = cands.find((c) => inB(c.x, c.z) && grid.reachable(c.x, c.z));
    if (!p) continue; // no room to reach it at this size: the spot is left out
    const spot = { name: s.name, verb: s.verb, x: +p.x.toFixed(3), y: 0, z: +p.z.toFixed(3), heading: s.heading };
    if (s.furniture) spot.seat = { x: s.at.x, y: s.at.y, z: s.at.z };
    out.push(spot);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------

/**
 * Build a room. kind: one of INTERIOR.kinds (or of opts.kinds: { name: { layout, ... } } to use kinds that aren't
 * registered). spec: { w, d, h, floors?, variant?, doorX?, windows?, windowSides?,
 * palette?: [hex] instance tints for goods and crates, style?: tokens kept on group.userData, device?: 'phone'|'desktop' }.
 * materials: { [slot]: THREE.Material, default? }. rng: () => [0,1) or a seed.
 * Returns { group, bounds: [rect], door, spots, lights, furniture, stats }.
 */
export function buildInterior(kind, spec = {}, materials = {}, rng = 1, opts = {}) {
  const kinds = opts.kinds || CONTENT.interiors, K = kinds[kind];
  if (!K) throw new Error(`unknown interior kind: ${kind} (one of ${Object.keys(kinds).join(', ')})`);
  const R = typeof rng === 'function' ? rng : seededRng(rng);
  const C = INTERIOR, t = C.wall;
  const w = Math.max(C.min.w, spec.w ?? 8), d = Math.max(C.min.d, spec.d ?? 10), h = Math.max(C.min.h, spec.h ?? 3.2);
  const device = C.budget[spec.device || (PHONE ? 'phone' : 'desktop')] || C.budget.phone;
  const ix = w / 2 - t, iz = d / 2 - t;
  const doorW = Math.min(C.door.w, w - 1), doorX = Math.max(-ix + doorW / 2 + 0.2, Math.min(ix - doorW / 2 - 0.2, spec.doorX ?? 0));
  const room = { w, d, h, ix, iz, door: null };
  room.door = { x: doorX, y: 0, z: iz, heading: PI, width: doorW, height: Math.min(C.door.h, h - 0.2), inside: { x: doorX, z: iz - 0.6 }, outside: { x: doorX, z: d / 2 + 0.6 } };

  const kit = makeKit(R); kit.goods = 0; kit.goodsMax = C.goodsMax; templates(kit);
  const group = new THREE.Group(); group.name = `interior_${kind}`;
  const fallback = materials.default || new THREE.MeshStandardMaterial({ color: 0x9a9a9a, roughness: 0.85 });
  const mat = (slot) => materials[slot] || (slot === 'lamp' ? lampFallback(materials) : fallback);

  // stairs to the floor above along the right wall, when there is one and it fits
  let stair = null; const S = C.stairs;
  if ((spec.floors ?? 1) > 1) {
    const steps = Math.ceil(h / S.rise), run = steps * S.run;
    if (run < 2 * iz - C.doorClear - 1.0 && w > 4.5) {
      stair = { x0: ix - S.w, x1: ix, z0: -iz, z1: -iz + run };
      const g = []; for (let i = 0; i < steps; i++) g.push(box(S.w, (i + 1) * S.rise, S.run, ix - S.w / 2, (i + 1) * S.rise / 2, stair.z1 - (i + 0.5) * S.run));
      kit.add('wood', mergeGeometries(g));
      kit.solid('stairs', ix - S.w / 2, (stair.z0 + stair.z1) / 2, 0, S.w, run, h, { up: { x: ix - S.w / 2, y: h, z: stair.z0 + 0.3 } });
    }
  }

  // shell: floor, ceiling (holed over the stairwell), four walls
  const floor = new THREE.Mesh(box(w, 0.1, d, 0, -0.05, 0), mat('floor')); floor.name = 'floor'; floor.receiveShadow = true; group.add(floor);
  const ceil = stair ? mergeGeometries([box(w - S.w - t, 0.1, d, -(S.w + t) / 2, h + 0.05, 0), box(S.w + t, 0.1, d / 2 - stair.z1, ix - S.w / 2 + t / 2, h + 0.05, (stair.z1 + d / 2) / 2)]) : box(w, 0.1, d, 0, h + 0.05, 0);
  const ceiling = new THREE.Mesh(ceil, mat('ceiling')); ceiling.name = 'ceiling'; group.add(ceiling);
  const sides = spec.windowSides || K.windowSides || C.windowSides;
  const win = { ...C.window, ...(K.window || {}), top: Math.min(K.window?.top ?? C.window.top, h - 0.3) }, winBlocks = [];
  const wallDefs = {
    front: { len: w, at: [0, d / 2 - t / 2], rot: 0, door: { u: doorX, w: doorW } },
    back: { len: w, at: [0, -d / 2 + t / 2], rot: PI },
    left: { len: d - 2 * t, at: [-w / 2 + t / 2, 0], rot: -PI / 2 },
    right: { len: d - 2 * t, at: [w / 2 - t / 2, 0], rot: PI / 2 },
  };
  for (const [name, def] of Object.entries(wallDefs)) {
    const ops = [];
    if (def.door) ops.push({ u0: def.door.u - def.door.w / 2, u1: def.door.u + def.door.w / 2, y0: 0, y1: room.door.height });
    const winUs = sides.includes(name) ? windowsFor(def.len, def.door, win, name === 'front' ? spec.windows : undefined) : [];
    for (const u of winUs) ops.push({ u0: u - win.w / 2, u1: u + win.w / 2, y0: win.sill, y1: win.top });
    // wall space: u runs along local x; rot turns it into place. For back/left the u axis is mirrored, which is fine.
    const geo = mergeGeometries(wallPieces(def.len, h, t, ops)).rotateY(def.rot).translate(def.at[0], 0, def.at[1]);
    const m = new THREE.Mesh(geo, mat('wall')); m.name = `wall_${name}`; group.add(m);
    for (const u of winUs) {
      const pane = box(win.w, win.top - win.sill, 0.02, u, (win.sill + win.top) / 2, 0).rotateY(def.rot).translate(def.at[0], 0, def.at[1]);
      const sill = box(win.w + 0.1, 0.05, t + 0.1, u, win.sill - 0.025, 0).rotateY(def.rot).translate(def.at[0], 0, def.at[1]);
      winBlocks.push(pane); kit.add('trim', sill);
      // world position of this window's centre (for spots like "stand at the window")
      if (name === 'front' && room.windowX == null) room.windowX = u;
    }
  }
  if (winBlocks.length) { const g = new THREE.Mesh(mergeGeometries(winBlocks), mat('glass')); g.name = 'windows'; group.add(g); }
  // door frame trim
  kit.add('trim', mergeGeometries([box(0.08, room.door.height, t + 0.06, doorX - doorW / 2 - 0.04, room.door.height / 2, d / 2 - t / 2), box(0.08, room.door.height, t + 0.06, doorX + doorW / 2 + 0.04, room.door.height / 2, d / 2 - t / 2), box(doorW + 0.16, 0.08, t + 0.06, doorX, room.door.height + 0.04, d / 2 - t / 2)]));

  // furniture region: inside the walls, minus the door zone at the front and the stairwell
  const region = { x0: -ix, x1: stair ? stair.x0 - 0.1 : ix, z0: -iz, z1: iz - C.doorClear };
  K.layout(kit, region, room, spec, TOOLKIT);
  const lightList = lights(kit, room, device);

  // emit merged statics, then instanced templates
  for (const [slot, geos] of kit.statics) { if (!geos.length) continue; const m = new THREE.Mesh(mergeGeometries(geos), mat(slot)); m.name = `kit_${slot}`; m.castShadow = m.receiveShadow = true; group.add(m); }
  for (const [name, tp] of kit.templates) {
    if (!tp.items.length) continue;
    for (const [slot, geo] of tp.parts) {
      const im = new THREE.InstancedMesh(geo, mat(slot), tp.items.length); im.name = `kit_${name}_${slot}`;
      tp.items.forEach((it, i) => { im.setMatrixAt(i, it.matrix); if (it.color != null) im.setColorAt(i, new THREE.Color(it.color)); });
      if (im.instanceColor) tp.items.forEach((it, i) => { if (it.color == null) im.setColorAt(i, new THREE.Color(0xffffff)); });
      im.instanceMatrix.needsUpdate = true; im.computeBoundingSphere(); im.castShadow = slot !== 'lamp'; im.receiveShadow = true;
      group.add(im);
    }
  }
  for (const l of lightList) if (l.light) group.add(l.light);

  const m = C.walkMargin;
  const bounds = [{ minX: -ix + m, maxX: ix - m, minZ: -iz + m, maxZ: iz - m }];
  const spots = resolveSpots(kit, room, bounds[0]);
  const furniture = kit.furniture.map((f) => ({ kind: f.kind, x: f.x, z: f.z, heading: f.heading, top: f.top, box: f.box, ...(f.seat ? { seat: f.seat } : {}), ...(f.up ? { up: f.up } : {}) }));
  const stats = countStats(group, device);
  group.userData = { kind, variant: spec.variant || null, style: spec.style || null, interior: true };
  const door = { x: room.door.x, y: 0, z: room.door.z, heading: PI, width: doorW, height: room.door.height, inside: { ...room.door.inside }, outside: { ...room.door.outside } };
  const owned = materials.default ? [] : [fallback]; // the plain grey made above for this room alone
  // dispose(): geometries, InstancedMesh buffers, lights, and that grey; the game's materials and the shared lamp stay
  return { group, bounds, door, spots, lights: lightList, furniture, stats, size: { w, d, h }, dispose: () => releaseGroup(group, owned) };
}

let _lamp = null;
function lampFallback(materials) {
  if (materials.default) return materials.default;
  return _lamp ||= new THREE.MeshStandardMaterial({ color: 0xfff0d0, emissive: 0xffd9a0, emissiveIntensity: 1.5 });
}

/** Triangles and draw calls in a built room, against the device budget. */
/**
 * Free what a builder made under group: each geometry once, every InstancedMesh's instance buffers, every light's
 * shadow map, and the materials in `owned` (ones the builder created for this build alone). Other materials are
 * the game's or shared module caches, so they're left alone. Used by the builders' dispose().
 */
export function releaseGroup(group, owned = []) {
  const seen = new Set(), drop = (x) => { if (x && !seen.has(x)) { seen.add(x); x.dispose?.(); } };
  group.traverse((o) => { drop(o.geometry); if (o.isInstancedMesh) drop(o); if (o.isLight) drop(o); });
  for (const m of owned) drop(m);
}

export function countStats(group, device = INTERIOR.budget.phone) {
  let tris = 0, draws = 0, lightsN = 0;
  group.traverse((o) => {
    if (o.isLight) lightsN++;
    if (!o.isMesh) return;
    const g = o.geometry, n = (g.index ? g.index.count : g.attributes.position.count) / 3;
    tris += n * (o.isInstancedMesh ? o.count : 1); draws++;
  });
  return { tris, draws, lights: lightsN, budget: device };
}
