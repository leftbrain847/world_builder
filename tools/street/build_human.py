"""Build a rigged, mocap-animated 1920s townsperson as .glb in headless Blender (bpy).
Run: blv/bin/python -I tools/build_human.py -- <spec.json>
spec: {mpfb_data, assets, mocap, out, targets:[[rel,w]...], skin, eyes, proxies:[...], clips:{name:{file,kind,...}}, tex_max}
Inputs are CC0 MakeHuman data (parsed as files) and CMU mocap BVH (free to use, credit CMU).
"""
import sys, os, json, math
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
import bpy
from mathutils import Matrix, Vector, Quaternion
from mhlib import Human, Proxy, mhmat
from bvh import BVH, _rot

spec = json.load(open(sys.argv[sys.argv.index('--') + 1]))
OUT = spec['out']; os.makedirs(os.path.dirname(OUT), exist_ok=True)
TEXDIR = os.path.join(os.path.dirname(OUT), 'tex_' + os.path.splitext(os.path.basename(OUT))[0]); os.makedirs(TEXDIR, exist_ok=True)

bpy.ops.wm.read_factory_settings(use_empty=True)
C = np.array([[1, 0, 0], [0, 0, -1], [0, 1, 0]], float)  # Y-up -> Blender Z-up
def tb(v): return v @ C.T

# ---------------- human + rig
H = Human(spec['mpfb_data'], spec['targets'])

# ---------------- relaxed hands: MakeHuman's rest hand is flat with the fingers spread, and the CMU rig has a single
# finger bone, so a curl reads as a claw. Pose each finger joint into a soft rest curl with the full-hand
# game_engine rig and bake it into the base mesh before anything else is fitted to it.
HR = spec.get('relax_hands')
if HR:
    from scipy.spatial.transform import Rotation as Rr
    gb, gw = H.rig('game_engine')
    V0 = H.v.copy(); acc = np.zeros_like(V0); wsum = np.zeros(len(V0)); accR = np.zeros((len(V0), 3, 3))
    for sd, sg in (('l', 1), ('r', -1)):
        idx_h, pin_h = gb[f'index_01_{sd}']['head'], gb[f'pinky_01_{sd}']['head']
        along = gb[f'middle_01_{sd}']['tail'] - gb[f'middle_01_{sd}']['head']; along /= np.linalg.norm(along)
        across = idx_h - pin_h; across -= (across @ along) * along; across /= np.linalg.norm(across)
        for fing, angs in HR.items():
            T = (np.eye(3), np.zeros(3))  # cumulative world transform x -> R x + t
            ad = spec.get('relax_spread', {}).get(fing, 0.0)
            if ad:  # close the fan: turn the finger root toward the middle finger, sign picked by geometry
                pn = np.cross(along, across); pn /= np.linalg.norm(pn)
                h0 = gb[f'{fing}_01_{sd}']['head']; tip = gb[f'{fing}_03_{sd}']['tail']; mt = gb[f'middle_03_{sd}']['tail']
                if fing == 'thumb': mt = gb[f'index_02_{sd}']['head']
                best = min((1, -1), key=lambda z: np.linalg.norm(Rr.from_rotvec(np.radians(ad) * z * pn).as_matrix() @ (tip - h0) + h0 - mt))
                R0 = Rr.from_rotvec(np.radians(ad) * best * pn).as_matrix(); T = (R0, h0 - R0 @ h0)
            for k, a in enumerate(angs):
                b = gb[f'{fing}_0{k + 1}_{sd}']; h = T[0] @ b['head'] + T[1]
                axis = across if fing != 'thumb' else along
                R = Rr.from_rotvec(np.radians(a) * sg * spec.get('relax_sign', 1) * axis).as_matrix()
                T = (R @ T[0], R @ (T[1] - h) + h)
                w = np.zeros(len(V0))
                vw = gw.get(b.__class__ and f'{fing}_0{k + 1}_{sd}')
                if vw is None: continue
                w[vw[:, 0].astype(int)] = vw[:, 1]
                acc += w[:, None] * (V0 @ T[0].T + T[1]); wsum += w; accR += w[:, None, None] * T[0]
    H.v = acc + (1 - wsum)[:, None] * V0
    JH = accR + (1 - wsum)[:, None, None] * np.eye(3)  # how the curl turns a small move at each vertex (morph library)
    print('relaxed hands; moved verts', int((wsum > 1e-3).sum()))
if not HR: JH = np.broadcast_to(np.eye(3), (len(H.v), 3, 3))
bones, weights = H.rig('cmu_mb')
proxies = [Proxy(os.path.join(spec['assets'], p['file']), H) for p in spec['proxies']]
deleted = set().union(*[p.delete for p in proxies]) if proxies else set()

from mathutils.bvhtree import BVHTree
def vnormals(V, F):
    n = np.zeros_like(V)
    for f in F:
        c = np.cross(V[f[1]] - V[f[0]], V[f[2]] - V[f[0]])
        for i in f: n[i] += c
    return n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9)
def adjacency(F):
    adj = {}
    for f in F:
        for i in f: adj.setdefault(i, set()).update(f)
    return adj
COVER = {'reach': 0.03, 'back': 0.02, 'cos': 0.3, **spec.get('cover', {})}
def under_cloth(P, N, p):
    """How far each point (P, normals N) lies behind garment p's surface along its own normal (m; negative = in front
    of it), or nan where p is not over it: a ray cast outward from `back` m inside the point, at most `reach` m beyond
    it, whose hit face looks the same way as the point (so a bare arm is not claimed by the torso it hangs beside)."""
    tree = BVHTree.FromPolygons([tuple(x) for x in p.v], [tuple(f) for f in p.obj.f])
    off = np.full(len(P), np.nan); dots = np.zeros(len(P))
    for i in range(len(P)):
        hit = tree.ray_cast(Vector(P[i] - N[i] * COVER['back']), Vector(N[i]), COVER['reach'] + COVER['back'])
        if hit[0] is not None: off[i] = hit[3] - COVER['back']; dots[i] = hit[1].dot(Vector(N[i]))
    near = ~np.isnan(off) & (np.abs(off) < 0.015)
    sg = 1.0 if not near.any() or (dots[near] >= 0).mean() >= 0.5 else -1.0  # the garment's winding, by majority
    return np.where(~np.isnan(off) & (dots * sg > COVER['cos']), off, np.nan)

# ---------------- layered garments at the waist: where one garment is worn over another (a sweater over trousers, or
# trousers over a tucked shirt; `layer` in the spec, higher = outer), the inner one's band under the outer sinks to sit
# `margin` m behind it (LAY, or spec `layers`), so the two never interleave when the hips move (the trouser waistband shredding through a
# sweater). The sink eases out over `layer_ramp` rings beyond the overlap, on the inner garment's visible part.
LAY = {'margin': 0.006, 'min': 0.003, 'cap': 0.03, 'ramp': 2, 'reach': 0.03, 'lateral': 0.004, **spec.get('layers', {})}
LAYERED = [(p, ps) for p, ps in zip(proxies, spec['proxies']) if 'layer' in ps]
for p, ps in LAYERED:
    outer = [q for q, qs in LAYERED if qs['layer'] > ps['layer']]
    if not outer: continue
    gn = vnormals(p.v, p.obj.f); sink = np.zeros(len(p.v)); mg = ps.get('layer_margin', LAY['margin'])  # per inner garment
    for q in outer:
        off = under_cloth(p.v, gn, q); ok = ~np.isnan(off)
        sink[ok] = np.maximum(sink[ok], np.clip(mg - off[ok], LAY['min'], LAY['cap']))
    adj = adjacency(p.obj.f); ring = {i for i in np.flatnonzero(sink > 0)}; seen = set(ring); val = sink.copy()
    for r in range(1, LAY['ramp'] + 1):
        nxt = {j for i in ring for j in adj.get(i, ()) if j not in seen}
        for j in nxt: val[j] = max(sink[i] for i in adj[j] if i in ring) * (1 - r / (LAY['ramp'] + 1))
        for j in nxt: sink[j] = val[j]
        seen |= nxt; ring = nxt
    p.v = p.v - gn * sink[:, None]
    # what the rays miss (belt loops, a waistband's rim: faces turned up or down) is pushed straight in under the outer
    # garment's nearest surface point, when it lies over that point (sideways offset under `lateral` m)
    fix = 0
    for q in outer:
        tq = BVHTree.FromPolygons([tuple(x) for x in q.v], [tuple(f) for f in q.obj.f]); qn = vnormals(q.v, q.obj.f)
        cen = q.v.mean(0); sg = 1.0 if np.mean(np.einsum('ij,ij->i', q.v - cen, qn) > 0) >= 0.5 else -1.0
        for i in range(len(p.v)):
            co, fn, _, d = tq.find_nearest(Vector(p.v[i]), LAY['reach'])
            if co is None: continue
            n = np.array(fn) * sg; s = float((p.v[i] - np.array(co)) @ n)  # >0: the inner point is outside the outer
            if s > -mg and d * d - s * s < LAY['lateral'] ** 2:
                p.v[i] = p.v[i] - n * min(LAY['cap'], s + mg); fix += 1
    print('layer', ps.get('name'), 'under', [qs.get('name') for q, qs in LAYERED if qs['layer'] > ps['layer']], 'sunk verts', int((sink > 0).sum()), 'max mm', round(float(sink.max()) * 1000, 1), 'pushed in', fix)
