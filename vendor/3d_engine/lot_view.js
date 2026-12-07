// three.js meshes for a lot: lawn, floors, walls with real openings (inside/outside finishes, baseboards, plinth,
// casings), doors and windows, stairs, upstairs slabs and railings, roofs, fences and planting. Wall modes:
// 'up' | 'cutaway' (walls between the camera and a room drop to skirting height) | 'down' (every wall at skirting).
// A level's walls are merged per material; a wall is lowered by clamping its vertices' heights, eased over time, the
// way world_builder web/room_cut.js (commit a5d559c) lowers a room's walls: nothing is rebuilt and vertices are only
// touched while a wall is moving. Which walls drop comes from src/lot_cutaway.js (ported from world_builder walls.js).
// Wall geometry follows src/interiors.js wallPieces() and src/buildings.js wall(): solid
// columns beside openings, a piece below the sill and above the head, real reveals, merged per material.
//
// createLotView(lot, { materials, device }) -> { group, setWalls(mode), setLevel(n), update(camera, dt), rebuild(lot),
//   pickWall(raycaster), showRoof(bool|null), dispose(), get lot, get mode, get level }
import * as THREE from 'three';
import { LOT } from './lot_config.js';
import { wallDir, wallLen, openingSpec, openingSpan, unitMap, tileKey } from './lot_geom.js';
import { wallSides, regions } from './lot_rooms.js';
import { roofPlan } from './lot_roof.js';
import { stairsRect } from './lot_model.js';
import { WALLS, lotWallCuts, wallTargets, easeTo } from './lot_cutaway.js';

export const VIEW = {
  baseboard: { h: 0.09, d: 0.014 },
  plinth: { h: 0.3, d: 0.02 },
  casing: { w: 0.07, d: 0.016 },
  frame: { w: 0.055, d: 0.07 },
  roofThickness: 0.12,
  fascia: 0.16,
  slab: 0.2, // upstairs floor thickness (levelHeight - wall height)
  floorLift: { indoor: 0.016, outdoor: 0.01 },
  railing: { h: 0.95 },
  terrainSeg: 1, // lawn vertices per metre
};

// ---------------------------------------------------------------- geometry builder (one per mesh, grouped by material)
// Each vertex can carry a tag (which wall it belongs to, and the lowered-wall height below which its piece vanishes),
// so a level's walls can be merged per material and still be lowered one by one (see wallCut below).
class Builder {
  constructor() { this.parts = new Map(); this.tag = null; }
  part(mat) {
    if (!this.parts.has(mat)) this.parts.set(mat, { pos: [], nor: [], uv: [], idx: [], wall: [], hide: [], anchor: [] });
    return this.parts.get(mat);
  }
  _tag(P, b, n) {
    if (!this.tag) return;
    for (let i = 0; i < n; i++) { P.wall.push(this.tag.wall); P.hide.push(this.tag.hide ?? -Infinity); P.anchor.push(b); }
  }
  /** Run fn with extra tag fields (e.g. { hide: y }: collapse these pieces once the wall is lowered below y). */
  with(extra, fn) { const old = this.tag; this.tag = { ...old, ...extra }; try { fn(); } finally { this.tag = old; } }
  /** quad p0..p3 (any winding); faces `want` normal. uv per vertex. */
  quad(mat, p, uv, want) {
    const P = this.part(mat);
    const e1 = [p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2]];
    const e2 = [p[2][0] - p[0][0], p[2][1] - p[0][1], p[2][2] - p[0][2]];
    const c = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    let order = [0, 1, 2, 3];
    if (c[0] * want[0] + c[1] * want[1] + c[2] * want[2] < 0) order = [0, 3, 2, 1];
    const b = P.pos.length / 3;
    for (const i of order) { P.pos.push(...p[i]); P.nor.push(...want); P.uv.push(...uv[i]); }
    this._tag(P, b, 4);
    P.idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }
  tri(mat, p, uv, want) {
    const P = this.part(mat);
    const e1 = [p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2]];
    const e2 = [p[2][0] - p[0][0], p[2][1] - p[0][1], p[2][2] - p[0][2]];
    const c = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    const order = c[0] * want[0] + c[1] * want[1] + c[2] * want[2] < 0 ? [0, 2, 1] : [0, 1, 2];
    const b = P.pos.length / 3;
    for (const i of order) { P.pos.push(...p[i]); P.nor.push(...want); P.uv.push(...uv[i]); }
    this._tag(P, b, 3);
    P.idx.push(b, b + 1, b + 2);
  }
  /** Box in a frame F (origin o, axes U, N horizontal, y up): u0..u1, n0..n1, y0..y1. skip: set of faces to omit. */
  box(mat, F, u0, u1, n0, n1, y0, y1, skip = '') {
    const P = (u, n, y) => F.at(u, n, y);
    const U = F.U3, N = F.N3;
    const uw = F.uOff;
    if (!skip.includes('n+')) this.quad(mat, [P(u0, n1, y0), P(u1, n1, y0), P(u1, n1, y1), P(u0, n1, y1)], [[uw + u0, y0], [uw + u1, y0], [uw + u1, y1], [uw + u0, y1]], N);
    if (!skip.includes('n-')) this.quad(mat, [P(u0, n0, y0), P(u1, n0, y0), P(u1, n0, y1), P(u0, n0, y1)], [[uw + u0, y0], [uw + u1, y0], [uw + u1, y1], [uw + u0, y1]], neg(N));
    if (!skip.includes('y+')) this.quad(mat, [P(u0, n0, y1), P(u1, n0, y1), P(u1, n1, y1), P(u0, n1, y1)], [[uw + u0, n0], [uw + u1, n0], [uw + u1, n1], [uw + u0, n1]], [0, 1, 0]);
    if (!skip.includes('y-')) this.quad(mat, [P(u0, n0, y0), P(u1, n0, y0), P(u1, n1, y0), P(u0, n1, y0)], [[uw + u0, n0], [uw + u1, n0], [uw + u1, n1], [uw + u0, n1]], [0, -1, 0]);
    if (!skip.includes('u+')) this.quad(mat, [P(u1, n0, y0), P(u1, n1, y0), P(u1, n1, y1), P(u1, n0, y1)], [[n0, y0], [n1, y0], [n1, y1], [n0, y1]], U);
    if (!skip.includes('u-')) this.quad(mat, [P(u0, n0, y0), P(u0, n1, y0), P(u0, n1, y1), P(u0, n0, y1)], [[n0, y0], [n1, y0], [n1, y1], [n0, y1]], neg(U));
  }
  /** Meshes, one per material. */
  meshes({ cast = true, receive = true, user = {} } = {}) {
    const out = [];
    for (const [mat, P] of this.parts) {
      if (!P.idx.length) continue;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(P.pos, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(P.nor, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(P.uv, 2));
      g.setIndex(P.idx);
      g.computeBoundingSphere();
      if (P.wall.length) g.userData.tags = { wall: Int32Array.from(P.wall), hide: Float32Array.from(P.hide), anchor: Int32Array.from(P.anchor) };
      const m = new THREE.Mesh(g, mat);
      m.castShadow = cast && !mat.transparent;
      m.receiveShadow = receive;
      Object.assign(m.userData, user);
      out.push(m);
    }
    return out;
  }
}
const addAll = (g, list) => { for (const m of list) g.add(m); };
const neg = (v) => [-v[0], -v[1], -v[2]];

