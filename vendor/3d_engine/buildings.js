/**
 * Buildings: a 1920s building from a spec (specs.js, kind 'building'). The game and the studio call the same function.
 *
 *   const b = buildBuilding(spec, materials, seed);
 *   scene.add(b.group);                     // placed by the game: b.group.position / rotation
 *   b.footprint;                            // { w, d, rect: {minX,maxX,minZ,maxZ} } for nav and vehicles (obstacle)
 *   b.door;                                 // { side, bay, x, y, z, heading, width, height, outside, inside }
 *   b.signAnchor;                           // where the sign's text goes: the game draws it (no DOM here)
 *   b.interior;                             // { kind, spec, rotation } for buildInterior(), or null
 *   b.stats;                                // { tris, draws, budget, detail, over, windows }
 *
 * Frame: footprint centred on the origin, ground at y = 0, the front (street) facade on +z, as in interiors.js.
 * Headings follow nav.js: 0 faces +z, PI/2 faces +x. The door's heading faces out of the building.
 *
 * Materials come from the game, keyed by token (BUILDING.slots): the wall token ('brick', 'stone', 'clapboard',
 * 'stucco'), roof, trim, glass, door, awning, awning_stripe, sign, floor_slab. A slot that carries a spec colour (roof,
 * trim, awning, awning_stripe, sign) may be a function (hex) => Material so the game can tint its own. A missing slot
 * becomes a plain colour (cached and shared between buildings).
 *
 * Window openings are real holes with reveals through the wall, panes set back inside them, so a game can show an
 * interior behind them later. Walls and trim merge per material; windows (frames, panes, sills, lintels) and cornice
 * brackets are instanced. If a building goes over the device's triangle budget it drops detail (mullions, brackets,
 * lintels, then frames and sills) until it fits; stats.detail says how far it went.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { PHONE } from './budget.js';
import { seededRng, countStats, releaseGroup } from './interiors.js';
import { BUILDING_LIMITS as LIM, clampToSchema, resolveColor } from './specs.js';

export const BUILDING = {
  wall_t: LIM.wall_t,
  slab: 0.2, // floor slab thickness (m)
  pane_inset: 0.12, // pane distance in from the outer wall face (m)
  door: { h: LIM.door_h, inset: 0.18, transom_min: 0.25 },
  storefront: { kick: 0.55, top_band: 1.0, pier: 0.3, belt: 0.14, sign_pad: 0.12 },
  // window styles: w/h (m; h 0 = fill the floor less top_gap), sill above the floor, mullions (vertical/horizontal),
  // lintel kind, gap between a pair. w_frac: width as a share of the bay instead of w.
  window_styles: {
    sash: { w: 0.95, h: 1.7, sill: 0.85, top_gap: 0.45, mv: 0, mh: 1, lintel: 'flat' },
    arched: { w: 1.0, h: 2.0, sill: 0.8, top_gap: 0.4, mv: 1, mh: 0, lintel: 'arch' },
    paired: { w: 0.7, h: 1.6, sill: 0.85, top_gap: 0.45, mv: 0, mh: 1, lintel: 'flat', pair_gap: 0.3 },
    tall: { w: 0.9, h: 0, sill: 0.6, top_gap: 0.6, mv: 0, mh: 2, lintel: 'keystone' },
    industrial: { w_frac: 0.78, h: 2.1, sill: 0.9, top_gap: 0.4, mv: 3, mh: 2, lintel: 'flat' },
  },
  window_min: { w: 0.4, h: 0.6 },
  frame: { w: 0.06, d: 0.08, bar: 0.035 },
  arch_segments: 6,
  cornice: { h: 0.42, out: 0.28, bracket: { w: 0.16, h: 0.38, d: 0.24 } },
  coping: { h: 0.08, out: 0.06 },
  roof_t: 0.14,
  // sign board without a storefront: height range, gaps to openings, width per character (share of its height)
  sign: { min_h: 0.3, max_h: 0.8, gap: 0.2, lintel: 0.2, margin: 0.3, char_w: 0.7 },
  awning: { drop: 0.75, valance: 0.22, stripe_w: 0.45, margin: 0.15 },
  slots: ['brick', 'stone', 'clapboard', 'stucco', 'roof', 'trim', 'glass', 'door', 'awning', 'awning_stripe', 'sign', 'floor_slab'],
  // plain colours for slots the game doesn't supply (spec colours win for roof, trim, awning, sign)
  colors: { brick: 0x8e4a36, stone: 0xa9a294, clapboard: 0xd9d2c0, stucco: 0xd8c7a3, glass: 0x34454f, door: 0x4a3324, floor_slab: 0x2a2622 },
  pane_tints: [0xffffff, 0xf0e2bd, 0xd5dde0, 0xe9d49a, 0xbfc8cc], // instance tints on panes (lit, curtains), by seed
  budget: { phone: { tris: 8000 }, desktop: { tris: 16000 } },
  detail_levels: 3, // 2 full, 1 no mullions/brackets/lintels, 0 bare panes (no frames, sills, arches or door frame; pairs merge)
};

const V3 = THREE.Vector3;
const SIDES = ['front', 'right', 'back', 'left'];

// ---------------------------------------------------------------------------------------------------------------
// Geometry collection: flat faces per slot, plus whole geometries; everything ends up non-indexed pos/normal/uv.

function makeAcc() {
  const faces = new Map(), geos = new Map();
  const list = (m, k) => m.get(k) || m.set(k, []).get(k);
  return {
    faces, geos,
    /** A convex polygon (points [x,y,z]) facing `want` (winding fixed to match). uv: world metres on the face plane. */
    face(slot, pts, want) {
      const [a, b, c] = pts, n = new V3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).cross(new V3(c[0] - a[0], c[1] - a[1], c[2] - a[2]));
      if (n.dot(new V3(...want)) < 0) pts = [...pts].reverse();
      const W = new V3(...want).normalize(), up = Math.abs(W.y) > 0.9 ? new V3(0, 0, 1) : new V3(0, 1, 0);
      const tu = new V3().crossVectors(up, W).normalize(), tv = new V3().crossVectors(W, tu);
      const L = list(faces, slot);
      for (let i = 1; i < pts.length - 1; i++) for (const p of [pts[0], pts[i], pts[i + 1]]) { const v = new V3(...p); L.push(p[0], p[1], p[2], v.dot(tu), v.dot(tv)); }
    },
    add(slot, geo) { list(geos, slot).push(geo); },
  };
}
const clean = (g) => { const n = g.index ? g.toNonIndexed() : g; for (const k of Object.keys(n.attributes)) if (!['position', 'normal', 'uv'].includes(k)) n.deleteAttribute(k); return n; };
function facesGeo(arr) {
  const n = arr.length / 5, pos = new Float32Array(n * 3), uv = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) { pos.set(arr.slice(i * 5, i * 5 + 3), i * 3); uv.set(arr.slice(i * 5 + 3, i * 5 + 5), i * 2); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.computeVertexNormals();
  return g;
}
function slotGeometries(acc) {
  const out = new Map();
  for (const slot of new Set([...acc.faces.keys(), ...acc.geos.keys()])) {
    const parts = [...(acc.geos.get(slot) || []).map(clean)]; const f = acc.faces.get(slot); if (f?.length) parts.push(facesGeo(f));
    if (parts.length) out.set(slot, parts.length === 1 ? parts[0] : mergeGeometries(parts));
  }
  return out;
}
const box = (sx, sy, sz, x, y, z) => new THREE.BoxGeometry(sx, sy, sz).translate(x, y, z);

