// Phone memory budget test (iPhone 13 profile). Walks city -> select -> "Walk with" -> city -> someone else -> Eyes -> into the
// diner and out again (ROOMS=4 times, the first a warm-up; fails if the heap keeps growing) -> city, then CYCLES more street round trips, and fails if live 2D canvases go over CANVAS_MB (default 64; iOS caps canvas
// memory on its own and getContext('2d') starts returning null), if the GPU memory peak (textures + buffers, counted by gpumem.js, mipmaps
// and depth buffers not included) goes over the budget or the JS heap keeps growing (a leak).
// iOS Safari kills a page that holds too much memory ("A problem repeatedly occurred"); this is the guard against that.
// Run after `npm run build`: node tools/street/mem_budget.cjs [budgetMB=350]   (env CYCLES=2, LEAK_MB=40)
const http = require('http'), fs = require('fs'), path = require('path');
const { chromium, devices } = require('playwright');
const ROOT = process.env.ROOT || path.join(__dirname, '..', '..'), DIST = path.join(ROOT, 'dist', process.env.DISTDIR || 'friends');
const ID = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.config.json'), 'utf8')).id;
const BUDGET = Number(process.argv[2] || 350);
const CANVAS_MB = Number(process.env.CANVAS_MB || 64); // live 2D canvas backing stores
// leak check: GC passes before each reading, warm-up room visits not counted, allowed growth after warm-up
const MEM = { gcPasses: 3, warmRooms: 1, rooms: Number(process.env.ROOMS ?? 4), roomLeakMb: Number(process.env.ROOM_LEAK_MB || 8) };
const T = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.png': 'image/png' };
const server = http.createServer((req, res) => { let p = decodeURIComponent(req.url.split('?')[0]); if (!p.startsWith(`/${ID}/`)) { res.writeHead(404); return res.end(); }
  p = path.join(DIST, p.slice(ID.length + 2) || 'index.html'); if (fs.existsSync(p) && fs.statSync(p).isDirectory()) p = path.join(p, 'index.html');
  if (!p.startsWith(DIST) || !fs.existsSync(p)) { res.writeHead(404); return res.end(); } res.writeHead(200, { 'Content-Type': T[path.extname(p)] || 'application/octet-stream' }); fs.createReadStream(p).pipe(res); });