/** A wall's frame: u along the wall from (x0,z0), n toward side a, y up from base. */
function frameOf(w, base) {
  const { dx, dz } = wallDir(w);
  const N = [-dz, 0, dx];
  return {
    U3: [dx, 0, dz], N3: N, uOff: w.x0 * dx + w.z0 * dz,
    at: (u, n, y) => [w.x0 + dx * u + N[0] * n, base + y, w.z0 + dz * u + N[2] * n],
  };
}

// ---------------------------------------------------------------- walls
/** For each wall end: how far to extend (t/2 at corners and T joints, 0 at a straight continuation or free end). */
function wallExtents(walls) {
  const ends = new Map();
  const add = (k, w, dir) => { if (!ends.has(k)) ends.set(k, []); ends.get(k).push({ w, dir }); };
  for (const w of walls) {
    const d = wallDir(w);
    add(`${w.x0},${w.z0}`, w, [-d.dx, -d.dz]);
    add(`${w.x1},${w.z1}`, w, [d.dx, d.dz]);
  }
  // also walls passing through a point (X/T over a wall's middle are already split, so ends suffice)
  const t = LOT.wall.thickness;
  const out = new Map();
  for (const w of walls) {
    const d = wallDir(w);
    const ext = [0, 0];
    [[`${w.x0},${w.z0}`, [-d.dx, -d.dz]], [`${w.x1},${w.z1}`, [d.dx, d.dz]]].forEach(([k, dir], i) => {
      const others = ends.get(k).filter((e) => e.w !== w);
      if (!others.length) { ext[i] = 0; return; }
      const straight = others.some((e) => Math.abs(e.dir[0] + dir[0]) < 1e-6 && Math.abs(e.dir[1] + dir[1]) < 1e-6);
      ext[i] = straight && others.length === 1 ? 0 : t / 2;
    });
    out.set(w.id, { ext, free: ext.map((e, i) => e === 0 && !ends.get(i ? `${w.x1},${w.z1}` : `${w.x0},${w.z0}`).some((o) => o.w !== w)) });
  }
  return out;
}

function buildWall(B, w, o) {
  const { mats, base, H, ext, free, sides, openings, level, slabAbove } = o;
  const t = LOT.wall.thickness, h2 = t / 2;
  const L = wallLen(w);
  const F = frameOf(w, base);
  const u0 = -ext[0], u1 = L + ext[1];
  const top = H;
  const ops = openings.map((op) => {
    const s = openingSpec(op);
    const [a, b] = openingSpan(op);
    return { op, s, a, b, y0: s.sill, y1: Math.min(s.sill + s.height, top), door: s.kind === 'door' };
  }).filter((x) => x.y0 < top - 1e-6).sort((p, q) => p.a - q.a);
  const sideMat = { a: mats.wall(sides.a.mat), b: mats.wall(sides.b.mat) };
  // faces of both sides, column by column
  const cols = [];
  let u = u0;
  for (const x of ops) { if (x.a > u) cols.push({ a: u, b: x.a }); cols.push({ a: x.a, b: x.b, hole: x }); u = x.b; }
  if (u < u1) cols.push({ a: u, b: u1 });
  for (const side of ['a', 'b']) {
    const n = side === 'a' ? h2 : -h2;
    const want = side === 'a' ? F.N3 : neg(F.N3);
    const mat = sideMat[side];
    const face = (ua, ub, ya, yb) => {
      if (yb - ya < 1e-6 || ub - ua < 1e-6) return;
      B.quad(mat, [F.at(ua, n, ya), F.at(ub, n, ya), F.at(ub, n, yb), F.at(ua, n, yb)],
        [[F.uOff + ua, base + ya], [F.uOff + ub, base + ya], [F.uOff + ub, base + yb], [F.uOff + ua, base + yb]], want);
    };
    for (const c of cols) {
      if (!c.hole) face(c.a, c.b, 0, top);
      else { face(c.a, c.b, 0, c.hole.y0); face(c.a, c.b, c.hole.y1, top); }
    }
  }
  // top cap, column by column: over a door it vanishes once the wall is lowered below the door head (no lid over the gap)
  for (const c of cols) {
    const cap = () => B.quad(mats.cap, [F.at(c.a, -h2, top), F.at(c.b, -h2, top), F.at(c.b, h2, top), F.at(c.a, h2, top)], [[c.a, -h2], [c.b, -h2], [c.b, h2], [c.a, h2]], [0, 1, 0]);
    if (c.hole?.door) B.with({ hide: c.hole.y1 }, cap); else cap();
  }
  // free ends
  if (free[0]) B.quad(sideMat.a, [F.at(u0, -h2, 0), F.at(u0, h2, 0), F.at(u0, h2, top), F.at(u0, -h2, top)], [[0, 0], [t, 0], [t, top], [0, top]], neg(F.U3));
  if (free[1]) B.quad(sideMat.a, [F.at(u1, -h2, 0), F.at(u1, h2, 0), F.at(u1, h2, top), F.at(u1, -h2, top)], [[0, 0], [t, 0], [t, top], [0, top]], F.U3);
  // reveals inside each opening
  for (const x of ops) B.with({ hide: x.door ? -Infinity : x.y0 }, () => {
    const m = mats.trim;
    B.quad(m, [F.at(x.a, -h2, x.y0), F.at(x.a, h2, x.y0), F.at(x.a, h2, x.y1), F.at(x.a, -h2, x.y1)], [[0, 0], [t, 0], [t, 1], [0, 1]], F.U3);
    B.quad(m, [F.at(x.b, -h2, x.y0), F.at(x.b, h2, x.y0), F.at(x.b, h2, x.y1), F.at(x.b, -h2, x.y1)], [[0, 0], [t, 0], [t, 1], [0, 1]], neg(F.U3));
    if (x.y1 < top - 1e-6) B.quad(m, [F.at(x.a, -h2, x.y1), F.at(x.b, -h2, x.y1), F.at(x.b, h2, x.y1), F.at(x.a, h2, x.y1)], [[0, 0], [1, 0], [1, t], [0, t]], [0, -1, 0]);
    if (x.y0 > 1e-6) B.quad(m, [F.at(x.a, -h2, x.y0), F.at(x.b, -h2, x.y0), F.at(x.b, h2, x.y0), F.at(x.a, h2, x.y0)], [[0, 0], [1, 0], [1, t], [0, t]], [0, 1, 0]);
  });
  // solid runs at floor level (doors cut them)
  const runs = [];
  u = u0;
  for (const x of ops.filter((x) => x.door)) { if (x.a > u) runs.push([u, x.a]); u = x.b; }
  if (u < u1) runs.push([u, u1]);
  for (const side of ['a', 'b']) {
    const sgn = side === 'a' ? 1 : -1;
    if (sides[side].room) {
      // baseboards
      const { h, d } = VIEW.baseboard;
      for (const [a, b] of runs) B.box(mats.trim, F, a, b, sgn > 0 ? h2 : -h2 - d, sgn > 0 ? h2 + d : -h2, 0, Math.min(h, top), sgn > 0 ? 'n-y-' : 'n+y-');
    } else if (level === 0) {
      // foundation plinth outside
      const { h, d } = VIEW.plinth;
      for (const [a, b] of runs) B.box(mats.foundation, F, a - (free[0] && a === u0 ? 0 : 0), b, sgn > 0 ? h2 : -h2 - d, sgn > 0 ? h2 + d : -h2, -0.05, Math.min(h, top), sgn > 0 ? 'n-y-' : 'n+y-');
    }
    // the band where the upstairs slab meets the outside wall
    if (slabAbove && !sides[side].room) {
      const d = 0.018;
      B.with({ hide: H - VIEW.slab - 0.02 }, () => B.box(mats.trim, F, u0 - (ext[0] ? d : 0), u1 + (ext[1] ? d : 0), sgn > 0 ? h2 : -h2 - d, sgn > 0 ? h2 + d : -h2, H - VIEW.slab - 0.02, H, sgn > 0 ? 'n-' : 'n+'));
    }
  }
  // doors and windows
  // the leaves, handles and windows vanish once the wall is lowered below the door head / window sill; door casings stay
  for (const x of ops) buildOpening(B, F, x, { mats, sides, h2 });
}

