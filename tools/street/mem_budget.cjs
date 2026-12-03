// Phone memory budget test (iPhone 13 profile). Walks city -> select -> "Walk with" -> city -> someone else -> Eyes -> into the
// diner and out again (ROOMS=4 times, the first a warm-up; fails if the heap keeps growing) -> Explore, the ghost floats
// through the diner's wall into its room and out again (GHOSTS=4 times, the first a warm-up, the same leak check), the
// character designer opened from the street and closed (DESIGNS=4 times, the same check, plus no canvas left behind) -> city, then CYCLES more street round trips, and fails if live 2D canvases go over CANVAS_MB (default 64; iOS caps canvas
// memory on its own and getContext('2d') starts returning null), if the GPU memory peak (textures + buffers, counted by gpumem.js, mipmaps
// and depth buffers not included) goes over the budget or the JS heap keeps growing (a leak).
// iOS Safari kills a page that holds too much memory ("A problem repeatedly occurred"); this is the guard against that.
// Then a walk round the town: the game paused with the streets busy, the Explore camera jumps to WALK.spots spots far
// apart, twice (the first pass warms up, the second, backwards, is measured), and fails if more rigged people are alive
// than the crowd's pool holds, or the heap or GPU memory grows by more than WALK.leakMb / WALK.gpuMb over the second pass.
// Run after `npm run build`: node tools/street/mem_budget.cjs [budgetMB=350]   (env CYCLES=2, LEAK_MB=40, WALK_SPOTS=10, WALK_LEAK_MB=6, WALK_GPU_MB=8)
const http = require('http'), fs = require('fs'), path = require('path');
const { chromium, devices } = require('playwright');
const ROOT = process.env.ROOT || path.join(__dirname, '..', '..'), DIST = path.join(ROOT, 'dist', process.env.DISTDIR || 'friends');
const ID = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.config.json'), 'utf8')).id;
const BUDGET = Number(process.argv[2] || 350);
const CANVAS_MB = Number(process.env.CANVAS_MB || 64); // live 2D canvas backing stores
// leak check: GC passes before each reading, warm-up room visits not counted, allowed growth after warm-up
const MEM = { gcPasses: 3, warmRooms: 1, rooms: Number(process.env.ROOMS ?? 4), roomLeakMb: Number(process.env.ROOM_LEAK_MB || 8), ghosts: Number(process.env.GHOSTS ?? 4), ghostWaitMs: 20000, ghostSettleMs: 1000,
  designs: Number(process.env.DESIGNS ?? 4), designWaitMs: 120000, designStayMs: 3000, designLeakMb: Number(process.env.DESIGN_LEAK_MB || 8), designGpuMb: Number(process.env.DESIGN_GPU_MB || 8) };
// the walk: how many spots (at least min), how long to stay at each (ms), allowed heap and GPU growth (MB), how
// far from the person picked at a spot the camera stands (m), how many people out of doors to wait for, and how long the town may run (4x) to get them out (ms)
const WALK = { spots: Number(process.env.WALK_SPOTS ?? 10), min: 6, stayMs: Number(process.env.WALK_STAY ?? 3000), leakMb: Number(process.env.WALK_LEAK_MB || 6), gpuMb: Number(process.env.WALK_GPU_MB || 8), off: 3, busy: 16, busyWaitMs: 90000, warmPasses: Number(process.env.WALK_WARM ?? 2), settleMs: 2000, settleMb: 0.5, settleMaxMs: 60000,
  extraWarm: Number(process.env.WALK_EXTRA_WARM ?? 3), warmMb: 1, loadMaxMs: 120000, roomClear: 1 }; // roomClear: m a walk spot keeps outside any room the ghost can float into // more warm-up passes allowed while one still uploads more than warmMb (MB); how long to wait for models to load (ms)
