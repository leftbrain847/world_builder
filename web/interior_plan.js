// Inside a place: which room kit it gets, how big, who sits where, how people walk round the furniture and where you
// come out again. Pure (no three.js, no DOM): it runs in node tests. The room itself is the 3D engine's buildInterior
// (vendor/3d_engine/interiors.js); its frame is the room's own: floor at y = 0, centred on x = 0, z = 0, the entrance
// in the front wall (+z) and you walk in facing -z. Seen from the street the facade's +x is the room's +x, so the
// inside door sits where the outside one does.
import { interiorFor } from '../vendor/3d_engine/interiors.js';

export const INSIDE = {
  // extra words for interiorFor, by the lens's place key, where the place's own props and name don't say enough
  tags: { clarion: ['newspaper'], warehouse: ['warehouse'], ironworks: ['ironworks'], backroom: ['speakeasy'] },
  wallGap: { w: 0.3, d: 0.6 }, // m: the room is this much smaller than the facade's footprint (walls, the shopfront)
  max: { home: { w: 6.5, d: 6.5 }, church: { w: 12, d: 14 }, workshop: { w: 15, d: 13 }, any: { w: 13, d: 12 } }, // m: one flat of a tenement, not the whole block
  height: { home: 2.9, diner: 3.4, bar: 3.6, shop: 3.4, office: 3.6, bank: 4.2, city_hall: 4.4, church: 7.2, workshop: 5.0 },
  seed: 1924, // the room's furniture seed is this plus 7919 x the place id: the same room every visit
  night: [22, 6], // hours [from, to) when people at home go to bed
  // which spot verbs suit what someone is doing there, best first; nobody fitting gets a free place to stand
  prefer: {
    work: ['serve', 'work', 'stand'], sleep: ['sleep', 'sit'], home: ['sit', 'work', 'stand'], pray: ['pray', 'sit'],
    eat: ['sit', 'drink'], drink: ['drink', 'sit', 'stand'], visit: ['shop', 'stand', 'sit'],
  },
  seated: ['sit', 'pray', 'drink', 'sleep', 'work'], // verbs whose spot, when it has a seat, is sat on
  stand: { step: 0.9, keep: 0.35, apart: 0.75, door: 1.3 }, // free places to stand: grid step, gap to furniture, to each other, to the door (m)
  cap: 28, // people drawn inside at most
  grid: 0.1, // m: the walk grid inside (the room kit places its spots on a grid this fine)
  body: 0.16, // m: kept from furniture (between pews there is only half a metre)
  enter: { reach: 0.6, facing: 0.5 }, // walking into a door: this close to it (m), heading this straight at it (cos)
  leave: { band: 0.35, facing: 0.5 }, // walking out: within this of the front wall's walk limit, heading out
};

const hash = (n) => (Math.imul(n ^ (n >>> 16), 2246822507) ^ Math.imul(n, 3266489909)) >>> 0;

/**
 * The room for a place, or null (open places have no inside). planPlace: town_plan's place; worldPlace: the sim's.
 * Returns { kind, variant, w, d, h, doorX, seed } ready for buildInterior(kind, spec, materials, seed).
 */
export function interiorSpecOf(planPlace, worldPlace, C = INSIDE) {
  if (!planPlace?.door || !planPlace.facade) return null;
  const { kind, variant = null } = interiorFor({ props: worldPlace?.props ?? [], tags: C.tags[planPlace.key] ?? [], name: worldPlace?.name ?? planPlace.name });
  const cap = C.max[kind] ?? C.max.any, F = planPlace.facade;
  const w = Math.min(cap.w, F.w - C.wallGap.w), d = Math.min(cap.d, F.d - C.wallGap.d);
  const h = C.height[variant] ?? C.height[kind] ?? C.height.shop;
  const doorX = planPlace.door.along * (w / F.w); // the facade's door, scaled into a room narrower than the block
  return { kind, variant, w: +w.toFixed(2), d: +d.toFixed(2), h, doorX: +doorX.toFixed(2), seed: C.seed + 7919 * planPlace.id };
}

/** What someone is doing at a place: 'work' | 'sleep' | 'home' | 'pray' | 'eat' | 'drink' | 'visit'. hour: 0-24. */
export function activityOf(b, place, hour, C = INSIDE) {
  if (b.work === place.id) return 'work';
  if (b.home === place.id) return hour >= C.night[0] || hour < C.night[1] ? 'sleep' : 'home';
  const props = place.props ?? [];
  if (props.includes('faith')) return 'pray';
  if (props.includes('food')) return 'eat';
  if (props.includes('leisure')) return 'drink';
  return 'visit';
}

const inBox = (b, x, z, m) => x > b.minX - m && x < b.maxX + m && z > b.minZ - m && z < b.maxZ + m;

