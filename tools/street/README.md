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
   `gltf-transform optimize in.glb people/<name>/<name>.gltf --compress quantize --texture-compress webp --texture-size 512`.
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
