// 1924 interior kinds for interiors.js: a shop, a diner, a bar with a stage, an office (bank, city hall, precinct and
// newspaper variants), a home, a church with pews and a workshop, plus the words that pick them (interiorFor).
// Layouts get the engine's toolkit T (interiors.js documents it) and place furniture in region r; they import nothing.
// Keep each layout's calls to kit.rng() in order: the same seed must give the same room.
const PI = Math.PI;

export const layouts = {
  shop(kit, r, room, spec, T) {
    const pal = spec.palette;
    const backLen = r.x1 - r.x0;
    T.shelf(kit, (r.x0 + r.x1) / 2, r.z0 + 0.2, 0, backLen, 0.4, Math.min(2.2, room.h - 0.4), 4, pal);
    // counter parallel to the back wall, an aisle behind it for the clerk, a gap at one end to get through
    const len = Math.min(3.4, backLen - 2.2), cz = r.z0 + 0.4 + 1.0 + 0.3;
    const gapLeft = kit.rng() < 0.5, cx = gapLeft ? r.x1 - 0.5 - len / 2 : r.x0 + 0.5 + len / 2;
    if (len > 0.8) {
      T.counter(kit, cx, cz, 0, len);
      kit.spot('clerk', 'serve', { x: cx, y: 0, z: cz - 0.75 }, 0);
      if (len > 2.6) kit.spot('clerk_2', 'serve', { x: cx + (gapLeft ? -1 : 1) * len * 0.3, y: 0, z: cz - 0.75 }, 0);
      kit.spot('customer', 'shop', { x: cx, y: 0, z: cz + 0.8 }, PI);
    }
    // side shelves from in front of the counter to the door zone
    const z0 = cz + 0.6, sl = r.z1 - z0;
    if (sl > 1.2) for (const s of [-1, 1]) {
      const x = s < 0 ? r.x0 + 0.2 : r.x1 - 0.2, zc = z0 + sl / 2;
      T.shelf(kit, x, zc, -s * PI / 2, sl, 0.4, Math.min(2.0, room.h - 0.5), 4, pal);
      kit.spot(`browse_${s < 0 ? 'l' : 'r'}`, 'shop', { x: x - s * 0.75, y: 0, z: zc }, s * PI / 2);
    }
    // a display table in the middle when there's room
    const tz = z0 + sl / 2, tb = T.footprint(0, tz, 0, 1.2, 0.7);
    if (r.x1 - r.x0 > 5 && sl > 2 && T.fits(kit, r, tb, 0.9)) {
      T.table(kit, 0, tz, 1.2, 0.7);
      for (let i = 0; i < 6; i++) kit.put('goods', -0.45 + i * 0.18, 0.76, tz + (kit.rng() - 0.5) * 0.3, kit.rng() * PI, [0.14, 0.1 + kit.rng() * 0.12, 0.14], T.tint(kit, pal));
      kit.spot('browse_table', 'shop', { x: 0, y: 0, z: tz + 0.8 }, PI);
    }
  },

  diner(kit, r, room, spec, T) {
    const W = r.x1 - r.x0;
    // back bar (kitchen pass) along the back wall, counter in front of it with stools
    kit.add('metal', T.box(W, 0.95, 0.55, (r.x0 + r.x1) / 2, 0.475, r.z0 + 0.275)); kit.solid('backbar', (r.x0 + r.x1) / 2, r.z0 + 0.275, 0, W, 0.55, 0.95);
    kit.add('metal', T.cyl(0.18, 0.55, r.x0 + 0.6, 0.95, r.z0 + 0.28, 10));
    const len = Math.min(6, W - 1.6), cz = r.z0 + 0.55 + 0.9 + 0.3, cx = r.x1 - len / 2 - 0.2;
    T.counter(kit, cx, cz, 0, len);
    kit.spot('cook', 'work', { x: r.x0 + 0.6, y: 0, z: r.z0 + 0.95 }, PI);
    kit.spot('waiter', 'serve', { x: cx, y: 0, z: cz - 0.65 }, 0);
    const n = Math.floor((len - 0.2) / 0.75);
    for (let i = 0; i < n; i++) T.stool(kit, `stool_${i}`, cx - len / 2 + 0.45 + i * 0.75, cz + 0.6, PI);
    // booths along the side walls: bench, table, bench (along z)
    const z0 = cz + 0.6 + 1.4, unit = 0.55 + 0.75 + 0.55 + 0.25; let k = 0;
    for (const s of W > 5.2 ? [-1, 1] : [1]) {
      for (let z = z0; z + unit - 0.25 <= r.z1; z += unit) {
        const tx = s < 0 ? r.x0 + 0.6 : r.x1 - 0.6, tz = z + 0.55 + 0.375;
        if (!T.fits(kit, r, T.footprint(tx, tz, 0, 1.2, unit - 0.25))) continue;
        T.table(kit, tx, tz, 1.1, 0.75);
        const a = T.bench(kit, tx, z + 0.275, 0, 1.2, 'fabric'), b = T.bench(kit, tx, z + unit - 0.25 - 0.275, PI, 1.2, 'fabric');
        kit.spot(`booth_${k}_a`, 'sit', a.seat, 0, { furniture: a, from: s < 0 ? PI / 2 : -PI / 2 });
        kit.spot(`booth_${k}_b`, 'sit', b.seat, PI, { furniture: b, from: s < 0 ? PI / 2 : -PI / 2 });
        k++;
      }
    }
  },

  bar(kit, r, room, spec, T) {
    const pal = spec.palette;
    // bar along the left wall, back shelf of bottles behind it
    const len = Math.min(r.z1 - r.z0 - 1.0, 7), bz = r.z0 + 1.0 + len / 2, bx = r.x0 + 0.4 + 0.8 + 0.3;
    T.shelf(kit, r.x0 + 0.2, bz, PI / 2, len, 0.35, Math.min(2.1, room.h - 0.4), 4, pal);
    T.counter(kit, bx, bz, PI / 2, len, 0.6, 1.08);
    kit.spot('bartender', 'serve', { x: bx - 0.7, y: 0, z: bz }, PI / 2);
    const n = Math.floor((len - 0.3) / 0.8);
    for (let i = 0; i < n; i++) T.stool(kit, `bar_${i}`, bx + 0.62, bz - len / 2 + 0.5 + i * 0.8, -PI / 2, 'drink');
    // stage in the back-right corner
    const sw = Math.min(4, (r.x1 - r.x0) * 0.45), sd = Math.min(2.4, (r.z1 - r.z0) * 0.3), sh = 0.45;
    const sx = r.x1 - sw / 2, sz = r.z0 + sd / 2;
    kit.add('wood', T.box(sw, sh, sd, sx, sh / 2, sz)); kit.solid('stage', sx, sz, 0, sw, sd, sh);
    kit.spot('stage', 'stand', { x: sx, y: sh, z: sz }, 0, { raised: true });
    if (sw > 2.4) kit.spot('stage_2', 'stand', { x: sx - sw * 0.25, y: sh, z: sz - sd * 0.15 }, 0, { raised: true });
    // round tables with chairs in the open floor
    const x0 = bx + 0.62 + 0.9 + 0.9, z0 = sz + sd / 2 + 1.0; let k = 0;
    for (let z = z0 + 0.45; z + 0.9 <= r.z1; z += 2.1) for (let x = x0; x + 0.9 <= r.x1; x += 2.1) {
      if (!T.fits(kit, r, T.footprint(x, z, 0, 1.8, 1.8))) continue;
      T.table(kit, x, z, 0.8, 0.8, true);
      const seats = 2 + Math.floor(kit.rng() * 3); // 2-4
      const order = [0, PI, PI / 2, -PI / 2];
      for (let i = 0; i < seats; i++) { const h = order[i], f = T.fwd(h); T.chair(kit, `table_${k}_${i}`, x - f.x * 0.62, z - f.z * 0.62, h); }
      k++;
    }
  },

  office(kit, r, room, spec, T) {
    const v = spec.variant || null;
    // filing cabinets along the left wall from the back
    const nc = Math.min(6, Math.floor((r.z1 - r.z0) * 0.5 / 0.55));
    for (let i = 0; i < nc; i++) {
      const z = r.z0 + 0.3 + i * 0.55;
      kit.add('metal', T.box(0.6, 1.32, 0.5, r.x0 + 0.3, 0.66, z));
      kit.add('trim', T.merge([0.35, 0.75, 1.1].map((y) => T.box(0.02, 0.03, 0.18, r.x0 + 0.61, y, z))));
      kit.solid('cabinet', r.x0 + 0.3, z, PI / 2, 0.5, 0.6, 1.32);
    }
    let z0 = r.z0 + 0.4, x0 = r.x0 + 0.6 + 1.0;
    if (v === 'bank' || v === 'city_hall' || v === 'precinct') {
      // a counter across the room, a gap at the left end; banks get a teller cage of bars on it
      const cz = r.z0 + 2.6, len = r.x1 - x0, cx = x0 + len / 2;
      T.counter(kit, cx, cz, 0, len, 0.6, 1.05);
      const tellers = Math.max(1, Math.min(4, Math.floor(len / 1.6)));
      const at = Array.from({ length: tellers }, (_, i) => x0 + (i + 0.5) * (len / tellers));
      if (v === 'bank') {
        const bars = []; const top = Math.min(2.3, room.h - 0.2);
        for (let x = x0 + 0.05; x < x0 + len - 0.02; x += 0.12) if (!at.some((t) => Math.abs(t - x) < 0.3)) bars.push(T.cyl(0.012, top - 1.05, x, 1.05, cz, 4));
        bars.push(T.box(len, 0.05, 0.05, cx, top, cz));
        kit.add('metal', T.merge(bars));
        kit.add('metal', T.box(1.4, 2.0, 0.2, r.x1 - 1.0, 1.0, r.z0 + 0.1)); kit.solid('vault', r.x1 - 1.0, r.z0 + 0.1, 0, 1.4, 0.2, 2.0);
      }
      at.forEach((x, i) => {
        kit.spot(`${v === 'bank' ? 'teller' : 'clerk'}_${i}`, 'serve', { x, y: 0, z: cz - 0.75 }, 0);
        kit.spot(`window_${i}`, 'stand', { x, y: 0, z: cz + 0.8 }, PI);
      });
      z0 = cz + 0.3 + 1.6; x0 = r.x0 + 0.6 + 1.0;
    }
    // desks in rows, everyone facing the door; a chair behind each
    let k = 0;
    for (let z = z0 + 0.35; z + 0.35 + 0.95 <= r.z1 + 0.6; z += 2.3) for (let x = x0 + 0.7; x + 0.7 <= r.x1; x += 2.2) {
      if (!T.fits(kit, r, T.footprint(x, z + 0.2, 0, 1.4, 1.4))) continue;
      kit.add('wood', T.merge([T.box(1.4, 0.04, 0.7, x, 0.74, z + 0.35), T.box(0.04, 0.72, 0.68, x - 0.68, 0.36, z + 0.35), T.box(0.04, 0.72, 0.68, x + 0.68, 0.36, z + 0.35), T.box(1.36, 0.5, 0.03, x, 0.45, z + 0.68)]));
      kit.solid('desk', x, z + 0.35, 0, 1.4, 0.7, 0.76);
      T.chair(kit, `desk_${k}`, x, z - 0.25, 0, 'work');
      k++;
    }
    if (v === 'newspaper' && T.fits(kit, r, T.footprint(r.x1 - 1.0, r.z0 + 0.8, 0, 1.6, 1.2))) {
      kit.add('metal', T.merge([T.box(1.6, 1.3, 1.2, r.x1 - 1.0, 0.65, r.z0 + 0.8), T.cyl(0.35, 1.3, r.x1 - 1.0, 0.3, r.z0 + 0.8, 10)]));
      kit.solid('press', r.x1 - 1.0, r.z0 + 0.8, 0, 1.6, 1.2, 1.6);
      kit.spot('pressman', 'work', { x: r.x1 - 1.0, y: 0, z: r.z0 + 1.9 }, PI);
    }
  },

  home(kit, r, room, spec, T) {
    const s = kit.rng() < 0.5 ? -1 : 1; // bed side
    const bx = s < 0 ? r.x0 + 0.5 : r.x1 - 0.5, bz = r.z0 + 1.0;
    kit.add('wood', T.merge([T.box(1.0, 0.3, 2.0, bx, 0.15, bz), T.box(1.0, 0.9, 0.06, bx, 0.45, r.z0 + 0.03)]));
    kit.add('fabric', T.merge([T.box(0.94, 0.18, 1.9, bx, 0.39, bz + 0.03), T.box(0.6, 0.1, 0.3, bx, 0.53, r.z0 + 0.25)]));
    const bed = kit.solid('bed', bx, bz, 0, 1.0, 2.0, 0.55, { seat: { x: bx, y: 0.5, z: bz } });
    kit.spot('bed', 'sleep', bed.seat, 0, { furniture: bed });
    // stove against the back wall on the other side, its pipe up to the ceiling
    const sx = s < 0 ? r.x1 - 0.45 : r.x0 + 0.45, sz = r.z0 + 0.32;
    kit.add('metal', T.merge([T.box(0.75, 0.85, 0.6, sx, 0.425, sz), T.cyl(0.07, room.h - 0.85, sx, 0.85, sz - 0.15)]));
    kit.solid('stove', sx, sz, 0, 0.75, 0.6, 0.85);
    kit.spot('stove', 'work', { x: sx, y: 0, z: sz + 0.75 }, PI);
    // table with two chairs, on the stove side toward the front
    const tx = s < 0 ? r.x1 - 1.1 : r.x0 + 1.1, tz = Math.max(sz + 0.3 + 1.0 + 0.4, (r.z0 + r.z1) / 2 + 0.2);
    if (T.fits(kit, r, T.footprint(tx, tz, 0, 2.2, 0.8), 0.15)) {
      T.table(kit, tx, tz, 0.8, 0.8);
      T.chair(kit, 'table_a', tx - 0.62, tz, PI / 2); T.chair(kit, 'table_b', tx + 0.62, tz, -PI / 2);
    }
    // a chest at the foot of the bed if it fits
    const cz = bz + 1.0 + 0.3;
    if (T.fits(kit, r, T.footprint(bx, cz, 0, 0.9, 0.45))) { kit.add('wood', T.box(0.9, 0.5, 0.45, bx, 0.25, cz)); kit.solid('chest', bx, cz, 0, 0.9, 0.45, 0.5); }
    if (room.windowX != null) kit.spot('window', 'stand', { x: room.windowX, y: 0, z: room.iz - 0.55 }, 0);
  },

  church(kit, r, room, spec, T) {
    // altar and lectern at the back, an aisle runner, pews either side
    const az = r.z0 + 1.3;
    kit.add('trim', T.box(Math.min(3.4, r.x1 - r.x0 - 1), 0.04, 2.4, 0, 0.02, r.z0 + 1.2)); // chancel carpet (flat, walkable)
    kit.add('wood', T.box(1.6, 1.0, 0.7, 0, 0.5, az)); kit.add('fabric', T.box(1.66, 0.02, 0.76, 0, 1.01, az));
    kit.solid('altar', 0, az, 0, 1.6, 0.7, 1.0);
    kit.spot('priest', 'stand', { x: 0, y: 0, z: az - 0.85 }, 0);
    const lx = Math.min(1.9, r.x1 - 0.5);
    kit.add('wood', T.box(0.5, 1.15, 0.4, lx, 0.575, az + 0.6)); kit.solid('lectern', lx, az + 0.6, 0, 0.5, 0.4, 1.15);
    kit.add('fabric', T.box(1.1, 0.01, r.z1 - az - 0.4, 0, 0.005, (az + 0.4 + room.iz) / 2));
    const aisle = 0.7, side = 0.65, pl = Math.min(4.5, room.ix - aisle - side);
    if (pl < 1.2) return;
    let row = 0;
    for (let z = az + 0.35 + 1.4; z + 0.3 <= r.z1; z += 1.05, row++) for (const s of [-1, 1]) {
      const x = s * (aisle + pl / 2);
      const p = T.bench(kit, x, z, PI, pl, 'wood', 0.95); p.kind = 'pew';
      const n = Math.max(1, Math.floor(pl / 0.65));
      for (let i = 0; i < n; i++) kit.spot(`pew_${row}_${s < 0 ? 'l' : 'r'}_${i}`, 'pray', { x: x - pl / 2 + (i + 0.5) * (pl / n), y: 0.47, z }, PI, { furniture: p, from: PI });
    }
  },

  workshop(kit, r, room, spec, T) {
    const pal = spec.palette;
    // work benches along both side walls
    let k = 0;
    for (const s of [-1, 1]) for (let z = r.z0 + 1.8; z + 1.0 <= r.z1; z += 2.6) {
      const x = s < 0 ? r.x0 + 0.4 : r.x1 - 0.4, h = -s * PI / 2;
      if (!T.fits(kit, r, T.footprint(x, z, h, 2.0, 0.8))) continue;
      const g = T.merge([T.box(2.0, 0.08, 0.8, 0, 0.86, 0), ...[[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([a, b]) => T.box(0.07, 0.82, 0.07, a * 0.92, 0.41, b * 0.35)), T.box(1.9, 0.04, 0.7, 0, 0.2, 0)]).rotateY(h).translate(x, 0, z);
      kit.add('wood', g); kit.solid('bench', x, z, h, 2.0, 0.8, 0.9);
      kit.add('metal', T.box(0.25, 0.2, 0.2, x - s * 0.1, 0.99, z + 0.5));
      kit.spot(`bench_${k++}`, 'work', { x: x - s * 1.05, y: 0, z }, s * PI / 2);
    }
    // machinery blocks down the middle
    const mx0 = r.x0 + 0.4 + 0.8 + 1.3, mx1 = r.x1 - 0.4 - 0.8 - 1.3; k = 0;
    if (mx1 - mx0 > 1.0) for (let z = r.z0 + 2.0; z + 1.0 <= r.z1 - 0.6; z += 3.0) {
      const sx = Math.min(mx1 - mx0, 1.2 + kit.rng() * 1.2), sz = 1.0 + kit.rng() * 0.8, hh = 1.0 + kit.rng() * 1.2, x = (mx0 + mx1) / 2;
      if (!T.fits(kit, r, T.footprint(x, z + sz / 2, 0, sx, sz))) continue;
      kit.add('metal', T.merge([T.box(sx, hh, sz, x, hh / 2, z + sz / 2), T.cyl(0.5, 0.15, x + sx / 2 + 0.08, hh * 0.6 - 0.5, z + sz / 2, 12)]));
      kit.solid('machine', x, z + sz / 2, 0, sx + 0.3, sz, hh);
      kit.spot(`machine_${k++}`, 'work', { x, y: 0, z: z + sz + 0.55 }, PI);
    }
    // crate stacks in the back corners
    for (const s of [-1, 1]) {
      const cx = s < 0 ? r.x0 + 0.55 : r.x1 - 0.55, cz = r.z0 + 0.55;
      const n = 1 + Math.floor(kit.rng() * 3);
      for (let i = 0; i < n; i++) { const e = 0.85 - i * 0.08; kit.put('crate', cx + (kit.rng() - 0.5) * 0.06, i * 0.85 - i * 0.04 * (i ? 1 : 0), cz, (kit.rng() - 0.5) * 0.2, [e, 0.8, e], T.tint(kit, pal)); }
      if (T.fits(kit, r, T.footprint(cx + s * -1.0, cz, 0, 0.8, 0.8))) { kit.put('crate', cx - s * 1.0, 0, cz, 0.1, [0.7, 0.7, 0.7], T.tint(kit, pal)); kit.solid('crate', cx - s * 1.0, cz, 0, 0.8, 0.8, 0.7); }
      kit.solid('crates', cx, cz, 0, 1.0, 1.0, n * 0.8);
    }
    kit.spot('foreman', 'stand', { x: 0, y: 0, z: r.z1 - 0.2 }, PI);
  },
};

export const interiors = {
  kinds: {
    shop: { layout: layouts.shop, tris: 30000 },
    diner: { layout: layouts.diner, tris: 30000 },
    bar: { layout: layouts.bar, tris: 30000 },
    office: { layout: layouts.office, tris: 30000, variants: ['bank', 'city_hall', 'precinct', 'newspaper'] },
    home: { layout: layouts.home, tris: 20000 },
    church: { layout: layouts.church, tris: 30000, windowSides: ['left', 'right'], window: { sill: 1.2, top: 3.6, w: 0.8 } },
    workshop: { layout: layouts.workshop, tris: 30000, windowSides: ['front', 'left', 'right'] },
  },
  // what people do at the spots these layouts make
  verbs: ['serve', 'sit', 'stand', 'work', 'pray', 'sleep', 'drink', 'shop'],
  // interiorFor(place): the first rule with a word among the place's props, tags, kind, type or name words wins
  rules: [
    { words: ['bank'], kind: 'office', variant: 'bank' },
    { words: ['precinct', 'police'], kind: 'office', variant: 'precinct' },
    { words: ['city_hall', 'hall', 'civic', 'courthouse'], kind: 'office', variant: 'city_hall' },
    { words: ['newspaper', 'press', 'paper'], kind: 'office', variant: 'newspaper' },
    { words: ['faith', 'church', 'chapel', 'temple'], kind: 'church' },
    { words: ['food', 'diner', 'cafe', 'restaurant', 'eat'], kind: 'diner' },
    { words: ['leisure', 'bar', 'club', 'saloon', 'speakeasy', 'drink'], kind: 'bar' },
    { words: ['home', 'house', 'flat', 'tenement', 'room', 'apartment'], kind: 'home' },
    { words: ['office', 'clerk', 'admin'], kind: 'office' },
    { words: ['work', 'industry', 'factory', 'ironworks', 'warehouse', 'workshop', 'mill', 'garage'], kind: 'workshop' },
  ],
  fallback: 'shop',
};
