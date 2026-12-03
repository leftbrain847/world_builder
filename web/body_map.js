// What a body does comes from what the sim says the being is doing. Pure (no three.js, no DOM): it runs in node tests.
// - bodyFor(ctx): a being's activity (interior_plan.activityOf), the verb of the spot it holds, the room kind, a talk or
//   an event it is in -> a behaviour: a mocap clip underneath and procedural layers over it (web/body_pose.js).
// - blend(): layer weights ease in and out over BODY.blend seconds, so a body never pops from one pose to another.
// - cycle(), wave(): seeded, clock-driven rhythms (a cup raised every few seconds, a broom swept): same seed and time,
//   same pose. No Math.random, no wall clock: callers pass the time.
// - createTalks(): reads the sim for who is talking to whom now (an encounter shows as a bond's `met` going up).
// Unknown activities, verbs and events fall back to idle.
import { peekBond } from '../engine/mold.js';

export const BODY = {
  blend: 0.3, // s: a layer eases fully in (or out) over this long
  fallback: 'idle',
  // behaviours: the clip underneath (a mocap clip every townsperson has: walk, walk2, idle, talk, run) and the
  // procedural layers over it, in the order they apply. look: what the head turns to ('partner' | 'player' | 'down').
  // prop: what's in the hands (body_pose.js PROPS). gesture: how big the talking hands are (1 = the talk clip as is).
  behaviours: {
    idle: { clip: 'idle', layers: [], look: 'player' },
    walk: { clip: 'walk', layers: [] },
    talk: { clip: 'talk', layers: ['hand_talk'], look: 'partner', gesture: 1 },
    argue: { clip: 'talk', layers: ['point'], look: 'partner', gesture: 1.5 },
    give: { clip: 'idle', layers: ['give'], look: 'partner', prop: 'bills' },
    lift: { clip: 'idle', layers: ['lift'], look: 'away' },
    fight: { clip: 'idle', layers: ['guard'], look: 'partner' },
    sit: { clip: 'idle', layers: ['sit', 'lap'], look: 'player' },
    sit_talk: { clip: 'idle', layers: ['sit', 'lap', 'hand_talk'], look: 'partner' },
    eat: { clip: 'idle', layers: ['sit', 'table', 'drink'], look: 'player', prop: 'cup' },
    drink: { clip: 'idle', layers: ['sit', 'table', 'drink'], prop: 'cup' },
    drink_stand: { clip: 'idle', layers: ['lean', 'drink'], prop: 'cup' },
    lean: { clip: 'idle', layers: ['lean'], look: 'player' },
    kneel: { clip: 'idle', layers: ['kneel', 'pray'], look: 'down' },
    pray_sit: { clip: 'idle', layers: ['sit', 'pray'], look: 'down' },
    write: { clip: 'idle', layers: ['sit', 'write'], look: 'down', prop: 'pen' },
    write_stand: { clip: 'idle', layers: ['write'], look: 'down', prop: 'pen' },
    serve: { clip: 'idle', layers: ['wipe'], look: 'player', prop: 'rag' },
    cook: { clip: 'idle', layers: ['stir'], look: 'down', prop: 'pan' },
    handwork: { clip: 'idle', layers: ['bench'], look: 'down' },
    sleep: { clip: 'idle', layers: ['lie'] },
    carry: { clip: 'idle', layers: ['carry'], prop: 'crate' },
    carry_walk: { clip: 'walk', layers: ['carry'], prop: 'crate' },
    sweep: { clip: 'idle', layers: ['sweep'], look: 'down', prop: 'broom' },
    browse: { clip: 'idle', layers: ['browse'], look: 'down' },
    preach: { clip: 'talk', layers: [], gesture: 1.3 },
    // in a vehicle (ctx.ride): the driver's hands on the wheel or the reins (it.grip), a passenger's in the lap; eyes on the road
    drive: { clip: 'idle', layers: ['sit', 'grip'], look: 'ahead' },
    ride: { clip: 'idle', layers: ['sit', 'lap'], look: 'ahead' },
  },
  // the spot's verb (and what the being is doing there, and the room) -> a behaviour. First match wins; a rule's
  // fields that are left out match anything. activity: interior_plan.activityOf; room: the interior kind (+ variant).
  rules: [
    { verb: 'sleep', body: 'sleep' },
    { verb: 'pray', activity: 'pray', body: 'kneel' },
    { verb: 'pray', body: 'pray_sit' },
    { verb: 'drink', seated: true, body: 'drink' },
    { verb: 'drink', body: 'drink_stand' },
    { verb: 'sit', activity: 'eat', body: 'eat' },
    { verb: 'sit', activity: 'drink', body: 'drink' },
    { verb: 'sit', activity: 'sleep', body: 'sit' },
    { verb: 'sit', body: 'sit' },
    { verb: 'work', seated: true, body: 'write' },
    { verb: 'work', room: 'diner', body: 'cook' },
    { verb: 'work', room: 'home', body: 'cook' },
    { verb: 'work', room: 'workshop', body: 'handwork' },
    { verb: 'work', body: 'write_stand' },
    { verb: 'serve', room: 'office', body: 'write_stand' },
    { verb: 'serve', body: 'serve' },
    { verb: 'shop', body: 'browse' },
    { verb: 'stand', activity: 'work', room: 'church', body: 'preach' },
    { verb: 'stand', activity: 'work', room: 'shop', body: 'sweep' },
    { verb: 'stand', activity: 'work', room: 'workshop', body: 'carry' },
    { verb: 'stand', activity: 'work', room: 'bar', body: 'serve' },
    { verb: 'stand', activity: 'drink', body: 'drink_stand' },
    { verb: 'stand', body: 'idle' },
  ],
  // out of doors, standing at an open place's spot, by the lens's place key: what people at work do there
  street: { work: { docks: 'carry', warehouse: 'carry', railyard: 'carry', market: 'serve', ironworks: 'carry' }, moving: { docks: 'carry_walk' } },
  // what each kind of encounter or event looks like, for [the one who acts, the other]; anything else is a talk
  events: {
    chat: ['talk', 'talk'], meet: ['talk', 'talk'], friends: ['talk', 'talk'], gossip: ['talk', 'talk'], rumor: ['talk', 'talk'],
    court: ['talk', 'talk'], couple: ['talk', 'talk'], rebuff: ['talk', 'talk'], reconcile: ['talk', 'talk'], forgiven: ['talk', 'talk'],
    recruit: ['talk', 'talk'], joined: ['talk', 'talk'], investigate: ['talk', 'talk'], nosy: ['talk', 'talk'],
    argue: ['argue', 'argue'], feud: ['argue', 'argue'], default: ['argue', 'talk'],
    fight: ['fight', 'fight'], arrest: ['fight', 'argue'],
    loan: ['give', 'talk'], tip: ['give', 'talk'], repaid: ['give', 'talk'], collect: ['talk', 'give'], bribe: ['give', 'talk'],
    swindle: ['lift', 'idle'], swindle_caught: ['lift', 'argue'],
  },
  talk: { dist: 1.2, ticks: 14, reach: 6, seatedReach: 3.5 }, // m apart; sim ticks a talk lasts at most (it ends when either leaves); how far a standing one walks over, how far seated ones talk across
  perform: { seconds: 12 }, // a Watched event is acted out this long (street seconds)
  // the head: how far it turns (rad) and to what
  look: { yaw: 1.15, pitch: 0.45, down: 0.3, player: 3.5, neck: 0.4, away: 1.0 },
  // rhythms (s): [period, share of it spent at the top]
  rhythm: { drink: [6.5, 0.32], write: [0.9, 0.5], wipe: [2.6, 0.5], stir: [1.8, 0.5], sweep: [1.6, 0.5], bench: [1.2, 0.5], point: [2.4, 0.4], hand_talk: [3.2, 0.45], browse: [5, 0.5] },
};

