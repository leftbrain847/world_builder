"""Make a blind judging set: refs + our shots, HUD-masked identically, shuffled names. Key goes to a separate folder."""
import sys, os, json, random, cv2
sys.path.insert(0, os.path.dirname(__file__))
from metrics import load, masked_out
rnd, out, key = sys.argv[1], sys.argv[2], sys.argv[3]
items = [('ref', f'ref/ref_{c}.jpg') for c in 'abc'] + [('ours', p) for p in sys.argv[4:]]
random.Random(rnd).shuffle(items)
os.makedirs(out, exist_ok=True); os.makedirs(os.path.dirname(key), exist_ok=True)
k = {}
for i, (kind, p) in enumerate(items, 1):
    im, _ = load(p); cv2.imwrite(os.path.join(out, f'img{i}.jpg'), masked_out(im), [cv2.IMWRITE_JPEG_QUALITY, 90]); k[f'img{i}'] = [kind, p]
json.dump(k, open(key, 'w'), indent=1)
