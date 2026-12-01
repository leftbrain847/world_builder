"""Pack the street assets for shipping: 1k JPG PBR sets, a 1k HDRI, the Poly Haven props, and the cast.
python3 pack.py <out_dir>   (out_dir becomes public/street in the app)
"""
import os, sys, shutil, json, glob
import cv2, numpy as np

HERE = os.path.dirname(os.path.abspath(__file__)); RAW = os.path.join(HERE, '..', 'assets', 'raw'); BUILD = os.path.join(HERE, '..', 'build')
out = sys.argv[1]; os.makedirs(out, exist_ok=True)
TEX = ['brick_pavement_02', 'concrete_floor_02', 'brushed_concrete', 'red_brick_03', 'brick_wall_001', 'painted_plaster_wall',
       'distressed_painted_planks', 'blue_painted_planks', 'worn_planks', 'old_planks_02', 'dirt', 'rusty_metal_02']
PROPS = ['street_lamp_01', 'fire_hydrant', 'metal_trash_can', 'wooden_barrels_01', 'wooden_crate_01', 'painted_wooden_bench', 'cardboard_box_01',
         'trashbag', 'hand_truck', 'water_manhole_cover', 'barrel_03', 'barrel_stove', 'folding_wooden_stool', 'ladder_sectioned_01', 'wooden_crate_02']
SKY = 'kloofendal_48d_partly_cloudy_puresky_2k'
total = 0
def put(src, dst, size=None, q=82):
    global total
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    if size:
        im = cv2.imread(src, cv2.IMREAD_UNCHANGED)
        if max(im.shape[:2]) > size: im = cv2.resize(im, (size, size * im.shape[0] // im.shape[1]), interpolation=cv2.INTER_AREA)
        cv2.imwrite(dst, im, [cv2.IMWRITE_JPEG_QUALITY, q])
    else: shutil.copyfile(src, dst)
    total += os.path.getsize(dst)
for t in TEX:
    for m in ('diff', 'nor', 'arm'): put(f'{RAW}/tex/{t}/{m}.jpg', f'{out}/tex/{t}/{m}.jpg', 1024, 84 if m == 'nor' else 80)
# sky: 1k Radiance HDR
hdr = cv2.imread(f'{RAW}/hdri/{SKY}.hdr', cv2.IMREAD_ANYDEPTH | cv2.IMREAD_COLOR)
hdr = cv2.resize(hdr, (1024, 512), interpolation=cv2.INTER_AREA); os.makedirs(f'{out}/hdri', exist_ok=True)
cv2.imwrite(f'{out}/hdri/sky.hdr', hdr); total += os.path.getsize(f'{out}/hdri/sky.hdr')
for p in PROPS:
    for f in glob.glob(f'{RAW}/models/{p}/**/*', recursive=True):
        if os.path.isfile(f):
            rel = os.path.relpath(f, f'{RAW}/models/{p}')
            if f.endswith('.jpg') or f.endswith('.png'): put(f, f'{out}/models/{p}/{rel}', 512 if 'nor' not in f else 512)
            else: put(f, f'{out}/models/{p}/{rel}')
cast = sorted(os.path.basename(g)[:-4] for g in glob.glob(f'{BUILD}/*.glb') if 'mannequin' not in g)
for c in cast:
    put(f'{BUILD}/{c}.glb', f'{out}/people/{c}.glb'); put(f'{BUILD}/{c}.json', f'{out}/people/{c}.json')
json.dump({'sky': 'hdri/sky.hdr', 'tex': TEX, 'props': PROPS, 'people': cast}, open(f'{out}/manifest.json', 'w'), indent=1)
print(f'{total / 1e6:.1f} MB in {out}')
