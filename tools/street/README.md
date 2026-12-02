# Street view asset pipeline

Builds `public/street/` for the drop-in street view (`web/street3d.js`). Nothing here runs in CI or at build time;
run it by hand when the cast, clips or materials change, then commit the packed folder.

1. `fetch.py hdri|tex|model <names>`: CC0 assets from Poly Haven (needs network access to polyhaven.com).
2. Character sources: MPFB2 data (git clone makehumancommunity/mpfb2), the MakeHuman CC0 system assets pack and
   CC0 community packs (files.makehumancommunity.org/asset_packs/...), CMU mocap BVH (github una-dinosauria/cmu-mocap).
   MakeHuman files are read as data by `mhlib.py`; no MakeHuman or MPFB code runs.
3. `cast.py [names]`: builds each townsperson with `build_human.py` in headless Blender (`pip install bpy`):
   MakeHuman body + targets + clothes, the cmu_mb rig, mocap retargeted with full bone-frame alignment (walk, walk2, idle, talk, run), loops found
   automatically, planted feet locked with two-bone IK, knee bend relaxed, knees kept in the hip-ankle plane facing forward (`knee_plane`, no side bow), per-frame grounding (a run keeps its flight phase).
4. `pack.py <out>`: 1k JPG materials, a 1k HDRI, props, the cast; then write each person as a folder with
   `gltf-transform optimize in.glb people/<name>/<name>.gltf --compress quantize --texture-compress webp --texture-size 512`
   and pack the outfit shrink masks to 8 bits with
   `gltf-transform quantize people/<name>/<name>.gltf people/<name>/<name>.gltf --pattern "_SHRINK*" --quantize-generic 8`,
   then copy `<name>.json`, run `node tools/street/speck_push.mjs` (see "Specks" below) and `phone_assets.py public/street`.
   Never meshopt or draco (their decoders need WebAssembly) and never images inside a .glb (three loads those as
   blob: URLs): the host CSP allows neither, and the street would fail only on the real host.

## Tests
- `csp_smoke.cjs [phone]` after `npm run build`: serves dist/friends with the platform's real CSP and opens the street; fails on any violation.
- `inspect_shots.cjs <out dir> [model]` after `npm run build:pages`: the character inspector (`web/inspect/`, a diagnostic
  tool only the Pages build carries) on an iPhone 13 under the host CSP. With a model: finds a walk frame where a foot or a
  shoe's inner edge crosses the centreline and screenshots it clothed, unclothed, x-rayed, with the skeleton, corrections
  off and on, and the shrink masks on and off (midriff close-ups), then samples the person live in place (`LIVE` seconds,
  default 20). Without one: a front shot of every model worn. `tests/inspect_bundles.test.mjs` checks no other build carries it.
- `stick_check.cjs [out dir]` after `npm run build`: iPhone 13 touch run of the move stick (left side moves camera-relative, runs at full deflection, stops on release; right side turns the camera; both at once; a tap on a door opens its menu) and the Explore ghost floating through a wall into the real room and out again; screenshots go to the out dir.
- `walls_shots.cjs [out dir]` after `npm run build`: screenshots of Walls Up / Cutaway / Down (web/walls.js): a room in each, the town in Cutaway with a building in the way, the town Down from a raised Explore eye and from the City view (`ONLY=room,cutaway,down,city`).
- `explore_check.cjs [out dir]` after `npm run build`: the Explore minimap (toggle, tap to jump, clear of the stick and the other controls; `SMALL=1` 375 x 667, `LANDSCAPE=1`), pinch on the stick's side and the zoom bar (remembered per mode), the up/down glide (1 s held: 1 to 2 m, no frame over 5 cm) and a tap's nudge.
- `legs_check.cjs [out dir]` after `npm run build`: the followed person walks, turns and stops while every frame is read like the character inspector reads it: each shoe's inner edge from the line of travel, the feet's spread and how fast it changes (walk to stand), the turn rate. `ROOT=<another build>` reads a build without a fix for a before/after.
- `tests/street_assets.test.mjs` (runs with `npm test`): files present, size budget, credits, casting.
- `slide.sh` (`MODELS=..`, `CLIPS="walk walk2"` or `CLIPS=run`): foot-slide test on the animation (serve the work folder, open `lab/char.html`); pass = median slide < 0.05 m/s.
- `metrics.py ref shots...`: image statistics against reference frames; `blind.py`: a shuffled, HUD-masked set for a
  blind judge that has not seen the work.

## Memory budget (phones)

