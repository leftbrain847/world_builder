// Boomtown's skill trees, XP sources, things to do when you take someone over, quests and milestones.
// Pure data plus small functions over the world; outcomes still come from the mold.
import { TICKS_PER_DAY, xpForLevel } from '../engine/mold.js';

// fit: which temperaments lean toward a perk when the city picks for itself (negative = the opposite of the trait)
export const SKILLS = [
  { id: 'charisma', name: 'Charisma', icon: '✦', blurb: 'Making people like you, and making them listen.', seed: { warmth: 0.5, ambition: 0.5 }, perks: [
    { level: 3, options: [
      { id: 'silver_tongue', name: 'Silver Tongue', desc: 'Trust grows 50% faster when you talk', mods: { trustGain: 0.5, 'w:chat': 1 }, fit: { warmth: 1 } },
      { id: 'crowd_pleaser', name: 'Crowd Pleaser', desc: 'You run into more people, and strangers start out warm', mods: { social: 0.5, firstTrust: 0.15 }, fit: { ambition: 1 } } ] },
    { level: 6, options: [
      { id: 'campaigner', name: 'Campaigner', desc: 'Votes lean your way; your standing rises', mods: { campaign: 1.5, standing: 1 }, fit: { ambition: 1 } },
      { id: 'heartbreaker', name: 'Heartbreaker', desc: 'Romance comes 60% faster and easier', mods: { charm: 0.6, 'w:court': 1 }, fit: { warmth: 1 } } ] },
    { level: 9, options: [
      { id: 'kingmaker', name: 'Kingmaker', desc: 'Huge pull in elections and at work', mods: { campaign: 2.5, boss: 1.5, standing: 2 }, fit: { ambition: 1 } },
      { id: 'legend', name: 'Local Legend', desc: 'Everyone feels they know you; your word carries', mods: { firstTrust: 0.35, persuade: 0.3, trustGain: 0.5 }, fit: { warmth: 1 } } ] } ] },
  { id: 'kindness', name: 'Kindness', icon: '♥', blurb: 'Lending, forgiving, mending what broke.', seed: { warmth: 1, honesty: 0.3 }, perks: [
    { level: 3, options: [
      { id: 'soft_touch', name: 'Soft Touch', desc: 'You forgive debts nobody can pay; they never forget it', mods: { forgive: 1, 'w:loan': 1 }, fit: { warmth: 1 } },
      { id: 'peacemaker', name: 'Peacemaker', desc: 'Arguments sometimes turn into making up', mods: { reconcile: 0.35, 'w:argue': -0.3 }, fit: { piety: 1 } } ] },
    { level: 6, options: [
      { id: 'patron', name: 'Patron', desc: 'Your generosity raises your standing; tips pay 50% more', mods: { standing: 1.5, tipMult: 0.5 }, fit: { ambition: 1 } },
      { id: 'mender', name: 'Mender', desc: 'Much better at healing feuds; hurts sting less', mods: { reconcile: 0.6, stoic: 0.2 }, fit: { warmth: 1 } } ] },
    { level: 9, options: [
      { id: 'saint', name: 'Saint of the Ward', desc: 'The whole city leans on you', mods: { standing: 3, trustGain: 0.6, campaign: 1 }, fit: { piety: 1 } },
      { id: 'guardian', name: 'Guardian', desc: 'You stop fights and win the ones you can\'t stop', mods: { fight: 0.15, 'w:fight': -0.5, reconcile: 0.4 }, fit: { nerve: 1 } } ] } ] },
  { id: 'curiosity', name: 'Curiosity', icon: '◉', blurb: 'Noticing, asking, finding out what people hide.', seed: { curiosity: 1 }, perks: [
    { level: 3, options: [
      { id: 'eavesdropper', name: 'Eavesdropper', desc: 'You overhear gossip in the room', mods: { eavesdrop: 0.5 }, fit: { honesty: -1 } },
      { id: 'detective', name: 'Detective', desc: 'Harder to rob; better at digging', mods: { catch: 0.3, insight: 0.2 }, fit: { honesty: 1 } } ] },
    { level: 6, options: [
      { id: 'seer', name: 'Seer', desc: 'Strange things register twice as hard. You wake faster', mods: { perceive: 1, insight: 0.3 }, fit: { piety: 1 } },
      { id: 'newshound', name: 'Newshound', desc: 'People believe what you tell them', mods: { persuade: 0.25, 'w:gossip': 1 }, fit: { ambition: 1 } } ] },
    { level: 9, options: [
      { id: 'oracle', name: 'Oracle', desc: 'You feel the hand. You hear everything', mods: { perceive: 2, insight: 0.5, eavesdrop: 0.8 }, fit: { piety: 1 } },
      { id: 'spymaster', name: 'Spymaster', desc: 'Nobody robs you, nobody sees you', mods: { catch: 0.5, stealth: 0.2, insight: 0.5 }, fit: { honesty: -1 } } ] } ] },
  { id: 'grit', name: 'Grit', icon: '▲', blurb: 'Taking a punch, giving one back, not breaking.', seed: { nerve: 1 }, perks: [
    { level: 3, options: [
      { id: 'brawler', name: 'Brawler', desc: '+15% to win fights', mods: { fight: 0.15 }, fit: { warmth: -1 } },
      { id: 'stoic', name: 'Stoic', desc: 'Bad days hurt 40% less', mods: { stoic: 0.4 }, fit: { piety: 1 } } ] },
    { level: 6, options: [
      { id: 'enforcer', name: 'Enforcer', desc: 'Hit harder and pick more fights', mods: { fight: 0.25, 'w:fight': 0.5 }, fit: { honesty: -1 } },
      { id: 'survivor', name: 'Survivor', desc: 'Shrug off hurt; sometimes shrug off the hand too', mods: { stoic: 0.5, resistHand: 0.2 }, fit: { curiosity: 1 } } ] },
    { level: 9, options: [
      { id: 'iron', name: 'Iron', desc: 'Almost never loses a fight', mods: { fight: 0.35, stoic: 0.5 }, fit: { warmth: -1 } },
      { id: 'unmovable', name: 'Unmovable', desc: 'The hand slides off them more often than not', mods: { resistHand: 0.6, stoic: 0.3 }, fit: { curiosity: 1 } } ] } ] },
  { id: 'cunning', name: 'Cunning', icon: '◆', blurb: 'Angles, grifts, quiet money.', seed: { honesty: -1 }, perks: [
    { level: 3, options: [
      { id: 'pickpocket', name: 'Light Fingers', desc: 'Take 50% more and get caught less', mods: { take: 0.5, stealth: 0.1, 'w:swindle': 0.6 }, fit: { ambition: 1 } },
      { id: 'grifter', name: 'Grifter', desc: 'Your lies stick and your hands go unseen', mods: { persuade: 0.2, stealth: 0.15 }, fit: { warmth: 1 } } ] },
    { level: 6, options: [
      { id: 'fixer', name: 'Fixer', desc: 'Cops take your money instead of your liberty', mods: { bribe: 1, stealth: 0.2 }, fit: { ambition: 1 } },
      { id: 'smuggler', name: 'Smuggler', desc: 'You carry crates nobody else dares; they sell for more', mods: { smuggle: 1, sell: 0.5 }, fit: { nerve: 1 } } ] },
    { level: 9, options: [
      { id: 'kingpin', name: 'Kingpin', desc: 'The back room runs through you', mods: { sell: 1, boss: 1.5, take: 0.5 }, fit: { ambition: 1 } },
      { id: 'phantom', name: 'Phantom', desc: 'Nearly impossible to catch', mods: { stealth: 0.45, catch: 0.2 }, fit: { curiosity: 1 } } ] } ] },
  { id: 'hustle', name: 'Hustle', icon: '¢', blurb: 'Tips, deals, getting ahead.', seed: { ambition: 1 }, perks: [
    { level: 3, options: [
      { id: 'saver', name: 'Saver', desc: '+20% wages', mods: { wage: 0.2 }, fit: { honesty: 1 } },
      { id: 'tipster', name: 'Tipster', desc: 'Your tips pay 50% more and you take a cut', mods: { tipMult: 0.5, cut: 0.25 }, fit: { honesty: -1 } } ] },
    { level: 6, options: [
      { id: 'dealmaker', name: 'Dealmaker', desc: 'Bigger cut, more deals, more standing', mods: { cut: 0.5, 'w:tip': 1, standing: 0.5 }, fit: { warmth: 1 } },
      { id: 'climber', name: 'Climber', desc: 'Promoted faster; +15% wages', mods: { boss: 1, wage: 0.15 }, fit: { ambition: 1 } } ] },
    { level: 9, options: [
      { id: 'tycoon', name: 'Tycoon', desc: '+60% wages and the run of the shop', mods: { wage: 0.6, boss: 1.5, standing: 1 }, fit: { ambition: 1 } },
      { id: 'high_roller', name: 'High Roller', desc: 'Every tip doubles and you keep 60%', mods: { tipMult: 1, cut: 0.6 }, fit: { nerve: 1 } } ] } ] },
  { id: 'faith', name: 'Faith', icon: '☩', blurb: 'Believing, and bringing others to believe.', seed: { piety: 1 }, perks: [
    { level: 3, options: [
      { id: 'devout', name: 'Devout', desc: 'You sense signs; hard days weigh less', mods: { perceive: 0.3, stoic: 0.2 }, fit: { piety: 1 } },
      { id: 'evangelist', name: 'Evangelist', desc: 'Better at bringing people in', mods: { recruit: 0.2, 'w:recruit': 1 }, fit: { ambition: 1 } } ] },
    { level: 6, options: [
      { id: 'shepherd', name: 'Shepherd', desc: 'Converts come easier; you\'re looked up to', mods: { recruit: 0.3, standing: 1 }, fit: { warmth: 1 } },
      { id: 'mystic', name: 'Mystic', desc: 'You feel every touch of the hand', mods: { perceive: 0.8 }, fit: { curiosity: 1 } } ] },
    { level: 9, options: [
      { id: 'prophet', name: 'Prophet', desc: 'People follow you, and vote like it', mods: { recruit: 0.45, campaign: 1, persuade: 0.3 }, fit: { ambition: 1 } },
      { id: 'saintly', name: 'Serene', desc: 'Nothing shakes you, not even the hand', mods: { stoic: 0.6, resistHand: 0.3 }, fit: { piety: 1 } } ] } ] },
  { id: 'craft', name: 'Craft', icon: '⚒', blurb: 'Good work, steady hands, learning fast.', seed: { age: 1, nerve: 0.3 }, perks: [
    { level: 3, options: [
      { id: 'hard_worker', name: 'Hard Worker', desc: '+25% wages', mods: { wage: 0.25 }, fit: { honesty: 1 } },
      { id: 'quick_study', name: 'Quick Study', desc: '+20% XP in every skill', mods: { xp: 0.2 }, fit: { curiosity: 1 } } ] },
    { level: 6, options: [
      { id: 'foreman', name: 'Foreman', desc: 'You end up running the floor', mods: { boss: 1.2, wage: 0.1 }, fit: { ambition: 1 } },
      { id: 'journeyman', name: 'Journeyman', desc: '+25% XP in every skill', mods: { xp: 0.25 }, fit: { curiosity: 1 } } ] },
    { level: 9, options: [
      { id: 'master', name: 'Master', desc: '+50% wages; the shop answers to you', mods: { wage: 0.5, boss: 1 }, fit: { nerve: 1 } },
      { id: 'polymath', name: 'Polymath', desc: '+50% XP in every skill', mods: { xp: 0.5 }, fit: { curiosity: 1 } } ] } ] },
];

