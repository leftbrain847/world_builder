// First evening: a slim coach bar that walks a new player through the core verbs once, then gets out of the way.
// Steps are derived from what has actually happened (the world and the touch log), plus one UI fact (looked at someone).
export const COACH_STEPS = [
  { id: 'look', text: 'Tap anyone on the map to look inside them', done: (c) => c.looked },
  { id: 'take', text: 'Pick someone and tap "Take over"', done: (c) => c.nudges.some((n) => n.type === 'possess') },
  { id: 'walk', text: 'Tap a building on the map to walk there', done: (c) => c.nudges.some((n) => n.type === 'walk') },
  { id: 'act', text: 'Do something with someone who is there (You tab)', done: (c) => c.nudges.some((n) => n.type === 'act') },
  { id: 'moment', text: 'Answer a moment when one comes up', done: (c) => (c.world.meta.momentsDone ?? 0) >= 1 },
  { id: 'road', text: 'Choose a road for them (You tab)', done: (c) => c.nudges.some((n) => n.type === 'ambition' && n.arc) },
];

// The first step not yet done, how many are done, and whether the coach is finished.
export function coachState(c) {
  const done = COACH_STEPS.filter((s) => s.done(c)).length;
  const next = COACH_STEPS.find((s) => !s.done(c)) ?? null;
  return { done, total: COACH_STEPS.length, next, finished: !next };
}
