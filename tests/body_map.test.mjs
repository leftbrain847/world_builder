// Bodies from the sim (web/body_map.js): every activity, spot verb and encounter kind the lens can produce maps to a
// behaviour whose layers exist; layers ease in and out over BODY.blend with no pop; rhythms are deterministic; talks
// are read off the sim's bonds; two people talking stand BODY.talk.dist apart facing each other.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { BODY, bodyFor, layersUsed, blend, ease, cycle, wave, phaseOf, lookAngles, talkSpot, createTalks } from '../web/body_map.js';
import { createBodies, POSE } from '../web/body_pose.js';
import { INSIDE, activityOf } from '../web/interior_plan.js';
import { INTERIOR } from '../vendor/3d_engine/interiors.js';
import { createWorld, step } from '../engine/mold.js';
import { boomtown as lens } from '../lens/boomtown.js';
import { makePlan, placeOf } from '../web/town_plan.js';
import { createWalkers } from '../web/town_walkers.js';

const ACTIVITIES = Object.keys(INSIDE.prefer); // what interior_plan.activityOf can say
const ROOMS = INTERIOR.kinds;
const has = (name) => Object.hasOwn(BODY.behaviours, name);

test('every activity the lens produces, at every spot verb in every room, maps to a known behaviour', () => {
  // activityOf over the real town: every place, every hour, a worker, a resident and a visitor
  const w = createWorld(lens, 'bodies'); const seen = new Set();
  for (const p of w.places) for (let h = 0; h < 24; h += 3) for (const b of [{ work: p.id }, { home: p.id }, {}]) seen.add(activityOf(b, p, h));
  for (const a of seen) assert.ok(ACTIVITIES.includes(a), `activityOf said ${a}, which interior_plan has no preference for`);
  for (const activity of ACTIVITIES) for (const verb of INTERIOR.verbs) for (const room of ROOMS) for (const seated of [false, true]) {
    const body = bodyFor({ activity, verb, room, seated });
    assert.ok(has(body.name), `${activity}/${verb}/${room}: ${body.name}`);
    assert.ok(BODY.behaviours[body.name].clip, `${body.name} has no clip under it`);
  }
});

test('the spots read as what happens there', () => {
  const at = (ctx) => bodyFor(ctx).name;
  assert.equal(at({ activity: 'eat', verb: 'sit', room: 'diner', seated: true }), 'eat');
  assert.equal(at({ activity: 'drink', verb: 'drink', room: 'bar', seated: true }), 'drink');
  assert.equal(at({ activity: 'work', verb: 'work', room: 'diner' }), 'cook');
  assert.equal(at({ activity: 'work', verb: 'serve', room: 'diner' }), 'serve');
  assert.equal(at({ activity: 'pray', verb: 'pray', room: 'church', seated: true }), 'kneel');
  assert.equal(at({ activity: 'work', verb: 'work', room: 'office', variant: 'bank', seated: true }), 'write');
  assert.equal(at({ activity: 'work', verb: 'serve', room: 'office', variant: 'bank' }), 'write_stand');
  assert.equal(at({ activity: 'sleep', verb: 'sleep', room: 'home', seated: true }), 'sleep');
  assert.equal(at({ activity: 'work', verb: 'stand', room: 'shop' }), 'sweep');
  assert.equal(at({ activity: 'work', place: 'docks' }), 'carry');
  assert.equal(at({ moving: true }), 'walk');
});

test('unknown activities, verbs and events fall back to idle (or a plain talk)', () => {
  assert.equal(bodyFor({}).name, 'idle');
  assert.equal(bodyFor({ verb: 'juggle', activity: 'circus' }).name, 'idle');
  assert.equal(bodyFor({ activity: 'work', place: 'nowhere' }).name, 'idle');
  assert.equal(bodyFor({ talk: { kind: 'telepathy', role: 0 } }).name, 'talk');
  assert.equal(BODY.behaviours[bodyFor({ verb: 'juggle' }).name].layers.length, 0);
});

