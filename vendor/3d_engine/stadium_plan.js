/**
 * The pure side of a stadium (no three.js, no DOM): planStadium(spec, fieldPlan) sizes a bowl of stands around a
 * field and says where everything goes. stadiums.js builds it; a game reads seats, lights and boards from it.
 *
 *   const plan = planStadium(spec, planField(fieldSpec));
 *   plan.tiers;      // [{ front, back, base, top, rows, rake, rise }]: offsets (m out from the pitch wall) and heights
 *   plan.runs;       // [[{ x, z, nx, nz, s }]]: the pitch wall's path (open runs for a u_shape or side stands);
 *                    //   a row `o` metres back sits at (x + nx·o, z + nz·o); s = metres along the run
 *   plan.rows;       // [{ tier, row, offset, y, seats }]: every row of seats
 *   plan.capacity;   // seats in the bowl
 *   plan.height;     // the top of the stands (m)
 *   plan.lights;     // [{ x, y, z, aim: {x, y, z} }]: light tower heads, or points on the roof ring
 *   plan.boards;     // [{ end, x, y, z, w, h, facing }]: video boards (facing: the way the screen looks, radians about y)
 *   plan.benches;    // [{ x, z, length, facing }]
 *   plan.goals;      // [{ kind, x, z, facing, width, crossbar, upright, depth }]
 *   plan.issues;     // what validate() reports
 *
 * Frame: the field plan's (metres, origin at the field centre, long axis on z, ground at y = 0). The stands sit on
 * the edge of the field plan's turf plus `bowl.setback`; with no field plan, a 120 x 53.3 yd gridiron's.
 */
import { clampToSchema } from './specs.js';

export const STADIUM_PLAN = {
  default_turf: { minX: -37.2, maxX: 37.2, minZ: -64, maxZ: 64 }, // a pro gridiron's turf, when no field plan is given
  default_play: { minX: -24.4, maxX: 24.4, minZ: -54.9, maxZ: 54.9 },
  arc_segments: { phone: 6, desktop: 12 }, // per rounded corner
  fascia: 2.4, // m: the face of each upper tier (with its ribbon board)
  pitch_wall: 1.4, // m: the wall between the field and the first row (the first row stands this high)
  parapet: 1.2, // m above the top row
  tower_back: 6, // m behind the top of the stands
  tower_head: { w: 12, h: 6 }, // m
  roof_clear: 7, // m from the top row to the roof
  board_lift: 3, // m from the top of the stands to the bottom of a board (open ends: from the ground)
  open_board_back: 14, // m behind the turf at an open end
  bench_back: 0.6, // share of the turf beyond the sideline where benches stand
  max_height: 90, // m: taller stands are flagged
};

const r3 = (n) => Math.round(n * 1000) / 1000 || 0; // never -0 (plans are plain JSON)
const rad = (d) => (d * Math.PI) / 180;

/**
 * The pitch wall's path as runs of stations with outward normals. A rounded rectangle round the turf: straights on
 * the turf's edges pushed out by the setback, quarter arcs whose centres sit `corner` m inside the turf's corners.
 * shape: 'bowl' (closed), 'u_shape' (open at end B, +z), 'sides' (the two long sides only).
 */