// ---------------------------------------------------------------------------------------------------------------
// Sides. Each wall has an outer-face origin o (ground level, middle), outward normal n and tangent t (left to right as
// seen from outside). Wall-local (u, y, k): along t, up, along n (0 = outer face, -T = inner face).

function sideFrames(w, d, T) {
  const mk = (name, o, n, L, caps) => { const t = [n[2], 0, -n[0]]; return { name, o, n, t, L, caps, heading: Math.atan2(n[0], n[2]) }; };
  return {
    front: mk('front', [0, 0, d / 2], [0, 0, 1], w, true),
    back: mk('back', [0, 0, -d / 2], [0, 0, -1], w, true),
    right: mk('right', [w / 2, 0, 0], [1, 0, 0], d - 2 * T, false),
    left: mk('left', [-w / 2, 0, 0], [-1, 0, 0], d - 2 * T, false),
  };
}
const P = (s, u, y, k) => [s.o[0] + s.t[0] * u + s.n[0] * k, y, s.o[2] + s.t[2] * u + s.n[2] * k];
const neg = (v) => v.map((x) => -x);

/** Wall with rectangular openings [{u0,u1,y0,y1}] cut through, faces on both sides, reveals around every opening. */
function wall(acc, slot, s, H, T, openings) {
  const L = s.L, ops = openings.map((o) => ({ ...o, u0: Math.max(-L / 2 + 0.05, o.u0), u1: Math.min(L / 2 - 0.05, o.u1), y0: Math.max(0, o.y0), y1: Math.min(H - 0.05, o.y1) })).filter((o) => o.u1 > o.u0 && o.y1 > o.y0);
  // horizontal bands between opening edges; in each, the solid u-intervals; merge equal intervals up the wall
  const ys = [...new Set([0, H, ...ops.flatMap((o) => [o.y0, o.y1])])].sort((a, b) => a - b);
  const rects = [], open = new Map();
  for (let i = 0; i < ys.length - 1; i++) {
    const ya = ys[i], yb = ys[i + 1], cut = ops.filter((o) => o.y0 <= ya + 1e-9 && o.y1 >= yb - 1e-9).sort((a, b) => a.u0 - b.u0);
    const solid = []; let u = -L / 2;
    for (const o of cut) { if (o.u0 > u + 1e-9) solid.push([u, o.u0]); u = Math.max(u, o.u1); }
    if (u < L / 2 - 1e-9) solid.push([u, L / 2]);
    const next = new Map();
    for (const [u0, u1] of solid) { const key = `${u0.toFixed(4)}:${u1.toFixed(4)}`, r = open.get(key); if (r && Math.abs(r.y1 - ya) < 1e-9) { r.y1 = yb; next.set(key, r); } else { const nr = { u0, u1, y0: ya, y1: yb }; rects.push(nr); next.set(key, nr); } }
    open.clear(); for (const [k, v] of next) open.set(k, v);
  }
  for (const r of rects) {
    acc.face(slot, [P(s, r.u0, r.y0, 0), P(s, r.u1, r.y0, 0), P(s, r.u1, r.y1, 0), P(s, r.u0, r.y1, 0)], s.n);
    acc.face(slot, [P(s, r.u0, r.y0, -T), P(s, r.u1, r.y0, -T), P(s, r.u1, r.y1, -T), P(s, r.u0, r.y1, -T)], neg(s.n));
  }
  for (const o of ops) {
    const q = (a, b, c, d, want) => acc.face(slot, [a, b, c, d], want);
    if (o.y0 > 1e-6) q(P(s, o.u0, o.y0, 0), P(s, o.u1, o.y0, 0), P(s, o.u1, o.y0, -T), P(s, o.u0, o.y0, -T), [0, 1, 0]);
    q(P(s, o.u0, o.y1, 0), P(s, o.u1, o.y1, 0), P(s, o.u1, o.y1, -T), P(s, o.u0, o.y1, -T), [0, -1, 0]);
    q(P(s, o.u0, o.y0, 0), P(s, o.u0, o.y1, 0), P(s, o.u0, o.y1, -T), P(s, o.u0, o.y0, -T), s.t);
    q(P(s, o.u1, o.y0, 0), P(s, o.u1, o.y1, 0), P(s, o.u1, o.y1, -T), P(s, o.u1, o.y0, -T), neg(s.t));
  }
  if (s.caps) for (const e of [-1, 1]) acc.face(slot, [P(s, e * L / 2, 0, 0), P(s, e * L / 2, H, 0), P(s, e * L / 2, H, -T), P(s, e * L / 2, 0, -T)], s.t.map((x) => x * e));
  acc.face(slot, [P(s, -L / 2, H, 0), P(s, L / 2, H, 0), P(s, L / 2, H, -T), P(s, -L / 2, H, -T)], [0, 1, 0]);
}

