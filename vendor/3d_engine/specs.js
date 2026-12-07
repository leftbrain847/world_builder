/**
 * Specs: the design format. Everything in the engine is generated from a description; a spec is that description,
 * saved as plain JSON. A designer edits a spec and previews it with the same generator the game uses. Saving writes
 * the spec, never a mesh, so a game can keep player designs inside its world save.
 *
 *   { kind: 'building' | 'town' | 'character' | 'outfit' | 'field', id, version, name, ...fields }
 *
 *   const spec = withDefaults({ kind: 'building', id: 'corner_shop', floors: 3 });
 *   const { ok, errors } = validate(spec);      // errors: [{ path: 'facade.bays', message: 'plain words' }]
 *   const old = migrate(savedSpec);              // bring an older save up to the current version
 *
 * Each kind has a schema (SCHEMAS[kind]): groups of fields, each a plain object
 *   { path: 'roof.pitch', type, label, default, min?, max?, step?, unit?, options?, max_length?, pattern?, help? }
 * with type one of number, int, enum, bool, color, text. The studio builds its form from these, so a new field shows
 * up in the designer as soon as it is in the schema. No three.js here: a server can validate player saves with it.
 *
 * Colours are a token from COLOR_TOKENS (registered by a kit, like 'brick_red') or a hex code ('#6e1f1f').
 *
 * Content (colour tokens, the interior kinds and variants on offer, and per-field patches such as a kit's own
 * defaults or choices) comes from content.js: registerColorTokens / patchSchema / useKit. SCHEMAS shows the result,
 * rebuilt on every registry change; the core's own defaults are plain hex so a clean core still validates.
 *
 * Phases: 'building' (phase 1) and 'town' (phase 2) are complete. 'character' (3) and 'outfit' (4) are stubs: their
 * main fields are here so saves can start, and they validate, but no generator reads them yet.
 */
// town_plan.js imports this module back (a cycle): neither module reads the other's bindings at load time, only
// inside functions, so either can be imported first.
import { checkTown } from './town_plan.js';
import { checkFieldSpec } from './field_plan.js';
import { checkStadiumSpec } from './stadium_plan.js';
import { CONTENT, onContentChange, registerColorTokens, patchSchema } from './content.js';
import { CHARACTER, CHARACTER_CONTROLS } from './character_controls.js';

export { registerColorTokens, patchSchema };

/** Named colours a spec can use instead of hex (from the kits; live). The studio shows them as swatches. */
export const COLOR_TOKENS = CONTENT.colors;

/** Numbers the building checks and the building generator share (buildings.js reads these; one source of truth). */
export const BUILDING_LIMITS = {
  wall_t: 0.25, // m wall thickness
  door_h: 2.35, // m door leaf height
  bay_pad: 0.3, // m of wall a door or window keeps from its bay edges
  storefront_min_ground: 3.4, // m: display windows plus a sign band need this much ground floor
  // narrowest bay each window style fits in (m)
  min_bay: { sash: 1.3, arched: 1.4, paired: 1.9, tall: 1.3, industrial: 1.6 },
};


/** Choices for the town's list items (town_plan.js and the studio read these; one source of truth). */
export const TOWN_OPTIONS = {
  road_surfaces: ['dirt', 'cobble', 'brick'],
  walk_surfaces: ['plank', 'concrete', 'brick'],
  uses: ['building', 'park', 'market', 'plaza', 'yard', 'water'],
  open_uses: ['park', 'market', 'plaza', 'yard', 'water'],
  walkable_uses: ['park', 'market', 'plaza', 'yard'], // open uses people can cross (water isn't)
  facings: ['south', 'east', 'north', 'west'], // the way a building's front looks: south = +z, east = +x
  road_width: { min: 1, max: 4 }, // cells, polyline roads
  setback: { min: 0, max: 12 }, // m from the lot's front edge to the building's front wall
  max_tags: 12,
};

// --- field helpers -------------------------------------------------------------------------------------------------
const num = (path, label, min, max, step, def, unit = '', extra = {}) => ({ path, type: 'number', label, min, max, step, default: def, unit, ...extra });
const int = (path, label, min, max, def, extra = {}) => ({ path, type: 'int', label, min, max, step: 1, default: def, ...extra });
const pick = (path, label, options, def, extra = {}) => ({ path, type: 'enum', label, options, default: def, ...extra });
const flag = (path, label, def, extra = {}) => ({ path, type: 'bool', label, default: def, ...extra });
const color = (path, label, def, extra = {}) => ({ path, type: 'color', label, default: def, ...extra });
const text = (path, label, def, max_length, extra = {}) => ({ path, type: 'text', label, default: def, max_length, ...extra });

