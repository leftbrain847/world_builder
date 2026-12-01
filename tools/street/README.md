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
   then copy `<name>.json` and run `phone_assets.py public/street`.
   Never meshopt or draco (their decoders need WebAssembly) and never images inside a .glb (three loads those as
   blob: URLs): the host CSP allows neither, and the street would fail only on the real host.

## Tests
- `csp_smoke.cjs [phone]` after `npm run build`: serves dist/friends with the platform's real CSP and opens the street; fails on any violation.
- `tests/street_assets.test.mjs` (runs with `npm test`): files present, size budget, credits, casting.
- `slide.sh` (`MODELS=..`, `CLIPS="walk walk2"` or `CLIPS=run`): foot-slide test on the animation (serve the work folder, open `lab/char.html`); pass = median slide < 0.05 m/s.
- `metrics.py ref shots...`: image statistics against reference frames; `blind.py`: a shuffled, HUD-masked set for a
  blind judge that has not seen the work.

## Memory budget (phones)

iOS Safari kills a page that holds too much memory. `node tools/street/mem_budget.cjs [budgetMB]` (after `npm run build`)
plays the phone flow: city, select, Walk with, back to the city, someone else, Eyes, city, then two more round trips.
It fails if the GPU memory peak goes over the budget (default 350 MB; textures + buffers, counted by `gpumem.js`) or the
JS heap grows more than 40 MB over the round trips. Before the fix in this folder's history it measured 1066 MB.

## Bodies and outfit shrink masks

Every person ships the whole MakeHuman body, under the clothes too (a loose collar, cuff or hem shows skin, never a
hole). The one exception is closed footwear (`closed` in `cast.py`): skin three or more rings inside a shoe
is deleted, because nothing inside a shoe can be seen and a kept foot bends out through the sole in the mocap. The body keeps its true shape; what a garment needs from the skin it covers travels with the outfit:

- **Mask.** For each garment with a `delete_verts` list in its `.mhclo`, `build_human.py` writes a per-body-vertex sink
  depth in metres: `under_shrink` everywhere it covers, plus `under_shrink_bone` × the vertex's weight to the arm,
  forearm, shoulder, leg and foot bones (where tight sleeves and stiff shoes meet bending joints), at least enough to sit `under_margin` m behind the garment
  where it fits tighter than the skin (a sleeve inside the arm, a shoe's toe), never more than `under_thick` of the body's
  own thickness there (so toes can't sink out through the sole), ramped in over `under_ramp` vertex rings
  from the garment's edge so no step shows at a collar or cuff. Knobs live in `cast.py` (`UNDER_SHRINK`,
  `UNDER_SHRINK_BONE`, `UNDER_KEEP`, `SHRINK_SCALE`).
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
  whole (vertex count, every height band, head, neck, chest, hips, hands, feet), and with the shipped outfit's mask
  applied, skin a garment claims stays under that garment through sampled walk, run and idle frames.
