// The character designer on an iPhone 13 (touch, portrait; `land` for landscape), served with the platform's real CSP:
// every tab, presets (ordinary and not), a garment on a morphed body, and a designed townsperson walking in the
// street. Fails on any CSP violation, page error or failed request. Run after `npm run build`:
//   node tools/street/designer_shots.cjs <out dir> [land] [only=<step,...>]   (env PRESETS='Big head,Goblin': only those)
const http = require('http'), fs = require('fs'), path = require('path');
const { chromium, devices } = require('playwright');
const ROOT = path.join(__dirname, '..', '..');
const ID = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.config.json'), 'utf8')).id;
const DIST = path.join(ROOT, 'dist', 'friends');
const hdr = fs.readFileSync(path.join(ROOT, 'platform', 'host', 'src', 'headers.ts'), 'utf8');
const CSP = /'Content-Security-Policy':\s*\n?\s*"([^"]+)"/.exec(hdr)[1];
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.gltf': 'model/gltf+json', '.bin': 'application/octet-stream',
  '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.hdr': 'application/octet-stream', '.md': 'text/markdown' };
const OUT = process.argv[2] || 'designer_shots', LAND = process.argv.includes('land');
const ONLY = (process.argv.find((a) => a.startsWith('only=')) || '').slice(5).split(',').filter(Boolean);
const want = (k) => !ONLY.length || ONLY.includes(k);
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
  const dev = devices['iPhone 13'], ctx = await b.newContext(LAND ? { ...dev, viewport: { width: dev.viewport.height, height: dev.viewport.width } } : dev);
  const p = await ctx.newPage(); const bad = [];
  p.on('console', (m) => { const t = m.text(); if (m.type() === 'error' || /Content Security Policy|violates/i.test(t)) bad.push(t.slice(0, 220)); });
  p.on('pageerror', (e) => bad.push('pageerror ' + e.message));
  p.on('requestfailed', (r) => bad.push('failed ' + r.url().slice(-90)));
  await p.addInitScript(() => document.addEventListener('securitypolicyviolation', (e) => console.error('CSP violation', e.violatedDirective, e.blockedURI)));
  const shot = async (name) => { await p.waitForTimeout(500); await p.screenshot({ path: path.join(OUT, name) }); console.log('shot', name); };
  const loaded = () => p.waitForFunction(() => window.__wb.designer?.state().loaded, null, { timeout: 120000 });
  const settle = (ms = 900) => p.waitForTimeout(ms);
  try {
    await p.goto(url); await p.waitForTimeout(800);
    if (await p.$('#go')) await p.evaluate(() => document.getElementById('go').click());
    await p.evaluate(() => window.__wb.advance(20));
    const who = await p.evaluate(() => { const b = window.__wb.world.beings.find((x) => !x.gone && x.age > 25); return { id: b.id, name: b.name }; });
    await p.evaluate((id) => window.__wb.design(id), who.id);
    await p.waitForFunction(() => window.__wb.designer?.open, null, { timeout: 60000 }); await loaded(); await settle(1500);
    if (want('tabs')) for (const t of ['body', 'head', 'face', 'eyes', 'nose', 'mouth', 'ears', 'hair', 'skin', 'clothes', 'colours']) {
      await p.evaluate((x) => window.__wb.designer.tab(x), t); await settle(700); await shot(`tab_${t}${LAND ? '_land' : ''}.png`);
    }
    const preset = async (id, file, face) => {
      await p.evaluate(() => document.querySelector('.dz-top [aria-label^="Looks"]').click()); await settle(300);
      await p.evaluate((pid) => { const c = [...document.querySelectorAll('.dz-card')].find((x) => x.querySelector('b').textContent === pid); c.click(); }, id);
      await settle(400); await loaded(); await p.evaluate(() => window.__wb.designer.tab('body')); await settle(2500); await shot(file);
      if (face) { await p.evaluate((t) => window.__wb.designer.tab(t), face); await settle(2500); await shot(file.replace('.png', '_face.png')); }
    };
    if (want('presets')) for (const [n, f, face] of [['Shopkeeper', 'ordinary_1_shopkeeper.png'], ['Farmhand', 'ordinary_2_farmhand.png'], ['Grandmother', 'ordinary_3_grandmother.png'],
      ['Big head', 'wild_1_big_head.png'], ['Blue elf', 'wild_2_blue_elf.png', 'ears'], ['Big eyes', 'wild_3_big_eyes.png', 'eyes'], ['Goblin', 'wild_4_goblin.png', 'nose'], ['Faun', 'wild_5_faun.png'], ['Pig baron', 'wild_6_pig_baron.png'], ['Flapper', 'ordinary_4_flapper.png']].filter(([n]) => !process.env.PRESETS || process.env.PRESETS.split(',').includes(n))) await preset(n, f, face);
    if (want('garment')) { // a garment on a heavily morphed body, close up on the belly and chest
      await p.evaluate(() => { const d = window.__wb.designer; d.setSpec({ kind: 'character', version: 2, base: 'banker', values: { weight: 1.2, belly: 1, muscle: 0.8, chest: 1, hips: 1 } }); });
      await loaded(); await settle(2500); await shot('garment_on_morphed_body.png');
    }
    if (want('street')) { // apply a design and walk with them
      await p.evaluate(() => { const d = window.__wb.designer; d.setSpec({ kind: 'character', version: 2, base: d.spec.base, values: { height: 1.2, b_head: 1.35, ear_elf: 2.4, skin_mix: 1, eye_size: 0.8 }, colors: { skin: '#3f6fd6', suit_color: '#8a2b2b' } }); });
      await settle(800);
      await p.evaluate(() => document.querySelector('.dz-foot .pri').click()); await settle(300); await shot('apply_confirm.png');
      await p.evaluate(() => document.querySelector('.dz-sheet .pri').click()); await settle(500);
      await p.evaluate((id) => { window.__wb.select('being', id); document.querySelector('[data-act="street"]')?.click(); }, who.id);
      await p.waitForFunction(() => document.getElementById('streetwait')?.hidden === true && !document.getElementById('street').hidden, null, { timeout: 240000 });
      // the designed look is built (web/character/build.js) and worn: the crowd reports it
      await p.waitForFunction(() => (window.__wb.street?.debug?.crowd?.().wearing ?? 0) > 0, null, { timeout: 180000 }).catch(() => bad.push('the designed look never reached the street'));
      console.log('crowd', JSON.stringify(await p.evaluate(() => window.__wb.street.debug.crowd())));
      await p.waitForTimeout(6000); await shot('street_custom_walking.png');
    }
  } catch (err) { bad.push('script ' + err.message); }
  console.log(bad.length ? `FAIL\n${[...new Set(bad)].join('\n')}` : 'designer shots: no CSP violations or errors');
  await b.close(); server.close(); process.exit(bad.length ? 1 : 0);
});
