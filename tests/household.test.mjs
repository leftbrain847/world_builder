// engine/household: the lens-agnostic household engine (needs, free will, queue, socials, careers, life stages),
// driven here by the tiny game in household_game.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { testWorld, GAME, CAREERS, FAMILY, CATALOG } from './household_game.mjs';
import {
  step, save, load, enqueue, cancel, interactionsFor, objectsOn, itemOf, relationshipOf, careerOf, clockOf, lifeStageInfo, SIM, setGame,
  nextShift, sendHome, arriveVisitor,
} from '../engine/household/index.js';
import { getRel } from '../engine/household/relationships.js';
import { growUp } from '../engine/household/life.js';

const LOT = 'lot_test';
const objOf = (world, item) => objectsOn(world, LOT).find((o) => o.item === item);
const fill = (nb, v = 90) => { for (const k of Object.keys(nb.needs)) nb.needs[k] = v; };

test('determinism: same seed, same orders, any frame size -> the same world', async () => {
  const a = await testWorld({ seed: 7 });
  const b = await testWorld({ seed: 7 });
  step(a.world, 2 * 1440);
  for (let i = 0; i < 2 * 1440; i += 6) { step(b.world, 4.5); step(b.world, 1.5); }
  assert.equal(save(a.world), save(b.world));
  const c = await testWorld({ seed: 8 });
  step(c.world, 2 * 1440);
  assert.notEqual(save(c.world), save(a.world));
});

test('save/load round-trips and replays identically; a version 1 save (bare rng) still loads', async () => {
  const { world } = await testWorld({ seed: 3 });
  step(world, 1440);
  const s = save(world);
  const copy = load(s, { game: GAME });
  assert.equal(save(copy), s);
  step(world, 600); step(copy, 600);
  assert.equal(save(copy), save(world));
  const v1 = JSON.parse(save(world));
  v1.version = 1; v1.rng = v1.rng.s;
  const old = load(JSON.stringify(v1));
  step(old, 120); step(world, 120);
  assert.equal(save(old), save(world));
  assert.throws(() => load('{"nope":1}'));
});

test('the engine carries no words: without a text table every event and label is its key', async () => {
  const words = { ...GAME, texts: {} };
  const { world, ids } = await testWorld({ seed: 4, game: words });
  step(world, 1440);
  assert.ok(world.events.length > 5);
  for (const e of world.events) assert.equal(e.text, e.kind, `event ${e.kind}`);
  const tv = objOf(world, 'screen');
  assert.equal(interactionsFor(world, ids[0], { kind: 'object', id: tv.id })[0].label, 'watch');
  // and with one, the game's words and parameters come through
  setGame(GAME);
  assert.equal(interactionsFor(world, ids[0], { kind: 'object', id: tv.id })[0].label, 'Watch (screen)');
  // no game content inside the engine files
  const dir = new URL('../engine/household/', import.meta.url);
  for (const f of readdirSync(dir)) {
    const src = readFileSync(new URL(f, dir), 'utf8');
    for (const w of ['pizza', 'cook_meal', 'watch_tv', 'Neighborhood', 'Okafor', 'charisma']) {
      assert.ok(!src.includes(w) || (w === 'charisma' && /e\.g\. its charisma/.test(src)), `${f} mentions ${w}`);
    }
  }
});

test('energy at zero: passes out where they stand and can not be ordered awake', async () => {
  const { world, who } = await testWorld({ seed: 2, autonomy: false });
  const bo = who('Bo');
  step(world, 1);
  bo.needs.energy = 0.01;
  step(world, 1);
  assert.equal(bo.action?.base, 'pass_out');
  assert.ok(bo.moodlets.some((m) => m.id === 'passed_out'));
  assert.ok(world.events.some((e) => e.kind === 'passed_out' && e.text === 'Bo fainted'));
  enqueue(world, bo.id, 'watch', { kind: 'object', id: objOf(world, 'screen').id });
  step(world, 5);
  assert.equal(bo.action?.base, 'pass_out');
  step(world, SIM.failure.passOutMinutes + 5);
  assert.ok(bo.needs.energy > 20);
});