// ---------------------------------------------------------------------------------------------------------------
// Window templates (local: opening centred on x = 0, y = 0 at the sill line, z = 0 the outer wall face, +z outwards).

function windowTemplate(style, w, h, T, detail) {
  const F = BUILDING.frame, inset = BUILDING.pane_inset, parts = { glass: [], trim: [], wall: [] };
  parts.glass.push(new THREE.PlaneGeometry(w, h).translate(0, h / 2, -inset));
  if (detail >= 1) {
    parts.trim.push(box(w + 0.16, 0.06, 0.16, 0, -0.03, 0.05)); // sill
    const fz = -inset + F.d / 2 - 0.01;
    parts.trim.push(box(F.w, h, F.d, -w / 2 + F.w / 2, h / 2, fz), box(F.w, h, F.d, w / 2 - F.w / 2, h / 2, fz), box(w, F.w, F.d, 0, h - F.w / 2, fz), box(w, F.w, F.d, 0, F.w / 2, fz));
  }
  let archTop = null;
  if (style.lintel === 'arch' && detail >= 1) {
    // spandrels: wall filling the corners above the spring line, so the opening reads as an arch
    const r = w / 2, spring = h - r, k = BUILDING.arch_segments, sp = makeAcc();
    archTop = spring;
    const arc = Array.from({ length: k + 1 }, (_, i) => { const a = (Math.PI * i) / k; return [r * Math.cos(a), spring + r * Math.sin(a)]; }); // right to left
    const half = k / 2;
    for (const [corner, seg] of [[[r, h], arc.slice(0, half + 1)], [[-r, h], arc.slice(half)]]) {
      for (let i = 0; i < seg.length - 1; i++) {
        const a = seg[i], b = seg[i + 1];
        sp.face('wall', [[corner[0], corner[1], 0], [a[0], a[1], 0], [b[0], b[1], 0]], [0, 0, 1]);
        sp.face('wall', [[corner[0], corner[1], -T], [a[0], a[1], -T], [b[0], b[1], -T]], [0, 0, -1]);
        const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        sp.face('wall', [[a[0], a[1], 0], [b[0], b[1], 0], [b[0], b[1], -T], [a[0], a[1], -T]], [-mid[0], spring - mid[1], 0]);
      }
    }
    parts.wall.push(facesGeo(sp.faces.get('wall')));
    if (detail >= 2) for (let i = 0; i < k; i++) { // a trim ring around the arch on the wall face
      const a = arc[i], b = arc[i + 1], len = Math.hypot(b[0] - a[0], b[1] - a[1]) + 0.04, ang = Math.atan2(b[1] - a[1], b[0] - a[0]), m = (Math.PI * (i + 0.5)) / k;
      parts.trim.push(new THREE.BoxGeometry(len, 0.12, 0.05).rotateZ(ang).translate(Math.cos(m) * (r + 0.06), spring + Math.sin(m) * (r + 0.06), 0.025));
    }
  }
  if (detail >= 2) {
    const zb = -inset + 0.01, top = archTop ?? h;
    for (let i = 1; i <= style.mv; i++) parts.trim.push(box(F.bar, top, 0.04, -w / 2 + (i * w) / (style.mv + 1), top / 2, zb));
    for (let j = 1; j <= style.mh; j++) parts.trim.push(box(w, F.bar, 0.04, 0, (j * top) / (style.mh + 1), zb));
    if (style.lintel === 'flat') parts.trim.push(box(w + 0.24, 0.18, 0.06, 0, h + 0.09, 0.03));
    if (style.lintel === 'keystone') parts.trim.push(box(w + 0.2, 0.16, 0.05, 0, h + 0.08, 0.025), box(0.22, 0.3, 0.09, 0, h + 0.12, 0.045));
  }
  return Object.entries(parts).filter(([, g]) => g.length).map(([slot, g]) => [slot, g.length === 1 ? clean(g[0]) : mergeGeometries(g.map(clean))]);
}

