// Explore's camera controls on a phone (iPhone 13 profile, real touch events, the platform's real CSP): the minimap
// toggles and a tap on it jumps the ghost there; a two-finger pinch on the stick's side and the zoom buttons change the
// field of view (and it is remembered per camera mode); holding the up arrow for 1 s of glide raises the eye 1 to 2 m
// smoothly, never more than 5 cm a frame; a tap nudges it a little. Frame-counted, so it reads the same on a slow
// machine. Screenshots of the minimap on and off go to the out dir.
// Run after `npm run build`: node tools/street/explore_check.cjs [out dir]   (env LANDSCAPE=1, SMALL=1: 375 x 667)
const http = require('http'), fs = require('fs'), path = require('path');
const { chromium, devices } = require('playwright');
const ROOT = path.join(__dirname, '..', '..');
const ID = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.config.json'), 'utf8')).id;
const DIST = path.join(ROOT, 'dist', 'friends'), OUT = process.argv[2] || path.join(ROOT, 'dist', 'explore_check');
const hdr = fs.readFileSync(path.join(ROOT, 'platform', 'host', 'src', 'headers.ts'), 'utf8');
const CSP = /'Content-Security-Policy':\s*\n?\s*"([^"]+)"/.exec(hdr)[1];
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.gltf': 'model/gltf+json', '.bin': 'application/octet-stream', '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.hdr': 'application/octet-stream' };
const LIM = { liftMin: 0.9, liftMax: 2.2, jump: 0.05, nudgeMin: 0.1, nudgeMax: 0.4, holdGlide: 1.0 };
fs.mkdirSync(OUT, { recursive: true });
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (!p.startsWith(`/${ID}/`)) { res.writeHead(404); return res.end(); }
  p = path.join(DIST, p.slice(ID.length + 2) || 'index.html'); if (fs.existsSync(p) && fs.statSync(p).isDirectory()) p = path.join(p, 'index.html');
  if (!p.startsWith(DIST) || !fs.existsSync(p)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(p)] || 'application/octet-stream', 'Content-Security-Policy': CSP }); fs.createReadStream(p).pipe(res);
});
server.listen(0, '127.0.0.1', async () => {
  const url = `http://127.0.0.1:${server.address().port}/${ID}/`;
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const dev = { ...devices['iPhone 13'] };
  if (process.env.SMALL) dev.viewport = { width: 375, height: 667 };
  if (process.env.LANDSCAPE) dev.viewport = { width: dev.viewport.height, height: dev.viewport.width };
  const ctx = await b.newContext(dev);
  const p = await ctx.newPage(); const bad = [], fails = [], log = (...a) => console.log(...a);
  p.on('console', (m) => { const t = m.text(); if (m.type() === 'error' || /Content Security Policy/i.test(t)) bad.push(t.slice(0, 220)); });
  p.on('pageerror', (e) => bad.push('pageerror ' + e.message));
  await p.addInitScript((t) => { const real = Date.now; let first = true; Date.now = () => (first ? ((first = false), t) : real()); }, 1924000000);
  const cdp = await ctx.newCDPSession(p);
  const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map((q, i) => ({ x: q.x, y: q.y, id: q.id ?? i, radiusX: 4, radiusY: 4, force: 1 })) });
  const shot = (name) => p.screenshot({ path: path.join(OUT, name) }).then(() => log('  screenshot', path.join(OUT, name)));
  const check = (ok, what) => { log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) fails.push(what); };
  const cc = () => p.evaluate(() => window.__wb.street.debug.camCtl());
  const frames = (n) => p.evaluate((n) => new Promise((r) => { let k = 0; const f = () => (++k >= n ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); }), n);
  const rect = (sel) => p.evaluate((sel) => { const r = document.querySelector(sel)?.getBoundingClientRect(); return r && r.width ? { x: r.left, y: r.top, w: r.width, h: r.height } : null; }, sel);
  try {
    await p.goto(url); await p.waitForTimeout(800);
    if (await p.$('#go')) await p.evaluate(() => document.getElementById('go').click());
    await p.evaluate(() => window.__wb.advance(20));
    await p.evaluate(() => { const b = window.__wb.world.beings.find((x) => !x.gone && x.age > 18); window.__wb.select('being', b.id); });
    await p.waitForTimeout(400);
    await p.evaluate(() => document.querySelector('[data-act="street"]').click());
    await p.waitForFunction(() => document.getElementById('streetwait')?.hidden === true, null, { timeout: 240000 });
    await p.evaluate(() => { document.querySelector('.speeds button[data-s="0"]').click(); document.querySelector('#views [data-v="explore"]').click(); });
    await p.waitForTimeout(2500);
    // 1. the minimap: on in Explore, toggled by its button; a tap on it jumps the ghost
    const shown = () => p.evaluate(() => !document.querySelector('.minimap').hidden);
    check(await shown(), 'the minimap shows in Explore');
    await shot('minimap_on.png');
    const mm = await rect('.minimap'), btn = await rect('#mmbtn'), lift = await rect('#lift'), zbar = await rect('#zbar'), sheet = await rect('aside');
    const vw = await p.evaluate(() => innerWidth), stickEdge = vw * 0.45;
    const overlap = (a, c) => a && c && a.x < c.x + c.w && c.x < a.x + a.w && a.y < c.y + c.h && c.y < a.y + a.h;
    log(`  minimap ${JSON.stringify(mm)} button ${JSON.stringify(btn)} lift ${JSON.stringify(lift)} zoom ${JSON.stringify(zbar)}`);
    check(mm && mm.x >= stickEdge, 'the minimap keeps off the stick\'s side');
    check(!overlap(mm, lift) && !overlap(mm, zbar) && !overlap(btn, lift) && !overlap(btn, zbar), 'the minimap and its button keep off the up/down and zoom controls');
    check(!sheet || mm.y + mm.h <= sheet.y + 1, 'the minimap sits above the bottom sheet');
    const me0 = await p.evaluate(() => window.__wb.street.debug.controlled());
    const tapAt = { x: mm.x + mm.w * 0.5, y: mm.y + mm.h * 0.2 }; // straight ahead on the map (it turns with you)
    await touch('touchStart', [tapAt]); await p.waitForTimeout(50); await touch('touchEnd', []); await p.waitForTimeout(600);
    const me1 = await p.evaluate(() => window.__wb.street.debug.controlled());
    const jumped = Math.hypot(me1.x - me0.x, me1.z - me0.z); log(`  map tap jumped ${jumped.toFixed(1)} m`);
    check(jumped > 10, 'a tap on the minimap jumps the ghost there');
    await p.evaluate(() => document.getElementById('mmbtn').click()); await p.waitForTimeout(300);
    check(!(await shown()), 'the button hides the minimap');
    await shot('minimap_off.png');
    await p.evaluate(() => document.getElementById('mmbtn').click()); await p.waitForTimeout(300);
    check(await shown(), 'and shows it again');
    // 2. zoom: a pinch on the stick's side, and the zoom buttons
    const f0 = (await cc()).fov;
    const L = { x: vw * 0.2, y: await p.evaluate(() => innerHeight * 0.55) };
    await touch('touchStart', [{ x: L.x - 20, y: L.y, id: 1 }]); await touch('touchStart', [{ x: L.x - 20, y: L.y, id: 1 }, { x: L.x + 20, y: L.y, id: 2 }]);
    for (let k = 1; k <= 10; k++) { await touch('touchMove', [{ x: L.x - 20 - 8 * k, y: L.y, id: 1 }, { x: L.x + 20 + 8 * k, y: L.y, id: 2 }]); await p.waitForTimeout(16); }
    await touch('touchEnd', []); await frames(3);
    const f1 = (await cc()).fov; log(`  pinch on the stick's side: fov ${f0.toFixed(1)} -> ${f1.toFixed(1)}`);
    check(f1 < f0 - 3, 'a two-finger pinch on the stick\'s side zooms in');
    const zb = await rect('#zbar [data-z="-1"]');
    await touch('touchStart', [{ x: zb.x + zb.w / 2, y: zb.y + zb.h / 2 }]); await frames(40); await touch('touchEnd', []); await frames(20);
    const f2 = (await cc()).fov; log(`  zoom out held 40 frames: fov ${f1.toFixed(1)} -> ${f2.toFixed(1)}`);
    check(f2 > f1 + 1, 'holding zoom-out widens the view');
    await p.evaluate(() => document.querySelector('#views [data-v="behind"]').click()); await p.waitForTimeout(800);
    const zb2 = (await cc()).zoom;
    await p.evaluate(() => document.querySelector('#views [data-v="explore"]').click()); await p.waitForTimeout(800);
    const zb3 = (await cc()).fov; log(`  behind zoom ${zb2.toFixed(2)}, back in Explore fov ${zb3.toFixed(1)}`);
    check(Math.abs(zb3 - f2) < 0.6, 'Explore keeps its own zoom');
    // 3. up: hold for 1 s of glide, measured frame by frame
    const up = await rect('#lift [data-dir="1"]');
    const l0 = (await cc()).lift;
    await touch('touchStart', [{ x: up.x + up.w / 2, y: up.y + up.h / 2 }]);
    // every frame recorded, from the press until the glide has eased out after the release
    await p.evaluate(() => { const D = window.__wb.street.debug, T = (window.__liftTrace = { held: [], after: [], up: false, done: false }); const f = () => { const c = D.camCtl(); (T.up ? T.after : T.held).push(c.lift); if (!T.up && c.held >= window.__liftNeed) T.reached = true; if (T.up && c.v === 0 && T.after.length > 3) { T.done = true; return; } requestAnimationFrame(f); }; requestAnimationFrame(f); });
    await p.evaluate((n) => { window.__liftNeed = n; }, LIM.holdGlide);
    await p.waitForFunction(() => window.__liftTrace.reached, null, { timeout: 120000, polling: 'raf' });
    await p.evaluate(() => { window.__liftTrace.up = true; }); await touch('touchEnd', []);
    await p.waitForFunction(() => window.__liftTrace.done, null, { timeout: 120000 });
    const { held: trace, after } = await p.evaluate(() => window.__liftTrace);
    const all = [l0, ...trace, ...after], rise = trace[trace.length - 1] - l0;
    let jump = 0; for (let i = 1; i < all.length; i++) jump = Math.max(jump, Math.abs(all[i] - all[i - 1]));
    log('  steps over 5 cm:', JSON.stringify(all.map((v, i) => (i ? [i, +(v - all[i - 1]).toFixed(3)] : null)).filter((q) => q && Math.abs(q[1]) > 0.05)));
    log(`  held 1 s of glide: rose ${rise.toFixed(2)} m over ${trace.length} frames, eased out over ${after.length}; biggest step ${(jump * 100).toFixed(1)} cm`);
    check(rise >= LIM.liftMin && rise <= LIM.liftMax, 'holding up for 1 s raises the eye 1 to 2 m');
    check(jump <= LIM.jump + 1e-6, 'no frame jumps more than 5 cm');
    const n0 = (await cc()).lift;
    await touch('touchStart', [{ x: up.x + up.w / 2, y: up.y + up.h / 2 }]); await p.waitForTimeout(60); await touch('touchEnd', []); await frames(60);
    const nudge = (await cc()).lift - n0; log(`  a tap nudged ${nudge.toFixed(2)} m`);
    check(nudge >= LIM.nudgeMin && nudge <= LIM.nudgeMax, 'a tap gives a small nudge');
    await shot('explore_raised.png');
  } catch (err) { fails.push('test: ' + String(err?.message || err).slice(0, 300)); }
  check(!bad.length, `no console errors${bad.length ? ': ' + bad.slice(0, 4).join(' | ') : ''}`);
  await b.close(); server.close();
  log(fails.length ? `FAIL (${fails.length})` : 'PASS');
  process.exit(fails.length ? 1 : 0);
});
