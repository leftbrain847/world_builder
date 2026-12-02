// The character controls' morph targets as JSON, for the Python morph-library build (cast.py runs this): the vendored
// engine's control list is the one source of truth for which MakeHuman targets the library bakes.
// node tools/street/controls_json.mjs  ->  {"targets": [...]}
import { controlTargets } from '../../vendor/3d_engine/index.js';
import { WB_CONTROLS } from '../../web/character/controls.js';
process.stdout.write(JSON.stringify({ targets: controlTargets(WB_CONTROLS) }));
