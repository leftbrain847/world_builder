// CSP smoke test for the drop-in street: serve dist/friends with the platform's real security headers,
// open the app headlessly, press "Walk with them", switch cameras, go back to the city; fail on any CSP violation or load error.
// Run after `npm run build`: node tools/street/csp_smoke.cjs [phone]
const http = require('http'), fs = require('fs'), path = require('path');
const { chromium, devices } = require('playwright');
const ROOT = path.join(__dirname, '..', '..');
const ID = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.config.json'), 'utf8')).id;
const DIST = path.join(ROOT, 'dist', 'friends');
const hdr = fs.readFileSync(path.join(ROOT, 'platform', 'host', 'src', 'headers.ts'), 'utf8');
const CSP = /'Content-Security-Policy':\s*\n?\s*"([^"]+)"/.exec(hdr)[1];
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.gltf': 'model/gltf+json', '.bin': 'application/octet-stream',
  '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.hdr': 'application/octet-stream', '.md': 'text/markdown' };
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
  const ctx = process.argv[2] === 'phone' ? await b.newContext({ ...devices['iPhone 13'] }) : await b.newContext({ viewport: { width: 1280, height: 800 } });
  const p = await ctx.newPage(); const bad = [];
  p.on('console', (m) => { const t = m.text(); if (m.type() === 'error' || /Content Security Policy|violates/i.test(t)) bad.push(t.slice(0, 220)); });
  p.on('pageerror', (e) => bad.push('pageerror ' + e.message));
  p.on('requestfailed', (r) => bad.push('failed ' + r.url().slice(-90)));
  await p.addInitScript(() => document.addEventListener('securitypolicyviolation', (e) => console.error('CSP violation', e.violatedDirective, e.blockedURI)));
  let ok = false;
  try {
    await p.goto(url); await p.waitForTimeout(800);
    if (await p.$('#go')) await p.evaluate(() => document.getElementById('go').click());
    await p.evaluate(() => window.__wb.advance(20));
    await p.evaluate(() => { const b = window.__wb.world.beings.find((x) => !x.gone && x.age > 18); window.__wb.select('being', b.id); });
    await p.waitForTimeout(400);
    await p.evaluate(() => document.querySelector('[data-act="street"]').click());
    await p.waitForFunction(() => document.getElementById('streetwait')?.hidden === true || document.getElementById('street')?.hidden === true, null, { timeout: 240000 });
    ok = await p.evaluate(() => !document.getElementById('street').hidden && !!document.querySelector('#street canvas'));
    await p.waitForTimeout(2000);
    // through their eyes, then back up to the city from above
    await p.evaluate(() => document.querySelector('#views [data-v="pov"]').click()); await p.waitForTimeout(1500);
    ok = ok && (await p.evaluate(() => document.querySelector('#views [data-v="pov"]').classList.contains('on') && !document.getElementById('street').hidden));
    await p.evaluate(() => document.querySelector('#views [data-v="city"]').click());
    ok = ok && (await p.evaluate(() => document.getElementById('street').hidden && !document.getElementById('map').hidden));
  } catch (e) { bad.push('test ' + e.message.slice(0, 200)); }
  await b.close(); server.close();
  const pass = ok && bad.length === 0;
  console.log(pass ? 'PASS street opens, switches camera and returns to the city under the host CSP' : 'FAIL'); if (bad.length) console.log(bad.slice(0, 10).join('\n'));
  process.exit(pass ? 0 : 1);
});