iOS Safari kills a page that holds too much memory. `node tools/street/mem_budget.cjs [budgetMB]` (after `npm run build`)
plays the phone flow: city, select, Walk with, back to the city, someone else, Eyes, city, then two more round trips.
It fails if the GPU memory peak goes over the budget (default 350 MB; textures + buffers, counted by `gpumem.js`) or the
JS heap grows more than 40 MB over the round trips. Before the fix in this folder's history it measured 1066 MB.
Last it lets the town run until the streets are busy, pauses it, and walks: the Explore camera jumps to 10 spots far
apart, twice (the first pass warms up). It fails if more rigged people are alive than the crowd's pool holds
(`debug.crowd()`, and a count of rigged models in the scene), or the heap grows more than 6 MB or GPU memory more than
8 MB over the second pass (env `WALK_SPOTS`, `WALK_LEAK_MB`, `WALK_GPU_MB`). The town's seed is pinned (`SEED_TIME`).

`node tools/street/frame_cost.cjs [outDir]` (after `npm run build`) measures draw calls and frame time at iPhone 13 size
in the City view and on the street, the game paused, and screenshots both. `ROOT=<folder with dist/ and app.config.json>`
measures another build the same way. SwiftShader draws on the CPU: compare builds on one machine, not with a phone.

## Bodies and outfit shrink masks

Every person ships the whole MakeHuman body, under the clothes too (a loose collar, cuff or hem shows skin, never a
hole). The one exception is closed footwear (`closed` in `cast.py`): skin three or more rings inside a shoe
is deleted, because nothing inside a shoe can be seen and a kept foot bends out through the sole in the mocap. The body keeps its true shape; what a garment needs from the skin it covers travels with the outfit:

- **Mask.** What a garment covers is its `.mhclo` `delete_verts` list (where it has one) plus, for cloth (`cover_names`:
  suit, shirt, shoes, hat), every body vertex the garment's surface lies over: a ray from 2 cm inside the skin along its
  normal meets the garment within 3 cm, on a face that looks the same way (`COVER` in `build_human.py`; many community
  garments ship no delete list, and the lists that exist stop short of the cloth's edge, which left single skin
  vertices poking through). For each garment `build_human.py` writes a per-body-vertex sink depth in metres:
  `under_shrink` everywhere it covers, plus `under_shrink_bone` × the vertex's weight to the arm,
  forearm, shoulder, leg and foot bones (where tight sleeves and stiff shoes meet bending joints), at least enough to sit `under_margin` m behind the garment
  where it fits tighter than the skin (a sleeve inside the arm, a shoe's toe), never more than `under_thick` of the body's
  own thickness there (so toes can't sink out through the sole), ramped in over `under_ramp` vertex rings
  from the garment's edge so no step shows at a collar or cuff. Knobs live in `cast.py` (`UNDER_SHRINK`,
  `UNDER_SHRINK_BONE`, `UNDER_KEEP`, `SHRINK_SCALE`).
- **Skin follows its garment.** Skin within `follow_reach` (2 cm) under a garment takes that garment's bone weights at
  the nearest cloth points, eased in over `follow_ramp` rings from the cover's edge. MakeHuman weights a garment from a
  few reference vertices, so cloth and skin drifted apart at elbows and hips; nothing under cloth is seen.
- **Specks.** `speck_push.mjs` (after packing) plays every clip frame by frame and, for any covered skin vertex still
  standing out of its garment, raises that garment's 8-bit channel by how far it came out plus 3 mm, half that on its
  neighbours, until a pass finds nothing. The measure is in `people_gltf.mjs` (`claims`, `pokes`).
- **Hats.** Hair under a hat may reach `hat_clip` above the hat's lowest point in its direction round the head and
  no higher: hair above that is pressed down to it, not cut (one cut height for the whole hat left a bald band under a
  cocked fedora's high back brim, and hair kept in the crown came out through its pinched top). Strands standing
  above the hat itself are cut. The scalp under a hat gets a shrink channel like any garment.
- **Layers at the waist.** Two-piece outfits give each garment a `layer` in `cast.py` (higher = outer: a sweater over
  trousers, trousers over a tucked shirt). `build_human.py` sinks the inner garment's band under the outer one to sit
  `layer_margin` behind it (eased out over two rings below the hem), pushes what the rays miss (belt loops, the waistband's rim)
  straight in under the outer surface, and writes `layer` into the garment node's glTF extras.
- **Format.** One body vertex attribute `_SHRINK` (VEC4, unsigned byte, normalized), one channel per garment, value =
  metres / `shrink_scale`. The body node's glTF extras name the channels, in order, by garment mesh name
  (`shrink_channels`, e.g. `"shoes,suit"`) and give `shrink_scale` (metres at 1.0; 0.04 today). `<name>.json` repeats
  this under `shrink`. At most four garments per person carry a mask.
- **Applying it.** `fitBody(root)` in `web/street3d.js` (called by `prepPerson`) sinks each body vertex along its normal
  by the max over the garments that are worn (visible), converted to the mesh's quantized units by the rest skinning
  transform's scale. Hide or swap a garment and call it again; the rest positions are kept on the geometry. Geometry
  is shared by every copy of a model, so copies of one model wear the same garments.
- **A wardrobe build.** To fit another outfit to a body, build the body with the new garments' `.mhclo` files and add
  their channels (or a second `_SHRINK2` attribute if more than four). Skin two or more rings in under today's outfit
  is decimated to `UNDER_KEEP` of its faces to stay inside the asset budget; an outfit that uncovers that skin needs
  the body rebuilt with `under_keep: 1` for those areas.
- **Clothing inside.** Garments are double-sided; their back faces are shaded darker (`CLOTH_INSIDE` in
  `web/street3d.js`), so a gap reads as the inside of the cloth.
- **Check.** `tests/people_bodies.test.mjs` (in `npm test`) reads every packed person, full and phone set: the body is
  whole (vertex count, every height band, head, neck, chest, hips, hands, feet); with the shipped outfit's mask
  applied, not one covered skin vertex stands more than 2 mm out of its garment in 8 walk, 8 run and 4 idle frames
  (skin within 2 cm of an opening of the garment covering it, a collar, cuff or hem, is meant to show and is not checked); and where `layer` extras pair two
  garments, the inner one never comes out through the outer one at the waist.

## Characters (the designer's data)

The character designer (`web/character/`) shapes the real townsfolk with MakeHuman's own targets. What it needs is
built here and loaded only when the designer opens or someone wears a design; the street's first load is unchanged.

- **Morph library** `people/morphs.gltf` + `.bin` (1.6 MB): every target the controls name (`web/character/controls.js`,
  read through `controls_json.mjs`), baked once by `cast.py _morphs` (`build_human.py` `morph_lib`) as sparse glTF
  morph targets over the base mesh's body vertices. Each delta is carried through the hand curl and the rest-arm
  repose (`JH`, `JR`, measured on ghost copies of the base mesh posed with the body), so it lands in the packed
  models' rest space. Values are normalized int8 with a scale per target (mesh extras `targetScales`), moves under
  `min_delta` (2 mm) are dropped, an incr/decr pair shares one sparse index list, and a decr that is its incr's
  negative is an alias (`targetAlias`). Composites (`COMPOSITE` in `cast.py`) turn MakeHuman's macro blends (height,
  weight, muscle, age, gender, proportions, bust) into plain deltas; `synth/ear-elf` is built in `build_human.py`.
  The mesh extras carry each target's joint moves; POSITION is the canonical base (int16, the node's scale).
- **Map** `people/<name>/<name>.map.bin` (about 100 KB a person): for every vertex of every packed mesh, its base-mesh
  vertex (the body) or MakeHuman's own fit (a garment, hair, brows, eyes: three reference vertices from the `.mhclo`,
  two int8 weights, the third is what is left). `build_human.py` writes them as `_MHREF`/`_MHW`; `pack_people.mjs`
  strips them from the glTF, and `pack_people.mjs --maps <names>` writes the map from a fresh, deterministic optimize of
  the build (same vertex order, checked). A reference on one of MakeHuman's helper vertices (the tights and skirt
  helpers many garments are fitted to) is moved to the nearest body vertex: the library moves body vertices only.
  A morph reaches every garment as MakeHuman fits it, so clothes follow every shape, and any garment in town can be
  refitted to anyone through the base mesh (the wardrobe: `build.js` loads it from its owner). A mesh without a map
  is fitted to the body at load (`web/character/fit.js`).
