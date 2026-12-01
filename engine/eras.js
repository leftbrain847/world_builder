// Eras: the city never ends, but every so often a chapter closes. An era gets a chronicle (who ran things,
// who was born and buried, the biggest names, the people you ran) and, optionally, era goals scored in stars.
import { logEvent, beingById, TICKS_PER_DAY } from './mold.js';
import { totalLevel } from './skills.js';

export function eraStep(st, lens) {
  const E = st.tuning.eras;
  if (!E?.enabled || !lens.eraGoals?.length || !lens.text?.eraClosed) return;
  const day = Math.floor(st.tick / TICKS_PER_DAY);
  st.era ??= openEra(st, lens, 0);
  // goals tick daily
  for (const g of st.era.goals) {
    if (g.done) continue;
    const def = lens.eraGoals.find((d) => d.id === g.id);
    if (def?.test(st, st.era)) { g.done = st.tick; logEvent(st, { type: 'era_goal', weight: 2.5, hand: true, goal: g.id, text: lens.text.eraGoal(def) }); }
  }
  if (day > st.era.startDay && (day - st.era.startDay) % E.lengthDays === 0) closeEra(st, lens, day);
}

function openEra(st, lens, startDay) {
  const n = (st.eras?.length ?? 0) + 1;
  const pool = [...lens.eraGoals];
  // three goals, chosen by a seeded shuffle of the pool so every city gets its own
  const goals = [];
  // seeded from the rng state without drawing from it, so adding eras never shifts the rest of history
  let h = (st.rng.s ^ (n * 2654435761)) >>> 0;
  while (goals.length < Math.min(3, pool.length)) { h = (Math.imul(h ^ (h >>> 15), 2246822507) + 1) >>> 0; goals.push({ id: pool.splice(h % pool.length, 1)[0].id, done: null }); }
  return { n, startDay, startTick: st.tick, eventFrom: st.events.length ? st.events[st.events.length - 1].id : 0, goals };
}

function closeEra(st, lens, day) {
  const era = st.era;
  const evs = st.events.filter((e) => e.id > era.eventFrom);
  const alive = st.beings.filter((b) => !b.gone);
  const top = [...alive].sort((x, y) => totalLevel(y) - totalLevel(x) || x.id - y.id).slice(0, 3).map((b) => ({ id: b.id, name: b.name, total: totalLevel(b) }));
  const yours = st.beings.filter((b) => b.possessedTimes).map((b) => ({ id: b.id, name: b.name, total: totalLevel(b), gone: !!b.gone }));
  const chronicle = {
    n: era.n, startDay: era.startDay, endDay: day,
    births: evs.filter((e) => e.type === 'birth').length,
    deaths: evs.filter((e) => e.type === 'death').length,
    elections: evs.filter((e) => e.type === 'election').map((e) => e.text).slice(-4),
    movements: evs.filter((e) => e.type === 'movement').map((e) => e.text).slice(0, 3),
    roads: evs.filter((e) => e.type === 'arc_done').map((e) => e.text).slice(0, 4),
    headlines: evs.filter((e) => e.type !== 'week' && e.type !== 'era_goal').sort((a, b) => b.weight - a.weight || a.id - b.id).slice(0, 6).map((e) => e.text),
    counts: countBy(evs.map((e) => e.type)),
    top, yours,
    goals: era.goals.map((g) => ({ ...g })),
    stars: era.goals.filter((g) => g.done).length,
    mayor: beingById(st, st.roles.mayor)?.name ?? null,
  };
  chronicle.title = lens.eraTitle?.(chronicle) ?? `Era ${chronicle.n}`;
  (st.eras ??= []).push(chronicle);
  logEvent(st, { type: 'era', weight: 5, hand: true, era: era.n, text: lens.text.eraClosed(chronicle, st) });
  st.era = openEra(st, lens, day);
}

const countBy = (xs) => xs.reduce((m, x) => ((m[x] = (m[x] ?? 0) + 1), m), {});