/** Free places to stand in a room (not on furniture, not in the doorway), in a fixed shuffled order. */
export function standingPoints(room, C = INSIDE) {
  const S = C.stand, b = room.bounds[0], out = [];
  for (let x = b.minX + S.step / 2; x <= b.maxX; x += S.step) for (let z = b.minZ + S.step / 2; z <= b.maxZ; z += S.step) {
    if (room.furniture.some((f) => inBox(f.box, x, z, S.keep))) continue;
    if (Math.hypot(x - room.door.inside.x, z - room.door.inside.z) < S.door) continue;
    out.push({ x: +x.toFixed(3), z: +z.toFixed(3) });
  }
  return out.map((p, i) => ({ p, k: hash(i * 977 + 13) })).sort((a, c) => a.k - c.k).map((q) => q.p);
}

/**
 * Who goes where. room: buildInterior's result (spots, furniture, bounds, door). people: [{ id, activity }].
 * held: { taken: spot names already held (by you, by people already placed), standing: [{x, z}] where people already
 * stand }. Returns [{ id, activity, verb, pose: 'sit' | 'stand', x, z, heading, seat? ({x, y, z}), spot (name or
 * null) }], in people's id order; at most C.cap.
 */
export function assignSpots(room, people, held = {}, C = INSIDE) {
  const used = new Set(held.taken ?? []), out = [], stands = standingPoints(room, C), standing = [...(held.standing ?? [])];
  const facing = (x, z) => Math.atan2(room.door.inside.x - x, room.door.inside.z - z) + Math.PI; // loosely toward the back of the room
  for (const pp of [...people].sort((a, b) => a.id - b.id).slice(0, C.cap)) {
    let got = null;
    for (const verb of C.prefer[pp.activity] ?? C.prefer.visit) {
      const free = room.spots.filter((s) => s.verb === verb && !used.has(s.name));
      if (!free.length) continue;
      got = free[hash(pp.id) % free.length]; break;
    }
    if (got) {
      used.add(got.name);
      const sit = !!got.seat && C.seated.includes(got.verb);
      out.push({ id: pp.id, activity: pp.activity, verb: got.verb, pose: sit ? 'sit' : 'stand', x: got.x, z: got.z, heading: got.heading, ...(sit ? { seat: { ...got.seat } } : {}), spot: got.name });
      continue;
    }
    const p = stands.find((q) => !standing.some((s) => Math.hypot(s.x - q.x, s.z - q.z) < C.stand.apart));
    if (!p) continue; // the room is full
    standing.push(p);
    out.push({ id: pp.id, activity: pp.activity, verb: 'stand', pose: 'stand', x: p.x, z: p.z, heading: facing(p.x, p.z), spot: null });
  }
  return out;
}

/** Where you come out: on the pavement at the place's door, facing the street. */
export function exitPoint(planPlace) {
  const d = planPlace.door;
  return { x: d.sx, z: d.sz, heading: Math.atan2(d.nx, d.nz), placeId: planPlace.id };
}

/** Did someone walking on the street just walk into a door? Returns that door's place id, or null. */
export function doorWalkedInto(doors, a, C = INSIDE) {
  if (!a.moving) return null;
  const fx = Math.sin(a.heading), fz = Math.cos(a.heading);
  for (const d of doors) {
    if (Math.hypot(a.x - d.x, a.z - d.z) > C.enter.reach) continue;
    if (-(fx * d.nx + fz * d.nz) >= C.enter.facing) return d.placeId;
  }
  return null;
}

/** Is someone inside walking out through the front door? room: buildInterior's result. */
export function walkingOut(room, a, C = INSIDE) {
  if (!a.moving) return false;
  const b = room.bounds[0], d = room.door;
  return a.z >= b.maxZ - C.leave.band && Math.abs(a.x - d.x) < d.width / 2 && Math.cos(a.heading) >= C.leave.facing;
}

// ---------------------------------------------------------------- walking round the furniture
/** The room's walk grid: cells clear of furniture by a person's half width. */
export function roomGrid(room, C = INSIDE) {
  const b = room.bounds[0], g = C.grid;
  const nx = Math.max(1, Math.round((b.maxX - b.minX) / g) + 1), nz = Math.max(1, Math.round((b.maxZ - b.minZ) / g) + 1);
  const free = new Uint8Array(nx * nz);
  for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
    const x = b.minX + i * g, z = b.minZ + j * g;
    free[j * nx + i] = room.furniture.some((f) => inBox(f.box, x, z, C.body)) ? 0 : 1;
  }
  return { nx, nz, g, x0: b.minX, z0: b.minZ, free };
}
const at = (G, x, z) => [Math.max(0, Math.min(G.nx - 1, Math.round((x - G.x0) / G.g))), Math.max(0, Math.min(G.nz - 1, Math.round((z - G.z0) / G.g)))];
const ok = (G, i, j) => i >= 0 && j >= 0 && i < G.nx && j < G.nz && G.free[j * G.nx + i] === 1;
const pt = (G, i, j) => ({ x: G.x0 + i * G.g, z: G.z0 + j * G.g });

