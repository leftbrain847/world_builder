// The town with its walls cut away (web/walls.js): Cutaway drops the buildings between the camera and the person it is
// with to skirting height; Down opens every enterable building near the camera's focus like a dollhouse: its roof and
// walls drop to skirting height and its real room (the same interior, door alignment and seeding as "Go in") stands
// inside its footprint, with the people the sim puts there at their spots, sim-driven bodies walking in and out.
// Buildings are cut in the town's own shader (town.js cutaway: one height per building, no meshes rebuilt). Rooms are
// built a few a frame as the focus moves and freed again as it leaves (WALLS.town radius, hysteresis and budget).
// Used by the street views (street_view.js) and the City view (city_art.js); one module, one look.
import * as THREE from 'three';
import { WALLS, buildingsBetween, openRooms, easeTo } from './walls.js';
import { buildRoomModel, roomMaterials, ROOM_ART } from './interior_view.js';
import { createRoomCut } from './room_cut.js';
import { interiorSpecOf, roomFrame, roomPlacement, assignSpots, activityOf, roomPath, clearPoint, settleCrowd, bodyAt, INSIDE } from './interior_plan.js';
import { makeAgent, goTo, step as navStep, pickColumn } from '../vendor/3d_engine/index.js';
import { CUT_OFF } from './town.js';

const SEAT = { halfWidth: 0.34, over: 0.55 }; // a seat as a tap target (m), as street_view's STREET.inside.seat

/**
 * o: { plan, world: () => world, M (town materials), T (buildTown's result), parent (the group rooms go in, metres),
 * small (phone budgets), indoors(id, placeId) (is this being indoors there, not still on the street; default yes),
 * sittable (spot verbs you can sit on), config (WALLS overrides) }.
 */
