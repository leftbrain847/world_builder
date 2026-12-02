// Screenshots of the town's vehicles at phone size (iPhone 13 profile): the horse cart close up from the side and three
// quarters, a motor car with its hired driver, and the person you follow riding along on the cart. For judging the
// horse and the seated drivers next to the townsfolk.
// Run after `npm run build`: node tools/street/ride_shots.cjs [outDir]   (env ROOT, DISTDIR, SEED_TIME, CITYWAIT, DESKTOP=1)
const http = require('http'), fs = require('fs'), path = require('path');
const { chromium, devices } = require('playwright');
const ROOT = process.env.ROOT || path.join(__dirname, '..', '..'), DIST = path.join(ROOT, 'dist', process.env.DISTDIR || 'friends');
const ID = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.config.json'), 'utf8')).id;
const OUT = process.argv[2] || path.join(ROOT, 'ride_shots_out');
// the town's seed, the City view's load wait (ms), how long the street runs before a shot (ms), how long it then sits frozen (ms)
const RUN = { seedTime: Number(process.env.SEED_TIME || 1924000000), cityWaitMs: Number(process.env.CITYWAIT || 20000), runMs: 2500, settleMs: 1500 };
// the shots: camera offsets from the vehicle (m: side + = its left, ahead + = its front, up) and where it looks (same frame)
const SHOTS = {
  cart_side: { kind: 'cart', cam: [5.2, 0.6, 1.5], look: [0, 0.6, 1.15] },
  cart_three_quarter: { kind: 'cart', cam: [3.6, 4.6, 2.0], look: [0, 0.2, 1.1] },
  cart_driver: { kind: 'cart', cam: [2.4, 0.2, 1.75], look: [0.25, -0.4, 1.55] },
  car_driver: { kind: 'car', cam: [2.8, 1.4, 1.75], look: [0.3, -0.2, 1.3] },
  ride_along: { kind: 'cart', cam: [-3.6, 1.6, 1.9], look: [0, -0.2, 1.35], ride: true },
};
const T = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.png': 'image/png', '.bin': 'application/octet-stream', '.gltf': 'model/gltf+json' };
const server = http.createServer((req, res) => { let p = decodeURIComponent(req.url.split('?')[0]); if (!p.startsWith(`/${ID}/`)) { res.writeHead(404); return res.end(); }
  p = path.join(DIST, p.slice(ID.length + 2) || 'index.html'); if (fs.existsSync(p) && fs.statSync(p).isDirectory()) p = path.join(p, 'index.html');
  if (!p.startsWith(DIST) || !fs.existsSync(p)) { res.writeHead(404); return res.end(); } res.writeHead(200, { 'Content-Type': T[path.extname(p)] || 'application/octet-stream' }); fs.createReadStream(p).pipe(res); });
server.listen(0, '127.0.0.1', async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const ctx = await b.newContext(process.env.DESKTOP ? { viewport: { width: 1280, height: 800 } } : { ...devices['iPhone 13'] }); const p = await ctx.newPage(); const errs = [];
  p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text().slice(0, 200)); });
  await p.addInitScript((t) => { const real = Date.now; let first = true; Date.now = () => (first ? ((first = false), t) : real()); }, RUN.seedTime);
  const speed = (s) => p.evaluate((s) => document.querySelector(`.speeds button[data-s="${s}"]`).click(), s);
  try {
    await p.goto(`http://127.0.0.1:${server.address().port}/${ID}/`); await p.waitForTimeout(800);
    if (await p.$('#go')) await p.evaluate(() => document.getElementById('go').click());
    await p.evaluate(() => window.__wb.advance(20)); await p.waitForTimeout(RUN.cityWaitMs);
    console.log('walk with', await p.evaluate(() => { const bs = window.__wb.world.beings.filter((x) => !x.gone && x.age > 18); window.__wb.select('being', bs[0].id); return bs[0].name; }));
    await p.waitForTimeout(800);
    await p.evaluate(() => document.querySelector('[data-act="street"]').click());
    await p.waitForFunction(() => document.getElementById('streetwait')?.hidden === true, null, { timeout: 300000 });
    await p.waitForFunction(() => !!window.__wb.street.debug.ride.traffic, null, { timeout: 120000 });
    for (const [name, s] of Object.entries(SHOTS)) {
      if (s.ride) { // the person you follow gets on the cart beside its driver
        await speed(0);
        const ok = await p.evaluate(() => { const D = window.__wb.street.debug, R = D.ride, v = R.traffic.list.find((q) => q.type === 'cart');
          const d = R.debug.doorSpot(v, 'right'); window.__wb.street.setMode('behind'); D.put(d.x, d.z, v.heading); return R.act('vehicle', v.id, 'ride') && !!R.aboard; });
        if (!ok) errs.push(`${name}: could not get on the cart`);
      }
      await speed(1);
      await p.evaluate(({ s }) => {
        const D = window.__wb.street.debug, v = () => D.ride.traffic.list.find((q) => q.type === s.kind && q.driver === 'npc') ?? D.ride.traffic.list.find((q) => q.type === s.kind);
        const at = (o) => { const q = v(), c = Math.cos(q.heading), n = Math.sin(q.heading); return { x: q.x + o[0] * c + o[2] * n, y: o[1] + 1.2, z: q.z - o[0] * n + o[2] * c }; };
        D.view(() => ({ pos: at(s.cam), look: at(s.look) }));
      }, { s });
      await p.waitForTimeout(RUN.runMs); await speed(0); await p.waitForTimeout(RUN.settleMs);
      const info = await p.evaluate((k) => { const v = window.__wb.street.debug.ride.traffic.list.find((q) => q.type === k); return { speed: +v.speed.toFixed(2), driver: v.driver, passengers: v.passengers.length, gait: window.__wb.street.debug.ride.layer?.gaitOf?.(v.id) ?? null, crowd: window.__wb.street.debug.crowd() }; }, s.kind);
      console.log(name.padEnd(20), JSON.stringify(info));
      await p.screenshot({ path: path.join(OUT, `${name}.png`) });
    }
  } catch (e) { errs.push('test ' + e.message.slice(0, 300)); }
  await b.close(); server.close();
  if (errs.length) console.log('errors:\n' + errs.slice(0, 8).join('\n'));
  process.exit(errs.length ? 1 : 0);
});