# ---------------- snug: a garment panel that stands off the skin (an open jacket's front over the belly) is pulled in to
# `max_gap` m along the skin's normal and takes the skin's bone weights under it (blended by `weights`), within a height
# band (fractions of standing height) on the front of the body. MakeHuman weights a garment from its reference vertices,
# so a jacket front referenced to the chest and hips stayed put while the belly under it moved back with the spine
# (amos: 3.8 cm off at idle, 4-5 cm walking, from the inspector).
SNUG_W = {}
for p, ps in zip(proxies, spec['proxies']):
    sn = ps.get('snug')
    if not sn: continue
    from scipy.spatial import cKDTree
    bodyv = sorted({i for k in H.body_faces for i in H.base.f[k]}); bn = vnormals(H.v, [H.base.f[k] for k in H.body_faces])
    tree_b = cKDTree(H.v[bodyv]); top = H.v[bodyv, 1].max(); lo_, hi_ = sn.get('band', [0.5, 0.72]); gap = sn.get('max_gap', 0.012)
    cz = H.v[bodyv, 2].mean(); ramp = sn.get('ramp', 0.04)
    d, nn = tree_b.query(p.v, k=sn.get('k', 4)); moved = 0; SNUG_W[id(p)] = {}
    bwt = {}
    for b, vw in weights.items():
        a = np.zeros(len(H.v)); a[vw[:, 0].astype(int)] = vw[:, 1]; bwt[b] = a
    for i in range(len(p.v)):
        y = p.v[i, 1] / top
        if not (lo_ <= y <= hi_) or p.v[i, 2] < cz or d[i, 0] > sn.get('reach', 0.12): continue
        ease = min(1.0, (y - lo_) / sn.get('band_ramp', 0.03), (hi_ - y) / sn.get('band_ramp', 0.03))
        j = bodyv[nn[i, 0]]; n = bn[j]; off = float((p.v[i] - H.v[j]) @ n)
        if off > gap: p.v[i] = p.v[i] - n * (off - gap) * ease; moved += 1
        ids = [bodyv[k] for k in nn[i]]; wk = 1 / np.maximum(d[i], 1e-4); wk /= wk.sum()
        SNUG_W[id(p)][i] = (sn.get('weights', 1.0) * ease, {b: float(sum(wk[q] * a[ids[q]] for q in range(len(ids)))) for b, a in bwt.items()})
    print('snug', ps.get('name'), 'pulled in', moved, 'verts; reweighted', len(SNUG_W[id(p)]))
def garment_weights(p):
    """A garment's bone weights: from its reference vertices, with `snug` panels taking the skin's under them."""
    sw = p.skin(weights)
    for i, (a, gw) in SNUG_W.get(id(p), {}).items():
        for b in set(sw) | set(gw):
            if b not in sw: sw[b] = np.zeros(len(p.v))
            sw[b][i] = (1 - a) * sw[b][i] + a * gw.get(b, 0.0)
    return sw

# The whole body, under clothing too: the proxies' delete lists cover everything a garment hides, and deleting it left
# the body as head, hands and feet, so a loose collar, cuff or hem opened onto a void. Keep every face at its true
# shape. Each garment instead gets a shrink mask over the body's vertices (exported as the body attribute
# _SHRINK_<GARMENT>, metres along the normal; see README "Outfit shrink masks"): the skin it covers sinks
# `under_shrink` m, plus `under_shrink_bone` m per unit weight of a bone at the joints that bend under tight sleeves
# and trousers, ramping in over `under_ramp` vertex rings from the garment's edge so no step shows at a collar or cuff.
# The game applies the union (max) of the worn garments' masks at load.
BODY_V = H.v.copy()
UNDER = set(deleted)
HIDDEN = set()  # covered skin at least two rings in from a garment's edge: never seen in this outfit, so it may be coarse
MASKS = {}
def rings_in(cover, adj):
    depth = {i: 0 for i in cover if adj.get(i, set()) - cover}; ring = set(depth); d = 0
    while ring:
        d += 1; ring = {j for i in ring for j in adj.get(i, ()) if j in cover and j not in depth}
        for j in ring: depth[j] = d
    return depth
if spec.get('full_body'):
    deleted = set()
    adj = adjacency([H.base.f[k] for k in H.body_faces])
    amt = np.full(len(BODY_V), float(spec.get('under_shrink', 0.0)))
    for b, extra in spec.get('under_shrink_bone', {}).items():
        if b in weights: vw = weights[b]; amt[vw[:, 0].astype(int)] += extra * vw[:, 1]
    ramp = max(1, spec.get('under_ramp', 3))
    from scipy.spatial import cKDTree
    nrm = vnormals(BODY_V, [H.base.f[k] for k in H.body_faces])
    margin = spec.get('under_margin', 0.0)
    # what each garment covers: its .mhclo delete list where it has one, and (for cloth, `cover_names`) every body
    # vertex the garment's surface lies over (under_cloth). Many community garments ship no delete list at all, and the
    # delete lists that exist stop short of the cloth's edge, so skin they leave out poked through in single specks.
    import re
    CN = re.compile(spec.get('cover_names', '^(suit|shirt|shoes|hat)'))
    COV = {}
    for p, ps in zip(proxies, spec['proxies']):
        nm = ps.get('name', p.name); off = under_cloth(BODY_V, nrm, p) if CN.match(nm) else np.full(len(BODY_V), np.nan)
        cov = set(np.flatnonzero(~np.isnan(off)).tolist()) | set(p.delete)
        # close pinholes: a vertex whose neighbours are all (but one) covered is covered, at their mean offset
        for _ in range(2):
            add = {i for c in cov for i in adj.get(c, ()) if i not in cov and len(adj[i] - cov) <= 2}
            for i in add:
                o = [off[j] for j in adj[i] if j in cov and not np.isnan(off[j])]
                if o: off[i] = float(np.mean(o))
            cov |= add
        if cov: COV[nm] = (cov, off, p)
    UNDER = set().union(*[c for c, _, _ in COV.values()]) if COV else set()
    # never sink a vertex more than `under_thick` of the body's own thickness there (a ray cast inward), so thin parts
    # such as toes and fingers can't sink through themselves and out the other side
    tree = BVHTree.FromPolygons([tuple(x) for x in BODY_V], [tuple(H.base.f[k]) for k in H.body_faces])
    thick = np.full(len(BODY_V), np.inf)
    for i in sorted(UNDER):
        o = Vector(BODY_V[i] - nrm[i] * 1e-4); hit = tree.ray_cast(o, Vector(-nrm[i]))
        if hit[0] is not None: thick[i] = hit[3]
    cap = np.minimum(spec.get('shrink_scale', 0.02), spec.get('under_thick', 1.0) * thick)
    for nm, (cov, off, p) in COV.items():
        depth = rings_in(cov, adj); m = MASKS.setdefault(nm, np.zeros(len(BODY_V)))
        ids = np.array(sorted(depth))
        # sink far enough to sit `under_margin` m behind the garment's surface at rest (a sleeve inside the arm, a shoe's
        # toe); delete-list skin the ray missed measures against the nearest garment vertex
        gn = vnormals(p.v, p.obj.f); _, near = cKDTree(p.v).query(BODY_V[ids])
        need = np.where(np.isnan(off[ids]), np.einsum('ij,ij->i', BODY_V[ids] - p.v[near], gn[near]), -off[ids]) + margin
        for i, d, nd in zip(ids, (depth[i] for i in ids), need):
            m[i] = max(m[i], min(cap[i], max(amt[i], nd)) * min(1.0, (d + 1) / ramp))
    HIDDEN = {i for i, d in rings_in(UNDER, adj).items() if d >= 2}
    # covered skin moves with its garment: skin close under a garment (within `follow_reach` m) takes that garment's
    # bone weights at the nearest cloth points, eased in over `follow_ramp` rings from the cover's edge. MakeHuman
    # weights each garment from a few reference vertices, so cloth and skin drift apart by a centimetre or more at the
    # elbows and hips, and a sunk vertex still came out through the cloth mid-stride. Nothing under cloth is seen, so
    # the skin may bend like the cloth.
    FR, FRAMP = spec.get('follow_reach', 0.02), max(1, spec.get('follow_ramp', 2))
    best = np.full(len(BODY_V), np.inf); FOLLOW_W = {}
    for nm, (cov, off, p) in COV.items():
        depth = rings_in(cov, adj); gw = garment_weights(p); tree_g = cKDTree(p.v)
        ids = np.array([i for i in depth if not np.isnan(off[i]) and abs(off[i]) < FR and abs(off[i]) < best[i]])
        if not len(ids): continue
        dd, nn = tree_g.query(BODY_V[ids], k=3); wk = 1 / np.maximum(dd, 1e-5); wk /= wk.sum(1, keepdims=True)
        a = np.array([min(1.0, depth[i] / FRAMP) for i in ids])
        for k, i in enumerate(ids):
            best[i] = abs(off[i]); FOLLOW_W[i] = (a[k], {b: float((w[nn[k]] * wk[k]).sum()) for b, w in gw.items()})
    print('skin following its garment', len(FOLLOW_W), 'verts')
    # closed footwear: nothing inside a shoe can be seen, and kept foot skin bends out through the sole when the toes
    # flex in the mocap. Delete what lies `closed_keep` rings or more inside these garments (the ankle stays).
    for p, ps in zip(proxies, spec['proxies']):
        if ps.get('name') in spec.get('closed', ()) and p.delete:
            deleted |= {i for i, d in rings_in(set(p.delete), adj).items() if d >= spec.get('closed_keep', 3)}
    print('full body; shrink masks', {k: int((v > 0).sum()) for k, v in MASKS.items()}, 'deleted inside closed footwear', len(deleted))

