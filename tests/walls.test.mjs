// Walls Up / Cutaway / Down (web/walls.js): which walls of a room drop for a camera, which buildings stand between the
// camera and the person, which buildings open in Down (radius, hysteresis, budget), and that a room's place in the
// street (interior_plan.roomPlacement) lies in its building's footprint and matches the Explore ghost's frame.
import '../web/engine_kit.js'; // the engine starts empty: register the 1924 kit first
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, step } from '../engine/mold.js';
import { boomtown as lens } from '../lens/boomtown.js';
import { makePlan } from '../web/town_plan.js';
import { WALLS, nextWallMode, wallModeOf, roomWallCuts, roomCameraBox, buildingsBetween, openRooms, easeTo } from '../web/walls.js';
import { interiorSpecOf, roomFrame, roomPlacement } from '../web/interior_plan.js';

const STREETS = { streetsX: [11.55, 24.55], streetsY: [11.55, 19.55, 27.55, 36.55, 43.55] };
const world = createWorld(lens, 'walls');
for (let i = 0; i < 4; i++) step(world, lens);
const plan = makePlan(world, STREETS);

test('the setting cycles Up -> Cutaway -> Down -> Up and unknown values fall back to Up', () => {
  assert.equal(nextWallMode('up'), 'cutaway'); assert.equal(nextWallMode('cutaway'), 'down'); assert.equal(nextWallMode('down'), 'up');
  assert.equal(wallModeOf('down'), 'down'); assert.equal(wallModeOf(null), 'up'); assert.equal(wallModeOf('sideways'), 'up');
});

test('a room: Up keeps every wall, Down drops every wall, Cutaway drops the walls between the camera and the centre', () => {
  const size = { w: 8, d: 10 };
  assert.deepEqual(roomWallCuts(size, { x: 0, z: 4 }, 'up'), { front: false, back: false, left: false, right: false });
  assert.deepEqual(roomWallCuts(size, { x: 0, z: 4 }, 'down'), { front: true, back: true, left: true, right: true });
  assert.deepEqual(roomWallCuts(size, { x: 0, z: 4 }, 'cutaway'), { front: true, back: false, left: false, right: false }); // behind you as you come in
  assert.deepEqual(roomWallCuts(size, { x: 3.5, z: -4.5 }, 'cutaway'), { front: false, back: true, left: false, right: true }); // a corner: two walls
  assert.deepEqual(roomWallCuts(size, { x: 0, z: 0 }, 'cutaway'), { front: false, back: false, left: false, right: false }); // the middle: none
  assert.deepEqual(roomWallCuts(size, { x: -9, z: 0 }, 'cutaway'), { front: false, back: false, left: true, right: false }); // outside, past the left wall
  // the camera may pull back past a lowered wall, not past a standing one
  const box = roomCameraBox(size, { front: true, back: false, left: false, right: false });
  assert.equal(box.maxZ, 5 + WALLS.room.pull); assert.equal(box.minZ, -5); assert.equal(box.minX, -4); assert.equal(box.maxX, 4);
});

test('Cutaway in the town: a building between the camera and the person is in the way; one beside the sightline or under it is not', () => {
  const fp = [{ rect: [10, 10, 20, 20], h: 12, placeId: 1 }, { rect: [30, 10, 40, 20], h: 12, placeId: 2 }, { rect: [10, 30, 20, 40], h: 4, placeId: 3 }];
  const person = { x: 15, y: 1.3, z: 25 };
  assert.deepEqual(buildingsBetween(fp, { x: 15, y: 6, z: 2 }, person), [1]); // behind building 1
  assert.deepEqual(buildingsBetween(fp, { x: 45, y: 6, z: 25 }, person), []); // down the street: clear
  assert.deepEqual(buildingsBetween(fp, { x: 15, y: 30, z: 2 }, person), []); // high above: the sightline clears the roof
  assert.deepEqual(buildingsBetween(fp, { x: 15, y: 3, z: 45 }, person), [3]); // the low one behind, below its roof
  const two = buildingsBetween([...fp, { rect: [10, -10, 20, 0], h: 12, placeId: 4 }], { x: 15, y: 6, z: -20 }, person);
  assert.deepEqual(two, [4, 1]); // nearest the camera first
});

test('Down: rooms open within the radius, nearest first, at most max, and stay open until past the hysteresis', () => {
  const C = { radius: 45, hyst: 8, max: 3 };
  const cands = [{ id: 1, x: 10, z: 0 }, { id: 2, x: 30, z: 0 }, { id: 3, x: 44, z: 0 }, { id: 4, x: 50, z: 0 }, { id: 5, x: 0, z: 20 }];
  assert.deepEqual(openRooms(cands, { x: 0, z: 0 }, [], C), [1, 5, 2]); // 3 is in range but over budget; 4 is out
  assert.deepEqual(openRooms(cands, { x: 0, z: 0 }, [], { ...C, max: 9 }), [1, 5, 2, 3]);
  // moving 5 m on: 4 (now 45 m) would open; 3 stays (hysteresis), and an open room keeps its place against a new one
  let open = openRooms(cands, { x: 0, z: 0 }, [], { ...C, max: 9 });
  open = openRooms(cands, { x: -6, z: 0 }, open, { ...C, max: 9 }); // 3 is now 50 m: within 45 + 8
  assert.ok(open.includes(3), 'still open inside the hysteresis band');
  open = openRooms(cands, { x: -10, z: 0 }, open, { ...C, max: 9 }); // 3 is 54 m: past 53, closed
  assert.ok(!open.includes(3));
  const again = openRooms(cands, { x: -8.5, z: 0 }, open, { ...C, max: 9 }); // back to 52.5 m: not reopened until within 45
  assert.ok(!again.includes(3));
  // at the budget's edge an open room beats a new one a little nearer (no swapping back and forth)
  const pair = [{ id: 7, x: 20, z: 0 }, { id: 8, x: 19, z: 0 }];
  assert.deepEqual(openRooms(pair, { x: 0, z: 0 }, [7], { ...C, max: 1 }), [7]);
  assert.deepEqual(openRooms(pair, { x: 0, z: 0 }, [], { ...C, max: 1 }), [8]);
  // the phone budget is smaller and its radius shorter
  assert.ok(WALLS.town.max.small < WALLS.town.max.big && WALLS.town.radius.small < WALLS.town.radius.big);
});

