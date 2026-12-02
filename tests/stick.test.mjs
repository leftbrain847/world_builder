// The move stick and the Explore ghost: which side a touch belongs to, what a tap does, the settings kept on this
// device (web/stick_input.js); the ghost's rooms with hysteresis (web/interior_plan.js); the ghost goes through walls
// and people without changing anyone's path, while a person you control still can't (web/town_walkers.js + the engine).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, step } from '../engine/mold.js';
import { boomtown as lens } from '../lens/boomtown.js';
import { makePlan, clampOut } from '../web/town_plan.js';
import { createWalkers } from '../web/town_walkers.js';
import { interiorSpecOf, roomFrame, ghostRoom, INSIDE } from '../web/interior_plan.js';
import { STICK_UI, STICK_PREFS, loadStickPrefs, saveStickPrefs, onStickSide, isTap, groundTap, gaitPillShown } from '../web/stick_input.js';
import { makeAgent, steer, step as navStep, NAV } from '../vendor/3d_engine/index.js';

const STREETS = { streetsX: [11.55, 24.55], streetsY: [11.55, 19.55, 27.55, 36.55, 43.55] };
const inRect = (r, x, z, m = 0) => x > r[0] + m && x < r[2] - m && z > r[1] + m && z < r[3] - m;
const memStore = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), m }; };

function town(seed = 'stick', ticks = 8) {
  const world = createWorld(lens, seed);
  for (let i = 0; i < ticks; i++) step(world, lens);
  const plan = makePlan(world, STREETS);
  return { world, plan };
}

test('side split: the stick side is the left STICK_UI.side of the screen, or the right for left-handed players', () => {
  const W = 390, cut = W * STICK_UI.side;
  assert.equal(onStickSide(0, W), true); assert.equal(onStickSide(cut - 1, W), true);
  assert.equal(onStickSide(cut + 1, W), false); assert.equal(onStickSide(W - 1, W), false);
  const right = { ...STICK_PREFS, hand: 'right' };
  assert.equal(onStickSide(W - 1, W, right), true); assert.equal(onStickSide(10, W, right), false);
  assert.equal(onStickSide(10, 0), false, 'no width, no stick');
});

test('tap vs drag: within the slop is a tap; a tap on the ground only walks when moving by tapping; Explore jumps', () => {
  assert.equal(isTap({ x: 0, y: 0 }, { x: 6, y: 8 }, 10), true);
  assert.equal(isTap({ x: 0, y: 0 }, { x: 8, y: 8 }, 10), false);
  const stick = STICK_PREFS, tap = { ...STICK_PREFS, move: 'tap' };
  assert.equal(groundTap(stick, 'behind'), 'none'); assert.equal(groundTap(stick, 'pov'), 'none');
  assert.equal(groundTap(stick, 'explore'), 'jump'); assert.equal(groundTap(tap, 'explore'), 'jump');
  assert.equal(groundTap(tap, 'behind'), 'walk');
});

test('the Walk / Run / Stop pill hides with the stick unless asked for, and never shows in the city or Explore', () => {
  assert.equal(gaitPillShown(STICK_PREFS, 'behind'), false);
  assert.equal(gaitPillShown({ ...STICK_PREFS, pill: true }, 'behind'), true);
  assert.equal(gaitPillShown({ ...STICK_PREFS, move: 'tap' }, 'pov'), true);
  for (const p of [STICK_PREFS, { ...STICK_PREFS, move: 'tap', pill: true }]) { assert.equal(gaitPillShown(p, 'city'), false); assert.equal(gaitPillShown(p, 'explore'), false); }
});

test('settings persist like the flip setting, and bad or missing values fall back to the defaults', () => {
  const st = memStore(), key = 'world_builder.v1.stick';
  assert.deepEqual(loadStickPrefs(st, key), STICK_PREFS, 'nothing saved: stick, left');
  assert.deepEqual(saveStickPrefs(st, key, { move: 'tap', hand: 'right', pill: true }), { move: 'tap', hand: 'right', pill: true });
  assert.deepEqual(loadStickPrefs(st, key), { move: 'tap', hand: 'right', pill: true });
  st.setItem(key, '{"move":"fly","hand":3}'); assert.deepEqual(loadStickPrefs(st, key), STICK_PREFS);
  st.setItem(key, 'not json'); assert.deepEqual(loadStickPrefs(st, key), STICK_PREFS);
  const broken = { getItem() { throw new Error('private mode'); }, setItem() { throw new Error('full'); } };
  assert.deepEqual(loadStickPrefs(broken, key), STICK_PREFS); assert.deepEqual(saveStickPrefs(broken, key, { move: 'tap' }), { ...STICK_PREFS, move: 'tap' });
  assert.deepEqual(loadStickPrefs(null, key), STICK_PREFS);
});