function buildOpening(B, F, x, { mats, sides, h2 }) {
  const { op, s, a, b, door } = x;
  const y0 = s.sill, y1 = s.sill + s.height;
  const outSide = !sides.a.room ? 'a' : !sides.b.room ? 'b' : null; // null: an interior wall
  const so = outSide === 'b' ? -1 : 1; // sign of the outward normal
  const cw = VIEW.casing.w, cd = VIEW.casing.d;
  const casing = (sgn, withBottom) => {
    const n0 = sgn > 0 ? h2 : -h2 - cd, n1 = sgn > 0 ? h2 + cd : -h2;
    const sk = sgn > 0 ? 'n-' : 'n+';
    B.box(mats.trim, F, a - cw, a, n0, n1, y0 - (withBottom ? cw : 0), y1 + cw, sk);
    B.box(mats.trim, F, b, b + cw, n0, n1, y0 - (withBottom ? cw : 0), y1 + cw, sk);
    B.box(mats.trim, F, a, b, n0, n1, y1, y1 + cw, sk);
    if (withBottom) B.box(mats.trim, F, a, b, n0, n1, y0 - cw, y0, sk);
  };
  if (door) {
    // threshold
    B.box(mats.frame, F, a, b, -h2 - 0.01, h2 + 0.01, 0, 0.018);
    if (sides.a.room) casing(1, false);
    if (sides.b.room) casing(-1, false);
    B.with({ hide: y1 }, () => doorLeaves());
    return;
  }
  B.with({ hide: y0 }, () => windowParts());
  function doorLeaves() {
    const front = outSide !== null;
    const leafMat = front ? (s.leaf === 'slab' ? mats.doorFront : mats.frame) : mats.doorInterior;
    const t = 0.045, gap = 0.006;
    const leaf = (la, lb, glass) => {
      const n0 = -t / 2, n1 = t / 2;
      if (!glass) {
        B.box(leafMat, F, la + gap, lb - gap, n0, n1, gap, y1 - gap);
        // a pair of shallow grooves for a modern slab door
        for (const gy of [0.33, 0.66]) {
          const yy = gap + (y1 - gap) * gy;
          for (const sg of [1, -1]) B.box(mats.frame, F, la + 0.12, lb - 0.12, sg > 0 ? n1 : n0 - 0.002, sg > 0 ? n1 + 0.002 : n0, yy, yy + 0.006, sg > 0 ? 'n-' : 'n+');
        }
        return;
      }
      const st = 0.075;
      B.box(leafMat, F, la + gap, la + st, n0, n1, gap, y1 - gap);
      B.box(leafMat, F, lb - st, lb - gap, n0, n1, gap, y1 - gap);
      B.box(leafMat, F, la + st, lb - st, n0, n1, gap, 0.22);
      B.box(leafMat, F, la + st, lb - st, n0, n1, y1 - st, y1 - gap);
      const ga = la + st, gb = lb - st, gy0 = 0.22, gy1 = y1 - st;
      B.quad(mats.glass, [F.at(ga, 0, gy0), F.at(gb, 0, gy0), F.at(gb, 0, gy1), F.at(ga, 0, gy1)], [[0, 0], [1, 0], [1, 1], [0, 1]], F.N3);
      B.quad(mats.glass, [F.at(ga, 0, gy0), F.at(gb, 0, gy0), F.at(gb, 0, gy1), F.at(ga, 0, gy1)], [[0, 0], [1, 0], [1, 1], [0, 1]], neg(F.N3));
    };
    const handle = (hu, long) => {
      for (const sg of [1, -1]) {
        const n0 = sg > 0 ? t / 2 : -t / 2 - 0.05, n1 = sg > 0 ? t / 2 + 0.05 : -t / 2;
        if (long) {
          B.box(mats.handle, F, hu - 0.012, hu + 0.012, sg > 0 ? t / 2 + 0.035 : -t / 2 - 0.05, sg > 0 ? t / 2 + 0.05 : -t / 2 - 0.035, 0.7, 1.4);
          for (const hy of [0.8, 1.3]) B.box(mats.handle, F, hu - 0.008, hu + 0.008, n0, n1, hy, hy + 0.016);
        } else {
          B.box(mats.handle, F, hu - 0.025, hu + 0.025, n0 + (sg > 0 ? 0 : 0.035), n1 - (sg > 0 ? 0.035 : 0), 0.95, 1.05);
          const lu = op.flip ? hu + 0.13 : hu - 0.13;
          B.box(mats.handle, F, Math.min(hu, lu), Math.max(hu, lu), sg > 0 ? t / 2 + 0.035 : -t / 2 - 0.05, sg > 0 ? t / 2 + 0.05 : -t / 2 - 0.035, 0.985, 1.015);
        }
      }
    };
    if (s.leaf === 'double') {
      const m = (a + b) / 2;
      leaf(a, m, true); leaf(m, b, true);
      handle(m - 0.1, true); handle(m + 0.1, true);
    } else if (s.leaf === 'glass') {
      leaf(a, b, true);
      handle(op.flip ? a + 0.11 : b - 0.11, true);
    } else {
      leaf(a, b, false);
      handle(op.flip ? a + 0.1 : b - 0.1, false);
    }
    // frame jamb liner in the frame colour on exterior doors
    if (front) {
      B.box(mats.frame, F, a, a + 0.03, -h2, h2, 0, y1, 'u-');
      B.box(mats.frame, F, b - 0.03, b, -h2, h2, 0, y1, 'u+');
      B.box(mats.frame, F, a, b, -h2, h2, y1 - 0.03, y1, 'y+');
    }
  }
  function windowParts() {
  // window: frame near the outer face, glass, mullions, inside stool and casing, outside sill
  const fw = VIEW.frame.w, fd = VIEW.frame.d;
  const nc = outSide ? so * (h2 - fd / 2 - 0.01) : 0;
  const n0 = nc - fd / 2, n1 = nc + fd / 2;
  B.box(mats.frame, F, a, a + fw, n0, n1, y0, y1);
  B.box(mats.frame, F, b - fw, b, n0, n1, y0, y1);
  B.box(mats.frame, F, a + fw, b - fw, n0, n1, y0, y0 + fw);
  B.box(mats.frame, F, a + fw, b - fw, n0, n1, y1 - fw, y1);
  const mull = s.mullions || [];
  for (const k of mull) { const mu = a + (b - a) * k; B.box(mats.frame, F, mu - 0.02, mu + 0.02, n0 + 0.01, n1 - 0.01, y0 + fw, y1 - fw); }
  if (s.transom) { const ty = y0 + (y1 - y0) * s.transom; B.box(mats.frame, F, a + fw, b - fw, n0 + 0.01, n1 - 0.01, ty - 0.02, ty + 0.02); }
  for (const sg of [1, -1]) B.quad(mats.glass, [F.at(a + fw, nc, y0 + fw), F.at(b - fw, nc, y0 + fw), F.at(b - fw, nc, y1 - fw), F.at(a + fw, nc, y1 - fw)], [[0, 0], [1, 0], [1, 1], [0, 1]], sg > 0 ? F.N3 : neg(F.N3));
  // inside: stool + casing on room sides
  for (const side of ['a', 'b']) {
    if (!sides[side].room) continue;
    const sg = side === 'a' ? 1 : -1;
    const si0 = sg > 0 ? n1 : -h2 - 0.06, si1 = sg > 0 ? h2 + 0.06 : n0;
    B.box(mats.trim, F, a - 0.06, b + 0.06, Math.min(si0, si1), Math.max(si0, si1), y0 - 0.03, y0);
    const cd2 = VIEW.casing.d, cw2 = 0.06;
    const c0 = sg > 0 ? h2 : -h2 - cd2, c1 = sg > 0 ? h2 + cd2 : -h2;
    const sk = sg > 0 ? 'n-' : 'n+';
    B.box(mats.trim, F, a - cw2, a, c0, c1, y0 - 0.03, y1 + cw2, sk);
    B.box(mats.trim, F, b, b + cw2, c0, c1, y0 - 0.03, y1 + cw2, sk);
    B.box(mats.trim, F, a, b, c0, c1, y1, y1 + cw2, sk);
    B.box(mats.trim, F, a - 0.04, b + 0.04, c0, c1, y0 - 0.09, y0 - 0.03, sk);
  }
  // outside sill
  if (outSide) {
    const e0 = so > 0 ? n0 : -h2 - 0.05, e1 = so > 0 ? h2 + 0.05 : n1;
    B.box(mats.frame, F, a - 0.03, b + 0.03, Math.min(e0, e1), Math.max(e0, e1), y0 - 0.04, y0);
  }
  }
}

