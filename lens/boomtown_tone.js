// Tone: how dark Boomtown is allowed to get. One switch, applied over the lens after it's assembled.
// J (2026-11-30): keep it gentle. With crime off: no grifts or fistfights, no raids, smuggling or arrests,
// no blackmail; Cunning becomes Wits (games, deals, reading people) and the Kingpin's Road becomes the Family Road.
export const TONE = { crime: false };

const CUT_DRAMAS = ['raid', 'shipment'];
const CUT_QUESTS = ['grift', 'brawl'];
const CUT_MOMENTS = ['crate_job', 'secret'];
const CUT_OPTIONS = { stranger: ['fleece'], collector: ['glare'], shove: ['fight'], wallet: ['keep'] };
const WITS_PERKS = {
  pickpocket: { name: 'Card Sharp', desc: 'Tips and deals pay more; you take a cut', mods: { tipMult: 0.25, cut: 0.25 } },
  grifter: { name: 'Poker Face', desc: 'Nobody can read you, and they believe what you say', mods: { persuade: 0.2, stealth: 0.15 } },
  fixer: { name: 'Fixer', desc: 'You know who to ask; people let you run things', mods: { persuade: 0.2, boss: 0.5 } },
  smuggler: { name: 'Trader', desc: '+15% wages and a cut of every deal', mods: { wage: 0.15, cut: 0.3 } },
  kingpin: { name: 'Mastermind', desc: 'Plans that work; the shop and the ballot lean your way', mods: { boss: 1.5, persuade: 0.3, campaign: 0.5 } },
  phantom: { name: 'Unreadable', desc: 'You see everyone; nobody sees you', mods: { stealth: 0.45, insight: 0.3 } },
};

export function applyTone(lens, tone = TONE) {
  lens.tone = { ...tone };
  if (tone.crime) return lens;
  lens.blockedActs = ['swindle', 'fight'];
  lens.dramas = lens.dramas.filter((d) => !CUT_DRAMAS.includes(d.id));
  lens.quests = lens.quests.filter((q) => !CUT_QUESTS.includes(q.kind));
  // a rival can only be settled by making peace now
  lens.quests = lens.quests.map((q) => q.kind !== 'rival' ? q : { ...q, make: (st, api, b) => { const m = q.make(st, api, b); if (m) m.text = m.text.replace(': make peace or win a fight', '').replace('Settle things with', 'Make peace with'); return m; } });
  lens.moments = lens.moments.filter((m) => !CUT_MOMENTS.includes(m.kind)).map((m) => {
    const cut = CUT_OPTIONS[m.kind];
    if (m.kind === 'wallet') {
      // the honest alternative to returning it yourself
      return { ...m,
        make: (st, api, b) => { const made = m.make(st, api, b); if (made) made.options = [...made.options.filter((o) => !cut.includes(o.id)), { id: 'desk', label: 'Leave it at the precinct desk' }]; return made; },
        resolve: (st, api, b, mo, opt, ok) => opt === 'desk' ? { text: `${b.name} leaves the wallet at the Third Precinct desk. Somebody will sort it out.`, xp: { kindness: 8, faith: 4 } } : m.resolve(st, api, b, mo, opt, ok) };
    }
    if (!cut) return m;
    return { ...m, make: (st, api, b) => { const made = m.make(st, api, b); if (made) made.options = made.options.filter((o) => !cut.includes(o.id)); return made; } };
  });
  const wits = lens.skills.find((s) => s.id === 'cunning');
  if (wits) {
    wits.name = 'Wits'; wits.icon = '◆'; wits.blurb = 'Reading people, games of chance, angles that hurt nobody.';
    wits.seed = { curiosity: 0.6, ambition: 0.4 };
    for (const t of wits.perks) for (const o of t.options) if (WITS_PERKS[o.id]) Object.assign(o, WITS_PERKS[o.id]);
  }
  for (const s of lens.skills) for (const t of s.perks) for (const o of t.options) {
    delete o.mods['w:swindle']; delete o.mods['w:fight']; delete o.mods.bribe; delete o.mods.smuggle; delete o.mods.take;
  }
  const enforcer = lens.skills.find((s) => s.id === 'grit')?.perks.flatMap((t) => t.options).find((o) => o.id === 'enforcer');
  if (enforcer) Object.assign(enforcer, { name: 'Steady', desc: 'Nothing rattles you; bad days hurt less', mods: { stoic: 0.35, resistHand: 0.1 } });
  const brawler = lens.skills.find((s) => s.id === 'grit')?.perks.flatMap((t) => t.options).find((o) => o.id === 'brawler');
  if (brawler) Object.assign(brawler, { name: 'Tough', desc: 'Hard work and hard luck slide off you', mods: { stoic: 0.2, wage: 0.1 } });
  const iron = lens.skills.find((s) => s.id === 'grit')?.perks.flatMap((t) => t.options).find((o) => o.id === 'iron');
  if (iron) Object.assign(iron, { name: 'Iron Will', desc: 'Nothing shakes you, and people follow that', mods: { stoic: 0.5, standing: 1.5 } });
  const mw = lens.milestones?.find((m) => m.id === 'master_cunning');
  if (mw) Object.assign(mw, { name: 'Master of Wits', desc: 'Raise someone you ran to Wits 8' });
  // the Kingpin's Road becomes the Family Road
  const i = lens.ambitions.findIndex((a) => a.id === 'kingpin');
  if (i >= 0) lens.ambitions[i] = FAMILY_ROAD;
  return lens;
}

const friends = (st, api, b) => api.bondsOf(st, b.id).filter((x) => x.friends).length;
export const FAMILY_ROAD = { id: 'family', name: 'The Family Road', blurb: 'Love, a home, and someone to carry your name.', steps: [
  { text: 'Have 3 real friends', test: (st, api, b) => friends(st, api, b) >= 3, reward: { xp: { kindness: 40 } } },
  { text: 'Fall in love', test: (st, api, b) => api.bondsOf(st, b.id).some((x) => x.couple), reward: { xp: { charisma: 50 } } },
  { text: 'Reach Kindness 5', test: (st, api, b) => api.skillLevel(b, 'kindness') >= 5, reward: { xp: { kindness: 60 }, cash: 20 } },
  { text: 'Have a child', test: (st, api, b) => (b.children?.length ?? 0) >= 1, reward: { xp: { kindness: 80, craft: 40 } } },
  { text: 'Raise two children', test: (st, api, b) => (b.children?.length ?? 0) >= 2, reward: { xp: { kindness: 200, charisma: 80 }, cash: 50 } } ] };
