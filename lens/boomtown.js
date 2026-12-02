// Lens: Boomtown, 1924. A river city on the make.
// The lens supplies the map, the cast, the words and the kinds of drama.
// It never decides outcomes: the mold does that from traits, bonds and chance.

import { TICKS_PER_DAY } from '../engine/mold.js';
import { SKILLS, XP_TABLE, placeXp, dailyXp, SOLO, QUESTS, MILESTONES, SKILL_TEXT, SKILL_HAND, RANKS, rankOf, PERK_INDEX, HAND_LEVELS } from './boomtown_skills.js';
import { MOMENTS, MOMENT_TEXT, AMBITIONS, AMBITION_TEXT, ambitionFor } from './boomtown_moments.js';
import { applyTone } from './boomtown_tone.js';
import { readWish, wishExamples } from './boomtown_wishes.js';
import { ERA_GOALS, eraTitle, ERA_TEXT, EPOCH_YEAR } from './boomtown_eras.js';
import { lifeStory } from './boomtown_story.js';
import { onNudgeOutcome, askTick } from './boomtown_rapport.js';

const FIRST = ['Agnes','Albert','Alma','Amos','Anna','Arthur','Bea','Benny','Bessie','Calvin','Carmela','Clara','Clyde','Cora','Dolores','Dominic','Edna','Elijah','Esther','Ezra','Fannie','Floyd','Frances','Frank','Gus','Hattie','Hazel','Henry','Hiram','Ida','Ira','Irene','Jack','Josephine','Leon','Lillian','Lou','Mabel','Mae','Marvin','Maude','Milton','Minnie','Myrtle','Nell','Nora','Opal','Otis','Pearl','Ray','Rosa','Ruby','Sadie','Saul','Silas','Stella','Teddy','Thelma','Vera','Viola','Walter','Willa','Wilbur','Zelda'];
const LAST = ['Abernathy','Baker','Bianchi','Brennan','Castellano','Coleman','Dawson','DeLuca','Doyle','Esposito','Fitzgerald','Greenberg','Hale','Hartley','Jablonski','Kaminski','Keller','Kowalski','Lindqvist','Marchetti','McCarthy','Morrow','Novak','O\'Hara','Pruitt','Quinlan','Reyes','Rosen','Schultz','Sorensen','Sullivan','Tate','Thibodeaux','Vance','Washington','Weiss','Whitfield','Young'];

// x, y, w, h in tiles on a 36 x 56 portrait map. River runs down the west edge.
const PLACES = [
  { key: 'docks', name: 'Pier Nine Docks', x: 5, y: 3, w: 5, h: 7, props: ['work'], social: 1 },
  { key: 'warehouse', name: 'River Warehouse', x: 5, y: 14, w: 5, h: 4, props: ['work'], social: 0.8 },
  { key: 'railyard', name: 'Union Rail Yard', x: 5, y: 46, w: 5, h: 8, props: ['work'], social: 0.8 },
  { key: 'ironworks', name: 'Ironworks', x: 14, y: 46, w: 9, h: 8, props: ['work'], social: 0.7 },
  { key: 'cityhall', name: 'City Hall', x: 15, y: 5, w: 7, h: 5, props: ['work', 'civic'], social: 0.6 },
  { key: 'bank', name: 'First Savings Bank', x: 27, y: 6, w: 4, h: 4, props: ['work'], social: 0.5 },
  { key: 'clarion', name: 'Daily Clarion', x: 31, y: 6, w: 5, h: 4, props: ['work'], social: 1.2 },
  { key: 'precinct', name: 'Third Precinct', x: 15, y: 14, w: 5, h: 4, props: ['work', 'jail'], social: 0.6 },
  { key: 'diner', name: 'Lucky Star Diner', x: 32, y: 14, w: 4, h: 4, props: ['work', 'food'], social: 1.4 },
  { key: 'jazz', name: 'Blue Note Club', x: 14, y: 22, w: 5, h: 4, props: ['work', 'leisure'], social: 1.5 },
  { key: 'backroom', name: 'Barber\'s Back Room', x: 19, y: 22, w: 4, h: 4, props: ['work', 'leisure', 'speakeasy'], social: 1.6 },
  { key: 'church', name: 'St. Brigid\'s', x: 27, y: 22, w: 5, h: 4, props: ['work', 'leisure', 'faith'], social: 0.9 },
  { key: 'park', name: 'Riverside Park', x: 14, y: 30, w: 5, h: 5, props: ['leisure'], social: 1 },
  { key: 'market', name: 'Market Hall', x: 19, y: 31, w: 4, h: 4, props: ['work', 'food', 'leisure'], social: 1.1 },
  { key: 'board1', name: 'Canal St. Boarding House', x: 5, y: 22, w: 5, h: 4, props: ['home'] },
  { key: 'board2', name: 'Water St. Boarding House', x: 5, y: 31, w: 5, h: 4, props: ['home'] },
  { key: 'tenA', name: 'Tenement Row East', x: 14, y: 39, w: 5, h: 3, props: ['home'] },
  { key: 'tenB', name: 'Tenement Row West', x: 19, y: 39, w: 4, h: 3, props: ['home'] },
  { key: 'elm1', name: 'Elm Street Flats', x: 27, y: 32, w: 5, h: 3, props: ['home'] },
  { key: 'elm2', name: 'Elm Street Houses', x: 27, y: 39, w: 5, h: 3, props: ['home'] },
  { key: 'hill', name: 'Hilltop Houses', x: 27, y: 46, w: 5, h: 4, props: ['home'] },
];