def image(path):
    if not path: return None
    return bpy.data.images.load(path, check_existing=True)

def bump_to_normal(path, strength=3.0):
    from PIL import Image
    out = os.path.join(TEXDIR, os.path.basename(path).rsplit('.', 1)[0] + '_n.png')
    if os.path.exists(out): return out
    h = np.asarray(Image.open(path).convert('L'), dtype=np.float32) / 255.0
    gx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * strength; gy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * strength
    n = np.dstack([-gx, gy, np.ones_like(h)]); n /= np.linalg.norm(n, axis=2, keepdims=True)
    Image.fromarray(((n * 0.5 + 0.5) * 255).astype(np.uint8)).save(out); return out

def cutout_texture(path):
    """Hair/brow cut-out textures: fill the colour of transparent texels from the nearest opaque one. The packs paint
    the empty area magenta or black, and texture filtering and mipmaps blend that into every strand edge (pink fringes)."""
    from PIL import Image
    from scipy import ndimage
    out = os.path.join(TEXDIR, os.path.basename(path).rsplit('.', 1)[0] + '_cut.png')
    if os.path.exists(out): return out
    im = Image.open(path).convert('RGBA'); tm = spec.get('tex_max', 1024)
    if max(im.size) > tm: k = tm / max(im.size); im = im.resize((max(1, round(im.size[0] * k)), max(1, round(im.size[1] * k))), Image.LANCZOS)
    a = np.asarray(im).copy(); solid = a[..., 3] > spec.get('cutout_solid', 128)
    if solid.any() and not solid.all():
        _, (iy, ix) = ndimage.distance_transform_edt(~solid, return_indices=True)
        a[..., :3] = a[iy, ix, :3]
    Image.fromarray(a).save(out); return out

def material(name, mat, alpha=False):
    m = bpy.data.materials.new(name); m.use_nodes = True
    nt = m.node_tree; bsdf = nt.nodes['Principled BSDF']
    bsdf.inputs['Roughness'].default_value = mat.get('_rough', 0.7)
    bsdf.inputs['Specular IOR Level'].default_value = mat.get('_spec', 0.35)
    d = image(cutout_texture(mat['diffuseTexture']) if alpha and mat.get('diffuseTexture') else mat.get('diffuseTexture'))
    if d:
        tn = nt.nodes.new('ShaderNodeTexImage'); tn.image = d
        nt.links.new(tn.outputs['Color'], bsdf.inputs['Base Color'])
        if alpha:
            nt.links.new(tn.outputs['Alpha'], bsdf.inputs['Alpha'])
            m.blend_method = 'HASHED' if hasattr(m, 'blend_method') else None
    else:
        col = [float(x) for x in mat.get('diffuseColor', '0.8 0.8 0.8').split()]
        bsdf.inputs['Base Color'].default_value = (*col, 1)
    if not mat.get('normalmapTexture') and mat.get('bumpmapTexture') is None and mat.get('bumpTexture'):
        mat['bumpmapTexture'] = mat['bumpTexture']
    if not mat.get('normalmapTexture') and mat.get('bumpmapTexture'):
        mat['normalmapTexture'] = bump_to_normal(mat['bumpmapTexture'])
    n = image(mat.get('normalmapTexture'))
    if n:
        n.colorspace_settings.name = 'Non-Color'
        tn = nt.nodes.new('ShaderNodeTexImage'); tn.image = n
        nm = nt.nodes.new('ShaderNodeNormalMap'); nm.inputs['Strength'].default_value = float(mat.get('normalmapIntensity', 1.0))
        nt.links.new(tn.outputs['Color'], nm.inputs['Color']); nt.links.new(nm.outputs['Normal'], bsdf.inputs['Normal'])
    return m

def make_mesh(name, V, faces, fuv, uvs, mat, vgroups, alpha=False, mh=None):
    used = sorted({i for f in faces for i in f}); remap = {o: n for n, o in enumerate(used)}
    me = bpy.data.meshes.new(name)
    me.from_pydata(tb(V[used]).tolist(), [], [[remap[i] for i in f] for f in faces])
    uvl = me.uv_layers.new(name='UVMap')
    li = 0
    for f, ft in zip(faces, fuv):
        for t in ft:
            uvl.data[li].uv = uvs[t] if t >= 0 else (0, 0); li += 1
    for p in me.polygons: p.use_smooth = True
    ob = bpy.data.objects.new(name, me); bpy.context.scene.collection.objects.link(ob)
    me.materials.append(material(name + '_mat', mat, alpha))
    if mh is not None:  # _MHREF / _MHW: base-mesh reference vertices and weights per vertex (stripped into <name>.map.bin when packed)
        for nm, arr in zip(('_MHREF', '_MHW'), mh):
            at = me.attributes.new(nm, 'FLOAT_COLOR', 'POINT'); at.data.foreach_set('color', np.asarray(arr, np.float32)[used].ravel())
    for b, w in vgroups.items():
        vg = ob.vertex_groups.new(name=b)
        for o, n in remap.items():
            if w[o] > 1e-4: vg.add([n], float(w[o]), 'REPLACE')
    return ob

# body
bw = {}
for b, vw in weights.items():
    a = np.zeros(len(H.v)); a[vw[:, 0].astype(int)] = vw[:, 1]; bw[b] = a
for i, (a, gw) in (FOLLOW_W.items() if spec.get('full_body') else ()):
    for b in set(bw) | set(gw):
        if b not in bw: bw[b] = np.zeros(len(H.v))
        bw[b][i] = (1 - a) * bw[b][i] + a * gw.get(b, 0.0)
