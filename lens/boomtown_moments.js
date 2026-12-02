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
  { kind: 'spark', weight: 1.3, when: (st, api, b) => others(st, api, b).some((o) => (api.peekBond(st, b.id, o.id)?.trust ?? 0) > 0.25 && !api.peekBond(st, b.id, o.id)?.couple && api.canCouple(st, b, o)),
    make(st, api, b) {
      const o = others(st, api, b).filter((x) => (api.peekBond(st, b.id, x.id)?.trust ?? 0) > 0.25 && !api.peekBond(st, b.id, x.id)?.couple && api.canCouple(st, b, x)).sort((x, y) => api.peekBond(st, b.id, y.id).trust - api.peekBond(st, b.id, x.id).trust)[0];
      return { title: 'Lingering', other: o.id, text: `${o.name} lingers after everyone else has gone, turning their hat in their hands.`,
        options: [{ id: 'ask', label: 'Ask them to the pictures', check: { skill: 'charisma', base: 0.3, mod: 'charm' } }, { id: 'walk', label: 'Offer to walk them home', check: { skill: 'kindness', base: 0.35 } }, { id: 'night', label: 'Say goodnight' }] };
    },
    resolve(st, api, b, m, opt, ok) {
      const o = api.beingById(st, m.other), bd = api.bond(st, b.id, o.id);
      if (opt === 'night') return { text: `${b.name} says goodnight to ${o.name}.`, xp: { grit: 2 }, who: [o.id] };
      if (ok) {
        if (!api.canCouple(st, b, o)) return { text: `${b.name} and ${o.name} talk late into the night, like old friends.`, xp: { kindness: 10 }, who: [o.id], weight: 1.5, valence: 0.5 };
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
  { kind: 'the_hand', weight: 3, when: (st, api, b) => b.fork !== 'partner' && (b.awareness >= 2 || (b.possessedTimes ?? 0) >= 2),
    make: () => ({ title: 'Your own hand', text: 'Your hand reaches for the door before you decided to open it. You stand very still and watch it.',
      options: [{ id: 'resist', label: 'Pull it back', check: { skill: 'grit', base: 0.25 } }, { id: 'pray', label: 'Ask it what it wants', check: { skill: 'faith', base: 0.3 } }, { id: 'write', label: 'Write down everything', check: { skill: 'curiosity', base: 0.35 } }] }),
    resolve(st, api, b, m, opt, ok) {
      b.oddities += ok ? 1.5 : 0.5;
      // valence feeds rapport: holding the hand off is neutral (a perk, not a grudge); being answered warms them to it
      if (ok && opt === 'resist') { b.mods.resistHand = Math.round(((b.mods.resistHand ?? 0) + 0.05) * 1000) / 1000; return { text: `${b.name} wrestles their own hand still. For a second, the hand lets go.`, xp: { grit: 30 }, weight: 3.5, valence: 0 }; }
      if (ok && opt === 'pray') { api.believe(st, b, 'sky', 'A hand reaches down from above the city', 0.5, b.id); return { text: `${b.name} asks the air what it wants. The air, very slightly, answers.`, xp: { faith: 30 }, weight: 3.5, valence: 0.6 }; }
      if (ok) { b.oddities += 1; return { text: `${b.name} fills a notebook with times and places the hand has moved them.`, xp: { curiosity: 30 }, weight: 3.5, valence: 0.4 }; }
      return { text: `${b.name} decides they imagined it.`, xp: { [opt === 'resist' ? 'grit' : opt === 'pray' ? 'faith' : 'curiosity']: 8 }, valence: 0 };
    } },
  // a partner knows you're in there, and makes room for you
  { kind: 'together', weight: 3, when: (st, api, b) => b.fork === 'partner',
    make: () => ({ title: 'Together', text: 'You feel them notice you settle in, and they don\'t mind a bit. "Well, then. Where to?"',
      options: [{ id: 'plan', label: 'Make a plan together', check: { skill: 'curiosity', base: 0.45 } }, { id: 'lead', label: 'Let them lead today' }, { id: 'thanks', label: 'Thank them', check: { skill: 'kindness', base: 0.5 } }] }),
    resolve(st, api, b, m, opt, ok) {
      if (opt === 'lead') return { text: `${b.name} takes the long way round, pointing things out, glad of the company.`, xp: { kindness: 12, curiosity: 8 }, valence: 0.5 };
      if (opt === 'plan' && ok) return { text: `${b.name} and the hand sketch out the week on the back of an envelope. It's a good plan.`, xp: { curiosity: 30, hustle: 15 }, weight: 2.5, valence: 0.6 };
      if (opt === 'thanks' && ok) return { text: `${b.name} feels the thanks land somewhere warm, and laughs out loud in the street.`, xp: { kindness: 25, faith: 15 }, weight: 2.5, valence: 0.7 };
      return { text: `${b.name} can't quite catch what the hand means today. No harm done.`, xp: { [opt === 'plan' ? 'curiosity' : 'kindness']: 8 }, valence: 0 };
    } },
];

export const MOMENT_TEXT = {
  momentPassed: (b) => `${b.name} let the moment pass.`,
  week: (n, d, top, st) => `WEEK ${n} IN REVIEW: the city logged ${d.levelUps} level-ups${d.handLevelUps ? `, ${d.handLevelUps} of them under the hand` : ''}. ${d.questsDone ? `${d.questsDone} goals met. ` : ''}${top ? `Biggest name in town: ${top.name}.` : ''}`,
};

// ---------------------------------------------------------------- more moments
const pickRich = (st, api, b) => others(st, api, b).filter((o) => api.totalLevel(o) >= api.totalLevel(b) + 4);
MOMENTS.push(
  { kind: 'smoke', weight: 0.8, when: (st, api, b) => { const p = api.placeById(st, b.at); return p && !p.props.includes('home') && others(st, api, b).length >= 2; },
    make: (st, api, b) => ({ title: 'Smoke', text: `Smoke pours out of the back of the ${api.placeById(st, b.at).name}. Somebody screams that there's a kid upstairs.`,
      options: [{ id: 'run', label: 'Run in', check: { skill: 'grit', base: 0.3 } }, { id: 'buckets', label: 'Get a bucket line going', check: { skill: 'charisma', base: 0.35 } }, { id: 'out', label: 'Get out' }] }),
    resolve(st, api, b, m, opt, ok) {
      const crowd = others(st, api, b);
      if (opt === 'out') return { text: `${b.name} gets out with everyone else. The fire brigade has it out in an hour.`, xp: { grit: 3 } };
      if (ok) { for (const o of crowd) { api.believe(st, o, `about:${b.id}`, 'good sort', 0.6, b.id); const bd = api.bond(st, b.id, o.id); bd.met = Math.max(1, bd.met); bd.trust = Math.min(1, bd.trust + 0.2); } return { text: opt === 'run' ? `${b.name} comes out of the smoke with a crying kid under one arm. The street cheers.` : `${b.name} has twenty people passing buckets in two minutes. The fire never reaches the street.`, xp: opt === 'run' ? { grit: 35, kindness: 10 } : { charisma: 35, kindness: 10 }, weight: 4, valence: 1 }; }
      b.needs.rest = 1;
      return { text: opt === 'run' ? `${b.name} goes in and has to be dragged back out, coughing.` : `Nobody listens to ${b.name}; the brigade does the work.`, xp: opt === 'run' ? { grit: 10 } : { charisma: 8 }, weight: 1.5, valence: -0.5 };
    } },
  { kind: 'collector', weight: 2, when: (st, api, b) => Object.keys(b.owes).length > 0,
    make(st, api, b) {
      const [id, amt] = Object.entries(b.owes).sort((x, y) => y[1] - x[1])[0];
      const o = api.beingById(st, Number(id));
      return { title: 'Payday', creditor: o.id, amt, text: `${o.name} is waiting outside. "I believe you have $${amt} of mine."`,
        options: [{ id: 'pay', label: b.cash >= amt ? `Pay the $${amt}` : `Pay what you have ($${b.cash})` }, { id: 'stall', label: 'Ask for another week', check: { skill: 'charisma', base: 0.3, mod: 'persuade' } }, { id: 'glare', label: 'Tell them to come back with friends', check: { skill: 'grit', base: 0.25 } }] };
    },
    resolve(st, api, b, m, opt, ok) {
      const o = api.beingById(st, m.creditor), bd = api.bond(st, b.id, o.id);
      if (opt === 'pay') { const paid = Math.min(b.cash, b.owes[o.id] ?? 0); o.cash += paid; b.owes[o.id] = (b.owes[o.id] ?? 0) - paid; if (b.owes[o.id] <= 0) delete b.owes[o.id]; bd.trust = Math.min(1, bd.trust + 0.15); return { text: `${b.name} pays ${o.name} $${paid}.`, cash: -paid, xp: { kindness: 8, grit: 4 }, who: [o.id] }; }
      if (opt === 'stall') return ok ? { text: `${o.name} gives ${b.name} another week, and a look.`, xp: { charisma: 18 }, who: [o.id] } : (bd.grudge = Math.min(2, bd.grudge + 0.5), { text: `${o.name} isn't having it. Word gets around that ${b.name} doesn't pay.`, xp: { charisma: 5 }, who: [o.id], valence: -0.6 });
      if (ok) { delete b.owes[o.id]; bd.grudge = Math.min(2, bd.grudge + 0.9); api.believe(st, o, `about:${b.id}`, 'enemy', 0.7, o.id); return { text: `${o.name} decides the money isn't worth it. Not today. They won't forget.`, xp: { grit: 25, cunning: 8 }, who: [o.id], weight: 2.5 }; }
      b.needs.rest = 1; bd.grudge = Math.min(2, bd.grudge + 0.4);
      return { text: `${o.name} does come back with friends.`, xp: { grit: 8 }, who: [o.id], weight: 2.5, valence: -0.9 };
    } },
  { kind: 'stranger', weight: 0.7, when: (st, api, b) => ['railyard', 'docks', 'diner', 'market'].includes(placeKey(st, api, b)),
    make: () => ({ title: 'Off the train', text: 'A woman with a cardboard suitcase asks where a person could find a clean room and honest work in this town.',
      options: [{ id: 'help', label: 'Walk her to a boarding house', check: { skill: 'kindness', base: 0.5 } }, { id: 'fleece', label: 'Charge her for "directions"', check: { skill: 'cunning', base: 0.4, mod: 'stealth' } }, { id: 'shrug', label: 'Point vaguely uptown' }] }),
    resolve(st, api, b, m, opt, ok) {
      if (opt === 'shrug') return { text: `${b.name} points vaguely uptown.`, xp: { hustle: 2 } };
      if (opt === 'help') return ok ? { text: `${b.name} finds the newcomer a room and a job lead by nightfall. She won't forget the name ${b.name}.`, xp: { kindness: 22, charisma: 6 }, weight: 1.5, valence: 0.7 } : { text: `${b.name} gets them both lost in the Fourth Ward.`, xp: { kindness: 6 } };
      return ok ? { text: `${b.name} charges a newcomer $4 for directions she could have asked anyone for.`, cash: 4, xp: { cunning: 14 }, valence: 0.1 } : { text: `The newcomer sees right through ${b.name} and says so, loudly.`, xp: { cunning: 5 }, valence: -0.4 };
    } },
  { kind: 'dice', weight: 1, when: (st, api, b) => ['railyard', 'park', 'docks'].includes(placeKey(st, api, b)) && b.cash >= 2,
    make: () => ({ title: 'Dice on the curb', text: 'Three men shooting craps against the wall. "Two bucks gets you in, sport."',
      options: [{ id: 'roll', label: 'Roll ($2)', check: { skill: 'hustle', base: 0.35 } }, { id: 'loaded', label: 'Spot the loaded dice', check: { skill: 'curiosity', base: 0.3, mod: 'insight' } }, { id: 'pass', label: 'Keep walking' }] }),
    resolve(st, api, b, m, opt, ok) {
      if (opt === 'pass') return { text: `${b.name} keeps walking.`, xp: { grit: 1 } };
      if (opt === 'loaded') return ok ? { text: `${b.name} palms the shooter's dice and finds the weight. The game breaks up fast, and ${b.name} leaves $8 richer.`, cash: 8, xp: { curiosity: 22 }, weight: 1.5 } : { text: `${b.name} accuses the wrong man and has to leave quickly.`, xp: { curiosity: 6 }, valence: -0.4 };
      return ok ? { text: `${b.name} rolls a seven and walks off with $10.`, cash: 10, xp: { hustle: 18 } } : { text: `Snake eyes. $2 gone.`, cash: -2, xp: { hustle: 5 }, valence: -0.3 };
    } },
  { kind: 'mentor', weight: 1.5, when: (st, api, b) => pickRich(st, api, b).length > 0,
    make(st, api, b) {
      const o = pickRich(st, api, b).sort((x, y) => api.totalLevel(y) - api.totalLevel(x))[0];
      const best = Object.entries(o.skills).sort((x, y) => y[1].xp - x[1].xp)[0][0];
      return { title: 'Someone who knows', mentor: o.id, skill: best, text: `${o.name} has been watching you. "You've got something. You're doing it all wrong, but you've got something."`,
        options: [{ id: 'learn', label: `Ask them to teach you`, check: { skill: 'kindness', base: 0.45 } }, { id: 'flatter', label: 'Flatter them into it', check: { skill: 'charisma', base: 0.35 } }, { id: 'bristle', label: '"I do fine."' }] };
    },
    resolve(st, api, b, m, opt, ok) {
      const o = api.beingById(st, m.mentor), bd = api.bond(st, b.id, o.id);
      if (opt === 'bristle') { bd.trust = Math.max(-1, bd.trust - 0.1); return { text: `${b.name} tells ${o.name} they do fine.`, xp: { grit: 4 }, who: [o.id] }; }
      if (ok) { bd.trust = Math.min(1, bd.trust + 0.3); bd.met = Math.max(1, bd.met); return { text: `${o.name} spends an hour showing ${b.name} how it's really done.`, xp: { [m.skill]: 45 }, who: [o.id], weight: 2.5, valence: 0.8 }; }
      return { text: `${o.name} shrugs and goes back to their coffee.`, xp: { [m.skill]: 6 }, who: [o.id] };
    } },
  { kind: 'secret', weight: 1.5, when: (st, api, b) => Object.keys(b.known ?? {}).some((id) => b.beliefs[`about:${id}`]?.claim === 'crook'),
    make(st, api, b) {
      const id = Number(Object.keys(b.known).find((x) => b.beliefs[`about:${x}`]?.claim === 'crook'));
      const o = api.beingById(st, id);
      if (!o || o.gone) return null;
      return { title: 'What you know', mark: o.id, text: `You know what ${o.name} has been doing. So far, only you.`,
        options: [{ id: 'squeeze', label: 'Make them pay for your silence', check: { skill: 'cunning', base: 0.35 } }, { id: 'expose', label: 'Tell the whole ward', check: { skill: 'charisma', base: 0.35, mod: 'persuade' } }, { id: 'keep', label: 'Keep it to yourself' }] };
    },
    resolve(st, api, b, m, opt, ok) {
      const o = api.beingById(st, m.mark), bd = api.bond(st, b.id, o.id);
      if (opt === 'keep') { delete b.beliefs[`about:${o.id}`]; return { text: `${b.name} decides it's not their business.`, xp: { kindness: 6 }, who: [o.id] }; }
      if (opt === 'squeeze') {
        if (ok) { const take = Math.min(o.cash, 20); o.cash -= take; bd.grudge = Math.min(2, bd.grudge + 0.6); return { text: `${o.name} pays ${b.name} $${take} to keep quiet.`, cash: take, xp: { cunning: 30 }, who: [o.id], weight: 2.5 }; }
        bd.grudge = Math.min(2, bd.grudge + 1); api.believe(st, o, `about:${b.id}`, 'enemy', 0.9, o.id);
        return { text: `${o.name} laughs at ${b.name}'s threat and makes one of their own.`, xp: { cunning: 8 }, who: [o.id], weight: 2.5, valence: -0.7 };
      }
      if (ok) { for (const x of st.beings) if (!x.gone && x !== o && api.chance(st, 0.35)) api.believe(st, x, `about:${o.id}`, 'crook', 0.6, b.id); return { text: `By supper, half the ward knows what ${o.name} has been up to, and who said so.`, xp: { charisma: 25, kindness: 5 }, who: [o.id], weight: 3.5 }; }
      return { text: `Nobody believes ${b.name} about ${o.name}.`, xp: { charisma: 6 }, who: [o.id], valence: -0.5 };
    } },
);

// perk-gated options: having the perk opens a better door
const GATED = {
  crate_job: [{ id: 'g_smuggler', label: 'Run it the smuggler\'s way', needs: ['smuggler', 'kingpin'], resolve: (st, api, b) => ({ text: `${b.name} moves the crate through three alleys nobody else knows. $30.`, cash: 30, xp: { cunning: 35 }, weight: 2 }) }],
  wallet: [{ id: 'g_detective', label: 'Track down the owner for a reward', needs: ['detective', 'spymaster'], resolve: (st, api, b, m) => { const o = api.beingById(st, m.owner); o.cash = Math.max(0, o.cash - 5); const bd = api.bond(st, b.id, o.id); bd.met = Math.max(1, bd.met); bd.trust = Math.min(1, bd.trust + 0.4); return { text: `${b.name} finds ${o.name} in an hour and gets a $5 reward and a handshake.`, cash: 5, xp: { curiosity: 20, kindness: 15 }, who: [o.id], weight: 2 }; } }],
  cards: [{ id: 'g_tell', label: 'Read the dealer\'s tell', needs: ['spymaster', 'grifter', 'oracle'], resolve: (st, api, b) => ({ text: `${b.name} reads every bluff at the table and walks with $40.`, cash: 40, xp: { cunning: 25, curiosity: 15 }, weight: 2.5 }) }],
  shove: [{ id: 'g_stare', label: 'Just look at them', needs: ['iron', 'enforcer', 'guardian'], resolve: (st, api, b, m) => { const o = api.beingById(st, m.foe); return { text: `${b.name} just looks at ${o.name}. ${o.name} finds somewhere else to be.`, xp: { grit: 30 }, who: [o.id], weight: 2.5 }; } },
          { id: 'g_charm', label: 'Turn it into a joke', needs: ['silver_tongue', 'legend'], resolve: (st, api, b, m) => { const o = api.beingById(st, m.foe), bd = api.bond(st, b.id, o.id); bd.grudge = Math.max(0, bd.grudge - 0.8); bd.trust = Math.min(1, bd.trust + 0.3); return { text: `${b.name} has ${o.name} laughing inside a minute. Feud over.`, xp: { charisma: 30 }, who: [o.id], weight: 2.5 }; } }],
  pulpit: [{ id: 'g_preach', label: 'Preach like you mean it', needs: ['prophet', 'evangelist', 'shepherd'], resolve: (st, api, b) => { for (const o of others(st, api, b)) api.believe(st, o, `about:${b.id}`, 'good sort', 0.6, b.id); return { text: `${b.name} preaches until the candles gutter. People are still talking about it on Tuesday.`, xp: { faith: 40, charisma: 10 }, weight: 3.5 }; } }],
  reporter: [{ id: 'g_write', label: 'Write the story yourself', needs: ['newshound'], resolve: (st, api, b) => { for (const o of st.beings) if (!o.gone && o !== b && api.chance(st, 0.6)) api.believe(st, o, `about:${b.id}`, 'good sort', 0.5, b.id); return { text: `${b.name} writes their own profile and the Clarion runs it word for word.`, xp: { curiosity: 25, charisma: 20 }, weight: 3.5 }; } }],
  spark: [{ id: 'g_heart', label: 'Say exactly the right thing', needs: ['heartbreaker', 'legend'], resolve: (st, api, b, m) => { const o = api.beingById(st, m.other); if (!api.canCouple(st, b, o)) return { text: `${b.name} says exactly the right thing, and ${o.name} laughs like an old friend.`, xp: { charisma: 15 }, who: [o.id], weight: 1.5, valence: 0.5 }; const bd = api.bond(st, b.id, o.id); bd.romance = 1; if (!bd.couple) { bd.couple = true; api.logEvent(st, { type: 'couple', who: [b.id, o.id], where: b.at, weight: 2.5, text: `${b.name} and ${o.name} are stepping out together. The whole ward has noticed.` }); } return { text: `${b.name} says exactly the right thing. ${o.name} takes their arm.`, xp: { charisma: 35 }, who: [o.id], weight: 3, valence: 1 }; } }],
  collector: [{ id: 'g_forgive', label: 'Offer to work it off', needs: ['hard_worker', 'master', 'foreman'], resolve: (st, api, b, m) => { const o = api.beingById(st, m.creditor); delete b.owes[o.id]; const bd = api.bond(st, b.id, o.id); bd.trust = Math.min(1, bd.trust + 0.2); return { text: `${b.name} works two Saturdays for ${o.name}. Debt cleared.`, xp: { craft: 30 }, who: [o.id], weight: 2 }; } }],
};
for (const m of MOMENTS) {
  const extra = GATED[m.kind];
  if (!extra) continue;
  const make = m.make, resolve = m.resolve;
  m.make = (st, api, b) => { const made = make(st, api, b); if (made) made.options = [...extra.map(({ id, label, needs }) => ({ id, label, needs, perk: true })), ...made.options]; return made; };
  m.resolve = (st, api, b, mo, opt, ok) => extra.find((g) => g.id === opt)?.resolve(st, api, b, mo) ?? resolve(st, api, b, mo, opt, ok);
}

// ---------------------------------------------------------------- ambitions: five-step roads you choose for whoever you run
const met = (st, api, b) => api.bondsOf(st, b.id).filter((x) => x.met > 0).length;
const friends = (st, api, b) => api.bondsOf(st, b.id).filter((x) => x.friends).length;
const t = (b, k) => b.tally?.[k] ?? 0;
const hasPerk = (b, ...ids) => b.perks.some((p) => ids.includes(p.id));
export const AMBITIONS = [
  { id: 'mayor', name: 'The Mayor\'s Road', blurb: 'From nobody to City Hall.', steps: [
    { text: 'Get known: 12 people know your name', test: (st, api, b) => met(st, api, b) >= 12, reward: { xp: { charisma: 40 } } },
    { text: 'Have 3 real friends', test: (st, api, b) => friends(st, api, b) >= 3, reward: { xp: { kindness: 50 } } },
    { text: 'Reach Charisma 5', test: (st, api, b) => api.skillLevel(b, 'charisma') >= 5, reward: { xp: { charisma: 60 }, cash: 20 } },
    { text: 'Be one of the most trusted people in town', test: (st, api, b) => api.standing(st, b) >= 3, reward: { xp: { charisma: 80 } } },
    { text: 'Win the mayor\'s race', test: (st, api, b) => st.roles.mayor === b.id, reward: { xp: { charisma: 200, hustle: 80 }, cash: 100 } } ] },
  { id: 'kingpin', name: 'The Kingpin\'s Road', blurb: 'Quiet money, then all of it.', steps: [
    { text: 'Reach Cunning 4', test: (st, api, b) => api.skillLevel(b, 'cunning') >= 4, reward: { xp: { cunning: 40 } } },
    { text: 'Pull 3 clean grifts', test: (st, api, b) => t(b, 'swindle') >= 3, reward: { xp: { cunning: 50 }, cash: 15 } },
    { text: 'Hold $120', test: (st, api, b) => b.cash >= 120, reward: { xp: { hustle: 60 } } },
    { text: 'Reach Cunning 7', test: (st, api, b) => api.skillLevel(b, 'cunning') >= 7, reward: { xp: { cunning: 80 } } },
    { text: 'Become a Kingpin or a Phantom', test: (st, api, b) => hasPerk(b, 'kingpin', 'phantom'), reward: { xp: { cunning: 200, grit: 80 }, cash: 150 } } ] },
  { id: 'saint', name: 'The Saint\'s Road', blurb: 'Be the one the ward leans on.', steps: [
    { text: 'Lend money to 3 people', test: (st, api, b) => t(b, 'loan') >= 3, reward: { xp: { kindness: 40 } } },
    { text: 'Make peace twice', test: (st, api, b) => t(b, 'reconcile') >= 2, reward: { xp: { kindness: 50 } } },
    { text: 'Reach Kindness 6', test: (st, api, b) => api.skillLevel(b, 'kindness') >= 6, reward: { xp: { faith: 60 } } },
    { text: 'Have 6 real friends', test: (st, api, b) => friends(st, api, b) >= 6, reward: { xp: { charisma: 80 } } },
    { text: 'Become a Saint of the Ward or a Guardian', test: (st, api, b) => hasPerk(b, 'saint', 'guardian'), reward: { xp: { kindness: 200, faith: 80 } } } ] },
  { id: 'prophet', name: 'The Prophet\'s Road', blurb: 'Believe something, and make the city believe it.', steps: [
    { text: 'Reach Faith 4', test: (st, api, b) => api.skillLevel(b, 'faith') >= 4, reward: { xp: { faith: 40 } } },
    { text: 'Believe the sky is watching', test: (st, api, b) => (b.beliefs.sky?.strength ?? 0) >= 0.3, reward: { xp: { curiosity: 50 } } },
    { text: 'Belong to a movement', test: (st, api, b) => !!b.movement, reward: { xp: { faith: 60 } } },
    { text: 'Bring 3 people in', test: (st, api, b) => t(b, 'recruit') >= 3, reward: { xp: { charisma: 80 } } },
    { text: 'Lead the movement', test: (st, api, b) => st.movements.some((m) => !m.dissolved && m.leader === b.id), reward: { xp: { faith: 200, charisma: 80 } } } ] },
  { id: 'selfmade', name: 'The Self-Made Road', blurb: 'A job, a trade, a shop, a fortune.', steps: [
    { text: 'Have a job', test: (st, api, b) => !!b.work, reward: { xp: { craft: 40 } } },
    { text: 'Hold $60', test: (st, api, b) => b.cash >= 60, reward: { xp: { hustle: 50 } } },
    { text: 'Reach Craft 6 or Hustle 6', test: (st, api, b) => api.skillLevel(b, 'craft') >= 6 || api.skillLevel(b, 'hustle') >= 6, reward: { xp: { craft: 60, hustle: 30 } } },
    { text: 'Run your shop', test: (st, api, b) => b.work && api.placeById(st, b.work)?.boss === b.id, reward: { xp: { hustle: 80 } } },
    { text: 'Hold $300', test: (st, api, b) => b.cash >= 300, reward: { xp: { hustle: 200, craft: 80 } } } ] },
];

// who in the city sets out on which road, by temperament (some never do)
export function ambitionFor(st, api, b) {
  if (api.rand(st) > st.tuning.roads.npcShare) return null;
  const t = b.traits;
  const score = { mayor: t.ambition + t.warmth * 0.5, kingpin: (1 - t.honesty) + t.ambition * 0.5, family: t.warmth + t.piety * 0.4, saint: t.warmth + t.honesty * 0.5, prophet: t.piety + t.curiosity * 0.5, selfmade: t.ambition + t.nerve * 0.5 };
  const open = new Set((st.roadIds ?? Object.keys(score)));
  return Object.entries(score).filter(([k]) => open.has(k)).sort((x, y) => y[1] - x[1])[0]?.[0] ?? null;
}

export const AMBITION_TEXT = {
  arcStep: (b, arc, step, done) => done ? `${b.name.toUpperCase()} WALKS ${arc.name.toUpperCase()} TO THE END.` : `${b.name}, ${arc.name}: ${arc.steps[step - 1].text.toLowerCase()} (${step}/5).`,
};
