import { createWorld, step, applyNudge, runTo, replayer, HISTORY_VERSION, TICKS_PER_DAY, hourOf, dayOf, bondsOf, standing, totalLevel } from '../engine/mold.js';
import { makeYou } from './you.js';
import { awayTicks } from './away.js';
import { coachState } from './coach.js';
import * as art from './art.js';
import { ic } from './icons.js';
import { encodeCity, decodeCity } from './share.js';
import SAVE_SHAPE from './save_shape.json';
import { boomtown as lens } from '../lens/boomtown.js';
import { TOWN } from './town_plan.js';
import { loadStickPrefs, saveStickPrefs, gaitPillShown } from './stick_input.js';
import { setDesignSource } from './character/looks.js';
import { nextWallMode, wallModeOf } from './walls.js';

{
  // ------------------------------------------------------------ config (reconfigure here)
  const CFG = {
    ticksPerSecond: 1, // 1x speed: a game day is about 2.4 minutes
    watchToastMs: 7000, // event pop-ups with a Watch button stay up longer
    streetMaxSpeed: 4, // the street plays the game's speed up to this (16x would turn walkers into a blur); pause freezes it
    checkpointEvery: TICKS_PER_DAY,
    view3d: true, // the tilt-shift street view; falls back to the 2D map when WebGL is missing
    street: true, // "Walk with them": down on the street in the real town (web/street_view.js)
    zoom3d: { start: 2.0, min: 1, max: 7, step: 1.35 }, // street view zoom: 1 shows the whole city
    roofroom: 3.6, // cells of building height to leave room for above the top row in the 3D view
    gripSwipe: 24, // px of drag on the sheet grip that counts as a swipe
    sheetStart: 0, // the panel starts tucked away so the view is full screen (0 tucked, 1 small, 2 middle, 3 tall)
    oneView: 'auto', // one 3D view (city or street) alive at a time: 'auto' = phones only, true = always, false = never
    phoneQuery: '(max-width: 820px)', // where the panel is a bottom sheet (matches styles.css)
    lookOpen: [], // person-card sections open by default: skills, mind, traits, needs, beliefs, bonds, mem
    rebuildBudgetMs: 14, // per frame while replaying a city, so the page never freezes
    rebuildChunk: 12,
    keepCheckpoints: 40,
    slowDownWeight: 4, // big events drop fast-forward back to 1x
    paperMinWeight: 1.5,
    storageKey: 'world_builder.v1',
    holdTapMs: 220, // a press on a hold button (up/down, zoom) shorter than this is a tap
    saveVersion: SAVE_SHAPE.saveVersion, // from web/save_shape.json; a test fails if the world's shape changes without a bump
    fortune: 40,
    away: { minSeconds: 90, ticksPerSecond: 0.5, maxDays: 3, headlines: 6 }, // catch-up when you come back
    misfortune: -25,
  };
  const RUNGS = ['Looping', 'Remembering', 'Reflecting', 'Noticing']; // the top rung is a fork, decided by rapport with the hand
  const FORKS = { partner: 'Partnering', wary: 'Wary' };
  const rungName = (b) => (b.awareness >= 4 ? FORKS[b.fork] ?? RUNGS[3] : RUNGS[b.awareness]);
  const TRAITS = ['ambition', 'warmth', 'nerve', 'honesty', 'piety', 'curiosity', 'intuition'];
  const GROUP = {
    dockworker: '#e4573d', hand: '#e4573d', railman: '#e4573d', ironworker: '#e4573d',
    clerk: '#3d7be0', banker: '#3d7be0', reporter: '#3d7be0', patrolman: '#1f3f8f',
    cook: '#d9b45b', musician: '#d9b45b', barber: '#d9b45b', grocer: '#d9b45b', preacher: '#b98ad0',
    drifter: '#8d8a82', heir: '#f4efe3',
  };
  const PLACE_FILL = {
    docks: '#5b4a3f', warehouse: '#5b4a3f', railyard: '#5b4a3f', ironworks: '#4a3d35',
    cityhall: '#245766', bank: '#245766', clarion: '#245766', precinct: '#1f3f5f', diner: '#8f5a2e',
    jazz: '#2d2a4a', backroom: '#3c2b2b', church: '#5e3b55', park: '#3f7a4c', market: '#8f5a2e',
  };
  const STREETS = { x: [11.55, 24.55], y: [11.55, 19.55, 27.55, 36.55, 43.55] }; // street lines in map cells: the 2D map, the City view and the street views all use these
  const SHORT = { docks: 'Docks', warehouse: 'Warehouse', railyard: 'Rail Yard', ironworks: 'Ironworks', cityhall: 'City Hall', bank: 'Bank', clarion: 'Clarion', precinct: 'Precinct', diner: 'Diner', jazz: 'Blue Note', backroom: 'Back Room', church: "St. Brigid's", park: 'Park', market: 'Market', board1: 'Canal St.', board2: 'Water St.', tenA: 'Tenements E', tenB: 'Tenements W', elm1: 'Elm Flats', elm2: 'Elm Houses', hill: 'Hilltop' };

  // ------------------------------------------------------------ state
  let savedAt = null, awayOpen = false;
  let seed, world, nudges, nextNudge, follows, speed = 1, acc = 0, checkpoints = new Map();
  let sel = null; // {kind:'being'|'place', id}
  let tab = 'paper', moreOpen = false, ride = false, peopleSort = 'watch', peopleQuery = '', paperMine = false;
  let prevPos = new Map();
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const B = (id) => world.beings.find((b) => b.id === id);
  const P = (id) => world.places.find((p) => p.id === id);

  function load() {
    let saved = null;
    try { saved = window.claude?.hot?.data?.seed ? window.claude.hot.data : JSON.parse(localStorage.getItem(CFG.storageKey) || 'null'); } catch { saved = null; }
    if (saved?.seed) {
      savedAt = saved.savedAt ?? null;
      seed = saved.seed; nudges = saved.nudges ?? []; follows = new Set(saved.follows ?? []);
      nextNudge = nudges.reduce((m, n) => Math.max(m, n.id), 0) + 1;
      // fast path: a saved copy of the whole world at the same tick; otherwise replay history from the seed
      let snap = null;
      try { snap = JSON.parse(localStorage.getItem(CFG.storageKey + '.world') || 'null'); } catch { snap = null; }
      const ok = snap && snap.saveVersion === CFG.saveVersion && snap.seed === seed && snap.tick === saved.tick && snap.meta?.appliedNudges?.length === nudges.filter((n) => !n.removed).length && Array.isArray(snap.beings) && snap.beings.every((b) => b.skills);
      if (ok) world = snap;
      else { world = createWorld(lens, seed); bootRebuild = { tick: saved.tick ?? lens.startHour * 6 }; } // replay with a progress card
      return true;
    }
    fresh(String(Date.now() % 1e9));
    return false;
  }
  let bootRebuild = null, rebuild = null;
  function fresh(s) {
    seed = s; nudges = []; nextNudge = 1; follows = new Set(); checkpoints = new Map(); sel = null; ride = false;
    world = createWorld(lens, seed);
    checkpoints.set(world.tick, structuredClone(world));
  }
  function save() {
    if (rebuild) return null; // half-built: the last good save stays until the replay lands
    const data = { seed, nudges, tick: world.tick, follows: [...follows], savedAt: Date.now() };
    try { localStorage.setItem(CFG.storageKey, JSON.stringify(data)); } catch {}
    try { localStorage.setItem(CFG.storageKey + '.world', JSON.stringify({ ...world, saveVersion: CFG.saveVersion })); } catch { try { localStorage.removeItem(CFG.storageKey + '.world'); } catch {} }
    return data;
  }
  window.claude?.hot?.snapshot?.(() => save());
  addEventListener('pagehide', () => save());
  document.addEventListener('visibilitychange', () => { if (document.hidden) save(); });

  // ------------------------------------------------------------ time
  let lastSeenId = 0; // the id of the last event already shown (ids keep rising when the log is trimmed)
  const lastId = () => (world.events.length ? world.events[world.events.length - 1].id : 0);
  function advance(n) {
    for (let i = 0; i < n; i++) {
      for (const b of world.beings) prevPos.set(b.id, [b.x, b.y]);
      step(world, lens);
      if (world.tick % CFG.checkpointEvery === 0) {
        checkpoints.set(world.tick, structuredClone(world));
        if (checkpoints.size > CFG.keepCheckpoints) checkpoints.delete(checkpoints.keys().next().value);
      }
    }
    const fresh = world.events.filter((e) => e.id > lastSeenId);
    lastSeenId = lastId();
    const eraEv = fresh.find((e) => e.type === 'era');
    if (eraEv && world.eras?.length) { const c = world.eras[world.eras.length - 1]; if (catching) pendingEra = c; else openEpilogue(c); }
    const big = fresh.filter((e) => e.weight >= CFG.slowDownWeight);
    if (big.length) {
      { const ev = big[big.length - 1]; toast(ev.text, false, (ev.who ?? []).find((id) => B(id) && !B(id).gone && B(id).age >= world.tuning.life.adultAge), ev); }
      if (speed > 1) setSpeed(1);
    } else {
      const me = world.possessed != null ? B(world.possessed) : null;
      const rivals = new Set((me?.quests ?? []).filter((q) => q.kind === 'rival' && !q.done && !q.failed).map((q) => q.rival));
      const rivalUp = fresh.find((e) => e.type === 'levelup' && rivals.has(e.who[0]));
      if (rivalUp) { toast('Your rival levels up: ' + rivalUp.text); }
      const mine = fresh.filter((e) => e.who?.some((id) => follows.has(id)) && (e.weight >= 1 || e.type === 'levelup'));
      if (mine.length) toast('★ ' + mine[mine.length - 1].text);
    }
    if (fresh.length) dirty = true;
  }
  function setSpeed(s) {
    speed = s;
    document.querySelectorAll('.speeds button').forEach((b) => { const on = Number(b.dataset.s) === s; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
  }

  // ------------------------------------------------------------ the hand
  function nudge(n) {
    n.id = nextNudge++; n.t = world.tick;
    nudges.push(n);
    applyNudge(world, lens, n);
    lastSeenId = lastId();
    const last = world.events[world.events.length - 1];
    if (last?.nudge === n.id) toast(last.text, true);
    save(); dirty = true;
  }
  function removeNudge(id) {
    const n = nudges.find((x) => x.id === id);
    if (!n || n.removed) return;
    n.removed = true;
    const target = world.tick;
    let from = null;
    for (const [t, cp] of checkpoints) if (t <= n.t && (!from || t > from.tick)) from = cp;
    for (const t of [...checkpoints.keys()]) if (t > n.t) checkpoints.delete(t);
    world = runTo(lens, seed, nudges, target, undefined, from);
    lastSeenId = lastId();
    // the city feels the rewind
    nudge({ type: 'ripple', undo: id });
    toast(`Took back touch #${id}. The city ran again without it.`, true);
  }
  function describe(n) {
    const who = n.being ? B(n.being)?.name ?? 'someone' : '';
    const where = n.place ? P(n.place)?.name ?? 'somewhere' : '';
    switch (n.type) {
      case 'move': return `Dropped ${who} at the ${where}`;
      case 'fortune': return n.amount >= 0 ? `Gave ${who} $${n.amount}` : `Took $${-n.amount} from ${who}`;
      case 'rumor': return `Started a ${n.claim === 'good' ? 'good' : 'bad'} rumor about ${who}`;
      case 'luck': return n.kind === 'fire' ? `Set the ${where} on fire` : `Sent a boom to the ${where}`;
      case 'ripple': return `Took back touch #${n.undo}; the city felt it`;
      case 'design': return n.spec ? `Gave ${who} a new look` : `Gave ${who} their own look back`;
      case 'possess': return `Took over ${who}`;
      case 'release': return 'Let go';
      case 'walk': return `Walked to the ${where}`;
      case 'act': return `${n.kind} with ${B(n.target)?.name ?? 'someone'}`;
      case 'solo': return `${n.act}`;
      case 'perk': return `Chose ${lens.perkIndex[n.option]?.name ?? n.option}`;
      case 'wish': return `Wished: "${n.text}" (${n.readAs ?? 'read by the city'})`;
      default: return n.type;
    }
  }

  // ------------------------------------------------------------ clock
  const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  function dateOf(tick) {
    const d = new Date(Date.UTC(lens.epoch.year, lens.epoch.month, lens.epoch.day + dayOf(tick)));
    return `${DOW[dayOf(tick) % 7]}, ${d.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' })} ${d.getUTCDate()}`;
  }
  function timeOf(tick) {
    const h = hourOf(tick), m = (tick % 6) * 10;
    return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
  }
  const stamp = (t) => `Day ${dayOf(t) + 1} · ${timeOf(t)}`;
  let clockShown = '';
  function setClock() {
    const t = timeOf(world.tick), d = `${dateOf(world.tick)} · 1924`;
    if (t + d === clockShown) return;
    clockShown = t + d; $('#clk-t').textContent = t; $('#clk-d').textContent = d;
  }

  // ------------------------------------------------------------ map drawing
  const cv = $('#map'), ctx = cv.getContext('2d');
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let view = { s: 10, ox: 0, oy: 0 }, dirty = true, drag = null;
  let city = null; // the 3D street view, when the device can draw it
  const cam3 = { cx: null, cy: null, z: CFG.zoom3d.start }; // where the street view looks, in map cells
  // the offline Play client stays 2D (the guard checks it has no URL text); web, friends and the sprint demo get 3D
  const ALLOW_3D = !(import.meta.env.MODE !== 'demo' && import.meta.env.VITE_TARGET === 'play');
  // the drop-in street needs its asset folder (public/street), which only the hosted build serves
  const STREET_OK = CFG.street && ALLOW_3D && import.meta.env.MODE !== 'demo' && import.meta.env.VITE_TARGET !== 'play';
  // The character inspector (web/inspect/) is a diagnostic tool that only the GitHub Pages testing build carries.
  // VITE_INSPECT is a build-time constant ('1' only in build:pages, see vite.config.ts), so every other bundle drops
  // the import and the menu entries (tests/inspect_bundles.test.mjs).
  const INSPECT = import.meta.env.VITE_INSPECT === '1' && STREET_OK;
  let inspector = null;
  function openInspect(id) {
    if (!INSPECT) return;
    if (inspector?.open) { if (id != null) inspector.pick(id); return; }
    street?.setPaused(true);
    import('./inspect/inspector.js').then(({ openInspector }) => {
      inspector = openInspector({
        base: `${import.meta.env.BASE_URL}street/`, world: () => world, id, street: () => street,
        people: () => world.beings.filter((x) => !x.gone && x.age >= world.tuning.life.adultAge).map((x) => ({ id: x.id, name: x.name })).sort((a, b) => a.name.localeCompare(b.name)),
        inPlace: (who) => { const b = B(who); if (!b) return false; if (!$('#intro').hidden) { $('#intro').hidden = true; setSpeed(1); } select('being', who); setView('behind', b); street?.follow(who); street?.select(who); return true; },
        stage: () => street?.setPaused(true),
        onClose: () => { inspector = null; street?.setPaused(viewMode === 'city'); },
      });
    }).catch((err) => toast(`The inspector didn't load: ${String(err?.message || err).slice(0, 80)}`));
  }
  // The character designer (web/character/): a player feature in every build, loaded only when opened. With the
  // street's assets it shapes the real townsperson (web/character/build.js, which the Play bundle never carries: no
  // network code there); without them a stand-in figure shows proportions and colours. Apply is a 'design' nudge.
  let designer = null;
  function openDesign(id, opts = {}) {
    if (designer?.open) return;
    const b = id != null ? B(id) : null;
    street?.setPaused(true);
    const assets = STREET_OK ? () => import('./character/build.js') : null;
    import('./character/designer.js').then(async ({ openDesigner }) => {
      const base = STREET_OK ? `${import.meta.env.BASE_URL}street/` : null;
      let cast = [], who = null, options = {}, labels = {};
      if (assets) { try { const m = await assets(); cast = await m.castList(base); ({ options, labels } = await m.wardrobeOptions(base)); if (b) who = { id: b.id, name: b.name, model: m.modelFor(b, cast) }; } catch { cast = []; } }
      if (b && !who) who = { id: b.id, name: b.name, model: null };
      designer = openDesigner({
        stage: STREET_OK ? () => import('./character/stage3d.js') : () => import('./character/stage2d.js'),
        base, assets, cast, who, options, labels, design: opts.blank ? null : (b && world.designs?.[b.id]) || null,
        people: () => world.beings.filter((x) => !x.gone).map((x) => ({ id: x.id, name: x.name, model: '' })).sort((p, q) => p.name.localeCompare(q.name)),
        onApply: (whoId, spec) => { nudge({ type: 'design', being: whoId, spec }); toast(`${B(whoId)?.name ?? 'They'} has a new look`, true); render(); },
        onClose: () => { designer = null; street?.setPaused(viewMode === 'city'); },
      });
    }).catch((err) => toast(`The designer didn't load: ${String(err?.message || err).slice(0, 80)}`));
  }
  setDesignSource(() => world?.designs);
  // ------------------------------------------------------------ camera views: the city from above, or down on the street
  // 'city' is the tilt-shift city (city3d.js); 'behind' (raised chase camera) and 'pov' (their eyes) are the live street.
  let street = null, streetSeq = 0, viewMode = 'city', wantMode = null;
  let padOn = false, padIn = { t: 0, s: 0 }; // the driving pad (Controls), and which of its buttons are held
  // Moving on the street: the stick (thumb down on one side, drag) or tap to go; which side the stick is on; whether the
  // Walk/Run/Stop pill shows with the stick (web/stick_input.js), kept on this device like the flip setting
  const store = () => { try { return localStorage; } catch { return null; } };
  let stickPrefs = loadStickPrefs(store(), CFG.storageKey + '.stick');
  let sheet = CFG.sheetStart, sheetOpen = 1; // the panel height (0 = tucked away); set up with setSheet below
  const streetCast = () => world.beings.filter((x) => !x.gone && x.age >= world.tuning.life.adultAge).map((x) => ({ id: x.id, being: x }));
  function followTarget() {
    const ok = (b) => b && !b.gone && b.age >= world.tuning.life.adultAge;
    if (sel?.kind === 'being' && ok(B(sel.id))) return B(sel.id);
    if (world.possessed != null && ok(B(world.possessed))) return B(world.possessed);
    return world.beings.find(ok) || null;
  }
  function showViewButtons() {
    document.querySelectorAll('#views button').forEach((b) => { b.classList.toggle('on', b.dataset.v === viewMode); b.setAttribute('aria-pressed', String(b.dataset.v === viewMode)); });
    const f = street && viewMode !== 'city' ? B(street.following) : null;
    $('#streetname').textContent = f ? f.name : ''; $('#streetname').hidden = !f;
  }
  function setView(v, who) {
    if (!STREET_OK && v !== 'city') return;
    viewMode = v; closeMenu(); $('#gait').hidden = !gaitPillShown(stickPrefs, v); $('#lift').hidden = v !== 'explore'; $('#zbar').hidden = v === 'city'; $('#ctrlbtn').hidden = v === 'city'; showMm(); showPad(street?.state); // the explorer jumps where you tap and rises or sinks: no Walk/Run/Stop
    const el = $('#street'), city2d = v === 'city';
    el.hidden = city2d; $('#map').hidden = !city2d; $('#zoom').hidden = !city2d || !city; if (!city2d) $('#hint').hidden = true;
    if (city2d) {
      if (oneView()) { streetSeq++; street?.dispose(); street = null; $('#streetwait').hidden = true; if (!city) makeCity(); } // phones: free the street before the city comes back
      else street?.setPaused(true);
      showViewButtons(); layout(); return;
    }
    if (!street && streetSeq && !who && !$('#streetwait').hidden) { wantMode = v; showViewButtons(); return; } // still loading: apply when it lands
    const b = who || (street ? null : followTarget());
    if (street && (!b || street.has(b.id))) { street.setPaused(false); street.setMode(v); if (b) street.follow(b.id); street.select(sel?.kind === 'being' ? sel.id : null); showViewButtons(); return; }
    mountLive(b || followTarget(), v);
  }
  function mountLive(b, mode) {
    if (!b) { setView('city'); toast('Nobody is out on the street right now.'); return; }
    const tok = ++streetSeq, el = $('#street');
    street?.dispose(); street = null; wantMode = null;
    if (oneView() && city) { cityGen++; city.dispose(); city = null; $('#mapwrap').classList.remove('three'); } // phones: free the city before the street loads
    $('#streetwait').hidden = false; showViewButtons();
    // the import sits behind build-time constants so the Play and demo bundles never contain the street code
    if (import.meta.env.VITE_TARGET !== 'play' && import.meta.env.MODE !== 'demo') {
      import('./street_view.js').then(({ mountStreet }) => mountStreet(el, {
        base: `${import.meta.env.BASE_URL}street/`, being: b, world: () => world, mode, stick: stickPrefs, walls: wallMode, minimap: mmPrefs, zooms, onZoom: (z) => { zooms = z; try { localStorage.setItem(CFG.storageKey + '.zoom', JSON.stringify(z)); } catch {} }, timeScale: () => Math.min(speed, CFG.streetMaxSpeed),
        streetsX: STREETS.x, streetsY: STREETS.y, short: SHORT, // the real town, as the City view draws it
        hour: () => hourOf(world.tick) + (world.tick % 6) / 6,
        onDoor: (d) => openDoor(d),
        onMoved: (s) => showGait(s),
        onThing: (t) => openThing(t),
        onReady: () => { if (tok === streetSeq) $('#streetwait').hidden = true; },
        onLost: () => { if (tok !== streetSeq) return; streetSeq++; street?.dispose(); street = null; setView('city'); toast('The street view ran out of memory on this device.'); },
        onInside: (pl) => { closeMenu(); if (pl) toast(`Inside the ${SHORT[P(pl.id)?.key] ?? pl.name}`, true); },
        onPick: (id, how) => {
          if (INSPECT && inspector?.open) { inspector.pick(id); street?.select(id); return; } // inspecting: a tap picks who
          if (how?.inside) { openPerson(id); return; } // in a room: a small menu (chat, look, walk with)
          // tap once to look inside someone; tap them again to walk with them
          if (sel?.kind === 'being' && sel.id === id) { street?.follow(id); showViewButtons(); }
          else { select('being', id); if (sheet === 0) setSheet(1); }
          street?.select(id);
        },
      }))
        .then((s) => { if (tok !== streetSeq) s.dispose(); else { street = s; s.setInvert(flip.x, flip.y); playAct(); s.select(sel?.kind === 'being' ? sel.id : null); if (wantMode && wantMode !== 'city') s.setMode(wantMode); wantMode = null; if (viewMode === 'city') s.setPaused(true); showViewButtons(); } })
        .catch((err) => { console.warn('street view unavailable', err); if (tok !== streetSeq) return; $('#streetwait').hidden = true; setView('city'); toast(`The street didn't load: ${String(err?.message || err).slice(0, 80)}`); }); // the reason shows, for UAT reports
    }
  }
  /** A door in the town was tapped (d.x, d.z: the pavement in front of it): what you can do there. */
  function openDoor(d) {
    const p = P(d.place.id); if (!p) return;
    if (d.inside) { openMenu(SHORT[p.key] ?? p.name, [{ label: 'Go out', run: () => { closeMenu(); street?.leave(); } }]); return; }
    const me = world.possessed != null ? B(world.possessed) : null, following = street?.following;
    const acts = [];
    acts.push({ label: 'Go in', run: () => {
      closeMenu();
      if (me && following === me.id && street?.mode !== 'explore') { nudge({ type: 'walk', place: p.id }); toast(`${me.name.split(' ')[0]} heads into the ${SHORT[p.key] ?? p.name}`, true); } // your person: the sim sends them too
      street?.goIn(p.id);
    } });
    acts.push({ label: 'Look inside', run: () => { closeMenu(); select('place', p.id); if (sheet === 0) setSheet(1); } });
    openMenu(SHORT[p.key] ?? p.name, acts);
  }
  /** A vehicle or a ladder was tapped: its verbs (Drive, Ride along, Get out, Climb). */
  function openThing(t) {
    openMenu(t.title, t.verbs.map((v) => ({ label: v.label, run: () => { closeMenu(); street?.act(t.kind, t.id, v.id); } })));
  }
  /** Someone tapped in a room: chat with them (as the person you are), look them over, or walk with them. */
  function openPerson(id) {
    const b = B(id); if (!b) return;
    const me = world.possessed != null ? B(world.possessed) : null, acts = [];
    if (me && me.id !== id && me.at != null && me.at === b.at) acts.push({ label: 'Chat', run: () => { closeMenu(); nudge({ type: 'act', kind: 'chat', target: id }); toast(`${me.name.split(' ')[0]} chats with ${b.name.split(' ')[0]}`, true); } });
    acts.push({ label: 'Look', run: () => { closeMenu(); select('being', id); street?.select(id); if (sheet === 0) setSheet(1); } });
    if (b.age >= world.tuning.life.adultAge) acts.push({ label: 'Walk with', run: () => { closeMenu(); select('being', id); street?.follow(id); showViewButtons(); } });
    acts.push({ label: 'Design', run: () => { closeMenu(); openDesign(id); } });
    acts.push({ label: 'New character', run: () => { closeMenu(); openDesign(id, { blank: true }); } });
    if (INSPECT && b.age >= world.tuning.life.adultAge) acts.push({ label: 'Inspect', run: () => { closeMenu(); openInspect(id); } });
    street?.select(id);
    openMenu(b.name, acts);
  }
  function openMenu(title, acts) {
    const m = $('#streetmenu'); m.replaceChildren();
    const h = document.createElement('b'); h.textContent = title; m.append(h);
    for (const [i, a] of acts.entries()) { const bt = document.createElement('button'); bt.className = i ? 'pill alt' : 'pill'; bt.textContent = a.label; bt.addEventListener('click', a.run); m.append(bt); }
    const x = document.createElement('button'); x.className = 'x'; x.setAttribute('aria-label', 'Close'); x.textContent = '×'; x.addEventListener('click', closeMenu); m.append(x);
    m.hidden = false;
  }
  function closeMenu() { $('#streetmenu').hidden = true; }
  /** Walk / Run / Stop for whoever you're moving on the street. */
  function showGait(s) { showPad(s); document.querySelectorAll('#gait button').forEach((b) => { const on = b.dataset.g === (s?.gait ?? 'walk'); b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); }); }
  document.querySelectorAll('#gait button').forEach((b) => b.addEventListener('click', () => { street?.setGait(b.dataset.g); showGait(street?.state); }));
  // Walls Up / Cutaway / Down (web/walls.js), like The Sims: one button cycles them; kept on this device like the flip setting
  let wallMode = 'up';
  try { wallMode = wallModeOf(localStorage.getItem(CFG.storageKey + '.walls')); } catch {}
  const WALL_WORDS = { up: 'up', cutaway: 'cutaway', down: 'down' }, WALL_ICONS = { up: 'wallsup', cutaway: 'wallscut', down: 'wallsdown' };
  function showWalls() { const b = $('#wallsbtn'); if (!b) return; b.dataset.w = wallMode; b.setAttribute('aria-label', `Walls: ${WALL_WORDS[wallMode]}`); b.title = `Walls: ${WALL_WORDS[wallMode]}`; b.innerHTML = ic(WALL_ICONS[wallMode]); b.hidden = !STREET_OK; }
  function setWalls(m) { wallMode = wallModeOf(m); try { localStorage.setItem(CFG.storageKey + '.walls', wallMode); } catch {} street?.setWalls(wallMode); city?.setWalls?.(wallMode); showWalls(); }
  $('#wallsbtn')?.addEventListener('click', () => { setWalls(nextWallMode(wallMode)); toast(`Walls ${WALL_WORDS[wallMode]}`, true); });
  showWalls();
  // Control settings: flip the drag left/right and up/down (kept on this device)
  let flip = { x: false, y: false };
  try { flip = { ...flip, ...JSON.parse(localStorage.getItem(CFG.storageKey + '.flip') || '{}') }; } catch {}
  function setFlip(next) { flip = next; try { localStorage.setItem(CFG.storageKey + '.flip', JSON.stringify(flip)); } catch {} street?.setInvert(flip.x, flip.y); }
  function setStickPrefs(next) {
    stickPrefs = saveStickPrefs(store(), CFG.storageKey + '.stick', next); street?.setStick(stickPrefs);
    $('#gait').hidden = !gaitPillShown(stickPrefs, viewMode);
  }
  function openControls() {
    const lbl = (k, name) => `${name}: ${flip[k] ? 'flipped' : 'normal'}`, P = stickPrefs;
    openMenu('Controls', [
      { label: `Move with: ${P.move === 'stick' ? 'stick' : 'tap'}`, run: () => { setStickPrefs({ ...P, move: P.move === 'stick' ? 'tap' : 'stick' }); openControls(); } },
      ...(P.move === 'stick' ? [
        { label: `Stick side: ${P.hand}`, run: () => { setStickPrefs({ ...P, hand: P.hand === 'left' ? 'right' : 'left' }); openControls(); } },
        { label: `Walk / Run / Stop: ${P.pill ? 'shown' : 'hidden'}`, run: () => { setStickPrefs({ ...P, pill: !P.pill }); openControls(); } },
      ] : []),
      { label: lbl('x', 'Left / right'), run: () => { setFlip({ ...flip, x: !flip.x }); openControls(); } },
      { label: lbl('y', 'Up / down'), run: () => { setFlip({ ...flip, y: !flip.y }); openControls(); } },
      { label: `Driving pad: ${padOn ? 'on' : 'off'}`, run: () => { setPadOn(!padOn); openControls(); } },
      { label: `Walls: ${WALL_WORDS[wallMode]}`, run: () => { setWalls(nextWallMode(wallMode)); openControls(); } },
      { label: `Map in Behind / Eyes: ${mmPrefs.street ? 'shown' : 'hidden'}`, run: () => { setMm({ street: !mmPrefs.street }); openControls(); } },
      { label: `Map turns: ${mmPrefs.north ? 'north up' : 'with you'}`, run: () => { setMm({ north: !mmPrefs.north }); openControls(); } },
    ]);
  }
  // Driving: tap a spot on the road to drive there; the pad (pedals and steering, held down) is optional, kept on this device
  try { padOn = localStorage.getItem(CFG.storageKey + '.pad') === '1'; } catch {}
  function setPadOn(v) { padOn = !!v; try { localStorage.setItem(CFG.storageKey + '.pad', padOn ? '1' : '0'); } catch {} showPad(street?.state); }
  function showPad(s) { $('#pad').hidden = !(padOn && s?.aboard === 'driver' && viewMode !== 'city'); }
  document.querySelectorAll('#pad button').forEach((b) => {
    const k = b.dataset.t != null ? 't' : 's', val = Number(b.dataset.t ?? b.dataset.steer);
    const down = (e) => { e.preventDefault(); b.setPointerCapture?.(e.pointerId); padIn[k] = val; b.classList.add('on'); street?.pad(padIn.t, padIn.s); };
    const up = () => { if (padIn[k] === val) padIn[k] = 0; b.classList.remove('on'); street?.pad(padIn.t, padIn.s); };
    b.addEventListener('pointerdown', down); b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up); b.addEventListener('lostpointercapture', up);
  });
  $('#ctrlbtn').addEventListener('click', () => ($('#streetmenu').hidden ? openControls() : closeMenu()));
  // Clear display: hide every control and card so nothing sits in the player's line of sight; the same button brings them back
  $('#cleanbtn').addEventListener('click', () => { const on = !$('#game').classList.contains('clean'); $('#game').classList.toggle('clean', on); $('#cleanbtn').setAttribute('aria-pressed', String(on)); $('#cleanbtn').setAttribute('aria-label', on ? 'Show the controls' : 'Clear the display'); });
  // Explore's up/down arrows: hold to glide, tap to nudge (street_view STREET.lift); the zoom bar: hold to zoom (every street view)
  const holdButton = (b, on, off, tap) => {
    let t0 = 0;
    b.addEventListener('pointerdown', (e) => { e.preventDefault(); b.setPointerCapture?.(e.pointerId); t0 = performance.now(); on(); b.classList.add('on'); });
    const up = () => { if (!t0) return; const quick = performance.now() - t0 < CFG.holdTapMs; t0 = 0; off(); b.classList.remove('on'); if (quick) tap?.(); };
    b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up); b.addEventListener('lostpointercapture', up);
  };
  document.querySelectorAll('#lift button').forEach((b) => { const d = Number(b.dataset.dir); holdButton(b, () => street?.liftHold(d), () => street?.liftHold(0)); }); // a quick press nudges (street_view)
  document.querySelectorAll('#zbar button').forEach((b) => { const d = Number(b.dataset.z); holdButton(b, () => street?.zoomHold(d), () => street?.zoomHold(0)); });
  // the minimap: on in Explore by default, an option in Behind and Eyes, north-up or turning with you; kept on this device
  let mmPrefs = { explore: true, street: false, north: false };
  try { mmPrefs = { ...mmPrefs, ...JSON.parse(localStorage.getItem(CFG.storageKey + '.minimap') || '{}') }; } catch {}
  let zooms = {}; try { zooms = JSON.parse(localStorage.getItem(CFG.storageKey + '.zoom') || '{}') || {}; } catch {}
  const mmKey = () => (viewMode === 'explore' ? 'explore' : 'street');
  function showMm() { const b = $('#mmbtn'); const on = !!mmPrefs[mmKey()]; b.hidden = viewMode === 'city' || !STREET_OK; b.setAttribute('aria-pressed', String(on)); b.setAttribute('aria-label', on ? 'Hide the map' : 'Show the map'); }
  function setMm(next) { mmPrefs = { ...mmPrefs, ...next }; try { localStorage.setItem(CFG.storageKey + '.minimap', JSON.stringify(mmPrefs)); } catch {} street?.setMinimap(mmPrefs); showMm(); }
  $('#mmbtn').addEventListener('click', () => setMm({ [mmKey()]: !mmPrefs[mmKey()] }));

  /** "Walk with them": go down to the street behind this person (or through their eyes, if that's the view) */
  let pendingAct = null; // an event to act out once the street is up (Watch)
  function playAct() { if (pendingAct && street) { street.perform?.(pendingAct); pendingAct = null; } }
  function walkWith(b) { if (!b) return; if (sheet && matchMedia(CFG.phoneQuery).matches) setSheet(0); setView(viewMode === 'pov' ? 'pov' : 'behind', b); } // phones: tuck the panel so the street is full screen
  document.querySelectorAll('#views button').forEach((bt) => bt.addEventListener('click', () => setView(bt.dataset.v)));
  { const b = import.meta.env.VITE_BUILD; $('#build').textContent = b || ''; $('#build').hidden = !b; if (b) console.info('World Builder', b); } // build stamp for UAT
  if (!STREET_OK) $('#views').hidden = true; // the street needs its asset folder: only the hosted build has one
  function layout() {
    if (!cv.getBoundingClientRect().width || !cv.getBoundingClientRect().height) return; // hidden (on the street): keep the city camera where it was
    const r = cv.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const L = world.land, pad = 8;
    const k = city ? city.k : 1, roof = city ? CFG.roofroom * city.kc : 0; // in 3D, ground y is foreshortened and roofs rise above it
    let s = Math.min((r.width - pad * 2) / L.w, (r.height - pad * 2) / (L.h * k + roof));
    let ox = (r.width - L.w * s) / 2, oy = (r.height - L.h * s * k + roof * s) / 2;
    const rideId = world.possessed ?? (ride && sel?.kind === 'being' ? sel.id : null);
    if (city && (rideId == null || !B(rideId))) {
      const fitW = (r.width - pad * 2) / L.w;
      s = Math.max(s, fitW) * cam3.z;
      if (cam3.cx == null) { cam3.cx = L.w / 2; cam3.cy = L.h * 0.38; } // open on downtown
      ox = r.width / 2 - cam3.cx * s; oy = r.height / 2 - cam3.cy * s * k;
      const cw = L.w * s, ch = L.h * s * k;
      ox = cw > r.width ? Math.min(0, Math.max(r.width - cw, ox)) : (r.width - cw) / 2;
      oy = ch > r.height ? Math.min(roof * s, Math.max(r.height - ch, oy)) : (r.height - ch + roof * s) / 2;
      cam3.cx = (r.width / 2 - ox) / s; cam3.cy = (r.height / 2 - oy) / (s * k); // keep the centre honest after clamping
    } else if (rideId != null && B(rideId)) {
      const b = B(rideId), z = world.possessed != null ? 2.1 : 2.4;
      s *= z;
      ox = r.width / 2 - b.x * s; oy = r.height / 2 - b.y * s * k;
      // keep the city filling the view: never show empty ground past its edges when it is big enough to fill
      const cw = L.w * s, ch = L.h * s * k;
      ox = cw > r.width ? Math.min(0, Math.max(r.width - cw, ox)) : (r.width - cw) / 2;
      oy = ch > r.height ? Math.min(0, Math.max(r.height - ch, oy)) : (r.height - ch) / 2;
    }
    view = { s, ox, oy, w: r.width, h: r.height, dpr, k };
    dirty = true;
  }
  const sx = (x) => view.ox + x * view.s, sy = (y) => view.oy + y * view.s * (view.k ?? 1);

  const landImg = art.landCache();
  function drawLand() {
    const L = world.land;
    const moving = world.possessed != null || (ride && sel?.kind === 'being'); // the view follows someone every frame: paint directly
    const img = moving ? null : landImg(view.w, view.h, view.dpr ?? 1, [view.w, view.h, view.s, view.ox, view.oy, view.dpr, L.level.toFixed(3)].join(','), paintLand);
    if (img) ctx.drawImage(img, 0, 0, view.w, view.h); else paintLand(ctx);
  }
  function paintLand(ctx) {
    const L = world.land, s = view.s;
    for (let y = 0; y < L.h; y++) for (let x = 0; x < L.w; x++) {
      const h = L.height[y * L.w + x];
      if (h < L.level) {
        const deep = Math.min(1, (L.level - h) * 8);
        ctx.fillStyle = `rgb(${Math.round(110 - deep * 50)},${Math.round(165 - deep * 50)},${Math.round(180 - deep * 30)})`;
      } else {
        const k = Math.min(1, h / 0.95);
        ctx.fillStyle = `rgb(${Math.round(196 + k * 40)},${Math.round(208 + k * 18)},${Math.round(176 + k * 22)})`;
      }
      ctx.fillRect(sx(x), sy(y), s + 0.6, s + 0.6);
    }
    // streets
    ctx.fillStyle = '#efe8d4';
    const rw = TOWN.road.width, rx = TOWN.road.startX; // as wide as the street views' roads, centred on each street line
    for (const x of STREETS.x) ctx.fillRect(sx(x + 0.45 - rw / 2), sy(0), s * rw, L.h * s);
    for (const y of STREETS.y) ctx.fillRect(sx(rx), sy(y + 0.45 - rw / 2), (L.w - rx) * s, s * rw);
    ctx.strokeStyle = '#d9b45b55'; ctx.lineWidth = 1;
    for (const x of STREETS.x) { ctx.beginPath(); ctx.moveTo(sx(x + 0.45), sy(0)); ctx.lineTo(sx(x + 0.45), sy(L.h)); ctx.stroke(); }
  }

  function drawPlaces(time) {
    const s = view.s;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const p of world.places) {
      const x = sx(p.x), y = sy(p.y), w = p.w * s, h = p.h * s;
      const home = p.props.includes('home');
      ctx.fillStyle = home ? '#cbbd98' : PLACE_FILL[p.key] ?? '#555';
      ctx.fillRect(x, y, w, h);
      if (home) { ctx.fillStyle = '#b4a47c'; for (let i = 0; i < p.w; i++) ctx.fillRect(x + i * s + s * 0.15, y + s * 0.15, s * 0.7, h - s * 0.3); }
      else art.drawFacade(ctx, p, x, y, w, h, s, PLACE_FILL[p.key] ?? '#555');
      // deco inner rule
      ctx.strokeStyle = sel?.kind === 'place' && sel.id === p.id ? '#e4573d' : '#d9b45b';
      ctx.lineWidth = sel?.kind === 'place' && sel.id === p.id ? 3 : 1.2;
      ctx.strokeRect(x + 2.5, y + 2.5, w - 5, h - 5);
      if (p.burning > 0) {
        const f = 0.55 + 0.25 * Math.sin(time / 120 + p.id);
        ctx.fillStyle = `rgba(240,110,40,${f})`; ctx.fillRect(x, y, w, h);
      }
      if (p.flooded) { ctx.fillStyle = 'rgba(70,130,160,.55)'; ctx.fillRect(x, y, w, h); }
      if (p.closed) {
        ctx.save(); ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip(); ctx.strokeStyle = 'rgba(0,0,0,.35)'; ctx.lineWidth = 3;
        for (let i = -h; i < w; i += 9) { ctx.beginPath(); ctx.moveTo(x + i, y + h); ctx.lineTo(x + i + h, y); ctx.stroke(); }
        ctx.restore();
      }
      if (drag?.over === p.id) { ctx.strokeStyle = '#e4573d'; ctx.lineWidth = 3; ctx.strokeRect(x - 2, y - 2, w + 4, h + 4); }
      const label = SHORT[p.key] ?? p.name;
      const fs = Math.max(11, Math.min(14, s * 1.1));
      ctx.font = `700 ${fs}px -apple-system,system-ui,"Segoe UI",sans-serif`;
      if (ctx.measureText(label).width < w + 18) {
        const ly = y + h - fs * 0.75;
        ctx.lineWidth = 3; ctx.strokeStyle = home ? '#cbbd98' : PLACE_FILL[p.key] ?? '#555';
        ctx.strokeText(label, x + w / 2, ly);
        ctx.fillStyle = home ? '#2a261d' : '#f4efe3';
        ctx.fillText(label, x + w / 2, ly);
      }
    }
  }

  function drawLabels() {
    const fs = Math.max(11, Math.min(13, view.s * 0.9));
    ctx.font = `700 ${fs}px -apple-system,system-ui,"Segoe UI",sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const p of world.places) {
      const label = SHORT[p.key] ?? p.name, x = sx(p.x + p.w / 2), y = sy(p.y + p.h) + fs * 0.9;
      if (ctx.measureText(label).width > p.w * view.s + 30) continue;
      ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(14,30,26,0.85)'; ctx.strokeText(label, x, y);
      ctx.fillStyle = '#f4efe3'; ctx.fillText(label, x, y);
    }
  }
  function drawPeople(alpha, time) {
    const s = view.s, r = Math.max(3.2, Math.min(7, s * 0.42));
    // a brass flash where anyone levels up (the city growing on its own)
    for (let i = world.events.length - 1; i >= 0 && i > world.events.length - 60; i--) {
      const e = world.events[i];
      if (e.type !== 'levelup' || world.tick - e.t > 3 || e.t > world.tick) continue;
      const b = B(e.who[0]); if (!b) continue;
      const k = (world.tick - e.t + (speed > 0 ? Math.min(1, acc) : 1)) / 4;
      ctx.beginPath(); ctx.arc(sx(b.x), sy(b.y), r + 4 + k * 14, 0, 7);
      ctx.strokeStyle = `rgba(217,180,91,${Math.max(0, 0.9 - k)})`; ctx.lineWidth = 2; ctx.stroke();
    }
    for (const b of world.beings) {
      if (b.gone || drag?.id === b.id) continue;
      const pp = prevPos.get(b.id) ?? [b.x, b.y];
      const x = sx(pp[0] + (b.x - pp[0]) * alpha), y = sy(pp[1] + (b.y - pp[1]) * alpha);
      if (b.awareness >= 3) {
        ctx.beginPath(); ctx.arc(x, y, r + 3 + Math.sin(time / 300 + b.id) * 1.2, 0, 7);
        ctx.fillStyle = b.fork === 'partner' ? 'rgba(123,216,143,.5)' : b.fork === 'wary' ? 'rgba(143,179,255,.45)' : 'rgba(217,180,91,.45)'; ctx.fill();
      }
      if (!city) {
        ctx.beginPath(); ctx.arc(x, y, r, 0, 7);
        ctx.fillStyle = GROUP[b.job] ?? '#888'; ctx.fill();
        ctx.lineWidth = 1.5; ctx.strokeStyle = '#1d1b17'; ctx.stroke();
      }
      const head = city ? city.heightPx(city.personHeight * (b.age < 16 ? 0.7 : 1), view) : 0;
      if (b.tags.includes('stranger') && !city) { ctx.beginPath(); ctx.arc(x, y, r * 0.4, 0, 7); ctx.fillStyle = '#1d1b17'; ctx.fill(); }
      if (b.possessedTimes && b.id !== world.possessed) { ctx.beginPath(); ctx.arc(x, y, r + 2.5, 0, 7); ctx.lineWidth = 1.5; ctx.strokeStyle = '#e4573d'; ctx.stroke(); }
      if (follows.has(b.id)) star(x, y - head - r - 6, 5);
      if (sel?.kind === 'being' && sel.id === b.id) {
        ctx.beginPath(); ctx.arc(x, y, r + 5, 0, 7); ctx.lineWidth = 2.5; ctx.strokeStyle = '#e4573d'; ctx.stroke();
        nameTag(b.name, x, y - head - r - (follows.has(b.id) ? 18 : 10));
      }
    }
    if (drag?.lifted) {
      const b = B(drag.id);
      ctx.beginPath(); ctx.arc(drag.x, drag.y + 10, r * 1.4, 0, 7); ctx.fillStyle = 'rgba(0,0,0,.25)'; ctx.fill();
      ctx.beginPath(); ctx.arc(drag.x, drag.y - 6, r * 1.6, 0, 7); ctx.fillStyle = GROUP[b.job] ?? '#888'; ctx.fill();
      ctx.lineWidth = 2; ctx.strokeStyle = '#e4573d'; ctx.stroke();
      nameTag(b.name + (drag.over ? ' → ' + (SHORT[P(drag.over).key] ?? P(drag.over).name) : ''), drag.x, drag.y - r * 1.6 - 16);
    }
  }
  function star(x, y, r) {
    ctx.beginPath();
    for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + (i * Math.PI) / 5, rr = i % 2 ? r * 0.45 : r; ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); }
    ctx.closePath(); ctx.fillStyle = '#d9b45b'; ctx.fill(); ctx.strokeStyle = '#1d1b17'; ctx.lineWidth = 1; ctx.stroke();
  }
  function nameTag(text, x, y) {
    ctx.font = '600 13px system-ui,sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const w = ctx.measureText(text).width + 20;
    const cx = Math.max(w / 2 + 4, Math.min(view.w - w / 2 - 4, x));
    ctx.fillStyle = 'rgba(22,24,29,.86)'; ctx.beginPath(); ctx.roundRect(cx - w / 2, y - 12, w, 24, 12); ctx.fill();
    ctx.fillStyle = '#f5f5f7'; ctx.fillText(text, cx, y);
  }

  function draw(alpha, time) {
    if (ride || world.possessed != null) layout();
    if (city) {
      const focus = world.possessed != null ? B(world.possessed) : sel?.kind === 'being' ? B(sel.id) : null;
      city.render(world, view, time, (b) => { const pp = prevPos.get(b.id) ?? [b.x, b.y]; return [pp[0] + (b.x - pp[0]) * alpha, pp[1] + (b.y - pp[1]) * alpha, b.at !== b.goal, drag?.lifted && drag.id === b.id]; }, focus ? 1 - sy(focus.y) / view.h : 0.5);
      ctx.clearRect(0, 0, view.w, view.h);
      drawLabels(); drawPeople(alpha, time);
      you.drawOverlay(ctx, sx, sy, time);
      if (art.isRaining(world.land)) art.drawRain(ctx, view, time, reduceMotion);
      return;
    }
    ctx.fillStyle = '#0e3a34'; ctx.fillRect(0, 0, view.w, view.h);
    drawLand(); drawPlaces(time); drawPeople(alpha, time);
    you.drawOverlay(ctx, sx, sy, time);
    // night falls over the city
    const h = hourOf(world.tick) + (world.tick % 6) / 6;
    const dark = art.darkness(h);
    if (dark > 0) {
      ctx.fillStyle = `rgba(10,20,40,${dark})`; ctx.fillRect(0, 0, view.w, view.h);
      // lamps come on where people are: drawn above the dark so they glow
      const inside = new Map();
      for (const b of world.beings) if (!b.gone && b.at != null) inside.set(b.at, (inside.get(b.at) ?? 0) + 1);
      art.drawLights(ctx, world.places, (p) => inside.get(p.id) ?? 0, dark, sx, sy, view.s);
    }
    if (art.isRaining(world.land)) art.drawRain(ctx, view, time, reduceMotion);
  }

  // ------------------------------------------------------------ input: tap, hold, drag, drop
  function hitBeing(px, py) {
    let best = null, bd = 18;
    for (const b of world.beings) {
      if (b.gone) continue;
      const d = Math.hypot(sx(b.x) - px, sy(b.y) - (city ? city.heightPx(city.personHeight, view) * 0.45 : 0) - py); // 3D: aim at the body, not the feet
      if (d < bd) { bd = d; best = b; }
    }
    return best;
  }
  function hitPlace(px, py) {
    const x = (px - view.ox) / view.s, y = (py - view.oy) / (view.s * (view.k ?? 1));
    return world.places.find((p) => x >= p.x && x <= p.x + p.w && y >= p.y && y <= p.y + p.h);
  }
  const pt = (e) => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const touches = new Map();
  let pinch = null;
  cv.addEventListener('pointerdown', (e) => {
    $('#hint').hidden = true;
    const [x, y] = pt(e);
    touches.set(e.pointerId, [x, y]);
    if (city && touches.size === 2) { const [a, c] = [...touches.values()]; pinch = { d: Math.hypot(a[0] - c[0], a[1] - c[1]), z: cam3.z }; if (drag) clearTimeout(drag.timer); drag = null; return; }
    const b = hitBeing(x, y);
    drag = { id: b?.id ?? null, x0: x, y0: y, x, y, lifted: false, over: null, pan: !b && !!city && world.possessed == null, panned: false };
    if (b) drag.timer = setTimeout(() => { if (drag && !drag.lifted) { drag.lifted = true; navigator.vibrate?.(15); dirty = true; } }, 320);
    cv.setPointerCapture(e.pointerId);
  });
  cv.addEventListener('pointermove', (e) => {
    const [x, y] = pt(e);
    if (touches.has(e.pointerId)) touches.set(e.pointerId, [x, y]);
    if (pinch && touches.size === 2) { const [a, c] = [...touches.values()]; zoom3d(pinch.z * Math.hypot(a[0] - c[0], a[1] - c[1]) / Math.max(1, pinch.d)); return; }
    if (!drag) return;
    if (drag.pan && (drag.panned || Math.hypot(x - drag.x0, y - drag.y0) > 6)) {
      drag.panned = true; ride = false;
      cam3.cx -= (x - drag.x) / view.s; cam3.cy -= (y - drag.y) / (view.s * view.k);
      drag.x = x; drag.y = y; layout(); return;
    }
    drag.x = x; drag.y = y;
    if (drag.id && !drag.lifted && Math.hypot(x - drag.x0, y - drag.y0) > 10) drag.lifted = true;
    if (drag.lifted) { drag.over = hitPlace(x, y)?.id ?? null; dirty = true; }
  });
  cv.addEventListener('pointerup', (e) => {
    touches.delete(e.pointerId); if (touches.size < 2) pinch = null;
    if (!drag) return;
    clearTimeout(drag.timer);
    const d = drag; drag = null;
    if (d.panned) { dirty = true; return; }
    if (d.lifted) {
      if (d.over) { nudge({ type: 'move', being: d.id, place: d.over }); select('being', d.id); }
    } else {
      const b = hitBeing(d.x, d.y);
      if (b) select('being', b.id);
      else {
        const p = hitPlace(d.x, d.y);
        if (p && world.possessed != null) { nudge({ type: 'walk', place: p.id }); toast(`Walking to the ${p.name}`, true); setTab('you'); }
        else if (p) select('place', p.id);
        else if (world.possessed == null) { sel = null; ride = false; layout(); render(); }
      }
    }
    dirty = true;
  });
  cv.addEventListener('pointercancel', (e) => { touches.delete(e.pointerId); pinch = null; if (drag) clearTimeout(drag.timer); drag = null; dirty = true; });
  function zoom3d(z) { cam3.z = Math.min(CFG.zoom3d.max, Math.max(CFG.zoom3d.min, z)); layout(); }
  cv.addEventListener('wheel', (e) => { if (!city) return; e.preventDefault(); zoom3d(cam3.z * (e.deltaY < 0 ? 1.12 : 1 / 1.12)); }, { passive: false });
  $('#zin').addEventListener('click', () => zoom3d(cam3.z * CFG.zoom3d.step));
  $('#zout').addEventListener('click', () => zoom3d(cam3.z / CFG.zoom3d.step));

  function select(kind, id) {
    if (sel?.kind !== kind || sel?.id !== id) moreOpen = false;
    sel = { kind, id };
    if (kind === 'being' && !coach.looked) { coach.looked = true; saveCoach(); }
    if (kind !== 'being') ride = false;
    street?.select(kind === 'being' ? id : null);
    if (sheet === 0) setSheet(1); // looking inside someone needs the panel
    setTab('look');
    layout();
  }

  // ------------------------------------------------------------ panels
  function setTab(t) {
    if (t !== tab) { moreOpen = false; $('#pane').scrollTop = 0; }
    tab = t;
    document.querySelectorAll('nav button').forEach((b) => { const on = b.dataset.tab === t; b.classList.toggle('on', on); if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
    render();
  }
  // a tab opens the panel when it is tucked away; on a phone, tapping the open tab again tucks it
  document.querySelectorAll('nav button').forEach((b) => b.addEventListener('click', () => {
    if (sheet === 0) { setSheet(sheetOpen); setTab(b.dataset.tab); return; }
    if (b.dataset.tab === tab && matchMedia(CFG.phoneQuery).matches) { setSheet(0); return; }
    setTab(b.dataset.tab);
  }));
  document.querySelectorAll('.speeds button').forEach((b) => b.addEventListener('click', () => setSpeed(Number(b.dataset.s))));

  function linkNames(text, ids) {
    let out = esc(text);
    for (const id of ids ?? []) {
      const b = B(id); if (!b) continue;
      const n = esc(b.name);
      out = out.split(n).join(`<a class="who" data-id="${id}">${n}</a>`);
    }
    return out;
  }
  // ------------------------------------------------------------ small UI pieces
  const cap = (s) => s[0].toUpperCase() + s.slice(1);
  const initials = (n) => String(n ?? '').split(/\s+/).filter(Boolean).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
  const avatar = (b, cls = '') => `<span class="av ${cls}" data-css="--c:${GROUP[b.job] ?? '#888'}" aria-hidden="true">${esc(initials(b.name))}</span>`;
  const openSecs = new Set(CFG.lookOpen);
  // a collapsible row: the header always shows, the body only when open (kept across re-renders and people)
  function sec(id, icon, label, count, body) {
    const open = openSecs.has(id);
    return `<button class="sec" data-act="sec" data-sec="${id}" aria-expanded="${open}">${ic(icon)}<span>${label}</span>${count != null && count !== '' ? `<em>${count}</em>` : ''}${ic('down', 'chev')}</button>${open ? `<div class="secbody">${body()}</div>` : ''}`;
  }
  const NUDGE_ICON = { design: 'you', move: 'hand', fortune: 'give', rumor: 'good', luck: 'boom', ripple: 'undo', possess: 'you', release: 'out', wish: 'hand' };

  function paper() {
    const evs = world.events.filter((e) => e.weight >= CFG.paperMinWeight || e.nudge || (paperMine && e.who?.some((id) => follows.has(id))))
      .filter((e) => !paperMine || e.who?.some((id) => follows.has(id)) || e.nudge).slice(-80).reverse();
    const souls = world.beings.filter((b) => !b.gone).length;
    return `<div class="mast"><b>The Daily Clarion</b><span>${esc(dateOf(world.tick))}, 1924 · ${souls} souls · ${world.roles.mayor ? 'Mayor ' + esc(B(world.roles.mayor)?.name) : 'No mayor yet'}</span></div>
      <div class="segline" role="group" aria-label="Stories"><button class="${paperMine ? '' : 'on'}" data-act="paperAll" aria-pressed="${!paperMine}">Whole city</button><button class="${paperMine ? 'on' : ''}" data-act="paperMine" aria-pressed="${paperMine}">${ic('starf')}My people · ${follows.size}</button></div>
      ${evs.length ? evs.map((e) => `<div class="story ${e.weight >= 3.5 ? 'big' : ''} ${e.nudge ? 'hand' : ''}"><time>${stamp(e.t)}${e.nudge ? ' · your hand' : ''}</time><p>${linkNames(e.text, e.who)}</p></div>`).join('') : `<p class="empty">${paperMine ? 'Star someone and their story collects here.' : 'Nothing yet. The city is waking up.'}</p>`}`;
  }

  function recentDrama(b) { return b.memories.filter((m) => world.tick - m.t < 2 * TICKS_PER_DAY).reduce((s, m) => s + Math.abs(m.valence ?? 0) * (m.weight ?? 1), 0) + b.oddities * 0.5; }
  function people() {
    const q = peopleQuery.toLowerCase();
    let list = world.beings.filter((b) => !b.gone && (!q || b.name.toLowerCase().includes(q) || (b.job ?? '').includes(q)));
    const key = { champs: () => 0, yours: (b) => -(b.possessedTimes ? 1000 + totalLevel(b) : 0), watch: (b) => -recentDrama(b), level: (b) => -totalLevel(b), rising: (b) => -Object.values(b.skills).reduce((s, x) => s + x.gained, 0), awake: (b) => -(b.awareness * 100 + (b.fork === 'partner' ? 50 : 0) + b.oddities), close: (b) => -(b.rapport ?? 0), rich: (b) => -b.cash, liked: (b) => -standing(world, b), az: (b) => b.name }[peopleSort];
    list.sort((a, b) => { const x = key(a), y = key(b); return x < y ? -1 : x > y ? 1 : a.id - b.id; });
    return `<div class="tools" data-css="margin-top:0"><input id="q" type="search" placeholder="Search" value="${esc(peopleQuery)}" aria-label="Search people">
      <select id="sort" aria-label="Sort"><option value="watch">Worth watching</option><option value="champs">Champions</option><option value="yours">You've run</option><option value="level">Highest level</option><option value="rising">Rising</option><option value="awake">Most awake</option><option value="close">Closest to you</option><option value="liked">Most trusted</option><option value="rich">Richest</option><option value="az">A–Z</option></select></div>
      ${peopleSort === 'champs' ? champions() : list.map(personRow).join('') || '<p class="empty">No one by that name.</p>'}`;
  }
  const personRow = (b) => `<div class="row" data-id="${b.id}" role="button" tabindex="0">${avatar(b)}<span><span class="nm">${esc(b.name)}${follows.has(b.id) ? ic('starf') : ''}</span><small>${esc(jobName(b))} · ${esc(whereNow(b))}</small></span><span class="rung"><b>${totalLevel(b)}</b><span class="dots">${rungDots(b)}</span></span></div>`;
  function champions() {
    const alive = world.beings.filter((b) => !b.gone);
    return `<div class="champs">${lens.skills.map((s) => { const top = [...alive].sort((x, y) => y.skills[s.id].xp - x.skills[s.id].xp || x.id - y.id).slice(0, 3); return `<div class="champ"><b>${esc(s.icon)} ${esc(s.name)}</b>${top.map((b, i) => `<a class="who" data-id="${b.id}">${i + 1}. ${esc(b.name)}${b.possessedTimes ? ' ◆' : ''} <span class="muted">${b.skills[s.id].level}</span></a>`).join('')}</div>`; }).join('')}</div><p class="muted">◆ someone you've run</p>`;
  }
  const rungDots = (b) => [1, 2, 3, 4].map((r) => `<i class="${b.awareness >= r ? (r === 4 ? (b.fork === 'wary' ? 'w' : 'p') : 'f') : ''}"></i>`).join('') + (b.awareness >= 4 ? `<em class="${b.fork === 'wary' ? 'w' : 'p'}">${FORKS[b.fork] ?? ''}</em>` : '');
  // rapport with the hand, drawn out from the middle: green to the right, blue to the left
  function rapportBar(b) {
    const R = world.tuning.rapport, v = b.rapport ?? 0, half = Math.round((Math.abs(v) / (v >= 0 ? R.max : -R.min)) * 50);
    return `<div class="kv" data-css="margin-top:12px"><span>Rapport</span><span class="meter mid ${v < 0 ? 'w' : 'p'}"><b data-css="${v < 0 ? `margin-left:${50 - half}%` : 'margin-left:50%'};width:${half}%"></b></span></div>`;
  }
  function jobName(b) {
    const map = { dockworker: 'Dockworker', hand: 'Warehouse hand', railman: 'Rail man', ironworker: 'Ironworker', clerk: 'City clerk', banker: 'Banker', reporter: 'Reporter', patrolman: 'Police officer', cook: 'Diner cook', musician: 'Musician', barber: 'Barber', preacher: 'Preacher', grocer: 'Grocer', drifter: 'Out of work', heir: 'Family money' };
    let s = map[b.job] ?? b.job;
    if (world.roles.mayor === b.id) s = 'Mayor · ' + s;
    const bossOf = world.places.find((p) => p.boss === b.id);
    if (bossOf) s += ` (runs the ${SHORT[bossOf.key] ?? bossOf.name})`;
    if (b.tags.includes('stranger')) s += ', new in town';
    return s;
  }
  function whereNow(b) {
    if (b.jailedUntil > world.tick) return 'in a cell at the precinct';
    if (b.at == null) return 'walking to the ' + (P(b.goal)?.name ?? 'somewhere');
    return b.at === b.home ? 'at home' : 'at the ' + P(b.at)?.name;
  }
  function thought(b) {
    const n = b.needs;
    if (b.jailedUntil > world.tick) return 'Counting the bricks in the wall.';
    if (b.awareness >= 4 && b.fork === 'partner') return '"I know you\'re there. Let\'s see what we can do together."';
    if (b.awareness >= 4) return '"I know you\'re there. I can feel you choosing."';
    if (b.awareness >= 3) return '"Someone is watching this city. I\'d bet my life on it."';
    const lastBig = [...b.memories].reverse().find((m) => Math.abs(m.valence ?? 0) >= 0.6 && world.tick - m.t < TICKS_PER_DAY);
    if (lastBig) return `Still thinking about it: ${lastBig.text.toLowerCase()}.`;
    if (n.hunger > 0.75) return 'Starving. Anything with gravy.';
    if (n.rest > 0.8) return 'Dead on my feet.';
    if (b.cash < 3) return 'Flat broke. Need a dollar from somewhere.';
    if (n.social > 0.7) return 'Lonely. Could use a friendly face.';
    const owes = Object.keys(b.owes).length;
    if (owes) return `I still owe ${B(Number(Object.keys(b.owes)[0]))?.name}. It's on my mind.`;
    return b.traits.ambition > 0.7 ? 'This town is going places, and so am I.' : b.traits.warmth > 0.7 ? 'Good day for seeing people.' : 'Same as yesterday. Mostly fine.';
  }
  function bondLabel(x) {
    if (x.couple) return 'sweetheart';
    if (x.kin) return x.grudge > 0.8 ? 'family, feuding' : 'family';
    if (x.feud || x.grudge > 0.9) return 'enemy';
    if (x.friends) return 'friend';
    if (x.trust > 0.25) return 'friendly';
    if (x.grudge > 0.4) return 'sore at';
    return 'acquaintance';
  }
  function look() {
    if (!sel) return `<div class="empty">${ic('look')}<p data-css="margin-top:8px">Tap someone on the map, or pick a name in People.</p></div>`;
    if (sel.kind === 'place') return lookPlace(P(sel.id));
    const b = B(sel.id);
    if (!b) return '<p class="empty">Gone.</p>';
    const kin = () => {
      const kids = (b.children ?? []).map(B).filter(Boolean), par = (b.parents ?? []).map(B).filter(Boolean);
      const link = (x) => `<a class="who" data-id="${x.id}">${esc(x.name)}</a>${x.gone ? ' †' : ''}`;
      return par.length || kids.length ? `<p class="muted" data-css="margin:0 0 8px">${par.length ? `Child of ${par.map(link).join(' and ')}. ` : ''}${kids.length ? `Parent of ${kids.map(link).join(', ')}.` : ''}</p>` : '';
    };
    const memList = (n) => `<ul class="plain">${[...b.memories].reverse().slice(0, n).map((mm) => `<li><span class="tline">${stamp(mm.t)}</span>${esc(mm.text)}</li>`).join('') || '<li class="muted">Nothing yet.</li>'}</ul>`;
    if (b.gone) return `<div class="phead">${avatar(b, 'lg')}<div class="pid"><h2>${esc(b.name)} †</h2><p class="sub">Died at ${b.age} · ${esc(stamp(b.died ?? world.tick))}${b.possessedTimes ? ' · you ran them' : ''}</p></div></div>
      ${lens.lifeStory ? `<div class="prim"><button class="btn pri" data-act="story">${ic('book')}Life story</button></div>` : ''}
      <h3>Family</h3>${kin() || '<p class="muted">None left behind.</p>'}
      <h3>What they remembered</h3>${memList(10)}`;
    const bonds = bondsOf(world, b.id).filter((x) => x.met > 0).sort((x, y) => (Math.abs(y.trust) + y.grudge + y.romance + y.kin) - (Math.abs(x.trust) + x.grudge + x.romance + x.kin)).slice(0, 8);
    const beliefs = Object.entries(b.beliefs).sort((x, y) => y[1].strength - x[1].strength).slice(0, 6);
    const belText = ([k, v]) => {
      if (k.startsWith('about:')) { const o = B(Number(k.slice(6))); return `${esc(o?.name ?? 'Someone')} is ${v.claim === 'crook' ? 'a crook' : v.claim === 'enemy' ? 'an enemy' : v.claim === 'zealot' ? 'a zealot' : 'a good sort'}`; }
      return esc(v.claim);
    };
    const m = world.movements.find((x) => x.id === b.movement);
    const f = follows.has(b.id), home = P(b.home);
    const meter = (label, v, cls = '') => `<span>${label}</span><span class="meter ${cls}"><b data-css="width:${Math.round(v * 100)}%"></b></span>`;
    const more = moreOpen ? `<div class="moresheet" role="group" aria-label="More">
        <button class="${ride ? 'on' : ''}" data-act="ride" aria-pressed="${ride}">${ic('ride')}${ride ? 'Stop riding' : 'Ride along'}</button>
        ${lens.lifeStory ? `<button data-act="story">${ic('book')}Life story</button>` : ''}
        <button class="hand" data-act="give">${ic('give')}Give $${CFG.fortune}</button>
        <button class="hand" data-act="take">${ic('take')}Take $${-CFG.misfortune}</button>
        <button class="hand" data-act="good">${ic('good')}Good rumor</button>
        <button class="hand" data-act="bad">${ic('bad')}Bad rumor</button>
        <button data-act="newchar">${ic('you')}New character</button>
        ${world.designs?.[b.id] ? `<button data-act="undesign">${ic('undo')}Own look back</button>` : ''}
        ${INSPECT && b.age >= world.tuning.life.adultAge ? `<button data-act="inspect">${ic('look')}Inspect</button>` : ''}
        <p class="note">${ic('hand', 'sm')}Hold and drag them on the map to move them</p>
      </div>` : '';
    return `<div class="phead">${avatar(b, 'lg')}<div class="pid"><h2>${esc(b.name)}</h2><p class="sub">${esc(jobName(b))} · ${b.age}${b.age < world.tuning.life.adultAge ? ' (child)' : ''}</p></div>
        <button class="ibtn ${f ? 'on' : ''}" data-act="follow" aria-pressed="${f}" aria-label="${f ? 'Following' : 'Follow'}">${ic(f ? 'starf' : 'star')}</button></div>
      <p class="status"><b>${esc(cap(whereNow(b)))}.</b> ${esc(thought(b))}</p>
      <div class="chips"><span class="chip"><b>$${b.cash}</b></span><span class="chip">Lv <b>${totalLevel(b)}</b></span>${home ? `<span class="chip">${ic('home')}${esc(SHORT[home.key] ?? home.name)}</span>` : ''}${m ? `<span class="chip acc">${esc(m.name)}${m.leader === b.id ? ' · leads' : ''}</span>` : ''}</div>
      <div class="prim">${you.takeBtn(b)}${STREET_OK ? `<button class="btn" data-act="street">${ic('behind')}Walk with</button>` : ''}<button class="btn" data-act="design">${ic('you')}Design</button><button class="ibtn ${moreOpen ? 'on' : ''}" data-act="more" aria-expanded="${moreOpen}" aria-label="More actions">${ic('more')}</button></div>
      ${more}
      ${you.actsBlock(b)}
      <div class="secs">
      ${sec('skills', 'bolt', 'Skills', `${esc(you.rank(b))} · ${totalLevel(b)}`, () => you.skillsBlock(b))}
      ${sec('mind', 'eye', 'Waking up', rungName(b), () => `<div class="ladder">${RUNGS.map((r, i) => `<div class="${b.awareness >= i ? 'f' : ''} ${b.awareness === i ? 'now' : ''}">${r}</div>`).join('')}<div class="fork ${b.awareness >= 4 ? (b.fork === 'wary' ? 'w' : 'p') : ''}">${Object.entries(FORKS).map(([k, r]) => `<span class="${k === 'wary' ? 'w' : 'p'} ${b.fork === k ? 'now' : ''}">${r}</span>`).join('')}</div></div>${rapportBar(b)}<p class="muted" data-css="margin:12px 0 0">${b.notable} vivid memories · ${Math.round(b.oddities * 10) / 10} unexplained things</p>`)}
      ${sec('traits', 'you', 'Character', b.formative ? `${b.formative} turning points` : '', () => `<div class="kv">${TRAITS.map((t) => meter(cap(t), b.traits[t])).join('')}</div>`)}
      ${sec('needs', 'heart', 'Needs', '', () => `<div class="kv">${[['Food', b.needs.hunger], ['Sleep', b.needs.rest], ['Company', b.needs.social]].map(([k, v]) => meter(k, v, 'need')).join('')}</div>`)}
      ${sec('beliefs', 'flag', 'Beliefs', beliefs.length, () => (beliefs.length ? `<ul class="plain">${beliefs.map((x) => `<li>${belText(x)} <span class="muted">${Math.round(x[1].strength * 100)}%</span></li>`).join('')}</ul>` : '<p class="muted">Nothing they would swear to.</p>'))}
      ${sec('bonds', 'people', 'People', bonds.length, () => kin() + (bonds.length ? `<ul class="plain">${bonds.map((x) => `<li><a class="who" data-id="${x.other}">${esc(B(x.other)?.name)}</a> <span class="muted">${bondLabel(x)}${b.owes[x.other] ? ` · owes $${b.owes[x.other]}` : ''}${B(x.other)?.owes?.[b.id] ? ` · is owed $${B(x.other).owes[b.id]}` : ''}</span></li>`).join('')}</ul>` : '<p class="muted">Keeps to themselves.</p>'))}
      ${sec('mem', 'book', 'Memories', b.memories.length, () => memList(14))}
      </div>`;
  }
  function lookPlace(p) {
    const here = world.beings.filter((b) => !b.gone && b.at === p.id);
    const staff = world.beings.filter((b) => !b.gone && b.work === p.id);
    const status = p.burning > 0 ? 'Burned out, rebuilding' : p.flooded ? 'Under water' : p.closed ? 'Shut by the police' : 'Open';
    const work = p.props.includes('work');
    const lately = world.events.filter((e) => e.where === p.id && e.weight >= 0.8).slice(-10).reverse();
    return `<div class="phead"><span class="av lg" aria-hidden="true">${ic(p.props.includes('home') ? 'home' : 'building')}</span><div class="pid"><h2>${esc(p.name)}</h2><p class="sub">${status}${p.boss ? ` · ${esc(B(p.boss)?.name)} runs it` : ''}</p></div></div>
      <div class="chips"><span class="chip">${ic('people')}<b>${here.length}</b> here</span>${staff.length ? `<span class="chip"><b>${staff.length}</b> on the payroll</span>` : ''}</div>
      ${work ? `<div class="prim"><button class="btn hand" data-act="boom">${ic('boom')}Send a boom</button><button class="btn hand" data-act="fire">${ic('fire')}Start a fire</button></div>` : ''}
      <h3>Here now</h3>
      ${here.length ? here.map(personRow).join('') : '<p class="muted">Empty.</p>'}
      <div class="secs">${sec('lately', 'paper', 'Lately', lately.length, () => `<ul class="plain">${lately.map((e) => `<li><span class="tline">${stamp(e.t)}</span>${linkNames(e.text, e.who)}</li>`).join('') || '<li class="muted">Quiet.</li>'}</ul>`)}</div>`;
  }
  function hand() {
    const list = [...nudges].filter((n) => !['act', 'solo', 'walk', 'perk'].includes(n.type)).reverse();
    const acts = nudges.filter((n) => ['act', 'solo', 'walk', 'perk'].includes(n.type)).length;
    const got = Object.keys(world.meta.milestones ?? {}).length;
    return `<div class="create"><h2>Create</h2><p class="muted" data-css="margin:4px 0 8px">Design a townsperson from head to toe: every feature has a slider, from ordinary to not human at all.</p><button class="btn pri" data-act="create">${ic('you')}Create a character</button></div>
      <h2>Make a wish</h2>
      <p class="muted" data-css="margin:4px 0 0">The city reads it as touches; people make of them what they will.</p>
      <form id="wishform" class="wish"><input id="wish" maxlength="140" placeholder="Throw a party at the park" aria-label="Your wish" value="${esc(wishDraft)}" enterkeyhint="send"><button class="btn pri sm" type="submit">${ic('hand')}Wish</button></form>
      ${wishNote ? `<p class="wishnote ${wishNote.ok ? 'ok' : 'no'}">${esc(wishNote.text)}</p>` : ''}
      <div class="hscroll">${(lens.wishExamples?.(world) ?? []).slice(0, 6).map((w) => `<button class="btn sm" data-wishex="${esc(w)}">${esc(w)}</button>`).join('')}</div>
      <h3>Your touches</h3><p class="muted" data-css="margin:-4px 0 4px">Undo one and the city replays without it.</p>
      ${list.length ? list.map((n) => `<div class="nudge ${n.removed ? 'off' : ''}">${ic(NUDGE_ICON[n.type] ?? 'hand')}<span><span class="txt">${esc(describe(n))}</span><span class="tline">#${n.id} · ${stamp(n.t)}</span></span>${n.removed || n.type === 'ripple' ? '' : `<button class="btn sm" data-undo="${n.id}" aria-label="Take back touch ${n.id}">${ic('undo')}Undo</button>`}</div>`).join('') : '<p class="muted" data-css="padding:8px 0">None yet. Hold and drag someone on the map.</p>'}
      ${acts ? `<p class="muted" data-css="margin-top:8px">+ ${acts} moves made while you ran someone</p>` : ''}
      ${eraPanel()}
      <div class="secs">${sec('trophies', 'trophy', 'Trophies', `${got}/${lens.milestones.length}`, () => `<div class="trophies">${lens.milestones.map((m) => { const g = world.meta.milestones?.[m.id]; return `<div class="trophy ${g ? 'got' : ''}"><b>${g ? '★' : '☆'} ${esc(m.name)}</b><span>${esc(m.desc)}</span></div>`; }).join('')}</div><p class="muted" data-css="margin-top:12px">${world.meta.handLevelUps ?? 0} level-ups under your hand · ${world.meta.questsDone ?? 0} goals · best streak ×${(1 + ((world.meta.bestCombo ?? 1) - 1) * world.tuning.skills.comboStep).toFixed(1)}</p>`)}</div>
      <h3>This city</h3>
      <div class="citybox">Seed <code>${esc(seed)}</code> · same seed and touches, same history.${hasMine() ? ' <b>Shared with you.</b>' : ''}
        <div class="tools"><button class="btn" data-act="share">${ic('share')}Share</button>${hasMine() ? `<button class="btn" data-act="mine">${ic('home')}My city</button>` : ''}<button class="btn ghost" data-act="newcity">${ic('reset')}${confirmNew ? 'Tap again' : 'New city'}</button></div>
        ${shareLink ? `<p data-css="margin:12px 0 0">The link holds the whole history, wishes included. Whoever opens it gets their own copy.</p><div class="sharebox"><input id="sharelink" readonly aria-label="Link to this city" value="${esc(shareLink)}"><button class="btn" data-act="copylink">${ic('copy')}${esc(shareNote || 'Copy')}</button></div>` : ''}
      </div>`;
  }
  let confirmNew = false;
  let shareLink = '', shareNote = '';
  let catching = false, pendingEra = null; // an era that closes during catch-up waits for the away card
  let wishDraft = '', wishNote = null;
  const eraYears = (c) => `${lens.epoch.year + Math.floor(c.startDay / 7)}–${lens.epoch.year + Math.floor(c.endDay / 7) - 1}`;
  function eraPanel() {
    const era = world.era;
    if (!era) return '';
    const left = Math.max(0, world.tuning.eras.lengthDays - (dayOf(world.tick) - era.startDay));
    const goals = era.goals.map((g) => { const d = lens.eraGoals.find((x) => x.id === g.id); if (!d) return ''; return `<li>${g.done ? '★' : '☆'} <b>${esc(d.name)}</b> <span class="muted">${esc(d.desc)}</span></li>`; }).join('');
    const past = (world.eras ?? []).slice().reverse().map((c) => `<li><b>${esc(eraYears(c))}: ${esc(c.title)}</b> <span class="muted">${'★'.repeat(c.stars)}${'☆'.repeat(c.goals.length - c.stars)} · ${c.births} born, ${c.deaths} buried</span></li>`).join('');
    return `<h3>This era <span class="muted">· closes in ${left} days</span></h3><ul class="plain">${goals}</ul>${past ? `<h3>Past eras</h3><ul class="plain">${past}</ul>` : ''}`;
  }
  function openEpilogue(c) {
    const el = $('#modal');
    const lineup = (xs) => xs.map((x) => `${esc(x.name)}${x.gone ? ' †' : ''} <span class="muted">(${x.total})</span>`).join(', ');
    el.querySelector('.card').innerHTML = `<p class="muted" data-css="margin:0">Era ${c.n} · ${esc(eraYears(c))}</p><h2>${esc(c.title)}</h2>
      <p class="mtext">${c.births} born, ${c.deaths} buried.${c.mayor ? ` ${esc(c.mayor)} holds City Hall.` : ''} Era goals: ${'★'.repeat(c.stars)}${'☆'.repeat(c.goals.length - c.stars)}</p>
      ${c.top.length ? `<p><b>Biggest names:</b> ${lineup(c.top)}</p>` : ''}
      ${c.yours.length ? `<p><b>People you ran:</b> ${lineup(c.yours)}</p>` : ''}
      <h3>What the paper remembers</h3><ul class="plain">${c.headlines.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>
      <div class="tools"><button class="btn pri" id="eraok">The next decade</button></div>`;
    el.hidden = false; awayOpen = true;
    const prev = speed; setSpeed(0);
    $('#eraok').addEventListener('click', () => { el.hidden = true; awayOpen = false; setSpeed(prev); render(); }, { once: true });
  }
  // a life, start to now, as a card you can copy and send to someone
  function openStory(b) {
    if (!b || !lens.lifeStory) return;
    const s = lens.lifeStory(world, b, { job: b.gone ? null : jobName(b) });
    const el = $('#modal');
    el.querySelector('.card').innerHTML = `<p class="muted">A life in ${esc(lens.title.split(',')[0])}</p><h2>${esc(s.title)}</h2>
      ${s.lede ? `<p class="mtext">${esc(s.lede)}</p>` : ''}
      ${s.chapters.length ? `<ol class="life">${s.chapters.map((c, i) => `<li><span class="yr">${i && s.chapters[i - 1].year === c.year ? '' : c.year}</span><span>${esc(c.text)}${c.count > 1 ? ` <span class="muted">×${c.count}</span>` : ''}<br><small class="muted">age ${c.age}</small></span></li>`).join('')}</ol>` : '<p class="empty">A quiet life so far. Give it time.</p>'}
      <div class="tools"><button class="btn pri" id="storyok">Close</button><button class="btn" id="storycopy">${ic('copy')}Copy text</button></div>`;
    el.hidden = false; awayOpen = true;
    const prev = speed; setSpeed(0);
    $('#storyok').addEventListener('click', () => { el.hidden = true; awayOpen = false; setSpeed(prev); render(); }, { once: true });
    $('#storycopy').addEventListener('click', (ev) => {
      const btn = ev.currentTarget;
      Promise.resolve().then(() => navigator.clipboard.writeText(s.text)).then(() => { btn.textContent = 'Copied'; }, () => { btn.textContent = "Couldn't copy here"; });
    });
  }
  function makeWish(text) {
    const r = lens.readWish(world, text);
    if (!r.ok) { wishNote = { ok: false, text: r.why }; wishDraft = text; render(); return; }
    nudge({ type: 'wish', text: text.slice(0, 140), readAs: r.readAs, intent: r.intent, steps: r.steps });
    wishNote = { ok: true, text: `Read as: ${r.readAs}.` }; wishDraft = '';
    render();
  }

  let lastRender = 0;
  function render() {
    const pane = $('#pane');
    const top = pane.scrollTop;
    const focusQ = document.activeElement?.id === 'q';
    pane.innerHTML = tab === 'paper' ? paper() : tab === 'people' ? people() : tab === 'look' ? look() : tab === 'you' ? you.render() : hand();
    if (tab === 'people') { $('#sort').value = peopleSort; if (focusQ) { const q = $('#q'); q.focus(); q.setSelectionRange(q.value.length, q.value.length); } }
    pane.scrollTop = top;
    lastRender = performance.now();
  }
  $('#pane').addEventListener('click', (e) => {
    const ex = e.target.closest('[data-wishex]');
    if (ex) { makeWish(ex.dataset.wishex); return; }
    const yt = e.target.closest('[data-you]');
    if (yt) { if (you.handleClick(yt)) { render(); dirty = true; } return; }
    const t = e.target.closest('[data-act],[data-id],[data-undo]');
    if (!t) return;
    if (t.dataset.undo) return removeNudge(Number(t.dataset.undo)), render();
    if (t.dataset.id && !t.dataset.act) return select('being', Number(t.dataset.id));
    const a = t.dataset.act;
    if (a === 'sec') { const k = t.dataset.sec; openSecs.has(k) ? openSecs.delete(k) : openSecs.add(k); render(); return; }
    if (a === 'more') {
      moreOpen = !moreOpen;
      if (moreOpen && sheet === 1 && matchMedia(CFG.phoneQuery).matches) setSheet(2); // room for the sheet of actions
      render(); if (moreOpen) $('.moresheet')?.scrollIntoView({ block: 'nearest', behavior: reduceMotion ? 'auto' : 'smooth' });
      return;
    }
    if (a === 'paperAll') paperMine = false;
    if (a === 'paperMine') paperMine = true;
    if (a === 'share') { encodeCity({ seed, tick: world.tick, nudges, hv: HISTORY_VERSION }).then((code) => { shareLink = `${location.origin}${location.pathname}${location.search}#${code}`; shareNote = ''; render(); }, () => toast("This browser can't make a link.")); return; }
    if (a === 'copylink') { Promise.resolve().then(() => navigator.clipboard.writeText(shareLink)).then(() => { shareNote = 'Copied'; render(); }, () => { shareNote = 'Select and copy it above'; render(); $('#sharelink')?.select(); }); return; }
    if (a === 'mine') { backToMine(); return; }
    if (a === 'create') { openDesign(null, { blank: true }); return; }
    if (a === 'newcity') { if (!confirmNew) { confirmNew = true; render(); setTimeout(() => { confirmNew = false; }, 4000); return; } confirmNew = false; fresh(String(Date.now() % 1e9)); save(); layout(); setTab('paper'); return; }
    if (sel?.kind === 'being') {
      const id = sel.id;
      if (a === 'story') return openStory(B(id));
      if (a === 'follow') { follows.has(id) ? follows.delete(id) : follows.add(id); save(); }
      if (a === 'ride') { ride = !ride; layout(); }
      if (a === 'street') { walkWith(B(id)); return; }
      if (a === 'inspect') { openInspect(id); return; }
      if (a === 'design') { openDesign(id); return; }
      if (a === 'newchar') { openDesign(id, { blank: true }); return; }
      if (a === 'undesign') nudge({ type: 'design', being: id, spec: null });
      if (a === 'give') nudge({ type: 'fortune', being: id, amount: CFG.fortune });
      if (a === 'take') nudge({ type: 'fortune', being: id, amount: CFG.misfortune });
      if (a === 'good') nudge({ type: 'rumor', being: id, claim: 'good' });
      if (a === 'bad') nudge({ type: 'rumor', being: id, claim: 'bad' });
    }
    if (sel?.kind === 'place') {
      if (a === 'fire') nudge({ type: 'luck', place: sel.id, kind: 'fire' });
      if (a === 'boom') nudge({ type: 'luck', place: sel.id, kind: 'boom' });
    }
    render();
  });
  // list rows are buttons for the keyboard too
  $('#pane').addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('.row[data-id]')) { e.preventDefault(); e.target.click(); } });
  $('#pane').addEventListener('submit', (e) => {
    if (e.target.id !== 'wishform') return;
    e.preventDefault();
    const v = $('#wish').value.trim();
    if (v) makeWish(v);
  });
  $('#pane').addEventListener('input', (e) => {
    if (e.target.id === 'wish') wishDraft = e.target.value;
    if (e.target.id === 'q') { peopleQuery = e.target.value; render(); }
    if (e.target.id === 'sort') { peopleSort = e.target.value; render(); }
  });

  let toastTimer;
  /**
   * A short message. watch: a being id, to offer a Watch button that drops you onto the street behind them; ev: the
   * event, which they then act out there (body_map.js: a hand slipping toward a pocket, money handed over, a quarrel).
   */
  function toast(text, hand, watch, ev) {
    const el = $('#toast');
    el.textContent = text; el.classList.toggle('hand', !!hand);
    if (watch != null && STREET_OK) { const bt = document.createElement('button'); bt.className = 'towatch'; bt.textContent = 'Watch'; bt.addEventListener('click', () => { el.classList.remove('on'); pendingAct = ev ?? null; walkWith(B(watch)); playAct(); }); el.append(' ', bt); }
    el.classList.add('on');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('on'), watch != null ? CFG.watchToastMs : 4200);
  }

  // ------------------------------------------------------------ loop
  let last = performance.now(), saveAt = 0;
  function frame(now) {
    try { frameBody(now); } catch (err) { console.error(err); }
    requestAnimationFrame(frame);
  }
  function frameBody(now) {
    if (rebuild) { rebuildStep(); last = now; if (rebuild) { world = rebuild.r.st; draw(1, now); setClock(); } return; } // the city replays behind the card
    const dt = Math.min(0.25, (now - last) / 1000); last = now;
    if (speed > 0 && !drag?.lifted) {
      acc += dt * CFG.ticksPerSecond * speed;
      const n = Math.floor(acc);
      if (n > 0) { acc -= n; advance(n); }
    }
    you.tick(now);
    updateCoach(now);
    if (world.possessed != null) $('#hint').hidden = true;
    if (tab === 'you' && world.possessed != null) dirty = true;
    setClock();
    if (viewMode === 'city') draw(speed > 0 ? Math.min(1, acc) : 1, now); // on the street the city isn't visible: don't paint both
    const interacting = ['q', 'sort', 'wish'].includes(document.activeElement?.id);
    if (dirty && !interacting && !you.isModal() && now - lastRender > (tab === 'look' || tab === 'you' ? 700 : 1200)) { dirty = false; render(); }
    if (now - saveAt > 10000) { saveAt = now; save(); }
  }

  // ------------------------------------------------------------ you (taking someone over)
  let pausedBy = null;
  const you = makeYou({
    get world() { return world; }, lens, nudge, esc, B, P, stamp, toast, setTab, select, linkNames, jobName, whereNow, SHORT, avatar,
    onPossess(id) { if (id != null) { sel = { kind: 'being', id }; if (sheet === 0) setSheet(1); setTab('you'); if (speed === 0) setSpeed(1); } else { setTab('look'); } layout(); },
    busy: () => awayOpen,
    pause(on) { if (on) { pausedBy = speed; setSpeed(0); } else if (pausedBy != null) { setSpeed(pausedBy || 1); pausedBy = null; } },
  });
  $('#modal').addEventListener('click', (e) => { const t = e.target.closest('[data-you]'); if (t && you.handleClick(t)) { render(); dirty = true; } });

  // ------------------------------------------------------------ first-evening coach
  let coach = { looked: false, hidden: false, finished: false };
  try { coach = { ...coach, ...JSON.parse(localStorage.getItem(CFG.storageKey + '.coach') || '{}') }; } catch {}
  function saveCoach() { try { localStorage.setItem(CFG.storageKey + '.coach', JSON.stringify(coach)); } catch {} }
  let coachAt = 0;
  function updateCoach(now) {
    if (now - coachAt < 400) return;
    coachAt = now;
    const bar = $('#coach');
    if (coach.hidden || coach.finished) { bar.hidden = true; return; }
    const s = coachState({ looked: coach.looked, nudges: nudges.filter((n) => !n.removed), world });
    if (s.finished) {
      coach.finished = true; saveCoach(); bar.hidden = true;
      toast("That's the whole toolkit. The city is yours now.", true);
      return;
    }
    $('#hint').hidden = true;
    bar.hidden = !$('#intro').hidden;
    $('#coachstep').textContent = `${s.done + 1}/${s.total}`; $('#coachtxt').textContent = s.next.text;
  }
  $('#coachx').addEventListener('click', () => { coach.hidden = true; saveCoach(); $('#coach').hidden = true; });

  // ------------------------------------------------------------ rebuilding a city from its history (with a progress card)
    function startRebuild(s, ns, tick, title, then, cancel) {
    seed = s; nudges = ns; nextNudge = ns.reduce((m, n) => Math.max(m, n.id), 0) + 1;
    rebuild = { r: replayer(lens, s, ns, tick), then, prev: speed };
    setSpeed(0);
    const el = $('#modal');
    el.querySelector('.card').innerHTML = `<h2>${esc(title)}</h2><p class="mtext">The city is living its history again, touch by touch.</p><div class="prog"><b id="rbbar" data-css="width:0%"></b></div><p class="muted" id="rbday">Day 1</p>${cancel ? '<div class="tools"><button class="btn" id="rbcancel">Cancel</button></div>' : ''}`;
    el.hidden = false; awayOpen = true;
    if (cancel) $('#rbcancel').addEventListener('click', () => { rebuild.stopped = true; cancel(); }, { once: true }); // rebuild stays set, so nothing half-built is saved on the way out
  }
  function rebuildStep() {
    const t0 = performance.now(), R = rebuild;
    if (R.stopped) return;
    while (!R.r.done && performance.now() - t0 < CFG.rebuildBudgetMs) R.r.run(CFG.rebuildChunk);
    const bar = $('#rbbar'); if (bar) bar.style.width = `${Math.round(R.r.progress * 100)}%`;
    const d = $('#rbday'); if (d) d.textContent = `Day ${dayOf(R.r.st.tick) + 1}`;
    if (!R.r.done) return;
    rebuild = null;
    world = R.r.st; checkpoints = new Map([[world.tick, structuredClone(world)]]); lastSeenId = lastId(); sel = null; ride = false;
    $('#modal').hidden = true; awayOpen = false; setSpeed(R.prev);
    save(); layout(); render();
    R.then?.();
  }
  const hasMine = () => { try { return !!localStorage.getItem(CFG.storageKey + '.mine'); } catch { return false; } };
  async function openSharedLink() {
    if (!location.hash.includes('city=')) return false;
    const d = await decodeCity(location.hash);
    try { history.replaceState(null, '', location.pathname + location.search); } catch {}
    if (!d.ok) { toast(d.why); return false; }
    const el = $('#modal');
    el.querySelector('.card').innerHTML = `<p class="muted" data-css="margin:0">A city was shared with you</p><h2>Day ${dayOf(d.tick) + 1}, ${d.nudges.length} touches</h2>
      ${d.hv !== HISTORY_VERSION ? '<p class="wishnote no">It was shared from a different version of the game, so it may play out a little differently from what they saw.</p>' : ''}
      <p class="mtext">Open it to see what happened there and carry on from where they left off. Your own city is kept, and you can go back from the Hand tab.</p>
      <div class="tools"><button class="btn pri" id="shareopen">Open it</button><button class="btn" id="shareno">Not now</button></div>`;
    el.hidden = false; awayOpen = true; const prev = speed; setSpeed(0);
    $('#shareno').addEventListener('click', () => { el.hidden = true; awayOpen = false; setSpeed(prev); }, { once: true });
    $('#shareopen').addEventListener('click', () => {
      // your own city goes aside first; if it can't be kept safe, the shared one doesn't open
      if (!hasMine()) {
        try { localStorage.setItem(CFG.storageKey + '.mine', JSON.stringify({ ...save(), landed: false })); } catch { el.hidden = true; awayOpen = false; setSpeed(prev); toast("There's no room to keep your city safe, so the shared one wasn't opened."); return; }
      }
      follows = new Set(); shareLink = '';
      startRebuild(d.seed, d.nudges, d.tick, 'Opening the shared city', () => {
        try { const m = JSON.parse(localStorage.getItem(CFG.storageKey + '.mine')); localStorage.setItem(CFG.storageKey + '.mine', JSON.stringify({ ...m, landed: true })); } catch {}
        setTab('paper'); toast('Welcome to the shared city. It is yours to carry on.');
      }, () => { try { if (!JSON.parse(localStorage.getItem(CFG.storageKey + '.mine'))?.landed) localStorage.removeItem(CFG.storageKey + '.mine'); } catch {} location.reload(); });
    }, { once: true });
    return true;
  }
  function backToMine() {
    let m = null;
    try { m = JSON.parse(localStorage.getItem(CFG.storageKey + '.mine') || 'null'); } catch {}
    if (!m?.seed) return;
    follows = new Set(m.follows ?? []); shareLink = '';
    startRebuild(m.seed, m.nudges ?? [], m.tick ?? lens.startHour * 6, 'Back to your city', () => { try { localStorage.removeItem(CFG.storageKey + '.mine'); } catch {} render(); });
  }

  // ------------------------------------------------------------ the panel: 0 = tucked away (full-screen view), 1-3 = taller
  // Phone: a bottom sheet over the view; tap the grip to tuck it away or bring it back, swipe it to change its height.
  // Laptop: the side column; the Panel button tucks it away.
  try { localStorage.removeItem(CFG.storageKey + '.sheet'); } catch {} // the old three-height setting
  try { const v = localStorage.getItem(CFG.storageKey + '.sheet2'); if (v != null) sheet = Math.min(3, Math.max(0, Number(v) || 0)); } catch {}
  function setSheet(n) {
    sheet = Math.min(3, Math.max(0, n)); if (sheet) sheetOpen = sheet;
    const g = $('#game'); for (let k = 0; k <= 3; k++) g.classList.toggle('sheet-' + k, sheet === k);
    $('#panelbtn').classList.toggle('on', sheet > 0); $('#panelbtn').setAttribute('aria-expanded', String(sheet > 0)); $('#grip').setAttribute('aria-expanded', String(sheet > 0));
    try { localStorage.setItem(CFG.storageKey + '.sheet2', String(sheet)); } catch {}
  }
  setSheet(sheet);
  let gripY = null;
  $('#grip').addEventListener('pointerdown', (e) => { gripY = e.clientY; $('#grip').setPointerCapture?.(e.pointerId); });
  $('#grip').addEventListener('pointerup', (e) => {
    if (gripY == null) return;
    const dy = e.clientY - gripY; gripY = null;
    setSheet(dy < -CFG.gripSwipe ? sheet + 1 : dy > CFG.gripSwipe ? sheet - 1 : sheet ? 0 : sheetOpen);
  });
  $('#panelbtn').addEventListener('click', () => setSheet(sheet ? 0 : sheetOpen));
  // inside a page frame that already pads for the notch, the header doesn't pad again
  try { if (window.self !== window.top || parseFloat(getComputedStyle(document.documentElement).paddingTop) > 0 || parseFloat(getComputedStyle(document.body).paddingTop) > 0) $('#game').classList.add('inset'); } catch { $('#game').classList.add('inset'); }

  // ------------------------------------------------------------ boot
  let returning = false;
  try { returning = load(); } catch (err) { console.error(err); fresh(String(Date.now() % 1e9)); returning = false; }
  lastSeenId = lastId();
  checkpoints.set(world.tick, structuredClone(world));
  // Phones hold one 3D view at a time: iOS Safari kills a page that keeps the city and the street in memory together.
  // CFG.oneView: 'auto' (phones only), true (always) or false (never).
  let cityGen = 0;
  function oneView() { const v = CFG.oneView; if (v !== 'auto') return !!v; try { return matchMedia('(max-width: 820px)').matches || (navigator.deviceMemory ?? 8) <= 4 || /iPhone|iPad|iPod|Android/.test(navigator.userAgent); } catch { return false; } }
  function makeCity() {
    if (!(CFG.view3d && ALLOW_3D)) return;
    const gen = ++cityGen;
    const opts3d = { placeFill: PLACE_FILL, short: SHORT, jobColor: (b) => GROUP[b.job] ?? '#888', hourOf, streetsX: STREETS.x, streetsY: STREETS.y };
    const light = () => import('./city3d.js').then(({ createCity3D }) => createCity3D($('#mapwrap'), world, opts3d));
    let made = null;
    // the city in the street's art (city_art.js) shares the street's asset folder, so like the street it sits behind
    // build-time constants: the Play and demo bundles never contain it and keep the light city (city3d.js)
    if (import.meta.env.VITE_TARGET !== 'play' && import.meta.env.MODE !== 'demo') {
      made = import('./city_art.js').then(({ createCityArt }) => createCityArt($('#mapwrap'), world, { ...opts3d, walls: wallMode, base: `${import.meta.env.BASE_URL}street/` }))
        .catch((err) => { console.warn('art city unavailable, using the light city', err); return light(); });
    } else made = light();
    made.then((c) => {
      if (gen !== cityGen || (oneView() && viewMode !== 'city')) { c.dispose?.(); return; } // the player went down to the street meanwhile
      city = c;
      $('#mapwrap').classList.add('three'); $('#zoom').hidden = viewMode !== 'city';
      layout();
    }).catch((err) => { console.warn('3D view unavailable, using the map', err); city = null; });
  }
  makeCity();
  new ResizeObserver(() => layout()).observe($('#mapwrap'));
  layout(); render();
  try { const m = JSON.parse(localStorage.getItem(CFG.storageKey + '.mine') || 'null'); if (m && m.landed === false) localStorage.removeItem(CFG.storageKey + '.mine'); } catch {}
  // order: rebuild a save that needs it, then a shared link if there is one, else the welcome-back paper or the intro
  const sharedPending = location.hash.includes('city=');
  const afterBoot = () => (returning ? catchUp() : ($('#intro').hidden = false, setSpeed(0)));
  if (bootRebuild) { const t = bootRebuild.tick; bootRebuild = null; startRebuild(seed, nudges, t, 'Welcome back', () => (sharedPending ? openSharedLink() : catchUp())); }
  else if (sharedPending) openSharedLink().then((shown) => { if (!shown) afterBoot(); });
  else afterBoot();
  // a link pasted into a tab that already has the game open only changes the hash
  addEventListener('hashchange', () => { if (location.hash.includes('city=') && !rebuild) openSharedLink(); });
  if (INSPECT && new URLSearchParams(location.search).get('inspect') === '1') openInspect(sel?.kind === 'being' ? sel.id : null); // ?inspect=1 opens it

  // While you were gone: the city keeps living at a slower pace (capped), then the paper tells you what happened.
  function catchUp() {
    const A = CFG.away;
    if (!savedAt) return;
    const secs = (Date.now() - savedAt) / 1000;
    const n = awayTicks(secs, A, TICKS_PER_DAY);
    if (!n) return;
    const fromId = lastId(), t0 = world.tick;
    const mine = new Set([...follows, ...world.beings.filter((b) => b.possessedTimes).map((b) => b.id)]);
    const lv0 = new Map(world.beings.map((b) => [b.id, totalLevel(b)]));
    catching = true; advance(n); catching = false;
    const evs = world.events.filter((e) => e.id > fromId);
    const picks = evs.filter((e) => e.weight >= 2.5 || e.who?.some((id) => mine.has(id)) && e.weight >= 1).slice(-A.headlines).reverse();
    const grew = [...mine].map(B).filter((b) => b && !b.gone && totalLevel(b) > (lv0.get(b.id) ?? 0)).map((b) => `${esc(b.name)} +${totalLevel(b) - lv0.get(b.id)}`);
    const births = evs.filter((e) => e.type === 'birth').length, deaths = evs.filter((e) => e.type === 'death').length;
    const days = (world.tick - t0) / TICKS_PER_DAY;
    const el = $('#modal');
    el.querySelector('.card').innerHTML = `<p class="muted" data-css="margin:0">You were away ${secs > 5400 ? Math.round(secs / 3600) + ' hours' : Math.round(secs / 60) + ' minutes'}</p><h2>While you were gone</h2>
      <p class="muted" data-css="margin:0 0 8px">${days >= 1 ? days.toFixed(1) + ' days' : Math.round(days * 24) + ' hours'} passed in the city${births ? ` · ${births} born` : ''}${deaths ? ` · ${deaths} died` : ''}${grew.length ? ` · ${grew.join(', ')} levels` : ''}.</p>
      ${pendingEra ? `<p><b>A decade closed while you were gone: ${esc(pendingEra.title)}.</b> Its epilogue is next.</p>` : ''}
      ${picks.length ? `<ul class="plain">${picks.map((e) => `<li><span class="muted">${stamp(e.t)}</span><br>${esc(e.text)}</li>`).join('')}</ul>` : '<p>A quiet stretch. Nothing made the paper.</p>'}
      <div class="tools"><button class="btn pri" id="awayok">Back to the city</button></div>`;
    el.hidden = false; awayOpen = true;
    const prev = speed; setSpeed(0);
    $('#awayok').addEventListener('click', () => { el.hidden = true; awayOpen = false; setSpeed(prev || 1); render(); if (pendingEra) { const c = pendingEra; pendingEra = null; openEpilogue(c); } }, { once: true });
  }
  $('#go').addEventListener('click', () => { $('#intro').hidden = true; setSpeed(1); });
  // the fastest way in: become a nobody right away
  $('#become').addEventListener('click', () => {
    $('#intro').hidden = true;
    const cand = world.beings.filter((x) => !x.gone && x.at != null && x.at !== x.home && x.jailedUntil <= world.tick).sort((x, y) => totalLevel(x) - totalLevel(y) || x.id - y.id);
    const pick = cand[Math.floor(cand.length * 0.3)] ?? cand[0] ?? world.beings.find((x) => !x.gone);
    if (pick) you.possess(pick.id);
    setSpeed(1);
  });
  requestAnimationFrame(frame);
  window.__wb = { get world() { return world; }, get street() { return street; }, nudge, removeNudge, advance, select, setTab };
  if (INSPECT) Object.defineProperties(window.__wb, { inspector: { get: () => inspector }, inspect: { value: openInspect } });
  Object.defineProperties(window.__wb, { designer: { get: () => designer }, design: { value: openDesign } });
}