faces = [H.base.f[k] for k in H.body_faces if not (set(H.base.f[k]) & deleted)]
fuv = [H.base.ft[k] for k in H.body_faces if not (set(H.base.f[k]) & deleted)]
skin = mhmat(os.path.join(spec['assets'], spec['skin'])); skin['_rough'] = 0.5; skin['_spec'] = 0.5
if skin.get('diffuseTexture') and not skin.get('normalmapTexture'): skin['normalmapTexture'] = bump_to_normal(skin['diffuseTexture'], 1.6)
objs = [make_mesh('body', BODY_V, faces, fuv, H.base.vt, skin, bw)]
DEC = spec.get('under_keep')  # fraction of the hidden skin's faces to keep (the rest is collapsed)
if DEC and HIDDEN:
    used = sorted({i for f in faces for i in f}); remap = {o: n for n, o in enumerate(used)}
    ob = objs[0]; vg = ob.vertex_groups.new(name='_hidden'); vg.add([remap[i] for i in HIDDEN if i in remap], 1.0, 'REPLACE')
    frac = sum(1 for f in faces if all(i in HIDDEN for i in f)) / len(faces)
    md = ob.modifiers.new('dec', 'DECIMATE'); md.ratio = 1 - frac * (1 - DEC); md.vertex_group = '_hidden'; md.use_collapse_triangulate = True
    bpy.context.view_layer.objects.active = ob; n0 = len(ob.data.vertices)
    bpy.ops.object.modifier_apply(modifier='dec'); ob.vertex_groups.remove(ob.vertex_groups['_hidden'])
    print('hidden skin decimated', n0, '->', len(ob.data.vertices), 'verts')
BODY_IDS = sorted({i for k in H.body_faces for i in H.base.f[k]})
if True:  # the body's base-mesh vertex for each (possibly decimated) vertex, for morphs and wardrobe fits
    from scipy.spatial import cKDTree
    ob = objs[0]; bv = np.array([v.co[:] for v in ob.data.vertices]); _, nb = cKDTree(tb(BODY_V[BODY_IDS])).query(bv); nb = np.array(BODY_IDS)[nb]
    for nm, arr in (('_MHREF', np.c_[nb, nb, nb, np.zeros(len(nb))]), ('_MHW', np.c_[np.ones(len(nb)), np.zeros((len(nb), 3))])):
        at = ob.data.attributes.new(nm, 'FLOAT_COLOR', 'POINT'); at.data.foreach_set('color', np.asarray(arr, np.float32).ravel())
if MASKS and not spec.get('closet'):  # per-garment shrink masks on the body's (possibly decimated) vertices, from the nearest base vertex
    from scipy.spatial import cKDTree
    ob = objs[0]; bv = np.array([v.co[:] for v in ob.data.vertices]); _, near = cKDTree(tb(BODY_V)).query(bv)
    # a collapsed (decimated) vertex can sit outside the true surface at a tip such as the toes: sink it by that bulge too
    bulge = np.maximum(0.0, np.einsum('ij,ij->i', bv - tb(BODY_V)[near], tb(nrm)[near]))
    # one VEC4 attribute, a channel per garment (8-bit once packed): value = metres / shrink_scale
    SH = sorted(MASKS); assert len(SH) <= 4, ('more than four garments cover skin', SH); SCALE = spec.get('shrink_scale', 0.02)
    col = np.zeros((len(bv), 4), np.float32)
    for c, nm in enumerate(SH): col[:, c] = np.clip((MASKS[nm][near] + bulge * (MASKS[nm][near] > 0)) / SCALE, 0, 1)
    at = ob.data.attributes.new('_SHRINK', 'FLOAT_COLOR', 'POINT'); at.data.foreach_set('color', col.ravel())
    SHRINK_META = {'attr': '_SHRINK', 'channels': SH, 'scale': SCALE}
    ob['shrink_channels'] = ','.join(SH); ob['shrink_scale'] = SCALE  # glTF node extras: the game reads these
hat = next((p for p, ps in zip(proxies, spec['proxies']) if ps.get('hat')), None)
for p, ps in zip(proxies, spec['proxies']):
    if hat is not None and ps.get('under_hat'):
        # per hat and per direction round the head: hair may reach `clip` m above the hat's lowest point in that
        # direction (a cloche needs more) and no higher. Hair above that is pressed down to it rather than cut: cutting
        # whole cards at one height for the whole hat left a bald band under a cocked fedora's high back brim, and hair
        # kept in the crown came out through its pinched, dented top.
        hs = next(q for q in spec['proxies'] if q.get('hat')); clip = hs.get('clip', spec.get('hat_clip', 0.025))
        cx, cz = hat.v[:, 0].mean(), hat.v[:, 2].mean(); NB = spec.get('hat_bins', 24)
        az = lambda P: ((np.arctan2(P[:, 2] - cz, P[:, 0] - cx) + np.pi) / (2 * np.pi) * NB).astype(int) % NB
        rim = np.full(NB, np.inf); hb = az(hat.v)
        for b in range(NB): rim[b] = hat.v[hb == b, 1].min() if (hb == b).any() else np.inf
        rim = np.minimum(rim, np.minimum(np.roll(rim, 1), np.roll(rim, -1)))  # no step between bins
        y0 = rim[az(p.v)] + clip
        # what stands above the hat itself (a ray down meets it and none up: strands out through the crown) is cut
        tq = BVHTree.FromPolygons([tuple(x) for x in hat.v], [tuple(f) for f in hat.obj.f]); up, dn = Vector((0, 1, 0)), Vector((0, -1, 0))
        above = np.array([tq.ray_cast(Vector(x), up)[0] is None and tq.ray_cast(Vector(x), dn)[0] is not None for x in p.v])
        p.v = p.v.copy(); pressed = int((p.v[:, 1] > y0).sum()); p.v[:, 1] = np.minimum(p.v[:, 1], y0)
        keep = [k for k, f in enumerate(p.obj.f) if not above[list(f)].any()]
        print('hair under the hat: pressed', pressed, 'verts; kept', len(keep), 'of', len(p.obj.f), 'faces')
        p.obj.f = [p.obj.f[k] for k in keep]; p.obj.ft = [p.obj.ft[k] for k in keep]
    mf = ps.get('material') or p.material or next((f for f in sorted(os.listdir(p.dir)) if f.endswith('.mhmat')), None)
    m = mhmat(os.path.join(p.dir, mf)) if mf else {'diffuseColor': '0.4 0.35 0.3'}
    m['_rough'] = max(0.85, ps.get('rough', 0.8)) if ps.get('name') in ('suit', 'shirt') else ps.get('rough', 0.8); m['_spec'] = ps.get('spec', 0.15 if ps.get('name') in ('suit', 'shirt') else 0.3)
    sw = garment_weights(p)
    # the MakeHuman fit of every garment vertex (three base-mesh vertices and weights): the game moves garments with the
    # body's morphs through it, and fits any garment to any body (tools/street/README.md "Characters")
    objs.append(make_mesh(ps.get('name', p.name), p.v, p.obj.f, p.obj.ft, p.obj.vt, m, sw, ps.get('alpha', False),
                          mh=(np.c_[p.refs, np.zeros(len(p.v))], np.c_[p.wts, np.zeros(len(p.v))])))
    if 'layer' in ps: objs[-1]['layer'] = ps['layer']  # glTF node extras: which garment is worn over which at the waist

# armature
arm = bpy.data.armatures.new('rig'); rig = bpy.data.objects.new('rig', arm)
bpy.context.scene.collection.objects.link(rig); bpy.context.view_layer.objects.active = rig
bpy.ops.object.mode_set(mode='EDIT')
order = []
def visit(n):
    order.append(n)
    for c, b in bones.items():
        if b['parent'] == n: visit(c)
visit('Hips')
for n in order:
    b = bones[n]; eb = arm.edit_bones.new(n)
    eb.head = Vector(tb(b['head'])); eb.tail = Vector(tb(b['tail']))
    if (eb.tail - eb.head).length < 1e-4: eb.tail = eb.head + Vector((0, 0, 0.02))
    eb.roll = b['roll']
    if b['parent']: eb.parent = arm.edit_bones[b['parent']]
bpy.ops.object.mode_set(mode='OBJECT')
for ob in objs:
    ob.parent = rig; md = ob.modifiers.new('arm', 'ARMATURE'); md.object = rig

