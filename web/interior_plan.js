// Inside a place: which room kit it gets, how big, who sits where, how people walk round the furniture and where you
// come out again. Pure (no three.js, no DOM): it runs in node tests. The room itself is the 3D engine's buildInterior
// (vendor/3d_engine/interiors.js); its frame is the room's own: floor at y = 0, centred on x = 0, z = 0, the entrance
// in the front wall (+z) and you walk in facing -z. Seen from the street the facade's +x is the room's +x, so the
// inside door sits where the outside one does.
import './engine_kit.js'; // the engine starts empty: register the 1924 kit first
import { interiorFor } from '../vendor/3d_engine/interiors.js';
import { NAV, isBusy } from '../vendor/3d_engine/nav.js';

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
  space: NAV.avoid.radius, // m: nobody is placed closer than this to anyone else (the nav crowd's personal space)
  settle: 8, // passes of pushing people apart after each step
  legs: { look: 0.9, half: 0.24, open: ['table', 'desk'] }, // seated: how far ahead (m) and how wide to look for what the knees meet; what has room under it
  cap: 28, // people drawn inside at most
  grid: 0.1, // m: the walk grid inside (the room kit places its spots on a grid this fine)
  body: 0.16, // m: kept from furniture (between pews there is only half a metre)
  enter: { reach: 0.6, facing: 0.5 }, // walking into a door: this close to it (m), heading this straight at it (cos)
  leave: { band: 0.35, facing: 0.5 }, // walking out: within this of the front wall's walk limit, heading out
  // the Explore ghost floats through walls: this far (m) inside a room's walls it goes in, this far outside them it
  // comes back out (the gap between is hysteresis, so hovering on a wall line doesn't flicker between scenes)
  ghost: { enter: 0.3, leave: 0.3 },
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

/**
 * Where a place's room sits in the street, for the Explore ghost: maps between street metres and the room's own frame
 * (floor centred on 0, 0, front wall at +z = d / 2). The room is lined up on the door: the facade's door and the
 * room's door are the same point, and the facade's +x is the room's +x, so a room smaller than its block (one flat of
 * a tenement) takes the part of the block round the door. spec: interiorSpecOf's result.
 * Returns { id, rot, rect (the room in its own frame), toRoom(x, z), toStreet(x, z), hToRoom(h), hToStreet(h) }.
 */
export function roomFrame(planPlace, spec) {
  const F = planPlace.facade, along = planPlace.door.along, rot = planPlace.rot ?? 0, c = Math.cos(rot), s = Math.sin(rot);
  const dx0 = spec.doorX - along, dz0 = spec.d / 2; // facade-local -> room: x + dx0, z + dz0
  return {
    id: planPlace.id, rot,
    rect: { minX: -spec.w / 2, maxX: spec.w / 2, minZ: -spec.d / 2, maxZ: spec.d / 2 },
    toRoom(x, z) { const dx = x - F.x, dz = z - F.z; return { x: dx * c - dz * s + dx0, z: dx * s + dz * c + dz0 }; },
    toStreet(x, z) { const p = F.toWorld(x - dx0, z - dz0); return { x: p.x, z: p.z }; },
    hToRoom: (h) => h - rot,
    hToStreet: (h) => h + rot,
  };
}

/**
 * Where a place's room stands in the town, as a rigid transform of the room's own frame: the room's origin at street
 * (x, z), turned by rot about y (three.js rotation.y; a heading h in the room is h + rot in the street), the same map
 * as roomFrame's toStreet. Also the facade's whole lot ({ x, z, w, d }: centre and size in the facade's frame turned by
 * rot), which the dollhouse floors under the room. y: the building's ground (the kerb it stands on).
 */
export function roomPlacement(planPlace, spec, y = 0) {
  const f = roomFrame(planPlace, spec), o = f.toStreet(0, 0), F = planPlace.facade, lot = F.toWorld(0, -F.d / 2);
  return { x: o.x, y, z: o.z, rot: f.rot, lot: { x: lot.x, z: lot.z, w: F.w, d: F.d } };
}

const inRectM = (r, p, m) => p.x > r.minX - m && p.x < r.maxX + m && p.z > r.minZ - m && p.z < r.maxZ + m;

/**
 * Which room the ghost at street point (x, z) is in: the place id, or null. current: the room it is in now (or null).
 * It stays in the current room until it is more than C.ghost.leave outside its walls, and goes into a room only once
 * more than C.ghost.enter inside them.
 */