/** The garment slots an outfit has (character_controls.js names its controls after them). */
export const OUTFIT_SLOTS = ['suit', 'shirt', 'hat', 'shoes'];
/** Schema groups from character controls: values.<id> numbers, colors.<id> colours, choices.<id> ids or options. */
function controlFields(controls) {
  return CHARACTER.groups.map(([id, label]) => ({ id, label, fields: controls.filter((c) => c.group === id).map((c) => {
    const extra = { control: c.kind, ...(c.help ? { help: c.help } : {}), ...(c.slot ? { slot: c.slot } : {}) };
    if (c.kind === 'color') return color(`colors.${c.id}`, c.label, c.default, extra);
    if (c.kind === 'choice') return c.options ? pick(`choices.${c.id}`, c.label, c.options, c.default, extra) : text(`choices.${c.id}`, c.label, c.default, 64, { ...ID, ...extra });
    return num(`values.${c.id}`, c.label, c.min, c.max, c.step || CHARACTER.step, c.default, c.unit || '', extra);
  }) })).filter((g) => g.fields.length);
}
/** Character 1 -> 2: the stub's body fields become controls where they map, and stay in extra.character_v1. */
function characterV1toV2(s) {
  const { body, outfit, ...rest } = s, b = body || {}, values = {}, colors = {};
  if (typeof b.height === 'number') values.height = Math.max(-3, Math.min(3, Math.round(((b.height - 1.72) / 0.12) * 100) / 100));
  if (b.build) values.weight = { slight: -0.6, average: 0, sturdy: 0.4, heavy: 1 }[b.build] ?? 0;
  if (typeof b.skin === 'string') colors.skin = b.skin;
  if (typeof b.hair_color === 'string') colors.hair_color = b.hair_color;
  return { ...rest, values: { ...(rest.values || {}), ...values }, colors: { ...(rest.colors || {}), ...colors }, extra: { ...(rest.extra || {}), ...(body || outfit ? { character_v1: { body, outfit } } : {}) } };
}
const ID = { pattern: '^[a-z0-9_]+$', pattern_hint: 'can only use lowercase letters, digits and underscores (like corner_shop).' };
const about = (kindLabel) => ({
  id: 'about', label: 'About',
  fields: [
    text('id', 'Id', `new_${kindLabel}`, 48, ID),
    text('name', 'Name', `New ${kindLabel}`, 64),
    int('seed', 'Seed', 0, 999999, 1, { help: 'Same seed, same details (curtains, small variations).' }),
    text('notes', 'Notes', '', 400),
  ],
});

/**
 * The schemas. version: the current format version for the kind; bump it with a MIGRATIONS entry.
 * phase / status: when the kind's generator lands ('ready' has one; 'stub' has fields only).
 */