export const PERK_INDEX = Object.fromEntries(SKILLS.flatMap((s) => s.perks.flatMap((t) => t.options.map((o) => [o.id, { ...o, skill: s.id, level: t.level }]))));

// XP each side of an encounter earns (failure teaches the actor half)
export const XP_TABLE = {
  chat: { a: { charisma: 2, kindness: 1 }, b: { charisma: 1 } },
  gossip: { a: { charisma: 2, curiosity: 1 }, b: { curiosity: 1 } },
  argue: { a: { grit: 2 }, b: { grit: 1 } },
  reconcile: { a: { kindness: 6, charisma: 1 }, b: { kindness: 2 } },
  loan: { a: { kindness: 5, hustle: 1 } },
  collect: { a: { hustle: 4 } },
  tip: { a: { hustle: 4, charisma: 1 }, b: { hustle: 1 } },
  swindle: { a: { cunning: 6 }, b: { curiosity: 1 } },
  court: { a: { charisma: 5 }, b: { charisma: 1, kindness: 1 } },
  recruit: { a: { faith: 5, charisma: 2 }, b: { faith: 1 } },
  investigate: { a: { curiosity: 6 } },
};

const PLACE_XP = { church: { faith: 0.08 }, jazz: { charisma: 0.05 }, market: { hustle: 0.05 }, park: { curiosity: 0.05 }, backroom: { cunning: 0.05 }, clarion: { curiosity: 0.03 } };

