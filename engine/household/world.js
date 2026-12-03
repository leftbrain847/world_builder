// World state: creation, ids, events, catalog lookups, objects, households and neighbors.
// Runtime-only things (the catalog, a pathfinder, path/grid caches) live in a WeakMap keyed by the world, so the
// world itself stays plain JSON.
import { eventText } from './text.js';
import { SIM, NEEDS, AGES } from './config.js';
import { SKILLS } from './game.js';
import { seedState, rand, makeRng } from './rng.js';
import { TRAITS, randomTraits, TRAIT_IDS } from './game.js';
import { ASPIRATIONS, ASPIRATION_IDS } from './game.js';
import { randomFirst, randomLast, setGame } from './game.js';

const ENV = new WeakMap();
let defaultCatalog = {};

// Objects the engine itself spawns (no catalog entry). The renderer can draw these from the id; the game's
// table should offer an interaction named 'clean' to mop one up.
export const SIM_ITEMS = {
  puddle: {
    id: 'puddle', category: 'misc', price: 0, footprint: [1, 1], height: 0.01, ads: {},
    comfort: 0, environment: 0, interactions: ['clean'], spots: [{ id: 'side', x: 0.5, z: 1.1 }], blocks: false,
    tags: ['puddle', 'mess'], virtual: true,
  },
};

function normaliseCatalog(catalog) {
  if (!catalog) return null;
  if (Array.isArray(catalog)) return Object.fromEntries(catalog.map((it) => [it.id, it]));
  if (catalog.items && Array.isArray(catalog.items)) return normaliseCatalog(catalog.items);
  return catalog;
}

export function setDefaultCatalog(catalog) { defaultCatalog = normaliseCatalog(catalog) || {}; }

export function attachEnv(world, { catalog, pathfinder } = {}) {
  const cat = normaliseCatalog(catalog) || defaultCatalog;
  ENV.set(world, { catalog: cat, pathfinder: pathfinder || null, grids: {}, rooms: {} });
  return world;
}
export function env(world) {
  let e = ENV.get(world);
  if (!e) { attachEnv(world); e = ENV.get(world); }
  return e;
}

export function itemOf(world, objOrItemId) {
  const id = typeof objOrItemId === 'string' ? objOrItemId : objOrItemId?.item;
  return env(world).catalog[id] || SIM_ITEMS[id] || null;
}

export function createWorld({ seed = 1, game, catalog, pathfinder, townies, startMinute } = {}) {
  if (game) setGame(game);
  townies ??= SIM.visitors.townies; startMinute ??= SIM.startMinute;
  if (catalog) setDefaultCatalog(catalog);
  const world = {
    version: SIM.version, seed, rng: seedState(seed), t: startMinute, speed: 1, acc: 0, tick: 0,
    households: {}, neighbors: {}, lots: {}, objects: {}, rels: {},
    events: [], eventSeq: 0, nextId: 1, active: null,
    layoutRev: {}, // lot id -> change counter (pathfinding and room caches)
    lastDay: Math.floor(startMinute / 1440) + 1,
    lastHour: Math.floor(startMinute / 60),
    pending: [], // scheduled events: { at, kind, ... } (invited guests, adoptions, and the game's own kinds)
  };
  attachEnv(world, { catalog, pathfinder });
  if (townies > 0) addTownies(world, townies);
  return world;
}

export function newId(world, prefix) { return `${prefix}${world.nextId++}`; }

// UI notification. who: neighbor id or null.
// an event is a kind plus plain parameters; its sentence comes from the text table (textKey, default the kind)
export function emit(world, kind, who, params = {}, textKey = kind) {
  // a plain string is still accepted as ready-made text (older call sites and tools)
  const text = typeof params === 'string' ? params : eventText(world, textKey, { ...params, who: who ?? null });
  if (typeof params === 'string') params = {};
  const ev = { ...params, n: ++world.eventSeq, t: world.t, kind, who: who ?? null, text };
  world.events.push(ev);
  if (world.events.length > SIM.maxEvents) world.events.splice(0, world.events.length - SIM.maxEvents);
  return ev;
}

export const fullName = (nb) => `${nb.first} ${nb.last}`.trim();

// ---------------------------------------------------------------- lots and objects

export function touchLot(world, lotId) { world.layoutRev[lotId] = (world.layoutRev[lotId] || 0) + 1; }

export function addLot(world, lot) {
  const { objects, ...rest } = lot;
  world.lots[lot.id] = structuredCloneSafe(rest);
  touchLot(world, lot.id);
  for (const o of objects || []) addObject(world, { ...o, lot: lot.id });
  return lot.id;
}

function structuredCloneSafe(v) { return JSON.parse(JSON.stringify(v)); }

