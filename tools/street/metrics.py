"""Image metrics against the three GTA V references, with pass bands.
python3 metrics.py ref_dir shot1.png shot2.png ...   -> prints a table, writes metrics.json next to the shots
Every image (refs and ours) gets the same HUD mask so the masks can't give anything away.
"""
import sys, json, os, glob
import numpy as np, cv2

MASKS = [(0, 0, 400, 310), (0, 390, 400, 720), (970, 0, 1280, 95)]  # union of HUD/logo areas in the refs (1280x720)

def load(p):
    im = cv2.imread(p, cv2.IMREAD_COLOR)
    im = cv2.resize(im, (1280, 720), interpolation=cv2.INTER_AREA)
    m = np.ones(im.shape[:2], bool)
    for x0, y0, x1, y1 in MASKS: m[y0:y1, x0:x1] = False
    return im, m

def masked_out(im):
    o = im.copy()
    for x0, y0, x1, y1 in MASKS: o[y0:y1, x0:x1] = (96, 96, 96)
    return o

def metrics(im, m):
    g = cv2.cvtColor(im, cv2.COLOR_BGR2GRAY).astype(np.float32) / 255
    lab = cv2.cvtColor(im, cv2.COLOR_BGR2LAB).astype(np.float32)
    hsv = cv2.cvtColor(im, cv2.COLOR_BGR2HSV).astype(np.float32)
    k = cv2.erode(m.astype(np.uint8), np.ones((5, 5), np.uint8)).astype(bool)
    lap = cv2.Laplacian(g, cv2.CV_32F, ksize=3)
    edges = cv2.Canny((g * 255).astype(np.uint8), 60, 140) > 0
    L = lab[..., 0][k] / 255
    b, gch, r = [im[..., i].astype(np.float32)[k] for i in range(3)]
    rg, yb = r - gch, 0.5 * (r + gch) - b
    colorful = np.sqrt(rg.std() ** 2 + yb.std() ** 2) + 0.3 * np.sqrt(rg.mean() ** 2 + yb.mean() ** 2)
    # fine texture: energy in the top octave, measured on 16x16 tiles, median over tiles (how much surface detail there is)
    hp = g - cv2.GaussianBlur(g, (0, 0), 1.2)
    tiles = []
    for y in range(0, 720 - 16, 16):
        for x in range(0, 1280 - 16, 16):
            if k[y:y + 16, x:x + 16].all(): tiles.append(hp[y:y + 16, x:x + 16].std())
    tiles = np.array(tiles)
    # spectrum slope (natural photos ~ -2; flat CG is steeper)
    f = np.fft.fftshift(np.abs(np.fft.fft2(g - g.mean())))
    cy, cx = np.array(f.shape) // 2; yy, xx = np.indices(f.shape); rr = np.hypot(yy - cy, xx - cx).astype(int)
    rad = np.bincount(rr.ravel(), f.ravel()) / np.maximum(1, np.bincount(rr.ravel()))
    fr = np.arange(len(rad)); sel = (fr > 8) & (fr < 300)
    slope = np.polyfit(np.log(fr[sel]), np.log(rad[sel] + 1e-9), 1)[0]
    p = np.percentile(L, [2, 50, 98])
    return {
        'detail_median': float(np.median(tiles)), 'detail_p90': float(np.percentile(tiles, 90)),
        'flat_tiles': float((tiles < 0.006).mean()),
        'lap_var': float(lap[k].var()), 'edge_density': float(edges[k].mean()),
        'tonal_range': float(p[2] - p[0]), 'mid_lum': float(p[1]),
        'shadow_frac': float((L < 0.25).mean()), 'colorfulness': float(colorful),
        'sat_mean': float(hsv[..., 1][k].mean() / 255), 'spectrum_slope': float(slope),
    }

KEYS = ['detail_median', 'detail_p90', 'flat_tiles', 'lap_var', 'edge_density', 'tonal_range', 'mid_lum', 'shadow_frac', 'colorfulness', 'sat_mean', 'spectrum_slope']

if __name__ == '__main__':
    ref_dir, shots = sys.argv[1], sys.argv[2:]
    refs = sorted(glob.glob(os.path.join(ref_dir, 'ref_*.jpg')))
    R = {os.path.basename(p): metrics(*load(p)) for p in refs}
    band = {}
    for key in KEYS:
        v = np.array([R[r][key] for r in R]); lo, hi = v.min(), v.max(); pad = 0.15 * max(abs(lo), abs(hi), 1e-6)
        band[key] = (lo - pad, hi + pad)
    out = {'refs': R, 'band': band, 'shots': {}}
    print(f"{'metric':16s}" + ''.join(f"{os.path.basename(r)[:10]:>11s}" for r in R) + f"{'band':>20s}" + ''.join(f"{os.path.basename(s)[:10]:>11s}" for s in shots))
    S = {s: metrics(*load(s)) for s in shots}
    fails = {s: [] for s in shots}
    for key in KEYS:
        row = f"{key:16s}" + ''.join(f"{R[r][key]:11.4f}" for r in R) + f"  [{band[key][0]:7.4f},{band[key][1]:7.4f}]"
        for s in shots:
            ok = band[key][0] <= S[s][key] <= band[key][1]
            if not ok: fails[s].append(key)
            row += f"{S[s][key]:10.4f}{'' if ok else '!'}"
        print(row)
    for s in shots:
        print(os.path.basename(s), 'PASS' if not fails[s] else 'FAIL ' + ','.join(fails[s]))
        out['shots'][s] = {'m': S[s], 'fail': fails[s]}
    if shots: json.dump(out, open(os.path.join(os.path.dirname(shots[0]), 'metrics.json'), 'w'), indent=1)
    if '--masked' in os.environ.get('METRICS_OPTS', ''):
        for p in list(refs) + shots:
            im, _ = load(p); cv2.imwrite(os.path.join(os.path.dirname(shots[0] if shots else p), 'masked_' + os.path.basename(p).replace('.jpg', '.png')), masked_out(im))