const T = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.png': 'image/png' };
const server = http.createServer((req, res) => { let p = decodeURIComponent(req.url.split('?')[0]); if (!p.startsWith(`/${ID}/`)) { res.writeHead(404); return res.end(); }
  p = path.join(DIST, p.slice(ID.length + 2) || 'index.html'); if (fs.existsSync(p) && fs.statSync(p).isDirectory()) p = path.join(p, 'index.html');
  if (!p.startsWith(DIST) || !fs.existsSync(p)) { res.writeHead(404); return res.end(); } res.writeHead(200, { 'Content-Type': T[path.extname(p)] || 'application/octet-stream' }); fs.createReadStream(p).pipe(res); });
server.listen(0, '127.0.0.1', async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--enable-precise-memory-info', '--js-flags=--expose-gc'] });
  const ctx = await b.newContext({ ...devices['iPhone 13'] }); const p = await ctx.newPage(); const errs = [];
  p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text().slice(0, 160)); });
  await p.addInitScript({ path: path.join(__dirname, 'gpumem.js') });
  // a slow machine on demand: HOLD_MODELS=a,b keeps those townsperson models from arriving until the walk's warm-up is
  // over (as on CI, where a model can land during the measured pass); a hold lets go after HOLD_MAX_MS at the latest
  let release = () => {}; const held = new Promise((r) => { release = r; });
  for (const m of (process.env.HOLD_MODELS || '').split(',').filter(Boolean)) await p.route(`**/people/${m}/**`, async (route) => { await Promise.race([held, new Promise((r) => setTimeout(r, Number(process.env.HOLD_MAX_MS || 900000)))]); await route.continue(); });
  // the same town on every run and build: a fresh city takes its seed from the first Date.now() (env SEED_TIME)
  await p.addInitScript((t) => { const real = Date.now; let first = true; Date.now = () => (first ? ((first = false), t) : real()); }, Number(process.env.SEED_TIME || 1924000000));
  const MB = (x) => (x / 1048576).toFixed(0);
  // the census, run in the page: every texture and buffer first uploaded after seq and still alive, named by the scene
  // object that owns it (a rig, the crowd's far poses, a horse, a vehicle, a room, a shadow map, the town), largest first
  const gpuCensus = (since) => {
    const D = window.__wb.street.debug, R = D.renderer, props = R.properties, texOwner = new Map(), sizeOwner = new Map();
    const ownerOf = (m) => { if (m.isSkinnedMesh) { for (let q = m; q; q = q.parent) if (q.userData?.animal) return 'horse'; return 'rig'; }
      if (m.isInstancedMesh && m.material?.customProgramCacheKey?.() === 'crowd') return 'crowd far poses';
      for (let q = m; q; q = q.parent) { if (q.userData?.animal) return 'horse harness'; if (q.userData?.wheels) return 'vehicle'; } return 'town'; };
    const nameTex = (t, who) => { const w = t && props.get(t).__webglTexture; if (w && !texOwner.has(w)) texOwner.set(w, who); };
    const nameGeo = (g, who) => { if (!g) return; for (const a of Object.values(g.attributes).concat(g.index ? [g.index] : [])) { const n = (a.array ?? a.data?.array)?.byteLength; if (n && !sizeOwner.has(n)) sizeOwner.set(n, who); } };
    const scan = (root, room) => root.traverse((m) => {
      if (m.isLight && m.shadow?.map) nameTex(m.shadow.map.texture, 'shadow map');
      if (!m.isMesh && !m.isSprite && !m.isPoints && !m.isLine) return; const who = room ? 'room' : ownerOf(m);
      for (const mat of [].concat(m.material ?? [])) for (const v of Object.values(mat)) if (v?.isTexture) nameTex(v, who + ' texture');
      if (m.isSkinnedMesh) { nameTex(m.skeleton.boneTexture, 'rig bone texture'); }
      nameGeo(m.geometry, who); if (m.isInstancedMesh) { const n = m.instanceMatrix.array.byteLength; if (!sizeOwner.has(n)) sizeOwner.set(n, who + ' instances'); }
    });
    scan(D.scene, false); if (D.roomScene?.()) scan(D.roomScene(), true);
    for (const root of D.crowdModels?.() ?? []) root.traverse((m) => { if (!m.isMesh) return; for (const mat of [].concat(m.material)) for (const v of Object.values(mat)) if (v?.isTexture) nameTex(v, 'townsperson model texture (shared)'); nameGeo(m.geometry, 'townsperson model (shared)'); });
    const g = new Map();
    for (const e of window.__gpuNew(since)) { const who = e.kind === 'tex' ? texOwner.get(e.obj) ?? `unnamed texture ${e.shape}` : sizeOwner.get(e.bytes) ?? `unnamed ${e.shape.split(' ')[0]} buffer`;
      const k = `${e.kind} ${who}`, r = g.get(k) ?? g.set(k, { key: k, n: 0, mb: 0 }).get(k); r.n++; r.mb += e.bytes / 1048576; }
    return [...g.values()].sort((a, b) => b.mb - a.mb).slice(0, 14);
  };
  // heap via the DevTools protocol: a full, synchronous collection, then the exact used size (performance.memory is
  // bucketed and lags, and window.gc() alone leaves WebGL wrappers waiting on finalizers, which made the leak check flaky)
  const cdp = await ctx.newCDPSession(p); await cdp.send('Performance.enable');
  if (Number(process.env.CPU_THROTTLE) > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: Number(process.env.CPU_THROTTLE) }); // a slower machine, like CI's
  const heapNow = async () => { for (let i = 0; i < MEM.gcPasses; i++) await cdp.send('HeapProfiler.collectGarbage'); const { metrics } = await cdp.send('Performance.getMetrics'); return metrics.find((m) => m.name === 'JSHeapUsedSize')?.value ?? 0; };
  const snap = async (label) => { const heap = await heapNow(); const s = { ...(await p.evaluate(() => ({ ...window.__gpu, canv: document.querySelectorAll('canvas').length, c2d: window.__canvas ? window.__canvas() : { mb: 0, n: 0 } }))), heap };
    console.log(`${label.padEnd(28)} gpu ${MB(s.tex + s.buf).padStart(5)} MB (tex ${MB(s.tex)}, buf ${MB(s.buf)})  peak ${MB(s.peak)}  heap ${MB(s.heap)} MB  contexts ${s.ctx}  2d canvases ${s.c2d.n} = ${s.c2d.mb.toFixed(0)} MB`); if (s.c2d.mb > CANVAS_MB) errs.push(`${label}: 2D canvases hold ${s.c2d.mb.toFixed(0)} MB (budget ${CANVAS_MB} MB; iOS caps canvas memory)`); return s; };
  const waitStreet = () => p.waitForFunction(() => document.getElementById('streetwait')?.hidden === true, null, { timeout: 300000 });
  // GPU memory stops moving (textures and buffers uploaded) before a reading that counts
  const settle = async () => { let last = -1, t0 = Date.now(); for (;;) { await p.waitForTimeout(WALK.settleMs); const g = await p.evaluate(() => (window.__gpu.tex + window.__gpu.buf) / 1048576); if (Math.abs(g - last) < WALK.settleMb || Date.now() - t0 > WALK.settleMaxMs) return; last = g; } };
  // every townsperson model asked for has loaded and its far poses are baked (the crowd's pending count is 0)
  const loaded = async () => { const t0 = Date.now(); let c; while (((c = await p.evaluate(() => window.__wb.street.debug.crowd?.() ?? {})).pending ?? 0) > 0 && Date.now() - t0 < WALK.loadMaxMs) await p.waitForTimeout(1000); return c; };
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
    // the character designer opened from the street and closed again, DESIGNS times (the first a warm-up): its stage, its
    // own WebGL context and the shaped model are freed on close (the morph library stays cached: loaded once)
    // the street keeps filling in (townsperson models, their textures and far poses) on a slow machine like CI's; that is
    // the street's warm-up, not the designer's, so the town is paused and its uploads settle before every designer reading
    if (MEM.designs > 0) {
      let d0 = null, ctx0 = null; const speed0 = await p.evaluate(() => document.querySelector('.speeds button.on')?.dataset.s ?? null);
      await p.evaluate(() => document.querySelector('.speeds button[data-s="0"]')?.click()); await loaded(); await settle();
      for (let c = 0; c < MEM.designs; c++) {
        await p.evaluate(() => { const id = window.__wb.world.beings.find((x) => !x.gone && x.age > 25).id; window.__wb.design(id); });
        const ok = await p.waitForFunction(() => window.__wb.designer?.state().loaded, null, { timeout: MEM.designWaitMs }).then(() => true, () => false);
        if (!ok) errs.push(`designer cycle ${c + 1}: the figure did not load`);
        await p.evaluate((c) => { const d = window.__wb.designer; d?.set('height', 0.4 + 0.3 * c); d?.set('b_head', 1.2); d?.set('ear_elf', 1.5); }, c); await p.waitForTimeout(MEM.designStayMs);
        await snap(`designer ${c + 1} open`);
        await p.evaluate(() => window.__wb.designer?.close()); await p.waitForTimeout(2500); await loaded(); await settle();
        const o2 = await snap(`designer ${c + 1} closed`);
        if (c === MEM.warmRooms) { d0 = o2; d0.seq = await p.evaluate(() => window.__gpuSeq()); ctx0 = o2.canv; } else if (c > MEM.warmRooms) {
          const g = (o2.heap - d0.heap) / 1048576; console.log(`heap growth over ${c - MEM.warmRooms} more designer visits: ${g.toFixed(1)} MB`);
          if (g > MEM.designLeakMb) errs.push(`heap grew ${g.toFixed(1)} MB over designer visits (leak)`);
          const gg = (o2.tex + o2.buf - d0.tex - d0.buf) / 1048576; if (gg > MEM.designGpuMb) { errs.push(`GPU memory grew ${gg.toFixed(1)} MB over designer visits (limit ${MEM.designGpuMb} MB)`);
            for (const r of await p.evaluate(gpuCensus, d0.seq)) console.log(`  new since designer warm-up and alive: ${r.key.padEnd(40)} x${String(r.n).padStart(3)}  ${r.mb.toFixed(2)} MB`); }
          if (o2.canv > ctx0) errs.push(`designer visits left ${o2.canv - ctx0} canvases in the page`);
        }
      }
      if (speed0 != null) await p.evaluate((v) => document.querySelector(`.speeds button[data-s="${v}"]`)?.click(), speed0);
    }
    // the Explore ghost through the diner's front wall into its room and back out: built on the way in, freed on the way out
    if (MEM.ghosts > 0) {
      await p.evaluate(() => document.querySelector('#views [data-v="explore"]').click()); await p.waitForTimeout(2000);
      const ghost = (where) => p.evaluate((where) => { const D = window.__wb.street.debug, id = D.plan.places.find((q) => q.key === 'diner').id, f = D.ghostFrames.find((q) => q.id === id);
        const r = f.rect, q = f.toStreet((r.minX + r.maxX) / 2, where === 'in' ? (r.minZ + r.maxZ) / 2 : r.maxZ + 2.5); D.ghostTo(q.x, q.z); }, where);
      // wait for the ghost to be in (or out of) the room, not a fixed time: on a slow runner the fade and scene swap can take longer
      const until = (want) => p.waitForFunction((want) => !!window.__wb.street?.inside === want, want, { timeout: MEM.ghostWaitMs }).then(() => p.waitForTimeout(MEM.ghostSettleMs)).then(() => true, () => false);
      let g0 = null;
      for (let c = 0; c < MEM.ghosts; c++) {
        await ghost('in'); if (!(await until(true))) errs.push(`ghost cycle ${c + 1}: did not float into the room`); await snap(`ghost ${c + 1} inside`);
        await ghost('out'); if (!(await until(false))) errs.push(`ghost cycle ${c + 1}: did not float out`); const o2 = await snap(`ghost ${c + 1} out`);
        if (c === MEM.warmRooms) g0 = o2; else if (c > MEM.warmRooms) { const g = (o2.heap - g0.heap) / 1048576; console.log(`heap growth over ${c - MEM.warmRooms} more ghost visits: ${g.toFixed(1)} MB`); if (g > MEM.roomLeakMb) errs.push(`heap grew ${g.toFixed(1)} MB over ghost room visits (leak)`); }
      }
      // put (debug) takes a street point: a ghost in a room leaves it (the walk below puts the camera from spot to spot)
      await ghost('in'); await p.waitForTimeout(4000);
      const out = await p.evaluate(() => { const D = window.__wb.street.debug, id = D.plan.places.find((q) => q.key === 'diner').id, f = D.ghostFrames.find((q) => q.id === id), r = f.rect; return f.toStreet((r.minX + r.maxX) / 2, r.maxZ + 4); });
      await p.evaluate((q) => window.__wb.street.debug.put(q.x, q.z, 0), out); await p.waitForTimeout(1500);
      if (await isIn()) errs.push('debug.put to a street point left the Explore ghost inside its room');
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
    // ---- walk the town: many different people come near; the rigged ones must stay within the pool
    if (WALK.spots > 0) {
      await pick(1); await p.waitForTimeout(500);
      await p.evaluate(() => document.querySelector('[data-act="street"]').click()); await p.waitForTimeout(500); await waitStreet(); await p.waitForTimeout(3000);
      // let the town run until enough people are out of doors to walk past, then stop it: only the walk changes memory
      const outside = () => p.evaluate(() => [...window.__wb.street.debug.walkers.all.values()].filter((w) => w.inside == null).length);
      await p.evaluate(() => document.querySelector('.speeds button[data-s="4"]').click());
      for (let t = 0; t < WALK.busyWaitMs && (await outside()) < WALK.busy; t += 1000) await p.waitForTimeout(1000);
      await p.evaluate(() => { document.querySelector('.speeds button[data-s="0"]').click(); window.__wb.street.setMode('explore'); });
      await p.waitForTimeout(3000); // the models of everyone now outside finish loading before the warm-up
      console.log(`${await outside()} people out of doors`);
      // spots far apart (farthest-point over everyone out of doors), each a few metres from someone
      // the camera stands on the street: a spot inside a building would float the Explore ghost into its room, and a walk
      // that ends in a room counts the room's memory as growth (the spot goes to the person's other side, or ahead, instead)
      const spots = await p.evaluate(({ n, off, clear }) => { const D = window.__wb.street.debug, out = [...D.walkers.all.values()].filter((w) => w.inside == null).map((w) => ({ x: w.agent.x, z: w.agent.z }));
        const inRoom = (x, z) => D.ghostFrames.some((f) => { const q = f.toRoom(x, z), r = f.rect; return q.x > r.minX - clear && q.x < r.maxX + clear && q.z > r.minZ - clear && q.z < r.maxZ + clear; });
        const at = out.map((q) => [[off, 0], [-off, 0], [0, off], [0, -off]].map(([dx, dz]) => ({ x: q.x + dx, z: q.z + dz })).find((s) => !inRoom(s.x, s.z))).filter(Boolean);
        const got = at.length ? [at[0]] : []; while (got.length < n && got.length < at.length) { let best = null, bd = -1; for (const q of at) { const d = Math.min(...got.map((g) => Math.hypot(g.x - q.x, g.z - q.z))); if (d > bd) { bd = d; best = q; } } got.push(best); }
        return got; }, { n: WALK.spots, off: WALK.off, clear: WALK.roomClear });
      // the crowd's own counter, and a count that needs none (rigged people in the scene, shown or hidden; the cart's
      // horse, userData.animal, is no rig of the crowd's), so a build
      // without the pool can be measured too
      const rigs = () => p.evaluate(() => { const D = window.__wb.street.debug, roots = new Set();
        D.scene.traverse((m) => { if (!m.isSkinnedMesh) return; for (let q = m; q; q = q.parent) if (q.userData?.animal) return; let r = m; while (r.parent && r.parent.parent !== D.scene) r = r.parent; roots.add(r); });
        return { ...(D.crowd?.() ?? {}), inScene: roots.size, room: window.__wb.street.inside?.name ?? null }; });
      // the first pass warms up (every model loaded, every texture on its way up); the second, backwards, is measured: the
      // pool hands every rig over again, so anything a dropped rig fails to free shows as growth
      let maxLive = 0, limit = 0;
      const pass = (n, warm) => (n % 2 ? [...spots].reverse() : spots).map((q) => ({ ...q, i: spots.indexOf(q), warm }));
      const visit = async (q) => {
        await p.evaluate(({ x, z, i }) => window.__wb.street.debug.put(x, z, i * 1.3), q); await p.waitForTimeout(WALK.stayMs);
        const r = await rigs(); maxLive = Math.max(maxLive, r.live ?? 0, r.inScene); if (r.limit) limit = r.limit;
        if (r.room) errs.push(`walk spot ${q.i + 1}: the camera is inside ${r.room}, not on the street`);
        console.log(`  spot ${String(q.i + 1).padStart(2)} (${q.x.toFixed(0)}, ${q.z.toFixed(0)})${q.warm ? ' warm-up' : ''}  rigs in scene ${r.inScene}${r.limit ? `, ${r.live} live / pool ${r.limit}, made ${r.made}, dropped ${r.dropped}, reused ${r.reused}, cloned materials ${r.materials}, models ${r.models}, pending ${r.pending}` : ' (no crowd counter)'}${r.room ? `  INSIDE ${r.room}` : ''}`);
      };
      const gpuNow = async () => { const g = await p.evaluate(() => ({ mb: (window.__gpu.tex + window.__gpu.buf) / 1048576, seq: window.__gpuSeq() })); return { ...g, models: (await loaded()).models }; };
      // warm-up: alternating passes until one uploads (almost) nothing new. A model that lands late (a slow machine: CI)
      // is first drawn near on the pass after it lands, and its textures and far poses go up then, once; those are shared
      // by everyone who wears it, not a leak. A real leak grows on every pass, so it runs out the warm-ups and fails below.
      let n = 0, before = null, lastWarm = 0;
      for (; n < WALK.warmPasses + WALK.extraWarm; n++) {
        lastWarm = n;
        if (n >= WALK.warmPasses - 1) { await settle(); before = await gpuNow(); }
        for (const q of pass(n, true)) await visit(q);
        if (n === WALK.warmPasses - 1) release();
        if (n < WALK.warmPasses - 1) continue;
        await loaded(); await settle(); const after = await gpuNow(), g = after.mb - before.mb;
        console.log(`warm-up pass ${n + 1}: GPU ${g >= 0 ? '+' : ''}${g.toFixed(1)} MB, townsperson models ${before.models} -> ${after.models}`);
        if (Math.abs(g) <= WALK.warmMb) break;
        for (const c of await p.evaluate(gpuCensus, before.seq)) console.log(`  first up in warm-up pass ${n + 1}: ${c.key.padEnd(40)} x${String(c.n).padStart(3)}  ${c.mb.toFixed(2)} MB`);
      }
      const w0 = await snap('walk start (paused)'); w0.seq = await p.evaluate(() => window.__gpuSeq()); w0.models = (await loaded()).models;
      for (const q of pass(lastWarm + 1, false)) await visit(q); // measured: the pool hands every rig over again, so anything a dropped rig fails to free shows as growth
      const c1 = await loaded(); await settle(); const w1 = await snap('walk end (paused)');
      if (c1.models !== w0.models) console.log(`  townsperson models ${w0.models} -> ${c1.models} during the measured pass (one landed late)`);
      // the census: what was first uploaded during the measured pass and is still alive at its end, by owner
      for (const c of await p.evaluate(gpuCensus, w0.seq)) console.log(`  new and alive: ${c.key.padEnd(52)} x${String(c.n).padStart(3)}  ${c.mb.toFixed(2)} MB`);
      const g = (w1.heap - w0.heap) / 1048576; console.log(`heap growth over ${spots.length} walk spots: ${g.toFixed(1)} MB; most rigs live ${maxLive} (pool ${limit})`);
      const gg = (w1.tex + w1.buf - w0.tex - w0.buf) / 1048576; console.log(`GPU growth over the walk: ${gg.toFixed(1)} MB`);
      if (g > WALK.leakMb) errs.push(`heap grew ${g.toFixed(1)} MB walking the town (limit ${WALK.leakMb} MB)`);
      if (gg > WALK.gpuMb) errs.push(`GPU memory grew ${gg.toFixed(1)} MB walking the town (limit ${WALK.gpuMb} MB)`);
      if (!limit) errs.push('the crowd reports no pool size (debug.crowd)');
      if (limit && maxLive > limit) errs.push(`${maxLive} rigged people alive, pool holds ${limit}`);
      if (spots.length < WALK.min) errs.push(`only ${spots.length} walk spots (need ${WALK.min})`);
      e = w1;
      // ---- the same walk with the walls Down (web/walls.js): rooms open round the camera like a dollhouse, built and freed
      // as it moves, their people from the same rig pool. A warm-up pass, then the same pass again, measured: both end at
      // the same spot, so the same rooms are open at both readings and anything a closed room failed to free shows as growth
      if (process.env.WALLS_DOWN !== '0') {
        await p.evaluate(() => window.__wb.street.setWalls('down'));
        let maxRooms = 0;
        const roomsNow = () => p.evaluate(() => window.__wb.street.debug.doll.open.length);
        const order = pass(lastWarm + 1, true);
        for (const q of order) { await visit(q); maxRooms = Math.max(maxRooms, await roomsNow()); }
        await loaded(); await settle();
        const d0 = await snap('walls down: walk start'); d0.seq = await p.evaluate(() => window.__gpuSeq());
        for (const q of order.map((x) => ({ ...x, warm: false }))) { await visit(q); maxRooms = Math.max(maxRooms, await roomsNow()); }
        await loaded(); await settle(); const d1 = await snap('walls down: walk end');
        for (const c of await p.evaluate(gpuCensus, d0.seq)) console.log(`  walls down, new and alive: ${c.key.padEnd(40)} x${String(c.n).padStart(3)}  ${c.mb.toFixed(2)} MB`);
        const dh = (d1.heap - d0.heap) / 1048576, dg = (d1.tex + d1.buf - d0.tex - d0.buf) / 1048576;
        console.log(`walls down: heap growth ${dh.toFixed(1)} MB, GPU growth ${dg.toFixed(1)} MB over ${spots.length} spots; most rooms open ${maxRooms}; most rigs live ${maxLive} (pool ${limit})`);
        if (!maxRooms) errs.push('walls down: no room opened on the walk');
        if (dh > WALK.leakMb) errs.push(`walls down: heap grew ${dh.toFixed(1)} MB (limit ${WALK.leakMb} MB)`);
        if (dg > WALK.gpuMb) errs.push(`walls down: GPU memory grew ${dg.toFixed(1)} MB (limit ${WALK.gpuMb} MB)`);
        if (limit && maxLive > limit) errs.push(`walls down: ${maxLive} rigged people alive, pool holds ${limit}`);
        await p.evaluate(() => window.__wb.street.setWalls('up'));
        e = d1;
      }
    }
    peak = e.peak;
  } catch (err) { errs.push('test: ' + err.message.slice(0, 200)); }
  await b.close(); server.close();
  if (errs.length) console.log('errors:\n' + errs.slice(0, 8).join('\n'));
  // the last line names the real reason: the errors above, the peak over the budget, or both
  const pk = (peak / 1048576).toFixed(0), over = BUDGET && peak / 1048576 > BUDGET, ok = !errs.length && !over;
  const why = [errs.length ? `${errs.length} error${errs.length > 1 ? 's' : ''} (first: ${errs[0]})` : '', over ? `peak ${pk} MB > ${BUDGET} MB budget` : ''].filter(Boolean).join('; ');
  console.log(ok ? `PASS peak ${pk} MB${BUDGET ? ' <= ' + BUDGET : ''}` : `FAIL ${why}${over ? '' : ` (peak ${pk} MB${BUDGET ? ', within the ' + BUDGET + ' MB budget' : ''})`}`);
  process.exit(ok ? 0 : 1);
});