// ---------------------------------------------------------------- floors, slabs, stairs, railings
function buildFloors(B, lot, level, mats, stairsHole) {
  const lv = lot.levels[level];
  const base = level * LOT.levelHeight;
  const reg = regions(lot, level);
  const has = (x, z) => !!lv.floors[tileKey(x, z)] && !stairsHole.has(tileKey(x, z));
  for (const [k, m] of Object.entries(lv.floors)) {
    if (stairsHole.has(k)) continue;
    const [x, z] = k.split(',').map(Number);
    const indoor = level > 0 || reg.label[(z * reg.w + x) * 4] >= 0 || reg.label[(z * reg.w + x) * 4 + 2] >= 0;
    const y = base + (level > 0 ? 0.004 : indoor ? VIEW.floorLift.indoor : VIEW.floorLift.outdoor);
    B.quad(mats.floor(m), [[x, y, z], [x + 1, y, z], [x + 1, y, z + 1], [x, y, z + 1]], [[x, -z], [x + 1, -z], [x + 1, -z - 1], [x, -z - 1]], [0, 1, 0]);
    if (level > 0) {
      // ceiling below and open slab edges
      const yb = base - VIEW.slab;
      B.quad(mats.soffit, [[x, yb, z], [x + 1, yb, z], [x + 1, yb, z + 1], [x, yb, z + 1]], [[x, z], [x + 1, z], [x + 1, z + 1], [x, z + 1]], [0, -1, 0]);
      const edge = (p0, p1, n) => B.quad(mats.trim, [[p0[0], yb, p0[1]], [p1[0], yb, p1[1]], [p1[0], base + 0.004, p1[1]], [p0[0], base + 0.004, p0[1]]], [[0, 0], [1, 0], [1, 0.2], [0, 0.2]], n);
      if (!has(x, z - 1)) edge([x, z], [x + 1, z], [0, 0, -1]);
      if (!has(x, z + 1)) edge([x, z + 1], [x + 1, z + 1], [0, 0, 1]);
      if (!has(x - 1, z)) edge([x, z], [x, z + 1], [-1, 0, 0]);
      if (!has(x + 1, z)) edge([x + 1, z], [x + 1, z + 1], [1, 0, 0]);
    }
  }
}

function buildStairs(B, st, level, mats) {
  const spec = LOT.stairs[st.item] || LOT.stairs.stairs_straight;
  const R = stairsRect(st);
  const base = level * LOT.levelHeight;
  const rise = LOT.levelHeight;
  const steps = Math.round(rise / 0.19);
  const r = rise / steps, run = spec.length / steps;
  // local frame: u across (0..width), n along the climb (0 at the bottom edge .. length at the top), y up
  const rot = ((st.rot % 4) + 4) % 4;
  const cx = (R.x0 + R.x1) / 2, cz = (R.z0 + R.z1) / 2;
  // climbing direction is -z at rot 0, rotated like objects (three.js rotation.y)
  const ang = (rot * Math.PI) / 2;
  const fwd = [-Math.sin(ang), 0, -Math.cos(ang)];
  const side = [Math.cos(ang), 0, -Math.sin(ang)];
  const w = spec.width, len = spec.length;
  const F = {
    U3: side, N3: fwd, uOff: 0,
    at: (u, n, y) => [cx + side[0] * (u - w / 2) + fwd[0] * (n - len / 2), base + y, cz + side[2] * (u - w / 2) + fwd[2] * (n - len / 2)],
  };
  const sw = 0.05; // stringer
  for (let i = 0; i < steps; i++) {
    const n0 = i * run, y1 = (i + 1) * r;
    B.box(mats.tread, F, sw, w - sw, n0 - 0.02, n0 + run, y1 - 0.04, y1, 'n+');
    B.box(mats.trim, F, sw, w - sw, n0 - 0.005, n0, y1 - r, y1 - 0.04, 'n+y+y-');
  }
  // stringers (sloped boxes approximated by stacked blocks is costly: one slanted slab per side)
  for (const [u0, u1] of [[0, sw], [w - sw, w]]) {
    const pts = (u) => [F.at(u, 0, -0.0), F.at(u, len, rise - 0.25), F.at(u, len, rise + 0.05), F.at(u, 0, 0.3)];
    const a = pts(u0), b = pts(u1);
    B.quad(mats.trim, a, [[0, 0], [len, 0], [len, 1], [0, 1]], neg(side));
    B.quad(mats.trim, b, [[0, 0], [len, 0], [len, 1], [0, 1]], side);
    B.quad(mats.trim, [a[3], b[3], b[2], a[2]], [[0, 0], [1, 0], [1, len], [0, len]], [0, 1, 0]);
    B.quad(mats.trim, [a[0], b[0], b[1], a[1]], [[0, 0], [1, 0], [1, len], [0, len]], [0, -1, 0]);
  }
  // handrail on both sides: posts and a sloped rail
  for (const u of [0.025, w - 0.025]) {
    for (const k of [0.15, 0.5, 0.85]) {
      const n = len * k, y = (n / len) * rise + 0.25;
      B.box(mats.railing, F, u - 0.012, u + 0.012, n - 0.012, n + 0.012, y, y + 0.78);
    }
    const p = (n, y) => F.at(u, n, y);
    const ya = 0.25 + 0.78, yb = rise + 0.78;
    for (const [d0, d1, want] of [[-0.02, 0.02, [0, 1, 0]]]) {
      B.quad(mats.railing, [F.at(u + d0, 0, ya + 0.04 * 0), F.at(u + d1, 0, ya), F.at(u + d1, len, yb), F.at(u + d0, len, yb)], [[0, 0], [1, 0], [1, 1], [0, 1]], want);
    }
    B.quad(mats.railing, [p(0, ya - 0.04), p(len, yb - 0.04), p(len, yb), p(0, ya)], [[0, 0], [1, 0], [1, 1], [0, 1]], side);
    B.quad(mats.railing, [p(0, ya - 0.04), p(len, yb - 0.04), p(len, yb), p(0, ya)], [[0, 0], [1, 0], [1, 1], [0, 1]], neg(side));
  }
}

