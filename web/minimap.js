// A small round map for the street views, drawn with canvas 2D from the pure town plan (town_plan.js): roads, building
// footprints, place names, where you are and which way you face (a cone), and where the camera looks. North-up or
// turning with you (a setting). A tap on it jumps the Explore ghost there (or walks you there), a tap on a place's
// name goes to its door. The streets and buildings are painted once into a small offscreen picture; the round map is
// redrawn from it only when you move or turn past a threshold. The maths (mapToWorld, worldToMap) is pure and tested.

export const MINIMAP = {
  size: { small: 120, big: 150 }, // px: the circle's diameter (small: a phone)
  span: 90, // m across the circle
  paintPx: 1.6, // px per metre in the offscreen picture of the town (its size: the town's metres x this, x dpr)
  dpr: 2, // at most
  redraw: { move: 0.5, turn: 0.035 }, // m moved or rad turned before the map is drawn again
  names: { font: '600 9px system-ui, -apple-system, "Segoe UI", sans-serif', max: 9, hit: 14, gap: 2 }, // place names: font (system fonts only), how many, tap slop (px), min space between names (px)
  colors: { bg: 'rgba(30,27,23,0.78)', land: '#5b5345', road: '#8d867a', walk: '#a59d8e', building: '#3a3229', open: '#4f6a3c', home: '#4a3d30', ring: 'rgba(255,255,255,0.55)', you: '#f0c062', cone: 'rgba(240,192,98,0.35)', look: 'rgba(255,255,255,0.8)', name: '#f4ecda', north: '#e8d9a8' },
  cone: { r: 18, half: 0.55 }, // px, rad: the facing cone
  prefs: { explore: true, street: false, north: false }, // a new player's settings: shown in Explore, off in Behind/Eyes, turning with you
};

/** Street point -> map px (centre cx, cy; scale s px per metre; rot: the map's turn, rad (0 = north-up)). */
export function worldToMap(x, z, at, s, rot, cx, cy) {
  const dx = (x - at.x) * s, dz = (z - at.z) * s, c = Math.cos(rot), n = Math.sin(rot);
  return { x: cx + dx * c - dz * n, y: cy + dx * n + dz * c };
}
/** Map px -> street point: the inverse of worldToMap. */
export function mapToWorld(px, py, at, s, rot, cx, cy) {
  const u = px - cx, v = py - cy, c = Math.cos(rot), n = Math.sin(rot);
  return { x: at.x + (u * c + v * n) / s, z: at.z + (-u * n + v * c) / s };
}
/**
 * The map's turn for a view heading h (radians as nav.js: 0 faces +z, PI/2 faces +x): turning with you puts what's
 * ahead at the top (screen -y); north-up keeps -z at the top.
 */
export const mapTurn = (h, north) => (north ? 0 : h + Math.PI);

/**
 * Mount the minimap. host: the street view's element. o: { plan, small, prefs ({ on, north }), names: [{ id, x, z,
 * text, door: {x, z} }], onJump(x, z), onPlace(id) }. Returns { draw(me, force), set(prefs), el, dispose() }.
 * me: { x, z, heading (facing), view (the camera's look heading) }.
 */
