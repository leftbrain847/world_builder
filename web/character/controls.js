// World Builder's character controls: the engine's default set (vendor/3d_engine/character_controls.js) plus the few
// this game adds. Every slider, swatch and choice the designer shows comes from here; tools/street/controls_json.mjs
// hands the morph targets to the Python morph-library build, so the two never drift.
import { CHARACTER_CONTROLS } from '../../vendor/3d_engine/character_controls.js';

/** Controls this game adds to the engine's set. */
export const WB_EXTRA = [
  { id: 'skin_mix', group: 'skin', label: 'Skin colour strength', kind: 'param', min: 0, max: 1, default: 0, help: 'How much of the chosen colour replaces the skin texture\'s own.' },
];
export const WB_CONTROLS = [...CHARACTER_CONTROLS.slice(0, CHARACTER_CONTROLS.findIndex((c) => c.id === 'skin_hue')), ...WB_EXTRA, ...CHARACTER_CONTROLS.slice(CHARACTER_CONTROLS.findIndex((c) => c.id === 'skin_hue'))];
