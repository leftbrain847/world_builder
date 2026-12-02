"""The townsfolk: one spec per character, built with build_human.py."""
import json, os, sys, subprocess
S = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
M = 'macrodetails/'
CLIPS = {
    'walk': {'file': '035/35_03.bvh', 'kind': 'walk', 'period': [0.9, 1.4], 'blend': 0.2},
    'walk2': {'file': '035/35_01.bvh', 'kind': 'walk', 'period': [0.9, 1.4], 'blend': 0.2},
    'idle': {'file': '077/77_02.bvh', 'kind': 'idle', 'period': [3.0, 6.0], 'blend': 0.6},
    'talk': {'file': '018/18_08.bvh', 'kind': 'idle', 'period': [4.0, 8.0], 'blend': 0.6},
}
# a run: one full cycle (two steps) is ~0.7 s; a short crossfade, a tight foot lock (the stance is ~6 frames) and
# flight-aware grounding in build_human.py. CMU subject 09 is a steady straight run at ~3.3 m/s.
RUN = {'file': '009/09_02.bvh', 'kind': 'run', 'period': [0.55, 0.85], 'blend': 0.12, 'min_pace': 1.2, 'lock_ramp': 1.5, 'contact': 0.08}
CLIPS['run'] = RUN
SHAPE = [['torso/measure-shoulder-dist-decr.target.gz', 0.8], ['torso/torso-vshape-decr.target.gz', 0.4], ['neck/measure-neck-height-incr.target.gz', 0.25]]
for sd in 'lr':
    SHAPE += [[f'hands/{sd}-hand-scale-decr.target.gz', 0.55], [f'arms/{sd}-upperarm-shoulder-muscle-decr.target.gz', 0.6], [f'arms/{sd}-upperarm-scale-horiz-decr.target.gz', 0.3], [f'arms/{sd}-upperarm-fat-decr.target.gz', 0.3]]
# Men: MakeHuman's male weight/muscle macros leave a soft breast fold on the chest (1.5-2.2 cm of overhang under the
# nipple, more with pectoral-incr), and fitted sweaters and shirts show it. Pull the bust in and flatten its point so the
# chest reads flat to mildly muscular; the fold measures 0-0.5 cm after this.
SEXSHAPE = {'m': [['torso/measure-bust-circ-decr.target.gz', 1.0], ['breast/breast-point-decr.target.gz', 0.5]], 'f': [['breast/breast-point-decr.target.gz', 1.0], ['breast/nipple-point-decr.target.gz', 1.0]]}
STYLE_CLIPS = {
  'm': {'walk': {'file': '035/35_03.bvh', 'kind': 'walk', 'period': [0.9, 1.4], 'blend': 0.2}, 'walk2': {'file': '035/35_01.bvh', 'kind': 'walk', 'period': [0.9, 1.4], 'blend': 0.2},
        'idle': {'file': '111/111_28.bvh', 'kind': 'idle', 'period': [3.0, 7.0], 'blend': 0.6}, 'talk': {'file': '018/18_08.bvh', 'kind': 'idle', 'period': [4.0, 8.0], 'blend': 0.6}, 'run': RUN},
  'f': {'walk': {'file': '035/35_03.bvh', 'kind': 'walk', 'period': [0.9, 1.4], 'blend': 0.2}, 'walk2': {'file': '035/35_01.bvh', 'kind': 'walk', 'period': [0.9, 1.4], 'blend': 0.2},
        'idle': {'file': '111/111_28.bvh', 'kind': 'idle', 'period': [3.0, 7.0], 'blend': 0.6}, 'talk': {'file': '018/18_08.bvh', 'kind': 'idle', 'period': [4.0, 8.0], 'blend': 0.6}, 'run': RUN},
  'o': {'walk': {'file': '035/35_03.bvh', 'kind': 'walk', 'period': [0.9, 1.4], 'blend': 0.2}, 'walk2': {'file': '035/35_01.bvh', 'kind': 'walk', 'period': [0.9, 1.4], 'blend': 0.2},
        'idle': {'file': '077/77_02.bvh', 'kind': 'idle', 'period': [3.0, 7.0], 'blend': 0.6}, 'talk': {'file': '018/18_08.bvh', 'kind': 'idle', 'period': [4.0, 8.0], 'blend': 0.6}, 'run': RUN},
}
# the whole body is kept; skin a garment covers sinks this far under the cloth (m), more at the joints that bend under it
UNDER_SHRINK = 0.010
UNDER_KEEP = 0.2  # skin deep under clothing is never seen: keep this fraction of its faces (asset size budget)
UNDER_SHRINK_BONE = {**{b: 0.012 for b in ('LeftArm', 'RightArm', 'LeftForeArm', 'RightForeArm', 'LeftShoulder', 'RightShoulder')},  # sleeves fit tight
                     **{b: 0.008 for b in ('LeftLeg', 'RightLeg')}, **{b: 0.03 for b in ('LeftFoot', 'RightFoot', 'LeftToeBase', 'RightToeBase')}}  # feet bend in stiff shoes