export const SCHEMAS = {
  building: {
    kind: 'building', label: 'Building', version: 1, phase: 1, status: 'ready',
    groups: [
      about('building'),
      {
        id: 'shape', label: 'Shape',
        fields: [
          num('footprint.w', 'Width (front)', 4, 30, 0.5, 8, 'm'),
          num('footprint.d', 'Depth', 4, 40, 0.5, 12, 'm'),
          int('floors', 'Floors', 1, 8, 2),
          num('ground_height', 'Ground floor height', 2.8, 8, 0.1, 4, 'm'),
          num('floor_height', 'Upper floor height', 2.6, 5, 0.1, 3.2, 'm'),
        ],
      },
      {
        id: 'walls', label: 'Walls',
        fields: [
          pick('wall', 'Wall material', ['brick', 'stone', 'clapboard', 'stucco'], 'brick'),
          color('trim', 'Trim colour', '#efe6cf'),
        ],
      },
      {
        id: 'roof', label: 'Roof',
        fields: [
          pick('roof.shape', 'Roof shape', ['flat', 'gable', 'hip'], 'flat', { option_labels: { flat: 'Flat with parapet', gable: 'Gable', hip: 'Hip' } }),
          num('roof.pitch', 'Pitch', 10, 60, 1, 30, '°', { help: 'Gable and hip only.' }),
          pick('roof.ridge', 'Ridge runs', ['across', 'along'], 'across', { option_labels: { across: 'Across the front', along: 'Front to back (gable faces the street)' } }),
          num('roof.parapet', 'Parapet height', 0, 2, 0.05, 0.6, 'm', { help: 'Flat roofs only.' }),
          num('roof.overhang', 'Eave overhang', 0, 1, 0.05, 0.3, 'm', { help: 'Gable and hip only.' }),
          color('roof.color', 'Roof colour', '#5a6670'),
        ],
      },
      {
        id: 'facade', label: 'Facade',
        fields: [
          int('facade.bays', 'Bays across the front', 1, 12, 3),
          int('facade.side_bays', 'Window bays on each side', 0, 12, 0, { help: '0 = blank side walls (row buildings).' }),
          flag('facade.back_windows', 'Windows on the back', false),
          pick('facade.window_style', 'Window style', ['sash', 'arched', 'paired', 'tall', 'industrial'], 'sash'),
          flag('facade.storefront', 'Storefront on the ground floor', true),
          pick('facade.cornice', 'Cornice', ['none', 'simple', 'bracketed'], 'simple'),
        ],
      },
      {
        id: 'door', label: 'Door',
        fields: [
          pick('facade.door_side', 'Door side', ['front', 'left', 'right', 'back'], 'front'),
          int('facade.door_bay', 'Door bay', 1, 12, 2, { help: 'Counted from the left as you face that side.' }),
          num('facade.door_width', 'Door width', 0.9, 2.6, 0.05, 1.1, 'm'),
        ],
      },
      {
        id: 'awning', label: 'Awning',
        fields: [
          flag('facade.awning.on', 'Awning', true),
          color('facade.awning.color', 'Awning colour', '#2f4f3a'),
          color('facade.awning.stripe', 'Stripe colour', '#efe6cf', { help: 'Same as the awning colour for a plain awning.' }),
          num('facade.awning.depth', 'Awning depth', 0.6, 2.5, 0.05, 1.4, 'm'),
        ],
      },
      {
        id: 'sign', label: 'Sign',
        fields: [
          text('facade.sign.text', 'Sign text', '', 32, { help: 'Empty = no sign board.' }),
          color('facade.sign.color', 'Letter colour', '#c9a23a'),
          color('facade.sign.board', 'Board colour', '#1b1a19'),
        ],
      },
      {
        id: 'inside', label: 'Inside',
        fields: [
          // choices filled from the registered interior kinds and their variants (syncSchemas)
          pick('interior.kind', 'Interior', ['none'], 'none', { help: 'The room kit from interiors.js behind the door.' }),
          pick('interior.variant', 'Variant', ['none'], 'none', { help: 'Only for interior kinds that have variants.' }),
        ],
      },
    ],
  },

  // Phase 2: a town is a grid of cells: road and sidewalk cells, lots (rects of cells) holding a building or an open
  // use, and places (named lots the game maps to its sim places). The lists (roads, sidewalks, lots, places,
  // buildings) are described in TOWN_LISTS; their checks are in town_plan.js (checkTown).
  town: {
    kind: 'town', label: 'Town', version: 2, phase: 2, status: 'ready',
    groups: [
      about('town'),
      {
        id: 'grid', label: 'Grid',
        fields: [
          num('grid.cell', 'Cell size', 2, 8, 0.5, 3, 'm', { help: 'Every road, sidewalk and lot snaps to this grid.' }),
          int('grid.w', 'Width', 4, 64, 24, { unit: 'cells', help: 'Cells east to west.' }),
          int('grid.h', 'Height', 4, 64, 16, { unit: 'cells', help: 'Cells north to south.' }),
        ],
      },
      {
        id: 'streets', label: 'Streets',
        fields: [
          pick('street.surface', 'New road surface', ['dirt', 'cobble', 'brick'], 'dirt'),
          pick('street.walk_surface', 'New sidewalk surface', ['plank', 'concrete', 'brick'], 'plank'),
          num('street.curb', 'Curb height', 0, 0.3, 0.01, 0.15, 'm', { help: 'Sidewalks and lots sit this far above the road.' }),
          pick('street.ground', 'Bare ground', ['grass', 'dirt', 'sand'], 'grass'),
        ],
      },
    ],
    // list fields: { item fields } (documentation, the studio and town_plan.js read these)
    lists: {
      roads: { default: [], label: 'Roads', item: '{ id, surface, cells: [[x, z], ...] } (a cell run) or { id, surface, width, points: [[x, z], ...] } (a polyline in cells, width in cells)' },
      sidewalks: { default: [], label: 'Sidewalks', item: '{ id, surface, cells: [[x, z], ...] }' },
      lots: { default: [], label: 'Lots', item: '{ id, x, z, w, d (cells), use, building: <id in buildings or the library> | { inline building spec }, facing, setback (m) }' },
      places: { default: [], label: 'Places', item: '{ id, name, lot: <lot id>, tags: [words] }' },
      buildings: { default: {}, label: 'Buildings', item: '{ <id>: building spec } that lots refer to by id' },
    },
  },

  // Phase 3: a character is a base model plus every control in character_controls.js (values, colours, choices).
  character: {
    kind: 'character', label: 'Character', version: 2, phase: 3, status: 'ready',
    groups: [
      about('character'),
      { id: 'base', label: 'Base', fields: [text('base', 'Built on', 'any', 48, { ...ID, help: 'The model the shapes are applied to (a game\'s own id).' })] },
      ...controlFields(CHARACTER_CONTROLS),
    ],
  },

  // Phase 4: an outfit is the clothing part of a character: a garment per slot, its fit, length, colours and pattern.
  outfit: {
    kind: 'outfit', label: 'Outfit', version: 2, phase: 4, status: 'ready',
    groups: [about('outfit'), ...controlFields(CHARACTER_CONTROLS.filter((c) => OUTFIT_SLOTS.some((k) => c.id === k || c.id.startsWith(`${k}_`))))],
  },

  // A sports field: size in field units (yd or m), the markings a style draws (plain in the core; a sport's kit adds
  // its own), numbers, end zones, team areas, a logo slot and the turf. field_plan.js plans it, fields.js builds it.
  field: {
    kind: 'field', label: 'Field', version: 1, phase: 5, status: 'ready',
    groups: [
      about('field'),
      {
        id: 'size', label: 'Size',
        fields: [
          pick('size.unit', 'Units', ['yd', 'm'], 'yd', { option_labels: { yd: 'Yards', m: 'Metres' }, help: 'Every length on this field is in these units.' }),
          num('size.length', 'Length (goal line to goal line)', 10, 200, 0.5, 100),
          num('size.width', 'Width (sideline to sideline)', 10, 120, 0.01, 53.33),
          num('size.end_zone', 'End zone depth', 0, 30, 0.5, 10, '', { help: '0 = none (the goal line is the end line).' }),
          num('size.surround', 'Turf beyond the sidelines', 0, 40, 0.5, 12, '', { help: 'Room for the team areas and the sideline crowd of players.' }),
          num('size.surround_ends', 'Turf beyond the end lines', 0, 40, 0.5, 8),
        ],
      },
      {
        id: 'lines', label: 'Lines',
        fields: [
          pick('markings.style', 'Marking style', ['plain'], 'plain', { help: 'Which sport\'s lines to paint (kits add styles).' }),
          color('lines.color', 'Line colour', '#f4f4ef'),
          num('lines.width', 'Line width', 0.02, 1, 0.001, 0.111, '', { help: '4 inches is 0.111 yd.' }),
          num('lines.boundary', 'Boundary band', 0, 6, 0.01, 2, '', { help: 'The solid border outside the sidelines and end lines.' }),
          num('lines.every', 'A line every', 0, 50, 0.5, 5, '', { help: '0 = no lines between the goal lines.' }),
          flag('lines.ticks', 'Ticks every unit', true, { help: 'Short marks along the sidelines and the hash rows.' }),
          num('lines.tick_length', 'Tick length', 0.1, 3, 0.01, 0.667),
          num('lines.conversion', 'Try line', 0, 20, 0.5, 2, '', { help: 'A short mark this far out from each goal line (0 = none).' }),
          num('hashes.width', 'Between the hash rows', 0, 60, 0.01, 6.17, '', { help: 'Pro 6.17 yd, college 13.33 yd, high school 17.78 yd; 0 = none.' }),
          num('hashes.length', 'Hash mark length', 0.1, 3, 0.01, 0.667),
        ],
      },
      {
        id: 'numbers', label: 'Numbers',
        fields: [
          flag('numbers.on', 'Numbers', true),
          num('numbers.every', 'A number every', 1, 50, 1, 10),
          num('numbers.height', 'Height', 0.5, 6, 0.05, 2),
          num('numbers.inset', 'Centre in from the sideline', 0.5, 30, 0.05, 10),
          flag('numbers.arrows', 'Arrows to the nearer goal', true),
          color('numbers.color', 'Number colour', '#f4f4ef'),
          pick('numbers.font', 'Lettering', ['block', 'serif', 'sans'], 'block'),
        ],
      },
      {
        id: 'end_zones', label: 'End zones',
        fields: [
          flag('end_zone.fill', 'Painted', true),
          color('end_zone.color_a', 'End zone A colour', '#1d3b6e'),
          color('end_zone.color_b', 'End zone B colour', '#8a1c1c'),
          text('end_zone.text_a', 'End zone A text', '', 16, { help: 'Empty = none.' }),
          text('end_zone.text_b', 'End zone B text', '', 16),
          color('end_zone.text_color', 'Letter colour', '#f4f4ef'),
          num('end_zone.text_height', 'Letter height', 1, 20, 0.5, 4),
        ],
      },
      {
        id: 'team_areas', label: 'Team areas',
        fields: [
          flag('team_area.on', 'Team areas', true),
          num('team_area.from', 'From the line', 0, 100, 1, 32, '', { help: 'Each box runs from this line to the same line on the other half.' }),
          num('team_area.depth', 'Depth', 1, 30, 0.5, 6),
          num('team_area.gap', 'Gap from the boundary', 0, 10, 0.5, 0),
          color('team_area.color', 'Line colour', '#f2c230'),
        ],
      },
      {
        id: 'logo', label: 'Logo',
        fields: [
          flag('logo.on', 'Midfield logo', true, { help: 'The game supplies the picture (field.setLogo).' }),
          num('logo.size', 'Size', 1, 60, 0.5, 10),
          pick('logo.turn', 'Turned', ['0', '90', '180', '270'], '0', { option_labels: { 0: 'Reads from side A', 90: 'Reads from end B', 180: 'Reads from side B', 270: 'Reads from end A' } }),
        ],
      },
      {
        id: 'turf', label: 'Turf',
        fields: [
          pick('turf.kind', 'Surface', ['grass', 'artificial'], 'grass', { option_labels: { grass: 'Natural grass', artificial: 'Artificial turf' } }),
          pick('turf.pattern', 'Mowing pattern', ['stripes', 'checker', 'none'], 'stripes'),
          num('turf.stripe_every', 'Stripe width', 0.5, 50, 0.5, 5),
          num('turf.strength', 'Pattern strength', 0, 1, 0.05, 0.5),
          color('turf.color', 'Grass colour', '#3c6b2b'),
          num('turf.wear', 'Wear', 0, 1, 0.05, 0.15, '', { help: 'Worn patches between the hashes (natural grass).' }),
        ],
      },
    ],
  },

  // A stadium: a bowl of stands round a field (stadium_plan.js sizes it to the field plan), the crowd, lights, roof,
  // video boards, benches, goals and the time of day. Metres throughout. stadiums.js builds it.
  stadium: {
    kind: 'stadium', label: 'Stadium', version: 1, phase: 5, status: 'ready',
    groups: [
      about('stadium'),
      { id: 'field', label: 'Field', fields: [text('field', 'Field design', '', 48, { pattern: '^[a-z0-9_]*$', pattern_hint: 'can only use lowercase letters, digits and underscores.', help: 'The id of the field spec the stands go round (the game passes it in).' })] },
      {
        id: 'bowl', label: 'Stands',
        fields: [
          pick('bowl.shape', 'Shape', ['bowl', 'u_shape', 'sides'], 'bowl', { option_labels: { bowl: 'Closed bowl', u_shape: 'U-shape (open at end B)', sides: 'Sideline stands only' } }),
          int('bowl.tiers', 'Tiers', 1, 3, 2),
          int('bowl.rows', 'Rows per tier', 4, 40, 24),
          num('bowl.row_depth', 'Row depth', 0.7, 1.2, 0.01, 0.85, 'm'),
          num('bowl.rake', 'Rake (lowest tier)', 12, 40, 0.5, 24, '°'),
          num('bowl.rake_step', 'Steeper per tier', 0, 10, 0.5, 5, '°'),
          num('bowl.setback', 'Setback from the turf', 0, 30, 0.5, 3, 'm'),
          num('bowl.corner', 'Corner radius', 0, 60, 0.5, 18, 'm'),
          num('bowl.tier_gap', 'Upper tier set back', -15, 20, 0.5, -4, 'm', { help: 'Negative: the upper tier hangs over the one below.' }),
          num('bowl.suite_height', 'Suite level height', 0, 12, 0.5, 4.5, 'm'),
          num('bowl.seat_width', 'Seat width', 0.45, 0.6, 0.01, 0.5, 'm'),
          color('bowl.color', 'Concrete', '#8e9094'),
          color('bowl.seats', 'Seats', '#24324f'),
          color('bowl.ribbon', 'Ribbon boards', '#14305e', { help: 'The lit band along each upper tier\'s face.' }),
        ],
      },
      {
        id: 'crowd', label: 'Crowd',
        fields: [
          num('crowd.fill', 'Seats filled', 0, 1, 0.01, 0.92),
          num('crowd.home', 'Home fans', 0, 1, 0.01, 0.8),
          color('crowd.home_color', 'Home colour', '#14305e'),
          color('crowd.away_color', 'Away colour', '#8c1d24'),
          num('crowd.colors', 'Wearing team colours', 0, 1, 0.01, 0.6),
          num('crowd.motion', 'Idle motion', 0, 1, 0.05, 0.5),
        ],
      },
      {
        id: 'lights', label: 'Lights and roof',
        fields: [
          pick('lights.kind', 'Floodlights', ['ring', 'towers', 'none'], 'ring', { option_labels: { ring: 'Ring on the rim', towers: 'Towers', none: 'None' } }),
          int('lights.towers', 'Towers', 2, 8, 4, { help: 'Towers: how many. Ring: a quarter of the lamps.' }),
          num('lights.height', 'Tower height', 20, 100, 1, 50, 'm'),
          flag('roof.on', 'Roof canopy', false),
          num('roof.depth', 'Canopy depth', 4, 60, 0.5, 22, 'm'),
          color('roof.color', 'Roof colour', '#d8dadd'),
        ],
      },
      {
        id: 'boards', label: 'Boards, benches, goals',
        fields: [
          pick('board.ends', 'Video boards', ['both', 'a', 'b', 'none'], 'both', { option_labels: { both: 'Both ends', a: 'End A', b: 'End B', none: 'None' } }),
          num('board.width', 'Board width', 6, 80, 0.5, 36, 'm'),
          num('board.height', 'Board height', 3, 30, 0.5, 12, 'm'),
          flag('benches.on', 'Sideline benches', true),
          num('benches.length', 'Bench length', 4, 60, 0.5, 28, 'm'),
          pick('goals.kind', 'Goals', ['none', 'posts', 'net'], 'none', { option_labels: { none: 'None', posts: 'Posts (H uprights)', net: 'Net frame' } }),
          num('goals.width', 'Goal width', 1, 12, 0.01, 5.64, 'm'),
          num('goals.crossbar', 'Crossbar height', 0.5, 6, 0.01, 3.05, 'm'),
          num('goals.upright', 'Uprights above the bar', 0, 15, 0.01, 10.67, 'm', { help: 'Posts only.' }),
          num('goals.depth', 'Depth (net or post offset)', 0, 4, 0.01, 1.83, 'm', { help: 'Net: how deep the net is. Posts: how far behind the line the base stands.' }),
          color('goals.color', 'Goal colour', '#f2d43a'),
        ],
      },
      {
        id: 'light', label: 'Time of day',
        fields: [pick('light.time', 'Lighting', ['day', 'golden', 'overcast', 'night'], 'day', { option_labels: { day: 'Day (sun)', golden: 'Late afternoon', overcast: 'Overcast', night: 'Night (floodlit)' } })],
      },
    ],
  },
};
export const KINDS = Object.keys(SCHEMAS);
/** Top-level keys every spec may have besides its fields. `extra` is free-form, for a game's own data. */
const BASE_KEYS = ['kind', 'version', 'extra'];

