// The character designer: Create-a-Sim for World Builder, with a slider for every feature. Loaded only when opened
// (web/app.js imports it on demand), so the game's first load carries none of it.
//
// One person large on a turning stage; tabs of plain-word sliders (double-tap a row, or its ↺, to reset it); colours;
// presets from ordinary 1924 townsfolk to the plainly not human; randomise with a wildness control; undo and redo;
// save, download and upload designs. Apply records a 'design' nudge (looks only: the sim never reads it), so a save
// replays the look and the street and the City draw it.
//
// The stage is handed in (o.stage): stage3d.js, the real townsperson shaped on the CPU by build.js (web, friends and
// Pages builds), or stage2d.js, a drawn stand-in for the offline Play build. This module carries no three.js, so the
// Play bundle stays free of network code.
import { CHARACTER, controlGroups } from '../../vendor/3d_engine/character_controls.js';
import { clampCharacter, characterDiff, controlValue, randomCharacter } from '../../vendor/3d_engine/character_spec.js';
import { WB_CONTROLS } from './controls.js';
import { PRESETS } from './presets.js';
import './designer.css';

/** The bundle test looks for this text: the designer ships in every game build. */
export const DESIGNER_MARK = 'wb-character-designer';

export const DZ = {
  undo: 100,
  storageKey: 'wb.designs.v1',
  maxSaved: 40,
  wildness: 0.35,
  doubleTap: 320, // ms
  // swatches by what the colour is for (the colour picker beside them reaches anything)
  palettes: {
    skin: ['#f6dcc8', '#eac2a4', '#d9a37f', '#c68e65', '#a8714d', '#8a5a3c', '#6b432c', '#4a2e1f', '#3f6fd6', '#6f9a3c', '#b8c8bf', '#9b3d3d', '#7c5bc4', '#d7d7e0'],
    hair: ['#1b1512', '#3a2a1e', '#5a3d2b', '#7a5434', '#a6744a', '#c9a06a', '#e6cf9a', '#b0472a', '#8a8580', '#dedad3', '#2f5fd0', '#d0408a', '#3fae6a', '#f2e14c'],
    eyes: ['#3b2a1e', '#6b4a2b', '#4a6b3a', '#3b6b8a', '#6f8ea8', '#8a8a8a', '#111111', '#c9a43a', '#b8302a', '#7c5bc4', '#f2efe9', '#e8d6a0'],
    cloth: ['#1e1e22', '#33312e', '#3b3a36', '#4a4f5a', '#283048', '#2f5d43', '#5b3d24', '#7a1f3d', '#8a2b2b', '#a8916b', '#c8b07a', '#d9d2c0', '#f2efe6', '#6f8ea8'],
  },
  paletteOf: (c) => (/^(skin|blush|makeup|lips|nails)/.test(c.id) ? 'skin' : /^(hair|brow|horn|tail)/.test(c.id) ? 'hair' : /^(iris|sclera)/.test(c.id) ? 'eyes' : 'cloth'),
  // sections inside the long tabs: [title, test(control)]
  sections: {
    body: [['Overall', (c) => ['height', 'weight', 'muscle', 'age', 'gender', 'proportions'].includes(c.id)],
      ['Neck and torso', (c) => c.kind === 'morph' && /^(shoulders|chest|front_chest|pecs|back_muscle|vshape|bust|bust_firm|bust_height|bust_apart|underbust|waist|belly|belly_tone|torso_|back_length|waist_to_hip|hips|hip_|buttocks|neck_|double_chin)/.test(c.id)],
      ['Arms and hands', (c) => c.kind === 'morph' && /^(upperarm|forearm|shoulder_muscle|wrist|hand_|finger)/.test(c.id)],
      ['Legs and feet', (c) => c.kind === 'morph' && /^(thigh|shin|knees|calves|calf|bow_legs|ankles|foot)/.test(c.id)],
      ['Skeleton (beyond human)', (c) => c.kind === 'bone']],
    hair: [['Hair', (c) => /^hair/.test(c.id)], ['Eyebrows', (c) => /^brow/.test(c.id) || c.id === 'brows'], ['Horns and tail', (c) => /^(horn|tail)/.test(c.id)]],
    clothes: [['Outfit', (c) => /^suit/.test(c.id)], ['Top', (c) => /^shirt/.test(c.id)], ['Hat', (c) => /^hat/.test(c.id)], ['Shoes', (c) => /^shoes/.test(c.id)]],
    colours: [['Hair and eyes', (c) => /^(hair|brow|iris|sclera)/.test(c.id)], ['Face and hands', (c) => /^(lips|nails|blush|makeup)/.test(c.id)],
      ['Outfit', (c) => /^suit/.test(c.id)], ['Top', (c) => /^shirt/.test(c.id)], ['Hat', (c) => /^hat/.test(c.id)], ['Shoes', (c) => /^shoes/.test(c.id)], ['Horns and tail', (c) => /^(horn|tail)/.test(c.id)]],
  },
};

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const btn = (text, cls, label) => { const b = el('button', cls, text); b.type = 'button'; if (label) b.setAttribute('aria-label', label); return b; };
const fmt = (c, v) => (c.kind === 'bone' ? `${Math.round(v * 100)}%` : c.unit === 'm' ? `${(v * 100).toFixed(1)} cm` : c.unit === '°' ? `${Math.round(v)}°` : (Math.round(v * 100) / 100).toFixed(2));
const seeded = (s) => () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);

