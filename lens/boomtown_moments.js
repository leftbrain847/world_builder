// Moments: choice cards for whoever you're running. Each comes from the situation (where they are, who's
// there, what they owe, who hates them) and each option may be a skill check. The mold rolls; this file says what follows.
import { TICKS_PER_DAY } from '../engine/mold.js';

const first = (b) => b.name.split(' ')[0];
const placeKey = (st, api, b) => api.placeById(st, b.at)?.key;
const others = (st, api, b) => api.present(st, b.at).filter((o) => o !== b);
const pickOne = (st, api, xs) => xs[Math.floor(api.rand(st) * xs.length)];
const jail = (st, api, b, why) => {
  const j = st.places.find((p) => p.props.includes('jail'));
  b.jailedUntil = st.tick + TICKS_PER_DAY / 2;
  b.lockUntil = b.jailedUntil;
  b.goal = b.at = j.id; b.x = j.x + j.w / 2; b.y = j.y + j.h / 2;
  api.remember(st, b, { kind: 'arrest', where: j.id, valence: -0.9, text: `Arrested for ${why}`, weight: 2 });
};

export const MOMENTS = [
  { kind: 'crate_job', weight: 1, when: (st, api, b) => ['docks', 'warehouse', 'backroom', 'railyard'].includes(placeKey(st, api, b)),
    make: () => ({ title: 'A crate job', text: 'A man in a wet coat says there\'s $15 in it if you carry one crate uptown. "Machine parts." It clinks.',
      options: [
        { id: 'carry', label: 'Carry it', check: { skill: 'cunning', base: 0.35, mod: 'stealth' } },
        { id: 'muscle', label: 'Carry it, stare down anyone who asks', check: { skill: 'grit', base: 0.3 } },
        { id: 'refuse', label: 'Walk away' } ] }),
    resolve(st, api, b, m, opt, ok) {
      if (opt === 'refuse') return { text: `${b.name} turns down the crate job.`, xp: { kindness: 6, grit: 3 }, valence: 0.2 };
      if (ok) return { text: `${b.name} carries a clinking crate past two patrolmen without a second look. $15.`, cash: 15, xp: opt === 'carry' ? { cunning: 25 } : { grit: 25 }, weight: 2 };
      jail(st, api, b, 'carrying liquor');
      return { text: `${b.name} is stopped with a crate of whiskey on Fourth Street and spends the night in a cell.`, xp: opt === 'carry' ? { cunning: 8 } : { grit: 10 }, weight: 3, valence: -0.9 };
    } },
  { kind: 'wallet', weight: 1, when: (st, api, b) => others(st, api, b).length > 0 || st.beings.length > 10,
    make(st, api, b) {
      const owner = pickOne(st, api, st.beings.filter((o) => !o.gone && o !== b));
      return { title: 'A wallet in the gutter', owner: owner.id, text: `A wallet in the gutter: $20 and a card that says ${owner.name}.`,
        options: [{ id: 'return', label: `Return it to ${first(owner)}` }, { id: 'keep', label: 'Keep the money', check: { skill: 'cunning', base: 0.5, mod: 'stealth' } }] };
    },
    resolve(st, api, b, m, opt, ok) {
      const o = api.beingById(st, m.owner);
      if (opt === 'return') {
        const bd = api.bond(st, b.id, o.id); bd.met = Math.max(1, bd.met); bd.trust = Math.min(1, bd.trust + 0.4);
        api.believe(st, o, `about:${b.id}`, 'good sort', 0.7, b.id);
        api.remember(st, o, { kind: 'kindness', who: b.id, valence: 0.8, text: `${b.name} returned my wallet, every cent` });
        return { text: `${b.name} hands ${o.name} their wallet back, every cent in it.`, xp: { kindness: 22, charisma: 5 }, who: [o.id], weight: 2 };
      }
      if (ok) return { text: `${b.name} pockets $20 and drops the wallet in a mailbox.`, cash: 20, xp: { cunning: 15 }, who: [o.id] };
      api.believe(st, o, `about:${b.id}`, 'crook', 0.8, o.id);
      const bd = api.bond(st, b.id, o.id); bd.grudge = Math.min(2, bd.grudge + 0.8);
      return { text: `${o.name} hears who found their wallet, and where the $20 went.`, cash: 20, xp: { cunning: 6 }, who: [o.id], weight: 2.5, valence: -0.5 };
    } },
  { kind: 'cards', weight: 1.2, when: (st, api, b) => ['backroom', 'jazz', 'railyard'].includes(placeKey(st, api, b)) && b.cash >= 5,
    make: (st, api, b) => ({ title: 'A card game', text: 'Five-card stud in the corner. $5 to sit. The man dealing has very clean cuffs.',
      options: [{ id: 'play', label: 'Sit in ($5)', check: { skill: 'cunning', base: 0.3 } }, { id: 'read', label: 'Sit in and read the table', check: { skill: 'curiosity', base: 0.25, mod: 'insight' } }, { id: 'pass', label: 'Watch' }] }),
    resolve(st, api, b, m, opt, ok) {
      if (opt === 'pass') return { text: `${b.name} watches the stud game and learns how the dealer palms an ace.`, xp: { curiosity: 8 }, weight: 0.8 };
      const pot = 15 + Math.floor(api.rand(st) * 20);
      if (ok) return { text: `${b.name} rakes in a $${pot} pot. The dealer stops smiling.`, cash: pot, xp: opt === 'play' ? { cunning: 22 } : { curiosity: 22 }, weight: 2 };
      return { text: `${b.name} loses $5 to a pair of nines.`, cash: -5, xp: opt === 'play' ? { cunning: 6 } : { curiosity: 6 }, valence: -0.4 };
    } },
  { kind: 'shove', weight: 2, when: (st, api, b) => others(st, api, b).some((o) => (api.peekBond(st, b.id, o.id)?.grudge ?? 0) >= 0.4 || o.beliefs[`about:${b.id}`]?.claim === 'crook'),
    make(st, api, b) {
      const o = others(st, api, b).sort((x, y) => (api.peekBond(st, b.id, y.id)?.grudge ?? 0) - (api.peekBond(st, b.id, x.id)?.grudge ?? 0))[0];
      return { title: 'Trouble', foe: o.id, text: `${o.name} shoulders into you hard enough to spill your drink. "Something to say?"`,
        options: [{ id: 'fight', label: 'Hit back', check: { skill: 'grit', base: 0.3, mod: 'fight' } }, { id: 'talk', label: 'Talk them down', check: { skill: 'charisma', base: 0.25, mod: 'persuade' } }, { id: 'leave', label: 'Walk away' }] };
    },
    resolve(st, api, b, m, opt, ok) {
      const o = api.beingById(st, m.foe), bd = api.bond(st, b.id, o.id);
      if (opt === 'leave') { b.goal = b.home; return { text: `${b.name} walks away from ${o.name}. The room notices.`, xp: { kindness: 8, grit: 4 }, who: [o.id], valence: -0.2 }; }
      if (opt === 'talk') {
        if (ok) { bd.grudge = Math.max(0, bd.grudge - 0.7); bd.trust = Math.min(1, bd.trust + 0.2); return { text: `${b.name} talks ${o.name} down and buys them a drink. Bygones, mostly.`, xp: { charisma: 22, kindness: 10 }, who: [o.id], weight: 2 }; }
        bd.grudge = Math.min(2, bd.grudge + 0.3);
        return { text: `${b.name} tries to talk; ${o.name} laughs in their face.`, xp: { charisma: 6 }, who: [o.id], valence: -0.5 };
      }
      if (ok) { bd.grudge = Math.min(2, bd.grudge + 0.3); o.needs.rest = 1; b.tally = b.tally ?? {}; b.tally.fight = (b.tally.fight ?? 0) + 1; return { text: `${b.name} puts ${o.name} on the floor with one punch.`, xp: { grit: 28 }, who: [o.id], weight: 3 }; }
      b.needs.rest = 1;
      return { text: `${o.name} puts ${b.name} on the floor.`, xp: { grit: 10 }, who: [o.id], weight: 2.5, valence: -0.8 };
    } },
  { kind: 'pulpit', weight: 1, when: (st, api, b) => placeKey(st, api, b) === 'church',
    make: () => ({ title: 'The pulpit', text: 'The preacher looks out at the pews. "Would anyone like to share what\'s on their heart?"',
      options: [{ id: 'speak', label: 'Stand and speak', check: { skill: 'faith', base: 0.3 } }, { id: 'rouse', label: 'Stand and rouse them', check: { skill: 'charisma', base: 0.2, mod: 'persuade' } }, { id: 'sit', label: 'Stay seated' }] }),
    resolve(st, api, b, m, opt, ok) {
      if (opt === 'sit') return { text: `${b.name} keeps their eyes on the hymnal.`, xp: { faith: 4 } };
      const crowd = others(st, api, b);
      if (ok) { for (const o of crowd) { const bd = api.bond(st, b.id, o.id); bd.met = Math.max(1, bd.met); bd.trust = Math.min(1, bd.trust + 0.15); } return { text: `${b.name} speaks at St. Brigid's and ${crowd.length} people come up to shake their hand after.`, xp: opt === 'speak' ? { faith: 25, charisma: 8 } : { charisma: 25, faith: 8 }, weight: 2.5 }; }
      return { text: `${b.name} stands, says three words and sits back down, red to the ears.`, xp: { faith: 6, charisma: 4 }, valence: -0.4 };
    } },
  { kind: 'land_tip', weight: 0.8, when: (st, api, b) => b.cash >= 10 && ['diner', 'clarion', 'cityhall', 'market', 'bank'].includes(placeKey(st, api, b)),
    make: () => ({ title: 'A whisper', text: 'A clerk leans over: "City\'s buying the lots by the rail yard. Get in before Friday."',
      options: [{ id: 'invest', label: 'Put in $10', check: { skill: 'hustle', base: 0.35 } }, { id: 'dig', label: 'Find out if it\'s true first', check: { skill: 'curiosity', base: 0.4, mod: 'insight' } }, { id: 'pass', label: 'Ignore it' }] }),
    resolve(st, api, b, m, opt, ok) {
      if (opt === 'pass') return { text: `${b.name} lets the land tip go.`, xp: { grit: 2 } };
      if (opt === 'dig') return ok ? { text: `${b.name} checks the city ledgers: the tip is real. $10 in, $28 out.`, cash: 18, xp: { curiosity: 20, hustle: 10 }, weight: 2 } : { text: `${b.name} asks around about the lots and gets nowhere.`, xp: { curiosity: 6 } };
      return ok ? { text: `${b.name}'s $10 on the rail yard lots turns into $35.`, cash: 25, xp: { hustle: 25 }, weight: 2 } : { text: `The rail yard lots were a story. ${b.name} is $10 lighter.`, cash: -10, xp: { hustle: 8 }, valence: -0.5 };
    } },
  { kind: 'neighbor', weight: 0.9, when: (st, api, b) => st.beings.some((o) => !o.gone && o !== b && o.home === b.home),
    make(st, api, b) {
      const o = pickOne(st, api, st.beings.filter((x) => !x.gone && x !== b && x.home === b.home));
      return { title: 'Next door', who2: o.id, text: `${o.name} from down the hall is sick and behind on rent. They didn't ask. They wouldn't.`,
        options: [{ id: 'give', label: 'Leave $5 under their door' }, { id: 'nurse', label: 'Sit with them a while', check: { skill: 'kindness', base: 0.5 } }, { id: 'no', label: 'Not your business' }] };
    },
    resolve(st, api, b, m, opt, ok) {
      const o = api.beingById(st, m.who2), bd = api.bond(st, b.id, o.id); bd.met = Math.max(1, bd.met);
      if (opt === 'no') return { text: `${b.name} keeps their door shut.`, xp: { hustle: 3 }, who: [o.id] };
      if (opt === 'give') { if (b.cash < 5) return { text: `${b.name} turns out their pockets: nothing to give.`, who: [o.id] }; o.cash += 5; bd.trust = Math.min(1, bd.trust + 0.35); api.remember(st, o, { kind: 'kindness', who: b.id, valence: 0.8, text: 'Someone left $5 under my door' }); return { text: `${b.name} slides $5 under ${o.name}'s door and says nothing.`, cash: -5, xp: { kindness: 20 }, who: [o.id], weight: 1.5 }; }
      if (ok) { bd.trust = Math.min(1, bd.trust + 0.5); o.needs.rest = 0; return { text: `${b.name} sits up all night with ${o.name}. By morning the fever breaks.`, xp: { kindness: 28 }, who: [o.id], weight: 2 }; }
      return { text: `${b.name} tries to help ${o.name} and mostly gets in the way.`, xp: { kindness: 8 }, who: [o.id] };
    } },
  { kind: 'shift', weight: 1, when: (st, api, b) => b.work && b.at === b.work && api.placeById(st, b.work)?.boss !== b.id,
    make: (st, api, b) => ({ title: 'Someone has to run it', text: `The boss at the ${api.placeById(st, b.work).name} is out sick. Everyone is looking at everyone.`,
      options: [{ id: 'lead', label: 'Step up and run the shift', check: { skill: 'craft', base: 0.3, mod: 'boss' } }, { id: 'charm', label: 'Get the others to back you', check: { skill: 'charisma', base: 0.25 } }, { id: 'keep', label: 'Keep your head down' }] }),
    resolve(st, api, b, m, opt, ok) {
      const p = api.placeById(st, b.work);
      if (opt === 'keep') return { text: `${b.name} keeps their head down at the ${p.name}.`, xp: { craft: 5 } };
      if (ok) { const old = api.beingById(st, p.boss); p.boss = b.id; return { text: `${b.name} runs the ${p.name} for a day so well that ${old ? old.name + ' never gets it back' : 'it sticks'}.`, xp: opt === 'lead' ? { craft: 30, hustle: 10 } : { charisma: 30, hustle: 10 }, who: old ? [old.id] : [], weight: 3 }; }
      return { text: `${b.name} tries to run the ${p.name} and the shift goes sideways.`, xp: opt === 'lead' ? { craft: 8 } : { charisma: 8 }, valence: -0.5 };
    } },
  { kind: 'reporter', weight: 0.8, when: (st, api, b) => st.beings.some((o) => o.job === 'reporter' && !o.gone) && api.standing(st, b) > 0.5,
    make(st, api, b) {
      const r = pickOne(st, api, st.beings.filter((o) => o.job === 'reporter' && !o.gone));
      return { title: 'The Clarion calls', rep: r.id, text: `${r.name} from the Clarion wants your story. "People are starting to talk about you."`,
        options: [{ id: 'straight', label: 'Tell it straight' }, { id: 'spin', label: 'Make yourself a hero', check: { skill: 'charisma', base: 0.3, mod: 'persuade' } }, { id: 'door', label: 'Close the door' }] };
    },
    resolve(st, api, b, m, opt, ok) {
      const r = api.beingById(st, m.rep);
      const spread = (claim, k) => { for (const o of st.beings) if (!o.gone && o !== b && api.chance(st, k)) api.believe(st, o, `about:${b.id}`, claim, 0.4, r.id); };
      if (opt === 'door') return { text: `${b.name} shuts the door on the Clarion.`, xp: { grit: 4 }, who: [r.id] };
      if (opt === 'straight') { spread('good sort', 0.25); return { text: `The Clarion runs a plain little piece on ${b.name}. People nod at them on the street.`, xp: { charisma: 12, kindness: 6 }, who: [r.id], weight: 2 }; }
      if (ok) { spread('good sort', 0.5); return { text: `"${b.name.toUpperCase()}: THE WARD'S OWN" runs on page one.`, xp: { charisma: 30 }, who: [r.id], weight: 3.5 }; }
      spread('crook', 0.35);
      return { text: `The Clarion prints ${b.name}'s tall tales, then prints the corrections.`, xp: { charisma: 8 }, who: [r.id], weight: 3, valence: -0.7 };
    } },
  { kind: 'spark', weight: 1.3, when: (st, api, b) => others(st, api, b).some((o) => (api.peekBond(st, b.id, o.id)?.trust ?? 0) > 0.25 && !api.peekBond(st, b.id, o.id)?.couple && o.age > 18 && b.age > 18),
    make(st, api, b) {
      const o = others(st, api, b).filter((x) => (api.peekBond(st, b.id, x.id)?.trust ?? 0) > 0.25 && x.age > 18).sort((x, y) => api.peekBond(st, b.id, y.id).trust - api.peekBond(st, b.id, x.id).trust)[0];
      return { title: 'Lingering', other: o.id, text: `${o.name} lingers after everyone else has gone, turning their hat in their hands.`,
        options: [{ id: 'ask', label: 'Ask them to the pictures', check: { skill: 'charisma', base: 0.3, mod: 'charm' } }, { id: 'walk', label: 'Offer to walk them home', check: { skill: 'kindness', base: 0.35 } }, { id: 'night', label: 'Say goodnight' }] };
    },
    resolve(st, api, b, m, opt, ok) {
      const o = api.beingById(st, m.other), bd = api.bond(st, b.id, o.id);
      if (opt === 'night') return { text: `${b.name} says goodnight to ${o.name}.`, xp: { grit: 2 }, who: [o.id] };
      if (ok) {
        bd.romance = Math.min(1, bd.romance + 0.45); bd.trust = Math.min(1, bd.trust + 0.15);
        if (bd.romance >= 0.8 && !bd.couple) { bd.couple = true; api.logEvent(st, { type: 'couple', who: [b.id, o.id], where: b.at, weight: 2.5, text: `${b.name} and ${o.name} are stepping out together. The whole ward has noticed.` }); }
        return { text: opt === 'ask' ? `${o.name} says yes to the pictures before ${first(b)} finishes asking.` : `${b.name} walks ${o.name} home the long way.`, xp: opt === 'ask' ? { charisma: 25 } : { kindness: 25 }, who: [o.id], weight: 2, valence: 0.8 };
      }
      return { text: `${o.name} says thank you, but no.`, xp: opt === 'ask' ? { charisma: 7 } : { kindness: 7 }, who: [o.id], valence: -0.4 };
    } },
  { kind: 'drifter_job', weight: 2, when: (st, api, b) => !b.work && st.places.some((p) => p.key === 'ironworks' && !p.burning),
    make: () => ({ title: 'Hiring', text: 'A foreman at the Ironworks gate is picking men off the line. "You. Can you lift?"',
      options: [{ id: 'lift', label: 'Show him', check: { skill: 'grit', base: 0.4 } }, { id: 'talk', label: 'Talk your way on', check: { skill: 'charisma', base: 0.35 } }, { id: 'no', label: 'Not that kind of work' }] }),
    resolve(st, api, b, m, opt, ok) {
      if (opt === 'no') return { text: `${b.name} passes on the Ironworks line.`, xp: { hustle: 2 } };
      if (ok) { const iw = st.places.find((p) => p.key === 'ironworks'); b.work = iw.id; b.job = 'ironworker'; return { text: `${b.name} is hired at the Ironworks. Shift starts at seven.`, xp: opt === 'lift' ? { grit: 20, craft: 10 } : { charisma: 20, craft: 10 }, weight: 2.5, valence: 0.8 }; }
      return { text: 'The foreman picks someone else.', xp: { grit: 5 }, valence: -0.4 };
    } },
  { kind: 'the_hand', weight: 3, when: (st, api, b) => b.awareness >= 2 || (b.possessedTimes ?? 0) >= 2,
    make: () => ({ title: 'Your own hand', text: 'Your hand reaches for the door before you decided to open it. You stand very still and watch it.',
      options: [{ id: 'resist', label: 'Pull it back', check: { skill: 'grit', base: 0.25 } }, { id: 'pray', label: 'Ask it what it wants', check: { skill: 'faith', base: 0.3 } }, { id: 'write', label: 'Write down everything', check: { skill: 'curiosity', base: 0.35 } }] }),
    resolve(st, api, b, m, opt, ok) {
      b.oddities += ok ? 1.5 : 0.5;
      if (ok && opt === 'resist') { b.mods.resistHand = Math.round(((b.mods.resistHand ?? 0) + 0.05) * 1000) / 1000; return { text: `${b.name} wrestles their own hand still. For a second, the hand lets go.`, xp: { grit: 30 }, weight: 3.5 }; }
      if (ok && opt === 'pray') { api.believe(st, b, 'sky', 'A hand reaches down from above the city', 0.5, b.id); return { text: `${b.name} asks the air what it wants. The air, very slightly, answers.`, xp: { faith: 30 }, weight: 3.5 }; }
      if (ok) { b.oddities += 1; return { text: `${b.name} fills a notebook with times and places the hand has moved them.`, xp: { curiosity: 30 }, weight: 3.5 }; }
      return { text: `${b.name} decides they imagined it.`, xp: { [opt === 'resist' ? 'grit' : opt === 'pray' ? 'faith' : 'curiosity']: 8 } };
    } },
];

export const MOMENT_TEXT = {
  momentPassed: (b) => `${b.name} let the moment pass.`,
  week: (n, d, top, st) => `WEEK ${n} IN REVIEW: the city logged ${d.levelUps} level-ups${d.handLevelUps ? `, ${d.handLevelUps} of them under the hand` : ''}. ${d.questsDone ? `${d.questsDone} goals met. ` : ''}${top ? `Biggest name in town: ${top.name}.` : ''}`,
};
