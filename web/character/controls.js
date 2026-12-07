// World Builder's character controls: the engine's default set (vendor/3d_engine/character_controls.js) plus the few
// this game adds. Every slider, swatch and choice the designer shows comes from here; tools/street/controls_json.mjs
// hands the morph targets to the Python morph-library build, so the two never drift.
import { CHARACTER_CONTROLS } from '../../vendor/3d_engine/character_controls.js';

/** Controls this game adds to the engine's set. */
export const WB_EXTRA = [
  { id: 'skin_mix', group: 'skin', label: 'Skin colour strength', kind: 'param', min: 0, max: 1, default: 0, help: 'How much of the chosen colour replaces the skin texture\'s own.' },
];
/** Engine controls this game doesn't offer yet: the morph library has no ancestry face blends, and the townsfolk draw
 *  no hairline, beard or skin-detail layers (the engine draws those for its own figures, in face_render.js). */
export const WB_SKIP = ['face_african', 'face_asian', 'face_european', 'hairline', 'hair_fade', 'beard', 'beard_length',
  'beard_density', 'stubble', 'blemishes', 'scars', 'under_eye', 'hair_grey'];
const ENGINE = CHARACTER_CONTROLS.filter((c) => !WB_SKIP.includes(c.id));
export const WB_CONTROLS = [...ENGINE.slice(0, ENGINE.findIndex((c) => c.id === 'skin_hue')), ...WB_EXTRA, ...ENGINE.slice(ENGINE.findIndex((c) => c.id === 'skin_hue'))];
