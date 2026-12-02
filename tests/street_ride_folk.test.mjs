// Who sits in the town's vehicles and how the cart's horse moves: traffic's hired drivers are stable stand-ins from the
// cast (street_cast.driverFor), seated by street_vehicles.seatPose and drawn by the crowd through its bounded rig pool;
// the horse's gait follows the cart's speed (horse_gait.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { driverFor, vehicleNumber, HIRED, LOOKS } from '../web/street_cast.js';
import { GAIT, gaitFor, gaitRate } from '../web/horse_gait.js';
import { BODY, bodyFor } from '../web/body_map.js';
import { ROADS } from '../web/town_traffic.js';

globalThis.document ??= { createElement: () => ({ width: 1, height: 1, getContext: () => null, style: {} }) };
const { createCrowd, CROWD } = await import('../web/town.js');
const { seatPose, CARS } = await import('../web/street_vehicles.js');

const SHIPPED = [...new Set([...Object.values(LOOKS.f), ...Object.values(LOOKS.m)].flat())];
const FLEET_IDS = ROADS.fleet.map((_, i) => `v${i}`); // town_traffic names its vehicles v0, v1, ...

test('drivers: the same vehicle always gets the same hired driver, a shipped townsperson', () => {
  for (const vid of FLEET_IDS) {
    const a = driverFor(vid, SHIPPED), b = driverFor(vid, [...SHIPPED].reverse());
    assert.deepEqual(a, b, `${vid}: the order of the model list doesn't matter`);
    assert.ok(Number.isInteger(a.id) && a.id >= HIRED.idBase, `${vid}: a numeric crowd id (${a.id})`);
    assert.ok(HIRED.looks.includes(a.look) && SHIPPED.includes(a.look), `${vid}: ${a.look}`);
    assert.equal(a.id, HIRED.idBase + vehicleNumber(vid));
  }
  assert.equal(new Set(FLEET_IDS.map((v) => driverFor(v, SHIPPED).id)).size, FLEET_IDS.length, 'every vehicle has its own driver');
  assert.ok(new Set(FLEET_IDS.map((v) => driverFor(v, SHIPPED).look)).size > 2, 'the drivers are not all one face');
  assert.equal(driverFor('v1', ['ruth']).look, 'ruth', 'no hired look shipped: the first model there is');
  assert.ok(HIRED.looks.length === HIRED.ages.length);
});

test('seating: the driver gets hands on the wheel or reins, everyone looks ahead, the seat turns with the vehicle', () => {
  const kinds = { car: [{ side: 'left', fwd: -0.15 }, { side: 'right', fwd: -0.15 }], cart: [{ side: 'left', fwd: -0.25 }, { side: 'right', fwd: -0.25 }] };
  for (const type of ['car', 'cart']) for (const heading of [0, 1.1, -2.4]) {
    const v = { type, x: 10, z: -4, heading }, f = { x: Math.sin(heading), z: Math.cos(heading) };
    const d = seatPose(v, 0, kinds[type]), p = seatPose(v, 1, kinds[type]);
    assert.equal(d.sit, CARS[type].seatY); assert.equal(d.floor, CARS[type].floor); assert.equal(d.heading, heading);
    assert.ok(d.grip && !p.grip, 'only the driver grips');
    for (const h of [d.grip.l, d.grip.r]) {
      const ahead = (h.x - d.x) * f.x + (h.z - d.z) * f.z; assert.ok(Math.abs(ahead - CARS[type].grip.ahead) < 1e-9, `${type}: hands ${ahead} m ahead`);
      assert.ok(h.y > d.sit, 'hands above the seat');
    }
    const left = (q) => (q.x - d.x) * f.z - (q.z - d.z) * f.x; // + toward the vehicle's left (its local +x, the 'left' door)
    assert.ok(left(d.grip.l) > left(d.grip.r), 'left hand on the left');
    const look = (d.lookAt.x - d.x) * f.x + (d.lookAt.z - d.z) * f.z; assert.ok(look >= CARS.look.ahead - 1e-9, 'eyes on the road ahead');
    assert.ok(Math.hypot(p.x - d.x, p.z - d.z) > 0.4, 'the passenger sits beside the driver');
  }
  assert.equal(bodyFor({ ride: 'driver' }).name, 'drive'); assert.equal(bodyFor({ ride: 'passenger' }).name, 'ride');
  assert.ok(BODY.behaviours.drive.layers.includes('grip') && BODY.behaviours.drive.layers.includes('sit'));
});

// a stand-in townsperson (as tests/rig_pool.test.mjs): a skinned body, a suit and a hat
function person() {
  const hips = new THREE.Bone(); hips.name = 'Hips'; const skel = new THREE.Skeleton([hips]); const scene = new THREE.Group(); scene.add(hips);
  for (const name of ['body', 'suit', 'hat']) {
    const g = new THREE.BoxGeometry(0.4, 1.7, 0.3); const n = g.attributes.position.count;
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Uint16Array(n * 4), 4)); g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(new Float32Array(n * 4).map((_, i) => (i % 4 ? 0 : 1)), 4));
    const m = new THREE.SkinnedMesh(g, new THREE.MeshStandardMaterial()); m.name = name; m.bind(skel); scene.add(m);
  }
  const clip = (name) => new THREE.AnimationClip(name, 1, [new THREE.QuaternionKeyframeTrack('Hips.quaternion', [0, 1], [0, 0, 0, 1, 0, 0, 0, 1])]);
  return { scene, animations: ['walk', 'idle', 'run', 'talk'].map(clip) };
}