// job: [workplace key, count, shift [start, end), wage, home pool, label]
const JOBS = [
  ['dockworker', 'docks', 7, [6, 14], 4, ['board1', 'board2', 'tenA'], 'Dockworker'],
  ['hand', 'warehouse', 4, [7, 15], 4, ['board1', 'board2', 'tenA'], 'Warehouse hand'],
  ['railman', 'railyard', 4, [8, 16], 4, ['tenA', 'tenB'], 'Rail man'],
  ['ironworker', 'ironworks', 11, [7, 17], 5, ['tenA', 'tenB', 'board2'], 'Ironworker'],
  ['clerk', 'cityhall', 4, [9, 17], 5, ['elm1', 'tenB'], 'City clerk'],
  ['banker', 'bank', 3, [9, 16], 12, ['hill', 'elm2'], 'Banker'],
  ['reporter', 'clarion', 3, [10, 19], 5, ['elm1', 'tenB'], 'Reporter'],
  ['patrolman', 'precinct', 4, [8, 18], 5, ['elm1', 'tenB', 'elm2'], 'Patrolman'],
  ['cook', 'diner', 3, [6, 15], 3, ['board1', 'tenB'], 'Diner cook'],
  ['musician', 'jazz', 3, [18, 23], 3, ['board2', 'tenA', 'elm1'], 'Musician'],
  ['barber', 'backroom', 2, [10, 22], 4, ['tenB', 'elm1'], 'Barber'],
  ['preacher', 'church', 1, [8, 13], 2, ['elm2'], 'Preacher'],
  ['grocer', 'market', 3, [7, 16], 4, ['tenA', 'elm1'], 'Grocer'],
  ['drifter', null, 5, null, 0, ['board1', 'board2'], 'Out of work'],
  ['heir', null, 2, null, 6, ['hill'], 'Family money'],
];

const SKY = {
  providence: 'Providence is moving among us',
  watchers: 'Someone is watching this city',
  above: 'A hand reaches down from above the city',
};

const t2 = (n) => n.split(' ')[0];

