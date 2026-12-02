// The character inspector (web/inspect/, Pages build only) on an iPhone 13, served with the platform's real CSP.
// Opens it on one townsperson model, finds a walk frame where a foot crosses the centreline (the inspector's own flags),
// and screenshots: clothes on, clothes off, x-ray, skeleton, corrections off and on, shrink masks on and off.
// Fails on any console error or CSP violation, or if the inspector doesn't open.
// Run after `npm run build:pages`: node tools/street/inspect_shots.cjs <out dir> [model]   (no model: one shot per model)
const http = require('http'), fs = require('fs'), path = require('path');
const { chromium, devices } = require('playwright');
const ROOT = path.join(__dirname, '..', '..');
const DIST = path.join(ROOT, 'dist', 'pages'), OUT = process.argv[2] || path.join(ROOT, 'dist', 'inspect_shots'), MODEL = process.argv[3] || null;
const hdr = fs.readFileSync(path.join(ROOT, 'platform', 'host', 'src', 'headers.ts'), 'utf8');
const CSP = /'Content-Security-Policy':\s*\n?\s*"([^"]+)"/.exec(hdr)[1];
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.gltf': 'model/gltf+json', '.bin': 'application/octet-stream',
  '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.hdr': 'application/octet-stream', '.md': 'text/markdown' };