/**
 * Migrations: MIGRATIONS[kind][v] turns a version v spec into version v + 1. Version 0 is an unversioned draft.
 * To change a format: bump SCHEMAS[kind].version and push a function here; never edit an old step.
 */
export const MIGRATIONS = {
  building: [(s) => ({ ...s })],
  town: [
    (s) => ({ ...s }),
    // 1 -> 2: the stub's block layout becomes an empty cell grid about the same size; the old numbers stay in extra
    (s) => {
      const { layout, ...rest } = s; const L = layout || {};
      const span = (n) => Math.max(4, Math.min(64, Math.round(((n || 3) * ((L.block_size || 60) + (L.street_width || 12))) / 3)));
      return { ...rest, grid: { cell: 3, w: span(L.blocks_x), h: span(L.blocks_z) }, extra: { ...(rest.extra || {}), ...(layout ? { layout_v1: layout } : {}) } };
    },
  ],
  character: [(s) => ({ ...s }), characterV1toV2],
  field: [(s) => ({ ...s })],
  stadium: [(s) => ({ ...s })],
  outfit: [(s) => ({ ...s }), (s) => { const { kind, id, name, seed, notes, version, extra, ...old } = s; return { kind, id, name, seed, notes, version, extra: { ...(extra || {}), ...(Object.keys(old).length ? { outfit_v1: old } : {}) } }; }],
};