test('walls ease toward their height and land on it', () => {
  let h = 4; for (let i = 0; i < 200; i++) h = easeTo(h, WALLS.skirt, 1 / 60);
  assert.equal(h, WALLS.skirt);
  const a = easeTo(4, 0.4, 1 / 60), b = easeTo(4, 0.4, 1 / 30);
  assert.ok(a < 4 && b < a, 'a longer frame moves further');
  assert.equal(easeTo(4, 0.4, 0), 4);
});

test('every room is placed in its building: inside the footprint, lined up on the door, the same map as the ghost frame', () => {
  let n = 0;
  for (const pp of plan.places.filter((q) => q.door)) {
    const spec = interiorSpecOf(pp, world.places.find((q) => q.id === pp.id)); if (!spec) continue; n++;
    const P = roomPlacement(pp, spec, 0.15), F = roomFrame(pp, spec), c = Math.cos(P.rot), s = Math.sin(P.rot);
    const place = (x, z) => ({ x: P.x + x * c + z * s, z: P.z - x * s + z * c }); // three.js rotation.y = rot, then position
    const r = pp.rect, m = 0.05;
    for (const [x, z] of [[-spec.w / 2, -spec.d / 2], [spec.w / 2, -spec.d / 2], [-spec.w / 2, spec.d / 2], [spec.w / 2, spec.d / 2], [spec.doorX, spec.d / 2]]) {
      const q = place(x, z), g = F.toStreet(x, z);
      assert.ok(Math.abs(q.x - g.x) < 1e-6 && Math.abs(q.z - g.z) < 1e-6, `${pp.key}: placement matches the ghost frame`);
      assert.ok(q.x > r[0] - m && q.x < r[2] + m && q.z > r[1] - m && q.z < r[3] + m, `${pp.key}: corner (${x}, ${z}) in the lot`);
    }
    const door = place(spec.doorX, spec.d / 2); // the room's door on the facade's door
    assert.ok(Math.hypot(door.x - pp.door.x, door.z - pp.door.z) < 1.0, `${pp.key}: the room's door is at the facade's door`);
    assert.ok(P.lot.w === pp.facade.w && P.lot.d === pp.facade.d, `${pp.key}: the lot floor is the facade's footprint`);
    const lc = P.lot; assert.ok(lc.x > r[0] && lc.x < r[2] && lc.z > r[1] && lc.z < r[3], `${pp.key}: the lot floor is centred in the footprint`);
    assert.equal(P.y, 0.15);
  }
  assert.ok(n >= 10, `rooms checked: ${n}`);
});

test('a room cut: lowered walls (and their door frame and glass) stop at skirting height, furniture keeps its height', async () => {
  const { buildInterior } = await import('../vendor/3d_engine/interiors.js');
  const { createRoomCut } = await import('../web/room_cut.js');
  const pp = plan.places.find((q) => q.key === 'diner'), spec = interiorSpecOf(pp, world.places.find((q) => q.id === pp.id));
  const room = buildInterior(spec.kind, { ...spec, device: 'phone' }, {}, spec.seed);
  const top = (n) => { const g = room.group.getObjectByName(n).geometry; g.computeBoundingBox(); return g.boundingBox.max.y; };
  const furnitureTop = top('kit_wood'), cut = createRoomCut(room);
  cut.snap({ x: 0, z: spec.d }, 'cutaway'); // the camera out past the front wall
  assert.deepEqual(cut.cuts, { front: true, back: false, left: false, right: false });
  assert.ok(Math.abs(top('wall_front') - WALLS.skirt) < 1e-6, 'front wall at skirting');
  assert.ok(top('wall_back') > 2.5, 'back wall up');
  assert.equal(room.group.getObjectByName('ceiling').visible, false);
  const trim = room.group.getObjectByName('kit_trim').geometry.attributes.position, iz = spec.d / 2;
  for (let i = 0; i < trim.count; i++) if (trim.getZ(i) > iz - 0.25) assert.ok(trim.getY(i) <= WALLS.skirt + 1e-6, 'the door frame lowers with its wall');
  assert.equal(top('kit_wood'), furnitureTop, 'furniture untouched');
  cut.snap({ x: 0, z: 0 }, 'down');
  for (const s of ['front', 'back', 'left', 'right']) assert.ok(Math.abs(top(`wall_${s}`) - WALLS.skirt) < 1e-6, s);
  cut.snap({ x: 0, z: 0 }, 'up');
  assert.ok(top('wall_front') > 2.5); assert.equal(room.group.getObjectByName('ceiling').visible, true);
});