export function bowlPath(turf, setback, corner, shape = 'bowl', arcSeg = 8) {
  const c = Math.max(0, Math.min(corner, (turf.maxX - turf.minX) / 2 - 0.01, (turf.maxZ - turf.minZ) / 2 - 0.01)), R = c + setback;
  const cx = [turf.maxX - c, turf.minX + c], cz = [turf.maxZ - c, turf.minZ + c];
  const st = (x, z, nx, nz) => ({ x: r3(x), z: r3(z), nx: r3(nx), nz: r3(nz) });
  // a quarter arc of stations round centre (ccx, ccz) from angle a0 by -90 degrees (normals point out from the centre)
  const arc = (ccx, ccz, a0) => { const out = []; for (let i = 1; i <= arcSeg; i++) { const a = a0 - (i / arcSeg) * (Math.PI / 2), nx = Math.cos(a), nz = Math.sin(a); out.push(st(ccx + nx * R, ccz + nz * R, nx, nz)); } return out; };
  let runs;
  if (shape === 'sides') {
    const z0 = turf.minZ + c, z1 = turf.maxZ - c;
    runs = [[st(turf.maxX + setback, z1, 1, 0), st(turf.maxX + setback, z0, 1, 0)], [st(turf.minX - setback, z0, -1, 0), st(turf.minX - setback, z1, -1, 0)]];
  } else {
    // start at the +x side by end B, go round through end A, finish at the -x side by end B
    const open = shape === 'u_shape', pts = [st(turf.maxX + setback, open ? turf.maxZ : turf.maxZ - c, 1, 0)]; // a u_shape's sides run to the open end
    pts.push(st(turf.maxX + setback, turf.minZ + c, 1, 0)); // the +x side
    pts.push(...arc(cx[0], cz[1], 0)); // (+x, -z) corner
    pts.push(st(turf.minX + c, turf.minZ - setback, 0, -1)); // end A
    pts.push(...arc(cx[1], cz[1], -Math.PI / 2)); // (-x, -z) corner
    pts.push(st(turf.minX - setback, open ? turf.maxZ : turf.maxZ - c, -1, 0)); // the -x side
    if (shape === 'bowl') {
      pts.push(...arc(cx[1], cz[0], Math.PI)); // (-x, +z) corner
      pts.push(st(turf.maxX - c, turf.maxZ + setback, 0, 1)); // end B
      pts.push(...arc(cx[0], cz[0], Math.PI / 2)); // (+x, +z) corner, back to the start
    }
    runs = [pts];
  }
  // drop repeated stations (zero-length pieces), add arc length
  return runs.map((run) => {
    const out = []; let s = 0;
    for (const p of run) { const q = out.at(-1); if (q && Math.hypot(p.x - q.x, p.z - q.z) < 1e-3) continue; if (q) s += Math.hypot(p.x - q.x, p.z - q.z); out.push({ ...p, s: r3(s) }); }
    return out;
  });
}

/**
 * Length of a run offset o metres outward. Straight pieces keep their length; corner pieces grow with the offset.
 * (Exact for the arcs: each piece's ends move along their own normals.)
 */
export function runLength(run, o = 0) {
  let L = 0; for (let i = 1; i < run.length; i++) { const a = run[i - 1], b = run[i]; L += Math.hypot(b.x + b.nx * o - a.x - a.nx * o, b.z + b.nz * o - a.z - a.nz * o); }
  return L;
}