// --- paths ---------------------------------------------------------------------------------------------------------
export function getPath(obj, path) {
  let o = obj; for (const k of path.split('.')) { if (o == null || typeof o !== 'object') return undefined; o = o[k]; }
  return o;
}
/** A copy of obj with path set to value (objects along the path are copied, the rest shared). */
export function setPath(obj, path, value) {
  const keys = path.split('.'), root = { ...obj }; let o = root;
  for (let i = 0; i < keys.length - 1; i++) { const k = keys[i]; o[k] = o[k] && typeof o[k] === 'object' && !Array.isArray(o[k]) ? { ...o[k] } : {}; o = o[k]; }
  o[keys.at(-1)] = value; return root;
}

/** Every field of a kind, flattened, with its group id. */
export function fieldsOf(kind) {
  const s = SCHEMAS[kind]; if (!s) return [];
  return s.groups.flatMap((g) => g.fields.map((f) => ({ ...f, group: g.id })));
}
let FIELD_INDEX = {};

// --- content: kits' colour tokens, interior kinds and field patches -----------------------------------------------
const BASE = new Map(); // field object -> its own (core) settings, before any patch
for (const k of KINDS) for (const g of SCHEMAS[k].groups) for (const f of g.fields) BASE.set(f, { ...f, options: f.options && [...f.options] });
/** Variants each registered interior kind understands: { variant: [kinds] }. */
const variantKinds = () => { const out = {}; for (const [k, d] of Object.entries(CONTENT.interiors)) for (const v of d.variants || []) (out[v] ||= []).push(k); return out; };
/**
 * Rebuild SCHEMAS' fields from the core settings plus the registries: interior kind and variant choices, then each
 * kit's patches ('*' first, then the kind's own). Runs on load and after every content change.
 */
