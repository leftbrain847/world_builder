// Life: ageing, births and deaths. Generations are how a world lasts for months.
// A game week is a year of age by default, so a 20-year-old has about a year of real evenings in them.
import { rand, chance, logEvent, remember, beingById, addBeing, bond, bondsOf, TICKS_PER_DAY } from './mold.js';
import { totalLevel, xpForLevel } from './skills.js';

const clamp = (v, lo = 0, hi = 1) => (v < lo ? lo : v > hi ? hi : v);

export function lifeStep(st, lens, api) {
  const L = st.tuning.life;
  if (!L?.enabled) return;
  const day = Math.floor(st.tick / TICKS_PER_DAY);
  if (day % L.daysPerYear === 0) {
    for (const b of st.beings) {
      if (b.gone) continue;
      b.age++;
      if (b.age === L.adultAge) comeOfAge(st, lens, b);
    }
  }
  // deaths: each person has a span drawn at birth; past it, a growing daily chance
  for (const b of st.beings) {
    if (b.gone) continue;
    // nobody alive at the start dies in their first few years; the founding cast gets a fair run
    b.span ??= Math.max(L.deathAge + Math.floor((rand(st) - 0.5) * 2 * L.deathSpread), b.age + L.graceYears + Math.floor(rand(st) * L.deathSpread));
    if (b.age >= b.span && chance(st, L.dailyDeathPastSpan)) die(st, lens, b);
  }
  // births: couples of the right age, while the city has room
  const alive = st.beings.filter((b) => !b.gone).length;
  if (alive >= L.maxPopulation) return;
  for (const k of Object.keys(st.bonds)) {
    const bd = st.bonds[k];
    if (!bd.couple) continue;
    const [x, y] = k.split('|').map(Number);
    const a = beingById(st, x), b = beingById(st, y);
    if (!a || !b || a.gone || b.gone) continue;
    if (a.age < L.parentAge[0] || a.age > L.parentAge[1] || b.age < L.parentAge[0] || b.age > L.parentAge[1]) continue;
    if (chance(st, L.birthChancePerDay)) born(st, lens, a, b);
  }
}

function born(st, lens, a, b) {
  const L = st.tuning.life;
  const mix = (t) => clamp((a.traits[t] + b.traits[t]) / 2 + (rand(st) - 0.5) * L.traitNoise);
  const traits = Object.fromEntries(Object.keys(a.traits).map((t) => [t, Math.round(mix(t) * 100) / 100]));
  const last = (rand(st) < 0.5 ? a : b).name.split(' ').slice(1).join(' ');
  // no two living people share a full name (siblings especially): try a few first names before settling
  let name = `${lens.firstName(st, api_())} ${last}`;
  for (let i = 0; i < st.tuning.life.nameTries && st.beings.some((x) => !x.gone && x.name === name); i++) name = `${lens.firstName(st, api_())} ${last}`;
  const kid = addBeing(st, { name, age: 0, job: null, work: null, home: a.home, traits, cash: 0, tags: ['born'] });
  kid.parents = [a.id, b.id];
  kid.span = L.deathAge + Math.floor((rand(st) - 0.5) * 2 * L.deathSpread);
  // talent runs in families: a head start in each parent's best skill
  for (const p of [a, b]) {
    const best = Object.entries(p.skills).sort((x, y) => y[1].xp - x[1].xp)[0][0];
    const lvl = Math.min(st.tuning.skills.startMax, kid.skills[best].level + 1);
    if (lvl > kid.skills[best].level) { kid.skills[best].level = lvl; kid.skills[best].xp = xpForLevel(st, lvl); }
  }
  for (const p of [a, b]) { const bd = bond(st, kid.id, p.id); bd.kin = 1; bd.trust = 0.8; bd.met = 1; (p.children ??= []).push(kid.id); }
  const sib = bondsOf(st, a.id).filter((x) => x.kin && beingById(st, x.other)?.parents?.includes(a.id)).map((x) => x.other);
  for (const s of sib) if (s !== kid.id) { const bd = bond(st, kid.id, s); bd.kin = 1; bd.trust = 0.5; bd.met = 1; }
  const heir = a.possessedTimes || b.possessedTimes;
  logEvent(st, { type: 'birth', who: [kid.id, a.id, b.id], where: a.home, weight: heir ? 3.5 : 2, heir: !!heir, text: lens.text.born(kid, a, b) });
  remember(st, a, { kind: 'child', who: kid.id, valence: 1, text: `${kid.name} was born`, weight: 3 });
  remember(st, b, { kind: 'child', who: kid.id, valence: 1, text: `${kid.name} was born`, weight: 3 });
}

function comeOfAge(st, lens, b) {
  b.cash += 5;
  lens.firstJob?.(st, api_(), b); // the lens decides what work there is
  logEvent(st, { type: 'come_of_age', who: [b.id], where: b.at, weight: b.parents?.some((id) => beingById(st, id)?.possessedTimes) ? 3 : 1.2, text: lens.text.comeOfAge(b) });
  remember(st, b, { kind: 'grown', valence: 0.6, text: 'Old enough to make my own way' });
}

export function die(st, lens, b) {
  if (b.gone) return;
  const wasYou = st.possessed === b.id;
  if (wasYou) st.possessed = null, st.moment = null;
  b.gone = true; b.died = st.tick; b.at = null;
  // the estate goes to a partner, else a child, else kin, else the church
  const ties = bondsOf(st, b.id).map((x) => ({ ...x, o: beingById(st, x.other) })).filter((x) => x.o && !x.o.gone);
  const heir = ties.find((x) => x.couple)?.o ?? ties.find((x) => b.children?.includes(x.other))?.o ?? ties.filter((x) => x.kin).sort((p, q) => q.trust - p.trust)[0]?.o ?? null;
  const estate = b.cash;
  b.cash = 0;
  if (heir) heir.cash += estate;
  for (const x of ties) {
    if (x.couple || x.kin || x.friends || x.trust > 0.5) remember(st, x.o, { kind: 'grief', who: b.id, valence: -0.9, text: `${b.name} died`, weight: 3, shapes: { warmth: +1 } });
    else if (x.feud) remember(st, x.o, { kind: 'relief', who: b.id, valence: 0.2, text: `${b.name} is gone` });
  }
  for (const m of st.movements) if (m.leader === b.id) m.leader = m.members.find((id) => id !== b.id && !beingById(st, id)?.gone) ?? m.leader;
  for (const p of st.places) if (p.boss === b.id) p.boss = null;
  if (st.roles.mayor === b.id) st.roles.mayor = null;
  const big = totalLevel(b) >= 40 || b.possessedTimes;
  logEvent(st, { type: 'death', who: [b.id, heir?.id].filter(Boolean), weight: big ? 4.5 : 2.5, hand: wasYou || undefined, estate, heir: heir?.id ?? null, text: lens.text.died(b, heir, estate, st) });
}

// adults only: children talk and listen, nothing else
export const childSafe = (kind) => kind === 'chat' || kind === 'gossip' || kind === 'investigate';

let _api = null;
export const setLifeApi = (a) => { _api = a; };
const api_ = () => _api;