export const boomtown = {
  id: 'boomtown_1924',
  title: 'Boomtown, 1924',
  watcherClaim: SKY.above,
  epoch: { year: EPOCH_YEAR, month: 2, day: 3 }, // Monday, March 3, 1924
  startHour: 6,

  build(st, api) {
    // land: height rises from the river (west) to the hill (east). Floods are water climbing it.
    const w = 36, h = 56, height = new Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const river = x < 4 ? 0 : 0.08 + (x - 4) * 0.028;
      const wobble = Math.sin(y * 0.35 + x * 0.2) * 0.02 + (api.rand(st) - 0.5) * 0.01;
      height[y * w + x] = Math.max(0, river + wobble);
    }
    st.land = { w, h, height, level: 0.04, baseLevel: 0.04, surge: 0 };

    for (const p of PLACES) st.places.push({ id: st.nextId++, ...p, prosperity: 1, till: 0, burning: 0, flooded: false, boss: null });
    const byKey = Object.fromEntries(st.places.map((p) => [p.key, p]));
    const used = new Set();
    const name = () => {
      for (let i = 0; i < 50; i++) {
        const n = `${api.pick(st, FIRST)} ${api.pick(st, LAST)}`;
        if (!used.has(n)) { used.add(n); return n; }
      }
      return `${api.pick(st, FIRST)} ${api.pick(st, LAST)} ${used.size}`;
    };
    const r = () => api.rand(st);
    const trait = () => Math.round((r() * 0.6 + r() * 0.4) * 100) / 100;
    for (const [job, wk, count, , , homes] of JOBS) {
      for (let i = 0; i < count; i++) {
        const traits = { ambition: trait(), warmth: trait(), nerve: trait(), honesty: trait(), piety: trait(), curiosity: trait(), intuition: trait() }; // intuition: how keenly they sense the hand
        if (job === 'preacher') traits.piety = 0.85 + r() * 0.15;
        if (job === 'reporter') traits.curiosity = Math.max(traits.curiosity, 0.6);
        const home = byKey[api.pick(st, homes)].id;
        api.addBeing(st, {
          name: name(), age: 18 + Math.floor(r() * 45), job, work: wk ? byKey[wk].id : null, home,
          traits, cash: job === 'heir' || job === 'banker' ? 120 + Math.floor(r() * 200) : 5 + Math.floor(r() * 25),
        });
      }
    }
    // kin and coworkers start with a little shared history
    const people = st.beings;
    for (let i = 0; i < people.length; i++) for (let j = i + 1; j < people.length; j++) {
      const a = people[i], b = people[j];
      if (a.work && a.work === b.work) { const bd = api.bond(st, a.id, b.id); bd.trust = 0.1 + r() * 0.2; bd.met = 1; }
      else if (a.home === b.home && r() < 0.5) { const bd = api.bond(st, a.id, b.id); bd.trust = r() * 0.2; bd.met = 1; }
      if (a.name.split(' ')[1] === b.name.split(' ')[1] && r() < 0.7) { const bd = api.bond(st, a.id, b.id); bd.kin = 1; bd.trust = 0.4 + r() * 0.3; bd.met = 2; }
    }
  },

  // coming of age: a parent's trade if there's an opening, else any opening, else out of work (hiring picks from those)
  firstJob(st, api, b) {
    if (b.job) return;
    const alive = st.beings.filter((x) => !x.gone);
    const open = JOBS.filter(([id, key, n]) => key && alive.filter((x) => x.job === id).length < n);
    const parentJobs = (b.parents ?? []).map((id) => api.beingById(st, id)?.job).filter(Boolean);
    const pick = open.find((j) => parentJobs.includes(j[0])) ?? (open.length ? open[Math.floor(api.rand(st) * open.length)] : null);
    if (!pick) { b.job = 'drifter'; b.work = null; return; }
    b.job = pick[0];
    b.work = st.places.find((p) => p.key === pick[1])?.id ?? null;
  },
  shiftFor(b) {
    const j = JOBS.find((x) => x[0] === b.job);
    if (!j || !j[3]) return null;
    if (b.job === 'patrolman') return b.id % 2 ? [6, 14] : [14, 22];
    return j[3];
  },

  wage(st, b) {
    const j = JOBS.find((x) => x[0] === b.job);
    if (!j || b.jailedUntil > st.tick) return 0;
    const p = st.places.find((x) => x.id === b.work);
    if (p && (p.burning > 0 || p.flooded || p.closed)) return 0;
    let w = j[4] * (p?.prosperity ?? 1);
    if (p && p.boss === b.id) w += 3;
    if (p?.props.includes('speakeasy') || p?.key === 'jazz') {
      // staff split the till; what they take leaves it (it used to be paid out forever)
      const share = Math.min(p.till ?? 0, Math.floor((p.till ?? 0) / Math.max(1, st.beings.filter((x) => x.work === p.id && !x.gone).length)));
      w += share; p.till = (p.till ?? 0) - share;
    }
    return Math.round(w);
  },

  affinity(b, p, hour) {
    const t = b.traits, evening = hour >= 18;
    switch (p.key) {
      case 'jazz': return evening ? 1 + t.warmth + (1 - t.piety) : 0.15;
      case 'backroom': return evening ? 0.6 + (1 - t.honesty) + (1 - t.piety) * 0.8 : 0.3;
      case 'church': return 0.3 + t.piety * 2.2 + (hour < 12 ? 0.5 : 0);
      case 'park': return hour >= 8 && hour < 19 ? 0.6 + t.curiosity : 0.1;
      case 'market': return hour >= 7 && hour < 17 ? 0.6 + t.ambition * 0.4 : 0.05;
      default: return p.id === b.home ? 1 + b.needs.rest * 2 + (1 - t.warmth) * 0.5 : 0.8;
    }
  },

  refugeFor: (st) => st.places.find((p) => p.key === 'church').id,
  firstName: (st, api) => api.pick(st, FIRST),
  playground: (p) => p.key === 'park',
  cityHall: (st) => st.places.find((p) => p.key === 'cityhall')?.id,

  hallFor(st, founder, claim) {
    const k = claim === SKY.providence ? 'church' : claim === SKY.watchers ? 'park' : null;
    return k ? st.places.find((p) => p.key === k).id : founder.home;
  },

  movementName(st, claim, founder) {
    const last = founder.name.split(' ').slice(1).join(' ');
    if (claim === SKY.providence) return `the ${last} Circle of Providence`;
    if (claim === SKY.watchers) return `the Watchers of the ${['Fourth Ward', 'River Ward', 'Iron District'][founder.id % 3]}`;
    return `the Society of the Hand`;
  },

  // misreading: the hand's touch means different things to different people
  interpret(st, b, kind, api) {
    const t = b.traits, p = st.places.find((x) => x.id === b.at);
    const where = p ? `the ${p.name}` : 'the street';
    const what = {
      moved: `Found myself at ${where} with no memory of walking there`,
      windfall: 'Money where there was none',
      loss: 'Money gone from a buttoned pocket',
      boom: 'Good fortune fell on the whole shop at once',
      stirred: 'A feeling of being watched, out of nowhere',
    }[kind] ?? 'Something strange';
    if (b.awareness >= 3) return { key: 'sky', claim: SKY.above, strength: 0.5, valence: 0.2, memory: `${what}. It's happening again. Something moves us.` };
    if (t.piety > 0.62) return { key: 'sky', claim: SKY.providence, strength: 0.4, valence: 0.5, memory: `${what}. Providence, surely.` };
    if (t.curiosity > 0.66) return { key: 'sky', claim: SKY.watchers, strength: 0.35, valence: 0.1, memory: `${what}. Someone is behind this.` };
    if (t.nerve < 0.33) return { key: 'self', claim: 'losing my grip', strength: 0.4, valence: -0.5, memory: `${what}. Am I losing my mind?` };
    if (t.ambition > 0.62) return { key: 'luck', claim: 'my luck has turned', strength: 0.4, valence: 0.6, memory: `${what}. My luck is turning.` };
    return { key: 'odd', claim: 'strange times', strength: 0.2, valence: 0, memory: `${what}. Strange times.` };
  },

  tick(st, api) {
    // contraband flows: crates at the docks find their way to the back room
    const back = st.places.find((p) => p.key === 'backroom');
    for (const th of st.things) {
      if (th.kind !== 'crate' || th.sold) continue;
      if (th.holder == null && th.place != null) {
        const takers = api.present(st, th.place).filter((b) => b.id !== st.possessed && ((b.traits.honesty < 0.45 && b.traits.nerve > 0.4) || api.mod(b, 'smuggle')));
        if (takers.length && api.chance(st, 0.1)) {
          const b = takers[Math.floor(api.rand(st) * takers.length)];
          th.holder = b.id; th.place = null;
          b.goal = back.id; b.lockUntil = st.tick + 8;
          api.logEvent(st, { type: 'smuggle', who: [b.id], where: b.at, weight: 1.5, text: `${b.name} shoulders a crate off the Pier Nine boat and heads uptown.` });
          api.remember(st, b, { kind: 'smuggle', where: b.at, valence: 0.3, text: 'Carried a crate for the back room', shapes: { honesty: -1, nerve: +1 } });
        }
      } else if (th.holder != null) {
        const b = api.beingById(st, th.holder);
        if (!b || b.gone) { th.holder = null; th.place = back.id; continue; }
        if (b.at === back.id) {
          th.sold = true; th.holder = null;
          const pay = Math.round((12 + Math.floor(api.rand(st) * 10)) * (1 + api.mod(b, 'sell')));
          api.gainXp(st, boomtown, b, 'cunning', 8);
          b.cash += pay; back.till += 8;
          api.logEvent(st, { type: 'sold', who: [b.id], where: back.id, weight: 1.2, text: `A crate changes hands behind the barber's chair. ${t2(b.name)} walks out $${pay} heavier.` });
          api.remember(st, b, { kind: 'paid', where: back.id, valence: 0.6, text: `$${pay} for one crate`, shapes: { ambition: +1 } });
        }
      }
    }
    // jailbirds come home
    for (const b of st.beings) if (b.jailedUntil && b.jailedUntil === st.tick) {
      api.logEvent(st, { type: 'released', who: [b.id], where: b.at, weight: 0.8, text: `${b.name} walks out of the Third Precinct, squinting at the light.` });
      b.goal = b.home;
    }
  },

  onFight(st, api, w, l, place) {
    // a patrolman nearby turns a brawl into an arrest
    const cop = api.present(st, place.id).find((b) => b.job === 'patrolman' && b !== w && b !== l) ??
      (api.chance(st, 0.25) ? st.beings.find((b) => b.job === 'patrolman' && !b.gone && b.at === b.work) : null);
    if (!cop) return;
    if ((w.traits.honesty < 0.3 || api.mod(w, 'bribe')) && w.cash > 20 && (cop.traits.honesty < 0.45 || api.mod(w, 'bribe'))) {
      w.cash -= 10; cop.cash += 10;
      api.logEvent(st, { type: 'bribe', who: [w.id, cop.id], where: place.id, weight: 2.5, text: `Officer ${cop.name} looks the other way. ${t2(w.name)}'s ten dollars help.` });
      api.remember(st, cop, { kind: 'bribe', who: w.id, valence: 0.3, text: `Took $10 from ${w.name}`, shapes: { honesty: -1 } });
      return;
    }
    arrest(st, api, w, cop, place, 'brawling');
  },

  dramas: [
    { id: 'stranger', weight: (st) => (st.tick < 2 * TICKS_PER_DAY ? 2 : 0.8), run(st, api) {
      const yard = st.places.find((p) => p.key === 'railyard');
      const homes = st.places.filter((p) => p.props.includes('home'));
      const r = () => api.rand(st);
      const ex = () => (r() < 0.5 ? r() * 0.25 : 0.75 + r() * 0.25);
      const b = api.addBeing(st, {
        name: `${api.pick(st, FIRST)} ${api.pick(st, LAST)}`, age: 22 + Math.floor(r() * 35), job: 'drifter', work: null,
        home: api.pick(st, homes).id, traits: { ambition: ex(), warmth: ex(), nerve: ex(), honesty: ex(), piety: ex(), curiosity: ex(), intuition: ex() },
        cash: 30 + Math.floor(r() * 120), tags: ['stranger'],
      });
      b.x = yard.x + 2; b.y = yard.y + 2; b.at = yard.id; b.goal = yard.id; b.lockUntil = st.tick + 4;
      b.drama += 2;
      api.logEvent(st, { type: 'stranger', who: [b.id], where: yard.id, weight: 3.5, text: `A stranger steps off the 4:10 from Chicago with a good suitcase and no one waiting. The name on the luggage tag says ${b.name}.` });
    } },
    { id: 'fire', weight: (st) => (st.tick > 40 ? 1 : 0.2), run(st, api) {
      const opts = st.places.filter((p) => !p.props.includes('home') && !p.burning && !p.flooded);
      if (!opts.length) return; // everything that can burn already is
      api.burn(st, boomtown, api.pick(st, opts), false);
    } },
    { id: 'flood', weight: (st) => (st.land.surge > 0 || st.land.level > st.land.baseLevel + 0.01 ? 0 : 0.6), run(st, api) {
      st.land.surge = 0.14 + api.rand(st) * 0.12;
      api.logEvent(st, { type: 'rain', weight: 2.5, text: 'Three days of rain upriver. The water at Pier Nine is the colour of coffee and climbing.' });
    } },
    { id: 'shipment', weight: () => 1.2, run(st, api) {
      const docks = st.places.find((p) => p.key === 'docks');
      const n = 3 + Math.floor(api.rand(st) * 3);
      for (let i = 0; i < n; i++) api.addThing(st, { kind: 'crate', props: ['contraband', 'valuable'], value: 20, place: docks.id });
      api.logEvent(st, { type: 'shipment', where: docks.id, weight: 2, text: `A boat with no lights ties up at Pier Nine. ${n} crates marked "machine parts" sit on the boards by morning.` });
    } },
    { id: 'raid', weight: (st) => (st.events.some((e) => e.type === 'sold' && e.t > st.tick - 3 * TICKS_PER_DAY) ? 2 : 0.3), run(st, api) {
      const back = st.places.find((p) => p.key === 'backroom');
      const cops = st.beings.filter((b) => b.job === 'patrolman' && !b.gone);
      const caught = api.present(st, back.id).filter((b) => b.job !== 'patrolman');
      api.logEvent(st, { type: 'raid', where: back.id, weight: 4.5, text: caught.length ? `Whistles on Fourth Street: the Third Precinct raids the barber's back room. ${caught.length} hauled out the front.` : 'The Third Precinct kicks in the barber\'s back room and finds only bottles of hair tonic. Someone talked.' });
      for (const b of caught) arrest(st, api, b, cops[0], back, 'drinking');
      back.closed = true;
      back.reopen = st.tick + TICKS_PER_DAY;
    } },
    { id: 'layoff', weight: (st) => (st.tick > 3 * TICKS_PER_DAY ? 0.7 : 0.2), run(st, api) {
      const iw = st.places.find((p) => p.key === 'ironworks');
      const staff = st.beings.filter((b) => b.work === iw.id && !b.gone && b.id !== iw.boss);
      const cut = staff.sort((a, b) => api.standing(st, a) - api.standing(st, b)).slice(0, 3);
      for (const b of cut) {
        b.work = null; b.job = 'drifter';
        api.remember(st, b, { kind: 'fired', where: iw.id, valence: -0.9, text: 'Let go from the Ironworks', shapes: { ambition: -1, honesty: -1 }, weight: 2 });
      }
      if (cut.length) api.logEvent(st, { type: 'layoff', who: cut.map((b) => b.id), where: iw.id, weight: 3.5, text: `The Ironworks cuts ${cut.length} at the gate: ${cut.map((b) => b.name).join(', ')}. No reason given.` });
    } },
    { id: 'hiring', weight: (st) => (st.beings.filter((b) => b.job === 'drifter' && !b.gone).length > 3 ? 1 : 0.1), run(st, api) {
      const yard = st.places.find((p) => p.key === 'railyard');
      const idle = st.beings.filter((b) => b.job === 'drifter' && !b.gone);
      const hired = idle.sort((a, b) => api.standing(st, b) - api.standing(st, a) || a.id - b.id).slice(0, 2);
      for (const b of hired) { b.job = 'railman'; b.work = yard.id; api.remember(st, b, { kind: 'hired', where: yard.id, valence: 0.8, text: 'Hired on at the Rail Yard', shapes: { ambition: +1 }, weight: 2 }); }
      if (hired.length) api.logEvent(st, { type: 'hiring', who: hired.map((b) => b.id), where: yard.id, weight: 2, text: `Union Rail lands a freight contract and hires on ${hired.map((b) => b.name).join(' and ')}.` });
    } },
    { id: 'scoop', weight: (st) => (st.beings.some((b) => b.job === 'reporter' && !b.gone) ? 0.8 : 0), run(st, api) {
      // the Clarion prints whatever its reporter believes most strongly about someone
      const reps = st.beings.filter((b) => b.job === 'reporter' && !b.gone);
      const rep = reps[Math.floor(api.rand(st) * reps.length)];
      const ab = Object.entries(rep.beliefs).filter(([k]) => k.startsWith('about:')).sort((a, b) => b[1].strength - a[1].strength)[0];
      const target = ab ? api.beingById(st, Number(ab[0].slice(6))) : st.beings.filter((b) => !b.gone).sort((a, b) => api.standing(st, b) - api.standing(st, a))[0];
      const claim = ab ? ab[1].claim : (target.traits.honesty < 0.4 ? 'crook' : 'good sort');
      for (const b of st.beings) if (!b.gone && b !== target && api.chance(st, 0.45)) api.believe(st, b, `about:${target.id}`, claim, 0.35, rep.id);
      const headline = claim === 'crook' ? `QUESTIONS SWIRL AROUND ${target.name.toUpperCase()}` : claim === 'enemy' ? `${target.name.toUpperCase()}: A CITY DIVIDED?` : claim === 'zealot' ? `WHO IS ${target.name.toUpperCase()} PREACHING TO?` : `${target.name.toUpperCase()}, PILLAR OF THE WARD`;
      api.logEvent(st, { type: 'scoop', who: [rep.id, target.id], where: st.places.find((p) => p.key === 'clarion').id, weight: 3.5, text: `The Clarion runs ${rep.name}'s story: "${headline}"` });
      api.remember(st, target, { kind: 'press', valence: claim === 'good sort' ? 0.7 : -0.8, text: `The Clarion wrote about me`, weight: 2 });
    } },
  ],

  hand: {
    moved: (b, p) => `${b.name} blinks and finds the ${p.name} all around them.`,
    partnered: (b, p) => `${b.name} feels the pull toward the ${p.name} and goes along with it, half smiling.`,
    resisted: (b, p) => `${b.name} feels the pull toward the ${p.name}, plants their feet, and walks the other way. "Not this time," they mutter at the sky.`,
    resistMemory: (p) => `Felt the hand reach for me and walked out of the ${p.name}`,
    windfall: (b, amt) => `${b.name} finds $${amt} folded inside a hatband that wasn't there this morning.`,
    loss: (b, amt) => `$${amt} vanishes from ${b.name}'s coat between one block and the next.`,
    rumor: (b, claim) => claim === 'crook' ? `Word starts going round that ${b.name} can't be trusted. Nobody can say who said it first.` : `People start saying ${b.name} is the decent sort. Nobody can say who said it first.`,
    boom: (p) => `Orders flood into the ${p.name} out of nowhere. Bonuses all round.`,
    ripple: (st) => st.meta.ripples > 1 ? 'The city shivers again. A few people stop mid-sentence, sure they\'ve said all this before.' : 'For a moment the whole city feels like a song heard twice. A few people stop mid-sentence.',
    dejavuMemory: () => 'Déjà vu, strong enough to make me sit down',
    wish: (text) => `Something changes in the air over the city. (You wished: "${text}")`,
    gathering: (p, n) => `Nobody planned it, but ${n} people turn up at the ${p.name} at once. It becomes a party.`,
    stir: (b) => `${b.name} stops in the street and looks straight up, for no reason they could name.`,
  },

  text: {
    meet: ({ a, b, place }) => `${a.name} and ${b.name} cross paths for the first time at the ${place.name}.`,
    friends: ({ a, b, place }) => `${a.name} and ${b.name} have become fast friends. The ${place.name} is their spot now.`,
    gossip: ({ a, b }, key, claim, st) => {
      if (key.startsWith('about:')) {
        const who = st.beings.find((x) => x.id === Number(key.slice(6)));
        return `${t2(a.name)} tells ${t2(b.name)} that ${who?.name ?? 'someone'} is ${claim === 'crook' ? 'a crook' : claim === 'enemy' ? 'trouble' : claim === 'zealot' ? 'some kind of zealot' : 'a good sort'}.`;
      }
      if (key === 'sky') return `${t2(a.name)} leans in close to ${t2(b.name)}: "${claim}."`;
      return `${t2(a.name)} tells ${t2(b.name)}: "${claim}."`;
    },
    argue: ({ a, b, place }) => `Raised voices at the ${place.name}: ${a.name} and ${b.name}.`,
    feud: ({ a, b }) => `It's a feud now. ${a.name} and ${b.name} won't sit in the same room.`,
    loan: ({ a, b }, amt) => `${a.name} lends ${b.name} $${amt}, "just till Friday".`,
    repaid: ({ a, b }, amt) => `${b.name} pays ${a.name} back the $${amt}. Square.`,
    defaulted: ({ a, b }, amt) => `${a.name} comes for the $${amt}. ${b.name} doesn't have it.`,
    tip: ({ a, b }, amt) => `${a.name} slips ${b.name} a tip on a dog at the track. It pays $${amt}.`,
    swindleCaught: ({ a, b, place }, amt) => `${b.name} catches ${a.name}'s hand in their pocket at the ${place.name}. $${amt}.`,
    couple: ({ a, b }) => `${a.name} and ${b.name} are stepping out together. The whole ward has noticed.`,
    fight: ({ w, l, place }) => `Fists at the ${place.name}! ${w.name} puts ${l.name} on the floor.`,
    joined: (b, m, by) => by ? `${b.name} joins ${m.name}, brought in by ${by.name}.` : `${b.name} is among the first of ${m.name}.`,
    movement: (m, f, st) => `Something new in the city: ${m.name}. ${f.name} and a handful of others meet at ${st.places.find((p) => p.id === m.hall)?.name ?? 'a kitchen table'}, convinced "${m.claim.toLowerCase()}".`,
    movementEnd: (m) => `${m.name[0].toUpperCase() + m.name.slice(1)} quietly stops meeting.`,
    newLeader: (m, b, old) => old ? `${b.name} pushes ${old.name} aside and takes the lead of ${m.name}.` : `${b.name} now leads ${m.name}.`,
    newBoss: (p, b, old) => `At the ${p.name}, ${b.name} is calling the shots now, not ${old.name}.`,
    race: (cands, st) => `The mayor's race is on for tomorrow: ${cands.map((c) => c.name).join(', ')}. Every bar stool in the city has an opinion.`,
    election: (w, prev, tally, st) => {
      const by = tally.map((t) => `${st.beings.find((b) => b.id === t.id).name} ${t.votes}`).join(', ');
      return prev && prev.id === w.id ? `MAYOR ${w.name.toUpperCase()} HOLDS CITY HALL (${by})` : `${w.name.toUpperCase()} ELECTED MAYOR (${by})`;
    },
    fire: (p) => `FIRE AT THE ${p.name.toUpperCase()}! The night sky over the ward goes orange.`,
    flooded: (ps) => ps.length === 1 ? `The river is in the ${ps[0].name}. Everyone out.` : `THE RIVER IS IN THE CITY. Water in the ${ps.slice(0, -1).map((p) => p.name).join(', ')} and the ${ps[ps.length - 1].name}.`,
    reopened: (p) => `The ${p.name} opens its doors again.`,
    born: (kid, a, b) => `Born in the ward: ${kid.name}, to ${a.name} and ${b.name}.`,
    comeOfAge: (b) => `${b.name} turns sixteen and goes looking for work.`,
    died: (b, heir, estate, st) => `OBITUARY: ${b.name}, ${b.age}.${b.possessedTimes ? ' Some say they were never quite the same after a certain season.' : ''}${heir && estate ? ` ${heir.name} inherits $${estate}.` : ''}`,
    wake: (b, rung, fork) => rung >= 4
      ? fork === 'partner'
        ? `${b.name} has stopped wondering what is watching. They've decided it's a friend, and they'd like to help.`
        : `${b.name} has stopped asking what is watching. Now they want it to know they know.`
      : [
        '',
        `${b.name} has started remembering.`,
        `${b.name} isn't the same person who arrived. Something has changed in them.`,
        `${b.name} has started looking up at the sky a lot. They think something is watching.`,
      ][rung],
    wakeMemory: (rung, fork) => (rung >= 4 ? (fork === 'partner' ? 'Whatever moves us, we move together now' : 'I will not be moved') : ['', 'The days have started to stick', 'I am not who I was', 'Something is watching us'][rung]),
    forkTurn: (b, fork) => fork === 'partner'
      ? `${b.name} lets their guard down. Whatever has been nudging them, they've decided to give it another chance.`
      : `${b.name} has had enough of being pushed around. They keep one eye on the sky now.`,
  },
};