test('bladder at zero: a puddle and an embarrassed moodlet; the game\'s implicit clean mops it up', async () => {
  const { world, who } = await testWorld({ seed: 2, autonomy: false });
  const ash = who('Ash');
  step(world, 1);
  ash.needs.bladder = 0.01;
  step(world, 1);
  const puddle = objOf(world, 'puddle');
  assert.ok(puddle);
  assert.equal(itemOf(world, puddle).id, 'puddle');
  assert.ok(ash.moodlets.some((m) => m.id === 'embarrassed'));
  const opts = interactionsFor(world, ash.id, { kind: 'object', id: puddle.id });
  assert.deepEqual(opts.map((o) => o.id), ['clean']);
  enqueue(world, ash.id, 'clean', { kind: 'object', id: puddle.id });
  step(world, 30);
  assert.ok(!world.objects[puddle.id]);
});

test('free will: hungry -> food, bursting -> toilet, tired at night -> bed; player orders come first', async () => {
  const { world, who } = await testWorld({ seed: 5, autonomy: true, townies: 0, members: [{ ...FAMILY[1] }] });
  const bo = who('Bo');
  const pick = (setup) => { fill(bo, 95); bo.action = null; bo.queue = []; bo.recent = {}; setup(); bo.thinkAt = 0; step(world, 0.25); return bo.action?.base; };
  assert.equal(pick(() => { bo.needs.hunger = 10; }), 'snack');
  assert.equal(pick(() => { bo.needs.bladder = 8; }), 'toilet');
  step(world, (22 * 60 - (world.t % 1440) + 1440) % 1440);
  assert.equal(pick(() => { bo.needs.energy = 20; }), 'sleep');
  bo.action = null; bo.queue = [];
  const r = enqueue(world, bo.id, 'watch', { kind: 'object', id: objOf(world, 'screen').id });
  assert.ok(r.ok);
  step(world, 0.25);
  assert.equal(bo.action?.base, 'watch');
  assert.equal(cancel(world, bo.id, 0) !== false, true);
});

test('menus: reasons come back in the game\'s words, hidden reasons are left out, costs show', async () => {
  const { world, who, hid } = await testWorld({ seed: 6, autonomy: false });
  const [ash, cy] = [who('Ash'), who('Cy')];
  const snack = interactionsFor(world, ash.id, { kind: 'object', id: objOf(world, 'cupboard').id })[0];
  assert.equal(snack.cost, 2);
  // a child can not ask for a hand in marriage, and the menu does not even offer it
  const social = interactionsFor(world, cy.id, { kind: 'neighbor', id: ash.id }).map((o) => o.id);
  assert.ok(social.includes('talk'));
  assert.ok(!social.includes('ask_hand'));
  world.households[hid].funds = 0;
  const r = enqueue(world, ash.id, 'snack', { kind: 'object', id: objOf(world, 'cupboard').id });
  step(world, 15);
  assert.ok(r.ok);
  assert.ok(world.events.some((e) => e.kind === 'cant' && e.text === 'Ash: Not enough money'));
});

test('careers: off to work at the hour, home with pay; a strong record brings a promotion', async () => {
  const { world, who, hid } = await testWorld({ seed: 2 });
  const bo = who('Bo');
  const lvl = CAREERS.office.levels[0];
  step(world, lvl.start * 60 - world.t + 1);
  assert.equal(bo.away?.kind, 'work');
  step(world, lvl.hours * 60 + 1);
  assert.equal(bo.away, null);
  assert.ok(world.events.some((e) => e.kind === 'pay' && e.who === bo.id && e.amount === lvl.pay * lvl.hours));
  bo.career.performance = 99;
  bo.skills.charm = 2;
  fill(bo, 95);
  step(world, 1440 - (world.t % 1440) + lvl.start * 60 + lvl.hours * 60 + 5);
  assert.equal(bo.career.level, 2);
  assert.equal(careerOf(world, bo.id).title, 'senior clerk');
  assert.ok(world.events.some((e) => e.kind === 'promotion' && e.text === 'Bo is now senior clerk'));
  assert.ok(world.households[hid].funds > 0);
});