SHRINK_SCALE = 0.04  # metres at mask value 1.0 (8-bit: 0.16 mm steps)
# an open jacket's front over the belly: bent with the skin under it, and pulled in where it stands more than 3 cm off
# (build_human.py `snug`; closer, the shirt under it came out through the jacket). Without it amos's jacket stood 3.8 cm off the belly at idle and 4-5 cm walking (the inspector, PR #58).
SNUG = {'band': [0.5, 0.7], 'max_gap': 0.03, 'weights': 1.0, 'reach': 0.12, 'k': 4, 'band_ramp': 0.03}
CURL = {"LeftHandFinger1": [[0, 0, 1], 12], "RightHandFinger1": [[0, 0, 1], -12]}
def face(sex):
    return [{"file": f"eyebrows/{'eyebrow001' if sex == 'm' else 'eyebrow010'}/{'eyebrow001' if sex == 'm' else 'eyebrow010'}.mhclo", "name": "brows", "alpha": True},
            {"file": "eyelashes/eyelashes01/eyelashes01.mhclo", "name": "lashes", "alpha": True},
            {"file": "eyes/low-poly/low-poly.mhclo", "name": "eyes", "rough": 0.1, "spec": 0.8}]
def C(file, name, **k): return {"file": file, "name": name, **k}
CAST = {
  'mannequin': dict(t=[[M + 'universal-male-young-averagemuscle-averageweight.target.gz', 1], [M + 'caucasian-male-young.target.gz', 1]],
                    skin='skins/young_caucasian_male/young_caucasian_male.mhmat', sex='m', p=[]),
  'mannequin_f': dict(t=[[M + 'universal-female-young-averagemuscle-averageweight.target.gz', 1], [M + 'caucasian-female-young.target.gz', 1]],
                    skin='skins/young_caucasian_female/young_caucasian_female.mhmat', sex='f', p=[]),
  'walter': dict(t=[[M + 'universal-male-young-averagemuscle-averageweight.target.gz', 1], [M + 'caucasian-male-young.target.gz', 1]],
                 skin='skins/young_caucasian_male/young_caucasian_male.mhmat', sex='m',
                 p=[C('clothes/male_worksuit01/male_worksuit01.mhclo', 'suit', rough=0.85), C('clothes/fedora01/fedora01.mhclo', 'hat', hat=True, clip=0.015),
                    C('clothes/shoes02/shoes02.mhclo', 'shoes', rough=0.5), C('hair/short02/short02.mhclo', 'hair', alpha=True, under_hat=True)]),
  'banker': dict(t=[[M + 'universal-male-old-averagemuscle-maxweight.target.gz', 0.45], [M + 'universal-male-young-averagemuscle-maxweight.target.gz', 0.3],
                    [M + 'caucasian-male-old.target.gz', 0.5], [M + 'caucasian-male-young.target.gz', 0.5]],
                 skin='skins/middleage_caucasian_male/middleage_caucasian_male.mhmat', sex='m',
                 p=[C('clothes/male_elegantsuit01/male_elegantsuit01.mhclo', 'suit', rough=0.75), C('clothes/fedora_cocked/fedora_cocked.mhclo', 'hat', hat=True, clip=0.015),
                    C('clothes/shoes04/shoes04.mhclo', 'shoes', rough=0.3, spec=0.6), C('hair/short04/short04.mhclo', 'hair', alpha=True, under_hat=True)]),
  'clara': dict(t=[[M + 'universal-female-young-averagemuscle-averageweight.target.gz', 1], [M + 'caucasian-female-young.target.gz', 1]],
                skin='skins/young_caucasian_female/young_caucasian_female.mhmat', sex='f',
                p=[C('clothes/female_elegantsuit01/female_elegantsuit01.mhclo', 'suit', rough=0.8), C('clothes/shoes04/shoes04.mhclo', 'shoes', rough=0.35),
                   C('hair/bob02/bob02.mhclo', 'hair', alpha=True)]),
  'ruth': dict(t=[[M + 'universal-female-old-averagemuscle-averageweight.target.gz', 0.5], [M + 'universal-female-young-averagemuscle-maxweight.target.gz', 0.4],
                  [M + 'caucasian-female-old.target.gz', 0.5], [M + 'caucasian-female-young.target.gz', 0.5]],
               skin='skins/middleage_caucasian_female/middleage_caucasian_female.mhmat', sex='f',
               p=[C('clothes/female_elegantsuit01/female_elegantsuit01.mhclo', 'suit', rough=0.8), C('clothes/shoes01/shoes01.mhclo', 'shoes', rough=0.4),
                  C('hair/ponytail01/ponytail01.mhclo', 'hair', alpha=True)]),
  'amos': dict(t=[[M + 'universal-male-young-averagemuscle-averageweight.target.gz', 1], [M + 'african-male-young.target.gz', 1]],
               skin='skins/young_african_male/young_african_male.mhmat', sex='m',
               p=[C('clothes/male_casualsuit05/male_casualsuit05.mhclo', 'suit', rough=0.85, snug=SNUG), C('clothes/shoes03/shoes03.mhclo', 'shoes', rough=0.6),
                  C('clothes/fedora01/fedora01.mhclo', 'hat', hat=True, clip=0.015), C('hair/short01/short01.mhclo', 'hair', alpha=True, under_hat=True)]),
  'silas': dict(style='o', t=[[M + 'universal-male-old-averagemuscle-minweight.target.gz', 1], [M + 'caucasian-male-old.target.gz', 1]],
                skin='skins/old_caucasian_male/old_caucasian_male.mhmat', sex='m',
                p=[C('clothes/male_casualsuit03/male_casualsuit03.mhclo', 'suit', rough=0.85), C('clothes/shoes01/shoes01.mhclo', 'shoes', rough=0.45),
                   C('clothes/fedora_cocked/fedora_cocked.mhclo', 'hat', hat=True, clip=0.015), C('hair/short03/short03.mhclo', 'hair', alpha=True, under_hat=True)]),
}