/** The nearest free point of the room to (x, z) (the point itself, clamped into the room, when it is free). */
export function nearestFree(G, x, z) {
  const [ci, cj] = at(G, x, z);
  if (ok(G, ci, cj)) { const b = { x: G.x0, z: G.z0, X: G.x0 + (G.nx - 1) * G.g, Z: G.z0 + (G.nz - 1) * G.g }; return { x: Math.max(b.x, Math.min(b.X, x)), z: Math.max(b.z, Math.min(b.Z, z)) }; }
  for (let r = 1; r < Math.max(G.nx, G.nz); r++) {
    let best = null, bd = Infinity;
    for (let j = cj - r; j <= cj + r; j++) for (let i = ci - r; i <= ci + r; i++) {
      if (Math.max(Math.abs(i - ci), Math.abs(j - cj)) !== r || !ok(G, i, j)) continue;
      const p = pt(G, i, j), d = Math.hypot(p.x - x, p.z - z); if (d < bd) { bd = d; best = p; }
    }
    if (best) return best;
  }
  return { x, z };
}

/** A route inside the room from a to b round the furniture: [{x, z}, ...] without a, ending at b (or the nearest free point). */
export function roomPath(G, a, b) {
  const s = nearestFree(G, a.x, a.z), e = nearestFree(G, b.x, b.z);
  const [si, sj] = at(G, s.x, s.z), [ei, ej] = at(G, e.x, e.z);
  const N = G.nx * G.nz, gs = new Float32Array(N).fill(Infinity), from = new Int32Array(N).fill(-1), done = new Uint8Array(N);
  const start = sj * G.nx + si, goal = ej * G.nx + ei, heap = [];
  const push = (f, k) => { heap.push([f, k]); let i = heap.length - 1; while (i > 0) { const q = (i - 1) >> 1; if (heap[q][0] <= heap[i][0]) break; [heap[q], heap[i]] = [heap[i], heap[q]]; i = q; } };
  const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
  gs[start] = 0; push(0, start);
  while (heap.length) {
    const [, k] = pop(); if (done[k]) continue; done[k] = 1; if (k === goal) break;
    const i = k % G.nx, j = (k - i) / G.nx;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      if (!di && !dj) continue; const ni = i + di, nj = j + dj; if (!ok(G, ni, nj)) continue;
      if (di && dj && (!ok(G, i + di, j) || !ok(G, i, j + dj))) continue;
      const nk = nj * G.nx + ni, ng = gs[k] + (di && dj ? Math.SQRT2 : 1);
      if (ng < gs[nk]) { gs[nk] = ng; from[nk] = k; push(ng + Math.hypot(ni - ei, nj - ej), nk); }
    }
  }
  if (!done[goal]) return [e];
  const cells = []; for (let k = goal; k !== -1; k = from[k]) cells.push(k); cells.reverse();
  const pts = cells.map((k) => pt(G, k % G.nx, Math.floor(k / G.nx)));
  const clear = (p, q) => { const n = Math.ceil(Math.hypot(q.x - p.x, q.z - p.z) / (G.g * 0.5)) + 1; for (let t = 0; t <= n; t++) { const [i, j] = at(G, p.x + (q.x - p.x) * t / n, p.z + (q.z - p.z) * t / n); if (!ok(G, i, j)) return false; } return true; };
  const out = []; let from0 = s;
  for (let k = 1; k < pts.length; k++) if (!clear(from0, pts[k])) { out.push(pts[k - 1]); from0 = pts[k - 1]; }
  out.push(e);
  return out;
}

/** The camera inside: keep it in the room (gap m from walls and ceiling); when that pulls it in close, raise it. */
export function roomCamera(room, from, to, gap = 0.25, rise = 0.9) {
  const ix = room.size.w / 2 - 0.15 - gap, iz = room.size.d / 2 - 0.15 - gap, top = room.size.h - gap;
  let t = 1; const dx = to.x - from.x, dz = to.z - from.z;
  if (dx > 1e-9 && from.x + dx > ix) t = Math.min(t, (ix - from.x) / dx);
  if (dx < -1e-9 && from.x + dx < -ix) t = Math.min(t, (-ix - from.x) / dx);
  if (dz > 1e-9 && from.z + dz > iz) t = Math.min(t, (iz - from.z) / dz);
  if (dz < -1e-9 && from.z + dz < -iz) t = Math.min(t, (-iz - from.z) / dz);
  t = Math.max(0, t);
  const y = from.y + (to.y - from.y) * t + (1 - t) * rise; // pulled in: look down a little more steeply
  return { x: from.x + dx * t, y: Math.max(0.3, Math.min(top, y)), z: from.z + dz * t };
}
