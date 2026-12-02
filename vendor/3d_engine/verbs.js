/**
 * Things with verbs: the interaction layer. A game declares kinds of things (a person, a door, a ladder, a car) and
 * the verbs each offers; when the player taps one, menuFor() says what they can do right now. Pure data and rules:
 * the game turns a chosen verb into one of its own actions (in world_builder, a nudge the replay records).
 *
 *   const verbs = createVerbs();
 *   verbs.define('door', [{ id: 'enter', label: 'Go in', when: (actor, door) => !door.locked }]);
 *   verbs.menuFor(actor, { kind: 'door', locked: false })  // -> [{ id: 'enter', label: 'Go in', ... }]
 *
 * A verb: { id, label, icon?, when?(actor, target, ctx) -> bool, range?: metres the actor must be within (0 = any),
 *           solo?: true when usable with no controlled actor (an explorer can still "look"),
 *           data?(actor, target, ctx) -> anything the game needs to carry the verb out (a seat, a door side, a climb
 *           direction); it lands on the menu entry as `data` (null when the verb has none) }.
 */
import { seatFor, seatSide, aboard, VEHICLES } from './vehicles.js';
import { climbDir, ladderEnds } from './ladders.js';
import { CONTENT, defineFurnitureVerbs } from './content.js';

export { defineFurnitureVerbs };

export function createVerbs() {
  const kinds = new Map();
  return {
    /** Add verbs to a kind (repeat calls append, so a game can extend the engine's defaults). */
    define(kind, list) { kinds.set(kind, [...(kinds.get(kind) || []), ...list]); return this; },
    kinds() { return [...kinds.keys()]; },
    /**
     * The verbs the actor can use on target now. actor: the controlled agent or null (explorer).
     * ctx.distance: metres between them (verbs with a range beyond it are marked far: the game walks there first).
     */
    menuFor(actor, target, ctx = {}) {
      const out = [];
      for (const v of kinds.get(target?.kind) || []) {
        if (!actor && !v.solo) continue;
        if (v.when && !v.when(actor, target, ctx)) continue;
        const far = !!(v.range && ctx.distance != null && ctx.distance > v.range);
        out.push({ id: v.id, label: v.label, icon: v.icon || null, far, range: v.range || 0, data: v.data ? v.data(actor, target, ctx) : null });
      }
      return out;
    },
  };
}

/**
 * The engine's starting set: every game gets these and can add more with define(). People, doors, ladders, vehicles
 * and stairs are the engine's own; furniture verbs come from the kits (defineFurnitureVerbs / useKit; content.js), or
 * pass opts.furniture: { kind: [verbs] } to use your own instead.
 * drive / ride: data {seat, side, role} (the seat they'd take and which door). get_out: data {side}.
 * climb: data {dir: 'up' | 'down', from: {x, z}} (where the climb starts, so the game can walk there first).
 */
export function defaultVerbs(opts = {}) {
  const v = createVerbs()
    .define('person', [
      { id: 'look', label: 'Look', icon: 'eye', solo: true },
      { id: 'follow', label: 'Follow', icon: 'walk', solo: true },
      { id: 'talk', label: 'Talk', icon: 'talk', range: 2.5, when: (a, t) => !t.busy },
    ])
    .define('door', [
      { id: 'enter', label: 'Go in', icon: 'door', range: 1.5, when: (a, d) => !d.locked },
      { id: 'knock', label: 'Knock', icon: 'door', range: 1.5, when: (a, d) => !!d.locked },
    ])
    .define('ladder', [{
      id: 'climb', label: 'Climb', icon: 'up', range: 1.2, when: (a) => !a?.climb,
      data: (a, l) => { const dir = climbDir(a, l), e = l.top != null ? ladderEnds(l) : null, p = e ? (dir === 'up' ? e.foot : e.landing) : { y: 0, x: l.x, z: l.z }; return { dir, from: { x: p.x, z: p.z } }; },
    }])
    .define('vehicle', [
      { id: 'drive', label: 'Drive', icon: 'car', range: 2, when: (a, v) => !v.driver && !aboard(v, a), data: (a, v) => seat(v, true) },
      { id: 'ride', label: 'Ride along', icon: 'car', range: 2, when: (a, v) => !!v.driver && !aboard(v, a) && !!seatFor(v, false), data: (a, v) => seat(v, false) },
      { id: 'get_out', label: 'Get out', icon: 'car', when: (a, v) => aboard(v, a), data: (a, v) => ({ side: sideOf(v, a) }) },
    ]);
  // furniture (the furniture kinds interiors make): from the kits
  const furniture = opts.furniture ? Object.entries(opts.furniture) : CONTENT.furnitureVerbs;
  for (const [kind, list] of furniture) v.define(kind, list);
  return v.define('stairs', [{ id: 'climb', label: 'Go up', icon: 'up', range: 1.2 }]); // interiors.js makes stairs
}
const seat = (v, asDriver) => { const s = seatFor(v, asDriver); return s && { ...s, role: s.seat === 0 ? 'driver' : 'passenger' }; };
const sideOf = (v, a) => { const s = v.seatOf?.[a.id] ?? (v.driver === a.id ? 0 : 1); return VEHICLES.kinds[v.type] ? seatSide(v, s) : (s === 0 ? 'left' : 'right'); };
