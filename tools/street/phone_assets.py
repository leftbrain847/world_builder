"""Phone asset set: pre-scaled copies of the street's textures, so phones never decode or hold the full-size images.
python3 tools/street/phone_assets.py public/street
  tex/<n>/s/{diff,nor,arm}.jpg          long side 512
  models/<n>/<n>_1k.s.gltf + textures/s/ long side 256 (same .bin)
  people/<n>/<n>.s.gltf + s/             long side 256 (same .bin)
  animals/<n>/<n>.s.gltf + s/            long side 256 (same .bin)
Re-run after the full-size assets change; tests/street_assets.test.mjs checks the set is complete.
"""
import os, sys, json, glob
import cv2

SIZE = {'tex': 512, 'models': 256, 'people': 256, 'animals': 256}
root = sys.argv[1]

def shrink(src, dst, size):
    im = cv2.imread(src, cv2.IMREAD_UNCHANGED)
    if max(im.shape[:2]) > size:
        k = size / max(im.shape[:2]); im = cv2.resize(im, (max(1, round(im.shape[1] * k)), max(1, round(im.shape[0] * k))), interpolation=cv2.INTER_AREA)
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    ext = os.path.splitext(dst)[1].lower()
    cv2.imwrite(dst, im, [cv2.IMWRITE_WEBP_QUALITY, 85] if ext == '.webp' else [cv2.IMWRITE_JPEG_QUALITY, 85] if ext in ('.jpg', '.jpeg') else [])

for d in sorted(glob.glob(f'{root}/tex/*/')):
    for m in ('diff', 'nor', 'arm'):
        shrink(f'{d}{m}.jpg', f'{d}s/{m}.jpg', SIZE['tex'])

def gltf_copy(path, out, sub, size):
    g = json.load(open(path)); base = os.path.dirname(path)
    for im in g.get('images', []):
        uri = im['uri']; d, f = os.path.split(uri); new = os.path.join(d, sub, f).replace('\\', '/')
        shrink(os.path.join(base, uri), os.path.join(base, new), size); im['uri'] = new
    json.dump(g, open(out, 'w'), separators=(',', ':'))

for p in sorted(glob.glob(f'{root}/models/*/*_1k.gltf')):
    gltf_copy(p, p[:-5] + '.s.gltf', 's', SIZE['models'])
for p in sorted(glob.glob(f'{root}/people/*/*.gltf')):
    if p.endswith('.s.gltf'): continue
    gltf_copy(p, p[:-5] + '.s.gltf', 's', SIZE['people'])
for p in sorted(glob.glob(f'{root}/animals/*/*.gltf')):
    if p.endswith('.s.gltf'): continue
    gltf_copy(p, p[:-5] + '.s.gltf', 's', SIZE['animals'])
print('phone set written')
