# Street view asset pipeline

Builds `public/street/` for the drop-in street view (`web/street3d.js`). Nothing here runs in CI or at build time;
run it by hand when the cast, clips or materials change, then commit the packed folder.

1. `fetch.py hdri|tex|model <names>`: CC0 assets from Poly Haven (needs network access to polyhaven.com).
2. Character sources: MPFB2 data (git clone makehumancommunity/mpfb2), the MakeHuman CC0 system assets pack and
   CC0 community packs (files.makehumancommunity.org/asset_packs/...), CMU mocap BVH (github una-dinosauria/cmu-mocap).
   MakeHuman files are read as data by `mhlib.py`; no MakeHuman or MPFB code runs.
3. `cast.py [names]`: builds each townsperson with `build_human.py` in headless Blender (`pip install bpy`):
   MakeHuman body + targets + clothes, the cmu_mb rig, mocap retargeted with full bone-frame alignment, loops found
   automatically, planted feet locked with two-bone IK, knee bend relaxed, per-frame grounding.
4. `pack.py <out>`: 1k JPG materials, a 1k HDRI, props, the cast; then compress people with
   `gltf-transform optimize --compress meshopt --texture-compress webp --texture-size 512`.

## Tests
- `tests/street_assets.test.mjs` (runs with `npm test`): files present, size budget, credits, casting.
- `slide.sh`: foot-slide test on the animation (serve the work folder, open `lab/char.html`); pass = median slide < 0.05 m/s.
- `metrics.py ref shots...`: image statistics against reference frames; `blind.py`: a shuffled, HUD-masked set for a
  blind judge that has not seen the work.