export function createMinimap(host, o, C = MINIMAP) {
  const D = Math.round(o.small ? C.size.small : C.size.big), dpr = Math.min(C.dpr, window.devicePixelRatio || 1);
  const wrap = document.createElement('div'); wrap.className = 'minimap'; wrap.setAttribute('role', 'img'); wrap.setAttribute('aria-label', 'Map');
  const cv = document.createElement('canvas'); cv.width = cv.height = Math.round(D * dpr); wrap.append(cv); host.appendChild(wrap);
  wrap.style.width = wrap.style.height = cv.style.width = cv.style.height = `${D}px`; // CSSOM, not a style attribute (the host CSP)
  const g = cv.getContext('2d');
  // the town painted once: roads, pavements, footprints, open places
  const P = o.plan, B = P.bounds, ps = C.paintPx;
  const pic = document.createElement('canvas'); pic.width = Math.ceil((B.maxX - B.minX) * ps); pic.height = Math.ceil((B.maxZ - B.minZ) * ps);
  { const q = pic.getContext('2d'), r = (rect, col) => { q.fillStyle = col; q.fillRect((rect[0] - B.minX) * ps, (rect[1] - B.minZ) * ps, (rect[2] - rect[0]) * ps, (rect[3] - rect[1]) * ps); };
    q.fillStyle = C.colors.land; q.fillRect(0, 0, pic.width, pic.height);
    for (const s of P.sidewalks) r(s, C.colors.walk);
    for (const rd of P.roads) r(rd, C.colors.road);
    for (const pl of P.places) r(pl.footprint?.rect ?? pl.rect, pl.open ? C.colors.open : pl.kind === 'home' || pl.look?.kind === 'houses' ? C.colors.home : C.colors.building); }
  let prefs = { on: true, north: false, ...(o.prefs ?? {}) }, last = null, view = null; // view: the last drawn transform (for taps)
  wrap.hidden = !prefs.on;
  const s = D / C.span;
  function draw(me, force = false) {
    if (!prefs.on || !me) return false;
    const rot = mapTurn(me.view ?? me.heading, prefs.north);
    if (!force && last && Math.hypot(me.x - last.x, me.z - last.z) < C.redraw.move && Math.abs(rot - last.rot) < C.redraw.turn && Math.abs(me.heading - last.heading) < C.redraw.turn) return false;
    last = { x: me.x, z: me.z, rot, heading: me.heading };
    const cx = D / 2, cy = D / 2; view = { at: { x: me.x, z: me.z }, rot, cx, cy };
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, D, D);
    g.save(); g.beginPath(); g.arc(cx, cy, D / 2 - 1, 0, Math.PI * 2); g.clip();
    g.fillStyle = C.colors.bg; g.fillRect(0, 0, D, D);
    // the town picture, turned about you
    g.save(); g.translate(cx, cy); g.rotate(rot); g.scale(s / ps, s / ps); g.translate(-(me.x - B.minX) * ps, -(me.z - B.minZ) * ps); g.drawImage(pic, 0, 0); g.restore();
    // place names (the nearest few), upright
    g.font = C.names.font; g.textAlign = 'center'; g.textBaseline = 'middle';
    view.labels = [];
    const near = (o.names ?? []).map((n) => ({ n, d: Math.hypot(n.x - me.x, n.z - me.z) })).filter((q) => q.d < C.span * 0.6).sort((a, b) => a.d - b.d).slice(0, C.names.max);
    for (const { n } of near) {
      const p = worldToMap(n.x, n.z, view.at, s, rot, cx, cy), w = g.measureText(n.text).width;
      // nearest first; a name that would overlap one already drawn is left out (tap the map nearer it instead)
      if (view.labels.some((l) => Math.abs(p.x - l.x) < (w + 4 + l.w) / 2 + C.names.gap && Math.abs(p.y - l.y) < 12 + C.names.gap)) continue;
      g.fillStyle = 'rgba(0,0,0,0.45)'; g.fillRect(p.x - w / 2 - 2, p.y - 6, w + 4, 12); g.fillStyle = C.colors.name; g.fillText(n.text, p.x, p.y);
      view.labels.push({ id: n.id, x: p.x, y: p.y, w: w + 4 });
    }
    // you: a cone the way you face, and a line where the camera looks
    const fh = rot + Math.PI - me.heading, vh = rot + Math.PI - (me.view ?? me.heading); // screen angles (0 = up)
    g.translate(cx, cy);
    g.fillStyle = C.colors.cone; g.beginPath(); g.moveTo(0, 0); g.arc(0, 0, C.cone.r, fh - Math.PI / 2 - C.cone.half, fh - Math.PI / 2 + C.cone.half); g.closePath(); g.fill();
    g.strokeStyle = C.colors.look; g.lineWidth = 1.2; g.beginPath(); g.moveTo(0, 0); g.lineTo(Math.sin(vh) * C.cone.r * 1.4, -Math.cos(vh) * C.cone.r * 1.4); g.stroke();
    g.fillStyle = C.colors.you; g.beginPath(); g.arc(0, 0, 3.5, 0, Math.PI * 2); g.fill();
    g.restore();
    // north mark on the rim, and the rim
    const ny = { x: cx + Math.sin(rot) * (D / 2 - 8), y: cy - Math.cos(rot) * (D / 2 - 8) }; // north (-z) on screen
    g.fillStyle = C.colors.north; g.font = C.names.font; g.fillText('N', ny.x, ny.y);
    g.strokeStyle = C.colors.ring; g.lineWidth = 1.5; g.beginPath(); g.arc(cx, cy, D / 2 - 1, 0, Math.PI * 2); g.stroke();
    return true;
  }
  // a tap: a place's name goes to its door; anywhere else jumps (or walks) there
  let down = null;
  wrap.addEventListener('pointerdown', (e) => { e.stopPropagation(); down = { x: e.clientX, y: e.clientY }; });
  wrap.addEventListener('pointerup', (e) => {
    e.stopPropagation(); if (!down || !view || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 10) { down = null; return; } down = null;
    const r = cv.getBoundingClientRect(), px = e.clientX - r.left, py = e.clientY - r.top;
    if (Math.hypot(px - D / 2, py - D / 2) > D / 2) return;
    const lab = view.labels?.find((l) => Math.abs(px - l.x) <= l.w / 2 + 2 && Math.abs(py - l.y) <= C.names.hit / 2);
    if (lab) { o.onPlace?.(lab.id); return; }
    const q = mapToWorld(px, py, view.at, s, view.rot, view.cx, view.cy); o.onJump?.(q.x, q.z);
  });
  return {
    el: wrap,
    get prefs() { return { ...prefs }; },
    /** { on, north } */
    set(p) { prefs = { ...prefs, ...p }; wrap.hidden = !prefs.on; last = null; },
    draw,
    /** for tests: the map px of a street point in the last drawn map */
    toMap(x, z) { if (!view) return null; const p = worldToMap(x, z, view.at, s, view.rot, view.cx, view.cy), r = cv.getBoundingClientRect(); return { x: r.left + p.x, y: r.top + p.y }; },
    dispose() { wrap.remove(); pic.width = pic.height = 0; cv.width = cv.height = 0; },
  };
}