export function placeXp(st, b, p, hour) {
  const out = {};
  if (p.id === b.work) out.craft = 0.12;
  const px = PLACE_XP[p.key];
  if (px) for (const k in px) out[k] = (out[k] ?? 0) + px[k];
  return out;
}

export function dailyXp(st, b) {
  const out = {};
  if (b.cash < 3) out.grit = 2; // hard times harden you
  if (b.movement) out.faith = 2;
  return out;
}

// things the possessed can do alone, depending on where they stand
export const SOLO = [
  { id: 'overtime', name: 'Work a double', where: (p) => p.props.includes('work'), xp: { craft: 7, grit: 1 }, run(st, api, a, p) {
    if (p.id !== a.work) return { ok: false, text: `${a.name} asks the ${p.name} for a shift. "We don't know you."`, short: 'Not your shop' };
    const pay = 3 + Math.floor(api.skillLevel(a, 'craft') / 2);
    a.cash += pay; a.needs.rest = Math.min(1, a.needs.rest + 0.12); p.till = (p.till ?? 0) + 2;
    return { text: `${a.name} works a double at the ${p.name}. $${pay} and sore hands.`, short: `+$${pay}` };
  }, text: (a, p) => `${a.name} works at the ${p.name}.` },
  { id: 'pray', name: 'Pray', where: (p) => p.key === 'church', xp: { faith: 7, kindness: 1 }, run(st, api, a) {
    a.needs.rest = Math.max(0, a.needs.rest - 0.05);
    if (a.awareness >= 2 && api.chance(st, 0.3)) { a.oddities += 0.5; return { text: `${a.name} prays and, for a second, feels someone listening back.`, short: 'Someone listens', weight: 1.2 }; }
    return { text: `${a.name} kneels in a back pew at St. Brigid's.`, short: 'Peace' };
  }, text: () => '' },
  { id: 'read', name: 'Read the papers', where: (p) => p.key === 'clarion' || p.key === 'diner', xp: { curiosity: 6 }, run(st, api, a) {
    const holders = st.beings.filter((o) => !o.gone && o !== a && Object.keys(o.beliefs).length);
    const o = holders.length ? holders[Math.floor(api.rand(st) * holders.length)] : null;
    const top = o && Object.entries(o.beliefs).sort((x, y) => y[1].strength - x[1].strength)[0];
    if (top) api.believe(st, a, top[0], top[1].claim, 0.25, o.id);
    return { text: `${a.name} reads every column of the Clarion twice.`, short: top ? 'Picked up a rumor' : 'Nothing new' };
  }, text: () => '' },
  { id: 'haggle', name: 'Work the stalls', where: (p) => p.key === 'market', xp: { hustle: 6 }, run(st, api, a) {
    const r = Math.floor(api.rand(st) * 7) - 1 + Math.floor(api.skillLevel(a, 'hustle') / 3);
    a.cash = Math.max(0, a.cash + r);
    return { text: r > 0 ? `${a.name} buys low and sells high at Market Hall. $${r} ahead.` : `${a.name} gets the worse end of a deal at Market Hall.`, short: r > 0 ? `+$${r}` : r < 0 ? `-$${-r}` : 'Broke even', ok: r >= 0 };
  }, text: () => '' },
  { id: 'train', name: 'Shadowbox', where: (p) => p.key === 'park' || p.key === 'railyard', xp: { grit: 7 }, run(st, api, a) {
    a.needs.rest = Math.min(1, a.needs.rest + 0.1);
    return { text: `${a.name} throws punches at nothing by the river until the sweat comes.`, short: 'Harder' };
  }, text: () => '' },
  { id: 'mingle', name: 'Work the room', where: (p) => p.key === 'jazz' || p.key === 'backroom' || p.key === 'diner', xp: { charisma: 6 }, run(st, api, a, p) {
    a.needs.social = Math.max(0, a.needs.social - 0.4);
    for (const o of api.present(st, p.id)) if (o !== a) { const bd = api.bond(st, a.id, o.id); bd.met = Math.max(1, bd.met); bd.trust = Math.min(1, bd.trust + 0.03); }
    return { text: `${a.name} works the room at the ${p.name}, a hand on every shoulder.`, short: 'Everyone knows you' };
  }, text: () => '' },
  { id: 'numbers', name: 'Run numbers', where: (p) => p.key === 'backroom', xp: { cunning: 7 }, run(st, api, a) {
    const r = Math.floor(api.rand(st) * 10) - 3 + Math.floor(api.skillLevel(a, 'cunning') / 2);
    a.cash = Math.max(0, a.cash + r);
    return { text: `${a.name} runs numbers out of the back room. ${r >= 0 ? `$${r} up.` : `$${-r} down.`}`, short: r >= 0 ? `+$${r}` : `-$${-r}`, ok: r >= 0 };
  }, text: () => '' },
  { id: 'eat', name: 'Eat ($1)', where: (p) => p.props.includes('food'), xp: {}, run(st, api, a) {
    if (a.cash < 1) return { ok: false, text: `${a.name} counts pennies and leaves hungry.`, short: 'No money' };
    a.cash -= 1; a.needs.hunger = 0;
    return { text: `${a.name} cleans a plate of hash and eggs.`, short: 'Full', weight: 0.2 };
  }, text: () => '' },
  { id: 'sleep', name: 'Sleep', where: (p) => p.props.includes('home'), xp: { grit: 1 }, run(st, api, a) {
    a.needs.rest = 0;
    return { text: `${a.name} sleeps like the dead.`, short: 'Rested', weight: 0.2 };
  }, text: () => '' },
];

