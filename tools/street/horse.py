"""The cart horse: Quaternius' "Ultimate Animated Animals" Horse (CC0), trimmed to the clips the street plays.
python3 -I tools/street/horse.py <Horse.gltf from the pack> <out.gltf>
  keeps Walk and Idle (renamed walk, idle) and drops the other eleven clips; nothing else changes.
Then, with gltf-transform (as pack.py does for the people), into public/street/animals/horse/:
  gltf-transform prune out.gltf p.gltf
  gltf-transform resample p.gltf r.gltf
  gltf-transform quantize r.gltf public/street/animals/horse/horse.gltf   (then name its .bin horse.bin, in the .gltf too)
  python3 tools/street/phone_assets.py public/street
No textures (flat PBR colours) and no meshopt or draco (the host CSP has no WebAssembly). Credited in public/street/CREDITS.md.
"""
import json, sys

KEEP = {'Walk': 'walk', 'Idle': 'idle'}  # the pack's clip -> the name web/street_horse.js plays (it makes the trot from the walk)

src, out = sys.argv[1], sys.argv[2]
g = json.load(open(src))
anims = [a for a in g.get('animations', []) if a['name'] in KEEP]
missing = set(KEEP) - {a['name'] for a in anims}
if missing: sys.exit(f'missing clips: {sorted(missing)}')
for a in anims: a['name'] = KEEP[a['name']]
g['animations'] = anims
json.dump(g, open(out, 'w'))
print('kept', [a['name'] for a in anims])
