// the lens epoch year lives here so the era text and the lens clock can't drift apart
export const EPOCH_YEAR = 1924;
// Boomtown's eras: three goals per decade (seeded from this pool), a title from what actually happened,
// and the words for the epilogue.
const yours = (st) => st.beings.filter((b) => b.possessedTimes);
const since = (st, era, type) => st.events.filter((e) => e.type === type && e.t >= era.startTick);
// living friends only, so the count never depends on when the city tidies up after a death
const friends = (st, b) => Object.entries(st.bonds).filter(([k, v]) => { if (!v.friends) return false; const [x, y] = k.split('|').map(Number); if (x !== b.id && y !== b.id) return false; const o = st.beings.find((q) => q.id === (x === b.id ? y : x)); return o && !o.gone; }).length;
const total = (b) => Object.values(b.skills).reduce((s, x) => s + x.level, 0);

export const ERA_GOALS = [
  { id: 'mayor', name: 'City Hall', desc: 'Someone you ran holds City Hall', test: (st) => yours(st).some((b) => st.roles.mayor === b.id) },
  { id: 'road', name: 'A Road Walked', desc: 'Finish a road', test: (st, era) => since(st, era, 'arc_done').some((e) => e.hand) },
  { id: 'heir', name: 'Next Generation', desc: 'A child is born to someone you ran', test: (st, era) => since(st, era, 'birth').some((e) => e.who.slice(1).some((id) => st.beings.find((b) => b.id === id)?.possessedTimes)) },
  { id: 'forty', name: 'A Name in Town', desc: 'Someone you ran reaches total level 40', test: (st) => yours(st).some((b) => total(b) >= 40) },
  { id: 'faith', name: 'A Following', desc: 'Someone you ran leads a movement', test: (st) => yours(st).some((b) => st.movements.some((m) => !m.dissolved && m.leader === b.id)) },
  { id: 'parties', name: 'Good Times', desc: 'Throw three parties', test: (st, era) => since(st, era, 'gathering').length >= 3 },
  { id: 'beloved', name: 'Beloved', desc: 'Someone you ran has six real friends', test: (st) => yours(st).some((b) => !b.gone && friends(st, b) >= 6) },
  { id: 'boss', name: 'In Charge', desc: 'Someone you ran runs their shop', test: (st) => yours(st).some((b) => st.places.some((p) => p.boss === b.id)) },
];

// a title from what the decade was actually like
export function eraTitle(c) {
  const k = c.counts;
  const rules = [
    [c.births >= 8, 'The Cradle Years'],
    [(k.flood ?? 0) >= 3, 'The Wet Years'],
    [(k.election ?? 0) >= 2 && new Set(c.elections).size >= 2, 'The Years of Many Mayors'],
    [(k.movement ?? 0) >= 1, 'The Faithful Years'],
    [(k.fire ?? 0) >= 3, 'The Years of Fire'],
    [(k.couple ?? 0) >= 6, 'The Sweetheart Years'],
    [(k.gathering ?? 0) >= 3, 'The Party Years'],
    [c.deaths >= 6, 'The Years of Goodbyes'],
    [(k.feud ?? 0) >= 6, 'The Sour Years'],
  ];
  return rules.find((r) => r[0])?.[1] ?? 'The Quiet Years';
}

export const ERA_TEXT = {
  eraGoal: (g) => `Era goal met: ${g.name}. ${g.desc}.`,
  eraClosed: (c, st) => {
    const Y = EPOCH_YEAR, y0 = Y + Math.floor(c.startDay / 7), y1 = Y + Math.floor(c.endDay / 7) - 1;
    return `${y0}–${y1} CLOSES: "${c.title.toUpperCase()}". ${c.births} born, ${c.deaths} buried${c.mayor ? `, ${c.mayor} in City Hall` : ''}. ${'★'.repeat(c.stars)}${'☆'.repeat(c.goals.length - c.stars)}`;
  },
};