function socialUntil(world, a, b, id, done, tries = 40) {
  for (let i = 0; i < tries; i++) {
    if (done()) return true;
    fill(a); fill(b);
    if (!enqueue(world, a.id, id, { kind: 'neighbor', id: b.id }).ok) { step(world, 5); continue; }
    step(world, 40);
  }
  return done();
}

test('socials, by effect: strangers -> friends -> partners -> engaged -> married -> a baby', async () => {
  const members = [
    { first: 'Di', last: 'Vale', age: 'adult', gender: 'f', traits: ['sweet'] },
    { first: 'Ed', last: 'Wren', age: 'adult', gender: 'm', traits: ['sweet'] },
  ];
  const { world, ids, hid } = await testWorld({ seed: 21, members, autonomy: false, townies: 0 });
  const [a, b] = ids.map((id) => world.neighbors[id]);
  const r = getRel(world, a.id, b.id);
  r.friendship = 0; r.romance = 0; r.flags = [];
  const rel = () => relationshipOf(world, a.id, b.id);
  assert.ok(socialUntil(world, a, b, 'hello', () => rel().flags.includes('met')));
  assert.ok(socialUntil(world, a, b, 'talk', () => rel().friendship >= 30), 'friends');
  assert.ok(socialUntil(world, a, b, 'wink', () => rel().romance >= 30), 'romance');
  assert.ok(socialUntil(world, a, b, 'heart_to_heart', () => rel().friendship >= 60), 'close');
  assert.ok(socialUntil(world, a, b, 'smooch', () => rel().flags.includes('partner')), 'partners');
  assert.ok(rel().flags.includes('kissed'));
  assert.ok(socialUntil(world, a, b, 'smooch', () => rel().romance >= 70), 'deeper');
  assert.ok(socialUntil(world, a, b, 'ask_hand', () => rel().flags.includes('engaged')), 'engaged');
  assert.ok(socialUntil(world, a, b, 'wed', () => rel().flags.includes('married')), 'married');
  assert.ok(world.events.some((e) => e.kind === 'married' && e.text === 'Di wed Ed'));
  assert.ok(socialUntil(world, a, b, 'start_family', () => !!a.pregnant || !!b.pregnant), 'expecting');
  step(world, SIM.family.pregnancyDays * 1440 + 60);
  const baby = Object.values(world.neighbors).find((n) => n.age === 'baby' && n.household === hid);
  assert.ok(baby);
  assert.deepEqual([...baby.parents].sort(), [a.id, b.id].sort());
  assert.equal(world.objects[baby.crib]?.item, 'basket', 'a baby goes to an item tagged crib');
  assert.ok(interactionsFor(world, a.id, { kind: 'neighbor', id: baby.id }).some((o) => o.id === 'rock_baby'));
});

test('socials: a mean one leaves a grudge that one marked forgives can mend', async () => {
  const { world, who } = await testWorld({ seed: 9, autonomy: false, townies: 0 });
  const [ash, bo] = [who('Ash'), who('Bo')];
  fill(ash); fill(bo);
  enqueue(world, ash.id, 'snipe', { kind: 'neighbor', id: bo.id });
  step(world, 30);
  assert.ok(relationshipOf(world, ash.id, bo.id).flags.includes('grudge'));
  assert.ok(socialUntil(world, ash, bo, 'make_up', () => !relationshipOf(world, ash.id, bo.id).flags.includes('grudge')));
});