/** The plan: plain JSON. fieldPlan: planField()'s result (its turf, play area and end lines), or null. */
export function planStadium(input = {}, fieldPlan = null, { device = 'desktop' } = {}) {
  const spec = clampToSchema({ ...(input && typeof input === 'object' ? input : {}), kind: 'stadium' }), C = STADIUM_PLAN, issues = [];
  const b = spec.bowl, turf = fieldPlan?.turf || C.default_turf, play = fieldPlan?.play || C.default_play;
  const arcSeg = C.arc_segments[device] || C.arc_segments.desktop;
  const runs = bowlPath(turf, b.setback, b.corner, b.shape, arcSeg);
  // tiers: each starts tier_gap metres back from the one below (negative: it hangs over it) and a suite level up
  const tiers = []; let front = 0, base = C.pitch_wall;
  for (let t = 0; t < b.tiers; t++) {
    const rake = Math.min(40, b.rake + t * b.rake_step), rise = b.row_depth * Math.tan(rad(rake)), rows = b.rows;
    const tier = { tier: t, front: r3(front), back: r3(front + rows * b.row_depth), base: r3(base), top: r3(base + (rows - 1) * rise), rows, rake: r3(rake), rise: r3(rise) };
    tiers.push(tier);
    front = tier.back + b.tier_gap; base = tier.top + b.suite_height + C.fascia;
    if (front < tier.front + b.row_depth * 2) { issues.push({ path: 'bowl.tier_gap', message: `Tier ${t + 2} hangs ${r3(-b.tier_gap)} m over tier ${t + 1}, which is only ${r3(rows * b.row_depth)} m deep. Use a smaller overhang.` }); front = tier.front + b.row_depth * 2; }
  }
  const rows = [];
  for (const t of tiers) for (let r = 0; r < t.rows; r++) {
    const offset = t.front + r * b.row_depth, seats = runs.reduce((n, run) => n + Math.floor(runLength(run, offset + b.row_depth / 2) / b.seat_width), 0);
    rows.push({ tier: t.tier, row: r, offset: r3(offset), y: r3(t.base + r * t.rise), seats });
  }
  const capacity = rows.reduce((n, r) => n + r.seats, 0), top = tiers.at(-1), height = r3(top.top + C.parapet), back = top.back;
  if (height > C.max_height) issues.push({ path: 'bowl.rows', message: `The stands rise to ${Math.round(height)} m; keep them under ${C.max_height} m (fewer rows or tiers, or a gentler rake).` });
  // the corners of the stands must clear the field of play
  const cr = Math.min(b.corner, (turf.maxX - turf.minX) / 2, (turf.maxZ - turf.minZ) / 2);
  if (b.shape !== 'sides') {
    const ccx = turf.maxX - cr, ccz = turf.maxZ - cr, reach = Math.hypot(play.maxX + 2 - ccx, play.maxZ + 2 - ccz);
    if (ccx < play.maxX + 2 && ccz < play.maxZ + 2 && reach > cr + b.setback) issues.push({ path: 'bowl.corner', message: `With ${r3(b.corner)} m corners and a ${r3(b.setback)} m setback the stands cut into the corners of the field. Use corners of at most ${Math.floor(Math.max(0, cornerFits(turf, play, b.setback)))} m or a bigger setback.` });
  }
  // lights: towers spaced round the back of the stands, or a ring of points along the roof edge
  const L = spec.lights, lights = [], outer = runs.map((run) => run.map((p) => ({ x: p.x + p.nx * (back + C.tower_back), z: p.z + p.nz * (back + C.tower_back), s: p.s })));
  const towerY = Math.max(L.height, height + 8);
  if (L.height < height + 8 && L.kind === 'towers') issues.push({ path: 'lights.height', message: `${L.height} m light towers would sit below the top of the stands (${Math.round(height)} m); they need at least ${Math.ceil(height + 8)} m.` });
  if (L.kind === 'towers') for (const p of spreadAlong(outer, L.towers)) lights.push({ x: r3(p.x), y: r3(towerY), z: r3(p.z), aim: { x: r3(p.x * 0.25), y: 0, z: r3(p.z * 0.25) } });
  if (L.kind === 'ring') {
    const ringO = spec.roof.on ? Math.max(top.front, back - spec.roof.depth) : back - 1, y = r3(height + (spec.roof.on ? C.roof_clear : 2));
    for (const p of spreadAlong(runs.map((run) => run.map((q) => ({ x: q.x + q.nx * ringO, z: q.z + q.nz * ringO, s: q.s }))), L.towers * 4)) lights.push({ x: r3(p.x), y, z: r3(p.z), aim: { x: r3(p.x * 0.2), y: 0, z: r3(p.z * 0.2) } });
  }
  // video boards: above the stands at an end, or on legs behind an open end
  const boards = [], bd = spec.board, ends = bd.ends === 'both' ? ['a', 'b'] : bd.ends === 'none' ? [] : [bd.ends];
  for (const e of ends) {
    const sz = e === 'a' ? -1 : 1, closed = b.shape === 'bowl' || (b.shape === 'u_shape' && e === 'a');
    const z = closed ? sz * (turf.maxZ + b.setback + back + 2) : sz * (turf.maxZ + C.open_board_back), y = closed ? height + C.board_lift + bd.height / 2 : C.board_lift * 2 + bd.height / 2;
    boards.push({ end: e, x: 0, y: r3(y), z: r3(z), w: bd.width, h: bd.height, facing: sz > 0 ? Math.PI : 0, open: !closed });
    if (closed && bd.width > turf.maxX - turf.minX + 2 * (b.setback + back)) issues.push({ path: 'board.width', message: `A ${bd.width} m board is wider than the end of the stadium.` });
  }
  // benches on each sideline; goals at the ends of the field of play
  const benches = spec.benches.on ? [-1, 1].map((s) => ({ x: r3(s * (play.maxX + (turf.maxX - play.maxX) * C.bench_back)), z: 0, length: spec.benches.length, facing: s > 0 ? -Math.PI / 2 : Math.PI / 2 })) : [];
  const G = spec.goals, goals = G.kind === 'none' ? [] : [-1, 1].map((s) => ({ kind: G.kind, x: 0, z: r3(s > 0 ? play.maxZ : play.minZ), facing: s > 0 ? Math.PI : 0, width: G.width, crossbar: G.crossbar, upright: G.upright, depth: G.depth }));
  return {
    kind: 'stadium', shape: b.shape, runs, tiers, rows, capacity, height, back: r3(back), lights, boards, benches, goals,
    roof: spec.roof.on ? { from: r3(Math.max(top.front, back - spec.roof.depth)), to: r3(back + 1), y: r3(height + C.roof_clear) } : null,
    issues,
  };
}