const has = (v) => v !== undefined && v !== null;

/**
 * The behaviour for a being now. ctx: { activity?, verb?, room? (interior kind), variant?, seated?, moving?, running?,
 * place? (the lens's place key, out of doors), talk? ({ kind, role: 0 actor | 1 other }), perform? (same shape),
 * ride? ('driver' | 'passenger': seated in a vehicle) }.
 * Returns { name, clip, layers, look, prop, gesture } (unknown -> idle).
 */
export function bodyFor(ctx = {}, C = BODY) {
  const B = C.behaviours;
  const pick = (name) => ({ name, ...(B[name] ?? B[C.fallback]), name: B[name] ? name : C.fallback });
  if (ctx.ride) return pick(ctx.ride === 'driver' ? 'drive' : 'ride'); // seated in a vehicle (street_ride.js)
  const act = ctx.perform ?? ctx.talk;
  if (act && !ctx.moving) {
    const pair = C.events[act.kind] ?? C.events.chat;
    const name = pair[act.role ? 1 : 0];
    if (ctx.seated && (name === 'talk' || name === 'argue')) return pick('sit_talk');
    if (!ctx.seated) return pick(name);
  }
  if (ctx.moving) {
    const m = ctx.activity === 'work' && C.street.moving[ctx.place];
    return pick(m && !ctx.running ? m : 'walk');
  }
  if (!has(ctx.verb)) { // out of doors, no spot
    if (ctx.activity === 'work' && C.street.work[ctx.place]) return pick(C.street.work[ctx.place]);
    return pick(C.fallback);
  }
  for (const r of C.rules) {
    if (r.verb !== ctx.verb) continue;
    if (has(r.activity) && r.activity !== ctx.activity) continue;
    if (has(r.room) && r.room !== ctx.room && r.room !== ctx.variant) continue;
    if (has(r.seated) && !!r.seated !== !!ctx.seated) continue;
    return pick(r.body);
  }
  return pick(C.fallback);
}