/** Glass guard rails round the stairwell on the upper level (edges with no wall and no stairs entry). */
function buildStairwellRails(B, lot, level, mats) {
  const lower = lot.levels[level - 1];
  const lv = lot.levels[level];
  if (!lower?.stairs?.length || !lv) return;
  const units = unitMap(lv);
  const base = level * LOT.levelHeight;
  const H = VIEW.railing.h;
  for (const st of lower.stairs) {
    const R = stairsRect(st);
    const rot = ((st.rot % 4) + 4) % 4;
    // the top end of the flight is open: rot 0 climbs north, so its z0 edge stays open
    const openEdge = ['n', 'e', 's', 'w'][[0, 1, 2, 3].indexOf(rot) === -1 ? 0 : [0, 3, 2, 1][rot]];
    const edges = [
      ['n', [[R.x0, R.z0], [R.x1, R.z0]], 'h', [0, 0, -1]], ['s', [[R.x0, R.z1], [R.x1, R.z1]], 'h', [0, 0, 1]],
      ['w', [[R.x0, R.z0], [R.x0, R.z1]], 'v', [-1, 0, 0]], ['e', [[R.x1, R.z0], [R.x1, R.z1]], 'v', [1, 0, 0]],
    ];
    for (const [name, [[ax, az], [bx, bz]], kind, n] of edges) {
      if (name === openEdge) continue;
      // per metre, skip where a wall stands
      const len = Math.max(Math.abs(bx - ax), Math.abs(bz - az));
      for (let i = 0; i < len; i++) {
        const x0 = ax + (bx - ax) * (i / len), z0 = az + (bz - az) * (i / len), x1 = ax + (bx - ax) * ((i + 1) / len), z1 = az + (bz - az) * ((i + 1) / len);
        const key = kind === 'h' ? `h:${Math.min(x0, x1)},${z0}` : `v:${x0},${Math.min(z0, z1)}`;
        if (units.has(key)) continue;
        const g = (x, z, y) => [x, base + y, z];
        for (const s of [1, -1]) B.quad(mats.glass, [g(x0, z0, 0.05), g(x1, z1, 0.05), g(x1, z1, H - 0.05), g(x0, z0, H - 0.05)], [[0, 0], [1, 0], [1, 1], [0, 1]], s > 0 ? n : neg(n));
        const F = { U3: kind === 'h' ? [1, 0, 0] : [0, 0, 1], N3: kind === 'h' ? [0, 0, 1] : [1, 0, 0], uOff: 0, at: (u, nn, y) => (kind === 'h' ? [x0 + u, base + y, z0 + nn] : [x0 + nn, base + y, z0 + u]) };
        B.box(mats.railing, F, 0, 1, -0.025, 0.025, H - 0.05, H);
        B.box(mats.railing, F, 0, 0.03, -0.02, 0.02, 0, H - 0.05);
      }
    }
  }
}

