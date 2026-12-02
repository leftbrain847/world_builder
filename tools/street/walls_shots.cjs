// Screenshots of Walls Up / Cutaway / Down (web/walls.js) at phone size (iPhone 13 profile), served with the platform's
// real CSP: a room Up, Cutaway and Down; the town in Cutaway with a building between the camera and the person; the
// town Down from a raised Explore eye and from the City view, rooms open and full of people. Prints what is open.
// Run after `npm run build`: node tools/street/walls_shots.cjs [outDir]   (env SEED_TIME, CITYWAIT, WARM, DESKTOP=1,
// ONLY=room,cutaway,down,city: just those groups)
const http = require('http'), fs = require('fs'), path = require('path');
const { chromium, devices } = require('playwright');
const ROOT = process.env.ROOT || path.join(__dirname, '..', '..'), DIST = path.join(ROOT, 'dist', process.env.DISTDIR || 'friends');
const ID = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.config.json'), 'utf8')).id;
const OUT = process.argv[2] || path.join(ROOT, 'walls_shots_out');
const hdr = fs.readFileSync(path.join(ROOT, 'platform', 'host', 'src', 'headers.ts'), 'utf8');
const CSP = /'Content-Security-Policy':\s*\n?\s*"([^"]+)"/.exec(hdr)[1];
// the town's seed, the City view's load wait, how long the street warms up (models in), how long walls take to settle (ms)
const RUN = { seedTime: Number(process.env.SEED_TIME || 1924000000), cityWaitMs: Number(process.env.CITYWAIT || 20000), warmMs: Number(process.env.WARM || 20000), settleMs: 2500,
  hour: Number(process.env.HOUR || 0), // advance the game to this many ticks past the start before going down (0 = as it is)
  down: { up: 26, back: 24 }, // m: the raised eye over the busy blocks (Down)
  cut: { back: 9, up: 5 }, // m: the Cutaway camera past the building, and how high
};
const T = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.png': 'image/png', '.bin': 'application/octet-stream', '.gltf': 'model/gltf+json', '.hdr': 'application/octet-stream' };
const only = (k) => !process.env.ONLY || process.env.ONLY.split(',').includes(k);
const server = http.createServer((req, res) => { let p = decodeURIComponent(req.url.split('?')[0]); if (!p.startsWith(`/${ID}/`)) { res.writeHead(404); return res.end(); }
  p = path.join(DIST, p.slice(ID.length + 2) || 'index.html'); if (fs.existsSync(p) && fs.statSync(p).isDirectory()) p = path.join(p, 'index.html');
  if (!p.startsWith(DIST) || !fs.existsSync(p)) { res.writeHead(404); return res.end(); } res.writeHead(200, { 'Content-Type': T[path.extname(p)] || 'application/octet-stream', 'Content-Security-Policy': CSP }); fs.createReadStream(p).pipe(res); });