const framesOf = (world, plan) => plan.places.map((pp) => { const s = interiorSpecOf(pp, world.places.find((q) => q.id === pp.id)); return s ? roomFrame(pp, s) : null; }).filter(Boolean);

test('room frames: the facade door and the room door are the same point; street <-> room round trips', () => {
  const { world, plan } = town();
  const frames = framesOf(world, plan); assert.ok(frames.length > 5);
  for (const f of frames) {
    const pp = plan.places.find((p) => p.id === f.id), spec = interiorSpecOf(pp, world.places.find((q) => q.id === f.id));
    const door = pp.facade.toWorld(pp.door.along, 0), r = f.toRoom(door.x, door.z);
    assert.ok(Math.abs(r.x - spec.doorX) < 1e-9 && Math.abs(r.z - spec.d / 2) < 1e-9, `${pp.key}: door lines up`);
    const back = f.toStreet(1.3, -2.1), again = f.toRoom(back.x, back.z);
    assert.ok(Math.abs(again.x - 1.3) < 1e-9 && Math.abs(again.z + 2.1) < 1e-9);
    assert.ok(Math.abs(f.hToStreet(f.hToRoom(0.7)) - 0.7) < 1e-12);
    // the whole room lies inside the building's footprint
    for (const [x, z] of [[f.rect.minX, f.rect.minZ], [f.rect.maxX, f.rect.maxZ], [f.rect.minX, f.rect.maxZ], [f.rect.maxX, f.rect.minZ]]) {
      const q = f.toStreet(x, z); assert.ok(inRect(pp.footprint.rect, q.x, q.z, -0.01), `${pp.key}: room corner inside the footprint`);
    }
  }
});

test('ghost rooms: in once past the enter margin, out only past the leave margin (no flicker on the wall line)', () => {
  const { world, plan } = town();
  const frames = framesOf(world, plan), f = frames[0], { rect } = f, E = INSIDE.ghost.enter, L = INSIDE.ghost.leave;
  const at = (rx, rz) => f.toStreet(rx, rz), midX = (rect.minX + rect.maxX) / 2;
  const walk = (rz, cur) => { const q = at(midX, rz); return ghostRoom(frames, q.x, q.z, cur); };
  assert.equal(walk(rect.maxZ + 1, null), null, 'out on the pavement');
  assert.equal(walk(rect.maxZ - E / 2, null), null, 'on the wall line: not yet in');
  assert.equal(walk(rect.maxZ - E * 1.5, null), f.id, 'past the enter margin: in');
  assert.equal(walk(rect.maxZ + L / 2, f.id), f.id, 'just outside the wall: still in');
  assert.equal(walk(rect.maxZ + L * 1.5, f.id), null, 'past the leave margin: out');
  // hovering back and forth across the wall line changes nothing once in
  let cur = f.id; for (let k = 0; k < 20; k++) cur = walk(rect.maxZ + (k % 2 ? 1 : -1) * Math.min(E, L) * 0.4, cur);
  assert.equal(cur, f.id);
});

test('the ghost explorer goes straight through a building and a person, undeflected', () => {
  const { world, plan } = town();
  const walkers = createWalkers(plan, () => world);
  const fp = plan.footprints[3].rect, cz = (fp[1] + fp[3]) / 2, x0 = fp[0] - 4;
  const someone = [...walkers.all.values()].find((w) => w.inside == null);
  Object.assign(someone.agent, { x: fp[0] - 2, z: cz, fixed: true }); // standing right in the way
  const g = makeAgent({ x: x0, z: cz, heading: Math.PI / 2 }); g.ghost = true;
  let inside = false;
  for (let t = 0; t < 6; t += 1 / 30) { steer(g, 1, 0, 1); walkers.step(1 / 30, [g]); if (inRect(fp, g.x, g.z, 0.5)) inside = true; }
  assert.equal(g.z, cz, 'never pushed sideways'); assert.ok(inside, 'was inside the footprint'); assert.ok(g.x > fp[2], 'came out the far side');
});

