// The 1924 kit: Boomtown 1924's content for the engine, as plain data plus small builder functions.
// It imports nothing from src/: layouts get the engine's toolkit as an argument. Register it with useKit(kit1924)
// (the engine starts empty: a game that wants this content registers it).
import { vehicles } from './vehicles.js';
import { interiors } from './interiors.js';
import { furnitureVerbs } from './verbs.js';
import { colors } from './colors.js';
import { schema } from './schema.js';
import { presets } from './presets.js';

export const kit1924 = {
  name: '1924',
  vehicles,
  interiors,
  furnitureVerbs,
  colors,
  schema,
  presets,
};
export default kit1924;