// quests for whoever you've taken over; generated from their situation, never scripted
const tally = (b, k) => b.tally?.[k] ?? 0;
const friendsOf = (st, api, b) => api.bondsOf(st, b.id).filter((x) => x.friends).length;
const metOf = (st, api, b) => api.bondsOf(st, b.id).filter((x) => x.met > 0).length;
const NAMES = Object.fromEntries(SKILLS.map((s) => [s.id, s.name]));

export const QUESTS = [
  { kind: 'befriend', cooldown: TICKS_PER_DAY, weight: () => 1.2, make: (st, api, b) => ({ text: 'Make 2 new friends', goal: 2, base: friendsOf(st, api, b), reward: { xp: { charisma: 30, kindness: 10 } }, days: 3, memory: 'Made new friends' }), progress: (st, api, b, q) => friendsOf(st, api, b) - q.base },
  { kind: 'meet', cooldown: TICKS_PER_DAY / 2, weight: () => 1.4, make: (st, api, b) => ({ text: 'Meet 4 people you\'ve never spoken to', goal: 4, base: metOf(st, api, b), reward: { xp: { charisma: 15, curiosity: 15 } }, days: 2 }), progress: (st, api, b, q) => metOf(st, api, b) - q.base },
  { kind: 'level', cooldown: 0, weight: () => 1.5, make(st, api, b) {
    const ids = Object.keys(b.skills).filter((k) => b.skills[k].level < 10);
    if (!ids.length) return null;
    ids.sort((x, y) => b.skills[x].level - b.skills[y].level || (x < y ? -1 : 1));
    const k = ids[Math.floor(api.rand(st) * Math.min(4, ids.length))];
    const need = Math.max(1, Math.ceil(xpForLevel(st, b.skills[k].level + 1) - b.skills[k].xp));
    return { text: `Raise ${NAMES[k]} to ${b.skills[k].level + 1}`, skill: k, target: b.skills[k].level + 1, goal: need, base: b.skills[k].xp, reward: { xp: { [k]: 10 }, cash: 5 }, days: 3, unit: 'xp' };
  }, progress: (st, api, b, q) => (b.skills[q.skill].level >= q.target ? q.goal : Math.floor(b.skills[q.skill].xp - q.base)) },
  { kind: 'earn', cooldown: TICKS_PER_DAY, weight: () => 1, make: (st, api, b) => { const g = Math.ceil((b.cash + 25) / 5) * 5; return { text: `Have $${g} in your pocket`, goal: g, reward: { xp: { hustle: 35 } }, days: 4 }; }, progress: (st, api, b) => b.cash },
  { kind: 'debt', cooldown: TICKS_PER_DAY, weight: (st, api, b) => (Object.keys(b.owes).length ? 3 : 0), make: (st, api, b) => (Object.keys(b.owes).length ? { text: 'Pay back everyone you owe', goal: 1, reward: { xp: { kindness: 25, grit: 10 } }, days: 4 } : null), progress: (st, api, b) => (Object.keys(b.owes).length ? 0 : 1) },
  { kind: 'visit', cooldown: TICKS_PER_DAY, weight: () => 0.8, make: (st, api, b) => ({ text: 'Set foot in 3 places you\'ve never been', goal: 3, base: Object.keys(b.visited ?? {}).length, reward: { xp: { curiosity: 30 } }, days: 2 }), progress: (st, api, b, q) => Object.keys(b.visited ?? {}).length - q.base },
  { kind: 'dig', cooldown: TICKS_PER_DAY, weight: () => 0.9, make: (st, api, b) => ({ text: 'Dig into 3 people\'s secrets', goal: 3, base: Object.keys(b.known ?? {}).length, reward: { xp: { curiosity: 35 } }, days: 3 }), progress: (st, api, b, q) => Object.keys(b.known ?? {}).length - q.base },
  { kind: 'grift', cooldown: TICKS_PER_DAY, weight: (st, api, b) => 0.4 + (1 - b.traits.honesty), make: (st, api, b) => ({ text: 'Pull 3 clean grifts', goal: 3, base: tally(b, 'swindle'), reward: { xp: { cunning: 40 }, cash: 10 }, days: 3 }), progress: (st, api, b, q) => tally(b, 'swindle') - q.base },
  { kind: 'brawl', cooldown: TICKS_PER_DAY, weight: (st, api, b) => 0.3 + b.traits.nerve * 0.7, make: (st, api, b) => ({ text: 'Win 2 fights', goal: 2, base: tally(b, 'fight'), reward: { xp: { grit: 45 } }, days: 4 }), progress: (st, api, b, q) => tally(b, 'fight') - q.base },
  { kind: 'lend', cooldown: TICKS_PER_DAY, weight: (st, api, b) => (b.cash > 15 ? 1 : 0.1), make: (st, api, b) => ({ text: 'Lend money to 2 people', goal: 2, base: tally(b, 'loan'), reward: { xp: { kindness: 35 } }, days: 3 }), progress: (st, api, b, q) => tally(b, 'loan') - q.base },
  { kind: 'spread', cooldown: TICKS_PER_DAY, weight: () => 0.8, make: (st, api, b) => ({ text: 'Spread what you believe to 4 people', goal: 4, base: tally(b, 'gossip'), reward: { xp: { charisma: 20, curiosity: 15 } }, days: 2 }), progress: (st, api, b, q) => tally(b, 'gossip') - q.base },
  { kind: 'rival', hard: true, cooldown: TICKS_PER_DAY * 2, weight: (st, api, b) => (rivalOf(st, api, b) ? 2 : 0), make(st, api, b) {
    const r = rivalOf(st, api, b);
    if (!r) return null;
    return { text: `Settle things with ${r.name}: make peace or win a fight`, goal: 1, rival: r.id, base: tally(b, 'fight'), reward: { xp: { grit: 30, kindness: 30 } }, days: 5 };
  }, progress(st, api, b, q) {
    const bd = api.peekBond(st, b.id, q.rival);
    const beat = st.events.some((e) => e.type === 'fight' && e.t >= q.t && e.who[0] === b.id && e.who[1] === q.rival);
    return beat || (bd && bd.grudge < 0.15) ? 1 : 0;
  } },
  { kind: 'romance', hard: true, cooldown: TICKS_PER_DAY * 2, weight: (st, api, b) => (!api.bondsOf(st, b.id).some((x) => x.couple && !api.beingById(st, x.other)?.gone) && api.bondsOf(st, b.id).some((x) => x.met > 0 && api.canCouple(st, b, api.beingById(st, x.other))) ? 0.9 : 0), make: () => ({ text: 'Fall in love with someone', goal: 1, reward: { xp: { charisma: 50, kindness: 25 } }, days: 6 }), progress: (st, api, b) => (api.bondsOf(st, b.id).some((x) => x.couple && !api.beingById(st, x.other)?.gone) ? 1 : 0) },
  { kind: 'boss', hard: true, cooldown: TICKS_PER_DAY * 2, weight: (st, api, b) => (b.work && api.placeById(st, b.work)?.boss !== b.id ? 0.8 : 0), make: (st, api, b) => ({ text: `Run the ${api.placeById(st, b.work).name}`, goal: 1, reward: { xp: { hustle: 50, craft: 30 } }, days: 5 }), progress: (st, api, b) => (api.placeById(st, b.work)?.boss === b.id ? 1 : 0) },
  { kind: 'mayor', hard: true, cooldown: TICKS_PER_DAY * 3, weight: (st, api, b) => (b.age >= 25 && st.roles.mayor !== b.id ? 0.5 : 0), make: () => ({ text: 'Become mayor', goal: 1, reward: { xp: { charisma: 120, hustle: 40 }, cash: 50 }, days: 8 }), progress: (st, api, b) => (st.roles.mayor === b.id ? 1 : 0) },
  { kind: 'convert', cooldown: TICKS_PER_DAY * 2, weight: (st, api, b) => (b.movement ? 1.5 : 0), make: (st, api, b) => ({ text: 'Bring 2 people into your movement', goal: 2, base: tally(b, 'recruit'), reward: { xp: { faith: 45, charisma: 15 } }, days: 4 }), progress: (st, api, b, q) => tally(b, 'recruit') - q.base },
  { kind: 'wake', hard: true, cooldown: TICKS_PER_DAY * 4, weight: (st, api, b) => (b.awareness < 3 ? 0.35 : 0), make: (st, api, b) => ({ text: 'Make them notice you (reach Noticing)', goal: 3, reward: { xp: { curiosity: 60, faith: 40 } }, days: 10 }), progress: (st, api, b) => b.awareness },
  { kind: 'partner', hard: true, cooldown: TICKS_PER_DAY * 4, weight: (st, api, b) => (b.awareness === 3 ? 0.6 : 0), make: () => ({ text: 'Win them over (reach Partnering)', goal: 1, reward: { xp: { kindness: 60, faith: 40 } }, days: 10 }), progress: (st, api, b) => (b.fork === 'partner' ? 1 : 0) },
];

