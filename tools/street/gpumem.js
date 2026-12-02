// Counts WebGL texture and buffer bytes per context (frees and lost contexts subtract) and live 2D canvas memory, for tools/street/mem_budget.cjs.
// Count bytes uploaded to WebGL textures and buffers, per context, live (frees subtract).
(() => {
  const BPP = { 6408: 4, 6407: 3, 6409: 1, 6410: 2, 6406: 1, 33321: 1, 33323: 2, 34842: 8, 34836: 16, 35898: 4, 34843: 6, 6403: 1, 33326: 4, 33328: 8, 33325: 2, 33327: 4, 32856: 4, 35907: 4, 33189: 2, 33190: 3, 35056: 4, 36012: 4, 34041: 4, 6402: 4, 32849: 3, 36194: 2 };
  const fmt = (gl, internal, type) => BPP[internal] || (type === 5126 ? 16 : type === 5131 || type === 36193 ? 8 : 4);
  window.__gpu = { tex: 0, buf: 0, peak: 0, ctx: 0 };
  const G = window.__gpu; const sizes = new WeakMap();
  // census: every live texture and buffer with the order it was first uploaded and its shape (window.__gpuCensus)
  const live = new Map(); let seq = 0; window.__gpuSeq = () => seq;
  const enlist = (obj, kind, shape, bytes, tag) => { let e = live.get(obj); if (!e) live.set(obj, e = { seq: ++seq, kind, shape, bytes: 0, tag: window.__gpuTag || '' }); e.bytes += bytes; if (shape) e.shape = shape; };
  /** Live textures and buffers first uploaded after seq `since`, grouped by kind and shape: [{ key, n, mb }], largest first. */
  /** Live textures and buffers first uploaded after seq `since`: [{ obj (the WebGL object), kind, shape, bytes, seq }]. */
  window.__gpuNew = (since = 0) => [...live].filter(([, e]) => e.seq > since).map(([obj, e]) => ({ obj, ...e }));
  window.__gpuCensus = (since = 0) => { const g = new Map(); for (const e of live.values()) { if (e.seq <= since) continue; const k = `${e.kind} ${e.shape} ${e.tag}`; const r = g.get(k) || g.set(k, { key: k, n: 0, mb: 0 }).get(k); r.n++; r.mb += e.bytes / 1048576; } return [...g.values()].sort((a, b) => b.mb - a.mb); };
  const per = new WeakMap(); const bump = (gl, kind, d) => { let r = per.get(gl); if (!r) per.set(gl, r = { tex: 0, buf: 0, lost: false }); if (r.lost) return false; r[kind] += d; return true; };
  const note = () => { const t = G.tex + G.buf; if (t > G.peak) G.peak = t; };
  for (const C of [WebGLRenderingContext, WebGL2RenderingContext]) {
    const P = C.prototype;
    const bound = new WeakMap();
    const oBind = P.bindTexture; P.bindTexture = function (t, tex) { let m = bound.get(this); if (!m) bound.set(this, m = {}); m[this.getParameter(this.ACTIVE_TEXTURE) + ':' + t] = tex; return oBind.call(this, t, tex); };
    const cur = (gl, target) => { const m = bound.get(gl) || {}; const t = target >= 34069 && target <= 34074 ? 34067 : target; return m[gl.getParameter(gl.ACTIVE_TEXTURE) + ':' + t]; };
    let shape = '';
    const add = (gl, target, level, bytes) => { const tex = cur(gl, target); if (!tex) return; let s = sizes.get(tex); if (!s) sizes.set(tex, s = {}); const k = target + ':' + level; const d = bytes - (s[k] || 0); if (bump(gl, 'tex', d)) G.tex += d; s[k] = bytes; note(); enlist(tex, 'tex', shape, d); };
    const oTI = P.texImage2D; P.texImage2D = function (...a) { try { const [target, level, internal] = a; let w, h, type;
      if (a.length >= 9) { w = a[3]; h = a[4]; type = a[7]; } else { const src = a[5]; w = src.width || src.videoWidth; h = src.height || src.videoHeight; type = a[4]; }
      shape = level ? shape : `${w}x${h}/${internal}`; add(this, target, level, w * h * fmt(this, internal, type)); (window.__big = window.__big || []).push([w, h, internal, type, level, a.length >= 9 && !a[8] ? 'rt' : 'img']); } catch {} return oTI.apply(this, a); };
    if (P.texStorage2D) { const o = P.texStorage2D; P.texStorage2D = function (target, levels, internal, w, h) { let b = 0, W = w, H = h; for (let i = 0; i < levels; i++) { b += W * H * fmt(this, internal); W = Math.max(1, W >> 1); H = Math.max(1, H >> 1); } shape = `${w}x${h}/${internal}/S${levels}`; add(this, target, 'S', target === 34067 ? b * 6 : b); (window.__big = window.__big || []).push([w, h, internal, levels, 0, 'store' + (target === 34067 ? '-cube' : '')]); return o.apply(this, arguments); }; }
    if (P.texImage3D) { const o = P.texImage3D; P.texImage3D = function (...a) { try { shape = `${a[3]}x${a[4]}x${a[5]}/${a[2]}`; add(this, a[0], a[1], a[3] * a[4] * a[5] * fmt(this, a[2], a[8])); } catch {} return o.apply(this, a); }; }
    const oDel = P.deleteTexture; P.deleteTexture = function (tex) { const s = sizes.get(tex); if (s) { for (const k in s) if (bump(this, 'tex', -s[k])) G.tex -= s[k]; sizes.delete(tex); } live.delete(tex); return oDel.call(this, tex); };
    const bsz = new WeakMap(); const bb = new WeakMap();
    const oBB = P.bindBuffer; P.bindBuffer = function (t, b) { let m = bb.get(this); if (!m) bb.set(this, m = {}); m[t] = b; return oBB.call(this, t, b); };
    const oBD = P.bufferData; P.bufferData = function (t, d, u) { const b = (bb.get(this) || {})[t]; const n = typeof d === 'number' ? d : d ? d.byteLength : 0; if (b) { const d = n - (bsz.get(b) || 0); if (bump(this, 'buf', d)) G.buf += d; const e = live.get(b); if (e) { e.bytes = 0; } enlist(b, 'buf', `${t === 34963 ? 'index' : 'vertex'} ${n}`, n); bsz.set(b, n); note(); } return oBD.apply(this, arguments); };
    const oDB = P.deleteBuffer; P.deleteBuffer = function (b) { const d = bsz.get(b) || 0; if (bump(this, 'buf', -d)) G.buf -= d; bsz.delete(b); live.delete(b); return oDB.call(this, b); };
    const oExt = P.getExtension; P.getExtension = function (n) { const e = oExt.call(this, n); const gl = this; if (e && n === 'WEBGL_lose_context' && !e.__wrapped) { e.__wrapped = 1; const ol = e.loseContext.bind(e); e.loseContext = () => { const r = per.get(gl); if (r && !r.lost) { G.tex -= r.tex; G.buf -= r.buf; r.lost = true; } return ol(); }; } return e; };
  }
  const oGet = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (k, o) { const c = oGet.call(this, k, o); if (c && /webgl/.test(k) && !this.__counted) { this.__counted = 1; G.ctx++; } return c; };
})();
// 2D canvas memory: iOS Safari caps the total backing store of live canvases (a few hundred MB) and fails or crashes past it.
(() => { const live = new Set(); const reg = new FinalizationRegistry((k) => live.delete(k)); window.__canvas = () => { let px = 0, n = 0; for (const r of live) { const c = r.deref(); if (c && c.__ctx2d) { px += c.width * c.height; n++; } } return { mb: px * 4 / 1048576, n }; };
  const o = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (k, opt) { const c = o.call(this, k, opt); if (k === '2d' && c && !this.__ctx2d) { this.__ctx2d = 1; const w = new WeakRef(this); live.add(w); reg.register(this, w); } return c; }; })();