PK = f"{S}/mh/packs/x"
def W(rel, name, **k): return {"file": f"{PK}/{rel}", "name": name, **k}
def body(sex, age, eth, weight='averageweight', muscle='averagemuscle', w2=None):
    # age: 'young' | 'old' | 'mid' (blend)
    t = []
    if age == 'mid':
        t += [[M + f'universal-{sex}-young-{muscle}-{weight}.target.gz', 0.5], [M + f'universal-{sex}-old-{muscle}-{weight}.target.gz', 0.5],
              [M + f'{eth}-{sex}-young.target.gz', 0.5], [M + f'{eth}-{sex}-old.target.gz', 0.5]]
    else:
        t += [[M + f'universal-{sex}-{age}-{muscle}-{weight}.target.gz', 1], [M + f'{eth}-{sex}-{age}.target.gz', 1]]
    return t
SK = {('male', 'young', 'caucasian'): 'young_caucasian_male', ('male', 'mid', 'caucasian'): 'middleage_caucasian_male', ('male', 'old', 'caucasian'): 'old_caucasian_male',
      ('male', 'young', 'african'): 'young_african_male', ('male', 'mid', 'asian'): 'middleage_asian_male', ('male', 'young', 'asian'): 'young_asian_male',
      ('female', 'young', 'caucasian'): 'young_caucasian_female', ('female', 'mid', 'caucasian'): 'middleage_caucasian_female', ('female', 'young', 'african'): 'young_african_female',
      ('female', 'young', 'asian'): 'young_asian_female', ('female', 'mid', 'african'): 'middleage_african_female', ('male', 'mid', 'african'): 'middleage_african_male'}