// ---------------------------------------------------------------------------------------------------------------
// Roofs.

/** Pitched roof (gable or hip) as a closed shell: top surfaces, the same offset down for the underside, edge faces. */
function pitchedRoof(acc, s, w, d, H) {
  const R = s.roof, o = R.overhang, th = BUILDING.roof_t, tp = Math.tan((R.pitch * Math.PI) / 180);
  const alongZ = R.ridge === 'along';
  // a: along the ridge, b: across it. map (a, b, y) -> [x, y, z]
  const A = (alongZ ? d : w) / 2 + o, Bh = (alongZ ? w : d) / 2 + o, Bw = (alongZ ? w : d) / 2;
  const at = (a, b, y) => (alongZ ? [b, y, a] : [a, y, b]);
  const ye = H - o * tp, yr = H + Bw * tp; // eave line (at the overhang) and ridge
  const r = R.shape === 'hip' ? Math.max(0, A - Bh) : A; // ridge half-length
  const top = []; // polygons in (a, b, y) with their outward direction in the same coords
  if (R.shape === 'gable') {
    top.push([[[-A, -Bh, ye], [A, -Bh, ye], [A, 0, yr], [-A, 0, yr]], [0, -1, 1]]);
    top.push([[[-A, Bh, ye], [A, Bh, ye], [A, 0, yr], [-A, 0, yr]], [0, 1, 1]]);
  } else {
    top.push([[[-A, -Bh, ye], [A, -Bh, ye], [r, 0, yr], [-r, 0, yr]], [0, -1, 1]]);
    top.push([[[-A, Bh, ye], [A, Bh, ye], [r, 0, yr], [-r, 0, yr]], [0, 1, 1]]);
    top.push([[[A, -Bh, ye], [A, Bh, ye], [r, 0, yr]], [1, 0, 1]]);
    top.push([[[-A, -Bh, ye], [-A, Bh, ye], [-r, 0, yr]], [-1, 0, 1]]);
  }
  const W = (v) => (alongZ ? [v[1], v[2], v[0]] : [v[0], v[2], v[1]]); // direction (a,b,y) -> (x,y,z)
  for (const [poly, dir] of top) {
    acc.face('roof', poly.map((p) => at(...p)), W(dir));
    acc.face('roof', poly.map((p) => at(p[0], p[1], p[2] - th)), W([-dir[0], -dir[1], -dir[2]]));
  }
  // edges: eave fascias along each lower edge, rakes on gable ends
  const fascia = (p, q, dir) => acc.face('trim', [at(...p), at(...q), at(q[0], q[1], q[2] - th), at(p[0], p[1], p[2] - th)], W(dir));
  fascia([-A, -Bh, ye], [A, -Bh, ye], [0, -1, 0]); fascia([-A, Bh, ye], [A, Bh, ye], [0, 1, 0]);
  if (R.shape === 'hip') { fascia([A, -Bh, ye], [A, Bh, ye], [1, 0, 0]); fascia([-A, -Bh, ye], [-A, Bh, ye], [-1, 0, 0]); }
  else for (const e of [-1, 1]) for (const sb of [-1, 1]) fascia([e * A, sb * Bh, ye], [e * A, 0, yr], [e, 0, 0]);
  // gable end walls: triangles above the wall top on the two ends, both faces
  if (R.shape === 'gable') {
    const T = BUILDING.wall_t, Ae = (alongZ ? d : w) / 2;
    for (const e of [-1, 1]) for (const [k, dirSign] of [[0, 1], [-T, -1]]) {
      const a = e * (Ae + k);
      acc.face(s.wall, [at(a, -Bw, H), at(a, Bw, H), at(a, 0, yr)], W([e * dirSign, 0, 0]));
    }
  }
  return { ridge: yr, eave: ye };
}

// ---------------------------------------------------------------------------------------------------------------