export function createDollhouse(o) {
  const C = { ...WALLS, ...(o.config ?? {}), town: { ...WALLS.town, ...(o.config?.town ?? {}) } };
  const { plan, T, parent } = o, W0 = o.world();
  const radius = o.small ? C.town.radius.small : C.town.radius.big, max = o.small ? C.town.max.small : C.town.max.big;
  const sittable = o.sittable ?? ['sit', 'pray', 'drink', 'work'];
  // every enterable building: its room spec, frame and place in the street
  const cands = plan.places.map((pp) => {
    const rec = T.cut.recOf(pp.id), spec = rec && interiorSpecOf(pp, W0.places.find((q) => q.id === pp.id)); if (!spec) return null;
    const r = pp.rect;
    return { id: pp.id, x: (r[0] + r[2]) / 2, z: (r[1] + r[3]) / 2, pp, spec, rec, frame: roomFrame(pp, spec), place: roomPlacement(pp, spec, rec.y0) };
  }).filter(Boolean);
  const byId = new Map(cands.map((c) => [c.id, c]));
  const footprints = plan.footprints;
  const rooms = new Map(); // place id -> open room
  const mats = new Map(); // look -> shared room materials (freed in dispose)
  const target = new Map(); // place id -> cut height above its ground (m) wanted now
  let mode = 'up', openIds = [];
  const skirtOf = (m) => (o.city && m === 'cutaway' ? C.town.cityCut : C.skirt); // how high lowered walls stand
  const matsFor = (spec) => { const k = spec.variant === 'bank' ? 'bank' : spec.kind; if (!mats.has(k)) mats.set(k, roomMaterials(spec, o.M, ROOM_ART, { env: C.town.env })); return mats.get(k).mats; };

  function build(c) {
    const R = buildRoomModel(c.spec, o.M, ROOM_ART, { mats: matsFor(c.spec), lights: false });
    if (!C.town.shadows) R.group.traverse((q) => { if (q.isMesh) q.castShadow = false; }); // half the draw calls: an open room takes the sun's shadow but casts none
    const P = c.place, g = new THREE.Group();
    g.position.set(P.x, P.y + 0.02, P.z); g.rotation.y = P.rot; g.add(R.group);
    const lot = new THREE.Mesh(new THREE.PlaneGeometry(P.lot.w, P.lot.d), R.room.group.getObjectByName('floor')?.material ?? o.M.walk); // the building's whole floor round the room
    { const uv = lot.geometry.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * P.lot.w / ROOM_ART.uvTile, uv.getY(i) * P.lot.d / ROOM_ART.uvTile); } // metre UVs, as the room's own floor
    lot.rotation.set(-Math.PI / 2, 0, 0); const lg = new THREE.Group(); lg.position.set(P.lot.x, P.y + 0.012, P.lot.z); lg.rotation.y = P.rot; lg.add(lot); lot.receiveShadow = true;
    parent.add(g, lg);
    const cut = createRoomCut(R.room, { ...C, skirt: skirtOf(mode) });
    cut.snap({ x: 0, z: 0 }, 'down');
    return { id: c.id, c, R, g, lg, cut, folk: new Map(), first: true, cutAt: null };
  }
  function close(r) { r.R.dispose(); r.g.removeFromParent(); r.lg.removeFromParent(); r.lg.children[0].geometry.dispose(); rooms.delete(r.id); }

  // ---- the people in an open room (as street_view's room: spots from the sim, walking in from the door and out again)
  const follow = (f, pts) => { f.route = pts.length ? pts : null; f.agent.fixed = false; if (f.route) goTo(f.agent, f.route[0].x, f.route[0].z, 'walk'); };
  const next = (f) => { if (f.route && f.route.length > 1) { f.route.shift(); goTo(f.agent, f.route[0].x, f.route[0].z); return false; } f.route = null; return true; };
  function settle(f) { const a = f.agent, s = f.a; a.dest = null; a.fixed = true; a.heading = s.heading; if (s.pose === 'sit') { a.x = s.seat.x; a.z = s.seat.z; f.seated = true; } else { a.x = s.x; a.z = s.z; } }
  function syncRoom(r, w, hour) {
    const R = r.R, place = w.places.find((q) => q.id === r.id), here = new Set(), door = R.room.door.inside;
    for (const b of w.beings) if (!b.gone && b.at === r.id && b.goal === r.id && (o.indoors?.(b.id, r.id) ?? true)) here.add(b.id);
    for (const f of r.folk.values()) if (!here.has(f.id) && !f.leaving) { f.leaving = true; f.seated = false; follow(f, roomPath(R.grid, f.agent, door)); }
    const fresh = [...here].filter((id) => !r.folk.has(id)).slice(0, Math.max(0, INSIDE.cap - r.folk.size)).map((id) => ({ id, activity: activityOf(w.beings.find((b) => b.id === id), place, hour) }));
    if (fresh.length) {
      const live = [...r.folk.values()].filter((f) => !f.leaving);
      for (const a of assignSpots(R.room, fresh, { taken: live.map((f) => f.a.spot).filter(Boolean), at: live.map((f) => bodyAt(f.a)) })) {
        const d = clearPoint(R.grid, [...r.folk.values()].map((q) => q.agent), door.x, door.z);
        const f = { id: a.id, a, agent: makeAgent({ x: d.x, z: d.z, heading: Math.PI, id: a.id }), route: null, seated: false, leaving: false };
        if (r.first) settle(f); else follow(f, roomPath(R.grid, f.agent, a));
        r.folk.set(a.id, f);
      }
    }
    r.first = false;
  }
  function stepRoom(r, dt) {
    const agents = [...r.folk.values()].map((f) => f.agent); if (!agents.length) return;
    const done = new Set(navStep(agents, dt, r.R.room.bounds[0]));
    settleCrowd(agents, r.R.grid);
    const near = (f) => !f.leaving && f.route?.length === 1 && Math.hypot(f.agent.x - f.a.x, f.agent.z - f.a.z) < 0.7;
    for (const f of [...r.folk.values()]) {
      if ((done.has(f.agent) && next(f)) || (near(f) && f.agent.dest)) { f.route = null; if (f.leaving) r.folk.delete(f.id); else settle(f); }
      else if (f.leaving && done.has(f.agent)) r.folk.delete(f.id);
    }
  }

  let lastSync = -1e9;
  return {
    get mode() { return mode; },
    /** The ids of the buildings whose rooms are open now (nearest the focus first). */
    get open() { return [...rooms.keys()]; },
    /** Is any building cut now (the street camera's clamp lets go of buildings while it is). */
    get cutting() { return mode !== 'up'; },
    setMode(m) {
      if (m === mode) return;
      const skirtChange = skirtOf(m) !== skirtOf(mode);
      mode = m;
      if (m === 'up' || skirtChange) for (const r of [...rooms.values()]) close(r); // rooms built for another wall height
    },
    /**
     * Each frame. dt: real seconds (the walls move even while the game is paused); sdt: the street's seconds (people);
     * focus: { x, z } (Down: rooms open round it); cam, look: { x, y, z } (Cutaway: what stands between them); now: ms;
     * hour: the game's hour. o.city: the City view (no person to cut toward: Cutaway opens rooms with walls at cityCut).
     */
    update({ dt, sdt = dt, focus, cam, look, now, hour = 12 }) {
      target.clear();
      const rooms_ = mode === 'down' || (mode === 'cutaway' && o.city);
      let between = null;
      if (mode === 'cutaway' && !o.city && cam && look) { // the buildings in the way drop; those with a room open it too (kept a moment after, so a swinging camera doesn't rebuild them)
        between = buildingsBetween(footprints, cam, look, C.town.pad);
        for (const id of between) { target.set(id, C.skirt); const r = rooms.get(id); if (r) r.seen = now; }
        for (const r of rooms.values()) if (now - (r.seen ?? 0) < C.town.grace * 1000) target.set(r.id, C.skirt);
      }
      if (between) {
        const want = new Set([...rooms.keys()].filter((id) => target.has(id)));
        for (const id of between) if (byId.has(id) && want.size < max) want.add(id);
        for (const r of [...rooms.values()]) if (!want.has(r.id)) close(r);
        let built = 0;
        for (const id of want) if (!rooms.has(id) && built < C.town.builds) { const r = build(byId.get(id)); r.seen = now; rooms.set(id, r); built++; lastSync = -1e9; }
      } else if (rooms_ && focus) {
        openIds = openRooms(cands, focus, [...rooms.keys()], { radius, hyst: C.town.hyst, max });
        const want = new Set(openIds);
        for (const r of [...rooms.values()]) if (!want.has(r.id)) close(r);
        let built = 0;
        for (const id of openIds) if (!rooms.has(id) && built < C.town.builds) { rooms.set(id, build(byId.get(id))); built++; lastSync = -1e9; }
        const h = skirtOf(mode);
        for (const id of rooms.keys()) target.set(id, h);
      } else if (rooms.size) for (const r of [...rooms.values()]) close(r);
      // ease every building's cut toward its target (from just over its roof, so the drop is seen)
      let any = false;
      for (const c of cands) {
        const i = c.rec.idx, top = c.rec.y0 + c.rec.h + 2, want = target.has(c.id) ? c.rec.y0 + target.get(c.id) : top;
        let h = T.cut.heights[i]; if (h >= CUT_OFF) { if (!target.has(c.id)) continue; h = top; }
        h = easeTo(h, want, dt, C); if (!target.has(c.id) && h >= top - 0.01) h = CUT_OFF;
        T.cut.heights[i] = h; if (h < CUT_OFF) any = true;
      }
      // Cutaway may cut a building without a room (a works yard, a house row): the same uniform, the same discard
      for (const f of footprints) { if (byId.has(f.placeId)) continue; const rec = T.cut.recOf(f.placeId); if (!rec) continue;
        const i = rec.idx, top = rec.y0 + rec.h + 2, want = target.has(f.placeId) ? rec.y0 + target.get(f.placeId) : top;
        let h = T.cut.heights[i]; if (h >= CUT_OFF) { if (!target.has(f.placeId)) continue; h = top; }
        h = easeTo(h, want, dt, C); if (!target.has(f.placeId) && h >= top - 0.01) h = CUT_OFF; T.cut.heights[i] = h; if (h < CUT_OFF) any = true; }
      T.cut.set(any);
      // the people inside
      if (rooms.size && now - lastSync > (o.syncEvery ?? 300)) { lastSync = now; const w = o.world(); for (const r of rooms.values()) syncRoom(r, w, hour); }
      if (sdt > 0) for (const r of rooms.values()) stepRoom(r, sdt);
    },
    /** Who is drawn in the open rooms: crowd items (town.js createCrowd draw) in street metres. sc(b): their scale. */
    items(B, sc, camPos) {
      const out = [];
      for (const r of rooms.values()) {
        const { frame: F, place: P, spec } = r.c, y = P.y + 0.02;
        for (const f of r.folk.values()) {
          const b = B(f.id); if (!b) continue;
          const a = f.agent, p = F.toStreet(a.x, a.z), at = !f.route && !f.leaving;
          const bed = f.seated && f.a.verb === 'sleep' ? (() => { const q = F.toStreet(f.a.seat.x, f.a.seat.z); return { x: q.x, z: q.z, top: y + f.a.seat.y, head: F.hToStreet(f.a.heading + Math.PI) }; })() : null;
          out.push({ b, x: p.x, y, z: p.z, heading: F.hToStreet(a.heading), speed: a.moving ? a.speed : 0, sc: sc(b), sit: f.seated ? f.a.seat.y : null, legs: f.seated ? f.a.legs : null,
            front: f.seated ? f.a.legs : null, bed, lookAt: null, ctx: { activity: f.a.activity, verb: at ? f.a.verb : null, room: spec.kind, variant: spec.variant }, d: camPos ? Math.hypot(p.x - camPos.x, p.z - camPos.z) : 0, place: r.id });
        }
      }
      return out;
    },
    /** The being ids drawn in the open rooms (the City view leaves them out of its street crowd). */
    held() { const s = new Set(); for (const r of rooms.values()) for (const id of r.folk.keys()) s.add(id); return s; },
    /** A tap on the open rooms: { kind: 'person', id, place } | { kind: 'seat', place, name } | null. */
    pick(cam, ndc) {
      const people = [], seats = [];
      for (const r of rooms.values()) {
        const { frame: F, place: P } = r.c, y = P.y + 0.02, taken = new Set([...r.folk.values()].filter((f) => !f.leaving).map((f) => f.a.spot));
        for (const f of r.folk.values()) { const p = F.toStreet(f.agent.x, f.agent.z); people.push({ x: p.x, y, z: p.z, kind: 'person', id: f.id, place: r.id }); }
        for (const s of r.R.room.spots) if (s.seat && sittable.includes(s.verb) && !taken.has(s.name)) { const p = F.toStreet(s.seat.x, s.seat.z); seats.push({ x: p.x, y, z: p.z, halfWidth: SEAT.halfWidth, height: s.seat.y + SEAT.over, kind: 'seat', place: r.id, name: s.name }); }
      }
      const who = pickColumn(cam, people, ndc); if (who) return who;
      return pickColumn(cam, seats, ndc);
    },
    /** For tests and screenshots: the open rooms and who is in them. */
    debug() { return [...rooms.values()].map((r) => ({ id: r.id, kind: r.c.spec.kind, folk: r.folk.size, at: { x: +r.c.place.x.toFixed(2), z: +r.c.place.z.toFixed(2), rot: r.c.place.rot }, walls: [...r.cut.heights] })); },
    cands: () => cands.map((c) => ({ id: c.id, x: c.x, z: c.z })),
    dispose() { for (const r of [...rooms.values()]) close(r); for (const m of mats.values()) for (const x of m.own) x.dispose(); mats.clear(); for (const c of cands) T.cut.heights[c.rec.idx] = CUT_OFF; T.cut.set(false); },
  };
}