// ---------------------------------------------------------------- roofs
function buildRoof(B, piece, lot, mats, outsideMatAt) {
  const roofMat = mats.roof(lot.roof?.color || LOT.roof.defaultColor);
  const o = LOT.roof.overhang, T = VIEW.roofThickness, k = LOT.roof.pitch;
  const { y, rise, style } = piece;
  // local frame: a along the ridge, b across. map(a, b, y) -> world
  const alongX = piece.ridge === 'x';
  const A0 = alongX ? piece.x0 : piece.z0, A1 = alongX ? piece.x1 : piece.z1;
  const B0 = alongX ? piece.z0 : piece.x0, B1 = alongX ? piece.z1 : piece.x1;
  const ext0 = alongX ? piece.ext.w : piece.ext.n, ext1 = alongX ? piece.ext.e : piece.ext.s;
  const W = (a, b, yy) => (alongX ? [a, yy, b] : [b, yy, a]);
  const Wn = (na, nb, ny) => (alongX ? [na, ny, nb] : [nb, ny, na]);
  if (style === 'flat') {
    const e = 0.18, yt = y + 0.22;
    const a0 = A0 - e, a1 = A1 + e, b0 = B0 - e, b1 = B1 + e;
    B.quad(roofMat, [W(a0, b0, yt), W(a1, b0, yt), W(a1, b1, yt), W(a0, b1, yt)], [[a0, b0], [a1, b0], [a1, b1], [a0, b1]], [0, 1, 0]);
    B.quad(mats.soffit, [W(a0, b0, y), W(a1, b0, y), W(a1, b1, y), W(a0, b1, y)], [[0, 0], [1, 0], [1, 1], [0, 1]], [0, -1, 0]);
    const p = LOT.roof.flatParapet;
    for (const [pa, pb, qa, qb, n] of [[a0, b0, a1, b0, Wn(0, -1, 0)], [a0, b1, a1, b1, Wn(0, 1, 0)], [a0, b0, a0, b1, Wn(-1, 0, 0)], [a1, b0, a1, b1, Wn(1, 0, 0)]]) {
      B.quad(mats.trim, [W(pa, pb, y - 0.02), W(qa, qb, y - 0.02), W(qa, qb, yt + p), W(pa, pb, yt + p)], [[0, 0], [1, 0], [1, 1], [0, 1]], n);
      // parapet inner face and cap
      const ia = pa + (n[0] !== 0 || n[2] !== 0 ? 0 : 0);
      const inset = 0.1;
      const sh = (v, d) => v + d;
      const da = alongX ? -n[0] * inset : -n[2] * inset, db = alongX ? -n[2] * inset : -n[0] * inset;
      B.quad(mats.trim, [W(sh(pa, da), sh(pb, db), yt), W(sh(qa, da), sh(qb, db), yt), W(sh(qa, da), sh(qb, db), yt + p), W(sh(pa, da), sh(pb, db), yt + p)], [[0, 0], [1, 0], [1, 1], [0, 1]], neg(n));
      B.quad(mats.cap, [W(pa, pb, yt + p), W(qa, qb, yt + p), W(sh(qa, da), sh(qb, db), yt + p), W(sh(pa, da), sh(pb, db), yt + p)], [[0, 0], [1, 0], [1, 1], [0, 1]], [0, 1, 0]);
      void ia;
    }
    return;
  }
  const bc = (B0 + B1) / 2, half = (B1 - B0) / 2;
  const yr = y + rise;
  const ye = y - o * k; // eave height after the overhang
  const be0 = B0 - o, be1 = B1 + o;
  const hip = style === 'hip';
  // ends: overhang at a free end, run into the bigger roof at an extended end
  const a0 = ext0 > 0 ? A0 - ext0 : A0 - o, a1 = ext1 > 0 ? A1 + ext1 : A1 + o;
  const hipRun = half + o; // horizontal run from eave to ridge
  const r0 = hip && !(ext0 > 0) ? Math.min(a0 + hipRun, (a0 + a1) / 2) : a0;
  const r1 = hip && !(ext1 > 0) ? Math.max(a1 - hipRun, (a0 + a1) / 2) : a1;
  const slopeLen = Math.hypot(hipRun, rise + o * k);
  const nrm = (sb) => { const v = [0, hipRun, sb * (rise + o * k)]; const l = Math.hypot(...v); return Wn(0, v[1] / l, v[2] / l); };
  // two long slopes (trapezoids on hips, rectangles on gables)
  for (const [sb, be] of [[-1, be0], [1, be1]]) {
    const n = nrm(sb);
    const P = [W(a0, be, ye), W(a1, be, ye), W(r1, bc, yr), W(r0, bc, yr)];
    const uv = [[a0, 0], [a1, 0], [r1, slopeLen], [r0, slopeLen]];
    B.quad(roofMat, P, uv, n);
    B.quad(mats.soffit, P.map((p) => [p[0], p[1] - T, p[2]]), uv, neg(n));
    // fascia board along the eave
    B.quad(mats.trim, [W(a0, be, ye - T - VIEW.fascia * 0.5), W(a1, be, ye - T - VIEW.fascia * 0.5), W(a1, be, ye + 0.02), W(a0, be, ye + 0.02)], [[0, 0], [1, 0], [1, 1], [0, 1]], Wn(0, 0, sb));
  }
  // ends
  for (const [end, aE, rE, ext] of [[-1, a0, r0, ext0], [1, a1, r1, ext1]]) {
    if (ext > 0) continue;
    const n = Wn(end, 0, 0);
    if (hip) {
      const P = [W(aE, be0, ye), W(aE, be1, ye), W(rE, bc, yr)];
      const sl = Math.hypot(hipRun, rise + o * k);
      const v = [end * hipRun, (rise + o * k) ? hipRun : 1, 0];
      const nn = (() => { const vv = [end * (rise + o * k), hipRun, 0]; const l = Math.hypot(...vv); return Wn(vv[0] / l, vv[1] / l, 0); })();
      void v;
      B.tri(roofMat, P, [[be0, 0], [be1, 0], [bc, sl]], nn);
      B.tri(mats.soffit, P.map((p) => [p[0], p[1] - T, p[2]]), [[0, 0], [1, 0], [0.5, 1]], neg(nn));
      B.quad(mats.trim, [W(aE, be0, ye - T - VIEW.fascia * 0.5), W(aE, be1, ye - T - VIEW.fascia * 0.5), W(aE, be1, ye + 0.02), W(aE, be0, ye + 0.02)], [[0, 0], [1, 0], [1, 1], [0, 1]], n);
    } else {
      // gable: rake boards and the wall triangle under the roof
      for (const be of [be0, be1]) {
        B.quad(mats.trim, [W(aE, be, ye - T - 0.04), W(aE, bc, yr - T - 0.04), W(aE, bc, yr + 0.02), W(aE, be, ye + 0.02)], [[0, 0], [1, 0], [1, 1], [0, 1]], n);
      }
      const wallA = end < 0 ? A0 : A1;
      const t2 = LOT.wall.thickness / 2;
      const mat = outsideMatAt(alongX ? wallA : (B0 + B1) / 2, alongX ? (B0 + B1) / 2 : wallA, piece.level);
      const tri = (aa, nn2) => B.tri(mat, [W(aa, B0 - t2, y), W(aa, B1 + t2, y), W(aa, bc, yr - 0.02)], [[B0, y], [B1, y], [bc, yr]].map(([u, v]) => [u, v]), nn2);
      tri(wallA + end * t2, n);
      tri(wallA - end * t2, neg(n));
    }
  }
  // ridge cap
  if (r1 > r0) {
    const capW = 0.09;
    for (const sb of [-1, 1]) B.quad(roofMat, [W(r0, bc, yr + 0.03), W(r1, bc, yr + 0.03), W(r1, bc + sb * capW, yr - capW * k + 0.01), W(r0, bc + sb * capW, yr - capW * k + 0.01)], [[0, 0], [1, 0], [1, 0.1], [0, 0.1]], nrm(sb));
  }
}

// ---------------------------------------------------------------- site: lawn, fences, planting
function noise2(seed) {
  const h = (x, z) => { let n = Math.imul(x | 0, 374761393) ^ Math.imul(z | 0, 668265263) ^ seed; n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) / 4294967296; };
  const sm = (t) => t * t * (3 - 2 * t);
  return (x, z) => {
    const xi = Math.floor(x), zi = Math.floor(z), fx = sm(x - xi), fz = sm(z - zi);
    const a = h(xi, zi), b = h(xi + 1, zi), c = h(xi, zi + 1), d = h(xi + 1, zi + 1);
    return a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz;
  };
}

function buildTerrain(lot, mats) {
  const seg = VIEW.terrainSeg;
  const g = new THREE.PlaneGeometry(lot.w, lot.d, lot.w * seg, lot.d * seg);
  g.rotateX(-Math.PI / 2);
  g.translate(lot.w / 2, 0, lot.d / 2);
  const pos = g.attributes.position;
  const uv = g.attributes.uv;
  const n1 = noise2(17), n2 = noise2(91);
  const base = new THREE.Color(lot.terrain?.grass || '#5d8a3a');
  const light = base.clone().lerp(new THREE.Color('#9bbd5a'), 0.45), dark = base.clone().multiplyScalar(0.78), dry = base.clone().lerp(new THREE.Color('#b5a964'), 0.35);
  const col = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    uv.setXY(i, x, -z);
    const a = n1(x / 7, z / 7), b = n2(x / 2.3, z / 2.3);
    c.copy(base).lerp(a > 0.5 ? light : dark, Math.abs(a - 0.5) * 1.4).lerp(dry, Math.max(0, b - 0.72) * 1.6);
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const m = new THREE.Mesh(g, mats.terrain(lot.terrain?.grass));
  m.receiveShadow = true;
  m.name = 'terrain';
  m.userData.kind = 'ground';
  return m;
}

function buildFences(B, lot, mats) {
  for (const f of lot.fences || []) {
    const w = { x0: f.x0, z0: f.z0, x1: f.x1, z1: f.z1 };
    const L = wallLen(w);
    const F = frameOf(w, 0);
    const post = 0.09, h = 1.25;
    const n = Math.max(1, Math.round(L / 2));
    for (let i = 0; i <= n; i++) { const u = (L * i) / n; B.box(mats.fence, F, u - post / 2, u + post / 2, -post / 2, post / 2, 0, h + 0.05); }
    for (let k = 0; k < 7; k++) {
      const y = 0.12 + k * 0.155;
      B.box(mats.fence, F, 0, L, -0.015, 0.015, y, y + 0.12, '');
    }
  }
}