export function ghostRoom(frames, x, z, current = null, C = INSIDE) {
  const p = { x, z };
  if (current != null) { const f = frames.find((q) => q.id === current); if (f && inRectM(f.rect, f.toRoom(x, z), C.ghost.leave)) return current; }
  for (const f of frames) if (f.id !== current && inRectM(f.rect, f.toRoom(p.x, p.z), -C.ghost.enter)) return f.id;
  return null;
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

/** Where a placed person's body is: on the seat when sitting, else at the spot. */
export const bodyAt = (a) => (a.pose === 'sit' && a.seat ? { x: a.seat.x, z: a.seat.z } : { x: a.x, z: a.z });
const clear = (list, p, r) => list.every((q) => Math.hypot(q.x - p.x, q.z - p.z) >= r - 1e-9);

/**
 * Who goes where. room: buildInterior's result (spots, furniture, bounds, door). people: [{ id, activity }].
 * held: { taken: spot names already held, at: [{x, z}] where people (you included) already are }. Nobody gets a spot
 * that's taken, or one closer than C.space to anyone. Returns [{ id, activity, verb, pose: 'sit' | 'stand', x, z,
 * heading, seat? ({x, y, z}), legs? (see legRoom), spot (name or null) }], in people's id order; at most C.cap.
 */
export function assignSpots(room, people, held = {}, C = INSIDE) {
  const used = new Set(held.taken ?? []), out = [], stands = standingPoints(room, C), at = [...(held.at ?? held.standing ?? [])];
  const facing = (x, z) => Math.atan2(room.door.inside.x - x, room.door.inside.z - z) + Math.PI; // loosely toward the back of the room
  const apart = Math.max(C.space, C.stand.apart);
  for (const pp of [...people].sort((a, b) => a.id - b.id).slice(0, C.cap)) {
    let got = null;
    for (const verb of C.prefer[pp.activity] ?? C.prefer.visit) {
      const free = room.spots.filter((s) => s.verb === verb && !used.has(s.name));
      for (let k = 0; k < free.length && !got; k++) { // from a per-person start, the first spot clear of everyone
        const s = free[(hash(pp.id) + k) % free.length], sit = !!s.seat && C.seated.includes(s.verb);
        if (clear(at, sit ? s.seat : s, C.space)) got = s;
      }
      if (got) break;
    }
    if (got) {
      used.add(got.name);
      const sit = !!got.seat && C.seated.includes(got.verb);
      const a = { id: pp.id, activity: pp.activity, verb: got.verb, pose: sit ? 'sit' : 'stand', x: got.x, z: got.z, heading: got.heading, ...(sit ? { seat: { ...got.seat }, legs: legRoom(room, got.seat, got.heading, C) } : {}), spot: got.name };
      out.push(a); at.push(bodyAt(a));
      continue;
    }
    const p = stands.find((q) => clear(at, q, apart));
    if (!p) continue; // the room is full
    at.push(p);
    out.push({ id: pp.id, activity: pp.activity, verb: 'stand', pose: 'stand', x: p.x, z: p.z, heading: facing(p.x, p.z), spot: null });
  }
  return out;
}

/**
 * What a seated person's knees meet: the nearest furniture ahead of the seat (not the seat's own piece).
 * Returns { ahead (m from the seat point to its face; Infinity when clear), top (its height), open (room under it,
 * like a table) }.
 */
export function legRoom(room, seat, heading, C = INSIDE) {
  const L = C.legs, fx = Math.sin(heading), fz = Math.cos(heading);
  let best = { ahead: Infinity, top: 0, open: true };
  for (const f of room.furniture) {
    const b = f.box; if (seat.x > b.minX && seat.x < b.maxX && seat.z > b.minZ && seat.z < b.maxZ) continue; // the seat itself
    for (let t = 0; t <= L.look + 1e-9; t += 0.02) {
      const x = seat.x + fx * t, z = seat.z + fz * t, sx = fz * L.half, sz = -fx * L.half;
      if ([0, -1, 1].some((k) => { const px = x + sx * k, pz = z + sz * k; return px > b.minX && px < b.maxX && pz > b.minZ && pz < b.maxZ; })) {
        if (t < best.ahead) best = { ahead: +t.toFixed(2), top: f.top, open: L.open.includes(f.kind) };
        break;
      }
    }
  }
  return best;
}

/**
 * Keep people out of each other after a nav step: pushes apart anyone closer than r (people at their spots, seated
 * or standing, are fixed and never pushed), and keeps walkers off the furniture (G: roomGrid). agents: nav agents.
 */
export function settleCrowd(agents, G, C = INSIDE, r = C.space) {
  const live = agents.filter((a) => !isBusy(a));
  for (let pass = 0; pass < C.settle; pass++) {
    let moved = false;
    for (let i = 0; i < live.length; i++) for (let j = i + 1; j < live.length; j++) {
      const a = live[i], b = live[j]; if (a.fixed && b.fixed) continue;
      let ox = a.x - b.x, oz = a.z - b.z, d = Math.hypot(ox, oz);
      if (d >= r) continue;
      if (d < 1e-6) { ox = Math.sin((i + 1) * 2.4); oz = Math.cos((i + 1) * 2.4); d = 1; } // exactly on top: a fixed sideways split
      const push = r - Math.hypot(a.x - b.x, a.z - b.z) + 1e-4, ux = ox / d, uz = oz / d;
      if (!a.fixed && !b.fixed) { a.x += ux * push / 2; a.z += uz * push / 2; b.x -= ux * push / 2; b.z -= uz * push / 2; }
      else if (!a.fixed) { a.x += ux * push; a.z += uz * push; } else { b.x -= ux * push; b.z -= uz * push; }
      moved = true;
    }
    for (const a of live) if (!a.fixed) { const q = nearestFree(G, a.x, a.z); if (q.x !== a.x || q.z !== a.z) { a.x = q.x; a.z = q.z; moved = true; } }
    if (!moved) break;
  }
}

/** The nearest point to (x, z) that's clear of everyone in at (r m) and of the furniture: where you can be put down. */
export function clearPoint(G, at, x, z, C = INSIDE, r = C.space) {
  const p = nearestFree(G, x, z); if (clear(at, p, r)) return p;
  for (let ring = 1; ring < 40; ring++) for (let k = 0; k < 12; k++) {
    const a = (k / 12) * Math.PI * 2, q = nearestFree(G, x + Math.sin(a) * ring * G.g * 2, z + Math.cos(a) * ring * G.g * 2);
    if (clear(at, q, r)) return q;
  }
  return p;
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