/**
 * Open the designer over the page. o: { stage: () => import('./stage3d.js' | './stage2d.js'), base (street asset folder)
 * | null, assets: () => import('./build.js') | null,
 * cast: [model names], who: { id, name, model } | null (null: a new character; Apply asks who wears it),
 * people: () => [{ id, name, model }], design: a saved design to start from, onApply(id, spec), onClose() }.
 */
export function openDesigner(o) {
  const groups = controlGroups(WB_CONTROLS), C = DZ;
  const start = o.design ? clampCharacter(o.design, WB_CONTROLS) : clampCharacter({ kind: 'character', version: 2, base: o.who?.model || o.cast?.[0] || 'any' }, WB_CONTROLS);
  let spec = { kind: 'character', version: 2, ...start }, tab = groups[0].id, wild = C.wildness, seed = (Date.now() >>> 0) || 1;
  const past = [], future = []; let gesture = false, alive = true, stage = null, raf = 0;
  const rnd = () => seeded(seed = (seed * 1103515245 + 12345) >>> 0)();

  // ---------- the page
  const root = el('div', 'dz'); root.dataset.tool = DESIGNER_MARK; root.setAttribute('role', 'dialog'); root.setAttribute('aria-label', 'Character designer');
  const stageEl = el('div', 'dz-stage'), top = el('div', 'dz-top'), title = el('div', 'dz-title glass');
  const tName = el('b', null, o.who ? `Design ${o.who.name}` : 'New character'), tSub = el('span', null, '');
  title.append(tName, tSub);
  const bClose = btn('×', 'dz-ib', 'Close the designer'), bUndo = btn('↶', 'dz-ib', 'Undo'), bRedo = btn('↷', 'dz-ib', 'Redo'), bLooks = btn('☰', 'dz-ib', 'Looks: presets, saved, download, upload');
  top.append(bClose, title, bUndo, bRedo, bLooks);
  const side = el('div', 'dz-side'), bDice = btn('⚄', 'dz-ib', 'Randomise everything'), bWalk = btn('⏵', 'dz-ib', 'Walk or stand'), bFace = btn('☺', 'dz-ib', 'Zoom to the face or the whole body');
  side.append(bDice, bWalk, bFace);
  const wait = el('p', 'dz-wait', 'Loading…'), hint = el('p', 'dz-hint', 'Drag to turn · pinch to zoom');
  stageEl.append(wait, top, side, hint);
  const panel = el('div', 'dz-panel'), tabs = el('div', 'dz-tabs'), list = el('div', 'dz-list'), foot = el('div', 'dz-foot');
  tabs.setAttribute('role', 'tablist');
  for (const g of groups) { const t = btn(g.label, 'dz-tab'); t.dataset.tab = g.id; t.setAttribute('role', 'tab'); tabs.append(t); }
  const bResetTab = btn('Reset tab', 'dz-btn'), bRandTab = btn('Randomise tab', 'dz-btn');
  const wildBox = el('label', 'dz-wild'), wildIn = el('input'); wildIn.type = 'range'; wildIn.min = '0'; wildIn.max = '1'; wildIn.step = '0.01'; wildIn.value = String(wild); wildIn.setAttribute('aria-label', 'Wildness: how far from human a randomise goes');
  wildBox.append(el('span', null, 'Ordinary'), wildIn, el('span', null, 'Wild'));
  const bApply = btn('Apply', 'dz-btn pri');
  foot.append(bResetTab, bRandTab, wildBox, bApply);
  panel.append(tabs, list, foot);
  root.append(stageEl, panel);
  document.body.append(root);

  // ---------- the stage (3D or drawn), loaded with this module's own chunk
  let faceView = false, walking = false;
  async function loadFigure() {
    wait.hidden = false; wait.textContent = 'Loading…';
    try {
      stage ??= (await o.stage()).createStage(stageEl, { base: o.base, assets: o.assets, cast: o.cast || [] });
      if (!alive) { stage.dispose(); return; }
      await stage.load(spec); if (!alive) return; stage.set({ tab }); stage.apply(spec); wait.hidden = true; tSub.textContent = subline();
    } catch (err) { wait.textContent = `This person didn't load: ${String(err?.message || err).slice(0, 80)}`; }
  }
  const subline = () => stage?.note() || `Built on ${spec.base} · ${Object.keys(characterDiff(spec, WB_CONTROLS).values).length} changes`;
  let queued = false;
  const reshape = () => { if (queued) return; queued = true; raf = requestAnimationFrame(() => { queued = false; if (!alive) return; stage?.apply(spec); tSub.textContent = subline(); }); };

  // ---------- the controls
  const ctl = (id) => WB_CONTROLS.find((c) => c.id === id);
  const bag = (c) => (c.kind === 'color' ? 'colors' : c.kind === 'choice' ? 'choices' : 'values');
  const valueOf = (c) => controlValue(spec, c);
  function options(c) {
    if (c.options) return c.options;
    const o2 = o.options?.[c.slot] || [];
    if (c.slot === 'hat') return ['keep', 'none', ...o2];
    if (c.slot === 'horns') return ['none', ...o2];
    return ['keep', ...o2];
  }
  const label = (v) => o.labels?.[v] ?? String(v).replace(/^keep$/, 'As built').replace(/^none$/, 'None').replace(/_/g, ' ');
  function remember() { past.push(JSON.stringify(spec)); if (past.length > C.undo) past.shift(); future.length = 0; syncUndo(); }
  function set(c, v, record = true) {
    if (record && !gesture) remember();
    const b = bag(c); spec = { ...spec, [b]: { ...spec[b], [c.id]: v } };
    reshape(); syncRow(c);
  }
  function syncUndo() { bUndo.disabled = !past.length; bRedo.disabled = !future.length; }
  const rows = new Map();
  function rowFor(c) {
    const r = el('div', 'dz-row'), lb = el('span', 'lbl', c.label), val = el('span', 'val'), rst = btn('↺', 'rst', `Reset ${c.label}`);
    r.append(lb, val, rst); r.dataset.id = c.id;
    let input = null;
    if (c.kind === 'color') {
      input = el('input'); input.type = 'color'; input.setAttribute('aria-label', c.label);
      input.addEventListener('input', () => { if (!gesture) { remember(); gesture = true; } set(c, input.value, false); });
      input.addEventListener('change', () => { gesture = false; });
      const sw = el('div', 'dz-chips');
      if (c.default === '#ffffff') { const k = btn('As built', 'dz-chip'); k.dataset.v = '#ffffff'; k.addEventListener('click', () => set(c, '#ffffff')); sw.append(k); }
      for (const h of C.palettes[C.paletteOf(c)]) { const s = btn('', 'dz-chip dz-sw', h); s.dataset.v = h; s.style.background = h; s.addEventListener('click', () => set(c, h)); sw.append(s); }
      r.append(input, sw);
    } else if (c.kind === 'choice') {
      input = el('div', 'dz-chips'); input.setAttribute('role', 'radiogroup'); input.setAttribute('aria-label', c.label);
      for (const v of options(c)) { const ch = btn(label(v), 'dz-chip'); ch.dataset.v = v; ch.addEventListener('click', () => set(c, v)); input.append(ch); }
      r.append(input);
    } else {
      input = el('input'); input.type = 'range'; input.min = String(c.min); input.max = String(c.max); input.step = String(c.step || CHARACTER.step); input.setAttribute('aria-label', c.label);
      input.addEventListener('pointerdown', () => { remember(); gesture = true; });
      input.addEventListener('input', () => { if (!gesture) remember(); set(c, +input.value, false); });
      input.addEventListener('change', () => { gesture = false; });
      r.append(input);
      if (c.help) r.title = c.help;
    }
    rst.addEventListener('click', () => set(c, c.default));
    let lastTap = 0; lb.addEventListener('pointerup', () => { const t = performance.now(); if (t - lastTap < C.doubleTap) set(c, c.default); lastTap = t; });
    rows.set(c.id, { r, input, val, rst }); return r;
  }
  function syncRow(c) {
    const x = rows.get(c.id); if (!x) return; const v = valueOf(c), moved = v !== c.default;
    x.r.classList.toggle('moved', moved); x.rst.disabled = !moved;
    if (c.kind === 'color') { x.input.value = v; x.val.textContent = c.default === '#ffffff' && v === '#ffffff' ? 'As built' : v; for (const ch of x.r.querySelectorAll('.dz-chip')) ch.classList.toggle('on', ch.dataset.v === v); }
    else if (c.kind === 'choice') { x.val.textContent = label(v); for (const ch of x.input.children) ch.classList.toggle('on', ch.dataset.v === v); }
    else { if (+x.input.value !== v) x.input.value = String(v); x.val.textContent = fmt(c, v); x.r.classList.toggle('beyond', c.kind === 'morph' && Math.abs(v) > 1); }
  }
  function renderTab() {
    stage?.set({ tab });
    for (const t of tabs.children) { const on = t.dataset.tab === tab; t.classList.toggle('on', on); t.setAttribute('aria-selected', String(on)); }
    list.replaceChildren(); rows.clear();
    const g = groups.find((x) => x.id === tab);
    if (tab === 'body') { const c = { id: 'base', label: 'Start from', kind: 'choice', options: o.cast?.length ? o.cast : ['any'], default: spec.base }; list.append(baseRow(c)); }
    const secs = C.sections[tab]; const used = new Set();
    if (secs) for (const [t, test] of secs) { const cs = g.controls.filter((c) => !used.has(c.id) && test(c)); if (!cs.length) continue; list.append(el('div', 'dz-sec', t)); for (const c of cs) { used.add(c.id); list.append(rowFor(c)); } }
    const rest = g.controls.filter((c) => !used.has(c.id)); if (rest.length && secs) list.append(el('div', 'dz-sec', 'More'));
    for (const c of rest) list.append(rowFor(c));
    for (const c of g.controls) syncRow(c);
    list.scrollTop = 0;
  }
  function baseRow(c) {
    const r = el('div', 'dz-row'), chips = el('div', 'dz-chips');
    r.append(el('span', 'lbl', c.label), el('span', 'val', ''), chips);
    for (const v of c.options) { const ch = btn(v, 'dz-chip'); ch.classList.toggle('on', v === spec.base); ch.addEventListener('click', () => { if (v === spec.base) return; remember(); spec = { ...spec, base: v }; for (const x of chips.children) x.classList.toggle('on', x === ch); loadFigure(); }); chips.append(ch); }
    return r;
  }
  function setSpec(s, record = true) { if (record) remember(); const old = spec.base; spec = { kind: 'character', version: 2, ...clampCharacter(s, WB_CONTROLS), base: s.base || spec.base }; renderTab(); reshape(); if (spec.base !== old) loadFigure(); }

  // ---------- the bar and the sheets
  tabs.addEventListener('click', (e) => { const t = e.target.closest('[data-tab]'); if (!t) return; tab = t.dataset.tab; renderTab(); });
  bUndo.addEventListener('click', () => { if (!past.length) return; future.push(JSON.stringify(spec)); setSpec(JSON.parse(past.pop()), false); syncUndo(); });
  bRedo.addEventListener('click', () => { if (!future.length) return; past.push(JSON.stringify(spec)); setSpec(JSON.parse(future.pop()), false); syncUndo(); });
  bResetTab.addEventListener('click', () => { remember(); const g = groups.find((x) => x.id === tab); let s = spec; for (const c of g.controls) { const b = bag(c); s = { ...s, [b]: { ...s[b], [c.id]: c.default } }; } setSpec(s, false); });
  const randOpts = () => ({ wildness: wild, from: spec, options: Object.fromEntries(['hair', 'brows', 'horns', 'suit', 'shirt', 'hat', 'shoes'].map((k) => [k, options(ctl(k)).filter((v) => k !== 'horns' || wild > 0.6 || v === 'none')])), keepChoices: wild < 0.15 });
  bRandTab.addEventListener('click', () => setSpec({ ...randomCharacter(rnd, { ...randOpts(), groups: [tab] }, WB_CONTROLS), base: spec.base }));
  bDice.addEventListener('click', () => setSpec({ ...randomCharacter(rnd, randOpts(), WB_CONTROLS), base: o.cast?.length && wild > 0.2 ? o.cast[Math.floor(rnd() * o.cast.length)] : spec.base }));
  wildIn.addEventListener('input', () => { wild = +wildIn.value; });
  bWalk.addEventListener('click', () => { walking = !walking; bWalk.classList.toggle('on', walking); stage?.set({ walking }); });
  bFace.addEventListener('click', () => { faceView = !faceView; bFace.classList.toggle('on', faceView); stage?.set({ face: faceView }); });
  // closing with changes not yet applied asks first: a look closed away without Apply never reached the street
  bClose.addEventListener('click', () => { if (!o.who || JSON.stringify(lean()) === opened) return close(); openSheet((s) => {
    s.append(el('h3', null, `Keep ${o.who.name}'s new look?`), el('p', null, 'These changes are not applied yet. Apply them, or close without them.'));
    const acts = el('div', 'dz-actions'), ok = btn(`Apply to ${o.who.name}`, 'dz-btn pri'), drop = btn('Discard changes', 'dz-btn'), stay = btn('Keep designing', 'dz-btn');
    ok.addEventListener('click', () => { o.onApply(o.who.id, lean()); closeSheet(); close(); }); drop.addEventListener('click', () => { closeSheet(); close(); }); stay.addEventListener('click', closeSheet);
    acts.append(ok, drop, stay); s.append(acts); }); });

  let sheet = null;
  function openSheet(build2) { closeSheet(); const veil = el('div', 'dz-veil'), s = el('div', 'dz-sheet'); veil.addEventListener('click', closeSheet); build2(s); root.append(veil, s); sheet = [veil, s]; }
  function closeSheet() { if (sheet) for (const x of sheet) x.remove(); sheet = null; }
  const saved = () => { try { return JSON.parse(localStorage.getItem(C.storageKey) || '[]'); } catch { return []; } };
  const keepSaved = (arr) => { try { localStorage.setItem(C.storageKey, JSON.stringify(arr.slice(0, C.maxSaved))); } catch {} };
  function card(t, sub, wildCard, run) { const b = btn('', `dz-card${wildCard ? ' wild' : ''}`); b.append(el('b', null, t), el('span', null, sub)); b.addEventListener('click', () => { run(); closeSheet(); }); return b; }
  bLooks.addEventListener('click', () => openSheet((s) => {
    s.append(el('h3', null, 'Looks'), el('p', null, 'Start from a townsperson, or from something stranger. Your own saved looks are below.'));
    const g1 = el('div', 'dz-grid'); for (const p of PRESETS) g1.append(card(p.name, p.note, p.wild, () => setSpec({ kind: 'character', version: 2, base: o.cast?.includes(p.base) ? p.base : spec.base, values: p.values, colors: p.colors, choices: p.choices })));
    s.append(g1);
    const mine = saved(); s.append(el('div', 'dz-sec', `Saved on this device (${mine.length})`));
    const g2 = el('div', 'dz-grid'); for (const m of mine) g2.append(card(m.name || 'Untitled', m.base || '', false, () => setSpec(m.spec))); s.append(g2);
    const acts = el('div', 'dz-actions');
    const bSave = btn('Save this look', 'dz-btn'), bDown = el('a', 'dz-btn', 'Download'), bUp = btn('Upload', 'dz-btn'), file = el('input'); file.type = 'file'; file.accept = 'application/json,.json'; file.hidden = true;
    bSave.addEventListener('click', () => { const name = `${o.who?.name || 'Character'} · ${new Date().toLocaleDateString()}`; keepSaved([{ name, base: spec.base, spec: lean() }, ...saved()]); closeSheet(); });
    bDown.href = `data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify(lean(), null, 1))}`; bDown.download = `${(o.who?.name || 'character').toLowerCase().replace(/[^a-z0-9]+/g, '_')}.json`;
    bUp.addEventListener('click', () => file.click());
    file.addEventListener('change', () => { const f = file.files?.[0]; if (!f) return; const rd = new FileReader(); rd.onload = () => { try { const d = JSON.parse(String(rd.result)); if (d?.kind !== 'character') throw new Error('not a character design'); setSpec(d); closeSheet(); } catch (err) { s.append(el('p', null, `That file isn't a character design (${String(err.message || err).slice(0, 60)}).`)); } }; rd.readAsText(f); });
    acts.append(bSave, bDown, bUp, file); s.append(acts);
  }));
  /** The design as saved: base plus only what differs from the defaults. */
  const lean = () => ({ kind: 'character', version: 2, base: spec.base, ...characterDiff(spec, WB_CONTROLS) });
  const opened = JSON.stringify(lean()); // the look as it was when the designer opened (what × compares against)
  bApply.addEventListener('click', () => openSheet((s) => {
    const who = o.who, people = who ? [] : (o.people?.() || []);
    s.append(el('h3', null, who ? `Apply this look to ${who.name}?` : 'Who wears this look?'), el('p', null, 'It changes how they look in the street and the City, nothing about their life. Undo it any time from their page.'));
    const acts = el('div', 'dz-actions');
    if (who) { const ok = btn(`Apply to ${who.name}`, 'dz-btn pri'); ok.addEventListener('click', () => { o.onApply(who.id, lean()); closeSheet(); close(); }); acts.append(ok); }
    else { const g = el('div', 'dz-grid'); for (const p of people) g.append(card(p.name, p.model || '', false, () => { o.onApply(p.id, { ...lean() }); close(); })); s.append(g); }
    const no = btn('Keep designing', 'dz-btn'); no.addEventListener('click', closeSheet); acts.append(no); s.append(acts);
  }));

  function close() {
    if (!alive) return; alive = false; cancelAnimationFrame(raf); closeSheet(); stage?.dispose(); stage = null;
    root.remove(); o.onClose?.();
  }
  syncUndo(); renderTab(); loadFigure();
  return { get open() { return alive; }, close, get spec() { return spec; }, set: (id, v) => set(ctl(id), v), tab: (id) => { tab = id; renderTab(); }, setSpec, stage: () => stage, state: () => ({ tab, past: past.length, future: future.length, loaded: !!stage?.loaded, stage: stage?.kind, wild, controls: WB_CONTROLS.length }) };
}

