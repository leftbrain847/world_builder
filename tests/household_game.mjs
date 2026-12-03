// A tiny game poured into engine/household for its tests: a handful of interactions, socials, traits, one career,
// one goal set and a small furnished house. Real games (e.g. the life sim) supply their own, much larger, tables.
import * as kit from '../engine/household/kit.js';

const ALL = ['child', 'teen', 'adult', 'elder'];
const BIG = ['teen', 'adult', 'elder'];
const working = (ctx) => (ctx.obj && !kit.working(ctx.obj) ? 'broken' : null);
const onIt = (s, item) => kit.spotIsOn(item, s) || !item.spots;
const nightish = (world) => { const h = kit.hourOf(world.t); return h >= 21 || h < 6; };

export const INTERACTIONS = {
  snack: {
    est: 6, anim: 'eat', ages: ALL, category: 'need', autonomous: true, guests: true,
    ads: () => ({ hunger: 45 }), check: working,
    plan: (ctx) => [{ obj: ctx.obj.id, dur: 6, anim: 'eat' }],
    fx: { hunger: 7 },
    start: (ctx) => (kit.spend(ctx.world, ctx.nb.household, kit.SIM.kitchen.snackCost) ? null : 'broke'),
    cost: () => kit.SIM.kitchen.snackCost,
  },
  sleep: {
    est: 420, anim: 'sleep', ages: ALL, category: 'need', autonomous: true, sleeps: true,
    ads: (ctx) => ({ energy: 70 * (nightish(ctx.world) ? 1.4 : 0.6), comfort: 10 }),
    bonus: (ctx) => (nightish(ctx.world) ? kit.SIM.autonomy.sleepNightBonus * (1 - ctx.nb.needs.energy / 100) : 0),
    check: (ctx) => working(ctx) || (ctx.nb.needs.energy > 92 ? 'not_tired' : null),
    plan: (ctx) => [{ obj: ctx.obj.id, dur: 10 * 60, anim: 'sleep', seat: true, sleeping: true, spots: onIt }],
    tick: (ctx, act, m) => kit.addNeed(ctx.nb, 'energy', (100 / 420) * m),
    until: (ctx) => ctx.nb.needs.energy >= 99 && !nightish(ctx.world),
  },
  toilet: {
    est: 5, anim: 'toilet', ages: ALL, category: 'need', autonomous: true, guests: true, private: true,
    ads: () => ({ bladder: 90 }), check: working,
    plan: (ctx) => [{ obj: ctx.obj.id, dur: 8, fill: 'bladder', anim: 'toilet', seat: true }],
    fx: { bladder: 24 },
  },
  shower: {
    est: 15, anim: 'shower', ages: ALL, category: 'need', autonomous: true, private: true,
    ads: () => ({ hygiene: 70 }), check: working,
    plan: (ctx) => [{ obj: ctx.obj.id, dur: 15, fill: 'hygiene', anim: 'shower', seat: true }],
    fx: { hygiene: 8 },
  },
  sit: {
    est: 20, anim: 'sit', ages: ALL, category: 'need', autonomous: true, guests: true,
    ads: (ctx) => ({ comfort: 18 + (ctx.item.comfort || 0) * 3 }),
    plan: (ctx) => [{ obj: ctx.obj.id, dur: 20, fill: 'comfort', anim: 'sit', seat: true, spots: onIt }],
  },
  watch: {
    est: 60, anim: 'watch_tv', ages: ALL, category: 'fun', autonomous: true, guests: true,
    ads: () => ({ fun: 40 }), check: working,
    plan: (ctx) => [{ obj: ctx.obj.id, dur: 60, anim: 'watch_tv' }],
    fx: { fun: 1.4 },
  },
  jog: {
    est: 40, anim: 'exercise', ages: BIG, category: 'skill', autonomous: true,
    ads: () => ({ fun: 10, hygiene: -10 }), bonus: () => 6, check: working,
    plan: (ctx) => [{ obj: ctx.obj.id, dur: 40, anim: 'exercise' }],
    skill: { name: 'fitness', rate: 1 },
    done: (ctx) => { ctx.nb.stats.jogs = (ctx.nb.stats.jogs || 0) + 1; },
  },
  clean: {
    est: 8, anim: 'clean', ages: ALL, category: 'chore', autonomous: true, implicit: true, fixes: true,
    applies: (obj) => obj.item === 'puddle' || (obj.state?.dirt || 0) > kit.SIM.objects.dirtyAt,
    ads: () => ({ room: 35 }),
    plan: (ctx) => [{ obj: ctx.obj.id, dur: 6, anim: 'clean', spots: (s, item) => !kit.spotIsOn(item, s) }],
    done: (ctx) => { if (ctx.obj.item === 'puddle') kit.removeObject(ctx.world, ctx.obj.id); else ctx.obj.state.dirt = 0; },
  },
  rock_baby: {
    anim: 'idle', ages: BIG, category: 'care', on: 'neighbor', autonomous: true,
    applies: (other) => other.age === 'baby',
    ads: (ctx) => ({ care: ctx.other ? (100 - ctx.other.needs.fun) * 0.6 : 0 }),
    check: (ctx) => (ctx.other?.needs.fun > 92 ? 'no_need' : null),
    plan: (ctx) => [{ neighbor: ctx.other.id, dur: 10, anim: 'idle', fill: null }],
    tick: (ctx, act, m) => { kit.addNeed(ctx.other, 'fun', 6 * m); kit.addNeed(ctx.other, 'hunger', 5 * m); kit.addNeed(ctx.other, 'hygiene', 5 * m); kit.addNeed(ctx.other, 'social', 5 * m); },
  },
  pay_bills: {
    noRefuse: true, anim: 'phone', ages: ['adult', 'elder'], category: 'chore', on: 'self', autonomous: true,
    check: (ctx) => { const hh = ctx.world.households[ctx.nb.household]; return !hh?.bills ? 'no_bills' : hh.funds < hh.bills ? 'broke' : null; },
    ads: () => ({}), bonus: (ctx) => (ctx.world.households[ctx.nb.household]?.bills ? 30 : 0),
    plan: () => [{ here: true, dur: 4, anim: 'phone' }],
    done: (ctx) => kit.payBillsNow(ctx.world, ctx.nb),
    cost: (ctx) => ctx.world.households[ctx.nb.household]?.bills || 0,
  },
};

