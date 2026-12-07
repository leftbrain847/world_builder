// The character controls: every slider, swatch and choice a character designer shows, as plain data.
//
// A control is { id, group, label, kind, ... }:
//   kind 'morph': a body/face shape. `pos` and `neg` name morph targets (arrays: one slider can drive both sides of the
//                 face). Influence = max(0, v) on pos and max(0, -v) on neg, so a slider from -3 to 3 pushes three
//                 times past the target's own extreme each way (non-human at the ends). One-sided targets have no neg.
//   kind 'bone':  a skeleton proportion. `bones` scale about their own joint: mode 'length' (along the bone), 'girth'
//                 (across it), 'size' (uniform, children included). The value is a factor; 1 is as built.
//   kind 'param': a number the game reads itself (hair length, garment fit). Nothing generic applies it.
//   kind 'color': a colour for a material slot (`slot`), as #rrggbb.
//   kind 'choice': a preset id from the game's content (a hair style, a garment); `slot` says what for.
//
// Target names are MakeHuman's (CC0) relative target paths without '.target.gz', plus a few composites a game's build
// makes from them ('macro/...', see world_builder tools/street/morph_lib.py). A game that ships a different morph set
// passes its own list to the functions in characters.js; CHARACTER_CONTROLS is the default.
export const CHARACTER = {
  /** Slider range for two-sided shapes, and for one-sided ones (a head shape, cat ears). Past 1 is beyond human. */
  morphRange: [-3, 3],
  oneSidedRange: [0, 3],
  /** Bone factors: 1 is as built. */
  boneRange: [0.25, 3],
  sizeRange: [0.3, 3],
  /** Slider step. */
  step: 0.01,
  /** The tabs, in order, with plain labels. A control's group is one of these ids. */
  groups: [
    ['body', 'Body'], ['head', 'Head'], ['face', 'Face'], ['eyes', 'Eyes'], ['nose', 'Nose'], ['mouth', 'Mouth'],
    ['ears', 'Ears'], ['hair', 'Hair'], ['skin', 'Skin'], ['clothes', 'Clothes'], ['colours', 'Colours'],
  ],
  /** Tabs whose controls are on the face: a designer can zoom the camera in for these. */
  faceGroups: ['head', 'face', 'eyes', 'nose', 'mouth', 'ears', 'hair'],
  /** Randomise: at wildness 0 values stay within `tame` of the default (a fraction of the human range, ±1); at 1 they
   * can reach the slider's ends. Colours drift `hueTame` of a turn at 0 and anywhere at 1. */
  random: { tame: 0.45, hueTame: 0.04 },
};

const R2 = () => CHARACTER.morphRange, R1 = () => CHARACTER.oneSidedRange;
const side = (t) => (t.includes('{s}') ? ['l', 'r'].map((s) => t.replace('{s}', s)) : [t]);
const list = (x) => (x == null ? [] : (Array.isArray(x) ? x : [x]).flatMap(side));
/** A two-sided shape: pos and neg target names ('{s}' expands to the l- and r- sides). */
const m = (id, group, label, pos, neg, o = {}) => ({ id, group, label, kind: 'morph', pos: list(pos), neg: list(neg), min: o.min ?? R2()[0], max: o.max ?? R2()[1], default: 0, ...o });
/** A one-sided shape (no opposite target): 0 is none. */
const m1 = (id, group, label, pos, o = {}) => ({ id, group, label, kind: 'morph', pos: list(pos), neg: [], min: R1()[0], max: R1()[1], default: 0, ...o });
/** incr/decr pair under one stem: 'nose/nose-scale-vert' -> pos ...-incr, neg ...-decr (or other suffixes). */
const pair = (id, group, label, stem, [up, down] = ['incr', 'decr'], o = {}) => m(id, group, label, `${stem}-${up}`, `${stem}-${down}`, o);
const bone = (id, group, label, bones, mode, o = {}) => {
  const [lo, hi] = mode === 'size' ? CHARACTER.sizeRange : CHARACTER.boneRange;
  return { id, group, label, kind: 'bone', bones, mode, min: o.min ?? lo, max: o.max ?? hi, default: 1, ...o };
};
const param = (id, group, label, min, max, def, o = {}) => ({ id, group, label, kind: 'param', min, max, default: def, ...o });
const color = (id, group, label, slot, def, o = {}) => ({ id, group, label, kind: 'color', slot, default: def, ...o });
const choice = (id, group, label, slot, def, o = {}) => ({ id, group, label, kind: 'choice', slot, default: def, ...o });