test('every encounter kind in the mold, and every two-person event, has a body for both sides', () => {
  const mold = readFileSync(new URL('../engine/mold.js', import.meta.url), 'utf8');
  const enc = mold.slice(mold.indexOf('export function encounter'), mold.indexOf('switch (kind)', mold.indexOf('export function encounter')));
  const kinds = [...enc.matchAll(/\['(\w+)', /g)].map((m) => m[1]);
  assert.ok(kinds.includes('swindle') && kinds.length >= 10, 'read the encounter kinds');
  for (const k of kinds) { assert.ok(BODY.events[k], `encounter ${k} has no body`); for (const n of BODY.events[k]) assert.ok(has(n), `${k} -> ${n}`); }
  for (const role of [0, 1]) for (const k of Object.keys(BODY.events)) {
    assert.ok(has(bodyFor({ talk: { kind: k, role } }).name));
    assert.ok(has(bodyFor({ talk: { kind: k, role }, seated: true, verb: 'sit' }).name));
  }
  assert.equal(bodyFor({ perform: { kind: 'swindle_caught', role: 0 } }).name, 'lift'); // "Watch" on a lifted wallet
  assert.equal(bodyFor({ perform: { kind: 'loan', role: 0 } }).name, 'give');
});

test('every layer a behaviour uses is implemented, and every prop exists', () => {
  const bodies = createBodies(new THREE.Group());
  for (const l of layersUsed()) assert.ok(bodies.layers.includes(l), `layer ${l} has no implementation`);
  for (const b of Object.values(BODY.behaviours)) if (b.look) assert.ok(['player', 'partner', 'ahead', 'down', 'away'].includes(b.look));
  assert.ok(POSE.sit && POSE.kneel && POSE.lie);
});

test('a layer eases in and out over BODY.blend seconds without a pop', () => {
  const dt = 1 / 60, w = new Map();
  let t = 0, prev = 0, worst = 0;
  while (t < BODY.blend - 1e-9) { blend(w, ['sit'], dt); t += dt; const e = ease(w.get('sit')); worst = Math.max(worst, e - prev); prev = e; }
  assert.ok(Math.abs(t - BODY.blend) < dt + 1e-9);
  assert.ok(ease(w.get('sit')) > 0.99, `in after ${BODY.blend} s: ${w.get('sit')}`);
  assert.ok(worst < 0.1, `largest step in one frame: ${worst}`);
  blend(w, [], BODY.blend / 2); assert.ok(Math.abs(w.get('sit') - 0.5) < 1e-9, 'halfway out after half the time');
  blend(w, [], BODY.blend); assert.ok(!w.has('sit'), 'gone once fully out');
  // a slow frame can't jump past full
  const w2 = blend(new Map(), ['drink'], 5); assert.equal(w2.get('drink'), 1);
  assert.equal(ease(0), 0); assert.equal(ease(1), 1); assert.equal(ease(0.5), 0.5);
});

test('rhythms are deterministic, seeded and smooth', () => {
  for (const [name, r] of Object.entries(BODY.rhythm)) {
    let prev = cycle(7, 0, r);
    for (let t = 0; t < r[0] * 3; t += 1 / 60) {
      const c = cycle(7, t, r); assert.equal(c, cycle(7, t, r), `${name}: same seed and time, same value`);
      assert.ok(c >= 0 && c <= 1); assert.ok(Math.abs(c - prev) < 0.25, `${name} jumps at ${t}`); prev = c;
      const v = wave(7, t, r); assert.ok(v >= -1 && v <= 1);
    }
  }
  assert.notEqual(phaseOf(1), phaseOf(2), 'two people keep their own time');
  const lifted = (seed) => Array.from({ length: 60 }, (_, i) => cycle(seed, i * 0.1, BODY.rhythm.drink));
  assert.deepEqual(lifted(11), lifted(11));
  assert.notDeepEqual(lifted(11), lifted(12));
});

test('the head turns within its limits, and not round behind', () => {
  const from = { x: 0, y: 1.6, z: 0 };
  assert.deepEqual(lookAngles(from, 0, { x: 0, y: 1.6, z: 2 }), { yaw: 0, pitch: 0 });
  const side = lookAngles(from, 0, { x: 3, y: 1.6, z: 0.5 }); assert.ok(side.yaw > 1 && side.yaw <= BODY.look.yaw);
  assert.equal(lookAngles(from, 0, { x: 0.1, y: 1.6, z: -3 }), null);
  assert.ok(lookAngles(from, 0, { x: 0, y: 5, z: 1 }).pitch <= BODY.look.pitch);
});

test('two people talking stand BODY.talk.dist apart, facing each other', () => {
  const a = { x: 2, z: 3, heading: 0 }, me = { x: 7, z: 3 };
  const s = talkSpot(a, me);
  assert.ok(Math.abs(Math.hypot(s.x - a.x, s.z - a.z) - BODY.talk.dist) < 1e-9);
  assert.ok(Math.abs(s.heading - Math.atan2(a.x - s.x, a.z - s.z)) < 1e-9, 'the mover faces the other');
  assert.ok(Math.abs(Math.cos(s.heading - s.otherHeading) + 1) < 1e-9, 'they face each other');
  const same = talkSpot(a, { x: 2, z: 3 }); assert.ok(Math.abs(Math.hypot(same.x - 2, same.z - 3) - BODY.talk.dist) < 1e-9);
});

test('talks come from the sim: an encounter shows as a bond met going up, with the event that named it', () => {
  const world = { tick: 10, beings: [{ id: 1, at: 5, goal: 5 }, { id: 2, at: 5, goal: 5 }, { id: 3, at: 6, goal: 6 }], bonds: { '1|2': { met: 1 }, '1|3': { met: 4 } }, events: [] };
  const T = createTalks();
  assert.equal(T.sync(world).size, 0, 'nothing before the first change');
  world.tick = 11; world.bonds['1|2'].met = 2; world.bonds['1|3'].met = 5; // 1 and 3 aren't at the same place
  world.events.push({ t: 11, type: 'loan', who: [2, 1] });
  const now = T.sync(world);
  assert.deepEqual(T.of(2), { with: 1, kind: 'loan', role: 0, t: 11 });
  assert.equal(T.of(1).role, 1); assert.equal(now.has(3), false);
  world.tick = 11 + BODY.talk.ticks; T.sync(world);
  assert.equal(T.of(1), null, 'over after BODY.talk.ticks');
  world.bonds['1|2'].met = 3; world.tick += 1; T.sync(world); assert.equal(T.of(1)?.with, 2, 'they talk again');
  world.beings[1].goal = 6; world.beings[1].at = null; T.sync(world); assert.equal(T.of(1), null, 'over as soon as one leaves');
  T.start(3, null, 'swindle_caught', world.tick, 5); T.sync(world, 4.9);
  assert.equal(T.of(3).kind, 'swindle_caught', 'a Watched act runs on the street clock');
  T.sync(world, 5); assert.equal(T.of(3), null);
  // the same sim, the same talks
  const run = () => { const w = createWorld(lens, 'talks'), t = createTalks(), log = []; for (let i = 0; i < 60; i++) { step(w, lens); for (const [id, x] of t.sync(w)) log.push(`${w.tick}:${id}:${x.with}:${x.kind}`); } return log; };
  const a = run(); assert.ok(a.length > 0, 'the town talks'); assert.deepEqual(a, run());
});

test('on the street, someone indoors steps out of the door to talk and goes back in after', () => {
  const world = createWorld(lens, 'walk'); for (let i = 0; i < 8; i++) step(world, lens);
  const plan = makePlan(world, { streetsX: [11.3, 22.2], streetsY: [9.6, 17.4, 25.3, 33.8, 42.3] });
  const walkers = createWalkers(plan, () => world);
  const w = [...walkers.all.values()].find((x) => x.inside != null); assert.ok(w, 'someone is indoors');
  const p = placeOf(plan, w.inside), spot = { x: p.door.sx + p.door.nx * 1.5, z: p.door.sz + p.door.nz * 1.5 };
  assert.ok(walkers.meet(w.id, spot));
  assert.equal(w.inside, null, 'out of the door');
  for (let i = 0; i < 400 && (w.route || w.agent.dest); i++) walkers.step(1 / 30);
  assert.ok(Math.hypot(w.agent.x - spot.x, w.agent.z - spot.z) < 0.8, 'at the talk');
  walkers.sync(null); assert.equal(w.inside, null, 'the sim leaves them be while they talk');
  walkers.part(w.id); assert.equal(w.inside, p.id, 'back indoors after');
});
