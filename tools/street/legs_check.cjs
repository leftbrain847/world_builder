// The walking legs, live in the town (iPhone 13 profile): the person you follow walks a straight stretch, turns back
// and stops, and every frame the rigged body is read the way the character inspector reads it (web/inspect): each
// shoe's inner edge from the line of travel (cm, + = on its own side), how far apart the feet are and how fast that
// changes (the walk -> stand blend), and how fast they turn. Fails when a shoe's inner edge crosses the line by more
// than LIM.cross, the feet spread or close faster than LIM.spread, or a turn is faster than LIM.turn.
// Run after `npm run build`: node tools/street/legs_check.cjs [outDir]   (env ROOT: another build, e.g. one without the fix)
const http = require('http'), fs = require('fs'), path = require('path');
const { chromium, devices } = require('playwright');
const ROOT = process.env.ROOT || path.join(__dirname, '..', '..'), DIST = path.join(ROOT, 'dist', 'friends');
const ID = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.config.json'), 'utf8')).id;
const OUT = process.argv[2] || path.join(ROOT, 'dist', 'legs_check');
// limits: cm a shoe's inner edge may be past the centreline (- = crossing), cm/s the feet's spread may change, deg/s a turn
const LIM = { cross: 0, spread: 40, turn: 300, walk: 14, samples: 300 };
const T = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.png': 'image/png', '.bin': 'application/octet-stream', '.gltf': 'model/gltf+json', '.hdr': 'application/octet-stream' };
const server = http.createServer((req, res) => { let p = decodeURIComponent(req.url.split('?')[0]); if (!p.startsWith(`/${ID}/`)) { res.writeHead(404); return res.end(); }
  p = path.join(DIST, p.slice(ID.length + 2) || 'index.html'); if (fs.existsSync(p) && fs.statSync(p).isDirectory()) p = path.join(p, 'index.html');
  if (!p.startsWith(DIST) || !fs.existsSync(p)) { res.writeHead(404); return res.end(); } res.writeHead(200, { 'Content-Type': T[path.extname(p)] || 'application/octet-stream' }); fs.createReadStream(p).pipe(res); });