function blobGeometry(seed, detail = 1) {
  const g = new THREE.IcosahedronGeometry(1, detail);
  const p = g.attributes.position;
  const n = noise2(seed);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const k = 0.82 + n(x * 2 + 5, z * 2 + y * 1.7 + 5) * 0.36;
    p.setXYZ(i, x * k, y * k * 0.9, z * k);
  }
  g.computeVertexNormals();
  return g;
}

function buildPlanting(lot, mats, device) {
  const group = new THREE.Group();
  group.name = 'planting';
  const detail = device === 'phone' ? 0 : 1;
  const geos = [0, 1, 2, 3].map((i) => blobGeometry(31 + i * 7, detail));
  const trunk = new THREE.CylinderGeometry(0.09, 0.14, 1, 7);
  trunk.translate(0, 0.5, 0);
  const own = [...geos, trunk];
  for (const p of lot.landscape || []) {
    const s = p.s || 1;
    const r = noise2((p.seed || 1) * 13);
    const pick = (i) => r(i * 1.7, 0.3);
    if (p.kind === 'tree') {
      const t = new THREE.Mesh(trunk, mats.bark);
      t.scale.set(s, 2.2 * s, s);
      t.position.set(p.x, 0, p.z);
      t.castShadow = true;
      group.add(t);
      const blobs = 5;
      for (let i = 0; i < blobs; i++) {
        const m = new THREE.Mesh(geos[i % geos.length], mats.leaves[Math.floor(pick(i) * 4) % 4]);
        const a = (i / blobs) * Math.PI * 2 + pick(i + 9) * 2;
        const rr = i === 0 ? 0 : 0.75 * s;
        const k = (i === 0 ? 1.35 : 0.95 + pick(i + 3) * 0.3) * s;
        m.scale.set(k, k, k);
        m.position.set(p.x + Math.cos(a) * rr, (i === 0 ? 3.1 : 2.6 + pick(i + 5) * 0.8) * s, p.z + Math.sin(a) * rr);
        m.castShadow = true; m.receiveShadow = true;
        group.add(m);
      }
    } else if (p.kind === 'shrub') {
      for (let i = 0; i < 3; i++) {
        const m = new THREE.Mesh(geos[(i + 1) % geos.length], mats.leaves[(i + 1) % 4]);
        const k = (0.38 + pick(i) * 0.14) * s;
        m.scale.set(k, k * 0.9, k);
        m.position.set(p.x + (i - 1) * 0.28 * s, k * 0.75, p.z + (pick(i + 4) - 0.5) * 0.2);
        m.castShadow = true; m.receiveShadow = true;
        group.add(m);
      }
    } else if (p.kind === 'hedge') {
      const m = new THREE.Mesh(geos[2], mats.hedge);
      m.scale.set(0.8 * s, 0.6 * s, 0.45 * s);
      m.position.set(p.x, 0.55 * s, p.z);
      m.castShadow = true; m.receiveShadow = true;
      group.add(m);
    }
  }
  group.userData.own = own;
  return group;
}

// ---------------------------------------------------------------- lowering walls (after world_builder room_cut.js)
const FULL = () => LOT.levelHeight + 1; // m above the level: higher than any wall, so a wall at FULL is as built
/**
 * The lowered-wall state of one level's merged wall meshes: heights[i] is wall i's current height (local to the
 * level). apply() rewrites the vertices: y = min(y0, h); faces standing upright keep their texture scale (the v
 * coordinate moves with y); pieces tagged with hide > h (door leaves, windows, the cap over a doorway) collapse to a
 * point, so they vanish instead of lying flat on the lowered wall.
 */
function wallCut(meshes, n, base) {
  const full = FULL();
  const heights = new Float32Array(n).fill(full);
  const parts = meshes.map((m) => {
    const g = m.geometry, pos = g.attributes.position, uv = g.attributes.uv, nor = g.attributes.normal;
    return { pos, uv, nor, tags: g.userData.tags, p0: Float32Array.from(pos.array), uv0: Float32Array.from(uv.array) };
  });
  function apply() {
    for (const P of parts) {
      const { pos, uv, nor, tags, p0, uv0 } = P;
      const pa = pos.array, ua = uv.array, na = nor.array;
      for (let i = 0; i < pos.count; i++) {
        const h = heights[tags.wall[i]];
        const y0 = p0[i * 3 + 1];
        if (h >= full) { pa[i * 3] = p0[i * 3]; pa[i * 3 + 1] = y0; pa[i * 3 + 2] = p0[i * 3 + 2]; ua[i * 2 + 1] = uv0[i * 2 + 1]; continue; }
        if (h < tags.hide[i] - 1e-6) {
          const k = tags.anchor[i];
          pa[i * 3] = p0[k * 3]; pa[i * 3 + 1] = Math.min(p0[k * 3 + 1], base + h); pa[i * 3 + 2] = p0[k * 3 + 2];
          continue;
        }
        const y = Math.min(y0, base + h);
        pa[i * 3] = p0[i * 3]; pa[i * 3 + 1] = y; pa[i * 3 + 2] = p0[i * 3 + 2];
        ua[i * 2 + 1] = Math.abs(na[i * 3 + 1]) < 0.5 ? uv0[i * 2 + 1] - (y0 - y) : uv0[i * 2 + 1];
      }
      pos.needsUpdate = true;
      uv.needsUpdate = true;
    }
  }
  return { heights, full, apply };
}