const _mats = new Map();
function plain(slot, hex) {
  const key = `${slot}:${hex}`; if (_mats.has(key)) return _mats.get(key);
  const glass = slot === 'glass';
  const m = new THREE.MeshStandardMaterial({ color: hex, roughness: glass ? 0.25 : 0.85, metalness: glass ? 0.2 : 0, side: glass ? THREE.DoubleSide : THREE.FrontSide });
  m.name = `building_${key}`; _mats.set(key, m); return m;
}
function materialFor(materials, slot, hex) {
  const m = materials[slot];
  if (typeof m === 'function') return m(hex);
  if (m?.isMaterial) return m;
  if (materials.default?.isMaterial) return materials.default;
  return plain(slot, hex ?? BUILDING.colors[slot] ?? 0x9a9a9a);
}

/** Bays on a side: count and centres (u). Door sides with no window bays get one virtual bay for the door. */
function baysOf(s, f, side, L) {
  const n = side === 'front' ? f.bays : side === 'back' ? (f.back_windows ? f.bays : 0) : f.side_bays;
  const windows = n > 0, count = Math.max(n, f.door_side === side ? 1 : 0);
  return { windows, count, w: count ? L / count : L, at: (i) => -L / 2 + (i + 0.5) * (L / count) };
}

function windowSize(style, bayW, floorH) {
  const st = BUILDING.window_styles[style], pad = LIM.bay_pad;
  let w = st.w_frac ? bayW * st.w_frac : st.w;
  if (st.pair_gap) w = Math.min(w, (bayW - pad - st.pair_gap) / 2); else w = Math.min(w, bayW - pad);
  const room = floorH - st.sill - st.top_gap, h = st.h ? Math.min(st.h, room) : room;
  return { w, h, sill: st.sill, pair: st.pair_gap ? [-(w + st.pair_gap) / 2, (w + st.pair_gap) / 2] : [0] };
}

