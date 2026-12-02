// The move stick and the Explore ghost on a phone (iPhone 13 profile, real touch events through the DevTools protocol),
// served with the platform's real CSP. Checks: a left-side drag walks the person you control the way the camera faces
// and runs at full deflection; letting go stops them; a right-side drag turns the camera; both at once work; a tap on
// a door opens its menu; in Explore the ghost floats through a wall into the real room; no console errors.
// Run after `npm run build`: node tools/street/stick_check.cjs [out dir for screenshots]
const http = require('http'), fs = require('fs'), path = require('path');
const { chromium, devices } = require('playwright');
const ROOT = path.join(__dirname, '..', '..');
const ID = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.config.json'), 'utf8')).id;
const DIST = path.join(ROOT, 'dist', 'friends'), OUT = process.argv[2] || path.join(ROOT, 'dist', 'stick_check');
const hdr = fs.readFileSync(path.join(ROOT, 'platform', 'host', 'src', 'headers.ts'), 'utf8');
const CSP = /'Content-Security-Policy':\s*\n?\s*"([^"]+)"/.exec(hdr)[1];
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.gltf': 'model/gltf+json', '.bin': 'application/octet-stream',
  '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.hdr': 'application/octet-stream', '.md': 'text/markdown' };
// where the thumbs go (CSS px on a 390 x 664 view): the stick on the left, the camera drag on the right
const T = { stick: { x: 95, y: 470 }, look: { x: 300, y: 380 }, full: 70, hold: 1600, frames: 12 };
fs.mkdirSync(OUT, { recursive: true });
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (!p.startsWith(`/${ID}/`)) { res.writeHead(404); return res.end(); }
  p = path.join(DIST, p.slice(ID.length + 2) || 'index.html');
  if (fs.existsSync(p) && fs.statSync(p).isDirectory()) p = path.join(p, 'index.html');
  if (!p.startsWith(DIST) || !fs.existsSync(p)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(p)] || 'application/octet-stream', 'Content-Security-Policy': CSP, 'X-Content-Type-Options': 'nosniff' });
  fs.createReadStream(p).pipe(res);
});
server.listen(0, '127.0.0.1', async () => {
  const url = `http://127.0.0.1:${server.address().port}/${ID}/`;
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const ctx = await b.newContext({ ...devices['iPhone 13'] });
  const p = await ctx.newPage(); const bad = [], fails = [], log = (...a) => console.log(...a);
  p.on('console', (m) => { const t = m.text(); if (m.type() === 'error' || /Content Security Policy|violates/i.test(t)) bad.push(t.slice(0, 220)); });
  p.on('pageerror', (e) => bad.push('pageerror ' + e.message));
  await p.addInitScript(() => document.addEventListener('securitypolicyviolation', (e) => console.error('CSP violation', e.violatedDirective, e.blockedURI)));
  await p.addInitScript((t) => { const real = Date.now; let first = true; Date.now = () => (first ? ((first = false), t) : real()); }, 1924000000);
  const cdp = await ctx.newCDPSession(p);
  const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map((q, i) => ({ x: q.x, y: q.y, id: q.id ?? i, radiusX: 4, radiusY: 4, force: 1 })) });
  const shot = (name) => p.screenshot({ path: path.join(OUT, name) }).then(() => log('  screenshot', path.join(OUT, name)));
  const check = (ok, what) => { log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) fails.push(what); };
  const me = () => p.evaluate(() => window.__wb.street.debug.controlled());
  const yaw = () => p.evaluate(() => window.__wb.street.debug.rig.yaw);
  /** Let n frames of the page go by (measurements count frames, not milliseconds). */
  const frames = (n) => p.evaluate((n) => new Promise((r) => { let k = 0; const f = () => (++k >= n ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); }), n);
  /** Wait until whoever you control has eased to a full stop. */
  const stopped = () => p.waitForFunction(() => { const c = window.__wb.street.debug.controlled(); return !c.moving && c.speed < 1e-3 && c.steerV === 0; }, null, { timeout: 5000, polling: 'raf' });
  /**
   * Hold the stick at offset (dx, dy) px, nudging it in over T.frames moves. ms: how long to hold, or an async
   * function to run while it is held (it measures, then the stick lets go). mid: a callback halfway (screenshots).
   */
  async function stickHold(dx, dy, ms, mid, look) {
    const s = { ...T.stick, id: 1 }, l = look ? { ...T.look, id: 2 } : null;
    await touch('touchStart', [s]);
    if (l) await touch('touchStart', [s, l]);
    for (let k = 1; k <= T.frames; k++) {
      const q = { x: s.x + dx * k / T.frames, y: s.y + dy * k / T.frames, id: 1 }, pts = [q];
      if (l) pts.push({ x: l.x + look.dx * k / T.frames, y: l.y + look.dy * k / T.frames, id: 2 });
      await touch('touchMove', pts); await p.waitForTimeout(16);
    }
    const held = { x: s.x + dx, y: s.y + dy, id: 1 };
    const t0 = Date.now(); let didMid = false;
    if (typeof ms === 'function') await ms();
    else while (Date.now() - t0 < ms) { await p.waitForTimeout(120); if (mid && !didMid && Date.now() - t0 > ms / 2) { didMid = true; await mid(); } }
    if (l) await touch('touchEnd', [held]);
    await touch('touchEnd', []);
  }
  try {
    await p.goto(url); await p.waitForTimeout(800);
    if (await p.$('#go')) await p.evaluate(() => document.getElementById('go').click());
    await p.evaluate(() => window.__wb.advance(20));
    await p.evaluate(() => { const b = window.__wb.world.beings.find((x) => !x.gone && x.age > 18); window.__wb.select('being', b.id); });
    await p.waitForTimeout(400);
    await p.evaluate(() => document.querySelector('[data-act="street"]').click());
    await p.waitForFunction(() => document.getElementById('streetwait')?.hidden === true, null, { timeout: 240000 });
    await p.waitForTimeout(4000);
    check(await p.evaluate(() => document.getElementById('gait').hidden), 'Walk/Run/Stop pill hidden with the stick');
    // 0. Explore: the ghost floats through a wall into the real room, people at their spots
    await p.evaluate(() => { document.querySelector('.speeds button[data-s="0"]').click(); document.querySelector('#views [data-v="explore"]').click(); }); await p.waitForTimeout(2000); // morning light; the ghost moves with the game paused
    const room = await p.evaluate(() => { const S = window.__wb.street, D = S.debug, W = window.__wb.world;
      const busy = (id) => W.beings.filter((b) => !b.gone && b.at === id && b.goal === id).length;
      const f = [...D.ghostFrames].sort((a, b) => busy(b.id) - busy(a.id))[0];
      const r = f.rect, mx = (r.minX + r.maxX) / 2, q = f.toStreet(mx, r.minZ - 4.5);
      D.ghostTo(q.x, q.z); D.explorer.heading = f.hToStreet(0) - D.rig.yaw; // behind the building, facing its back wall
      return { id: f.id, busy: busy(f.id), name: D.plan.places.find((pp) => pp.id === f.id)?.key }; });
    log(`  ghost room: ${room.name} (${room.busy} people there)`);
    await p.waitForTimeout(1500); await shot('ghost_1_outside_wall.png');
    let through = false;
    await stickHold(0, -T.full, 1500, async () => { await shot('ghost_2_passing_through.png'); });
    await p.waitForTimeout(1200);
    through = await p.evaluate(() => window.__wb.street.inside);
    check(!!through && through.id === room.id, `the ghost floated into the ${room.name} room`);
    await p.waitForTimeout(2500);
    const folk = await p.evaluate(() => window.__wb.street.debug.room()?.folk ?? []);
    log(`  people in the room: ${folk.length} (${folk.filter((f) => f.seated).length} seated)`);
    await shot('ghost_3_inside_room.png');
    await p.evaluate(() => { const R = window.__wb.street.debug.rig; R.dragStart(0, 0); R.dragMove(-500, 0); R.dragEnd(); }); await p.waitForTimeout(800); // look round the room
    await shot('ghost_3b_inside_room_turned.png');
    check(folk.length > 0 || room.busy === 0, 'people at their spots inside');
    const me3 = await me(); check(me3.ghost, 'still a ghost inside');
    // out again through a wall: back on the street where it passed, not at the door
    await stickHold(0, -T.full, 4500, () => shot('ghost_4a_leaving.png'));
    await p.waitForTimeout(1500);
    const outNow = await p.evaluate(() => ({ inside: window.__wb.street.inside }));
    check(!outNow.inside, 'out through the far wall, back on the street');
    await shot('ghost_4_out_the_back.png');
    await p.evaluate(() => { document.querySelector('.speeds button[data-s="1"]').click(); document.querySelector('#views [data-v="behind"]').click(); }); await p.waitForTimeout(2500);

    // stand them on an open stretch of street, facing along it
    const open = await p.evaluate(() => { const D = window.__wb.street.debug, P = D.plan, fp = P.footprints.map((f) => f.rect);
      const free = (x, z, m) => fp.every((r) => x < r[0] - m || x > r[2] + m || z < r[1] - m || z > r[3] + m);
      let best = null, bd = -1; // the open point furthest from any building
      for (let z = 10; z < P.bounds.maxZ - 10; z += 1) for (let x = 10; x < P.bounds.maxX - 10; x += 1) {
        const d = Math.min(...fp.map((r) => Math.hypot(Math.max(r[0] - x, 0, x - r[2]), Math.max(r[1] - z, 0, z - r[3]))));
        if (d > bd) { bd = d; best = { x, z, clear: d }; }
      } return best; });
    check(!!open, `an open stretch of street at ${JSON.stringify(open)}`);
    await p.evaluate(({ x, z }) => { const S = window.__wb.street; S.debug.put(x, z, 0); }, open); await p.waitForTimeout(1200);
    // 1. push up, full deflection: away from the camera, running
    const a0 = await me(), y0 = await yaw();
    let midMe = null;
    await stickHold(0, -T.full, T.hold, async () => { midMe = await me(); await shot('stick_1_run_mid_drag.png'); });
    const a1 = await me();
    const camFwd = a0.heading + y0, moved = { x: a1.x - a0.x, z: a1.z - a0.z }, dist = Math.hypot(moved.x, moved.z);
    const along = dist > 0 ? (moved.x * Math.sin(camFwd) + moved.z * Math.cos(camFwd)) / dist : 0;
    log(`  moved ${dist.toFixed(2)} m, ${(along * 100).toFixed(0)}% along the camera's forward; mid-drag speed ${midMe?.speed.toFixed(2)} m/s`);
    check(dist > 1.5 && along > 0.9, 'stick up walks away from the camera');
    check(midMe && midMe.speed > 2.3, 'full deflection runs');
    { const d = (await yaw()) + a1.heading - camFwd; check(Math.abs(Math.atan2(Math.sin(d), Math.cos(d))) < 0.05, 'the camera kept its world angle'); }
    // 2. released: stops (with a short ease)
    let stopOk = true; await stopped().catch(() => { stopOk = false; });
    const r1 = await me(); await frames(45); const r2 = await me();
    log(`  after release: speed ${r2.speed.toFixed(3)}, drift over 45 frames ${Math.hypot(r2.x - r1.x, r2.z - r1.z).toFixed(4)} m`);
    check(stopOk && !r2.moving && Math.hypot(r2.x - r1.x, r2.z - r1.z) < 1e-3, 'letting go stops them');
    // 2b. a small push strolls
    let stroll = null; await stickHold(0, -22, 900, async () => { stroll = await me(); });
    log(`  small push: ${stroll?.speed.toFixed(2)} m/s`); check(stroll && stroll.speed > 0.05 && stroll.speed < 1.2, 'a small push strolls');
    await p.waitForTimeout(500);
    // 2c. push right: goes to the camera's right
    await p.evaluate(({ x, z }) => window.__wb.street.debug.put(x, z, 0), open); await stopped(); await frames(30); // stood still, camera settled
    const c0 = await me(), cy = await yaw(), H = cy + c0.heading - Math.PI / 2; // the camera's right, in the world
    let p1 = null, p2 = null, settled = true;
    await stickHold(T.full, 0, async () => {
      await p.waitForFunction((H) => { const c = window.__wb.street.debug.controlled(), d = c.heading - H; return Math.abs(Math.atan2(Math.sin(d), Math.cos(d))) < 0.01 && c.steerV > 0.99; }, H, { timeout: 5000, polling: 'raf' }).catch(() => { settled = false; });
      p1 = await me(); await frames(20); p2 = await me(); // after the turn: the direction from 20 frames of travel
    });
    await stopped().catch(() => {});
    const mv = { x: p2.x - p1.x, z: p2.z - p1.z }, md = Math.hypot(mv.x, mv.z), cos = md > 0 ? (mv.x * Math.sin(H) + mv.z * Math.cos(H)) / md : 0;
    log(`  right: turn settled ${settled}, ${md.toFixed(2)} m over 20 frames, cos to the camera's right ${cos.toFixed(4)}`);
    check(settled && md > 0.3 && cos > 0.995, 'stick right goes to the camera\'s right');
    await p.waitForTimeout(500);
    // 3. a right-side drag turns the camera
    const yy0 = await yaw();
    await touch('touchStart', [{ ...T.look }]); for (let k = 1; k <= 10; k++) { await touch('touchMove', [{ x: T.look.x - 12 * k, y: T.look.y }]); await p.waitForTimeout(16); } await touch('touchEnd', []);
    const yy1 = await yaw(); log(`  camera yaw ${yy0.toFixed(2)} -> ${yy1.toFixed(2)}`); check(Math.abs(yy1 - yy0) > 0.3, 'a right-side drag turns the camera');
    await p.waitForTimeout(400);
    // 4. both thumbs at once
    const b0 = await me(), by0 = await yaw();
    await stickHold(0, -T.full, 1400, () => shot('stick_2_two_thumbs.png'), { dx: -90, dy: 0 });
    const b1 = await me(), by1 = await yaw();
    check(Math.hypot(b1.x - b0.x, b1.z - b0.z) > 1 && Math.abs(by1 - by0) > 0.2, 'stick and camera drag together');
    await p.waitForTimeout(600);
    // 5. a tap on a door opens its menu (the game paused, so the sim doesn't walk them off)
    await p.evaluate(() => document.querySelector('.speeds button[data-s="0"]').click());
    const door = await p.evaluate(() => { const S = window.__wb.street, D = S.debug, d = D.plan.doors.find((q) => D.plan.places.find((pp) => pp.id === q.placeId)?.key === 'diner') ?? D.plan.doors[0];
      D.put(d.sx + d.nx * 3, d.sz + d.nz * 3, Math.atan2(-d.nx, -d.nz)); return { x: d.x, z: d.z, placeId: d.placeId }; });
    await p.evaluate(() => { const R = window.__wb.street.debug.rig; R.dragStart(0, 0); R.hold(R.yaw); R.dragEnd(); }); // camera straight behind
    await p.waitForTimeout(1500);
    const at = await p.evaluate(({ x, z }) => window.__wb.street.debug.screen(x, 2.35, z), door); // the top of the door, above anyone standing in it
    log(`  door on screen at ${at.x.toFixed(0)}, ${at.y.toFixed(0)}`);
    await touch('touchStart', [{ x: at.x, y: at.y }]); await p.waitForTimeout(60); await touch('touchEnd', []); await p.waitForTimeout(600);
    const menu = await p.evaluate(() => { const m = document.getElementById('streetmenu'); return m.hidden ? null : m.textContent; });
    log(`  menu: ${menu}`); check(!!menu && /Go in/.test(menu), 'a tap on a door opens its menu');
    await shot('stick_3_door_menu.png');
    await p.evaluate(() => document.querySelector('#streetmenu .x')?.click());
    if (await p.evaluate(() => !!window.__wb.street.inside)) { await p.evaluate(() => window.__wb.street.leave()); await p.waitForTimeout(1500); }

    // 6. driving with the stick: up is throttle, left/right steers, down brakes; letting go coasts
    await p.evaluate(() => document.querySelector('.speeds button[data-s="1"]').click());
    await p.waitForFunction(() => !!window.__wb.street.debug.ride.traffic, null, { timeout: 120000, polling: 500 });
    const car = await p.evaluate(() => { const S = window.__wb.street, D = S.debug, R = D.ride, v = R.traffic.list.find((q) => q.type === 'car' && !q.driver) ?? R.traffic.list.find((q) => q.type === 'car') ?? R.traffic.list[0];
      const d = R.debug.doorSpot(v, 'left'); S.setMode('behind'); D.put(d.x, d.z, v.heading); return { id: v.id, ok: R.act('vehicle', v.id, 'drive') && R.aboard?.role === 'driver' }; });
    check(car.ok, 'got in to drive');
    await p.waitForTimeout(800);
    const vOf = () => p.evaluate((id) => { const v = window.__wb.street.debug.ride.traffic.get(id); return { x: v.x, z: v.z, heading: v.heading, speed: v.speed ?? 0, wheel: v.steer ?? 0, input: v.input ? { ...v.input } : null }; }, car.id);
    const v0 = await vOf(); let vMid = null;
    await stickHold(0, -T.full, 2200, async () => { vMid = await vOf(); });
    const v1 = await vOf();
    log(`  drove ${Math.hypot(v1.x - v0.x, v1.z - v0.z).toFixed(1)} m, throttle mid-drag ${vMid?.input?.throttle?.toFixed(2)}`);
    check(vMid?.input?.throttle > 0.9 && Math.hypot(v1.x - v0.x, v1.z - v0.z) > 1, 'stick up drives the car forward');
    check(v1.input && Math.abs(v1.input.throttle) < 1e-6 && Math.abs(v1.input.steer) < 1e-6, 'letting go of the stick coasts (no throttle, no steer)');
    let sMid = null; await stickHold(T.full * 0.8, -T.full * 0.6, 1500, async () => { sMid = await vOf(); });
    const v2 = await vOf(), dh = Math.atan2(Math.sin(v2.heading - v1.heading), Math.cos(v2.heading - v1.heading));
    log(`  steer ${sMid?.input?.steer?.toFixed(2)}, front wheels ${((sMid?.wheel ?? 0) * 180 / Math.PI).toFixed(0)} deg, heading changed ${(dh * 180 / Math.PI).toFixed(0)} deg (it turns only while it rolls)`);
    check(sMid?.input?.steer > 0.5 && sMid.wheel < -0.05, 'stick right steers (the front wheels turn right)');
    let bMid = null; await stickHold(0, T.full, 1200, async () => { bMid = await vOf(); });
    check(bMid?.input?.throttle < -0.9, 'stick down brakes (then reverses)');
    await p.evaluate((id) => window.__wb.street.debug.ride.act('vehicle', id, 'get_out'), car.id);
    await p.waitForFunction(() => !window.__wb.street.debug.ride.aboard, null, { timeout: 30000 }).catch(() => {});
    await p.waitForTimeout(800);

    // 7. climbing with the stick: up climbs, letting go stops on the rungs, down climbs back
    const lad = await p.evaluate(() => { const S = window.__wb.street, D = S.debug, R = D.ride, l = R.ladders.ladders[0]; D.put(l.x, l.z, l.facing);
      return { id: l.id, ok: R.act('ladder', l.id, 'climb') && !!D.controlled() }; });
    await p.waitForTimeout(400);
    const yNow = () => p.evaluate(() => { const w = window.__wb.street.debug.walkers.get(window.__wb.street.following); return { y: w.agent.y ?? 0, climb: !!w.agent.climb, stage: w.agent.climb?.stage ?? null }; });
    await p.waitForFunction(() => { const w = window.__wb.street.debug.walkers.get(window.__wb.street.following); return w.agent.climb?.stage === 'climb'; }, null, { timeout: 20000, polling: 'raf' }).catch(() => {});
    const h0 = await yNow(); await frames(30); const h1 = await yNow();
    log(`  on the ladder: ${JSON.stringify(h0)} -> ${JSON.stringify(h1)} after 30 frames, no stick`);
    check(lad.ok && h0.climb && Math.abs(h1.y - h0.y) < 1e-3, 'on the rungs with no stick: you hold still');
    await stickHold(0, -T.full, 1500); const h2 = await yNow(); await frames(30); const h3 = await yNow();
    log(`  stick up 1.5 s: ${h1.y.toFixed(2)} -> ${h2.y.toFixed(2)} m, then ${h3.y.toFixed(2)} 30 frames after letting go`);
    check(h2.y > h1.y + 0.3, 'stick up climbs');
    check(Math.abs(h3.y - h2.y) < 1e-3 && h3.climb, 'letting go stops mid-climb');
    await stickHold(0, T.full, 900); const h4 = await yNow();
    check(h4.y < h3.y - 0.2, 'stick down climbs back down');
    await shot('stick_4_ladder.png');
    await stickHold(0, T.full, 6000); await p.waitForTimeout(800); const h5 = await yNow();
    log(`  back down: ${JSON.stringify(h5)}`); check(!h5.climb, 'all the way down, off the ladder');
  } catch (err) { fails.push('test: ' + String(err?.message || err).slice(0, 300)); }
  check(!bad.length, `no console errors${bad.length ? ': ' + bad.slice(0, 4).join(' | ') : ''}`);
  await b.close(); server.close();
  log(fails.length ? `FAIL (${fails.length})` : 'PASS');
  process.exit(fails.length ? 1 : 0);
});