// ---------------------------------------------------------------- the view
export function createLotView(lot, { materials, device = 'desktop' } = {}) {
  if (!materials) throw new Error('createLotView needs { materials } (createLotMaterials())');
  const mats = materials;
  const group = new THREE.Group();
  group.name = `lot:${lot.id}`;
  let current = lot;
  let mode = 'up';
  let viewLevel = 0;
  let roofOverride = null;
  let built = null; // { levels: [{ group, walls: [{ wall, mid, n, rooms }], wallMeshes, cut, sides }], roofs, site }
  let lastCam = null;

  function build() {
    const L = current;
    const root = new THREE.Group();
    const levels = [];
    const sideInfo = L.levels.map((_, i) => wallSides(L, i));
    const outsideMatAt = (x, z, level) => {
      // the outside finish of the wall under a gable end
      const lv = L.levels[level];
      for (const w of lv?.walls || []) {
        const d = wallDir(w);
        const s = (x - w.x0) * d.dx + (z - w.z0) * d.dz;
        const px = w.x0 + d.dx * s, pz = w.z0 + d.dz * s;
        if (s >= -1e-6 && s <= d.L + 1e-6 && Math.hypot(px - x, pz - z) < 0.6) {
          const sd = sideInfo[level][w.id];
          const side = sd.a < 0 ? 'a' : 'b';
          return mats.wall(w.paint?.[side] || w.outside);
        }
      }
      return mats.wall(LOT.wall.defaultOutside);
    };
    for (let li = 0; li < L.levels.length; li++) {
      const lv = L.levels[li];
      const lg = new THREE.Group();
      lg.name = `level${li}`;
      const base = li * LOT.levelHeight;
      const ext = wallExtents(lv.walls);
      const up = L.levels[li + 1];
      const upFloors = up ? up.floors : {};
      const walls = [];
      const wb = new Builder();
      for (const w of lv.walls) {
        const sd = sideInfo[li][w.id];
        const sides = {
          a: { room: sd.a >= 0, mat: w.paint?.a || (sd.a >= 0 ? w.inside : w.outside) },
          b: { room: sd.b >= 0, mat: w.paint?.b || (sd.b >= 0 ? w.inside : w.outside) },
        };
        // walls under an upstairs floor run up to it
        const d = wallDir(w);
        let slabAbove = false;
        for (let s = 0.5; s < d.L; s += 1) {
          const px = w.x0 + d.dx * s, pz = w.z0 + d.dz * s;
          for (const sg of [1, -1]) if (upFloors[tileKey(Math.floor(px - d.dz * 0.3 * sg), Math.floor(pz + d.dx * 0.3 * sg))]) slabAbove = true;
        }
        const H = slabAbove ? LOT.levelHeight : (w.height || LOT.wall.height);
        const ops = lv.openings.filter((o) => o.wall === w.id);
        const e = ext.get(w.id);
        const opts = { mats, base, H, ext: e.ext, free: e.free, sides, openings: ops, level: li, slabAbove };
        wb.tag = { wall: walls.length };
        buildWall(wb, w, opts);
        walls.push({ wall: w, mid: [(w.x0 + w.x1) / 2, (w.z0 + w.z1) / 2], n: [-d.dz, d.dx], rooms: sd });
      }
      wb.tag = null;
      const wallGroup = new THREE.Group();
      wallGroup.name = 'walls';
      addAll(wallGroup, wb.meshes({ user: { kind: 'wall', level: li } }));
      lg.add(wallGroup);
      const cut = wallCut(wallGroup.children, walls.length, base);
      // floors, stairs, rails
      const fb = new Builder();
      const hole = new Set();
      for (const st of L.levels[li - 1]?.stairs || []) {
        const R = stairsRect(st);
        for (let z = R.z0; z < R.z1; z++) for (let x = R.x0; x < R.x1; x++) hole.add(tileKey(x, z));
      }
      buildFloors(fb, L, li, mats, hole);
      const floors = new THREE.Group();
      floors.name = 'floors';
      addAll(floors, fb.meshes({ cast: li > 0, user: { kind: 'floor', level: li } }));
      lg.add(floors);
      const sb = new Builder();
      for (const st of lv.stairs || []) buildStairs(sb, st, li, mats);
      buildStairwellRails(sb, L, li, mats);
      const stairs = new THREE.Group();
      addAll(stairs, sb.meshes({ user: { kind: 'stairs', level: li } }));
      lg.add(stairs);
      root.add(lg);
      levels.push({ group: lg, walls, base, wallMeshes: wallGroup.children, cut, sides: sideInfo[li] });
    }
    // roofs
    const roofs = new THREE.Group();
    roofs.name = 'roofs';
    const rb = new Builder();
    for (const piece of roofPlan(L)) buildRoof(rb, piece, L, mats, outsideMatAt);
    addAll(roofs, rb.meshes({ user: { kind: 'roof' } }));
    root.add(roofs);
    // site
    const site = new THREE.Group();
    site.name = 'site';
    site.add(buildTerrain(L, mats));
    const fenceB = new Builder();
    buildFences(fenceB, L, mats);
    addAll(site, fenceB.meshes({ user: { kind: 'fence' } }));
    const planting = buildPlanting(L, mats, device);
    site.add(planting);
    root.add(site);
    return { root, levels, roofs, site, planting };
  }

  function disposeBuilt() {
    if (!built) return;
    built.root.traverse((o) => { if (o.isMesh && !built.planting.userData.own.includes(o.geometry)) o.geometry.dispose(); });
    for (const g of built.planting.userData.own) g.dispose();
    group.remove(built.root);
    built = null;
  }

  // the wall heights each level is easing toward (levels below the one viewed stand full; above it are hidden)
  function targetsFor(i, cam) {
    const lv = built.levels[i];
    const ws = lv.walls.map((w) => w.wall);
    const m = i === viewLevel ? mode : 'up';
    const cuts = lotWallCuts(ws, lv.sides, cam || { x: 0, z: 0 }, m === 'cutaway' && !cam ? 'up' : m);
    return wallTargets(ws, cuts, lv.cut.full);
  }
  function apply() {
    if (!built) return;
    const top = built.levels.length - 1;
    built.levels.forEach((lv, i) => { lv.group.visible = i <= viewLevel; });
    const roofVisible = roofOverride ?? (mode === 'up' && viewLevel >= top);
    built.roofs.visible = roofVisible;
  }
  /** Move every wall's height toward its target by dt seconds (Infinity: jump there). */
  function ease(cam, dt) {
    for (let i = 0; i < built.levels.length; i++) {
      const lv = built.levels[i];
      const target = targetsFor(i, cam);
      let moved = false;
      for (let k = 0; k < target.length; k++) {
        const v = dt === Infinity ? target[k] : easeTo(lv.cut.heights[k], target[k], dt, WALLS);
        if (v !== lv.cut.heights[k]) { lv.cut.heights[k] = v; moved = true; }
      }
      if (moved) lv.cut.apply();
    }
  }
  function camLocal(camera) {
    if (!camera) return lastCam;
    const v = group.worldToLocal(camera.position.clone());
    lastCam = { x: v.x, z: v.z };
    return lastCam;
  }
  /** Per frame: which walls drop for this camera (Cutaway), and ease the heights (dt seconds, default one frame). */
  function update(camera, dt = 1 / 60) {
    if (!built) return;
    ease(camLocal(camera), dt);
  }

  const api = {
    group,
    get lot() { return current; },
    get mode() { return mode; },
    get level() { return viewLevel; },
    setWalls(m) {
      if (!['up', 'cutaway', 'down'].includes(m)) throw new Error(`wall mode ${m}`);
      mode = m;
      apply();
    },
    setLevel(n) {
      viewLevel = Math.max(0, Math.min(n, (built?.levels.length || 1) - 1));
      apply();
    },
    showRoof(v) { roofOverride = v; apply(); },
    update,
    rebuild(lot2) {
      current = lot2;
      disposeBuilt();
      built = build();
      group.add(built.root);
      group.name = `lot:${current.id}`;
      viewLevel = Math.min(viewLevel, built.levels.length - 1);
      apply();
      ease(lastCam, Infinity); // a rebuilt lot starts with its walls where they should be, no drop animation
    },
    /** Raycast walls: { wallId, side: 'a'|'b', level, point } or null. */
    pickWall(raycaster) {
      if (!built) return null;
      const lv = built.levels[viewLevel];
      if (!lv) return null;
      const hit = raycaster.intersectObjects(lv.wallMeshes, false).find((h) => h.face);
      if (!hit) return null;
      const w = lv.walls[hit.object.geometry.userData.tags.wall[hit.face.a]];
      const local = group.worldToLocal(hit.point.clone());
      const s = (local.x - w.mid[0]) * w.n[0] + (local.z - w.mid[1]) * w.n[1];
      return { wallId: w.wall.id, side: s >= 0 ? 'a' : 'b', level: viewLevel, point: local };
    },
    /** Meshes for shadows/picking by kind. */
    meshes(kind) {
      const out = [];
      group.traverse((o) => { if (o.isMesh && (!kind || o.userData.kind === kind)) out.push(o); });
      return out;
    },
    dispose() { disposeBuilt(); group.parent?.remove(group); },
  };
  api.rebuild(lot);
  group.userData.lotView = api;
  return api;
}