/** The biggest corner radius whose stands clear the field of play (plus 2 m) for this setback. */
function cornerFits(turf, play, setback) {
  // the arc centre sits c inside the turf corner; the play corner must be within c + setback of it
  let lo = 0, hi = Math.min(turf.maxX - turf.minX, turf.maxZ - turf.minZ) / 2;
  for (let i = 0; i < 40; i++) { const c = (lo + hi) / 2, ccx = turf.maxX - c, ccz = turf.maxZ - c, ok = !(ccx < play.maxX + 2 && ccz < play.maxZ + 2) || Math.hypot(play.maxX + 2 - ccx, play.maxZ + 2 - ccz) <= c + setback; if (ok) lo = c; else hi = c; }
  return lo;
}

/** n points spread evenly by length over runs of {x, z} (a closed bowl starts at a corner's middle). */
function spreadAlong(runs, n) {
  const segs = []; let total = 0;
  for (const run of runs) for (let i = 1; i < run.length; i++) { const a = run[i - 1], c = run[i], l = Math.hypot(c.x - a.x, c.z - a.z); segs.push({ a, c, l, t0: total }); total += l; }
  if (!n || !total) return [];
  const closed = runs.length === 1 && Math.hypot(runs[0][0].x - runs[0].at(-1).x, runs[0][0].z - runs[0].at(-1).z) < 1;
  const out = [], step = closed ? total / n : total / Math.max(1, n - 1), first = closed ? cornerMid(runs[0], total) : 0;
  for (let k = 0; k < n; k++) {
    const t = (first + k * step) % (total + 1e-9), g = segs.find((q) => t <= q.t0 + q.l + 1e-9) || segs.at(-1), u = g.l ? (t - g.t0) / g.l : 0;
    out.push({ x: g.a.x + (g.c.x - g.a.x) * u, z: g.a.z + (g.c.z - g.a.z) * u });
  }
  return out;
}
/** Distance along a closed run to the middle of its first corner (the run starts on the +x side). */
function cornerMid(run, total) {
  let t = 0, best = 0, bestD = Infinity;
  for (let i = 1; i < run.length; i++) { const a = run[i - 1], c = run[i], l = Math.hypot(c.x - a.x, c.z - a.z); const d = Math.abs(Math.abs(a.nx) - Math.abs(a.nz)); if (d < bestD) { bestD = d; best = t; } t += l; }
  return Math.min(best, total);
}

/** Stadium checks (specs.js CHECKS.stadium): what can't be built. opts.field: a field plan to size against. */
export function checkStadiumSpec(s, opts = {}) {
  const out = [], p = planStadium(s, opts.field || null);
  if (s.roof?.on && s.roof.depth > p.back + 1) out.push({ path: 'roof.depth', message: `A ${s.roof.depth} m roof reaches past the front of the stands (they are ${Math.round(p.back)} m deep): it would cover the field.` });
  for (const i of p.issues) if (!out.some((o) => o.path === i.path)) out.push(i);
  return out;
}
