// A design reaches the world (J, Dec 2026: "design changes don't always carry into the world"). On a phone (iPhone 13
// profile, the platform's real CSP): closing the designer with changes not applied asks first (Discard discards, Apply
// records the 'design' nudge); in the street the designed look is worn soon after (its bakes go ahead of the town's) and
// every designed mesh keeps its tint program, a garment borrowed from someone else included.
// Run after `npm run build`: node tools/street/design_check.cjs [out dir]
const http = require('http'), fs = require('fs'), path = require('path');
const { chromium, devices } = require('playwright');
const ROOT = path.join(__dirname, '..', '..');
const ID = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.config.json'), 'utf8')).id;
const DIST = path.join(ROOT, 'dist', 'friends'), OUT = process.argv[2] || path.join(ROOT, 'dist', 'design_check');
const hdr = fs.readFileSync(path.join(ROOT, 'platform', 'host', 'src', 'headers.ts'), 'utf8');
const CSP = /'Content-Security-Policy':\s*\n?\s*"([^"]+)"/.exec(hdr)[1];
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.gltf': 'model/gltf+json', '.bin': 'application/octet-stream', '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.hdr': 'application/octet-stream' };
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
  const ctx = await b.newContext({ ...devices['iPhone 13'] }); const p = await ctx.newPage(); const fails = [];
  p.on('pageerror', (e) => fails.push('page error: ' + e.message.slice(0, 160))); p.on('console', (m) => { if (/unavailable|Error/.test(m.text())) console.log('console:', m.text().slice(0, 300)); });
  const ok = (cond, msg) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${msg}`); if (!cond) fails.push(msg); };
  const click = (re) => p.evaluate((src) => { const r = new RegExp(src); const x = [...document.querySelectorAll('button')].find((q) => r.test(q.textContent.trim())); x?.click(); return !!x; }, re.source);
  try {
    await p.goto(url); await p.waitForTimeout(800);
    if (await p.$('#go')) await p.evaluate(() => document.getElementById('go').click());
    await p.evaluate(() => window.__wb.advance(20)); await p.waitForTimeout(8000);
    // someone, and a suit that belongs to someone else (the swapped-garment path)
    const who = await p.evaluate(async () => { const bs = window.__wb.world.beings.filter((x) => !x.gone && x.age > 18); window.__wb.select('being', bs[0].id);
      const man = await (await fetch('street/manifest.json')).json(); return { id: bs[0].id, name: bs[0].name, people: man.people }; });
    const donor = who.people[who.people.length - 1];
    console.log('designing', who.name, '· suit from', donor);
    const openDesigner = async () => { await p.evaluate((id) => window.__wb.design(id), who.id); await p.waitForFunction(() => window.__wb.designer?.state().loaded, null, { timeout: 180000 }); };
    // 1. closing with changes not applied asks first, and Discard really discards
    await openDesigner();
    await p.evaluate(() => window.__wb.designer.set('b_head', 1.4)); await p.waitForTimeout(400);
    await click(/^×$/); await p.waitForTimeout(400);
    ok(await p.evaluate(() => !!window.__wb.designer?.open), 'close with unapplied changes keeps the designer open and asks');
    ok(await click(/^Discard changes$/), 'the ask offers Discard'); await p.waitForTimeout(600);
    ok(await p.evaluate((id) => !window.__wb.designer?.open && !window.__wb.world.designs?.[id], who.id), 'Discard closes without a design');
    // 2. a design with a borrowed suit in a bright colour, applied through the close ask
    await openDesigner();
    await p.evaluate((suit) => { const d = window.__wb.designer; d.set('b_head', 1.3); d.set('ear_elf', 1.5); d.set('suit', suit); d.set('suit_color', '#2f6bd8'); }, `${donor}_suit`); await p.waitForTimeout(800);
    await click(/^×$/); await p.waitForTimeout(400); ok(await click(/^Apply to /), 'the ask offers Apply'); await p.waitForTimeout(1200);
    ok(await p.evaluate((id) => !!window.__wb.world.designs?.[id], who.id), 'Apply from the close ask records the design');
    // 3. in the street the design is worn soon (it jumps the bake queue), and its tint shader survives on every designed mesh
    await p.evaluate(() => document.querySelector('[data-act="street"]').click());
    await p.waitForFunction(() => document.getElementById('streetwait')?.hidden === true, null, { timeout: 300000 });
    const t0 = Date.now();
    const worn = await p.waitForFunction(() => (window.__wb.street.debug.crowd().wearing ?? 0) >= 1, null, { timeout: 90000 }).then(() => true, () => false);
    ok(worn, `the design is worn in the street (${((Date.now() - t0) / 1000).toFixed(0)} s after it opened; pending ${JSON.stringify((await p.evaluate(() => window.__wb.street.debug.crowd().pending)))})`);
    await p.waitForTimeout(3000);
    const tint = await p.evaluate(() => { const out = { designed: 0, tinted: 0, keyed: 0, swapped: 0, swappedTinted: 0 };
      window.__wb.street.debug.scene.traverse((m) => { if (!m.isSkinnedMesh || !m.userData.designed || !m.visible) return; out.designed++; const mat = m.material;
        const t = !!mat.userData?.tint, k = String(mat.customProgramCacheKey?.() ?? '').includes('tint'); out.tinted += t; out.keyed += t && k;
        if (/\+$/.test(m.name)) { out.swapped++; out.swappedTinted += t && k; } }); return out; });
    console.log('designed meshes', JSON.stringify(tint));
    ok(tint.designed > 0, 'the street draws designed meshes');
    ok(tint.keyed === tint.tinted, 'every tinted material keeps its tint program (no cloth-inside overwrite)');
    ok(tint.swapped > 0 && tint.swappedTinted === tint.swapped, 'the borrowed suit keeps its colour (tint) in the street');
    await p.screenshot({ path: path.join(OUT, 'design_in_street.png') });
  } catch (err) { fails.push('test: ' + err.message.slice(0, 200)); }
  await b.close(); server.close();
  console.log(fails.length ? `FAIL\n${fails.join('\n')}` : 'PASS'); process.exit(fails.length ? 1 : 0);
});