export function syncSchemas() {
  const dyn = {
    building: { 'interior.kind': { options: ['none', ...CONTENT.interiorKinds] }, 'interior.variant': { options: ['none', ...Object.keys(variantKinds())] } },
    field: { 'markings.style': { options: ['plain', ...Object.keys(CONTENT.fieldStyles).filter((k) => k !== 'plain')] } },
  };
  for (const k of KINDS) for (const g of SCHEMAS[k].groups) for (const f of g.fields) {
    const base = BASE.get(f);
    for (const key of Object.keys(f)) if (!(key in base)) delete f[key];
    Object.assign(f, base, base.options ? { options: [...base.options] } : {}, dyn[k]?.[f.path] || {}, CONTENT.schema['*']?.[f.path] || {}, CONTENT.schema[k]?.[f.path] || {});
  }
  FIELD_INDEX = Object.fromEntries(KINDS.map((k) => [k, Object.fromEntries(fieldsOf(k).map((f) => [f.path, f]))]));
}
syncSchemas();
onContentChange(syncSchemas);
export const fieldOf = (kind, path) => FIELD_INDEX[kind]?.[path] || null;

/** A colour value (token or #hex) as a number, or null if it isn't one. */
export function resolveColor(v) {
  if (typeof v !== 'string') return null;
  const hex = COLOR_TOKENS[v] || v;
  return /^#[0-9a-f]{6}$/i.test(hex) ? parseInt(hex.slice(1), 16) : null;
}
export const colorHex = (v) => { const n = resolveColor(v); return n == null ? null : `#${n.toString(16).padStart(6, '0')}`; };

// --- defaults, migration -------------------------------------------------------------------------------------------
/** A full spec: every missing field filled from the schema. Doesn't touch fields that are there (even wrong ones). */
export function withDefaults(spec = {}) {
  const kind = spec.kind; const schema = SCHEMAS[kind]; if (!schema) return { ...spec };
  let out = { ...spec, kind, version: spec.version ?? schema.version };
  for (const f of fieldsOf(kind)) if (getPath(out, f.path) === undefined) out = setPath(out, f.path, f.default);
  for (const [k, L] of Object.entries(schema.lists || {})) if (out[k] === undefined) out[k] = structuredClone(L.default);
  return out;
}

/** A new spec of a kind: defaults plus any overrides ({ 'roof.shape': 'gable' } paths or nested objects). */
export function newSpec(kind, overrides = {}) {
  let s = withDefaults({ kind });
  for (const [k, v] of Object.entries(overrides)) s = k.includes('.') ? setPath(s, k, v) : { ...s, [k]: v };
  return withDefaults(s);
}