def person(sex, age, eth, clothes, weight='averageweight'):
    k = SK[(sex, age, eth)]
    return dict(t=body(sex, age, eth, weight), skin=f'skins/{k}/{k}.mhmat', sex=sex[0], p=clothes, style='o' if age == 'old' else sex[0])
HAT_NEWS = W('hats01/clothes/jujube_newsboy_cap/jujube_newsboy_cap.mhclo', 'hat', hat=True, clip=0.015)
HAT_CLOCHE = W('hats01/clothes/aethelraed_unraed_cloche_hat/aethelraed_unraed_cloche_hat.mhclo', 'hat', hat=True)
BOOT_M = W('shoes01/clothes/toigo_ankle_boots_male/toigo_ankle_boots_male.mhclo', 'shoes', rough=0.45)
BOOT_F = W('shoes01/clothes/toigo_ankle_boots_female/toigo_ankle_boots_female.mhclo', 'shoes', rough=0.45)
TBAR = W('shoes01/clothes/cortu_t-bar/cortu_t-bar.mhclo', 'shoes', rough=0.4)
FLATS = W('shoes01/clothes/toigo_flats/toigo_flats.mhclo', 'shoes', rough=0.45)
# two-piece outfits: `layer` says which garment is worn over which at the waist (higher = outer). A sweater hangs over
# the trousers; a tucked shirt goes inside them. build_human.py sinks the inner garment's band under the outer one,
# `layer_margin` m behind it (thick wool trousers under a loose knit need more than a thin shirt under trousers).
PANTS = W('pants01/clothes/toigo_wool_pants/toigo_wool_pants.mhclo', 'suit', rough=0.9, layer=1, layer_margin=0.01)
SWEATER = W('shirts01/clothes/toigo_fisherman_sweater/toigo_fisherman_sweater.mhclo', 'shirt', rough=0.95, layer=2)
TUCKED = W('shirts01/clothes/toigo_basic_tucked_t-shirt/toigo_basic_tucked_t-shirt.mhclo', 'shirt', rough=0.9, layer=0)
def HAIR(rel, **k): return W(rel, 'hair', alpha=True, **k)
# material= swaps in another colourway of the same hair family (same UV layout): toigo's bobs share one strand sheet in
# several colours, and elvs' braids share one braid sheet. Under the cloche the blunt bob was cut into loose flaps at the
# cheeks, while the curled-under bob tucks under the brim; the reverse braid bun's own texture is purple-streaked.
# cortu_short_messy_hair is not used: its back cards leave the scalp showing in streaks and loose ribbons stick out.
CAST.update({
  'clerk': person('male', 'young', 'caucasian', [W('suits01/clothes/toigo_male_suit_tie_and_jacket/toigo_male_suit_tie_and_jacket.mhclo', 'suit', rough=0.8), BOOT_M,
                    C('clothes/fedora01/fedora01.mhclo', 'hat', hat=True, clip=0.015), C('hair/short04/short04.mhclo', 'hair', alpha=True, under_hat=True)], 'minweight'),
  'dandy': person('male', 'young', 'asian', [W('suits01/clothes/toigo_suit_with_jacket_and_bowtie/toigo_suit_with_jacket_and_bowtie.mhclo', 'suit', rough=0.75), BOOT_M,
                    C('clothes/fedora_cocked/fedora_cocked.mhclo', 'hat', hat=True, clip=0.015), C('hair/short02/short02.mhclo', 'hair', alpha=True, under_hat=True)]),
  'broker': person('male', 'mid', 'caucasian', [W('suits01/clothes/toigo_male_double-breasted_suit/toigo_male_double-breasted_suit.mhclo', 'suit', rough=0.75), BOOT_M,
                    C('clothes/fedora01/fedora01.mhclo', 'hat', hat=True, clip=0.015), C('hair/short04/short04.mhclo', 'hair', alpha=True, under_hat=True)], 'maxweight'),
  'jake': person('male', 'young', 'african', [PANTS, TUCKED,
                    BOOT_M, HAT_NEWS, C('hair/short01/short01.mhclo', 'hair', alpha=True, under_hat=True)]),
  'gus': person('male', 'old', 'caucasian', [PANTS, SWEATER,
                    BOOT_M, HAT_NEWS, C('hair/short03/short03.mhclo', 'hair', alpha=True, under_hat=True)], 'maxweight'),
  'henry': person('male', 'mid', 'asian', [W('suits01/clothes/toigo_male_suit_3/toigo_male_suit_3.mhclo', 'suit', rough=0.8), BOOT_M, C('hair/short02/short02.mhclo', 'hair', alpha=True)]),
  'otis': person('male', 'mid', 'african', [PANTS, SWEATER,
                    BOOT_M, C('clothes/fedora01/fedora01.mhclo', 'hat', hat=True, clip=0.015), C('hair/short01/short01.mhclo', 'hair', alpha=True, under_hat=True)]),
  'daisy': person('female', 'young', 'caucasian', [W('dress01/clothes/aethelraed_flapper_dress/aethelraed_flapper_dress.mhclo', 'suit', rough=0.7), TBAR, HAT_CLOCHE,
                    HAIR('hair01/hair/toigo_curled_under_bob/toigo_curled_under_bob.mhclo', under_hat=True)], 'minweight'),
  'mae': person('female', 'mid', 'caucasian', [W('suits01/clothes/toigo_female_double-breasted_suit/toigo_female_double-breasted_suit.mhclo', 'suit', rough=0.85),
                    BOOT_F, HAIR('hair01/hair/rehmanpolanski_hair_bun_brown/rehmanpolanski_hair_bun_brown.mhclo')]),
  'hattie': person('female', 'young', 'african', [W('dress01/clothes/toigo_shift_dress/toigo_shift_dress.mhclo', 'suit', rough=0.85), TBAR, HAT_CLOCHE,
                    HAIR('hair01/hair/toigo_curled_under_bob/toigo_curled_under_bob.mhclo', under_hat=True, material='../toigo_inverted_bob_with_bangs/bob_inverted_bangs.mhmat')]),
  'lin': person('female', 'young', 'asian', [W('dress01/clothes/toigo_dress_with_tiered_skirt/toigo_dress_with_tiered_skirt.mhclo', 'suit', rough=0.85), FLATS,
                    HAIR('hair01/hair/elvs_reverse_french_braid_bun/elvs_reverse_french_braid_bun.mhclo', material='../elvs_double_mh_braid/double_mhbraid.mhmat')]),
  'edith': person('female', 'mid', 'caucasian', [W('suits01/clothes/toigo_female_suit/toigo_female_suit.mhclo', 'suit', rough=0.8), BOOT_F, HAT_CLOCHE,
                    HAIR('hair01/hair/toigo_curled_under_bob/toigo_curled_under_bob.mhclo', under_hat=True)], 'maxweight'),
})