server.listen(0, '127.0.0.1', async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const ctx = await b.newContext({ ...devices['iPhone 13'] }); const p = await ctx.newPage(); const errs = [], fails = [];
  p.on('pageerror', (e) => errs.push(e.message));
  await p.addInitScript((t) => { const real = Date.now; let first = true; Date.now = () => (first ? ((first = false), t) : real()); }, 1924000000);
  const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) fails.push(what); };
  try {
    await p.goto(`http://127.0.0.1:${server.address().port}/${ID}/`); await p.waitForTimeout(800);
    if (await p.$('#go')) await p.evaluate(() => document.getElementById('go').click());
    await p.evaluate(() => window.__wb.advance(20));
    await p.evaluate(() => { const bs = window.__wb.world.beings.filter((x) => !x.gone && x.age > 18); window.__wb.select('being', bs[0].id); });
    await p.waitForTimeout(400);
    await p.evaluate(() => document.querySelector('[data-act="street"]').click());
    await p.waitForFunction(() => document.getElementById('streetwait')?.hidden === true, null, { timeout: 300000 });
    await p.waitForFunction(() => { const S = window.__wb.street; return !!S.debug.rootOf(S.following); }, null, { timeout: 120000, polling: 500 });
    // an open stretch: the walkable point furthest from any building, and a straight line along the street from it
    const start = await p.evaluate(() => { const D = window.__wb.street.debug, P = D.plan, fp = P.footprints.map((f) => f.rect);
      let best = null, bd = -1; for (let z = 10; z < P.bounds.maxZ - 10; z += 1) for (let x = 10; x < P.bounds.maxX - 10; x += 1) {
        const d = Math.min(...fp.map((r) => Math.hypot(Math.max(r[0] - x, 0, x - r[2]), Math.max(r[1] - z, 0, z - r[3])))); if (d > bd) { bd = d; best = { x, z }; } }
      D.put(best.x, best.z, 0); return best; });
    await p.waitForTimeout(1500);
    // the sampler: every frame, the followed person's shoes and feet in their own frame
    await p.evaluate((LIM) => {
      const S = window.__wb.street, D = S.debug, id = S.following, out = (window.__legs = []);
      let last = null;
      const side = new WeakMap();
      const f = () => {
        const root = D.rootOf(id), c = D.controlled(), now = performance.now();
        if (root) {
          const h = c.heading, cs = Math.cos(h), sn = Math.sin(h), o = root.getWorldPosition(new root.position.constructor());
          const local = (v) => { const dx = v.x - o.x, dz = v.z - o.z; return { x: dx * cs - dz * sn, z: dx * sn + dz * cs, y: v.y }; }; // x: sideways (+ = the person's left), z: ahead
          const bone = (n) => { const b = root.getObjectByName(n); return b ? local(b.getWorldPosition(new o.constructor())) : null; };
          const lu = bone('LeftUpLeg'), ru = bone('RightUpLeg'), lf = bone('LeftFoot'), rf = bone('RightFoot');
          const sL = lu && ru && lu.x >= ru.x ? 1 : -1;
          let shoes = null; root.traverse((m) => { if (!shoes && m.isSkinnedMesh && m.name === 'shoes') shoes = m; });
          let inL = Infinity, inR = Infinity;
          if (shoes) {
            if (!side.has(shoes.geometry)) { const g = shoes.geometry, si = g.attributes.skinIndex, sw = g.attributes.skinWeight, bones = shoes.skeleton.bones, s = new Int8Array(si.count);
              for (let i = 0; i < si.count; i++) { let best = -1, w = -1; for (let k = 0; k < 4; k++) { const ww = [sw.getX, sw.getY, sw.getZ, sw.getW][k].call(sw, i); if (ww > w) { w = ww; best = [si.getX, si.getY, si.getZ, si.getW][k].call(si, i); } } const n = bones[best]?.name ?? ''; s[i] = /Left/.test(n) ? 1 : /Right/.test(n) ? -1 : 0; }
              side.set(shoes.geometry, s); }
            const s = side.get(shoes.geometry), n = shoes.geometry.attributes.position.count, step = Math.max(1, Math.floor(n / LIM.samples)), v = new o.constructor();
            for (let i = 0; i < n; i += step) { if (!s[i]) continue; shoes.getVertexPosition(i, v); shoes.localToWorld(v); const q = local(v); if (q.y > o.y + 0.2) continue;
              const own = s[i] > 0 ? q.x * sL : -q.x * sL; if (s[i] > 0) inL = Math.min(inL, own); else inR = Math.min(inR, own); }
          }
          const spread = lf && rf ? Math.abs(lf.x - rf.x) : null, dt = last ? Math.min(0.1, (now - last.t) / 1000) : 0;
          const turn = last && dt > 0 ? Math.abs(Math.atan2(Math.sin(h - last.h), Math.cos(h - last.h))) / dt : 0;
          out.push({ t: now, dt, speed: c.speed, moving: c.moving, inL: inL * 100, inR: inR * 100, spread: spread * 100, rate: last && dt > 0 && spread != null && last.spread != null ? Math.abs(spread - last.spread) * 100 / dt : 0, turn: turn * 180 / Math.PI });
          last = { t: now, h, spread };
        }
        if (!window.__legsStop) requestAnimationFrame(f);
      };
      requestAnimationFrame(f);
    }, LIM);
    // walk ahead, back past the start (a turn), and stop
    const go = (dx, dz) => p.evaluate(({ s, dx, dz }) => window.__wb.street.walkTo(s.x + dx, s.z + dz, 'walk'), { s: start, dx, dz });
    const arrived = () => p.waitForFunction(() => { const c = window.__wb.street.debug.controlled(); return !c.moving && c.speed < 0.01; }, null, { timeout: 120000, polling: 200 });
    await go(0, LIM.walk); await p.waitForTimeout(1500); await arrived().catch(() => {}); await p.waitForTimeout(2500);
    await go(0, -2); await p.waitForTimeout(1500); await arrived().catch(() => {}); await p.waitForTimeout(2500);
    await p.evaluate(() => { window.__legsStop = true; });
    const R = await p.evaluate(() => window.__legs);
    fs.writeFileSync(path.join(OUT, 'legs.json'), JSON.stringify(R));
    const walking = R.filter((q) => q.moving && q.speed > 0.6 && Number.isFinite(q.inL) && Number.isFinite(q.inR));
    const minIn = Math.min(...walking.map((q) => Math.min(q.inL, q.inR))), maxRate = Math.max(...R.map((q) => q.rate)), maxTurn = Math.max(...R.map((q) => q.turn));
    const spreads = R.filter((q) => q.spread != null).map((q) => q.spread), walkSpread = walking.map((q) => q.spread), still = R.filter((q) => !q.moving && q.speed === 0).map((q) => q.spread);
    const avg = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : NaN);
    console.log(JSON.stringify({ frames: R.length, walkingFrames: walking.length, minInnerEdgeCm: +minIn.toFixed(1), maxSpreadChangeCmPerS: +maxRate.toFixed(1), maxSpreadChangeCmPerFrame30: +(maxRate / 30).toFixed(2), maxTurnDegPerS: +maxTurn.toFixed(0), walkSpreadCm: +avg(walkSpread).toFixed(1), standSpreadCm: +avg(still).toFixed(1), spreadRange: [+Math.min(...spreads).toFixed(1), +Math.max(...spreads).toFixed(1)] }));
    check(walking.length > 20, `walked (${walking.length} frames read)`);
    check(minIn >= LIM.cross, `no shoe's inner edge crosses the line of travel (min ${minIn.toFixed(1)} cm)`);
    check(maxRate <= LIM.spread, `the feet never spread or close faster than ${LIM.spread} cm/s (max ${maxRate.toFixed(1)})`);
    check(maxTurn <= LIM.turn, `turns stay under ${LIM.turn} deg/s (max ${maxTurn.toFixed(0)})`);
  } catch (e) { errs.push('test ' + e.message.slice(0, 300)); }
  await b.close(); server.close();
  if (errs.length) console.log('errors:\n' + errs.slice(0, 8).join('\n'));
  console.log(fails.length || errs.length ? 'FAIL' : 'PASS');
  process.exit(fails.length || errs.length ? 1 : 0);
});
