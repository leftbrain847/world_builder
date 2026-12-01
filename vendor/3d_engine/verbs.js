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
 *           solo?: true when usable with no controlled actor (an explorer can still "look") }.
 */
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
        out.push({ id: v.id, label: v.label, icon: v.icon || null, far, range: v.range || 0 });
      }
      return out;
    },
  };
}

/** The engine's starting set: every game gets these and can add more with define(). */
export function defaultVerbs() {
  return createVerbs()
    .define('person', [
      { id: 'look', label: 'Look', icon: 'eye', solo: true },
      { id: 'follow', label: 'Follow', icon: 'walk', solo: true },
      { id: 'talk', label: 'Talk', icon: 'talk', range: 2.5, when: (a, t) => !t.busy },
    ])
    .define('door', [
      { id: 'enter', label: 'Go in', icon: 'door', range: 1.5, when: (a, d) => !d.locked },
      { id: 'knock', label: 'Knock', icon: 'door', range: 1.5, when: (a, d) => !!d.locked },
    ])
    .define('ladder', [{ id: 'climb', label: 'Climb', icon: 'up', range: 1.2 }])
    .define('vehicle', [
      { id: 'drive', label: 'Drive', icon: 'car', range: 2, when: (a, v) => !v.driver },
      { id: 'ride', label: 'Ride along', icon: 'car', range: 2, when: (a, v) => !!v.driver && (v.seats ?? 1) > 0 },
    ]);
}