def spec(name, c):
    return {"mpfb_data": f"{S}/mh/mpfb2/src/mpfb/data", "assets": f"{S}/mh/assets", "mocap": f"{S}/mocap/cmu-mocap/data",
            "out": f"{S}/ps4/build/{name}.glb", "skin": c['skin'], "proxies": c['p'] + face(c['sex']),
            "clips": STYLE_CLIPS[c.get('style', c['sex'])], "curl": CURL, "splay": 1.2, "knee_relax": 14.0, "knee_plane": 1.0, "ground_each_frame": True, "hat_clip": 0.04, "full_body": True, "under_shrink": UNDER_SHRINK, "under_shrink_bone": UNDER_SHRINK_BONE, "under_ramp": 3, "under_keep": UNDER_KEEP, "shrink_scale": SHRINK_SCALE, "under_margin": 0.008, "under_thick": 0.45, "closed": ["shoes"], "closed_keep": 3, "tex_max": int(os.environ.get("TEXMAX", "1024")), "damp": {"LHipJoint": 0.0, "RHipJoint": 0.0, "LeftShoulder": 0.0, "RightShoulder": 0.0, "LThumb": 0.3, "RThumb": 0.3},
            "follow": {"LeftHand": "LeftForeArm", "RightHand": "RightForeArm", "LeftFingerBase": "LeftForeArm", "RightFingerBase": "RightForeArm", "LeftHandFinger1": "LeftForeArm", "RightHandFinger1": "RightForeArm"},
            "targets": c['t'] + SHAPE + SEXSHAPE[c['sex']],
            "rest_arms": 70, "rest_clav": 4, "relax_sign": -1,
            "relax_hands": {"index": [14, 24, 14], "middle": [16, 26, 16], "ring": [20, 30, 16], "pinky": [24, 32, 16], "thumb": [0, 0, 0]},
            "relax_spread": {"index": 4, "ring": 4, "pinky": 8, "thumb": 18}}