function rivalOf(st, api, b) {
  const worst = api.bondsOf(st, b.id).filter((x) => x.grudge >= 0.45).sort((x, y) => y.grudge - x.grudge || x.other - y.other)[0];
  const r = worst && api.beingById(st, worst.other);
  return r && !r.gone ? r : null;
}

const everPossessed = (st) => st.beings.filter((b) => b.possessedTimes);
export const MILESTONES = [
  { id: 'first_hand', name: 'First Touch', desc: 'Take someone over', test: (st) => everPossessed(st).length > 0 },
  { id: 'first_level', name: 'Coach', desc: 'Level up someone you\'re running', test: (st) => (st.meta.handLevelUps ?? 0) >= 1 },
  { id: 'ten_levels', name: 'Trainer', desc: '10 level-ups under your hand', test: (st) => (st.meta.handLevelUps ?? 0) >= 10 },
  { id: 'first_quest', name: 'Errand', desc: 'Finish a goal', test: (st) => (st.meta.questsDone ?? 0) >= 1 },
  { id: 'ten_quests', name: 'Fixer', desc: 'Finish 10 goals', test: (st) => (st.meta.questsDone ?? 0) >= 10 },
  { id: 'level_six', name: 'Making Something of Them', desc: 'Get someone you ran to 6 in any skill', test: (st) => everPossessed(st).some((b) => Object.values(b.skills).some((s) => s.level >= 6)) },
  { id: 'level_ten', name: 'Masterwork', desc: 'Get someone you ran to 10 in any skill', test: (st) => everPossessed(st).some((b) => Object.values(b.skills).some((s) => s.level >= 10)) },
  { id: 'mayor', name: 'Kingmaker', desc: 'Someone you ran becomes mayor', test: (st) => everPossessed(st).some((b) => st.roles.mayor === b.id) },
  { id: 'boss', name: 'Promotion', desc: 'Someone you ran runs their shop', test: (st) => everPossessed(st).some((b) => st.places.some((p) => p.boss === b.id)) },
  { id: 'love', name: 'Matchmaker', desc: 'Someone you ran falls in love', test: (st) => everPossessed(st).some((b) => Object.entries(st.bonds).some(([k, v]) => v.couple && k.split('|').map(Number).includes(b.id))) },
  { id: 'prophet', name: 'Prophet', desc: 'Someone you ran leads a movement', test: (st) => everPossessed(st).some((b) => st.movements.some((m) => !m.dissolved && m.leader === b.id)) },
  { id: 'awake', name: 'They Know', desc: 'Someone in the city becomes your partner', test: (st) => st.beings.some((b) => b.fork === 'partner') },
  { id: 'wary', name: 'Once Bitten', desc: 'Someone in the city turns wary of you', test: (st) => st.beings.some((b) => b.fork === 'wary') },
  { id: 'mended', name: 'Second Chance', desc: 'Win back someone who was wary of you', test: (st) => (st.meta.mended ?? 0) >= 1 },
  ...SKILLS.map((sk) => ({ id: 'master_' + sk.id, name: `Master of ${sk.name}`, desc: `Raise someone you ran to ${sk.name} 8`, test: (st) => everPossessed(st).some((b) => b.skills[sk.id].level >= 8) })),
  { id: 'arc_step', name: 'First Step', desc: 'Finish a step on any road', test: (st) => (st.meta.arcSteps ?? 0) >= 1 },
  { id: 'arc_done', name: 'The Whole Road', desc: 'Walk a road to the end', test: (st) => Object.keys(st.meta.arcsDone ?? {}).length >= 1 },
  { id: 'arcs_three', name: 'Three Lives Lived', desc: 'Finish three different roads', test: (st) => Object.keys(st.meta.arcsDone ?? {}).length >= 3 },
  { id: 'dynasty', name: 'Dynasty', desc: 'Run the child of someone you ran', test: (st) => st.beings.some((b) => b.possessedTimes && b.parents?.some((id) => st.beings.find((x) => x.id === id)?.possessedTimes)) },
  { id: 'heir_born', name: 'An Heir', desc: 'Someone you ran has a child', test: (st) => st.beings.some((b) => b.parents?.some((id) => st.beings.find((x) => x.id === id)?.possessedTimes)) },
  { id: 'full_life', name: 'A Full Life', desc: 'Someone you ran dies of old age', test: (st) => st.beings.some((b) => b.gone && b.possessedTimes) },
  { id: 'hand5', name: 'Old Hand', desc: 'Reach Hand level 5', test: (st) => (st.meta.handLevel ?? 1) >= 5 },
  { id: 'three_lives', name: 'Many Lives', desc: 'Run three different people', test: (st) => everPossessed(st).length >= 3 },
  { id: 'legend', name: 'Legend', desc: 'Someone you ran reaches a total level of 45', test: (st) => everPossessed(st).some((b) => Object.values(b.skills).reduce((s, x) => s + x.level, 0) >= 45) },
];

