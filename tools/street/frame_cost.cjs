// Frame cost at phone size (iPhone 13 profile, headless Chromium on SwiftShader): draw calls and frame time in the City
// view and on the street, the game paused so both builds draw the same scene, and a screenshot of each.
// SwiftShader renders on the CPU, so frame times compare builds on one machine; they are not a phone's frame times.
// Run after `npm run build`: node tools/street/frame_cost.cjs [outDir]   (env ROOT, DISTDIR, FRAMES_MS, DESKTOP=1)
const http = require('http'), fs = require('fs'), path = require('path');
const { chromium, devices } = require('playwright');
const ROOT = process.env.ROOT || path.join(__dirname, '..', '..'), DIST = path.join(ROOT, 'dist', process.env.DISTDIR || 'friends');
const ID = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.config.json'), 'utf8')).id;
const OUT = process.argv[2] || path.join(ROOT, 'frame_cost_out');
// how long to sample each view (ms), how long to let it settle first (ms), the City view's load wait (ms)
const RUN = { seedTime: Number(process.env.SEED_TIME || 1924000000), sampleMs: Number(process.env.FRAMES_MS || 8000), settleMs: 5000, cityWaitMs: Number(process.env.CITYWAIT || 25000) };
const T = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.png': 'image/png' };
const server = http.createServer((req, res) => { let p = decodeURIComponent(req.url.split('?')[0]); if (!p.startsWith(`/${ID}/`)) { res.writeHead(404); return res.end(); }
  p = path.join(DIST, p.slice(ID.length + 2) || 'index.html'); if (fs.existsSync(p) && fs.statSync(p).isDirectory()) p = path.join(p, 'index.html');
  if (!p.startsWith(DIST) || !fs.existsSync(p)) { res.writeHead(404); return res.end(); } res.writeHead(200, { 'Content-Type': T[path.extname(p)] || 'application/octet-stream' }); fs.createReadStream(p).pipe(res); });
server.listen(0, '127.0.0.1', async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const ctx = await b.newContext(process.env.DESKTOP ? { viewport: { width: 1280, height: 800 } } : { ...devices['iPhone 13'] }); const p = await ctx.newPage(); const errs = [];
  p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text().slice(0, 200)); });
  // the same town for every build: a fresh city takes its seed from the first Date.now()
  await p.addInitScript((t) => { const real = Date.now; let first = true; Date.now = () => (first ? ((first = false), t) : real()); }, RUN.seedTime);
  await p.addInitScript(() => { // count draw calls and full-screen passes; count frames
    const D = (window.__draw = { calls: 0, frames: 0 });
    for (const C of [WebGLRenderingContext, WebGL2RenderingContext]) for (const k of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) {
      const o = C.prototype[k]; if (o) C.prototype[k] = function (...a) { D.calls++; return o.apply(this, a); }; }
    const tick = () => { D.frames++; requestAnimationFrame(tick); }; requestAnimationFrame(tick);
  });
  const sample = async (label) => {
    await p.waitForTimeout(RUN.settleMs);
    const a = await p.evaluate(() => ({ ...window.__draw, t: performance.now() })); await p.waitForTimeout(RUN.sampleMs);
    const z = await p.evaluate(() => ({ ...window.__draw, t: performance.now() }));
    const f = z.frames - a.frames, r = { label, frames: f, msPerFrame: +((z.t - a.t) / Math.max(1, f)).toFixed(1), callsPerFrame: +((z.calls - a.calls) / Math.max(1, f)).toFixed(0) };
    console.log(`${label.padEnd(8)} ${String(r.callsPerFrame).padStart(5)} draw calls/frame  ${String(r.msPerFrame).padStart(6)} ms/frame  (${f} frames)`);
    await p.screenshot({ path: path.join(OUT, `${label}.png`) }); return r;
  };
  const out = [];
  try {
    await p.goto(`http://127.0.0.1:${server.address().port}/${ID}/`); await p.waitForTimeout(800);
    if (await p.$('#go')) await p.evaluate(() => document.getElementById('go').click());
    await p.evaluate(() => window.__wb.advance(20)); await p.waitForTimeout(RUN.cityWaitMs);
    await p.evaluate(() => document.querySelector('.speeds button[data-s="0"]').click()); // the same frozen moment for every build
    out.push(await sample('city'));
    console.log('walk with', await p.evaluate(() => { const bs = window.__wb.world.beings.filter((x) => !x.gone && x.age > 18); window.__wb.select('being', bs[0].id); return bs[0].name; }));
    await p.waitForTimeout(800);
    await p.evaluate(() => document.querySelector('[data-act="street"]').click());
    await p.waitForFunction(() => document.getElementById('streetwait')?.hidden === true, null, { timeout: 300000 });
    out.push(await sample('street'));
    // walls Down (web/walls.js): the same spot with rooms open round it, then a raised Explore eye over them
    if (await p.evaluate(() => typeof window.__wb.street.setWalls === 'function')) {
      await p.evaluate(() => window.__wb.street.setWalls('down')); out.push(await sample('street_down'));
      await p.evaluate(() => { window.__wb.street.setWalls('up'); window.__wb.street.setMode('explore'); for (let i = 0; i < 12; i++) window.__wb.street.debug.rig.raise(1); }); out.push(await sample('explore_up'));
      await p.evaluate(() => window.__wb.street.setWalls('down')); out.push(await sample('explore_down'));
      console.log('rooms open', await p.evaluate(() => JSON.stringify(window.__wb.street.debug.doll.debug().map((r) => [r.kind, r.folk]))));
    }
  } catch (e) { errs.push('test ' + e.message.slice(0, 200)); }
  await b.close(); server.close();
  fs.writeFileSync(path.join(OUT, 'frame_cost.json'), JSON.stringify(out, null, 1));
  if (errs.length) console.log('errors:\n' + errs.slice(0, 8).join('\n'));
  process.exit(errs.length ? 1 : 0);
});