test('drivers go through the crowd\'s rig pool: rigs stay bounded, far drivers sit in the baked seated pose', async () => {
  globalThis.fetch = async () => ({ json: async () => ({ people: SHIPPED }) });
  const parent = new THREE.Group();
  const crowd = createCrowd(parent, { gl: { loadAsync: async () => person() }, base: './', alive: () => true });
  await new Promise((r) => setTimeout(r, 0));
  const seats = [{ side: 'left', fwd: -0.15 }];
  const vehicles = Array.from({ length: 60 }, (_, i) => ({ id: `v${i}`, type: 'car', x: i * 4, z: 0, heading: 0 }));
  const walkers = Array.from({ length: 80 }, (_, i) => ({ id: i + 1, name: 'Amos', age: 40 }));
  const drivers = vehicles.map((v) => driverFor(v.id, SHIPPED));
  for (const b of [...drivers, ...walkers]) assert.ok(crowd.person(b));
  await new Promise((r) => setTimeout(r, 0));
  for (let i = 0; i < 200; i++) crowd.work(); // every model's far poses baked
  const near = 8, limit = near + CROWD.spare;
  for (let f = 0; f < 40; f++) { // the camera drives along the line of cars, people about
    const eye = f * 6, items = [
      ...vehicles.map((v, i) => ({ b: drivers[i], ...seatPose(v, 0, seats), speed: 0, sc: 1, legs: null, ctx: { ride: 'driver' }, d: Math.abs(v.x - eye) })),
      ...walkers.map((b, i) => ({ b, x: (i * 3) % 240, y: 0, z: 3, heading: 0, speed: 1, sc: 1, d: Math.abs(((i * 3) % 240) - eye) + 0.5 })),
    ].sort((p, q) => p.d - q.d);
    crowd.draw(items, near, 1 / 30, f * 33);
    const s = crowd.stats(); assert.ok(s.live <= limit, `frame ${f}: ${s.live} rigs live (pool ${limit})`);
    const nearest = items.slice(0, near).filter((it) => it.b.hired);
    for (const it of nearest) assert.ok(crowd.rootOf(it.b.id), `frame ${f}: a near driver is rigged`);
  }
  // far drivers: the seated baked pose (the 4th per model), lifted onto the seat
  const inst = parent.children.filter((c) => c.isInstancedMesh);
  assert.equal(inst.length % 4, 0, 'four baked poses per model: two walking, standing, seated');
  assert.ok(inst.some((c, i) => i % 4 === 3 && c.count > 0), 'far drivers are drawn in the seated pose');
  const rigged = parent.children.filter((c) => c.isGroup).length; assert.ok(rigged <= limit);
  crowd.dispose(); assert.equal(crowd.stats().live, 0);
});

test('gait: idle when stopped, a walk when slow, a trot when faster, and no flicker at the edges', () => {
  assert.equal(gaitFor(0), 'idle'); assert.equal(gaitFor(0.05), 'idle');
  assert.equal(gaitFor(1.2), 'walk'); assert.equal(gaitFor(-1.2), 'walk', 'backing up walks');
  assert.equal(gaitFor(3.5), 'trot'); assert.equal(gaitFor(4), 'trot', 'the cart\'s top speed trots');
  // hysteresis: a trotting horse just under the trot speed keeps trotting; a walking one just over idle keeps walking
  assert.equal(gaitFor(GAIT.trot - GAIT.back / 2, 'trot'), 'trot');
  assert.equal(gaitFor(GAIT.trot - GAIT.back / 2, 'walk'), 'walk');
  assert.equal(gaitFor(GAIT.stop + 0.01, 'walk'), 'walk'); assert.equal(gaitFor(GAIT.stop + 0.01, 'idle'), 'idle');
  assert.equal(gaitFor(GAIT.stop / 2, 'trot'), 'idle', 'a sudden stop stands');
  // a cart speeding up then slowing down goes idle -> walk -> trot -> walk -> idle, each once
  const speeds = [...Array.from({ length: 50 }, (_, i) => i * 0.1), ...Array.from({ length: 50 }, (_, i) => 4.9 - i * 0.1), 0];
  let g = null; const seq = [];
  for (const s of speeds) { g = gaitFor(s, g); if (seq[seq.length - 1] !== g) seq.push(g); }
  assert.deepEqual(seq, ['idle', 'walk', 'trot', 'walk', 'idle']);
  // the clips play at the ground speed, within each gait's limits
  assert.equal(gaitRate('idle', 0), 1);
  assert.ok(Math.abs(gaitRate('walk', GAIT.clips.walk.speed) - 1) < 1e-9);
  for (const s of [0.2, 1, 2, 3, 4, 8]) for (const k of ['walk', 'trot']) { const r = gaitRate(k, s); assert.ok(r >= GAIT.clips[k].min && r <= GAIT.clips[k].max); }
  assert.ok(gaitRate('walk', 2) > gaitRate('walk', 1), 'faster walk, faster legs');
});