/** Every layer some behaviour uses (body_pose.js must implement each). */
export const layersUsed = (C = BODY) => [...new Set(Object.values(C.behaviours).flatMap((b) => b.layers))];

/** Smoothstep: a weight's eased value (0..1 -> 0..1, flat at both ends). */
export const ease = (w) => { const x = Math.max(0, Math.min(1, w)); return x * x * (3 - 2 * x); };

/**
 * Move layer weights toward the active set by dt seconds (linear in w, eased on output): w maps layer -> 0..1; active:
 * the layers wanted now. Layers at 0 and not wanted are dropped. Returns the same map.
 */
export function blend(w, active, dt, C = BODY) {
  const k = C.blend > 0 ? dt / C.blend : 1;
  for (const l of active) if (!w.has(l)) w.set(l, 0);
  for (const [l, v] of w) {
    const want = active.includes(l) ? 1 : 0, n = want > v ? Math.min(1, v + k) : want < v ? Math.max(0, v - k) : v; // at its target: stays (a held layer at 1 used to drop by k every other frame)
    if (n === 0 && !want) w.delete(l); else w.set(l, n);
  }
  return w;
}

const frac = (x) => x - Math.floor(x);
const hash01 = (n) => (Math.imul((n | 0) ^ 0x9e3779b9, 2654435761) >>> 0) / 4294967296;
/** A seed's own offset into a rhythm (0..1), so two drinkers don't lift their cups together. */
export const phaseOf = (seed, salt = 0) => hash01(seed * 31 + salt * 977);

/**
 * A raise-and-lower rhythm: 0 at rest, 1 at the top, for a share `duty` of each period, with eased edges.
 * t: seconds on the street clock. Same (seed, t), same value.
 */
export function cycle(seed, t, [period, duty], salt = 0) {
  const p = frac(t / period + phaseOf(seed, salt)), edge = Math.min(0.15, duty / 2);
  if (p < edge) return ease(p / edge);
  if (p < duty - edge) return 1;
  if (p < duty) return ease((duty - p) / edge);
  return 0;
}
/** A smooth back-and-forth (-1..1) for wiping, stirring, sweeping, writing. */
export const wave = (seed, t, [period], salt = 0) => Math.sin((t / period + phaseOf(seed, salt)) * Math.PI * 2);

/**
 * How far the head turns toward a point: { yaw, pitch } (rad) within the limits, or null when it's behind them.
 * from: the head {x, y, z}; heading: the body's facing; to: {x, y, z}.
 */