/** Bring a spec up to its kind's current version. Unknown kinds and newer versions come back unchanged. */
export function migrate(spec) {
  const schema = SCHEMAS[spec?.kind]; if (!schema) return spec;
  let s = { ...spec }, v = Number.isInteger(s.version) ? s.version : 0;
  const steps = MIGRATIONS[s.kind] || [];
  while (v < schema.version) { const step = steps[v]; if (!step) throw new Error(`no migration for ${s.kind} from version ${v}`); s = step(s); v++; s.version = v; }
  return s;
}

/** The spec with every value forced into range (numbers clamped, bad choices replaced by the default). */
export function clampToSchema(spec) {
  let s = withDefaults(spec);
  for (const f of fieldsOf(s.kind)) {
    const v = getPath(s, f.path); let c = v;
    if (f.type === 'number' || f.type === 'int') { c = Number.isFinite(+v) && v !== '' && v !== null && typeof v !== 'boolean' ? +v : f.default; if (f.type === 'int') c = Math.round(c); c = Math.min(f.max, Math.max(f.min, c)); }
    else if (f.type === 'enum') c = f.options.includes(v) ? v : f.default;
    else if (f.type === 'bool') c = typeof v === 'boolean' ? v : f.default;
    else if (f.type === 'color') c = resolveColor(v) != null ? v : f.default;
    else if (f.type === 'text') c = typeof v === 'string' ? v.slice(0, f.max_length) : f.default;
    if (c !== v) s = setPath(s, f.path, c);
  }
  return s;
}

// --- validation ----------------------------------------------------------------------------------------------------
const fmt = (n) => (Number.isInteger(n) ? String(n) : String(+n.toFixed(2)));
const show = (v) => (typeof v === 'string' ? `"${v}"` : JSON.stringify(v));

function checkField(f, v) {
  const L = f.label, u = f.unit && f.unit !== '°' ? ` ${f.unit}` : f.unit || '';
  switch (f.type) {
    case 'number': case 'int':
      if (typeof v !== 'number' || !Number.isFinite(v)) return `${L} should be a number, but it's ${show(v)}.`;
      if (f.type === 'int' && !Number.isInteger(v)) return `${L} must be a whole number (it's ${fmt(v)}).`;
      if (v < f.min || v > f.max) return `${L} is ${fmt(v)}${u}, but it must be between ${fmt(f.min)} and ${fmt(f.max)}${u}.`;
      return null;
    case 'enum': return f.options.includes(v) ? null : `${L} is ${show(v)}, which isn't one of the choices: ${f.options.join(', ')}.`;
    case 'bool': return typeof v === 'boolean' ? null : `${L} should be true or false, but it's ${show(v)}.`;
    case 'color': { const t = Object.keys(COLOR_TOKENS); return resolveColor(v) != null ? null : `${L} is ${show(v)}. Use ${t.length ? `a colour name (${t.slice(0, 5).join(', ')}, ...) or ` : ''}a hex code like #a3322a.`; }
    case 'text':
      if (typeof v !== 'string') return `${L} should be text, but it's ${show(v)}.`;
      if (v.length > f.max_length) return `${L} is ${v.length} characters long; keep it to ${f.max_length}.`;
      if (f.pattern && !new RegExp(f.pattern).test(v)) return `${L} ${show(v)} ${f.pattern_hint || `doesn't match ${f.pattern}.`}`;
      return null;
    default: return null;
  }
}

function lev(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}

/** Keys in the spec that no field knows about (typos, leftovers). */
function unknownKeys(kind, spec) {
  const paths = Object.keys(FIELD_INDEX[kind]), prefixes = new Set(paths.flatMap((p) => p.split('.').slice(0, -1).map((_, i, a) => a.slice(0, i + 1).join('.'))));
  const out = [];
  const walk = (o, pre) => {
    for (const k of Object.keys(o)) {
      if (!pre && BASE_KEYS.includes(k)) continue;
      if (!pre && SCHEMAS[kind].lists?.[k]) continue; // list fields: checked by the kind's CHECKS
      if (k.startsWith('$')) continue; // "$comment" and friends
      const p = pre ? `${pre}.${k}` : k;
      if (FIELD_INDEX[kind][p]) continue;
      if (prefixes.has(p) && o[k] && typeof o[k] === 'object' && !Array.isArray(o[k])) { walk(o[k], p); continue; }
      if (prefixes.has(p)) { out.push({ path: p, message: `${p} should be a group of settings ({ ... }), but it's ${show(o[k])}.` }); continue; }
      const near = [...paths, ...Object.keys(SCHEMAS[kind].lists || {})].map((q) => [q, lev(p, q)]).sort((a, b) => a[1] - b[1])[0];
      out.push({ path: p, message: `There's no setting called "${p}" in a ${SCHEMAS[kind].label.toLowerCase()} design.${near && near[1] <= 3 ? ` Did you mean "${near[0]}"?` : ''}` });
    }
  };
  walk(spec, '');
  return out;
}