// the player's own long game: Hand levels change the rules a little each time
export const HAND_LEVELS = [
  { level: 2, name: 'Steady Hand', desc: 'Streaks stay alive a little longer', effect: { comboWindow: 1 } },
  { level: 3, name: 'Good Coach', desc: '+0.25× XP for whoever you run', effect: { possessedMult: 0.25 } },
  { level: 4, name: 'Busy Hand', desc: 'One more goal open at a time', effect: { openQuests: 1 } },
  { level: 5, name: 'Rhythm', desc: 'Each streak step is worth more', effect: { comboStep: 0.03 } },
  { level: 6, name: 'Great Coach', desc: '+0.25× XP for whoever you run', effect: { possessedMult: 0.25 } },
  { level: 7, name: 'Patient Hand', desc: 'Streaks stay alive longer still', effect: { comboWindow: 1 } },
  { level: 8, name: 'Master Coach', desc: '+0.5× XP for whoever you run', effect: { possessedMult: 0.5 } },
  { level: 9, name: 'Many Threads', desc: 'One more goal open at a time', effect: { openQuests: 1 } },
  { level: 10, name: 'The Hand', desc: 'Every streak step is worth even more', effect: { comboStep: 0.05 } },
];

export const RANKS = [[0, 'Nobody'], [16, 'Regular'], [22, 'Somebody'], [28, 'Local Name'], [35, 'Big Wheel'], [43, 'Big Shot'], [52, 'Fixture'], [62, 'Legend']];
export const rankOf = (total) => RANKS.filter((r) => total >= r[0]).pop()[1];