server.listen(0, '127.0.0.1', async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--enable-precise-memory-info', '--js-flags=--expose-gc'] });
  const ctx = await b.newContext({ ...devices['iPhone 13'] }); const p = await ctx.newPage(); const errs = [];
  p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text().slice(0, 160)); });
  await p.addInitScript({ path: path.join(__dirname, 'gpumem.js') });
  const MB = (x) => (x / 1048576).toFixed(0);
  // heap via the DevTools protocol: a full, synchronous collection, then the exact used size (performance.memory is
  // bucketed and lags, and window.gc() alone leaves WebGL wrappers waiting on finalizers, which made the leak check flaky)
  const cdp = await ctx.newCDPSession(p); await cdp.send('Performance.enable');
  const heapNow = async () => { for (let i = 0; i < MEM.gcPasses; i++) await cdp.send('HeapProfiler.collectGarbage'); const { metrics } = await cdp.send('Performance.getMetrics'); return metrics.find((m) => m.name === 'JSHeapUsedSize')?.value ?? 0; };
  const snap = async (label) => { const heap = await heapNow(); const s = { ...(await p.evaluate(() => ({ ...window.__gpu, canv: document.querySelectorAll('canvas').length, c2d: window.__canvas ? window.__canvas() : { mb: 0, n: 0 } }))), heap };
    console.log(`${label.padEnd(28)} gpu ${MB(s.tex + s.buf).padStart(5)} MB (tex ${MB(s.tex)}, buf ${MB(s.buf)})  peak ${MB(s.peak)}  heap ${MB(s.heap)} MB  contexts ${s.ctx}  2d canvases ${s.c2d.n} = ${s.c2d.mb.toFixed(0)} MB`); if (s.c2d.mb > CANVAS_MB) errs.push(`${label}: 2D canvases hold ${s.c2d.mb.toFixed(0)} MB (budget ${CANVAS_MB} MB; iOS caps canvas memory)`); return s; };
  const waitStreet = () => p.waitForFunction(() => document.getElementById('streetwait')?.hidden === true, null, { timeout: 300000 });
  let peak = 0;
  try {
    await p.goto(`http://127.0.0.1:${server.address().port}/${ID}/`); await p.waitForTimeout(800);
    if (await p.$('#go')) await p.evaluate(() => document.getElementById('go').click());
    await p.evaluate(() => window.__wb.advance(20)); await p.waitForTimeout(Number(process.env.CITYWAIT || 25000)); await snap('city loaded');
    const pick = async (k) => p.evaluate((k) => { const bs = window.__wb.world.beings.filter((x) => !x.gone && x.age > 18); window.__wb.select('being', bs[k].id); return bs[k].name; }, k);
    console.log('select', await pick(0)); await p.waitForTimeout(800);
    await p.evaluate(() => document.querySelector('[data-act="street"]').click()); await p.waitForTimeout(500); await waitStreet(); await p.waitForTimeout(4000); await snap('walk with #1');
    await p.evaluate(() => document.querySelector('#views [data-v="city"]').click()); await p.waitForTimeout(4000); await snap('back to city');
    console.log('select', await pick(5)); await p.waitForTimeout(800);
    await p.evaluate(() => document.querySelector('[data-act="street"]').click()); await p.waitForTimeout(500); await waitStreet(); await p.waitForTimeout(4000); const s = await snap('walk with #2');
    await p.evaluate(() => document.querySelector('#views [data-v="pov"]').click()); await p.waitForTimeout(3000); await snap('eyes');
    // into a place and out again, twice: the room is built on the way in and freed on the way out (no growth)
    const room = async (what) => p.evaluate((what) => { const S = window.__wb.street; if (what === 'in') S.enter(S.debug.plan.places.find((q) => q.key === 'diner').id); else S.leave(); }, what);
    const isIn = () => p.evaluate(() => !!window.__wb.street?.inside);
    let r0 = null;
    for (let c = 0; c < MEM.rooms; c++) {
      await room('in'); await p.waitForTimeout(4000); if (!(await isIn())) errs.push(`room cycle ${c + 1}: did not go inside`); await snap(`room ${c + 1} inside`);
      await room('out'); await p.waitForTimeout(3000); if (await isIn()) errs.push(`room cycle ${c + 1}: did not come out`); const o2 = await snap(`room ${c + 1} out`);
      // the first visit warms caches (shaders, shared materials), so growth is measured from the second visit on
      if (c === MEM.warmRooms) r0 = o2; else if (c > MEM.warmRooms) { const g = (o2.heap - r0.heap) / 1048576; console.log(`heap growth over ${c - MEM.warmRooms} more room visits: ${g.toFixed(1)} MB`); if (g > MEM.roomLeakMb) errs.push(`heap grew ${g.toFixed(1)} MB over room visits (leak)`); }
    }
    await p.evaluate(() => document.querySelector('#views [data-v="city"]').click()); await p.waitForTimeout(3000); let e = await snap('city again');
    const heap0 = e.heap;
    for (let c = 0; c < Number(process.env.CYCLES ?? 2); c++) { // leak check: down to the street and back, again and again
      await pick(2 + c); await p.waitForTimeout(500);
      await p.evaluate(() => document.querySelector('[data-act="street"]').click()); await p.waitForTimeout(500); await waitStreet(); await p.waitForTimeout(3000); await snap(`cycle ${c + 1} street`);
      await p.evaluate(() => document.querySelector('#views [data-v="city"]').click()); await p.waitForTimeout(3000); e = await snap(`cycle ${c + 1} city`);
    }
    if (process.env.SNAP) { const cdp = await ctx.newCDPSession(p); const chunks = []; cdp.on('HeapProfiler.addHeapSnapshotChunk', (m) => chunks.push(m.chunk)); await cdp.send('HeapProfiler.takeHeapSnapshot', { reportProgress: false }); fs.writeFileSync(process.env.SNAP, chunks.join('')); }
    const growth = (e.heap - heap0) / 1048576; console.log(`heap growth over ${process.env.CYCLES ?? 2} round trips: ${growth.toFixed(0)} MB`);
    if (growth > Number(process.env.LEAK_MB || 40)) errs.push(`heap grew ${growth.toFixed(0)} MB over ${process.env.CYCLES ?? 2} street round trips (leak)`);
    peak = e.peak;
  } catch (err) { errs.push('test: ' + err.message.slice(0, 200)); }
  await b.close(); server.close();
  if (errs.length) console.log('errors:\n' + errs.slice(0, 8).join('\n'));
  const ok = !errs.length && (!BUDGET || peak / 1048576 <= BUDGET);
  console.log(ok ? `PASS peak ${(peak / 1048576).toFixed(0)} MB${BUDGET ? ' <= ' + BUDGET : ''}` : `FAIL peak ${(peak / 1048576).toFixed(0)} MB${BUDGET ? ' > ' + BUDGET + ' MB budget' : ''}`);
  process.exit(ok ? 0 : 1);
});