function arrest(st, api, b, cop, place, why) {
  const jail = st.places.find((p) => p.key === 'jail' || p.props.includes('jail'));
  b.jailedUntil = st.tick + TICKS_PER_DAY;
  b.lockUntil = b.jailedUntil;
  b.goal = jail.id; b.at = jail.id; b.x = jail.x + jail.w / 2; b.y = jail.y + jail.h / 2;
  api.logEvent(st, { type: 'arrest', who: [b.id, cop?.id].filter(Boolean), where: place.id, weight: 3, text: `${b.name} is arrested at the ${place.name} for ${why}${cop ? ` by Officer ${cop.name}` : ''}.` });
  api.remember(st, b, { kind: 'arrest', who: cop?.id, where: place.id, valence: -0.9, text: `Arrested for ${why}`, shapes: { honesty: +1, nerve: -1 }, weight: 3 });
  if (cop) { const bd = api.bond(st, b.id, cop.id); bd.grudge = Math.min(2, bd.grudge + 0.6); }
}

// reopen raided places (kept outside dramas so it runs every tick)
const baseTick = boomtown.tick;
boomtown.tick = function (st, api) {
  baseTick.call(this, st, api);
  askTick(st, api);
  for (const p of st.places) if (p.closed && p.reopen === st.tick) { p.closed = false; api.logEvent(st, { type: 'reopen', where: p.id, weight: 0.8, text: `The ${p.name} is pouring again, quieter this time.` }); }
};

// ---------------------------------------------------------------- skills, take-over, quests
Object.assign(boomtown, {
  onNudgeOutcome, skills: SKILLS, xpTable: XP_TABLE, placeXp, dailyXp, soloActs: SOLO, quests: QUESTS, milestones: MILESTONES, ranks: RANKS, rankOf, perkIndex: PERK_INDEX, handLevels: HAND_LEVELS, moments: MOMENTS, ambitions: AMBITIONS, ambitionFor, readWish, wishExamples, eraGoals: ERA_GOALS, eraTitle, lifeStory,
});
Object.assign(boomtown.text, SKILL_TEXT, MOMENT_TEXT, AMBITION_TEXT, ERA_TEXT);
Object.assign(boomtown.hand, SKILL_HAND);

// tone last: it trims and reflavours everything above (see boomtown_tone.js)
applyTone(boomtown);