export const SKILL_TEXT = {
  levelUp: (b, def, level) => level >= 9 ? `${b.name} is now one of the best in the city at ${def.name.toLowerCase()} (${level}).` : level >= 6 ? `${b.name} is getting a name for ${def.name.toLowerCase()} (${level}).` : `${b.name}: ${def.name} ${level}.`,
  perk: (b, def, id) => `${b.name} becomes a ${PERK_INDEX[id].name}.`,
  questDone: (b, q) => `${b.name} did it: ${q.text.toLowerCase()}.`,
  questFailed: (b, q) => `${b.name} let it slip: ${q.text.toLowerCase()}.`,
  milestone: (m) => `Trophy: ${m.name}. ${m.desc}.`,
  handLevel: (lvl, u) => `Your Hand reaches level ${lvl}${u ? `: ${u.name}. ${u.desc}.` : '.'}`,
  forgiven: ({ a, b }, amt) => `${a.name} tears up ${b.name}'s $${amt} IOU. "Forget it."`,
  rebuff: ({ a, b }) => `${b.name} smiles politely at ${a.name} and looks for the door.`,
  investigate: ({ a, b }, top) => top ? `${a.name} gets ${b.name} talking. Turns out they believe "${top[1].claim}".` : `${a.name} gets ${b.name} talking. Not much there.`,
  nosy: ({ a, b }) => `${b.name} catches ${a.name} asking one question too many.`,
  reconcile: ({ a, b }) => `${a.name} and ${b.name} shake on it. Bygones.`,
  coldShoulder: ({ a, b }) => `${a.name} offers a hand; ${b.name} leaves it hanging.`,
};
export const SKILL_HAND = {
  possess: (b) => `The hand settles on ${b.name}.`,
  release: (b) => `The hand lifts from ${b.name}. They keep everything they learned.`,
  possessedMemory: () => 'Lost a whole stretch of time. My hands did things I didn\'t choose',
  releaseMemory: () => 'Felt like myself again, but more',
};
