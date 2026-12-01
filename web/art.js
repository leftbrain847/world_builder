// Map art: deco facades, windows that light up at night where people are, rain while the river rises.
// UI only: reads the world, never changes it. Everything here is either pure (tested) or a thin canvas painter.

export const ART = {
  windowSize: 0.42, // window edge, in map units
  windowRow: 0.62, // windows fill the upper part of a building; the label sits below
  litColor: '#ffd98a',
  glow: 10,
  civic: ['cityhall', 'bank', 'clarion', 'church', 'precinct'], // stepped deco parapets
  noWindows: ['park', 'docks', 'railyard'],
  rainDrops: 110,
  rainSpeed: 0.9, // screen heights per second
  night: { from: 18, to: 7, full: 20, dawn: 5, max: 0.38 },
};

// how dark the sky is at a fractional hour (0..ART.night.max)
export function darkness(h, N = ART.night) {
  if (h >= N.full || h < N.dawn) return N.max;
  if (h >= N.from) return (h - N.from) * (N.max / (N.full - N.from));
  if (h < N.to) return (N.to - h) * (N.max / (N.to - N.dawn));
  return 0;
}

// window centres for a place, in map units; none for open-air places
export function windowsFor(p, A = ART) {
  if (A.noWindows.includes(p.key) || p.w < 2 || p.h < 2) return [];
  const out = [];
  const rows = Math.max(1, Math.floor((p.h - 1) * A.windowRow));
  for (let r = 0; r < rows; r++) for (let c = 0; c < p.w - 1; c++) out.push({ x: p.x + 1 + c, y: p.y + 0.95 + r });
  return out;
}

// a stable 0..1 per (place, window) so the same windows light each night
const hash01 = (a, b) => { let h = Math.imul(a + 0x9e37, 0x85ebca6b) ^ Math.imul(b + 1, 0xc2b2ae35); h ^= h >>> 15; h = Math.imul(h, 0x27d4eb2d); return ((h ^ (h >>> 13)) >>> 0) / 4294967296; };

// which windows glow: only where someone is inside, and more people light more lamps
export function litWindows(p, inside, dark) {
  const ws = windowsFor(p);
  if (!ws.length || dark <= 0 || inside <= 0 || p.flooded || p.closed || p.burning > 0) return [];
  const share = Math.min(1, 0.25 + inside / Math.max(1, ws.length));
  return ws.filter((_, i) => hash01(p.id, i) < share);
}

// the river is rising: it's raining upriver, so it rains on the map too
export const isRaining = (L) => (L.surge ?? 0) > 0 || L.level > L.baseLevel + 0.015;

// --------------------------------------------------------------- painters
export function drawFacade(ctx, p, x, y, w, h, s, fill, A = ART) {
  // a darker cornice band along the top
  ctx.fillStyle = 'rgba(0,0,0,.22)'; ctx.fillRect(x, y, w, Math.max(2, s * 0.35));
  if (A.civic.includes(p.key) && w > s * 3) {
    // stepped deco parapet: three tiers rising to the centre
    ctx.fillStyle = fill;
    const cx = x + w / 2;
    for (let i = 0; i < 3; i++) { const tw = w * (0.5 - i * 0.14), th = s * 0.28; ctx.fillRect(cx - tw / 2, y - th * (i + 1), tw, th + 0.5); }
    ctx.strokeStyle = '#d9b45b'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(cx, y - s * 0.84); ctx.lineTo(cx, y - s * 1.3); ctx.stroke(); // a little spire
  }
  const ws = windowsFor(p, A);
  if (ws.length && s >= 6) {
    ctx.fillStyle = 'rgba(15,20,30,.35)';
    const k = s * A.windowSize;
    for (const wd of ws) ctx.fillRect(x + (wd.x - p.x) * s - k / 2, y + (wd.y - p.y) * s - k / 2, k, k);
  }
}

export function drawLights(ctx, places, insideOf, dark, sx, sy, s, A = ART) {
  if (dark <= 0 || s < 6) return;
  const k = s * A.windowSize;
  ctx.save();
  ctx.fillStyle = A.litColor; ctx.shadowColor = A.litColor; ctx.shadowBlur = A.glow * Math.min(1, dark / A.night.max);
  ctx.globalAlpha = Math.min(1, 0.35 + dark * 2);
  ctx.beginPath(); // one path, one fill: a single blur pass for every lamp in the city (cheap on phones)
  for (const p of places) for (const wd of litWindows(p, insideOf(p), dark)) ctx.rect(sx(wd.x) - k / 2, sy(wd.y) - k / 2, k, k);
  ctx.fill();
  ctx.restore();
}

export function drawRain(ctx, view, time, reduce, A = ART) {
  ctx.save();
  ctx.fillStyle = 'rgba(20,40,60,.12)'; ctx.fillRect(0, 0, view.w, view.h);
  ctx.strokeStyle = 'rgba(200,225,240,.45)'; ctx.lineWidth = 1;
  ctx.beginPath();
  const t = reduce ? 0 : time / 1000;
  for (let i = 0; i < A.rainDrops; i++) {
    const fx = hash01(i, 7), fy = hash01(i, 11);
    const x = ((fx * view.w) + t * 40) % view.w;
    const y = ((fy + t * A.rainSpeed * (0.8 + fx * 0.4)) % 1) * view.h;
    ctx.moveTo(x, y); ctx.lineTo(x - 3, y + 11);
  }
  ctx.stroke();
  ctx.restore();
}

// the ground only changes when the view or the river moves, so paint it once and reuse it
export function landCache() {
  let key = '', canvas = null;
  return (w, h, dpr, k, paint) => {
    if (typeof OffscreenCanvas === 'undefined' && typeof document === 'undefined') return null;
    if (k !== key || !canvas) {
      canvas = canvas ?? (typeof document !== 'undefined' ? document.createElement('canvas') : new OffscreenCanvas(1, 1));
      canvas.width = Math.max(1, Math.round(w * dpr)); canvas.height = Math.max(1, Math.round(h * dpr));
      const c = canvas.getContext('2d'); c.setTransform(dpr, 0, 0, dpr, 0, 0);
      paint(c); key = k;
    }
    return canvas;
  };
}
