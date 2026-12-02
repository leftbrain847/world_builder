// The engine's default content: the one place it is chosen. content.js applies this kit once at load, so code written
// before kits (vehicle kind 'car', the 'church' interior, pew verbs, colour tokens like 'oxblood') keeps working.
// A game that wants a clean core imports core.js instead of index.js, or calls clearContent() and then useKit(its own).
// This is the only file under src/ allowed to name an era (tests/kits.test.mjs checks).
export { kit1924 as DEFAULT_KIT } from './kits/1924/index.js';