const social = (o) => ({ anim: 'talk', reply: 'talk', category: 'friendly', ...o });
export const SOCIALS = {
  hello: social({ label: 'hello', anim: 'wave', reply: 'wave', friendship: 3, rejectFriendship: -1, introduces: true, maxKnown: true, autonomous: true, accept: 0.9, minutes: 2, social: 0.8 }),
  talk: social({ label: 'talk', friendship: 4, rejectFriendship: -2, autonomous: true, accept: 0.8, smallTalk: true, moodlets: { actor: 'nice_talk', target: 'nice_talk' } }),
  heart_to_heart: social({ label: 'heart to heart', friendship: 9, rejectFriendship: -4, minFriendship: 22, autonomous: true, minutes: 12, closeness: true }),
  wink: social({ label: 'wink', category: 'romantic', friendship: 2, romance: 8, rejectFriendship: -4, rejectRomance: -4, minFriendship: 12, romantic: true, autonomous: true, accept: 0.5, romanceStep: true }),
  smooch: social({ label: 'smooch', anim: 'kiss', reply: 'kiss', category: 'romantic', friendship: 4, romance: 12, rejectFriendship: -8, rejectRomance: -10, minFriendship: 25, minRomance: 28, romantic: true, autonomous: true, accept: 0.5, minutes: 3, effect: 'kiss', romanceStep: true }),
  ask_hand: social({ label: 'ask for a hand', category: 'special', friendship: 10, romance: 10, rejectFriendship: -15, rejectRomance: -20, minFriendship: 55, minRomance: 65, romantic: true, needs: 'partner', accept: 0.45, minutes: 4, effect: 'engage' }),
  wed: social({ label: 'wed', category: 'special', friendship: 12, romance: 12, romantic: true, needs: 'engaged', accept: 0.85, minutes: 20, effect: 'marry' }),
  share_home: social({ label: 'share a home', category: 'special', friendship: 5, minFriendship: 50, needs: 'close', accept: 0.55, minutes: 4, effect: 'move_in' }),
  start_family: social({ label: 'start a family', category: 'special', friendship: 4, romance: 6, romantic: true, needs: 'couple_home', accept: 0.8, minutes: 30, effect: 'conceive' }),
  snipe: social({ label: 'snipe', category: 'mean', friendship: -12, rejectFriendship: -8, autonomous: true, always: true, social: 0.3, moodlets: { target: 'stung' } }),
  make_up: social({ label: 'make up', friendship: 9, rejectFriendship: -2, needsGrudge: true, autonomous: true, accept: 0.7, forgives: true, autoWeight: 0.8 }),
  see_out: social({ label: 'see out', anim: 'wave', reply: 'wave', friendship: 1, always: true, needs: 'visitor', minutes: 2, social: 0.4, effect: 'send_home' }),
};