# ---------------- ghosts: every base-mesh vertex (helpers included) as a vertex-only mesh, posed with the body, plus
# three copies moved `eps` m along each axis. After the rest-arm repose they give every base vertex's final rest
# position (<name>.base.bin: wardrobe fits) and how the repose turns a small move there (the morph library's deltas).
GH_EPS = 0.01
ghosts = []
for k in range(4):
    V = H.v.copy()
    if k: V[:, [0, 1, 2][k - 1]] += GH_EPS  # Y-up offsets; tb() turns them with everything else
    me = bpy.data.meshes.new(f'_ghost{k}'); me.from_pydata(tb(V).tolist(), [], []); g = bpy.data.objects.new(f'_ghost{k}', me)
    bpy.context.scene.collection.objects.link(g)
    for b, vw in weights.items():
        vg = g.vertex_groups.new(name=b)
        for i, w in zip(vw[:, 0].astype(int), vw[:, 1]):
            if w > 1e-4: vg.add([int(i)], float(w), 'REPLACE')
    g.parent = rig; md = g.modifiers.new('arm', 'ARMATURE'); md.object = rig; ghosts.append(g); objs.append(g)

# ---------------- relaxed rest pose: MakeHuman binds in an A-pose, and linear-blend skinning then bunches the
# shoulder into a raised shelf when the arms hang. Re-pose the arms down (and the clavicles a touch) with
# volume-preserving (dual-quaternion) skinning, bake that into the meshes, and make it the new rest pose.
RA = spec.get('rest_arms')  # target degrees below horizontal for the upper arm
if RA is not None:
    from mathutils import Matrix as M_, Vector as V_
    import math as m_
    bpy.context.view_layer.objects.active = rig; bpy.ops.object.mode_set(mode='POSE')
    def turn(pb, deg, sg):
        h = rig.matrix_world.inverted() @ (rig.matrix_world @ pb.head)
        R = M_.Translation(h) @ M_.Rotation(m_.radians(sg * deg), 4, 'Y') @ M_.Translation(-h)
        pb.matrix = R @ pb.matrix; bpy.context.view_layer.update()
    for side, sg in (('Left', 1), ('Right', -1)):
        cl = rig.pose.bones[side + 'Shoulder']; turn(cl, spec.get('rest_clav', 0.0), sg)
        ua = rig.pose.bones[side + 'Arm']; d = ua.tail - ua.head
        cur = m_.degrees(m_.atan2(-d.z, abs(d.x)))
        turn(ua, RA - cur, sg)
        print('rest arm', side, round(cur, 1), '->', RA)
    bpy.ops.object.mode_set(mode='OBJECT')
    for ob in objs:
        ob.modifiers['arm'].use_deform_preserve_volume = True
        bpy.context.view_layer.objects.active = ob; bpy.ops.object.modifier_apply(modifier='arm')
    bpy.context.view_layer.objects.active = rig; bpy.ops.object.mode_set(mode='POSE')
    bpy.ops.pose.armature_apply(selected=False); bpy.ops.object.mode_set(mode='EDIT')
    for n in order:
        eb = arm.edit_bones[n]; bones[n]['head'] = np.array(eb.head) @ C; bones[n]['tail'] = np.array(eb.tail) @ C
    bpy.ops.object.mode_set(mode='OBJECT')
    for ob in objs:
        md = ob.modifiers.new('arm', 'ARMATURE'); md.object = rig

for g in ghosts: objs.remove(g)
GH = [np.array([v.co[:] for v in g.data.vertices]) for g in ghosts]  # Blender space
for g in ghosts: bpy.data.objects.remove(g, do_unlink=True)
GL = lambda B: np.c_[B[..., 0], B[..., 2], -B[..., 1]]  # Blender Z-up -> glTF Y-up (the exporter's +Y up)
BASE_GL = GL(GH[0])
JR = np.stack([GL(GH[k + 1]) - BASE_GL for k in range(3)], axis=2) / GH_EPS  # d(final glTF) / d(Y-up input), per vertex
# helper geometry (the tights and skirt helpers many garments are fitted to) carries no bone weights: it moves like the
# nearest skin, for the repose, the hand curl and its final rest position
from scipy.spatial import cKDTree as _KD
_body = np.array(sorted({i for k in H.body_faces for i in H.base.f[k]})); _help = np.setdiff1d(np.arange(len(H.v)), _body)
_nb = _body[_KD(H.v[_body]).query(H.v[_help])[1]]
JR[_help] = JR[_nb]; JH = np.array(JH); JH[_help] = JH[_nb]
BASE_GL[_help] = BASE_GL[_nb] + np.einsum('nij,nj->ni', JR[_nb], H.v[_help] - H.v[_nb])
REST = {n: Matrix(arm.bones[n].matrix_local) for n in order}

# ---------------- retarget mocap
CURL = {k: tuple(v) for k, v in spec.get('curl', {}).items()}
FOLLOW = spec.get('follow', {})
KNEE = spec.get('knee_relax', 0.0)
GROUND = spec.get('ground_each_frame', False)
def _rz(deg):
    a = math.radians(deg); c, s_ = math.cos(a), math.sin(a); return np.array([[c, -s_, 0], [s_, c, 0], [0, 0, 1.]])
# legs pivot outward at the hip by a few degrees (Blender space: rotation about the forward axis -Y)
_sp = spec.get('splay', 0.0)
def _ry_b(deg):
    a = math.radians(deg); c, s_ = math.cos(a), math.sin(a); return np.array([[c, 0, s_], [0, 1., 0], [-s_, 0, c]])
SPLAY = {}
for side, sg in (('Left', 1), ('Right', -1)):
    for b in ('UpLeg', 'Leg', 'Foot', 'ToeBase'): SPLAY[side + b] = _ry_b(-sg * _sp)
BMAP = {'LeftHandFinger1': 'LeftHandIndex1', 'RightHandFinger1': 'RightHandIndex1'}
def minarc(a, b):
    a = a / np.linalg.norm(a); b = b / np.linalg.norm(b); v = np.cross(a, b); c = float(a @ b)
    if c < -0.9999: return -np.eye(3)
    K = np.array([[0, -v[2], v[1]], [v[2], 0, -v[0]], [-v[1], v[0], 0]])
    return np.eye(3) + K + K @ K / (1 + c)

def frame(d):
    # bone frame: x along the bone, y toward the character's front (or up for bones that point forward)
    x = d / np.linalg.norm(d); r = np.array([0, 0, 1.]) if abs(x[2]) < 0.8 else np.array([0, 1., 0])
    y = r - (r @ x) * x; y /= np.linalg.norm(y); return np.stack([x, y, np.cross(x, y)], 1)

DAMP = spec.get('damp', {})
def slerp3(A, B, k):
    from scipy.spatial.transform import Rotation as Rr, Slerp
    return Slerp([0, 1], Rr.from_matrix(np.stack([A, B])))([k]).as_matrix()[0]

def child_of(n):
    for c, b in bones.items():
        if b['parent'] == n and b['head_key'] == bones[n]['tail_key']: return c
    return None

def local_rots(bv):
    """Per-frame local rotation matrices from channels (F,J,3,3) and root position (F,3)."""
    D = bv.data; F = len(D); J = len(bv.names); L = np.zeros((F, J, 3, 3)); root = np.zeros((F, 3)); c = 0
    for j in range(J):
        R = np.broadcast_to(np.eye(3), (F, 3, 3)).copy()
        for ch in bv.channels[j]:
            v = D[:, c]; c += 1
            if ch.endswith('position'): root[:, 'XYZ'.index(ch[0])] = v
            else: R = R @ _rot(ch[0], v)
        L[:, j] = R
    return L, root

def fk(bv, L, root):
    F, J = L.shape[:2]; G = np.zeros_like(L); P = np.zeros((F, J, 3))
    for j in range(J):
        p = bv.parent[j]
        if p < 0: G[:, j] = L[:, j]; P[:, j] = root
        else: G[:, j] = G[:, p] @ L[:, j]; P[:, j] = P[:, p] + np.einsum('fij,j->fi', G[:, p], bv.offset[j])
    return G, P

def quat(Ms):
    from scipy.spatial.transform import Rotation as Rr
    return Rr.from_matrix(Ms).as_quat()

def slerp_mats(A, B, w):
    from scipy.spatial.transform import Rotation as Rr, Slerp
    out = np.zeros_like(A)
    for k in range(len(A)):
        r = Rr.from_matrix(np.stack([A[k], B[k]])); out[k] = Slerp([0, 1], r)([w]).as_matrix()[0]
    return out

def yaw_of(R):
    f = R @ np.array([0, 0, 1.]); return math.atan2(f[0], f[2])

MOVING = ('walk', 'run')  # kinds that travel: straight-line loop search, foot locking, a ground speed

