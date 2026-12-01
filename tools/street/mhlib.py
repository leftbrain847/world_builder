"""MakeHuman data (CC0) read as plain data: base mesh, targets, rig, weights, mhclo proxies.
No MakeHuman/MPFB code is executed; we only parse their published file formats.
Space: MakeHuman Y-up, decimetres. Everything returned here is converted to metres, Y-up, feet on y=0.
"""
import gzip, json, os
import numpy as np

class Obj:
    def __init__(self, path):
        V, VT, F, FT, G = [], [], [], [], []
        g = None
        for ln in open(path, encoding='utf-8', errors='ignore'):
            if ln.startswith('v '): V.append([float(x) for x in ln.split()[1:4]])
            elif ln.startswith('vt '): VT.append([float(x) for x in ln.split()[1:3]])
            elif ln.startswith('g '): g = ln.split(None, 1)[1].strip()
            elif ln.startswith('f '):
                vs, ts = [], []
                for tok in ln.split()[1:]:
                    p = tok.split('/')
                    vs.append(int(p[0]) - 1); ts.append(int(p[1]) - 1 if len(p) > 1 and p[1] else -1)
                F.append(vs); FT.append(ts); G.append(g)
        self.v = np.array(V, float); self.vt = np.array(VT, float) if VT else np.zeros((0, 2))
        self.f, self.ft, self.g = F, FT, G

def load_target(path):
    op = gzip.open if path.endswith('.gz') else open
    idx, d = [], []
    with op(path, 'rt') as fh:
        for ln in fh:
            p = ln.split()
            if len(p) == 4 and not ln.startswith('#'):
                idx.append(int(p[0])); d.append([float(x) for x in p[1:]])
    return np.array(idx, int), np.array(d, float)

class Human:
    def __init__(self, data, targets):
        """data: mpfb data dir. targets: list of (relative target path, weight)."""
        self.data = data
        self.base = Obj(os.path.join(data, '3dobjs', 'base.obj'))
        v = self.base.v.copy()
        for rel, w in targets:
            i, d = load_target(os.path.join(data, 'targets', rel))
            if len(i): v[i] += w * d
        self.v_mh = v  # MakeHuman units, used for proxy fitting
        body = [k for k, g in enumerate(self.base.g) if g == 'body']
        used = sorted({i for k in body for i in self.base.f[k]})
        lo = v[used, 1].min()
        self.lift = -lo
        self.v = (v + [0, self.lift, 0]) * 0.1
        self.body_faces = body
        self.groups = {}
        for k, g in enumerate(self.base.g):
            self.groups.setdefault(g, set()).update(self.base.f[k])

    def joint(self, spec):
        if spec['strategy'] == 'CUBE':
            ids = sorted(self.groups[spec['cube_name']])
        else:
            ids = spec['vertex_indices']
        return self.v[ids].mean(0)

    def rig(self, name):
        r = json.load(open(os.path.join(self.data, 'rigs', 'standard', f'rig.{name}.json')))
        w = json.load(open(os.path.join(self.data, 'rigs', 'standard', f'weights.{name}.json')))['weights']
        bones = {}
        for n, b in r.items():
            bones[n] = dict(head=self.joint(b['head']), tail=self.joint(b['tail']), parent=b['parent'] or None,
                            roll=b.get('roll', 0.0), connect=b.get('use_connect', False),
                            head_key=b['head'].get('cube_name') or tuple(b['head'].get('vertex_indices', [])),
                            tail_key=b['tail'].get('cube_name') or tuple(b['tail'].get('vertex_indices', [])))
        weights = {n: np.array(vw, float) for n, vw in w.items() if len(vw)}
        return bones, weights

class Proxy:
    """A .mhclo asset (clothes, hair, eyes, brows) fitted to the human."""
    def __init__(self, path, human):
        self.dir = os.path.dirname(path)
        refs, wts, offs, delete = [], [], [], []
        scale = {}
        mode = None; self.material = None; self.obj_file = None; self.z_depth = 50; self.name = os.path.basename(path)
        for ln in open(path, encoding='utf-8', errors='ignore'):
            s = ln.strip()
            if not s or s.startswith('#'): continue
            p = s.split()
            if p[0] in ('verts', 'delete_verts', 'weights'): mode = p[0]; continue
            if mode == 'verts' and p[0].lstrip('-').isdigit():
                if len(p) == 1: refs.append([int(p[0])] * 3); wts.append([1, 0, 0]); offs.append([0, 0, 0])
                else: refs.append([int(x) for x in p[:3]]); wts.append([float(x) for x in p[3:6]]); offs.append([float(x) for x in p[6:9]])
                continue
            if mode == 'delete_verts' and (p[0].isdigit()):
                k = 0
                while k < len(p):
                    if k + 2 < len(p) and p[k + 1] == '-': delete.extend(range(int(p[k]), int(p[k + 2]) + 1)); k += 3
                    else: delete.append(int(p[k])); k += 1
                continue
            if p[0] in ('x_scale', 'y_scale', 'z_scale'): scale[p[0][0]] = (int(p[1]), int(p[2]), float(p[3]))
            elif p[0] == 'obj_file': self.obj_file = p[1]
            elif p[0] == 'material': self.material = p[1]
            elif p[0] == 'z_depth': self.z_depth = int(p[1])
            elif p[0] == 'name': self.name = p[1]
        self.refs = np.array(refs, int); self.wts = np.array(wts, float); offs = np.array(offs, float)
        self.delete = set(delete)
        hv = human.v_mh
        s = np.ones(3)
        for ax, k in (('x', 0), ('y', 1), ('z', 2)):
            if ax in scale:
                a, b, ref = scale[ax]; s[k] = abs(hv[a, k] - hv[b, k]) / ref
        pos = (hv[self.refs] * self.wts[..., None]).sum(1) + offs * s
        self.obj = Obj(os.path.join(self.dir, self.obj_file))
        n = len(self.obj.v)
        assert n == len(pos), (path, n, len(pos))
        self.v = (pos + [0, human.lift, 0]) * 0.1

    def skin(self, weights):
        """Bone weights for each proxy vertex from its three reference vertices."""
        out = {}
        for bone, vw in weights.items():
            m = dict(zip(vw[:, 0].astype(int), vw[:, 1]))
            acc = np.zeros(len(self.v))
            for j in range(3):
                acc += self.wts[:, j] * np.array([m.get(i, 0.0) for i in self.refs[:, j]])
            if acc.max() > 1e-4: out[bone] = acc
        return out

def mhmat(path):
    d = {}
    for ln in open(path, encoding='utf-8', errors='ignore'):
        p = ln.strip().split(None, 1)
        if len(p) == 2 and not p[0].startswith('#'): d[p[0]] = p[1]
    base = os.path.dirname(path)
    for k in ('diffuseTexture', 'normalmapTexture', 'aomapTexture', 'specularmapTexture', 'bumpmapTexture', 'bumpTexture', 'specularTexture'):
        if k in d:
            f = d[k]
            cands = [os.path.join(base, f), os.path.join(base, os.path.basename(f))]
            d[k] = next((c for c in cands if os.path.exists(c)), None)
    return d