fs.mkdirSync(OUT, { recursive: true });
const server = http.createServer((req, res) => {
  let p = path.join(DIST, decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '') || 'index.html');
  if (fs.existsSync(p) && fs.statSync(p).isDirectory()) p = path.join(p, 'index.html');
  if (!p.startsWith(DIST) || !fs.existsSync(p)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(p)] || 'application/octet-stream', 'Content-Security-Policy': CSP, 'X-Content-Type-Options': 'nosniff' });
  fs.createReadStream(p).pipe(res);
});
server.listen(0, '127.0.0.1', async () => {
  const url = `http://127.0.0.1:${server.address().port}/?inspect=1`;
  const { lookFor } = await import(path.join(ROOT, 'web', 'street_cast.js'));
  const people = JSON.parse(fs.readFileSync(path.join(DIST, 'street', 'manifest.json'), 'utf8')).people;
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const ctx = await b.newContext({ ...devices['iPhone 13'] });
  const p = await ctx.newPage(); const bad = [], log = (...a) => console.log(...a);
  p.on('console', (m) => { const t = m.text(); if (m.type() === 'error' || /Content Security Policy|violates/i.test(t)) bad.push(t.slice(0, 220)); });
  p.on('pageerror', (e) => bad.push('pageerror ' + e.message));
  await p.addInitScript(() => document.addEventListener('securitypolicyviolation', (e) => console.error('CSP violation', e.violatedDirective, e.blockedURI)));
  await p.addInitScript((t) => { const real = Date.now; let first = true; Date.now = () => (first ? ((first = false), t) : real()); }, 1924000000);
  const I = (fn, arg) => p.evaluate(([f, a]) => new Function('d', 'a', `return (${f})(d, a)`)(window.__wb.inspector.debug, a), [fn.toString(), arg]);
  const settle = async () => { await p.waitForFunction(() => window.__wb?.inspector?.debug.ready(), null, { timeout: 120000 }); await p.waitForTimeout(500); };
  const shot = async (name) => { await p.waitForTimeout(300); await p.screenshot({ path: path.join(OUT, name) }); log('  screenshot', path.join(OUT, name)); };
  let ok = false;
  try {
    await p.goto(url); await p.waitForTimeout(800);
    await p.waitForFunction(() => !!window.__wb?.inspector, null, { timeout: 60000 });
    const beings = await p.evaluate(() => window.__wb.world.beings.filter((x) => !x.gone && x.age >= window.__wb.world.tuning.life.adultAge).map((x) => ({ id: x.id, name: x.name, age: x.age, look: x.look })));
    const modelOf = (x) => (x.look && people.includes(x.look) ? x.look : lookFor(x, people));
    const open = async (id) => { await p.evaluate((i) => window.__wb.inspector.pick(i), id); await settle(); };
    if (!MODEL) { // a survey: one front shot of every model anybody wears
      const seen = new Map(); for (const x of beings) if (!seen.has(modelOf(x))) seen.set(modelOf(x), x);
      for (const [m, x] of seen) { await open(x.id); await I((d) => { d.clip('walk'); d.frame(0); d.view('front'); }); await shot(`survey_${m}.png`); }
      ok = true;
    } else {
      const x = beings.find((q) => modelOf(q) === MODEL); if (!x) throw new Error(`nobody wears ${MODEL}`);
      await open(x.id);
      const st0 = await I((d) => d.state()); log(`  ${x.name} (id ${x.id}) wears ${st0.model}; parts: ${st0.parts.map((q) => q.label).join(', ')}`);
      await I((d) => d.clip('walk'));
      const fl = await I((d) => d.flags()), reads = await I((d) => d.reads());
      log(`  walk: ${reads.length} frames; foot crossing ${JSON.stringify(fl.cross)}; shoe edge crossing ${JSON.stringify(fl.shoe)}; yaw jumps ${JSON.stringify(fl.jump)}`);
      reads.forEach((r, i) => log(`   f${String(i).padStart(2)} L knee ${r.L.knee} yaw ${r.L.yaw} off ${r.L.off} shoe ${r.L.shoe} | R knee ${r.R.knee} yaw ${r.R.yaw} off ${r.R.off} shoe ${r.R.shoe} | hip ${r.hip} width ${r.width}${r.cross ? ' CROSS' : ''}${r.shoeCross ? ' SHOE' : ''}`));
      const low = (r) => Math.min(r.L.shoe ?? r.L.off, r.R.shoe ?? r.R.off), lowF = (r) => Math.min(r.L.off, r.R.off);
      const pick = (list, by) => list.reduce((bi, i) => (by(reads[i]) < by(reads[bi]) ? i : bi), list[0]);
      const f = fl.cross.length ? pick(fl.cross, lowF) : fl.shoe.length ? pick(fl.shoe, low) : pick(reads.map((_, i) => i), lowF);
      log(`  frame used: ${f}${fl.cross.length ? ' (a foot crosses)' : fl.shoe.length ? " (a shoe's inner edge crosses; no foot middle does)" : ' (closest to crossing; none cross)'}`);
      const all = st0.parts.map((q) => q.key).filter((k) => k !== 'hair' && k !== 'body');
      await I((d, f) => { d.frame(f); d.view('front'); }, f); await shot('1_front_clothes.png');
      await I((d, k) => d.hide(k), all); await shot('2_front_clothes_off.png');
      await I((d) => { d.hide([]); d.xray('both'); }); await shot('3_xray.png');
      await I((d) => { d.xray('off'); d.skeleton(true); }); await shot('4_skeleton.png');
      await I((d) => d.layers(false)); await shot('5a_correction_off.png');
      const offRead = await I((d) => d.read());
      await I((d) => d.layers(true)); await shot('5b_correction_on.png');
      const onRead = await I((d) => d.read());
      log(`  corrections off vs on, same frame: ${JSON.stringify(offRead) === JSON.stringify(onRead) ? 'identical legs' : 'different'}`);
      await I((d) => { d.skeleton(false); d.clip('kneel'); d.frame(60); d.view('left'); d.layers(false); }); await shot('5c_kneel_correction_off.png');
      await I((d) => d.layers(true)); await shot('5d_kneel_correction_on.png');
      await I((d, f) => { d.clip('walk'); d.frame(f); d.masks('both'); d.view('front'); }, f); await shot('6a_masks_side_by_side_front.png');
      await I((d) => d.view('three')); await shot('6b_masks_side_by_side_three.png');
      // the midriff close up, from the side: masks on and off, clothed, with the jacket off, the jacket alone, x-ray
      const jacket = st0.parts.filter((q) => /:0$/.test(q.key) || q.key === 'shirt').map((q) => q.key);
      const side = [1.55, 1.2, 0.25], waist = [0, 1.12, 0.06];
      const close = async (name, masks, hide, xray = 'off') => { await I((d, a) => { d.masks(a.masks); d.hide(a.hide); d.xray(a.xray); d.look(a.side, a.waist); }, { masks, hide, xray, side, waist }); await shot(name); };
      await close('6c_midriff_masks_on.png', 'on', []);
      await close('6d_midriff_masks_off.png', 'off', []);
      await close('6e_midriff_masks_on_no_jacket.png', 'on', jacket);
      await close('6f_midriff_masks_off_no_jacket.png', 'off', jacket);
      await close('6g_midriff_jacket_alone.png', 'on', st0.parts.map((q) => q.key).filter((k) => !jacket.includes(k)));
      await close('6h_midriff_xray.png', 'on', [], 'both');
      const front = [0.15, 1.2, 1.55];
      for (const [n, m, h] of [['6k_midriff_front_masks_on.png', 'on', []], ['6l_midriff_front_jacket_alone.png', 'on', st0.parts.map((q) => q.key).filter((k) => !jacket.includes(k))], ['6m_midriff_front_masks_off_no_jacket.png', 'off', jacket]]) {
        await I((d, a) => { d.masks(a.m); d.hide(a.h); d.xray('off'); d.look(a.front, a.waist); }, { m, h, front, waist }); await shot(n);
      }
      // the jacket alone by the legs: at rest (idle), thighs together (walk f5) and each thigh forward (walk f13, f30)
      const notJacket = st0.parts.map((q) => q.key).filter((k) => !jacket.includes(k));
      for (const [n, c, fr] of [['6n_jacket_idle.png', 'idle', 0], ['6o_jacket_walk_f5_thighs_together.png', 'walk', 5], ['6p_jacket_walk_f13_left_thigh_fwd.png', 'walk', 13], ['6q_jacket_walk_f30_right_thigh_fwd.png', 'walk', 30]]) {
        await I((d, a) => { d.clip(a.c); d.frame(a.fr); d.masks('on'); d.hide(a.h); d.xray('off'); d.skeleton(true); d.look(a.side, a.waist); }, { c, fr, h: notJacket, side, waist }); await shot(n);
      }
      await I((d) => { d.skeleton(false); d.clip('walk'); });
      await I((d) => { d.hide([]); d.xray('off'); d.masks('on'); });
      for (const [n, c] of [['6i_midriff_idle_masks_on.png', 'on'], ['6j_midriff_idle_masks_off.png', 'off']]) { await I((d, c) => { d.clip('idle'); d.frame(0); d.masks(c); d.look([1.55, 1.2, 0.25], [0, 1.12, 0.06]); }, c); await shot(n); }
      await I((d) => { d.xray('off'); d.more(true); d.view('front'); }); await shot('7_panel_open.png');
      await I((d) => { d.more(false); d.clip('walk>idle'); d.phase(0); d.frame(9); }); await shot('8_blend_walk_to_idle.png');
      // panel levels: the play bar only, then a clear screen (the person and one Controls pill), then back via the real buttons
      await p.evaluate(() => document.querySelector('.insp-fold').click()); await shot('8b_panel_bar_only.png');
      await p.evaluate(() => document.querySelector('.insp-clear').click()); await shot('8c_clear_screen.png');
      const vis = await p.evaluate(() => ['.insp-top', '.insp-panel', '.insp-cams', '.insp-show'].map((q) => { const e = document.querySelector(q); return !!e && e.getClientRects().length > 0; }));
      if (vis[0] || vis[1] || vis[2] || !vis[3]) bad.push(`clear screen: header/panel/cameras/pill visible = ${vis}`);
      // a designed look is inspected as the street draws it (J: "design changes don't always carry into ... inspect")
      await p.evaluate(() => document.querySelector('.insp-show').click());
      const dId = await I((d) => d.state().id);
      await p.evaluate((id) => window.__wb.nudge({ type: 'design', being: id, spec: { kind: 'character', version: 2, values: { b_head: 1.4, ear_elf: 1.5, skin_mix: 1 }, colors: { skin: '#5b8fd6' } } }), dId);
      await p.evaluate((id) => window.__wb.inspector.pick(id), dId); await settle();
      const dm = await I((d) => d.state().model); if (!/designed/.test(dm)) bad.push(`inspector: a designed being shows as ${dm}, not their design`); else log('  designed look inspected:', dm);
      const tints = await I((d) => d.tints()); log('  tints:', JSON.stringify(tints));
      const skin = tints.find((t) => t.name === 'body'); if (!skin || skin.color !== '#5b8fd6' || !skin.keyed) bad.push(`inspector: the design's skin colour isn't drawn (${JSON.stringify(skin)})`);
      await shot('8d_designed_look.png');
      await p.evaluate((id) => window.__wb.nudge({ type: 'design', being: id, spec: null }), dId); await p.evaluate((id) => window.__wb.inspector.pick(id), dId); await settle();
      await p.evaluate(() => document.querySelector('.insp-clear').click()); await p.evaluate(() => document.querySelector('.insp-show').click()); if ((await I((d) => d.state().ui)) !== 'bar') bad.push('Controls pill did not restore the play-bar level');
      await p.evaluate(() => document.querySelector('.insp-fold').click()); if ((await I((d) => d.state().ui)) !== 'full') bad.push('unfold did not restore the full panel');
      for (const c of ['walk>idle', 'idle>walk']) {
        const w = await I((d, c) => { d.clip(c); return d.reads().map((r) => `${r.width}`); }, c);
        log(`  ${c}: feet apart (cm) by frame: ${w.join(' ')}`);
      }
      // in place: the same person as the street draws them, sampled live (the game's blends, speed and turns)
      const secs = Number(process.env.LIVE ?? 20);
      if (secs > 0) {
        await I((d) => { d.clip('walk'); d.place('street'); });
        await p.waitForFunction(() => window.__wb.street && document.getElementById('streetwait')?.hidden === true, null, { timeout: 240000 });
        await p.waitForTimeout(3000);
        const live = [];
        for (let k = 0; k < secs * 10; k++) { await p.waitForTimeout(100); const l = await I((d) => d.live()); if (l) live.push(l); }
        await shot('9_in_place.png');
        const turns = live.map((l) => l.turn ?? 0);
        log(`  in place: ${live.length} samples; foot crossing ${live.filter((l) => l.read.cross).length}; shoe edge crossing ${live.filter((l) => l.read.shoeCross).length}; min foot off ${Math.min(...live.map((l) => Math.min(l.read.L.off, l.read.R.off))).toFixed(1)} cm; max turn ${Math.max(...turns).toFixed(0)} deg/s`);
      }
      ok = true;
    }
  } catch (e) { bad.push('test ' + e.message.slice(0, 300)); }
  await b.close(); server.close();
  const pass = ok && bad.length === 0;
  console.log(pass ? 'PASS inspector opens and shoots under the host CSP (iPhone 13)' : 'FAIL'); if (bad.length) console.log(bad.slice(0, 10).join('\n'));
  process.exit(pass ? 0 : 1);
});