def prepare(clip):
    bv = BVH(os.path.join(spec['mocap'], clip['file']))
    L, root = local_rots(bv)
    fps_in = 1 / bv.dt; step = max(1, round(fps_in / 30)); fps = fps_in / step
    s0, s1 = clip.get('range', [0, len(L)])
    L = L[s0:s1:step]; root = root[s0:s1:step]
    F = len(L)
    feat = np.concatenate([L[:, 1:].reshape(F, -1), np.gradient(L[:, 1:].reshape(F, -1), axis=0) * 0.5], 1)
    lo, hi = [int(x * fps) for x in clip.get('period', [0.9, 1.4])]
    K = int(clip.get('blend', 0.25) * fps)
    best = None
    legL = abs((bv.offset[bv.idx['LeftUpLeg']] + bv.offset[bv.idx['LeftLeg']] + bv.offset[bv.idx['LeftFoot']])[1])
    walking = clip.get('kind') in MOVING
    for a in range(K, F - lo):
        for b in range(a + lo, min(F, a + hi + 1)):
            if walking:
                dv = root[b, [0, 2]] - root[a, [0, 2]]; dist = np.linalg.norm(dv)
                if dist < clip.get('min_pace', 0.45) * legL * (b - a) / fps: continue           # must actually be walking
                mid = root[(a + b) // 2, [0, 2]] - root[a, [0, 2]]
                if abs((dv[0] * mid[1] - dv[1] * mid[0]) / dist) > 0.06 * legL: continue  # and walking straight
            d = np.linalg.norm(feat[a] - feat[b]) + 0.02 * abs(root[a, 1] - root[b, 1])
            if best is None or d < best[0]: best = (d, a, b)
    _, a, b = best
    seg = slice(a, b + 1); Ls = L[seg].copy(); rs = root[seg].copy(); n = len(Ls)
    # crossfade the last K frames toward the frames just before the loop start so frame n-1 == frame 0
    for i in range(K):
        w = (i + 1) / K; t = n - K + i; src = a - K + i + 1
        Ls[t] = slerp_mats(Ls[t], L[src], w)
        rs[t, 1] = rs[t, 1] * (1 - w) + root[src, 1] * w
    trend = rs[-1] - rs[0]; trend[1] = 0
    dist = np.linalg.norm(trend)
    moving = clip.get('kind') in MOVING
    yaw = math.atan2(trend[0], trend[2]) if moving and dist > 1 else yaw_of(Ls[0, 0])
    Ry = _rot('Y', np.array([-math.degrees(yaw)]))[0]
    Ls[:, 0] = Ry @ Ls[:, 0]
    rs = rs @ Ry.T
    lin = np.linspace(0, 1, n)[:, None] * (rs[-1] - rs[0]) if moving else (rs[-1] - rs[0]) * 0
    rs_in = rs - rs[0] - lin; rs_in[:, 1] = rs[:, 1]
    if not moving: rs_in[:, [0, 2]] -= rs_in[:, [0, 2]].mean(0)
    return bv, Ls[:-1], rs_in[:-1], fps, (dist if moving else 0.0) / ((n - 1) / fps), (a, b)

def apply_action(name, bv, Ls, rs, lock_speed=0.0, clip=None):
    clip = clip or {}
    run = clip.get('kind') == 'run'
    G, P = fk(bv, Ls, rs)
    hip_bvh = bv.offset[bv.idx['LeftUpLeg']] + bv.offset[bv.idx['LeftLeg']] + bv.offset[bv.idx['LeftFoot']]
    hip_tgt = bones['LeftUpLeg']['head'][1] - bones['LeftFoot']['head'][1]
    # BVH units -> metres by matching leg length to the target
    scale = hip_tgt / abs(hip_bvh[1])
    # each target bone's rest->T-pose alignment (Y-up space)
    A = {}
    for n in order:
        src = FOLLOW.get(n, n)
        j = bv.idx.get(BMAP.get(src, src))
        if j is None: continue
        c = child_of(src); dt = bones[n]['tail'] - bones[n]['head']
        ds = bv.rest_dir(j, BMAP.get(c, c) if c else None)
        A[n] = frame(ds) @ frame(dt).T if ds is not None and np.linalg.norm(dt) > 1e-6 else np.eye(3)
    rig.animation_data_create()
    act = bpy.data.actions.new(name); rig.animation_data.action = act
    pbs = rig.pose.bones
    for pb in pbs: pb.rotation_mode = 'QUATERNION'
    F = len(Ls)
    frames = []
    for f in range(F):
        pose = {}
        for n in order:
            src = FOLLOW.get(n, n); j = bv.idx.get(BMAP.get(src, src)); par = bones[n]['parent']
            Dl = (G[f, j] @ A[n]) if j is not None else None
            if Dl is None: Db = pose[par][1] if par else np.eye(3)
            else: Db = C @ Dl @ C.T
            if n in DAMP and par: Db = slerp3(pose[par][1], Db, DAMP[n])
            if n in SPLAY: Db = SPLAY[n] @ Db
            if n in ('LeftLeg', 'RightLeg') and KNEE:
                Pd = pose[par][1]; Rrel = Pd.T @ Db
                th = math.degrees(math.acos(max(-1, min(1, (np.trace(Rrel) - 1) / 2))))
                if th > 1e-3:
                    new = max(0.0, th - KNEE * min(1.0, th / 20.0)); Db = slerp3(Pd, Db, new / th)
            if not par: head = tb(P[f, bv.idx['Hips']] * scale)
            else:
                ph, pD = pose[par]
                head = ph + pD @ (np.array(REST[n].translation) - np.array(REST[par].translation))
            pose[n] = (head, Db)
        frames.append(pose)
    # put the feet on the ground: lowest toe over the clip sits at its rest height
    toe = lambda n: np.array(REST[n].translation)[2]
    if GROUND:
        # each frame: the lowest foot point (ankle or toe, against its rest height) touches the ground
        rest = {k: toe(k) for k in ('LeftToeBase', 'RightToeBase', 'LeftFoot', 'RightFoot')}
        lifts = np.array([max(rest[k] - fr[k][0][2] for k in rest) for fr in frames])
        if run:
            # a run has a flight phase: grounding every frame would pull the body down until a foot touched,
            # flattening the bounce. Ground only the frames where a foot is down (lift within `flight` of the
            # clip's lowest pose) and carry the lift across the airborne frames (loop-aware interpolation).
            down = lifts > lifts.max() - clip.get('flight', 0.04)
            n_ = len(lifts); ii = np.flatnonzero(down)
            xs = np.concatenate([ii - n_, ii, ii + n_]); ys = np.tile(lifts[ii], 3)
            lifts = np.interp(np.arange(n_), xs, ys)
        lifts = np.convolve(np.concatenate([lifts[-2:], lifts, lifts[:2]]), np.ones(5) / 5, 'valid')  # loop-aware smoothing
        for fr, l in zip(frames, lifts):
            for n in fr: fr[n] = (fr[n][0] + np.array([0, 0, l]), fr[n][1])
    else:
        lows = min(min(fr['LeftToeBase'][0][2], fr['RightToeBase'][0][2]) for fr in frames)
        lift = min(toe('LeftToeBase'), toe('RightToeBase')) - lows
        for fr in frames:
            for n in fr: fr[n] = (fr[n][0] + np.array([0, 0, lift]), fr[n][1])
    # foot locking: while a foot is planted it moves back at exactly the walking speed; two-bone IK on the leg
    if lock_speed and lock_speed > 0:
        back = np.array([0, 1.0, 0])  # character faces Blender -Y, so planted feet travel toward +Y
        restR = {k: np.array(REST[k].translation) for k in REST}
        for side in ('Left', 'Right'):
            U, K, Fo, T = side + 'UpLeg', side + 'Leg', side + 'Foot', side + 'ToeBase'
            l1 = np.linalg.norm(restR[K] - restR[U]); l2 = np.linalg.norm(restR[Fo] - restR[K])
            A = np.array([fr[Fo][0] for fr in frames]); h = A[:, 2]
            floor = h.min(); contact = h < floor + min(clip.get('contact', 0.06), max(0.025, 0.25 * (h.max() - floor)))
            ramp_n = clip.get('lock_ramp', 3.0)  # frames to ease in/out of a lock (a run's stance is only ~6 frames)
            n = len(frames); w = np.zeros(n); target = A.copy()
            # contact runs (loop aware: unroll twice)
            idx = list(range(n)) * 2; runs = []; i = 0
            while i < 2 * n:
                if contact[idx[i]]:
                    j = i
                    while j < 2 * n and contact[idx[j]]: j += 1
                    runs.append((i, j)); i = j
                else: i += 1
            done = set()
            for a, b in runs:
                if (b - a) >= 2 * n - 1: continue
                anchor = A[idx[a]].copy(); mid = (a + b) / 2
                for t in range(a, b):
                    f = idx[t]
                    if f in done: continue
                    tgt = anchor + back * (t - a) / 30.0 * lock_speed
                    # anchor the run around its middle so the lock doesn't drift toward one end
                    tgt = tgt + back * ((A[idx[int(mid)]] - anchor) @ back - (int(mid) - a) / 30.0 * lock_speed)
                    tgt[2] = A[f][2]
                    ramp = min(1.0, (t - a + 1) / ramp_n, (b - t) / ramp_n)
                    target[f] = A[f] + (tgt - A[f]) * ramp; done.add(f)
            for f, fr in enumerate(frames):
                if np.allclose(target[f], A[f]): continue
                H = fr[U][0]; Kp = fr[K][0]; Tg = target[f]
                d = np.linalg.norm(Tg - H); d = min(d, l1 + l2 - 1e-4)
                axis = (Tg - H) / max(1e-6, np.linalg.norm(Tg - H))
                pole = Kp - H; pole = pole - (pole @ axis) * axis; pole /= max(1e-6, np.linalg.norm(pole))
                x = (l1 * l1 - l2 * l2 + d * d) / (2 * d); y = math.sqrt(max(0.0, l1 * l1 - x * x))
                Kn = H + axis * x + pole * y
                Tn = H + axis * d
                def rot_between(a_, b_):
                    a_ = a_ / np.linalg.norm(a_); b_ = b_ / np.linalg.norm(b_); return minarc(a_, b_)
                r1 = rot_between(Kp - H, Kn - H); r2 = rot_between(fr[Fo][0] - Kp, Tn - Kn)
                fr[U] = (H, r1 @ fr[U][1]); fr[K] = (Kn, r2 @ fr[K][1])
                toe_off = fr[T][0] - fr[Fo][0]
                fr[Fo] = (Tn, fr[Fo][1]); fr[T] = (Tn + toe_off, fr[T][1])
    # knee plane: mocap knees roll around the thigh axis (and retargeting onto a different hip width adds to it), so
    # from the front the knees bow in or out. Turn each thigh+shin about the hip->ankle axis until the knee sits in the
    # plane through hip and ankle that holds the body's forward direction (a forward pole vector): seen from the front,
    # the knee then stays on the hip-ankle line. Ankle and foot stay put, so foot locking and grounding are untouched.
    # `knee_plane` (0..1) is how much of the roll to remove; `knee_plane_max` caps the turn.
    KP = clip.get('knee_plane', spec.get('knee_plane', 0.0)) if clip.get('kind') in MOVING else 0.0
    if KP:
        f = np.array([0, -1.0, 0])  # character forward (Blender -Y); planted feet travel toward +Y
        lim = math.radians(clip.get('knee_plane_max', spec.get('knee_plane_max', 30.0)))
        for side in ('Left', 'Right'):
            U, K, Fo = side + 'UpLeg', side + 'Leg', side + 'Foot'
            for fr in frames:
                H = fr[U][0]; Kp = fr[K][0]; Ap = fr[Fo][0]
                ax = Ap - H; L_ = np.linalg.norm(ax)
                if L_ < 1e-6: continue
                ax = ax / L_
                fp = f - (f @ ax) * ax; kp = (Kp - H) - ((Kp - H) @ ax) * ax
                if np.linalg.norm(fp) < 1e-6 or np.linalg.norm(kp) < 0.005: continue  # straight leg: no knee to aim
                fp /= np.linalg.norm(fp); kpn = kp / np.linalg.norm(kp)
                th = max(-lim, min(lim, math.atan2(np.cross(kpn, fp) @ ax, kpn @ fp))) * KP
                c_, s_ = math.cos(th), math.sin(th); Kx = np.array([[0, -ax[2], ax[1]], [ax[2], 0, -ax[0]], [-ax[1], ax[0], 0]])
                Rk = np.eye(3) + s_ * Kx + (1 - c_) * Kx @ Kx
                fr[U] = (H, Rk @ fr[U][1]); fr[K] = (H + Rk @ (Kp - H), Rk @ fr[K][1])
    # ground speed from the planted foot (Blender -Y is forward after glTF export? measure along the walk axis by magnitude)
    fh = {k: np.array([fr[k][0] for fr in frames]) for k in ('LeftFoot', 'RightFoot')}
    sp = []
    for k, arr in fh.items():
        h = arr[:, 2]; v = np.linalg.norm(np.diff(arr[:, :2], axis=0, append=arr[:1, :2]), axis=1) * 30
        low = h < np.percentile(h, 30); sp += list(v[low])
    meas = float(np.median(sp)) if sp else 0.0
    if lock_speed and lock_speed > 0: meas = float(lock_speed)
    def mat4(R, t): return Matrix(np.block([[R, t[:, None]], [np.zeros((1, 3)), np.ones((1, 1))]]).tolist())
    for f, pose in enumerate(frames):
        for n in order:
            head, Db = pose[n]
            M = mat4(Db @ np.array(REST[n].to_3x3()), head)
            par = bones[n]['parent']
            if par:
                ph, pD = pose[par]
                basis = (mat4(pD @ np.array(REST[par].to_3x3()), ph) @ REST[par].inverted() @ REST[n]).inverted() @ M
            else:
                basis = REST[n].inverted() @ M
            pb = pbs[n]
            loc, rot, _ = basis.decompose()
            if n in CURL: rot = rot @ Quaternion(Vector(CURL[n][0]), math.radians(CURL[n][1]))
            pb.rotation_quaternion = rot
            pb.keyframe_insert('rotation_quaternion', frame=f)
            if not par:
                pb.location = loc; pb.keyframe_insert('location', frame=f)
    return act, scale, meas

meta = {'clips': {}}
if MASKS and not spec.get('closet'): meta['shrink'] = SHRINK_META
acts = []
for cname, clip in spec['clips'].items():
    bv, Ls, rs, fps, speed, ab = prepare(clip)
    hip_bvh = bv.offset[bv.idx['LeftUpLeg']] + bv.offset[bv.idx['LeftLeg']] + bv.offset[bv.idx['LeftFoot']]
    sc0 = (bones['LeftUpLeg']['head'][1] - bones['LeftFoot']['head'][1]) / abs(hip_bvh[1])
    act, scale, meas = apply_action(cname, bv, Ls, rs, speed * sc0 if clip.get('kind') in MOVING else 0.0, clip)
    act.use_fake_user = True
    tr = rig.animation_data.nla_tracks.new(); tr.name = cname; tr.strips.new(cname, 0, act)
    rig.animation_data.action = None
    meta['clips'][cname] = dict(frames=len(Ls), fps=fps, speed=meas if clip.get('kind') in MOVING else 0.0, root_speed=speed * scale, src=clip['file'], loop=list(map(int, ab)))
    print('clip', cname, len(Ls), 'frames', round(speed * scale, 3), 'root m/s', round(meas, 3), 'foot m/s')

bpy.context.scene.render.fps = 30
TEXMAX = spec.get('tex_max', 1024)
for img in bpy.data.images:
    if img.size[0] > TEXMAX or img.size[1] > TEXMAX:
        k = TEXMAX / max(img.size[0], img.size[1]); img.scale(max(1, int(img.size[0] * k)), max(1, int(img.size[1] * k)))
if spec.get('closet'): bpy.data.objects.remove(objs[0], do_unlink=True)  # the closet ships garments only; the body is in base.bin
bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', export_animation_mode='NLA_TRACKS', export_force_sampling=True,
                          export_image_format='WEBP', export_image_quality=82, export_skins=True, export_yup=True,
                          export_apply=False, export_morph=False, export_attributes=True, export_vertex_color='NONE', export_extras=True)