# ---------------- the morph library: every target the character controls name (web/character/controls.js, through
# tools/street/controls_json.mjs), baked once on the canonical body into public/street/people/morphs.gltf. Composites
# are MakeHuman macro changes as plain deltas: [[weight, target], ...] (sexes averaged, so a slider reads the same on
# anyone; the base body keeps its own sex and age).
MD = 'macrodetails/'
def U(sex, age='young', mus='averagemuscle', wt='averageweight'): return f'{MD}universal-{sex}-{age}-{mus}-{wt}'
def both(f): return [[w * 0.5, t] for sx in ('male', 'female') for w, t in f(sx)]
COMPOSITE = {
  'macro/height-incr': both(lambda x: [[0.35, f'{MD}height/{x}-young-averagemuscle-averageweight-maxheight']]),
  'macro/height-decr': both(lambda x: [[0.35, f'{MD}height/{x}-young-averagemuscle-averageweight-minheight']]),
  'macro/weight-incr': both(lambda x: [[1, U(x, wt='maxweight')], [-1, U(x)]]),
  'macro/weight-decr': both(lambda x: [[1, U(x, wt='minweight')], [-1, U(x)]]),
  'macro/muscle-incr': both(lambda x: [[1, U(x, mus='maxmuscle')], [-1, U(x)]]),
  'macro/muscle-decr': both(lambda x: [[1, U(x, mus='minmuscle')], [-1, U(x)]]),
  'macro/age-incr': both(lambda x: [[1, U(x, 'old')], [-1, U(x)], [1, f'{MD}caucasian-{x}-old'], [-1, f'{MD}caucasian-{x}-young']]),
  'macro/age-decr': both(lambda x: [[1, U(x, 'child')], [-1, U(x)], [1, f'{MD}caucasian-{x}-child'], [-1, f'{MD}caucasian-{x}-young']]),
  'macro/gender-incr': [[1, U('female')], [-1, U('male')], [1, f'{MD}caucasian-female-young'], [-1, f'{MD}caucasian-male-young']],
  'macro/gender-decr': [[1, U('male')], [-1, U('female')], [1, f'{MD}caucasian-male-young'], [-1, f'{MD}caucasian-female-young']],
  'macro/proportions-incr': both(lambda x: [[1, f'{MD}proportions/{x}-young-averagemuscle-averageweight-idealproportions']]),
  'macro/proportions-decr': both(lambda x: [[1, f'{MD}proportions/{x}-young-averagemuscle-averageweight-uncommonproportions']]),
  'macro/bust-incr': [[1, 'breast/female-young-averagemuscle-averageweight-maxcup-averagefirmness']],
  'macro/bust-decr': [[1, 'breast/female-young-averagemuscle-averageweight-mincup-averagefirmness']],
  'macro/bust-firm-incr': [[1, 'breast/female-young-averagemuscle-averageweight-averagecup-maxfirmness']],
  'macro/bust-firm-decr': [[1, 'breast/female-young-averagemuscle-averageweight-averagecup-minfirmness']],
}
PACK_TARGETS = [f'{S}/mh/packs/x/animal01/targets', f'{S}/mh/packs/x/ears01/targets']
def morph_spec():
    t = json.loads(subprocess.run(['node', os.path.join(S, 'tools/street/controls_json.mjs')], capture_output=True, text=True, check=True).stdout)['targets']
    sp = spec('_morphs', CAST['mannequin'])
    sp.update(out=f"{S}/ps4/build/lib/_morphs.glb", proxies=[], clips={}, morph_lib={'out': f'{S}/ps4/build/lib', 'name': 'morphs', 'targets': t, 'composite': COMPOSITE, 'dirs': PACK_TARGETS, 'min_delta': 2e-3, 'alias_rel': 0.12})
    return sp