function generate(spec, materials, seed, detail, device) {
  const s = spec, f = s.facade, T = BUILDING.wall_t, SF = BUILDING.storefront, rng = seededRng(seed);
  const w = s.footprint.w, d = s.footprint.d, gh = s.ground_height, fh = s.floor_height;
  const H = gh + (s.floors - 1) * fh;
  const floorBase = (i) => (i === 0 ? 0 : gh + (i - 1) * fh), floorH = (i) => (i === 0 ? gh : fh);
  const sides = sideFrames(w, d, T), acc = makeAcc(), wallSlot = s.wall;
  const style = BUILDING.window_styles[f.window_style];
  const templates = new Map(); // key -> { parts, items: [{ matrix, color }] }
  const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), UP = new V3(0, 1, 0);
  const place = (key, make, side, u, y, color = null) => {
    if (!templates.has(key)) templates.set(key, { parts: make(), items: [] });
    const p = P(side, u, y, 0); Q.setFromAxisAngle(UP, side.heading); M.compose(new V3(...p), Q, new V3(1, 1, 1));
    templates.get(key).items.push({ matrix: M.clone(), color });
  };
  const tint = () => BUILDING.pane_tints[Math.floor(rng() * BUILDING.pane_tints.length)];

  // door
  const ds = sides[f.door_side], db = baysOf(s, f, f.door_side, ds.L), doorBay = Math.min(f.door_bay, db.count) - 1;
  const doorU = db.at(doorBay), doorW = Math.min(f.door_width, db.w - LIM.bay_pad);
  const displayTop = gh - SF.top_band, storefront = f.storefront && gh >= LIM.storefront_min_ground;
  const doorOpenTop = storefront && f.door_side === 'front' ? displayTop : Math.min(BUILDING.door.h, gh - 0.4);
  const leafH = Math.min(BUILDING.door.h, doorOpenTop);

  let windowsN = 0;
  for (const name of SIDES) {
    const sd = sides[name], bays = baysOf(s, f, name, sd.L), ops = [];
    for (let fl = 0; fl < s.floors; fl++) {
      const y0 = floorBase(fl), fH = floorH(fl);
      if (fl === 0 && name === 'front' && storefront) {
        // display windows in every bay but the door's
        const dw = bays.w - SF.pier;
        for (let i = 0; i < bays.count; i++) {
          if (f.door_side === 'front' && i === doorBay) continue;
          const u = bays.at(i), hh = displayTop - SF.kick;
          ops.push({ u0: u - dw / 2, u1: u + dw / 2, y0: SF.kick, y1: displayTop });
          place(`display:${dw.toFixed(3)}:${hh.toFixed(3)}`, () => windowTemplate({ mv: 2, mh: 0, lintel: 'none' }, dw, hh, T, Math.min(detail, 2)), sd, u, SF.kick, tint());
          windowsN++;
        }
        continue;
      }
      if (!bays.windows) continue;
      let ws = windowSize(f.window_style, bays.w, fH);
      if (detail === 0 && ws.pair.length > 1) ws = { ...ws, w: ws.w * 2 + BUILDING.window_styles[f.window_style].pair_gap, pair: [0] }; // lowest detail: a pair becomes one opening
      if (ws.w < BUILDING.window_min.w || ws.h < BUILDING.window_min.h) continue;
      for (let i = 0; i < bays.count; i++) {
        if (fl === 0 && f.door_side === name && i === doorBay) continue;
        for (const du of ws.pair) {
          const u = bays.at(i) + du;
          ops.push({ u0: u - ws.w / 2, u1: u + ws.w / 2, y0: y0 + ws.sill, y1: y0 + ws.sill + ws.h });
          place(`${f.window_style}:${ws.w.toFixed(3)}:${ws.h.toFixed(3)}`, () => windowTemplate(style, ws.w, ws.h, T, detail), sd, u, y0 + ws.sill, tint());
          windowsN++;
        }
      }
    }
    if (name === f.door_side) ops.push({ u0: doorU - doorW / 2, u1: doorU + doorW / 2, y0: 0, y1: doorOpenTop });
    wall(acc, wallSlot, sd, H, T, ops);
  }

  // door leaf, transom, frame
  const doorIn = BUILDING.door.inset;
  const leaf = new THREE.BoxGeometry(doorW, leafH, 0.06).translate(0, leafH / 2, -doorIn);
  const dq = new THREE.Matrix4().compose(new V3(...P(ds, doorU, 0, 0)), new THREE.Quaternion().setFromAxisAngle(UP, ds.heading), new V3(1, 1, 1));
  acc.add('door', leaf.applyMatrix4(dq));
  if (doorOpenTop - leafH > BUILDING.door.transom_min) acc.add('glass', new THREE.PlaneGeometry(doorW, doorOpenTop - leafH).translate(0, (leafH + doorOpenTop) / 2, -BUILDING.pane_inset).applyMatrix4(dq));
  if (detail >= 1) acc.add('trim', mergeGeometries([box(0.1, doorOpenTop + 0.1, 0.08, -doorW / 2 - 0.05, (doorOpenTop + 0.1) / 2, 0.04), box(0.1, doorOpenTop + 0.1, 0.08, doorW / 2 + 0.05, (doorOpenTop + 0.1) / 2, 0.04), box(doorW + 0.2, 0.1, 0.08, 0, doorOpenTop + 0.05, 0.04)].map(clean)).applyMatrix4(dq));

  // floor slabs (ground floor and each upper floor), so the openings show floors, not a hollow box
  for (let fl = 0; fl < s.floors; fl++) acc.add('floor_slab', box(w - 2 * T, BUILDING.slab, d - 2 * T, 0, floorBase(fl) - (fl === 0 ? BUILDING.slab / 2 - 0.02 : BUILDING.slab / 2), 0));

  // storefront belt course and the sign board
  const front = sides.front;
  const frontAt = (u, y, k, sx, sy, sz) => box(sx, sy, sz, 0, 0, 0).applyMatrix4(new THREE.Matrix4().compose(new V3(...P(front, u, y, k)), new THREE.Quaternion().setFromAxisAngle(UP, front.heading), new V3(1, 1, 1)));
  if (storefront) acc.add('trim', frontAt(0, gh - SF.belt / 2, 0.05, w + 0.04, SF.belt, 0.1));
  let signAnchor;
  const signText = (f.sign.text || '').trim();
  if (storefront) {
    const y0 = displayTop + SF.sign_pad, y1 = gh - SF.belt - SF.sign_pad, sw = w - 0.6;
    signAnchor = { side: 'front', u: 0, y: (y0 + y1) / 2, w: sw, h: y1 - y0, k: 0.07 };
  } else {
    // a frieze board on the door's side, in the band above the ground-floor openings and below the next floor's sills
    const SG = BUILDING.sign, gw = db.windows ? windowSize(f.window_style, db.w, gh) : null;
    const y0 = Math.max(doorOpenTop, gw ? gw.sill + gw.h + SG.lintel : 0) + SG.gap;
    const top = s.floors > 1 ? gh + windowSize(f.window_style, db.w, fh).sill - SG.gap : H - BUILDING.cornice.h - SG.gap;
    const sh = Math.max(SG.min_h, Math.min(SG.max_h, top - y0)), sw = Math.min(ds.L - 2 * SG.margin, Math.max(doorW + 0.8, signText.length * sh * SG.char_w));
    const u = Math.max(-ds.L / 2 + sw / 2 + SG.margin, Math.min(ds.L / 2 - sw / 2 - SG.margin, doorU));
    signAnchor = { side: f.door_side, u, y: y0 + sh / 2, w: sw, h: sh, k: 0.07 };
  }
  const sSide = sides[signAnchor.side];
  if (signText) {
    const g = box(signAnchor.w, signAnchor.h, 0.1, 0, 0, 0).applyMatrix4(new THREE.Matrix4().compose(new V3(...P(sSide, signAnchor.u, signAnchor.y, 0.05)), new THREE.Quaternion().setFromAxisAngle(UP, sSide.heading), new V3(1, 1, 1)));
    acc.add('sign', g);
  }
  const sp = P(sSide, signAnchor.u, signAnchor.y, 0.105);
  signAnchor = { side: signAnchor.side, x: sp[0], y: sp[1], z: sp[2], normal: { x: sSide.n[0], y: 0, z: sSide.n[2] }, heading: sSide.heading, w: signAnchor.w, h: signAnchor.h, text: signText, color: resolveColor(f.sign.color), board: resolveColor(f.sign.board), shown: !!signText };

  // awning: over the display windows, or over the door when there is no storefront
  if (f.awning.on) {
    const A = BUILDING.awning, aw = storefront ? { side: front, u: 0, w: w - 2 * A.margin, y: displayTop + 0.05 } : { side: ds, u: doorU, w: Math.min(db.w - 0.1, doorW + 0.8), y: doorOpenTop + 0.12 };
    if (!storefront && signText && signAnchor.side === f.door_side) aw.y = Math.min(aw.y, signAnchor.y - signAnchor.h / 2 - 0.05);
    awning(acc, aw.side, aw.u, aw.w, aw.y, f.awning.depth, f.awning.color === f.awning.stripe);
  }

  // roof and cornice
  let roofTop = H;
  if (s.roof.shape === 'flat') {
    acc.add('roof', box(w - 2 * T, 0.1, d - 2 * T, 0, H - 0.05, 0));
    const p = s.roof.parapet, C = BUILDING.coping;
    if (p > 0) for (const sd of SIDES.map((n) => sides[n])) { // parapet walls: a thin wall ring above the roof
      const len = sd.L; const g = box(len, p, T, 0, 0, 0).applyMatrix4(new THREE.Matrix4().compose(new V3(...P(sd, 0, H + p / 2, -T / 2)), new THREE.Quaternion().setFromAxisAngle(UP, sd.heading), new V3(1, 1, 1)));
      acc.add(wallSlot, g);
    }
    for (const sd of SIDES.map((n) => sides[n])) {
      const len = sd.caps ? sd.L + 2 * C.out : sd.L; const g = box(len, C.h, T + 2 * C.out, 0, 0, 0).applyMatrix4(new THREE.Matrix4().compose(new V3(...P(sd, 0, H + p + C.h / 2, -T / 2)), new THREE.Quaternion().setFromAxisAngle(UP, sd.heading), new V3(1, 1, 1)));
      acc.add('trim', g);
    }
    roofTop = H + p + C.h;
  } else roofTop = pitchedRoof(acc, s, w, d, H).ridge;

  if (f.cornice !== 'none') {
    const C = BUILDING.cornice, cy = H - C.h / 2 - (s.roof.shape === 'flat' ? 0.05 : s.roof.overhang > 0 ? 0.12 : 0);
    for (const sd of SIDES.map((n) => sides[n])) {
      const len = sd.caps ? sd.L + 2 * C.out : sd.L + 2 * T;
      acc.add('trim', box(len, C.h, C.out, 0, 0, 0).applyMatrix4(new THREE.Matrix4().compose(new V3(...P(sd, 0, cy, C.out / 2)), new THREE.Quaternion().setFromAxisAngle(UP, sd.heading), new V3(1, 1, 1))));
    }
    if (f.cornice === 'bracketed' && detail >= 2) {
      const Bk = C.bracket, bays = baysOf(s, f, 'front', front.L), n = Math.max(1, bays.count);
      for (let i = 0; i <= n; i++) {
        const u = Math.max(-w / 2 + Bk.w, Math.min(w / 2 - Bk.w, -w / 2 + (i * w) / n));
        place('bracket', () => [['trim', clean(box(Bk.w, Bk.h, Bk.d, 0, -Bk.h / 2, Bk.d / 2))]], front, u, cy - C.h / 2);
      }
    }
  }

  // emit: merged statics per slot, then instanced templates
  const group = new THREE.Group(); group.name = `building_${s.id}`;
  const colorOf = { roof: resolveColor(s.roof.color), trim: resolveColor(s.trim), awning: resolveColor(f.awning.color), awning_stripe: resolveColor(f.awning.stripe), sign: resolveColor(f.sign.board) };
  const mat = (slot) => (slot === 'wall' || slot === wallSlot ? materialFor(materials, wallSlot, BUILDING.colors[wallSlot]) : materialFor(materials, slot, colorOf[slot]));
  for (const [slot, geo] of slotGeometries(acc)) {
    const m = new THREE.Mesh(geo, mat(slot)); m.name = slot === wallSlot ? 'walls' : `b_${slot}`; m.castShadow = m.receiveShadow = true; group.add(m);
  }
  for (const [key, tp] of templates) {
    for (const [slot, geo] of tp.parts) {
      const im = new THREE.InstancedMesh(geo, mat(slot), tp.items.length); im.name = `b_${key.split(':')[0]}_${slot}`;
      tp.items.forEach((it, i) => { im.setMatrixAt(i, it.matrix); if (slot === 'glass' && it.color != null) im.setColorAt(i, new THREE.Color(it.color)); });
      im.instanceMatrix.needsUpdate = true; im.computeBoundingSphere(); im.castShadow = slot !== 'glass'; im.receiveShadow = true;
      group.add(im);
    }
  }

  const dp = P(ds, doorU, 0, 0), out = P(ds, doorU, 0, 0.6), inn = P(ds, doorU, 0, -T - 0.6);
  const door = { side: f.door_side, bay: doorBay + 1, x: dp[0], y: 0, z: dp[2], heading: ds.heading, width: doorW, height: leafH, outside: { x: out[0], z: out[2] }, inside: { x: inn[0], z: inn[2] } };
  const stats = countStats(group, device);
  return { group, door, signAnchor, H, roofTop, windows: windowsN, stats };
}