export function lookAngles(from, heading, to, C = BODY) {
  const dx = to.x - from.x, dz = to.z - from.z, d = Math.hypot(dx, dz);
  if (d < 1e-6) return { yaw: 0, pitch: 0 };
  let yaw = Math.atan2(dx, dz) - heading;
  yaw = Math.atan2(Math.sin(yaw), Math.cos(yaw));
  if (Math.abs(yaw) > C.look.yaw * 1.5) return null; // well behind: don't crane round
  const pitch = Math.atan2((to.y ?? from.y) - from.y, d);
  return { yaw: Math.max(-C.look.yaw, Math.min(C.look.yaw, yaw)), pitch: Math.max(-C.look.pitch, Math.min(C.look.pitch, pitch)) };
}

/** Where to stand to talk to someone: dist m from them, toward where you are now, facing them. */
export function talkSpot(other, me, C = BODY) {
  let dx = me.x - other.x, dz = me.z - other.z; const d = Math.hypot(dx, dz);
  if (d < 1e-6) { dx = Math.sin(other.heading ?? 0); dz = Math.cos(other.heading ?? 0); } else { dx /= d; dz /= d; }
  const x = other.x + dx * C.talk.dist, z = other.z + dz * C.talk.dist;
  return { x, z, heading: Math.atan2(other.x - x, other.z - z), otherHeading: Math.atan2(x - other.x, z - other.z) };
}

/**
 * Who is talking to whom: each sync, a bond whose `met` count went up between two beings at the same place is a talk
 * that just happened; it lasts C.talk.ticks sim ticks. The latest event between the two names its kind (an argument,
 * a loan), else it's a chat; it ends after C.talk.ticks or when either of them leaves. A talk started by hand (start: a Watched event) lasts until a street-clock time instead.
 * Returns { sync(world, clock) -> Map(id -> { with, kind, role, t, until? }), of(id), start(), end(id) }.
 */
export function createTalks(C = BODY) {
  const seen = new Map(); let now = new Map(), primed = false;
  const key = (a, b) => (a < b ? `${a}:${b}` : `${b}:${a}`);
  return {
    sync(world, clock = 0) {
      const byPlace = new Map();
      for (const b of world.beings) if (!b.gone && b.at != null && b.at === b.goal) { if (!byPlace.has(b.at)) byPlace.set(b.at, []); byPlace.get(b.at).push(b); }
      const fresh = [];
      for (const group of byPlace.values()) for (let i = 0; i < group.length; i++) for (let j = i + 1; j < group.length; j++) {
        const a = group[i], b = group[j], k = key(a.id, b.id), met = (world.bonds && peekBond(world, a.id, b.id)?.met) ?? 0;
        if (primed && met > (seen.get(k) ?? met)) fresh.push([a.id, b.id]);
        seen.set(k, met);
      }
      primed = true;
      const here = (id) => world.beings.find((q) => q.id === id && !q.gone);
      const apart = (x, id) => { const a = here(id), b = here(x.with); return !a || !b || a.at == null || a.at !== a.goal || b.at !== a.at || b.goal !== a.at; }; // one of them left
      for (const [id, x] of now) {
        const over = x.until != null ? clock >= x.until || (x.with != null && !here(x.with)) : world.tick - x.t >= C.talk.ticks || apart(x, id);
        if (over) now.delete(id);
      }
      for (const [a, b] of fresh) {
        if (now.has(a) || now.has(b)) continue; // one talk at a time
        const ev = [...(world.events ?? [])].reverse().find((e) => e.t >= world.tick - 1 && e.who?.length >= 2 && e.who.includes(a) && e.who.includes(b));
        const kind = ev && C.events[ev.type] ? ev.type : 'chat', first = ev ? ev.who[0] : a, other = first === a ? b : a;
        now.set(first, { with: other, kind, role: 0, t: world.tick }); now.set(other, { with: first, kind, role: 1, t: world.tick });
      }
      return now;
    },
    of(id) { return now.get(id) ?? null; },
    /** Start a talk by hand (a Watched event): both sides, from tick t until the street clock reads until (s). */
    start(a, b, kind, t, until) {
      for (const id of [a, b]) { const x = now.get(id); if (x) { now.delete(x.with); now.delete(id); } } // whoever they were talking to is let go
      now.set(a, { with: b, kind, role: 0, t, until }); if (b != null) now.set(b, { with: a, kind, role: 1, t, until });
    },
    get all() { return now; },
  };
}