# ---------------- the wardrobe: garments, hair, brows and horns fitted once to the canonical body, each with its MakeHuman
# fit (map.bin) and its shrink mask over the base mesh (base.bin), so the designer can put any of them on anyone
# (web/character/build.js refits them through the base mesh). One closet file per slot, loaded only when that slot's
# choices are used. Mesh names are '<slot>__<id>'; `label` is what the designer shows.
SYS = lambda kind, n, **k: {"file": f"{kind}/{n}/{n}.mhclo", **k}
PKH = lambda rel, **k: {"file": f"{PK}/{rel}", **k}
CLOSET = {
  'closet_hair': [SYS('hair', n, label=l) for n, l in [('short01', 'Cropped'), ('short02', 'Short side part'), ('short03', 'Short swept'), ('short04', 'Short neat'),
      ('bob01', 'Bob'), ('bob02', 'Bob with fringe'), ('ponytail01', 'Ponytail'), ('braid01', 'Braid'), ('long01', 'Long'), ('afro01', 'Afro')]]
    + [PKH(f'hair01/hair/{n}/{n}.mhclo', label=l) for n, l in [('toigo_curled_under_bob', 'Curled bob'), ('toigo_blunt_bob_with_bangs', 'Blunt bob, bangs'),
      ('rehmanpolanski_hair_bun_brown', 'Bun'), ('elvs_reverse_french_braid_bun', 'Braided bun'), ('culturalibre_hair_02', 'Swept back'), ('o4saken_long01', 'Very long'),
      ('littleright_bobcut_hair', 'Bob cut'), ('cortu_shaggy_green_hair', 'Shaggy (green)')]],
  'closet_brows': [SYS('eyebrows', f'eyebrow{i:03d}', label=f'Brows {i}') for i in range(1, 13)],
  'closet_hat': [SYS('clothes', 'fedora01', label='Fedora', clip=0.015), SYS('clothes', 'fedora_cocked', label='Cocked fedora', clip=0.015)]
    + [PKH(f'hats01/clothes/{n}/{n}.mhclo', label=l) for n, l in [('jujube_newsboy_cap', 'Newsboy cap'), ('aethelraed_unraed_cloche_hat', 'Cloche'), ('grinsegold_uncle_joshis_hat', 'Country hat')]]
    + [PKH(f'hats02/clothes/{n}/{n}.mhclo', label=l) for n, l in [('culturalibre_warrior_helmet', 'Warrior helmet')]],
  'closet_horns': [PKH(f'bodyparts01/clothes/{n}/{n}.mhclo', label=l) for n, l in [('culturalibre_faun_horns', 'Faun horns'), ('culturalibre_minotaur_horns', 'Bull horns'),
      ('freezychan_lucoa_quetzalcoatl_horns', 'Swept horns'), ('jaldmic_houndoom_horns', 'Ram horns')]],
  'closet_suit': [SYS('clothes', n, label=l) for n, l in [('male_worksuit01', 'Work suit'), ('male_elegantsuit01', 'Three-piece suit'), ('male_casualsuit01', 'Casual suit 1'),
      ('male_casualsuit03', 'Casual suit 3'), ('male_casualsuit05', 'Open jacket'), ('female_elegantsuit01', 'Skirt suit'), ('female_casualsuit01', 'Casual dress')]]
    + [PKH(f'suits01/clothes/{n}/{n}.mhclo', label=l) for n, l in [('toigo_male_suit_tie_and_jacket', 'Suit and tie'), ('toigo_male_double-breasted_suit', 'Double-breasted'),
      ('toigo_suit_with_jacket_and_bowtie', 'Bow tie'), ('toigo_female_suit', 'Ladies suit'), ('toigo_female_double-breasted_suit', 'Ladies double-breasted')]]
    + [PKH(f'dress01/clothes/{n}/{n}.mhclo', label=l) for n, l in [('aethelraed_flapper_dress', 'Flapper dress'), ('toigo_shift_dress', 'Shift dress'),
      ('toigo_dress_with_tiered_skirt', 'Tiered dress'), ('toigo_halter_dress_midi', 'Halter dress'), ('mindfront_kimono', 'Kimono')]]
    + [PKH(f'suits02/clothes/{n}/{n}.mhclo', label=l) for n, l in [('donitz_monk_robe', 'Monk robe'), ('thegreatengineer_galactic_warrior_uniform', 'Star uniform')]]
    + [PKH('pants01/clothes/toigo_wool_pants/toigo_wool_pants.mhclo', label='Wool trousers')],
  'closet_shirt': [PKH(f'shirts01/clothes/{n}/{n}.mhclo', label=l) for n, l in [('toigo_fisherman_sweater', 'Fisherman sweater'), ('toigo_basic_tucked_t-shirt', 'Tucked shirt'),
      ('namuhekam_male_polo_shirt', 'Polo shirt')]],
  'closet_shoes': [SYS('clothes', n, label=l) for n, l in [('shoes01', 'Oxfords'), ('shoes02', 'Work shoes'), ('shoes03', 'Brogues'), ('shoes04', 'Patent shoes')]]
    + [PKH(f'shoes01/clothes/{n}/{n}.mhclo', label=l) for n, l in [('toigo_ankle_boots_male', 'Ankle boots'), ('toigo_ankle_boots_female', 'Ladies boots'), ('cortu_t-bar', 'T-bar shoes'),
      ('toigo_flats', 'Flats'), ('culturalibre_hero_boots_1', 'Tall boots')]],
}
def closet_spec(n):
    slot = n[len('closet_'):]
    sp = spec(n, CAST['mannequin'])
    items = []
    for it in CLOSET[n]:
        mid = os.path.splitext(os.path.basename(it['file']))[0].replace('-', '_').lower()
        items.append({**{k: v for k, v in it.items() if k != 'label'}, 'name': f'{slot}__{mid}', 'label': it['label'], 'alpha': slot in ('hair', 'brows'), 'rough': 0.85 if slot in ('suit', 'shirt') else 0.6})
    sp.update(proxies=items, clips={}, closet=True, closed=[], cover_names=f'^({slot})__' if slot in ('suit', 'shirt', 'shoes', 'hat') else '^$')
    return sp