/** A sloped awning: strips across its width (alternating awning / awning_stripe), a hanging valance at the front. */
function awning(acc, side, u0, width, y, depth, plain_) {
  const A = BUILDING.awning, n = plain_ ? 1 : Math.max(1, Math.round(width / A.stripe_w)), sw = width / n, yo = y - A.drop, vb = yo - A.valance;
  for (let i = 0; i < n; i++) {
    const slot = plain_ || i % 2 === 0 ? 'awning' : 'awning_stripe', a = u0 - width / 2 + i * sw, b = a + sw;
    acc.face(slot, [P(side, a, y, 0.02), P(side, b, y, 0.02), P(side, b, yo, depth), P(side, a, yo, depth)], [side.n[0] * A.drop, depth, side.n[2] * A.drop]);
    acc.face(slot, [P(side, a, y - 0.02, 0.02), P(side, b, y - 0.02, 0.02), P(side, b, yo - 0.02, depth), P(side, a, yo - 0.02, depth)], [-side.n[0] * A.drop, -depth, -side.n[2] * A.drop]);
    acc.face(slot, [P(side, a, yo, depth), P(side, b, yo, depth), P(side, b, vb, depth), P(side, a, vb, depth)], side.n);
    acc.face(slot, [P(side, a, yo, depth - 0.01), P(side, b, yo, depth - 0.01), P(side, b, vb, depth - 0.01), P(side, a, vb, depth - 0.01)], neg(side.n));
  }
  for (const e of [-1, 1]) { const uu = u0 + e * width / 2; acc.face('awning', [P(side, uu, y, 0.02), P(side, uu, yo, depth), P(side, uu, vb, depth)], side.t.map((x) => x * e)); }
}

