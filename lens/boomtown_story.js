// Life stories: the big beats of one life, told from that person's side, gentle and plain.
// Reads only b.life (kept by the mold past the event-log trim) and current names. Deterministic.
import { SKILLS, PERK_INDEX } from './boomtown_skills.js';
import { EPOCH_YEAR } from './boomtown_eras.js';

const DAY = 24 * 6; // ticks per day (the mold's TICKS_PER_DAY); a week of play is a year of story
const yearOf = (t) => EPOCH_YEAR + Math.floor(t / DAY / 7);
const skillName = (id) => SKILLS.find((s) => s.id === id)?.name ?? id;

// one line per beat, from this person's side; null drops the beat (announcements, small quarrels)
const LINES = {
  birth: (n, me, x) => (n.lead ? `Born to ${x.names(n.with).join(' and ')}.` : `Had a child, ${x.name(n.with[0])}${n.with[1] != null ? `, with ${x.name(n.with[1])}` : ''}.`),
  come_of_age: () => 'Came of age.',
  couple: (n, me, x) => `Started stepping out with ${x.name(n.with[0])}.`,
  friends: (n, me, x) => `Became fast friends with ${x.name(n.with[0])}.`,
  feud: (n, me, x) => `Fell out for good with ${x.name(n.with[0])}.`,
  reconcile: (n, me, x) => `Made peace with ${x.name(n.with[0])}.`,
  forgiven: (n, me, x) => (n.lead ? `Forgave ${x.name(n.with[0])} a debt.` : `Was let off a debt by ${x.name(n.with[0])}.`),
  boss: (n, me, x) => (n.lead ? `Took charge at ${x.place(n.where)}.` : `Handed charge of ${x.place(n.where)} to ${x.name(n.with[0])}.`),
  race: () => null,
  argue: () => null,
  election: (n, me, x) => (n.winner === me.id ? (n.w >= 5 ? 'Elected mayor.' : 'Held City Hall for another term.') : `Ran for mayor; ${x.name(n.winner)} won.`),
  levelup: (n) => (n.level >= 9 ? `Became one of the best in the city at ${skillName(n.skill).toLowerCase()}.` : n.level ? `Reached ${skillName(n.skill).toLowerCase()} ${n.level}.` : null),
  perk: (n) => (PERK_INDEX[n.perk] ? `Earned the name ${PERK_INDEX[n.perk].name}.` : null),
  death: (n, me, x) => (n.lead ? `Died at ${n.age}.` : (n.estate ? `Inherited $${n.estate} from ${x.name(n.with[0])}.` : `Said goodbye to ${x.name(n.with[0])}.`)),
  movement: (n) => n.text,
  possess: () => 'You took them over for a while.',
};

export function lifeStory(st, b, opts = {}) {
  const byId = new Map(st.beings.map((x) => [x.id, x]));
  const x = {
    name: (id) => byId.get(id)?.name ?? 'someone',
    names: (ids) => ids.map((id) => byId.get(id)?.name ?? 'someone'),
    place: (id) => { const p = st.places.find((q) => q.id === id); return p ? (/^st\.? /i.test(p.name) ? p.name : `the ${p.name}`) : 'work'; },
  };
  const chapters = [];
  for (const n of b.life ?? []) {
    const line = (LINES[n.type] ?? ((m) => m.text ?? null))(n, b, x);
    if (!line) continue;
    const year = yearOf(n.t);
    const last = chapters[chapters.length - 1];
    if (last && last.text === line) { last.count++; last.yearTo = year; continue; } // "Held City Hall" three times reads as one line
    chapters.push({ year, yearTo: year, age: n.age, text: line, count: 1, type: n.type });
  }
  const now = b.gone ? b.died ?? st.tick : st.tick;
  const bornYear = yearOf(now) - b.age;
  const span = b.gone ? `${bornYear}–${yearOf(now)}` : `born ${bornYear}`;
  const trimmed = (b.life ?? []).length >= (st.tuning.story?.cap ?? Infinity); // old beats may have been folded away
  const terms = (b.life ?? []).filter((n) => n.type === 'election' && n.winner === b.id).length;
  const best = Object.entries(b.skills ?? {}).sort((p, q) => q[1].level - p[1].level || (p[0] < q[0] ? -1 : 1))[0];
  const kids = (b.children ?? []).length;
  const bits = [opts.job ?? null, terms ? `mayor for ${terms}${trimmed ? '+' : ''} term${terms > 1 || trimmed ? 's' : ''}` : null, kids ? `${kids} ${kids > 1 ? 'children' : 'child'}` : null, best ? `best at ${skillName(best[0]).toLowerCase()} (${best[1].level})` : null].filter(Boolean);
  const lede = bits.length ? bits[0][0].toUpperCase() + bits.join(', ').slice(1) + '.' : '';
  const title = `${b.name}, ${span}`;
  const lines = chapters.map((c) => `${c.year === c.yearTo ? c.year : `${c.year}–${c.yearTo}`} (age ${c.age}): ${c.text}${c.count > 1 ? ` (×${c.count})` : ''}`);
  const text = [title, lede, '', ...(lines.length ? lines : ['A quiet life so far.'])].join('\n');
  return { title, lede, chapters, text };
}