test('aging: birthdays move life stages; growing old retires a worker with a pension', async () => {
  const { world, who } = await testWorld({ seed: 6, autonomy: false });
  const cy = who('Cy');
  cy.ageDays = SIM.life.stageDays.child - 1;
  step(world, 1440);
  assert.equal(cy.age, 'teen');
  assert.equal(lifeStageInfo(cy).age, 'teen');
  assert.ok(world.events.some((e) => e.kind === 'birthday' && e.who === cy.id));
  const bo = who('Bo');
  growUp(world, bo);
  assert.equal(bo.age, 'elder');
  assert.equal(bo.career, null);
  assert.ok(bo.retired?.pension > 0);
});

test('a game\'s tuning is merged over the defaults, and the next game starts from the defaults again', async () => {
  const base = SIM.needs.decayPerHour.hunger;
  setGame({ ...GAME, tuning: { needs: { decayPerHour: { hunger: 99 } }, extra: { knob: 1 } } });
  assert.equal(SIM.needs.decayPerHour.hunger, 99);
  assert.equal(SIM.extra.knob, 1);
  setGame(GAME);
  assert.equal(SIM.needs.decayPerHour.hunger, base);
  assert.equal(SIM.extra, undefined);
  assert.equal(SIM.kitchen.snackCost, 2);
});

test('a well-kept test house: three days on free will, nobody fails and the clock runs', async () => {
  const { world, ids } = await testWorld({ seed: 11 });
  step(world, 3 * 1440);
  assert.equal(clockOf(world.t).day, 4);
  for (const k of ['passed_out', 'accident', 'starving']) assert.ok(!world.events.some((e) => e.kind === k), k);
  for (const id of ids) assert.ok(world.neighbors[id].mood > -15, `${world.neighbors[id].first} mood ${world.neighbors[id].mood}`);
});

test('render blending: after every tick prev is where the tick began, arrivals included', async () => {
  const { world, who } = await testWorld({ seed: 4 });
  step(world, SIM.tickMinutes); // placement is a jump (prev = pos)
  let moved = 0;
  for (let i = 0; i < 2000; i++) {
    for (const nb of [who('Ash'), who('Bo'), who('Cy')]) {
      const before = { x: nb.pos.x, z: nb.pos.z }, at = nb.at;
      step(world, SIM.tickMinutes);
      if (nb.at !== at || !nb.at) continue;
      assert.deepEqual(nb.prev, before);
      if (nb.pos.x !== before.x || nb.pos.z !== before.z) moved++;
    }
  }
  assert.ok(moved > 50);
});

test('sent off at the start of a shift while still home: no free will on no lot, no crash', async () => {
  const { world, who } = await testWorld({ seed: 3 });
  const bo = who('Bo');
  step(world, 60);
  const s = nextShift(world, bo);
  step(world, s.start - world.t - SIM.tickMinutes);
  bo.action = null; bo.queue = []; bo.thinkAt = 0; bo.away = null; bo.at = bo.lot;
  fill(bo, 30);
  step(world, SIM.tickMinutes);
  assert.equal(bo.away?.kind, 'work');
  assert.equal(bo.at, null);
  assert.equal(bo.action, null);
  step(world, 120);
});

test('a guest whose walk out is cut short (a panic) still goes home', async () => {
  const { world, ids } = await testWorld({ seed: 5 });
  const guest = Object.values(world.neighbors).find((n) => n.npc && !ids.includes(n.id));
  arriveVisitor(world, guest.id, LOT, 120, null);
  step(world, 30);
  sendHome(world, guest);
  guest.action = null; guest.queue = []; // the leave_lot order was replaced (a fire, a panic)
  step(world, 90);
  assert.equal(guest.visit, null);
  assert.equal(guest.at, null);
});

test('goals already met when a household is made count as done, without points or news', async () => {
  const { world, ids } = await testWorld({ seed: 2 });
  assert.equal(world.events.filter((e) => e.kind === 'milestone' || e.kind === 'wish').length, 0);
  for (const id of ids) {
    const nb = world.neighbors[id];
    if (nb.age === 'baby') continue;
    assert.ok(!nb.moodlets.some((m) => m.id === 'milestone'));
  }
  // the parents' "a child" is already done (no points); the child's is not
  const [ash, bo, cy] = ids.map((id) => world.neighbors[id]);
  for (const p of [ash, bo]) { assert.ok(p.milestones.includes(1)); assert.equal(p.points, 0); }
  assert.ok(!cy.milestones.includes(1));
});