export function addObject(world, { id, item, lot, x, z, level = 0, rot = 0, color = 0, state = {} }) {
  const oid = id && !world.objects[id] ? id : newId(world, 'o');
  world.objects[oid] = { id: oid, item, lot, x, z, level, rot, color, state: { ...state } };
  touchLot(world, lot);
  return oid;
}

export function removeObject(world, oid) {
  const o = world.objects[oid];
  if (!o) return;
  // anyone using it stops
  for (const nb of Object.values(world.neighbors)) {
    if (nb.action && nb.action.stages?.some((s) => s.obj === oid)) nb.action.abort = 'gone';
  }
  delete world.objects[oid];
  touchLot(world, o.lot);
}

export function moveObject(world, oid, { x, z, rot, level }) {
  const o = world.objects[oid];
  if (!o) return;
  if (x != null) o.x = x;
  if (z != null) o.z = z;
  if (rot != null) o.rot = rot;
  if (level != null) o.level = level;
  for (const nb of Object.values(world.neighbors)) {
    if (nb.action && nb.action.stages?.some((s) => s.obj === oid)) nb.action.abort = 'moved';
  }
  touchLot(world, o.lot);
}

export const objectsOn = (world, lotId) => Object.values(world.objects).filter((o) => o.lot === lotId);

// ---------------------------------------------------------------- neighbors and households

export function blankStats() {
  return { kisses: 0, promotions: 0, earned: 0, friendsMade: 0 }; // the game counts its own (stats[key] = (stats[key] || 0) + 1)
}

export function makeNeighbor(world, init = {}, householdId = null) {
  const rng = () => rand(world);
  const gender = init.gender || (rand(world) < 0.5 ? 'f' : 'm');
  const age = AGES.includes(init.age) ? init.age : 'adult';
  const traits = (init.traits || randomTraits(rng, age === 'baby' ? 1 : age === 'child' ? 2 : 3)).filter((t) => TRAITS[t]);
  const aspiration = init.aspiration && ASPIRATIONS[init.aspiration] ? init.aspiration
    : ASPIRATION_IDS[Math.floor(rand(world) * ASPIRATION_IDS.length)];
  const wishes = ASPIRATIONS[aspiration].wishes;
  const skills = Object.fromEntries(SKILLS.map((s) => [s, Math.max(0, Math.min(10, init.skills?.[s] ?? 0))]));
  const needs = { ...SIM.needs.start, ...(init.needs || {}) };
  if (age === 'baby') needs.bladder = 100;
  const nb = {
    id: init.id && !world.neighbors[init.id] ? init.id : newId(world, 'n'),
    first: init.first || randomFirst(rng, gender), last: init.last || randomLast(rng),
    age, ageDays: init.ageDays ?? 0, gender, traits, aspiration,
    lifetimeWish: init.lifetimeWish || wishes[Math.floor(rand(world) * wishes.length)].id,
    look: init.look || {},
    needs, mood: 0, moodlets: [],
    skills,
    career: null, school: (age === 'child' || age === 'teen') ? { perf: 0, homework: false, homeworkDone: false, grade: 'C' } : null,
    household: householdId, lot: null, at: null,
    pos: { x: 0.5, z: 0.5, level: 0 }, prev: { x: 0.5, z: 0.5 }, facing: 0,
    path: [], action: null, queue: [],
    autonomy: age !== 'baby' && init.autonomy !== false, away: null, visit: null,
    holding: null, // { kind: 'meal', quality, servings } while carrying a plate
    points: 0, perks: [], wants: [], milestones: [], wishDone: false, stats: blankStats(),
    parents: init.parents || [], pregnant: null, deceased: null, npc: !!init.npc,
    thinkAt: 0, idleSince: 0, lastWarn: {},
  };
  if (init.career) nb.career = { id: init.career.id || init.career, level: init.career.level || 1, performance: 0, daysWorked: 0, lastPay: 0 };
  else if (age === 'elder' && init.retired !== false && (init.retired || SIM.life.eldersStartRetired)) {
    nb.retired = { pension: init.retired?.pension ?? SIM.life.startPension };
  }
  world.neighbors[nb.id] = nb;
  return nb;
}