export const TRAITS = {
  tidy: { decay: { hygiene: 1.1 }, likes: { clean: 2.2 }, mess: 2, conflicts: ['messy'] },
  messy: { likes: { clean: 0.4 }, mess: 0.4, conflicts: ['tidy'] },
  sporty: { likes: { jog: 1.8 }, skillMul: { fitness: 1.4 }, decay: { energy: 1.05 } },
  sweet: { flags: { romanceLean: true, forgiveMul: 1.75 } },
  prickly: { flags: { meanLean: true }, social: { accept: -0.05 } },
  jolly: { flags: { idleLaugh: 0.3 } },
};

const M = (amount, minutes) => ({ amount, minutes });
export const MOODLETS = {
  starving: M(-30, 30), hungry: M(-12, 30), exhausted: M(-30, 30), sleepy: M(-10, 30), bursting: M(-22, 30), smelly: M(-12, 30),
  bored: M(-10, 30), lonely: M(-10, 30), uncomfortable: M(-6, 30), dreary_room: M(-8, 30), lovely_room: M(10, 30),
  passed_out: M(-20, 240), embarrassed: M(-18, 240), nice_talk: M(6, 120), stung: M(-12, 240), angry: M(-15, 240),
  hired: M(15, 480), promoted: M(25, 720), demoted: M(-20, 720), birthday: M(15, 720), grieving: M(-35, 2880),
  in_love: M(15, 480), first_kiss: M(18, 720), engaged: M(25, 1440), just_married: M(35, 2880), moved_in: M(12, 720),
  new_baby: M(25, 1440), skill_up: M(8, 240), want_fulfilled: M(12, 360), milestone: M(15, 720), lifetime_wish: M(40, 2880), new_friend: M(10, 480),
};

const lvl = (level, title, pay, needs) => ({ level, title, pay, days: [0, 1, 2, 3, 4], start: 9, hours: 8, needs });
export const CAREERS = {
  office: {
    label: 'office', main: 'charm', side: 'fitness', workNeeds: {},
    levels: [lvl(1, 'clerk', 15, { skills: {}, friends: 0 }), lvl(2, 'senior clerk', 22, { skills: { charm: 1 }, friends: 0 }), lvl(3, 'manager', 35, { skills: { charm: 3 }, friends: 1 })],
  },
};

export const WANTS = {
  talk_once: { text: 'talk', points: 100, deed: { type: 'social', id: 'talk' } },
  jog_once: { text: 'jog', points: 100, deed: { type: 'do', id: 'jog' } },
  fitness_up: { text: 'fitness {level}', points: 150, skill: 'fitness', deed: { type: 'skill_up', skill: 'fitness' } },
};
export const ASPIRATIONS = {
  homebody: { label: 'homebody', wants: ['talk_once', 'jog_once'], milestones: [{ text: 'a friend', points: 500, goal: { type: 'friends', count: 1 } }, { text: 'a child', points: 900, goal: { type: 'children', count: 1 } }], wishes: [{ id: 'many_friends', text: 'three friends', goal: { type: 'friends', count: 3 } }] },
};

export const TEXTS = {
  EVENT_TEXT: {
    passed_out: (p, h) => `${h.first(p.who)} fainted`,
    accident: (p, h) => `${h.first(p.who)} had an accident`,
    promotion: (p, h) => `${h.first(p.who)} is now ${p.title}`,
    married: (p, h) => `${h.first(p.who)} wed ${h.first(p.with)}`,
    cant: (p, h) => `${h.first(p.who)}: ${p.reason}`,
  },
  ACTION_LABELS: { snack: 'Snack', sleep: 'Sleep', toilet: 'Toilet', watch: (p) => `Watch (${p.item})` },
  REASONS: { too_young: 'Too young', broke: 'Not enough money' },
};

