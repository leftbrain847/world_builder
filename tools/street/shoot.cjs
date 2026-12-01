// node shoot.cjs <url> <out.png> [js expression to run before capture] [w] [h]
const { chromium } = require('playwright');
(async () => {
  const [url, out, expr, w, h] = process.argv.slice(2);
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: +w || 900, height: +h || 900 } });
  const errs = [];
  p.on('pageerror', (e) => errs.push(String(e))); p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await p.goto(url);
  await p.waitForFunction(() => window.__ready === true, null, { timeout: 240000 });
  if (expr) { const r = await p.evaluate(expr); if (r !== true && r !== undefined) console.log(JSON.stringify(r)); }
  await p.screenshot({ path: out });
  if (errs.length) console.log('ERRORS', errs.slice(0, 5).join('\n'));
  await b.close();
})();