server.listen(0, '127.0.0.1', async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const ctx = await b.newContext(process.env.DESKTOP ? { viewport: { width: 1280, height: 800 } } : { ...devices['iPhone 13'] }); const p = await ctx.newPage(); const errs = [];
  p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => { const t = m.text(); if (m.type() === 'error' || /Content Security Policy/.test(t)) errs.push(t.slice(0, 200)); });
  await p.addInitScript((t) => { const real = Date.now; let first = true; Date.now = () => (first ? ((first = false), t) : real()); }, RUN.seedTime);
  const speed = (s) => p.evaluate((s) => document.querySelector(`.speeds button[data-s="${s}"]`).click(), s);
  const shot = async (name, info) => { await p.screenshot({ path: path.join(OUT, `${name}.png`) }); console.log(name.padEnd(18), info ? JSON.stringify(info) : '', '->', path.join(OUT, `${name}.png`)); };
  const walls = (m) => p.evaluate((m) => { const s = window.__wb.street; s.setWalls(m); }, m);
  try {
    await p.goto(`http://127.0.0.1:${server.address().port}/${ID}/`); await p.waitForTimeout(800);
    if (await p.$('#go')) await p.evaluate(() => document.getElementById('go').click());
    await p.evaluate((h) => window.__wb.advance(20 + h), RUN.hour); await p.waitForTimeout(RUN.cityWaitMs);
    console.log('walk with', await p.evaluate(() => { const bs = window.__wb.world.beings.filter((x) => !x.gone && x.age > 18); window.__wb.select('being', bs[0].id); return bs[0].name; }));
    await p.waitForTimeout(800);
    await p.evaluate(() => document.querySelector('[data-act="street"]').click());
    await p.waitForFunction(() => document.getElementById('streetwait')?.hidden === true, null, { timeout: 300000 });
    await p.waitForTimeout(RUN.warmMs);
    // the busiest places (most people the sim has there)
    const busy = await p.evaluate(() => { const W = window.__wb.world, D = window.__wb.street.debug; const n = (id) => W.beings.filter((x) => !x.gone && x.at === id && x.goal === id).length;
      return D.ghostFrames.map((f) => ({ id: f.id, n: n(f.id) })).sort((a, c) => c.n - a.n); });
    console.log('busy', JSON.stringify(busy.slice(0, 6)));
    if (only('down')) { // the town Down, from a raised Explore eye over the busiest block
      await p.evaluate(() => document.querySelector('#views [data-v="explore"]').click()); await p.waitForTimeout(1500);
      await p.evaluate(() => document.getElementById('wallsbtn').click()); await p.evaluate(() => document.getElementById('wallsbtn').click()); // Up -> Cutaway -> Down, by the button
      const focus = await p.evaluate((id) => { const pp = window.__wb.street.debug.plan.places.find((q) => q.id === id); return pp.door ? { x: pp.door.sx, z: pp.door.sz } : null; }, busy[0].id);
      await p.evaluate(({ f, R }) => { const D = window.__wb.street.debug; D.ghostTo(f.x, f.z); D.view(() => ({ pos: { x: f.x, y: R.up, z: f.z + R.back }, look: { x: f.x, y: 0, z: f.z - 4 } })); }, { f: focus, R: RUN.down });
      await p.waitForTimeout(RUN.settleMs * 3);
      await shot('town_down_explore', { walls: await p.evaluate(() => window.__wb.street.walls), open: await p.evaluate(() => window.__wb.street.debug.doll.debug()), crowd: await p.evaluate(() => window.__wb.street.debug.crowd()) });
      await p.evaluate(({ f }) => { window.__wb.street.debug.view(() => ({ pos: { x: f.x + 14, y: 11, z: f.z + 12 }, look: { x: f.x, y: 0.5, z: f.z - 5 } })); }, { f: focus });
      await p.waitForTimeout(RUN.settleMs);
      await shot('town_down_close', { open: await p.evaluate(() => window.__wb.street.debug.doll.open) });
      await p.evaluate(() => window.__wb.street.debug.view(null));
      await walls('up'); await p.evaluate(() => document.querySelector('#views [data-v="behind"]').click()); await p.waitForTimeout(1500);
    }
    if (only('cutaway')) { // the person on the pavement behind a building; the camera on its far side
      const set = await p.evaluate((id) => { const S = window.__wb.street, D = S.debug, pp = D.plan.places.find((q) => q.id === id) ?? D.plan.places.find((q) => q.door);
        const d = pp.door, r = pp.footprint.rect, cx = (r[0] + r[2]) / 2, cz = (r[1] + r[3]) / 2; S.setMode('behind'); D.put(d.sx, d.sz, Math.atan2(d.nx, d.nz));
        const dx = cx - d.sx, dz = cz - d.sz, L = Math.hypot(dx, dz), far = L + Math.max(r[2] - r[0], r[3] - r[1]) / 2;
        return { p: { x: d.sx, z: d.sz }, c: { x: d.sx + dx / L * far, z: d.sz + dz / L * far }, id: pp.id }; }, busy[1]?.id ?? busy[0].id);
      const view = ({ s, R }) => { const ux = s.c.x - s.p.x, uz = s.c.z - s.p.z, L = Math.hypot(ux, uz); window.__wb.street.debug.view(() => ({ pos: { x: s.c.x + ux / L * R.back, y: R.up, z: s.c.z + uz / L * R.back }, look: { x: s.p.x, y: 1.2, z: s.p.z } })); };
      await p.evaluate(view, { s: set, R: RUN.cut }); await p.waitForTimeout(RUN.settleMs);
      await shot('town_cutaway_up', { building: set.id });
      await walls('cutaway'); await p.waitForTimeout(RUN.settleMs);
      await shot('town_cutaway', { building: set.id, cut: await p.evaluate(() => [...window.__wb.street.debug.town.cut.heights].map((h, i) => [i, +h.toFixed(2)]).filter((q) => q[1] < 1e4)) });
      await p.evaluate(() => window.__wb.street.debug.view(null)); await walls('up');
    }
    if (only('room')) { // inside the busiest room: Up, Cutaway, Down
      await p.evaluate(() => document.querySelector('#views [data-v="behind"]').click()); await p.waitForTimeout(800);
      await p.evaluate((id) => window.__wb.street.enter(id), busy[0].id);
      await p.waitForFunction(() => !!window.__wb.street.inside, null, { timeout: 20000 }); await p.waitForTimeout(6000); await speed(0);
      for (const m of ['up', 'cutaway', 'down']) { await walls(m); await p.waitForTimeout(RUN.settleMs); await shot(`room_${m}`, { cuts: await p.evaluate(() => window.__wb.street.debug.roomCut()?.cuts), folk: await p.evaluate(() => window.__wb.street.debug.room().folk.length) }); }
      await walls('up'); await p.evaluate(() => window.__wb.street.leave()); await p.waitForTimeout(1500); await speed(1);
    }
    if (only('city')) { // the City view Down: zoomed in on the busy blocks
      await p.evaluate(() => document.querySelector('#views [data-v="city"]').click());
      await p.waitForFunction(() => !document.getElementById('zoom').hidden, null, { timeout: 120000 }).catch(() => {}); await p.waitForTimeout(8000);
      for (let i = 0; i < 4; i++) { await p.evaluate(() => document.getElementById('zin').click()); await p.waitForTimeout(300); }
      await p.evaluate(() => { const b = document.getElementById('wallsbtn'); while (b.dataset.w !== 'down') b.click(); }); await p.waitForTimeout(RUN.settleMs * 4);
      await shot('city_down', {});
      await p.evaluate(() => document.getElementById('wallsbtn').click()); await p.waitForTimeout(RUN.settleMs); // -> up
      await shot('city_up', {});
    }
  } catch (e) { errs.push('test ' + e.message.slice(0, 300)); }
  await b.close(); server.close();
  if (errs.length) console.log('errors:\n' + errs.slice(0, 8).join('\n'));
  process.exit(errs.length ? 1 : 0);
});