const LR = (b) => [`Left${b}`, `Right${b}`];

export const CHARACTER_CONTROLS = [
  // ---- body: the whole figure
  pair('height', 'body', 'Height', 'macro/height'),
  pair('weight', 'body', 'Weight', 'macro/weight'),
  pair('muscle', 'body', 'Muscle', 'macro/muscle'),
  pair('age', 'body', 'Age', 'macro/age', ['incr', 'decr'], { help: 'Left: younger proportions; right: older.' }),
  pair('gender', 'body', 'Masculine to feminine', 'macro/gender', ['incr', 'decr']),
  pair('proportions', 'body', 'Proportions', 'macro/proportions', ['incr', 'decr'], { help: 'Left: ordinary; right: idealised.' }),
  pair('shoulders', 'body', 'Shoulder width', 'torso/measure-shoulder-dist'),
  pair('chest', 'body', 'Chest', 'torso/measure-bust-circ'),
  pair('front_chest', 'body', 'Chest depth', 'torso/measure-frontchest-dist'),
  pair('pecs', 'body', 'Chest muscle', 'torso/torso-muscle-pectoral'),
  pair('back_muscle', 'body', 'Back muscle', 'torso/torso-muscle-dorsi'),
  pair('vshape', 'body', 'V-shape', 'torso/torso-vshape'),
  pair('bust', 'body', 'Bust', 'macro/bust'),
  pair('bust_firm', 'body', 'Bust firmness', 'macro/bust-firm'),
  pair('bust_height', 'body', 'Bust height', 'breast/breast-trans', ['up', 'down']),
  pair('bust_apart', 'body', 'Bust spacing', 'breast/breast-dist'),
  pair('underbust', 'body', 'Ribcage', 'torso/measure-underbust-circ'),
  pair('waist', 'body', 'Waist', 'torso/measure-waist-circ'),
  pair('belly', 'body', 'Belly', 'stomach/stomach-pregnant'),
  pair('belly_tone', 'body', 'Belly tone', 'stomach/stomach-tone'),
  pair('torso_width', 'body', 'Torso width', 'torso/torso-scale-horiz'),
  pair('torso_depth', 'body', 'Torso depth', 'torso/torso-scale-depth'),
  pair('torso_height', 'body', 'Torso height', 'torso/torso-scale-vert'),
  pair('back_length', 'body', 'Back length', 'torso/measure-napetowaist-dist'),
  pair('waist_to_hip', 'body', 'Waist to hip', 'torso/measure-waisttohip-dist'),
  pair('hips', 'body', 'Hips', 'torso/measure-hips-circ'),
  pair('hip_width', 'body', 'Hip width', 'hip/hip-scale-horiz'),
  pair('hip_depth', 'body', 'Hip depth', 'hip/hip-scale-depth'),
  pair('buttocks', 'body', 'Buttocks', 'buttocks/buttocks-volume'),
  pair('neck_length', 'body', 'Neck length', 'neck/measure-neck-height'),
  pair('neck_girth', 'body', 'Neck thickness', 'neck/measure-neck-circ'),
  pair('double_chin', 'body', 'Double chin', 'neck/neck-double'),
  pair('upperarm_length', 'body', 'Upper arm length', 'arms/measure-upperarm-length'),
  pair('forearm_length', 'body', 'Forearm length', 'arms/measure-lowerarm-length'),
  pair('upperarm_girth', 'body', 'Upper arm size', 'arms/measure-upperarm-circ'),
  pair('upperarm_muscle', 'body', 'Biceps', 'arms/{s}-upperarm-muscle'),
  pair('upperarm_fat', 'body', 'Upper arm softness', 'arms/{s}-upperarm-fat'),
  pair('shoulder_muscle', 'body', 'Shoulder muscle', 'arms/{s}-upperarm-shoulder-muscle'),
  pair('forearm_muscle', 'body', 'Forearm muscle', 'arms/{s}-lowerarm-muscle'),
  pair('forearm_fat', 'body', 'Forearm softness', 'arms/{s}-lowerarm-fat'),
  pair('wrist', 'body', 'Wrists', 'hands/measure-wrist-circ'),
  pair('hand_size', 'body', 'Hand size', 'hands/{s}-hand-scale'),
  pair('finger_length', 'body', 'Finger length', 'hands/{s}-hand-fingers-length'),
  pair('finger_girth', 'body', 'Finger thickness', 'hands/{s}-hand-fingers-diameter'),
  pair('finger_spread', 'body', 'Finger spacing', 'hands/{s}-hand-fingers-distance'),
  pair('thigh_length', 'body', 'Thigh length', 'legs/measure-upperleg-height'),
  pair('shin_length', 'body', 'Shin length', 'legs/measure-lowerleg-height'),
  pair('thighs', 'body', 'Thighs', 'legs/measure-thigh-circ'),
  pair('thigh_muscle', 'body', 'Thigh muscle', 'legs/{s}-upperleg-muscle'),
  pair('thigh_fat', 'body', 'Thigh softness', 'legs/{s}-upperleg-fat'),
  pair('knees', 'body', 'Knees', 'legs/measure-knee-circ'),
  pair('calves', 'body', 'Calves', 'legs/measure-calf-circ'),
  pair('calf_muscle', 'body', 'Calf muscle', 'legs/{s}-lowerleg-muscle'),
  pair('calf_fat', 'body', 'Calf softness', 'legs/{s}-lowerleg-fat'),
  pair('bow_legs', 'body', 'Knock-kneed to bow-legged', 'legs/{s}-leg-valgus'),
  pair('ankles', 'body', 'Ankles', 'feet/measure-ankle-circ'),
  pair('foot_size', 'body', 'Foot size', 'feet/{s}-foot-scale'),
  pair('foot_width', 'body', 'Foot width', 'feet/{s}-foot-scale-horiz'),
  // the skeleton: proportions past what any shape can do (non-uniform, so a head can be huge on a tiny body)
  bone('b_head', 'body', 'Head size (bone)', ['Head'], 'size'),
  bone('b_neck', 'body', 'Neck stretch (bone)', ['Neck', 'Neck1'], 'length'),
  bone('b_torso', 'body', 'Torso stretch (bone)', ['LowerBack', 'Spine', 'Spine1'], 'length'),
  bone('b_torso_girth', 'body', 'Torso girth (bone)', ['LowerBack', 'Spine', 'Spine1'], 'girth'),
  bone('b_clavicle', 'body', 'Shoulder span (bone)', LR('Shoulder'), 'length'),
  bone('b_upperarm', 'body', 'Upper arm stretch (bone)', LR('Arm'), 'length'),
  bone('b_forearm', 'body', 'Forearm stretch (bone)', LR('ForeArm'), 'length'),
  bone('b_arm_girth', 'body', 'Arm girth (bone)', [...LR('Arm'), ...LR('ForeArm')], 'girth'),
  bone('b_hand', 'body', 'Hand size (bone)', LR('Hand'), 'size'),
  bone('b_fingers', 'body', 'Finger stretch (bone)', [...LR('FingerBase'), ...LR('HandFinger1')], 'length'),
  bone('b_hip_span', 'body', 'Hip span (bone)', ['LHipJoint', 'RHipJoint'], 'length'),
  bone('b_thigh', 'body', 'Thigh stretch (bone)', LR('UpLeg'), 'length'),
  bone('b_shin', 'body', 'Shin stretch (bone)', LR('Leg'), 'length'),
  bone('b_leg_girth', 'body', 'Leg girth (bone)', [...LR('UpLeg'), ...LR('Leg')], 'girth'),
  bone('b_foot', 'body', 'Foot size (bone)', LR('Foot'), 'size'),

  // ---- head: the skull
  pair('head_width', 'head', 'Head width', 'head/head-scale-horiz'),
  pair('head_height', 'head', 'Head height', 'head/head-scale-vert'),
  pair('head_depth', 'head', 'Head depth', 'head/head-scale-depth'),
  pair('head_back', 'head', 'Back of the head', 'head/head-back-scale-depth'),
  pair('head_fat', 'head', 'Head fullness', 'head/head-fat'),
  pair('head_age', 'head', 'Head age', 'head/head-age'),
  pair('head_angle', 'head', 'Head tilt', 'head/head-angle', ['out', 'in']),
  pair('head_forward', 'head', 'Head forward', 'head/head-trans', ['forward', 'backward']),
  m1('head_round', 'head', 'Round head', 'head/head-round'),
  m1('head_square', 'head', 'Square head', 'head/head-square'),
  m1('head_oval', 'head', 'Oval head', 'head/head-oval'),
  m1('head_triangle', 'head', 'Triangular head', 'head/head-triangular'),
  m1('head_inv_triangle', 'head', 'Heart-shaped head', 'head/head-invertedtriangular'),
  m1('head_diamond', 'head', 'Diamond head', 'head/head-diamond'),
  m1('head_rect', 'head', 'Long head', 'head/head-rectangular'),
  pair('forehead_height', 'head', 'Forehead height', 'forehead/forehead-scale-vert'),
  pair('forehead_slope', 'head', 'Forehead forward', 'forehead/forehead-trans', ['forward', 'backward']),
  pair('forehead_bulge', 'head', 'Forehead bulge', 'forehead/forehead-nubian'),
  pair('temples', 'head', 'Temples', 'forehead/forehead-temple'),

  // ---- face: brows, cheeks, jaw, chin
  pair('brow_ridge', 'face', 'Brow ridge', 'eyebrows/eyebrows-trans', ['forward', 'backward']),
  pair('brow_height', 'face', 'Brow height', 'eyebrows/eyebrows-trans', ['up', 'down']),
  pair('brow_angle', 'face', 'Brow angle', 'eyebrows/eyebrows-angle', ['up', 'down']),
  pair('cheekbones', 'face', 'Cheekbones', 'cheek/{s}-cheek-bones'),
  pair('cheek_fullness', 'face', 'Cheek fullness', 'cheek/{s}-cheek-volume'),
  pair('cheek_hollow', 'face', 'Inner cheeks', 'cheek/{s}-cheek-inner'),
  pair('cheek_height', 'face', 'Cheek height', 'cheek/{s}-cheek-trans', ['up', 'down']),
  pair('jaw_width', 'face', 'Jaw width', 'chin/chin-bones'),
  pair('jaw_drop', 'face', 'Jaw length', 'chin/chin-jaw-drop'),
  pair('chin_width', 'face', 'Chin width', 'chin/chin-width'),
  pair('chin_length', 'face', 'Chin length', 'chin/chin-height'),
  pair('chin_prominence', 'face', 'Chin forward', 'chin/chin-prominent'),
  pair('underbite', 'face', 'Underbite', 'chin/chin-prognathism'),
  pair('chin_cleft', 'face', 'Chin cleft', 'chin/chin-cleft'),
  m1('chin_pointed', 'face', 'Pointed chin', 'chin/chin-triangle'),
  m1('faun', 'face', 'Faun face', 'animal/culturalibre_faun_face', { max: 1.5 }),
  m1('donkey', 'face', 'Donkey head', 'animal/jaldmic_donkey_head', { max: 1.5 }),
  m1('equine', 'face', 'Equine head', 'animal/jaldmic_equinus_headv2', { max: 1.5 }),
  // ancestry face blends: the head's share of MakeHuman's three ethnic macro targets (CC0), moved from the base body's
  // equal mix toward one of them (a build composite, masked to the head; src/faces.js draws them per population)
  m1('face_african', 'face', 'Face blend: African', 'macro/face-african', { max: 1.5, help: "MakeHuman's African face target, head only." }),
  m1('face_asian', 'face', 'Face blend: Asian', 'macro/face-asian', { max: 1.5, help: "MakeHuman's Asian face target, head only." }),
  m1('face_european', 'face', 'Face blend: European', 'macro/face-caucasian', { max: 1.5, help: "MakeHuman's Caucasian face target, head only." }),
  m('asym_jaw', 'face', 'Jaw lopsided', 'asym/asym-jaw-1-l', 'asym/asym-jaw-1-r'),
  m('asym_cheek', 'face', 'Cheeks lopsided', 'asym/asym-cheek-1-l', 'asym/asym-cheek-1-r'),

  // ---- eyes
  pair('eye_size', 'eyes', 'Eye size', 'eyes/{s}-eye-scale'),
  pair('eye_spacing', 'eyes', 'Eye spacing', 'eyes/{s}-eye-trans', ['out', 'in']),
  pair('eye_height', 'eyes', 'Eye height', 'eyes/{s}-eye-trans', ['up', 'down']),
  pair('eye_tilt', 'eyes', 'Eye tilt', 'eyes/{s}-eye-eyefold-angle', ['up', 'down']),
  pair('eye_depth', 'eyes', 'Eye depth', 'eyes/{s}-eye-push1', ['in', 'out']),
  pair('eye_open', 'eyes', 'Eye openness', 'eyes/{s}-eye-height1'),
  pair('eye_open_mid', 'eyes', 'Eye openness (middle)', 'eyes/{s}-eye-height2'),
  pair('eye_open_lower', 'eyes', 'Lower lid', 'eyes/{s}-eye-height3'),
  pair('eyelid_fold', 'eyes', 'Eyelid fold', 'eyes/{s}-eye-eyefold', ['up', 'down']),
  pair('eyelid_curve', 'eyes', 'Eyelid curve', 'eyes/{s}-eye-eyefold', ['convex', 'concave']),
  pair('eye_corner_out', 'eyes', 'Outer corners', 'eyes/{s}-eye-corner1', ['up', 'down']),
  pair('eye_corner_in', 'eyes', 'Inner corners', 'eyes/{s}-eye-corner2', ['up', 'down']),
  pair('epicanthus', 'eyes', 'Inner fold', 'eyes/{s}-eye-epicanthus', ['in', 'out']),
  pair('eye_bags', 'eyes', 'Bags under the eyes', 'eyes/{s}-eye-bag'),
  m('asym_eyes', 'eyes', 'Eyes lopsided', 'asym/asym-eye-1-l', 'asym/asym-eye-1-r'),

  // ---- nose
  pair('nose_length', 'nose', 'Nose length', 'nose/nose-scale-vert'),
  pair('nose_width', 'nose', 'Nose width', 'nose/nose-scale-horiz'),
  pair('nose_depth', 'nose', 'Nose depth', 'nose/nose-scale-depth'),
  pair('nose_height', 'nose', 'Nose height', 'nose/nose-trans', ['up', 'down']),
  pair('nose_forward', 'nose', 'Nose forward', 'nose/nose-trans', ['forward', 'backward']),
  pair('nose_bridge', 'nose', 'Bridge width', 'nose/nose-width1'),
  pair('nose_mid', 'nose', 'Middle width', 'nose/nose-width2'),
  pair('nose_base', 'nose', 'Base width', 'nose/nose-width3'),
  pair('nose_hump', 'nose', 'Hump', 'nose/nose-hump'),
  pair('nose_greek', 'nose', 'Straight profile', 'nose/nose-greek'),
  pair('nose_curve', 'nose', 'Curve', 'nose/nose-curve', ['convex', 'concave']),
  pair('nose_tip', 'nose', 'Tip up or down', 'nose/nose-point', ['up', 'down']),
  pair('nose_tip_width', 'nose', 'Tip width', 'nose/nose-point-width'),
  pair('nostrils', 'nose', 'Nostril width', 'nose/nose-nostrils-width'),
  pair('nostril_angle', 'nose', 'Nostril angle', 'nose/nose-nostrils-angle', ['up', 'down']),
  pair('nose_flare', 'nose', 'Flare', 'nose/nose-flaring'),
  pair('septum', 'nose', 'Septum angle', 'nose/nose-septumangle'),
  pair('nose_volume', 'nose', 'Fullness', 'nose/nose-volume'),
  pair('nose_base_height', 'nose', 'Base height', 'nose/nose-base', ['up', 'down']),
  m1('pig_nose', 'nose', 'Pig snout', 'animal/elvs_piggy_nose1', { max: 1.5 }),
  m('asym_nose', 'nose', 'Nose crooked', 'asym/asym-nose-1-l', 'asym/asym-nose-1-r'),

  // ---- mouth
  pair('mouth_width', 'mouth', 'Mouth width', 'mouth/mouth-scale-horiz'),
  pair('mouth_height', 'mouth', 'Mouth height', 'mouth/mouth-scale-vert'),
  pair('mouth_depth', 'mouth', 'Mouth depth', 'mouth/mouth-scale-depth'),
  pair('mouth_up', 'mouth', 'Mouth position', 'mouth/mouth-trans', ['up', 'down']),
  pair('mouth_forward', 'mouth', 'Mouth forward', 'mouth/mouth-trans', ['forward', 'backward']),
  pair('upper_lip', 'mouth', 'Upper lip fullness', 'mouth/mouth-upperlip-volume'),
  pair('lower_lip', 'mouth', 'Lower lip fullness', 'mouth/mouth-lowerlip-volume'),
  pair('upper_lip_height', 'mouth', 'Upper lip height', 'mouth/mouth-upperlip-height'),
  pair('lower_lip_height', 'mouth', 'Lower lip height', 'mouth/mouth-lowerlip-height'),
  pair('upper_lip_width', 'mouth', 'Upper lip width', 'mouth/mouth-upperlip-width'),
  pair('lower_lip_width', 'mouth', 'Lower lip width', 'mouth/mouth-lowerlip-width'),
  pair('mouth_corners', 'mouth', 'Corners up or down', 'mouth/mouth-angles', ['up', 'down']),
  pair('cupids_bow', 'mouth', "Cupid's bow", 'mouth/mouth-cupidsbow'),
  pair('philtrum', 'mouth', 'Groove above the lip', 'mouth/mouth-philtrum-volume'),
  pair('dimples', 'mouth', 'Dimples', 'mouth/mouth-dimples', ['in', 'out']),
  pair('laugh_lines', 'mouth', 'Laugh lines', 'mouth/mouth-laugh-lines', ['in', 'out']),
  pair('lip_middle', 'mouth', 'Lip centre', 'mouth/mouth-upperlip-middle', ['up', 'down']),
  m('asym_mouth', 'mouth', 'Mouth lopsided', 'asym/asym-mouth-1-l', 'asym/asym-mouth-1-r'),

  // ---- ears
  pair('ear_size', 'ears', 'Ear size', 'ears/{s}-ear-scale'),
  pair('ear_height_scale', 'ears', 'Ear length', 'ears/{s}-ear-scale-vert'),
  pair('ear_depth', 'ears', 'Ear depth', 'ears/{s}-ear-scale-depth'),
  pair('ear_out', 'ears', 'Sticking out', 'ears/{s}-ear-flap'),
  pair('ear_angle', 'ears', 'Ear angle', 'ears/{s}-ear-rot', ['backward', 'forward']),
  pair('ear_lobe', 'ears', 'Lobes', 'ears/{s}-ear-lobe'),
  pair('ear_wing', 'ears', 'Rim', 'ears/{s}-ear-wing'),
  pair('ear_up', 'ears', 'Ear position', 'ears/{s}-ear-trans', ['up', 'down']),
  pair('ear_back', 'ears', 'Ears forward', 'ears/{s}-ear-trans', ['forward', 'backward']),
  m1('ear_pointed', 'ears', 'Pointed', 'ears/{s}-ear-shape-pointed'),
  m1('ear_elf', 'ears', 'Elf tips', 'synth/ear-elf'),
  m1('ear_round', 'ears', 'Round', 'ears/{s}-ear-shape-round'),
  m1('ear_square', 'ears', 'Square', 'ears/{s}-ear-shape-square'),
  m1('ear_triangle', 'ears', 'Triangular', 'ears/{s}-ear-shape-triangle'),
  m1('cat_ears', 'ears', 'Cat ears', 'animal/titleknown_catgirl_ears', { max: 1.5 }),
  m1('flap_ears', 'ears', 'Floppy ears', 'ears/elvs_flap_ears_1', { max: 2 }),
  m('asym_ears', 'ears', 'Ears lopsided', 'asym/asym-ear-1-l', 'asym/asym-ear-1-r'),

  // ---- hair: a preset, then warps (the game applies them to the hair mesh) and brows
  choice('hair', 'hair', 'Hair style', 'hair', 'keep'),
  param('hair_length', 'hair', 'Hair length', 0.2, 3, 1),
  param('hair_volume', 'hair', 'Volume', -0.03, 0.12, 0, { step: 0.001, unit: 'm' }),
  param('hair_curl', 'hair', 'Curl', 0, 1, 0),
  param('hair_wave', 'hair', 'Wave', 0, 1, 0),
  param('hair_part', 'hair', 'Parting', -1, 1, 0),
  param('hair_lift', 'hair', 'Height', -0.04, 0.1, 0, { step: 0.001, unit: 'm' }),
  param('hair_fringe', 'hair', 'Fringe length', 0.2, 3, 1),
  param('hairline', 'hair', 'Receding hairline', 0, 1, 0),
  param('hair_fade', 'hair', 'Faded sides', 0, 1, 0, { help: 'Clippered short at the sides and back, blended up.' }),
  choice('beard', 'hair', 'Facial hair', 'beard', 'keep'),
  param('beard_length', 'hair', 'Beard length', 0, 1, 0.3),
  param('beard_density', 'hair', 'Beard density', 0, 1, 1),
  param('stubble', 'hair', 'Stubble', 0, 1, 0, { help: 'Shadow of shaved hair where a beard grows.' }),
  choice('brows', 'hair', 'Eyebrow style', 'brows', 'keep'),
  param('brow_thick', 'hair', 'Eyebrow thickness', 0.2, 4, 1),
  param('brow_arch', 'hair', 'Eyebrow arch', -1, 2, 0),
  param('brow_length', 'hair', 'Eyebrow length', 0.4, 2, 1),
  choice('horns', 'hair', 'Horns', 'horns', 'none'),
  param('horn_size', 'hair', 'Horn size', 0.2, 3, 1),
  param('tail', 'hair', 'Tail length', 0, 1.6, 0, { step: 0.01, unit: 'm' }),
  param('tail_curl', 'hair', 'Tail curl', -1, 1, 0.3),

  // ---- skin: tone and markings (colours tab has the rest)
  color('skin', 'skin', 'Skin colour', 'skin', '#c68e65'),
  param('skin_hue', 'skin', 'Skin hue shift', -0.5, 0.5, 0, { help: 'Turn the tone round the colour wheel: green, blue, anything.' }),
  param('skin_sat', 'skin', 'Skin saturation', 0, 2.5, 1),
  param('skin_light', 'skin', 'Skin lightness', 0.2, 2, 1),
  param('freckles', 'skin', 'Freckles', 0, 1, 0),
  param('age_spots', 'skin', 'Age spots', 0, 1, 0),
  param('blemishes', 'skin', 'Blemishes', 0, 1, 0, { help: 'Small marks, moles and uneven tone.' }),
  param('scars', 'skin', 'Scars', 0, 1, 0, { help: 'How many small scars the face has (placed by the seed).' }),
  param('under_eye', 'skin', 'Under-eye shadow', 0, 1, 0),
  param('blush', 'skin', 'Blush', 0, 1, 0),
  param('makeup_eyes', 'skin', 'Eye makeup', 0, 1, 0),
  param('skin_shine', 'skin', 'Shine', 0, 1, 0.5),

  // ---- clothes: what is worn in each slot, its fit and length, colours and pattern
  ...['suit', 'shirt', 'hat', 'shoes'].flatMap((s) => [
    choice(`${s}`, 'clothes', { suit: 'Outfit', shirt: 'Top', hat: 'Hat', shoes: 'Shoes' }[s], s, 'keep'),
    param(`${s}_fit`, 'clothes', `${{ suit: 'Outfit', shirt: 'Top', hat: 'Hat', shoes: 'Shoes' }[s]} fit`, -1, 1, 0, { help: 'Left: tighter; right: looser.' }),
    ...(s === 'suit' || s === 'shirt' ? [param(`${s}_hem`, 'clothes', `${s === 'suit' ? 'Outfit' : 'Top'} hem length`, 0.6, 1.4, 1), param(`${s}_sleeve`, 'clothes', `${s === 'suit' ? 'Outfit' : 'Top'} sleeve length`, 0.5, 1.2, 1)] : []),
    color(`${s}_color`, 'colours', `${{ suit: 'Outfit', shirt: 'Top', hat: 'Hat', shoes: 'Shoes' }[s]} colour`, s, '#ffffff'),
    color(`${s}_color2`, 'colours', `${{ suit: 'Outfit', shirt: 'Top', hat: 'Hat', shoes: 'Shoes' }[s]} second colour`, `${s}2`, '#ffffff'),
    choice(`${s}_pattern`, 'colours', `${{ suit: 'Outfit', shirt: 'Top', hat: 'Hat', shoes: 'Shoes' }[s]} pattern`, `${s}_pattern`, 'plain', { options: ['plain', 'stripes', 'pinstripe', 'checks', 'plaid', 'dots'] }),
    param(`${s}_pattern_scale`, 'colours', 'Pattern size', 0.2, 4, 1),
    param(`${s}_pattern_turn`, 'colours', 'Pattern angle', -90, 90, 0, { step: 1, unit: '°' }),
  ]),

  // ---- colours: everything else that has one
  color('hair_color', 'colours', 'Hair colour', 'hair', '#ffffff', { help: 'White keeps the style\'s own colour.' }),
  color('hair_tip', 'colours', 'Hair tips', 'hair_tip', '#ffffff'),
  param('hair_tip_mix', 'colours', 'Tip blend', 0, 1, 0),
  param('hair_grey', 'colours', 'Grey hairs', 0, 1, 0),
  color('brow_color', 'colours', 'Eyebrow colour', 'brows', '#ffffff'),
  color('iris', 'colours', 'Eye colour', 'iris', '#ffffff'),
  color('sclera', 'colours', 'Whites of the eyes', 'sclera', '#ffffff'),
  param('iris_size', 'colours', 'Iris size', 0.5, 2.2, 1),
  color('lips', 'colours', 'Lip colour', 'lips', '#ffffff'),
  param('lips_mix', 'colours', 'Lip colour strength', 0, 1, 0),
  color('nails', 'colours', 'Nail colour', 'nails', '#ffffff'),
  param('nails_mix', 'colours', 'Nail colour strength', 0, 1, 0),
  color('blush_color', 'colours', 'Blush colour', 'blush', '#d0646a'),
  color('makeup_color', 'colours', 'Eye makeup colour', 'makeup', '#3a2a40'),
  color('horn_color', 'colours', 'Horn colour', 'horns', '#d9cdb4'),
  color('tail_color', 'colours', 'Tail colour', 'tail', '#5a3d2b'),
];

/** The control set's group ids in tab order, each with its controls. */
export function controlGroups(controls = CHARACTER_CONTROLS) {
  return CHARACTER.groups.map(([id, label]) => ({ id, label, controls: controls.filter((c) => c.group === id) })).filter((g) => g.controls.length);
}
/** Every morph target the controls name (what a game's morph build must bake). */
export function controlTargets(controls = CHARACTER_CONTROLS) {
  return [...new Set(controls.flatMap((c) => (c.kind === 'morph' ? [...c.pos, ...c.neg] : [])))];
}
/** Counts by kind and by group, for reports and tests. */
export function controlCounts(controls = CHARACTER_CONTROLS) {
  const by = (k) => controls.reduce((o, c) => ((o[c[k]] = (o[c[k]] || 0) + 1), o), {});
  return { total: controls.length, kind: by('kind'), group: by('group') };
}