- **Pack**: `GLTF_TRANSFORM=<gltf-transform v4.5.1> node tools/street/pack_people.mjs [names]` (optimize, 8-bit masks,
  strip the map, prune), `node tools/street/pack_people.mjs --lib`, then `speck_push.mjs` and `phone_assets.py` as above.
- **Closets** (`CLOSET` in `cast.py`, `cast.py closet_<slot>`): garments nobody in town wears (more hair, horns, robes,
  helmets), built the same way. Not packed: the asset budget (J's call).
- **Snug panels** (`snug` on a garment in `cast.py`): a panel standing off the skin is pulled in to `max_gap` along the
  skin's normal within a height band and takes the skin's bone weights under it, and the skin under it follows those.
  amos's open jacket (`SNUG`): median 3.0 cm off the belly at rest, 2.4 at idle and 2.9 walking, p90 5.0-5.6 cm, before;
  2.5, 2.2 and 2.4 cm, p90 3.6-4.3 cm, after, the same cloth vertices tracked through the clips (`panel_gap.mjs`). A
  tighter pull (1.2 cm) brought the shirt under it out through the jacket: the panel is pulled in only past 3 cm and
  the fix is mostly in its weights.
- **Skin under reshaped clothes**: after a shape, covered skin that ended up in front of its garment tucks back under
  it (`web/character/follow.js`). `tests/people_morphs.test.mjs` applies sampled morph extremes from the real library
  and runs the poke-through check: at most 3 skin vertices per frame (13 mm) in the human range (±1), 8 (16 mm) past it.
- **Shots**: `tools/street/designer_shots.cjs <out> [land]`: every tab, the presets, a garment on a morphed body and a
  designed townsperson walking on the street (iPhone 13, the real CSP).