test("townsfolk paths don't change because of where the explorer is", () => {
  const run = (withGhost) => {
    const { world, plan } = town('ghost-crowd', 30), walkers = createWalkers(plan, () => world);
    const out = [...walkers.all.values()].filter((w) => w.inside == null);
    const g = makeAgent({ x: out[0].agent.x + 0.1, z: out[0].agent.z }); g.ghost = true;
    for (let k = 0; k < 240; k++) { if (k % 9 === 0) walkers.sync(null); if (withGhost) { g.x = out[k % out.length].agent.x; g.z = out[k % out.length].agent.z; } walkers.step(1 / 30, withGhost ? [g] : []); }
    return [...walkers.all.values()].map((w) => [w.agent.x, w.agent.z, w.agent.heading]);
  };
  assert.deepEqual(run(true), run(false));
});

test('a person you control with the stick still stays out of buildings and never overlaps anyone', () => {
  const { world, plan } = town('stick-body', 30);
  const walkers = createWalkers(plan, () => world);
  const out = [...walkers.all.values()].filter((w) => w.inside == null);
  const me = walkers.setTarget(out[0].id), fp = plan.footprints.map((f) => f.rect);
  // aim at the nearest building and push into it at full deflection
  const r = fp.map((q) => ({ q, d: Math.hypot((q[0] + q[2]) / 2 - me.agent.x, (q[1] + q[3]) / 2 - me.agent.z) })).sort((a, b) => a.d - b.d)[0].q;
  const tx = (r[0] + r[2]) / 2, tz = (r[1] + r[3]) / 2;
  let minD = Infinity;
  for (let k = 0; k < 300; k++) {
    walkers.steer(tx - me.agent.x, tz - me.agent.z, 1); walkers.step(1 / 30);
    for (const f of fp) assert.ok(!inRect(f, me.agent.x, me.agent.z, plan.C.clearance * 0.5), `in a building at step ${k}`);
    for (const w of walkers.all.values()) if (w !== me && w.inside == null && !w.hold) minD = Math.min(minD, Math.hypot(w.agent.x - me.agent.x, w.agent.z - me.agent.z));
  }
  assert.ok(minD >= NAV.avoid.radius * 0.45, `closest ${minD.toFixed(2)} m`);
  const q = clampOut(plan, me.agent.x, me.agent.z); assert.ok(Math.hypot(q.x - me.agent.x, q.z - me.agent.z) < 1e-9);
  assert.equal(me.ctl, true); assert.ok(me.agent.steerV > 0);
});

test('letting go of the stick: they stand fixed where they stopped, and the sim waits WALK.stickRest before sending them on', async () => {
  const { WALK } = await import('../web/town_walkers.js');
  const { world, plan } = town('stick-rest', 30);
  const walkers = createWalkers(plan, () => world);
  const me = walkers.setTarget([...walkers.all.values()].find((w) => w.inside == null).id);
  for (let k = 0; k < 30; k++) { walkers.steer(1, 0, 1); walkers.step(1 / 30); }
  let k = 0; while (me.agent.steerV > 0 && k++ < 60) walkers.step(1 / 30);
  assert.equal(me.agent.steerV, 0); assert.equal(me.agent.fixed, true, 'stands fixed: the crowd steers round, never shoves');
  const at = [me.agent.x, me.agent.z];
  const b = world.beings.find((x) => x.id === me.id); b.goal = world.places.find((p) => p.id !== b.goal && p.id !== b.at).id; // the sim wants them elsewhere
  for (let t = 0; t < WALK.stickRest - 1; t += 1 / 30) { if (Math.round(t * 30) % 9 === 0) walkers.sync(null); walkers.step(1 / 30); }
  assert.deepEqual([me.agent.x, me.agent.z], at, 'still where you left them'); assert.equal(me.ctl, true);
  for (let t = 0; t < 2; t += 1 / 30) walkers.step(1 / 30);
  walkers.sync(null); assert.equal(me.ctl, false, 'after the rest the sim takes them back');
});