/**
 * Build a building. spec: a 'building' spec (missing fields take defaults; out-of-range values are clamped: check
 * validate(spec) for what was wrong). materials: { [token]: Material | (hex) => Material, default? }.
 * rng: a seed number, or a function returning [0, 1) (its first draw becomes the seed); default spec.seed.
 * opts.device: 'phone' | 'desktop' (budget); default from the screen.
 */
export function buildBuilding(spec, materials = {}, rng = null, opts = {}) {
  const s = clampToSchema({ ...spec, kind: 'building' });
  const seed = typeof rng === 'function' ? Math.floor(rng() * 4294967296) : rng ?? s.seed;
  const devName = opts.device || (PHONE ? 'phone' : 'desktop'), device = BUILDING.budget[devName] || BUILDING.budget.phone;
  let detail = BUILDING.detail_levels - 1, g;
  for (;;) {
    g = generate(s, materials, seed, detail, device);
    if (g.stats.tris <= device.tris || detail === 0) break;
    releaseGeometries(g.group); detail--;
  }
  const { w, d } = s.footprint, T = BUILDING.wall_t;
  const footprint = { w, d, height: g.roofTop, rect: { minX: -w / 2, maxX: w / 2, minZ: -d / 2, maxZ: d / 2 } };
  const stats = { tris: g.stats.tris, draws: g.stats.draws, budget: device.tris, device: devName, detail, over: g.stats.tris > device.tris, windows: g.windows };
  g.group.userData = { building: true, id: s.id, kind: 'building', interior: s.interior.kind };
  // dispose(): geometries and InstancedMesh buffers; materials are the game's or the shared plain cache
  return { group: g.group, footprint, door: g.door, signAnchor: g.signAnchor, interior: interiorLink(s, g.door, T), stats, spec: s, dispose: () => releaseGroup(g.group) };
}

function releaseGeometries(group) { group.traverse((o) => o.geometry?.dispose?.()); }

/**
 * The interior behind the door, ready for buildInterior(kind, spec, materials, seed): a ground-floor room the size of
 * the building inside its walls, the entrance lined up with the door. Interiors put their entrance on +z, so
 * `rotation` (about y) turns the room to face the door's side; add the group at the building's origin.
 */
export function interiorLink(s, door, T = BUILDING.wall_t) {
  if (s.interior.kind === 'none') return null;
  const side = door.side, across = side === 'front' || side === 'back';
  const rot = { front: 0, right: Math.PI / 2, back: Math.PI, left: -Math.PI / 2 }[side];
  const doorX = { front: door.x, back: -door.x, right: -door.z, left: door.z }[side];
  const shrink = 2 * T; // the room's own walls sit inside the building's
  return {
    kind: s.interior.kind, rotation: rot,
    spec: { w: (across ? s.footprint.w : s.footprint.d) - shrink, d: (across ? s.footprint.d : s.footprint.w) - shrink, h: s.ground_height - BUILDING.slab, floors: s.floors > 1 ? 2 : 1, doorX, ...(s.interior.variant !== 'none' ? { variant: s.interior.variant } : {}) },
  };
}