test('two floors: the only bed is upstairs; they climb the stairs (rise in between) and sleep on level 1', async () => {
  const hh = await import('../engine/household/index.js');
  // an open two-floor lot; the stub pathfinder knows one flight of stairs, foot at (12, 10) on 0, top at (12, 6) on 1
  const pathfinder = (world, lotId, level, from, to, toLevel = level) => {
    if (toLevel === level) return [{ x: to.x, z: to.z }];
    const [foot, top] = level === 0 ? [{ x: 12, z: 10 }, { x: 12, z: 6 }] : [{ x: 12, z: 6 }, { x: 12, z: 10 }];
    return [{ ...foot, level }, { ...top, level: toLevel, stairs: true }, { x: to.x, z: to.z, level: toLevel }];
  };
  const world = hh.createWorld({ seed: 9, game: GAME, catalog: CATALOG, townies: 0, pathfinder });
  const lot = { id: LOT, w: 14, d: 12, entry: { x: 7.5, z: 11.5 }, levels: [{ walls: [], openings: [] }, { walls: [], openings: [] }],
    objects: [{ item: 'cot', x: 3, z: 2, rot: 0, level: 1 }, { item: 'cupboard', x: 6, z: 9, rot: 0 }] };
  const hid = hh.addHousehold(world, { name: 'Reed', funds: 5000, members: [{ ...FAMILY[1], career: null }], lot });
  const bo = world.neighbors[world.households[hid].members[0]];
  assert.equal(bo.pos.level || 0, 0);
  step(world, (22 * 60 - (world.t % 1440) + 1440) % 1440);
  fill(bo, 95); bo.needs.energy = 15; bo.action = null; bo.queue = []; bo.thinkAt = 0;
  bo.pos = { x: 7.5, z: 10.5, level: 0 }; bo.path = [];
  let rose = false;
  for (let i = 0; i < 400 && !(bo.action?.base === 'sleep' && bo.action.phase === 'do'); i++) {
    step(world, SIM.tickMinutes);
    if (bo.pos.rise > 0 && bo.pos.rise < 1) rose = true;
  }
  assert.equal(bo.action?.base, 'sleep');
  assert.equal(bo.pos.level, 1);
  assert.ok(rose, 'pos.rise climbs between the floors');
  // and back down for a snack in the morning
  step(world, 9 * 60);
  fill(bo, 95); bo.needs.hunger = 5; bo.action = null; bo.queue = []; bo.thinkAt = 0;
  for (let i = 0; i < 400 && bo.action?.base !== 'snack'; i++) step(world, SIM.tickMinutes);
  for (let i = 0; i < 400 && bo.pos.level !== 0; i++) step(world, SIM.tickMinutes);
  assert.equal(bo.pos.level, 0);
});

test('elders made without a job start retired on a pension, unless the game says otherwise', async () => {
  const members = [
    { first: 'Ash', last: 'Reed', age: 'elder', gender: 'f' },
    { first: 'Bo', last: 'Reed', age: 'elder', gender: 'm', retired: false },
    { first: 'Cy', last: 'Reed', age: 'elder', gender: 'f', retired: { pension: 25 } },
    { first: 'Di', last: 'Reed', age: 'elder', gender: 'm', career: { id: 'office', level: 2 } },
    { first: 'Ed', last: 'Reed', age: 'adult', gender: 'm' },
  ];
  const { who } = await testWorld({ seed: 2, members, townies: 0 });
  assert.deepEqual(who('Ash').retired, { pension: SIM.life.startPension });
  assert.ok(!who('Bo').retired);
  assert.deepEqual(who('Cy').retired, { pension: 25 });
  assert.ok(!who('Di').retired && who('Di').career?.level === 2);
  assert.ok(!who('Ed').retired && !who('Ed').career);
});