const wall = (id, x0, z0, x1, z1) => ({ id, x0, z0, x1, z1, height: 2.8 });
const door = (id, w, at) => ({ id, wall: w, at, kind: 'door' });
const spot = (id, x, z) => ({ id, x, z });
const front = spot('front', 0.5, 1.45);
export const CATALOG = [
  { id: 'cupboard', category: 'appliances', footprint: [1, 1], environment: 0, interactions: ['snack'], spots: [front], tags: ['food'] },
  { id: 'cot', category: 'beds', footprint: [1, 2], comfort: 4, environment: 1, interactions: ['sleep'], spots: [spot('lie', 0.5, 1.1)], tags: ['bed'] },
  { id: 'big_cot', category: 'beds', footprint: [2, 2], comfort: 6, environment: 2, interactions: ['sleep'], spots: [spot('l', 0.5, 1.1), spot('r', 1.5, 1.1)], tags: ['bed'] },
  { id: 'loo', category: 'plumbing', footprint: [1, 1], environment: 0, interactions: ['toilet'], spots: [spot('seat', 0.5, 0.45)] },
  { id: 'wash', category: 'plumbing', footprint: [1, 1], environment: 0, interactions: ['shower'], spots: [spot('in', 0.5, 0.5)] },
  { id: 'bench', category: 'seating', footprint: [2, 1], comfort: 5, environment: 1, interactions: ['sit'], spots: [spot('a', 0.5, 0.5), spot('b', 1.5, 0.5)], tags: ['seat'] },
  { id: 'screen', category: 'electronics', footprint: [1, 1], environment: 1, interactions: ['watch'], spots: [front] },
  { id: 'track', category: 'hobbies', footprint: [1, 2], environment: 0, interactions: ['jog'], spots: [spot('on', 0.5, 1)] },
  { id: 'basket', category: 'kids', footprint: [1, 1], environment: 1, interactions: [], spots: [spot('baby', 0.5, 0.5), front], tags: ['crib'] },
  { id: 'fern', category: 'decor', footprint: [1, 1], environment: 4, interactions: [], spots: [] },
];

export function house(id = 'lot_test') {
  return {
    id, w: 14, d: 12, entry: { x: 7.5, z: 11.5 },
    levels: [{ walls: [wall('a', 1, 1, 12, 1), wall('b', 12, 1, 12, 9), wall('c', 1, 9, 12, 9), wall('d', 1, 1, 1, 9), wall('e', 4, 1, 4, 4)], openings: [door('o1', 'c', 6.5), door('o2', 'e', 2)], floors: {} }],
    objects: [
      { item: 'loo', x: 1, z: 1, rot: 0 }, { item: 'wash', x: 2, z: 1, rot: 0 },
      { item: 'cupboard', x: 1, z: 6, rot: 1 }, { item: 'cupboard', x: 1, z: 7, rot: 1 },
      { item: 'big_cot', x: 5, z: 1, rot: 0 }, { item: 'cot', x: 10, z: 1, rot: 0 }, { item: 'basket', x: 8, z: 1, rot: 0 },
      { item: 'bench', x: 6, z: 7, rot: 2 }, { item: 'screen', x: 6, z: 5, rot: 0 }, { item: 'track', x: 10, z: 5, rot: 0 },
      { item: 'fern', x: 11, z: 8, rot: 0 }, { item: 'fern', x: 3, z: 8, rot: 0 },
    ],
  };
}

const FIRST = ['Ash', 'Bo', 'Cy', 'Di', 'Ed', 'Fi', 'Gus', 'Hal', 'Ivy', 'Jo'];
const LAST = ['Reed', 'Stone', 'Vale', 'Wren'];
export const GAME = {
  traits: TRAITS, skills: ['charm', 'fitness'], moodlets: MOODLETS, socials: SOCIALS, careers: CAREERS,
  aspirations: ASPIRATIONS, wants: WANTS, traitWants: { sporty: ['jog_once'] }, rewards: {}, commonWants: ['talk_once', 'fitness_up'],
  names: { first: (rng) => FIRST[Math.floor(rng() * FIRST.length)], last: (rng) => LAST[Math.floor(rng() * LAST.length)] },
  interactions: INTERACTIONS, texts: TEXTS, tuning: { kitchen: { snackCost: 2 }, social: { skill: 'charm' } },
  hideReasons: ['not_appropriate', 'not_guest', 'already_met', 'no_grudge', 'no_need', 'live_together', 'too_young'],
  kinds: { byCategory: ['plumbing', 'electronics'] },
};

export const FAMILY = [
  { first: 'Ash', last: 'Reed', age: 'adult', gender: 'f', traits: ['tidy', 'sweet'], aspiration: 'homebody', partner: 1, partnerKind: 'married' },
  { first: 'Bo', last: 'Reed', age: 'adult', gender: 'm', traits: ['sporty', 'jolly'], aspiration: 'homebody', career: { id: 'office', level: 1 } },
  { first: 'Cy', last: 'Reed', age: 'child', gender: 'f', traits: ['messy'], aspiration: 'homebody' },
];

// a world with the test family in the test house
export async function testWorld({ seed = 1, members = FAMILY, autonomy = true, funds = 5000, townies = 3, game = GAME } = {}) {
  const hh = await import('../engine/household/index.js');
  const world = hh.createWorld({ seed, game, catalog: CATALOG, townies });
  const hid = hh.addHousehold(world, { name: 'Reed', funds, members: members.map((m) => ({ ...m, autonomy })), lot: house() });
  const ids = [...world.households[hid].members];
  const who = (first) => Object.values(world.neighbors).find((n) => n.first === first && n.household === hid);
  return { world, hid, ids, who, hh };
}