def run(p):
    r = subprocess.run([f"{S}/blv/bin/python", '-I', os.path.join(os.path.dirname(__file__), 'build_human.py'), '--', p], capture_output=True, text=True)
    return r, [l for l in (r.stdout + r.stderr).splitlines() if l.startswith(('clip', 'wrote', 'snug', 'morph library', 'Traceback', '  File', 'ValueError', 'KeyError', 'Assertion', 'TypeError', 'IndexError', 'FileNotFound', 'NameError'))]

if __name__ == '__main__':
    names = sys.argv[1:] or [n for n in CAST if not n.startswith('mannequin')]
    for n in names:
        p = f"{S}/ps4/build/spec_{n}.json"; os.makedirs(os.path.dirname(p), exist_ok=True)
        json.dump(morph_spec() if n == '_morphs' else closet_spec(n) if n.startswith('closet_') else spec(n, CAST[n]), open(p, 'w'), indent=1)
        r, tail = run(p)
        print(n, r.returncode, *tail[-6:], sep='\n  ')
    # the wardrobe's index: slot -> [{ id, file, mesh, label }] (packed to people/closet.json by pack_people.mjs --lib)
    if any(n.startswith('closet_') for n in names):
        idx = {}
        for n in CLOSET:
            for it in closet_spec(n)['proxies']: idx.setdefault(n[len('closet_'):], []).append({'id': it['name'].split('__', 1)[1], 'file': n, 'mesh': it['name'], 'label': it['label']})
        json.dump({'slots': idx}, open(f"{S}/ps4/build/lib/closet.json", 'w'), indent=1)
