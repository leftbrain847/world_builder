// "You" mode: taking someone over. Skills, perk trees, quests, actions, floaters, level-up moments.
import { ACTS, actAvailable, actOdds, xpForLevel, totalLevel, TICKS_PER_DAY, peekBond, handLevelOf, handXpFor, momentOdds } from '../engine/mold.js';

export const ACT_INFO = {
  chat: { name: 'Chat', tone: 'good' }, gossip: { name: 'Spread word', tone: 'good' }, court: { name: 'Flirt', tone: 'good' },
  loan: { name: 'Lend money', tone: 'good' }, tip: { name: 'Give a tip', tone: 'good' }, collect: { name: 'Collect debt', tone: 'mid' },
  investigate: { name: 'Dig', tone: 'mid' }, recruit: { name: 'Recruit', tone: 'mid' }, reconcile: { name: 'Make peace', tone: 'good' },
  argue: { name: 'Argue', tone: 'bad' }, swindle: { name: 'Grift', tone: 'bad' }, fight: { name: 'Fight', tone: 'bad' },
};

export function makeYou(h) {
  // h: { get world, lens, nudge, esc, B, P, stamp, toast, setTab, select, linkNames, jobName, whereNow, SHORT, cfg }
  const { lens, esc } = h;
  const SK = Object.fromEntries(lens.skills.map((s) => [s.id, s]));
  let openSkill = null;
  let floaters = [];
  let lastXp = null, lastLevels = null, lastPossessed = null, lastActNudge = null;
  let modalOpen = false;
  let lastArcEvent = null;
  let bursts = [];

  const me = () => h.B(h.world.possessed);
  const nextXp = (b, id) => xpForLevel(h.world, b.skills[id].level + 1);
  const pct = (b, id) => {
    const s = b.skills[id];
    if (s.level >= h.world.tuning.skills.maxLevel) return 100;
    const lo = xpForLevel(h.world, s.level), hi = nextXp(b, id);
    return Math.max(0, Math.min(100, ((s.xp - lo) / (hi - lo)) * 100));
  };
  const rank = (b) => lens.rankOf(totalLevel(b));
  const comboMult = () => {
    const w = h.world, C = w.tuning.skills;
    const alive = w.tick - (w.meta.lastActTick ?? -1e9) <= C.comboWindow;
    return alive ? 1 + Math.min(C.comboMax, (w.meta.combo ?? 0) + 1 - 1) * C.comboStep : 1;
  };

  function skillGrid(b, interactive, mini = false) {
    return `<div class="skills ${mini ? 'mini' : ''}">${lens.skills.map((s) => {
      const k = b.skills[s.id];
      const pend = b.pending?.some((p) => p.skill === s.id);
      return `<button class="sk ${pend ? 'pend' : ''} ${openSkill === s.id ? 'open' : ''}" ${interactive ? `data-you="tree" data-skill="${s.id}"` : 'disabled'}>
        <span class="ic">${esc(s.icon)}</span><span class="nm">${esc(s.name)}</span><b class="lv">${k.level}</b>
        <span class="xpbar"><i data-css="width:${pct(b, s.id).toFixed(1)}%"></i></span></button>`;
    }).join('')}</div>`;
  }

  function handBar(w) {
    const lvl = handLevelOf(w), lo = handXpFor(w, lvl), hi = handXpFor(w, lvl + 1);
    const p = lvl >= w.tuning.hand.maxLevel ? 100 : ((w.meta.handXp ?? 0) - lo) / (hi - lo) * 100;
    const next = lens.handLevels.find((l) => l.level === lvl + 1);
    return `<div class="handbar"><span>Your Hand <b>${lvl}</b></span><span class="xpbar"><i data-css="width:${Math.max(0, Math.min(100, p)).toFixed(1)}%"></i></span><span class="muted">${next ? esc(next.name) + ' next' : 'Max'}</span></div>`;
  }
  // the closest level-up and where they stand in the city: two small reasons to do one more thing
  function nextUp(b) {
    const w = h.world;
    const close = lens.skills.filter((s) => b.skills[s.id].level < w.tuning.skills.maxLevel).map((s) => ({ s, need: Math.ceil(nextXp(b, s.id) - b.skills[s.id].xp) })).sort((x, y) => x.need - y.need)[0];
    const best = lens.skills.map((s) => s.id).sort((x, y) => b.skills[y].xp - b.skills[x].xp)[0];
    const ranked = w.beings.filter((o) => !o.gone).sort((x, y) => y.skills[best].xp - x.skills[best].xp || x.id - y.id);
    const pos = ranked.indexOf(b) + 1;
    const above = pos > 1 ? ranked[pos - 2] : null;
    return `<p class="nextup">${close ? `<b>${close.need} XP</b> to ${esc(close.s.name)} ${b.skills[close.s.id].level + 1}` : ''}${close ? ' · ' : ''}#${pos} in the city at ${esc(SK[best].name)}${above ? `, behind <a class="who" data-id="${above.id}">${esc(above.name)}</a> (${above.skills[best].level})` : ' 👑'.replace('👑', '(top)')}</p>`;
  }

  function tree(b, id, interactive) {
    const s = SK[id], k = b.skills[id];
    const chosen = new Set(b.perks.filter((p) => p.skill === id).map((p) => p.id));
    const pend = b.pending?.find((p) => p.skill === id);
    const left = k.level >= h.world.tuning.skills.maxLevel ? 'Maxed' : `${Math.ceil(nextXp(b, id) - k.xp)} XP to ${k.level + 1}`;
    return `<div class="tree"><p class="muted" data-css="margin:0 0 8px">${esc(s.blurb)} ${left}.</p>
      ${s.perks.map((t) => `<div class="tier ${k.level >= t.level ? 'reached' : ''}"><span class="tl">${t.level}</span><div class="opts">${t.options.map((o) => {
        const on = chosen.has(o.id), canPick = interactive && pend && pend.level === t.level;
        return `<button class="perk ${on ? 'on' : ''} ${canPick ? 'pick' : ''}" ${canPick ? `data-you="perk" data-skill="${id}" data-level="${t.level}" data-opt="${o.id}"` : 'disabled'}><b>${esc(o.name)}</b><span>${esc(o.desc)}</span></button>`;
      }).join('')}</div></div>`).join('')}</div>`;
  }

  function actionsFor(a, o) {
    const w = h.world;
    if (a.at == null || a.at !== o.at) return `<p class="muted">Walk to ${esc(h.whereNow(o).replace(/^at the /, 'the '))} to deal with ${esc(o.name.split(' ')[0])}.</p>`;
    const cm = comboMult();
    return `<div class="acts">${ACTS.filter((k) => actAvailable(w, a, o, k)).map((k) => {
      const odds = actOdds(w, a, o, k);
      const row = lens.xpTable[k]?.a ?? (k === 'fight' ? { grit: 6 } : {});
      const fresh = w.tick - (a.cool[k + ':' + o.id] ?? -1e9) >= w.tuning.skills.actCooldown;
      const dug = k === 'investigate' && a.known?.[o.id];
      const xp = Object.entries(row).map(([s, v]) => `${SK[s].icon}${Math.round(v * w.tuning.skills.possessedMult * cm * (fresh ? 1 : 0.1) * (dug ? 0.25 : 1) * (1 + (a.mods.xp ?? 0)))}`).join(' ');
      return `<button class="act ${ACT_INFO[k].tone} ${fresh ? '' : 'stale'}" data-you="act" data-kind="${k}" data-target="${o.id}"><b>${ACT_INFO[k].name}</b><span>${odds ? Math.round(odds.p * 100) + '% · ' : ''}${xp || '—'}</span></button>`;
    }).join('')}</div>`;
  }

  function road(b) {
    const arcs = lens.ambitions ?? [];
    if (!arcs.length) return '';
    const done = h.world.meta.arcsDone ?? {};
    if (!b.ambition) {
      return `<h3>Choose a road</h3><p class="muted" data-css="margin:0 0 6px">Five steps each, big rewards at every step. You can switch roads; progress on each is kept.</p>
        <div class="roads">${arcs.map((a) => `<button class="road" data-you="road" data-arc="${esc(a.id)}"><b>${esc(a.name)}${done[a.id] ? ' ✓' : ''}</b><span>${esc(a.blurb)}</span><i>${b.arcs?.[a.id] ?? 0}/5</i></button>`).join('')}</div>`;
    }
    const a = arcs.find((x) => x.id === b.ambition), step = b.arcs?.[a.id] ?? 0;
    const racers = h.world.beings.filter((o) => !o.gone && o !== b && o.ambition === a.id).sort((x, y) => (y.arcs?.[a.id] ?? 0) - (x.arcs?.[a.id] ?? 0) || x.id - y.id).slice(0, 4);
    return `<h3>${esc(a.name)} <span class="muted">· ${step}/5</span> <button class="linkbtn" data-you="road" data-arc="">change</button></h3>
      ${racers.length ? `<p class="muted" data-css="margin:0 0 4px">Also on this road: ${racers.map((o) => `<a class="who" data-id="${o.id}">${esc(o.name)}</a> ${o.arcs[a.id] ?? 0}/5`).join(' · ')}</p>` : ''}
      <ol class="ladder2">${a.steps.map((st, i) => `<li class="${i < step ? 'done' : i === step ? 'now' : ''}"><b>${esc(st.text)}</b><span>${Object.entries(st.reward?.xp ?? {}).map(([k, v]) => `${esc(SK[k].icon)}${v}`).join(' ')}${st.reward?.cash ? ` $${st.reward.cash}` : ''}</span></li>`).join('')}</ol>`;
  }

  function quests(b) {
    const open = (b.quests ?? []).filter((q) => !q.done && !q.failed);
    const done = (b.quests ?? []).filter((q) => q.done).slice(-3).reverse();
    const reward = (q) => [...Object.entries(q.reward?.xp ?? {}).map(([s, v]) => `${SK[s].icon}${v}`), q.reward?.cash ? `$${q.reward.cash}` : ''].filter(Boolean).join(' ');
    const left = (q) => (q.expires ? `${Math.max(0, Math.ceil((q.expires - h.world.tick) / TICKS_PER_DAY))}d left` : '');
    return `${open.map((q) => `<div class="quest"><div class="qh"><b>${esc(q.text)}</b><span class="muted">${reward(q)} · ${left(q)}</span></div><div class="xpbar big"><i data-css="width:${Math.min(100, (Math.max(0, q.progress) / q.goal) * 100).toFixed(1)}%"></i></div><span class="muted">${Math.max(0, q.progress)} / ${q.goal}${q.unit ? ' ' + q.unit : ''}</span></div>`).join('') || '<p class="muted">New goals appear in a moment.</p>'}
      ${done.length ? `<p class="muted" data-css="margin:8px 0 0">Done: ${done.map((q) => esc(q.text)).join(' · ')}</p>` : ''}`;
  }

  function render() {
    const w = h.world, b = me();
    if (!b) {
      const past = w.beings.filter((x) => x.possessedTimes).sort((x, y) => totalLevel(y) - totalLevel(x));
      return `<h2 class="disp">Take someone over</h2>
        <p>Pick anyone in the city and play as them. You choose where they go and what they do to whom. They level up twice as fast with your hand on them, and they keep everything when you let go.</p>
        <p class="muted">Left alone, everyone still grows on their own, picking perks by temperament.</p>
        <div class="tools"><button class="btn on" data-you="pick">Show me someone worth it</button></div>
        ${past.length ? `<h3>People you've run</h3>${past.map((x) => `<div class="row" data-id="${x.id}"><span class="dot" data-css="background:var(--coral)"></span><span><b>${esc(x.name)}</b><br><small>${esc(rank(x))} · total level ${totalLevel(x)}</small></span><span class="rung"></span></div>`).join('')}` : ''}`;
    }
    const here = h.P(b.at);
    const others = here ? w.beings.filter((o) => !o.gone && o !== b && o.at === b.at) : [];
    const solo = here ? lens.soloActs.filter((d) => d.where(here)) : [];
    const combo = w.tick - (w.meta.lastActTick ?? -1e9) <= w.tuning.skills.comboWindow ? w.meta.combo ?? 0 : 0;
    const rival = (b.quests ?? []).find((q) => q.kind === 'rival' && !q.done && !q.failed);
    return `<div class="youhead"><div><h2 class="disp">${esc(b.name)}</h2><p class="muted" data-css="margin:0">${esc(rank(b))} · total level ${totalLevel(b)} · $${b.cash}</p></div>
        <button class="btn" data-you="release">Let go</button></div>
      <p data-css="margin:6px 0 0"><b>${esc(h.whereNow(b)[0].toUpperCase() + h.whereNow(b).slice(1))}.</b> ${combo > 1 ? `<span class="combo">Streak ×${(1 + (combo - 1) * w.tuning.skills.comboStep).toFixed(1)}</span>` : '<span class="muted">Act quickly to build a streak.</span>'}</p>
      <div class="needs">${[['Food', b.needs.hunger], ['Sleep', b.needs.rest], ['Company', b.needs.social]].map(([k, v]) => `<span>${k}<i class="${v > 0.8 ? 'hot' : ''}" data-css="width:${Math.round(v * 100)}%"></i></span>`).join('')}</div>
      <h3>${here ? `At the ${esc(here.name)}` : 'On the street'}</h3>
      ${solo.length ? `<div class="acts">${solo.map((d) => {
        const fresh = w.tick - (b.cool['solo:' + d.id] ?? -1e9) >= w.tuning.skills.soloCooldown;
        const xp = Object.entries(d.xp).map(([s, v]) => `${SK[s].icon}${Math.round(v * w.tuning.skills.possessedMult * comboMult() * (fresh ? 1 : 0.1))}`).join(' ');
        return `<button class="act solo ${fresh ? '' : 'stale'}" data-you="solo" data-act="${d.id}"><b>${esc(d.name)}</b><span>${xp || '—'}</span></button>`;
      }).join('')}</div>` : ''}
      ${others.length ? others.sort((x, y) => (peekBond(w, b.id, y.id)?.met ?? 0) - (peekBond(w, b.id, x.id)?.met ?? 0) || x.id - y.id).slice(0, 12).map((o) => {
        const bd = peekBond(w, b.id, o.id);
        const tag = bd?.couple ? 'sweetheart' : bd?.feud ? 'enemy' : bd?.friends ? 'friend' : bd?.grudge > 0.4 ? 'sore at you' : bd?.met ? 'knows you' : 'stranger';
        return `<div class="who-here"><div class="wh"><a class="who" data-id="${o.id}">${esc(o.name)}</a> <span class="muted">${esc(h.jobName(o))} · ${tag}${rival?.rival === o.id ? ' · RIVAL' : ''}${b.known?.[o.id] ? ` · ${totalLevel(o)} total` : ''}</span></div>${actionsFor(b, o)}</div>`;
      }).join('') : `<p class="muted">Nobody here. Tap a building on the map to walk there.</p>`}
      ${nextUp(b)}
      <h3>Goals</h3>${quests(b)}
      <h3>Go somewhere</h3>
      <div class="acts">${['diner', 'jazz', 'backroom', 'market', 'park', 'church', 'clarion'].map((k) => w.places.find((p) => p.key === k)).filter(Boolean).concat([h.P(b.work), h.P(b.home)].filter(Boolean)).filter((p, i, a) => a.indexOf(p) === i).map((p) => {
        const n = w.beings.filter((o) => o.at === p.id && !o.gone).length;
        return `<button class="act walk ${b.goal === p.id ? 'on' : ''}" data-you="walk" data-place="${p.id}"><b>${esc(h.SHORT[p.key] ?? p.name)}${p.id === b.home ? ' (home)' : p.id === b.work ? ' (work)' : ''}</b><span>${n} here${p.closed || p.burning || p.flooded ? ' · shut' : ''}</span></button>`;
      }).join('')}</div>
      <h3>Skills <span class="muted">· tap one for its perks</span></h3>
      ${skillGrid(b, true, true)}
      ${openSkill ? tree(b, openSkill, true) : ''}
      ${road(b)}
      ${handBar(w)}`;
  }

  // compact sheet for anyone you're looking at
  function lookBlock(o) {
    const w = h.world, b = me();
    const take = w.possessed === o.id ? '' : `<button class="btn hand big" data-you="take" data-id="${o.id}">Take over ${esc(o.name.split(' ')[0])}</button>`;
    return `<div class="tools">${take}</div>
      <h3>Skills · ${esc(rank(o))}, total ${totalLevel(o)}</h3>
      ${skillGrid(o, false)}
      ${o.perks.length ? `<p class="perks">${o.perks.slice().sort((x, y) => y.level - x.level).map((p) => `<span title="${esc(lens.perkIndex[p.id].desc)}">${SK[p.skill].icon} ${esc(lens.perkIndex[p.id].name)}</span>`).join('')}</p>` : ''}
      ${b && b !== o ? `<h3>${esc(b.name.split(' ')[0])} can…</h3>${actionsFor(b, o)}` : ''}`;
  }

  function handleClick(t) {
    const a = t.dataset.you;
    const w = h.world;
    if (a === 'tree') { openSkill = openSkill === t.dataset.skill ? null : t.dataset.skill; return true; }
    if (a === 'choose') { const b0 = me(); const before = Object.fromEntries(Object.entries(b0.skills).map(([k, v]) => [k, v.xp])); h.nudge({ type: 'choose', option: t.dataset.opt }); showOutcome(me(), before); return true; }
    if (a === 'close') { closeModal(); return true; }
    if (a === 'succeed') { closeModal(); possess(Number(t.dataset.id)); return true; }
    if (a === 'road') { h.nudge({ type: 'ambition', arc: t.dataset.arc || null }); return true; }
    if (a === 'perk') { h.nudge({ type: 'perk', skill: t.dataset.skill, level: Number(t.dataset.level), option: t.dataset.opt }); closeModal(); return true; }
    if (a === 'act') { h.nudge({ type: 'act', kind: t.dataset.kind, target: Number(t.dataset.target) }); reportAct(); return true; }
    if (a === 'solo') { h.nudge({ type: 'solo', act: t.dataset.act }); reportAct(); return true; }
    if (a === 'walk') { h.nudge({ type: 'walk', place: Number(t.dataset.place) }); return true; }
    if (a === 'release') { h.nudge({ type: 'release' }); openSkill = null; h.onPossess(null); return true; }
    if (a === 'take') { possess(Number(t.dataset.id)); return true; }
    if (a === 'pick') {
      // suggest an ordinary person with a story starting: low total level, some recent drama
      const cand = w.beings.filter((x) => !x.gone && !x.possessedTimes && x.jailedUntil <= w.tick).sort((x, y) => (totalLevel(x) - x.drama * 0.5) - (totalLevel(y) - y.drama * 0.5) || x.id - y.id);
      const pickB = cand[Math.floor(cand.length * 0.15)] ?? cand[0];
      h.select('being', pickB.id); h.setTab('look');
      return true;
    }
    return false;
  }

  function possess(id) {
    h.nudge({ type: 'possess', being: id });
    openSkill = null;
    h.onPossess(id);
  }

  function reportAct() {
    const la = h.world.meta.lastAct;
    if (!la || la.nudge === lastActNudge) return;
    lastActNudge = la.nudge;
    const ev = h.world.events[h.world.events.length - 1];
    const lvl = h.world.events.slice(-6).reverse().find((e) => e.type === 'levelup' && e.hand && e.t === h.world.tick);
    if (!lvl && ev && ev.t === h.world.tick) h.toast(ev.text, true);
    const b = me();
    if (b) floaters.push({ text: la.ok ? (la.text && !/^(friends|couple)$/.test(la.text) ? la.text : ACT_INFO[la.kind]?.name ?? la.kind) : 'Missed', t0: performance.now(), color: la.ok ? '#f4efe3' : '#e4573d', dy: -26 });
  }

  // called every frame: spot XP gains, level-ups and pending perk choices for the possessed
  function tick(now) {
    if (h.busy?.()) return;
    const b = me();
    if (!b) {
      // the person you ran has died: offer to carry on as someone in their line
      const gone = lastPossessed != null ? h.B(lastPossessed) : null;
      if (gone?.gone) { if (modalOpen && modalOpen !== 'succession') closeModal(); if (!modalOpen) openSuccession(gone); }
      lastXp = null; lastPossessed = null; return;
    }
    if (lastPossessed !== b.id) { lastPossessed = b.id; lastXp = null; }
    const xs = Object.fromEntries(Object.entries(b.skills).map(([k, v]) => [k, v.xp]));
    const ls = Object.fromEntries(Object.entries(b.skills).map(([k, v]) => [k, v.level]));
    if (lastXp) {
      let lane = floaters.filter((f) => now - f.t0 < 700).length;
      for (const k in xs) {
        const d = xs[k] - lastXp[k];
        if (d >= 2) { floaters.push({ text: `+${Math.round(d)} ${SK[k].name}`, t0: now, color: '#d9b45b', dy: -16 * (lane++ % 5) }); }
        if (ls[k] > lastLevels[k]) {
          floaters.push({ text: `${SK[k].name} ${ls[k]}!`, t0: now, color: '#e4573d', big: true, dy: -90 });
          h.toast(`LEVEL UP · ${SK[k].name} ${ls[k]}${lens.skills.find((s) => s.id === k).perks.some((t) => t.level === ls[k]) ? ' · choose a perk' : ''}`, true);
          h.burst?.();
        }
      }
    }
    lastXp = xs; lastLevels = ls;
    // road steps get their own moment of glory
    const ev = h.world.events;
    for (let i = ev.length - 1; i >= 0 && i > ev.length - 8; i--) {
      const e = ev[i];
      if ((e.type === 'arc_step' || e.type === 'arc_done') && e.hand && e.id !== lastArcEvent && h.world.tick - e.t <= 1) {
        lastArcEvent = e.id;
        floaters.push({ text: e.type === 'arc_done' ? 'ROAD COMPLETE!' : `Step ${e.step}/5!`, t0: now, color: '#e4573d', big: true, dy: -110 });
        h.toast(e.text, true); h.burst?.();
      }
    }
    if (b.pending?.length && !modalOpen) openModal(b);
    else if (h.world.moment && !modalOpen && h.world.moment.being === b.id) openMoment(b, h.world.moment);
    if (floaters.length > 40) floaters.splice(0, floaters.length - 40);
  }

  function openModal(b) {
    const p = b.pending[0];
    const s = SK[p.skill];
    const tier = s.perks.find((t) => t.level === p.level);
    const el = document.querySelector('#modal');
    el.querySelector('.card').innerHTML = `<p class="muted" data-css="margin:0">${esc(b.name)} reached ${s.icon} ${esc(s.name)} ${p.level}</p><h2 class="disp">Choose a perk</h2>
      <div class="opts">${tier.options.map((o) => `<button class="perk pick" data-you="perk" data-skill="${p.skill}" data-level="${p.level}" data-opt="${o.id}"><b>${esc(o.name)}</b><span>${esc(o.desc)}</span></button>`).join('')}</div>
      <p class="muted" data-css="margin:10px 0 0">This is permanent. ${b.pending.length > 1 ? `${b.pending.length - 1} more after this.` : ''}</p>`;
    el.hidden = false; modalOpen = true;
    h.pause(true);
  }
  function heirsOf(b) {
    const w = h.world;
    const ids = new Set([...(b.children ?? []), ...(b.parents ?? [])]);
    for (const k in w.bonds) { const bd = w.bonds[k]; if (!bd.couple && !bd.kin) continue; const [x, y] = k.split('|').map(Number); if (x === b.id) ids.add(y); if (y === b.id) ids.add(x); }
    return [...ids].map(h.B).filter((o) => o && !o.gone).sort((x, y) => (b.children?.includes(y.id) ? 1 : 0) - (b.children?.includes(x.id) ? 1 : 0) || totalLevel(y) - totalLevel(x));
  }
  function openSuccession(b) {
    const heirs = heirsOf(b);
    const el = document.querySelector('#modal');
    el.querySelector('.card').innerHTML = `<p class="muted" data-css="margin:0">Day ${Math.floor((b.died ?? h.world.tick) / TICKS_PER_DAY) + 1}</p><h2 class="disp">${esc(b.name)} has died</h2>
      <p class="mtext">${esc(b.name)} was ${b.age}. ${esc(lens.rankOf(totalLevel(b)))}, total level ${totalLevel(b)}. Everything you built in them is gone with them, except what they left behind.</p>
      ${heirs.length ? `<p class="muted" data-css="margin:0 0 6px">Carry on as someone in their family:</p><div class="mopts">${heirs.slice(0, 4).map((o) => `<button class="perk pick" data-you="succeed" data-id="${o.id}"><b>${esc(o.name)}</b><span>${b.children?.includes(o.id) ? 'Their child' : b.parents?.includes(o.id) ? 'Their parent' : 'Family'} · age ${o.age} · total ${totalLevel(o)}</span></button>`).join('')}</div>` : '<p class="muted">They left no family.</p>'}
      <div class="tools"><button class="btn" data-you="close">Let them rest</button></div>`;
    el.hidden = false; modalOpen = 'succession';
    h.pause(true);
  }

  function openMoment(b, m) {
    const el = document.querySelector('#modal');
    el.querySelector('.card').innerHTML = `<p class="muted" data-css="margin:0">${esc(b.name)} · ${esc(h.whereNow(b))}</p><h2 class="disp">${esc(m.title)}</h2>
      <p class="mtext">${esc(m.text)}</p>
      <div class="mopts">${m.options.map((o) => {
        const p = o.check ? momentOdds(h.world, b, o.check) : null;
        const pk = o.perk ? [].concat(o.needs).map((id) => lens.perkIndex[id]).find((x) => x && b.perks.some((q) => q.id === x.id)) : null;
        return `<button class="perk pick ${pk ? 'gated' : ''}" data-you="choose" data-opt="${esc(o.id)}"><b>${esc(o.label)}</b><span>${pk ? `★ ${esc(pk.name)} · sure thing` : o.check ? `${esc(SK[o.check.skill].icon)} ${esc(SK[o.check.skill].name)} check · ${Math.round(p * 100)}%` : 'No roll'}</span></button>`;
      }).join('')}</div>`;
    el.hidden = false; modalOpen = 'moment';
    h.pause(true);
  }
  function showOutcome(b, before) {
    const r = h.world.meta.lastMoment;
    if (!r) return closeModal();
    const el = document.querySelector('#modal');
    const xp = Object.entries(b.skills).map(([k, v]) => [k, v.xp - (before?.[k] ?? v.xp)]).filter(([, d]) => d >= 0.5).map(([k, d]) => `+${Math.round(d)} ${esc(SK[k].name)}`).join(' · ');
    el.querySelector('.card').innerHTML = `${r.check ? `<div class="roll ${r.success ? 'win' : 'lose'}"><span>${esc(SK[r.check.skill].name)} check · ${Math.round(r.p * 100)}%</span><b>${r.success ? 'Success' : 'Failed'}</b></div>` : ''}
      <p class="mtext">${esc(r.text)}</p>
      <p class="muted">${[xp, r.cash ? `${r.cash > 0 ? '+' : '−'}$${Math.abs(r.cash)}` : ''].filter(Boolean).join(' · ') || 'Nothing gained, nothing lost.'}</p>
      <div class="tools"><button class="btn on" data-you="close">Carry on</button></div>`;
    modalOpen = 'outcome';
  }
  function closeModal() {
    document.querySelector('#modal').hidden = true; modalOpen = false;
    h.pause(false);
  }

  function drawOverlay(ctx, sx, sy, now) {
    const b = me();
    if (!b) return;
    const x = sx(b.x), y = sy(b.y);
    // a coral diamond over the person you are
    ctx.save();
    ctx.translate(x, y - 22);
    ctx.rotate(Math.PI / 4);
    ctx.fillStyle = '#e4573d'; ctx.strokeStyle = '#1d1b17'; ctx.lineWidth = 1.5;
    ctx.fillRect(-5, -5, 10, 10); ctx.strokeRect(-5, -5, 10, 10);
    ctx.restore();
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    // gold rings out from whoever you are when something big lands
    bursts = bursts.filter((t0) => now - t0 < 900);
    for (const t0 of bursts) {
      const k = Math.max(0, (now - t0) / 900);
      ctx.beginPath(); ctx.arc(x, y, 8 + k * (reduce ? 20 : 60), 0, 7);
      ctx.strokeStyle = `rgba(217,180,91,${1 - k})`; ctx.lineWidth = 4 * (1 - k) + 1; ctx.stroke();
    }
    floaters = floaters.filter((f) => now - f.t0 < 1600);
    // newest small floater sits lowest; older ones are pushed up a line each, at most five shown
    const small = floaters.filter((f) => !f.big).sort((p, q) => q.t0 - p.t0).slice(0, 5);
    small.forEach((f, i) => { f.dy = -18 * i; });
    for (const f of [...small, ...floaters.filter((x) => x.big)]) {
      const k = (now - f.t0) / 1600;
      ctx.globalAlpha = k < 0.6 ? 1 : (1 - k) / 0.4;
      ctx.font = `${f.big ? 800 : 700} ${f.big ? 18 : 14}px "Futura","Avenir Next",system-ui,sans-serif`;
      ctx.textAlign = 'center';
      ctx.lineWidth = 3; ctx.strokeStyle = '#1d1b17';
      const yy = y - 30 + (f.dy ?? 0) - (reduce ? 0 : k * 30);
      ctx.strokeText(f.text, x, yy); ctx.fillStyle = f.color; ctx.fillText(f.text, x, yy);
    }
    ctx.globalAlpha = 1;
  }

  h.burst = () => bursts.push(performance.now());
  return { render, lookBlock, handleClick, tick, drawOverlay, possess, me, isModal: () => modalOpen };
}
