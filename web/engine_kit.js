// The 3D engine starts with no content (3d_engine 0.30.0): this registers the 1924 kit, once. Every module that reads
// the engine's vehicle kinds, interiors or verbs imports this first, so the kit is there before that module runs
// (town_traffic.js reads VEHICLES.kinds at load).
import { useKit } from '../vendor/3d_engine/content.js';
import { kit1924 } from '../vendor/3d_engine/kits/1924/index.js';

useKit(kit1924);