/** Cross-field checks per kind: (full spec) => [{path, message}]. Fields are already in range when these run. */
export const CHECKS = {
  building(s) {
    const B = BUILDING_LIMITS, out = [], f = s.facade, style = f.window_style;
    const w = s.footprint.w, side = s.footprint.d - 2 * B.wall_t;
    const minBay = B.min_bay[style];
    const bayW = w / f.bays;
    if (bayW < minBay) out.push({ path: 'facade.bays', message: `${f.bays} bays don't fit on a ${fmt(w)} m front: each would be ${fmt(bayW)} m wide, and ${style} windows need ${fmt(minBay)} m. Use at most ${Math.max(1, Math.floor(w / minBay))} bays or widen the front.` });
    if (f.side_bays > 0 && side / f.side_bays < minBay) out.push({ path: 'facade.side_bays', message: `${f.side_bays} bays don't fit along a ${fmt(s.footprint.d)} m side: ${style} windows need ${fmt(minBay)} m each. Use at most ${Math.max(0, Math.floor(side / minBay))} or make the building deeper.` });
    const ds = f.door_side, sideBays = ds === 'front' ? f.bays : ds === 'back' ? (f.back_windows ? f.bays : 1) : Math.max(1, f.side_bays);
    if (f.door_bay > sideBays) {
      const none = (ds === 'left' || ds === 'right') ? f.side_bays === 0 : ds === 'back' && !f.back_windows;
      out.push({ path: 'facade.door_bay', message: none ? `The door is in bay ${f.door_bay}, but the ${ds} side has no window bays, so the door goes in the middle: set Door bay to 1.` : `The door is in bay ${f.door_bay}, but the ${ds} side only has ${sideBays} bay${sideBays === 1 ? '' : 's'}. Pick a bay from 1 to ${sideBays}.` });
    }
    const doorBayW = (ds === 'front' || ds === 'back' ? w : side) / sideBays;
    if (f.door_width > doorBayW - B.bay_pad) out.push({ path: 'facade.door_width', message: `A ${fmt(f.door_width)} m door doesn't fit in a ${fmt(doorBayW)} m bay. Make the door narrower (at most ${fmt(Math.max(0, doorBayW - B.bay_pad))} m), use fewer bays or widen the wall.` });
    if (f.storefront && s.ground_height < B.storefront_min_ground) out.push({ path: 'ground_height', message: `A storefront needs a ground floor at least ${fmt(B.storefront_min_ground)} m tall (display windows plus a sign band); it's ${fmt(s.ground_height)} m.` });
    const owners = variantKinds()[s.interior.variant] || [];
    if (s.interior.variant !== 'none' && !owners.includes(s.interior.kind)) out.push({ path: 'interior.variant', message: `The "${s.interior.variant}" variant only applies to ${owners.length ? `${/^[aeiou]/.test(owners[0]) ? 'an' : 'a'} ${owners.join(' or ')} interior` : 'no registered interior'}; this one is ${s.interior.kind === 'none' ? 'set to none' : `a ${s.interior.kind}`}. Set the variant to none${owners.length ? ` or the interior to ${owners[0]}` : ''}.` });
    return out;
  },
  // town_plan.js does the work (overlaps, fit, doors, reachability, connected roads); opts.library resolves refs
  town: (s, opts) => checkTown(s, opts),
  // field_plan.js: hash rows on the field, numbers between the sideline and the hashes, text that fits the end zones
  field: (s) => checkFieldSpec(s),
  // stadium_plan.js: tiers that fit, corners that clear the field, towers above the stands, a roof that stays off the field
  stadium: (s, opts) => checkStadiumSpec(s, opts),
};

/**
 * Check a spec. Returns { ok, errors: [{ path, message }] }, messages in plain words. Missing fields are fine (the
 * defaults fill them); wrong types, out-of-range values, unknown settings and combinations that can't be built are not.
 * opts.library: { [id]: building spec } for town lots that refer to buildings outside the town's own `buildings`.
 * Town errors can carry `cells: [[x, z], ...]` and `lot: <id>` so an editor can highlight where the problem is.
 */
export function validate(spec, opts = {}) {
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) return { ok: false, errors: [{ path: '', message: 'A design must be a JSON object, like { "kind": "building", "id": "corner_shop" }.' }] };
  const schema = SCHEMAS[spec.kind];
  if (!schema) return { ok: false, errors: [{ path: 'kind', message: spec.kind == null ? `This design has no kind. Add "kind": one of ${KINDS.join(', ')}.` : `Kind ${show(spec.kind)} isn't one the engine knows. Use one of ${KINDS.join(', ')}.` }] };
  const errors = [];
  if (spec.version !== undefined) {
    if (!Number.isInteger(spec.version) || spec.version < 0) errors.push({ path: 'version', message: `Version should be a whole number like ${schema.version}, but it's ${show(spec.version)}.` });
    else if (spec.version > schema.version) errors.push({ path: 'version', message: `This design was saved by a newer version of the format (${spec.version}); this engine reads up to version ${schema.version}.` });
    else if (spec.version < schema.version) errors.push({ path: 'version', message: `This design is version ${spec.version}; run migrate() to bring it up to version ${schema.version}.` });
  }
  if (spec.extra !== undefined && (typeof spec.extra !== 'object' || spec.extra === null || Array.isArray(spec.extra))) errors.push({ path: 'extra', message: 'Extra should be a group of settings ({ ... }) for the game\'s own data.' });
  errors.push(...unknownKeys(spec.kind, spec));
  for (const f of fieldsOf(spec.kind)) {
    const v = getPath(spec, f.path); if (v === undefined) continue;
    const m = checkField(f, v); if (m) errors.push({ path: f.path, message: m });
  }
  if (!errors.length && CHECKS[spec.kind]) errors.push(...CHECKS[spec.kind](withDefaults(spec), opts));
  return { ok: errors.length === 0, errors };
}