# ---------------- <name>.base.bin: every base-mesh vertex's final rest position (int16, metres * q) and, per garment, its
# shrink mask over the base vertices (uint8, value / 255 * shrink_scale m): what fitting any garment to this body needs
BQ = 16384; NB = len(BASE_GL); SH_ALL = sorted(MASKS); SC_ALL = spec.get('shrink_scale', 0.02)
with open(OUT.replace('.glb', '.base.bin'), 'wb') as fh:
    fh.write(np.clip(np.round(BASE_GL * BQ), -32767, 32767).astype('<i2').tobytes())
    for nm in SH_ALL: fh.write(np.clip(np.round(MASKS[nm] / SC_ALL * 255), 0, 255).astype(np.uint8).tobytes())
meta['base'] = {'count': NB, 'q': BQ, 'masks': SH_ALL, 'shrink_scale': SC_ALL, 'body': [int(BODY_IDS[0]), int(BODY_IDS[-1])]}

# ---------------- the morph library (spec `morph_lib`, built once on the canonical body): every target the character
# controls name, as sparse glTF morph targets over the base mesh's vertices, in the final rest space (the hand curl and
# the rest-arm repose applied to each delta through JH and JR), plus each target's joint moves (mesh extras).
ML = spec.get('morph_lib')
if ML:
    from mhlib import load_target
    N = len(H.v); body_ids = np.array(BODY_IDS)
    def tfile(name):
        for base in [os.path.join(spec['mpfb_data'], 'targets'), *ML.get('dirs', [])]:
            for ext in ('.target.gz', '.target'):
                f = os.path.join(base, name + ext)
                if os.path.exists(f): return f
        raise FileNotFoundError(name)
    def dense(name):
        if name in ML.get('composite', {}): return sum(w * dense(t) for w, t in ML['composite'][name])
        if name == 'synth/ear-elf':  # elf tips: each ear's upper rim drawn up and back, more toward the top (MH units)
            out = np.zeros((N, 3))
            for sd in 'lr':
                ids = load_target(tfile(f'ears/{sd}-ear-shape-pointed'))[0]; P = H.v_mh[ids]; c = P.mean(0)
                h = np.clip((P[:, 1] - c[1]) / max(1e-6, P[:, 1].max() - c[1]), 0, 1) ** 2
                out[ids] += h[:, None] * np.array(ML.get('elf', [0, 0.35, -0.22]))
            return out
        i, d = load_target(tfile(name)); out = np.zeros((N, 3))
        if len(i): out[i] = d
        return out
    rig = json.load(open(os.path.join(spec['mpfb_data'], 'rigs', 'standard', 'rig.cmu_mb.json')))
    jtree = cKDTree(H.v[body_ids])
    jsets = {}
    for n, b in rig.items():
        hs = b['head']; ids = sorted(H.groups[hs['cube_name']]) if hs['strategy'] == 'CUBE' else hs['vertex_indices']
        jsets[n] = (np.array(ids), body_ids[jtree.query(H.v[ids].mean(0))[1]])
    names, blobs, joints, entries, scales = [], [], {}, 0, []
    DENSE = {}; alias = {}
    for name in ML['targets']:
        Dm = dense(name) * 0.1
        D = np.einsum('nij,nj->ni', JR, np.einsum('nij,nj->ni', JH, Dm))
        # an incr/decr pair that are each other's negative is stored once: the other is an alias (extras targetAlias)
        for a_, b_ in (('-decr', '-incr'), ('-down', '-up'), ('-in', '-out'), ('-backward', '-forward')):
            twin = name[:-len(a_)] + b_ if name.endswith(a_) else None
            if twin in DENSE and np.abs(D[body_ids] + DENSE[twin][body_ids]).max() < max(ML.get('alias_tol', 1.5e-3), ML.get('alias_rel', 0.0) * np.abs(DENSE[twin][body_ids]).max()): alias[name] = [twin, -1]; break
        DENSE[name] = D
        names.append(name); blobs.append(None); scales.append(0)
        jd = {}
        for n, (ids, near) in jsets.items():
            v = JR[near] @ (JH[near] @ Dm[ids].mean(0))
            if np.linalg.norm(v) > 5e-4: jd[n] = [round(float(x), 4) for x in v]  # 0.1 mm
        if jd: joints[name] = jd
    # the body's vertices only (garments follow through the body: web/character/build.js), moves under min_delta dropped,
    # values normalized int8 with a scale per target (mesh extras `targetScales`: metres at 1.0). An incr/decr pair
    # shares one sparse index list over both supports (two accessors may point at one indices bufferView).
    supp = {n: set(body_ids[np.linalg.norm(DENSE[n][body_ids], axis=1) > ML.get('min_delta', 1e-3)].tolist()) for n in names if n not in alias}
    PAIRS = (('-decr', '-incr'), ('-down', '-up'), ('-in', '-out'), ('-backward', '-forward'), ('-concave', '-convex'), ('-compress', '-uncompress'))
    def twin_of(n):
        for a_, b_ in PAIRS:
            for x, y in ((a_, b_), (b_, a_)):
                if n.endswith(x) and n[:-len(x)] + y in supp: return n[:-len(x)] + y
        return None
    group = {}
    for k, n in enumerate(names):
        if n in alias: continue
        t = twin_of(n); key = min(n, t) if t else n
        group[n] = key
    keys = {}
    for n, key in group.items(): keys.setdefault(key, set()).update(supp[n])
    for k, n in enumerate(names):
        if n in alias: continue
        keep = np.array(sorted(keys[group[n]]), dtype=np.int64); D = DENSE[n]
        ts = float(np.abs(D[keep]).max()) if len(keep) else 1.0
        blobs[k] = (group[n], keep.astype('<u2'), np.clip(np.round(D[keep] / max(ts, 1e-9) * 127), -127, 127).astype('i1')); scales[k] = round(ts, 6); entries += len(keep)
    buf = bytearray(); views = []; accs = []
    def view(b):
        while len(buf) % 4: buf.append(0)
        views.append({'buffer': 0, 'byteOffset': len(buf), 'byteLength': len(b)}); buf.extend(b); return len(views) - 1
    MS = ML.get('scale', 2.0); base = np.clip(np.round(BASE_GL / MS * 32767), -32767, 32767).astype('<i2')
    accs.append({'bufferView': view(base.tobytes()), 'componentType': 5122, 'normalized': True, 'count': N, 'type': 'VEC3', 'min': base.min(0).tolist(), 'max': base.max(0).tolist()})
    tg = []
    iview = {}
    for b in blobs:
        gk, idx, val = b if b else (None, np.zeros(0, '<u2'), np.zeros((0, 3), 'i1'))
        a = {'componentType': 5120, 'normalized': True, 'count': N, 'type': 'VEC3', 'min': np.minimum(0, val.min(0) if len(val) else 0).tolist(), 'max': np.maximum(0, val.max(0) if len(val) else 0).tolist()}
        if len(idx):
            if gk not in iview: iview[gk] = view(idx.tobytes())
            a['sparse'] = {'count': len(idx), 'indices': {'bufferView': iview[gk], 'componentType': 5123}, 'values': {'bufferView': view(val.tobytes())}}
        accs.append(a); tg.append({'POSITION': len(accs) - 1})
    od = ML['out']; os.makedirs(od, exist_ok=True); stem = ML.get('name', 'morphs')
    open(os.path.join(od, stem + '.bin'), 'wb').write(bytes(buf))
    g = {'asset': {'version': '2.0', 'generator': 'world_builder tools/street/build_human.py morph_lib'}, 'scene': 0, 'scenes': [{'nodes': [0]}],
         'nodes': [{'name': 'morphs', 'mesh': 0, 'scale': [MS, MS, MS]}], 'extensionsUsed': ['KHR_mesh_quantization'], 'extensionsRequired': ['KHR_mesh_quantization'], 'buffers': [{'uri': stem + '.bin', 'byteLength': len(buf)}], 'bufferViews': views, 'accessors': accs,
         'meshes': [{'name': 'base', 'primitives': [{'attributes': {'POSITION': 0}, 'mode': 0, 'targets': tg}], 'weights': [0] * len(tg),
                     'extras': {'targetNames': names, 'targetScales': scales, 'targetAlias': alias, 'joints': joints, 'vertices': N, 'body': [int(body_ids[0]), int(body_ids[-1])]}}]}
    json.dump(g, open(os.path.join(od, stem + '.gltf'), 'w'), separators=(',', ':'))
    print('morph library', len(names), 'targets', entries, 'entries', len(alias), 'aliased', len(buf) // 1024, 'KB')
json.dump(meta, open(OUT.replace('.glb', '.json'), 'w'), indent=1)
print('wrote', OUT, os.path.getsize(OUT) // 1024, 'KB')
