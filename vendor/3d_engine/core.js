// The engine with no content: everything index.js exports, with every registry emptied (no vehicle kinds, interior
// kinds, furniture verbs, colour tokens, palettes, schema patches or presets). Import this instead of index.js, then
// register your own content:
//   import { useKit, makeVehicle } from './vendor/3d_engine/core.js';
//   useKit(myKit);
// The registries are shared, so import core.js before anything registers content, and don't mix it with index.js
// in one page (whichever loads last wins). useDefaultKit() puts the default kit back.
import { clearContent } from './content.js';

export * from './index.js';
clearContent();