export function addHousehold(world, { name, funds = 20000, members = [], lot, objects } = {}) {
  const hid = newId(world, 'h');
  let lotId = null;
  if (lot && typeof lot === 'object') lotId = addLot(world, objects ? { ...lot, objects } : lot);
  else if (typeof lot === 'string') {
    lotId = lot;
    for (const o of objects || []) addObject(world, { ...o, lot: lotId });
  }
  const hh = { id: hid, name: name || members[0]?.last || '', funds, lot: lotId, members: [], bills: 0, billsDue: null, billsSince: null };
  world.households[hid] = hh;
  for (const m of members) {
    const nb = makeNeighbor(world, { last: name, ...m }, hid);
    hh.members.push(nb.id);
  }
  if (lotId) {
    world.lots[lotId].household = hid;
    placeMembersOnLot(world, hid);
  }
  if (!world.active && lotId) world.active = hid;
  // relationships inside the family
  const ids = hh.members;
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) seedFamilyRel(world, ids[i], ids[j], members[i], members[j], i, j);
  return hid;
}

// Household members start close. A member may name a partner by index: { partner: 1, partnerKind: 'married' }.
function seedFamilyRel(world, a, b, ma = {}, mb = {}, i, j) {
  const key = a < b ? `${a}|${b}` : `${b}|${a}`;
  const r = { a: a < b ? a : b, b: a < b ? b : a, friendship: 45, romance: 0, flags: ['met'], last: world.t };
  const A = world.neighbors[a], B = world.neighbors[b];
  const grown = (n) => n.age === 'adult' || n.age === 'elder';
  const kind = ma.partner === j ? (ma.partnerKind || 'married') : mb.partner === i ? (mb.partnerKind || 'married') : null;
  if (kind) {
    r.friendship = 65; r.romance = 65; r.flags.push('partner', 'kissed');
    if (kind === 'married' || kind === 'engaged') r.flags.push(kind);
  } else if (grown(A) !== grown(B)) {
    r.friendship = 55; r.flags.push('family');
    const kid = grown(A) ? B : A, parent = grown(A) ? A : B;
    if (kid.parents.length < 2 && !kid.parents.includes(parent.id)) kid.parents.push(parent.id);
  } else if (!grown(A) && !grown(B)) {
    r.friendship = 40; r.flags.push('family');
  }
  world.rels[key] = r;
}

export function lotEntry(world, lotId) {
  const lot = world.lots[lotId];
  if (lot?.entry) return { x: lot.entry.x, z: lot.entry.z, level: 0 };
  return { x: Math.floor((lot?.w || 10) / 2) + 0.5, z: (lot?.d || 10) - 0.5, level: 0 };
}

export function placeMembersOnLot(world, hid) {
  const hh = world.households[hid];
  const lotId = hh.lot;
  for (const id of hh.members) {
    const nb = world.neighbors[id];
    nb.lot = lotId;
    nb.at = lotId;
  }
  // spread them on free tiles near the entry or a door; done lazily by the grid (see grid.js) on first tick
  for (const id of hh.members) world.neighbors[id].needsPlacement = true;
}

export function addTownies(world, count) {
  const hid = newId(world, 'h');
  const hh = { id: hid, name: '', funds: 0, lot: null, members: [], bills: 0, townies: true };
  world.households[hid] = hh;
  const rng = () => rand(world);
  for (let i = 0; i < count; i++) {
    const age = rand(world) < 0.15 ? 'elder' : rand(world) < 0.15 ? 'teen' : 'adult';
    const gender = rand(world) < 0.45 ? 'f' : rand(world) < 0.9 ? 'm' : 'x';
    const nb = makeNeighbor(world, { age, gender, npc: true, traits: randomTraits(rng, 3) }, hid);
    nb.ageDays = Math.floor(rand(world) * 6);
    hh.members.push(nb.id);
  }
  return hid;
}

export const householdOf = (world, nid) => world.households[world.neighbors[nid]?.household] || null;
export const membersOf = (world, hid) => (world.households[hid]?.members || []).map((id) => world.neighbors[id]).filter(Boolean);
export const presentOn = (world, lotId) => Object.values(world.neighbors).filter((n) => n.at === lotId && !n.deceased && !n.away);

export function spend(world, hid, amount) {
  const hh = world.households[hid];
  if (!hh || hh.townies) return true; // townies pay their own way off-screen
  if (hh.funds < amount) return false;
  hh.funds -= amount;
  return true;
}
export function earn(world, hid, amount, who) {
  const hh = world.households[hid];
  if (!hh || hh.townies) return;
  hh.funds += Math.round(amount);
  const nb = world.neighbors[who];
  if (nb) nb.stats.earned += Math.round(amount);
}

export function traitsOf(nb) { return nb.traits.map((t) => TRAITS[t]).filter(Boolean); }
export function hasTrait(nb, id) { return nb.traits.includes(id); }
export function traitFlag(nb, flag, dflt) {
  for (const t of traitsOf(nb)) if (t.flags && t.flags[flag] != null) return t.flags[flag];
  return dflt;
}
export { TRAIT_IDS, NEEDS, makeRng };
