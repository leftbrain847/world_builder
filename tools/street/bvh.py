"""Minimal BVH reader + forward kinematics (numpy). Y-up, as CMU MotionBuilder-friendly BVH."""
import numpy as np

def _rot(axis, deg):
    a = np.radians(deg); c, s = np.cos(a), np.sin(a)
    n = len(a); R = np.zeros((n, 3, 3)); R[:, 0, 0] = R[:, 1, 1] = R[:, 2, 2] = 1
    i, j = {'X': (1, 2), 'Y': (2, 0), 'Z': (0, 1)}[axis]
    R[:, i, i] = c; R[:, j, j] = c; R[:, i, j] = -s; R[:, j, i] = s
    return R

class BVH:
    def __init__(self, path):
        toks = open(path).read().split()
        self.names, self.parent, self.offset, self.channels, self.end = [], [], [], [], {}
        stack, k, last = [], 0, -1
        while toks[k] != 'MOTION':
            t = toks[k]
            if t in ('ROOT', 'JOINT'):
                self.names.append(toks[k + 1]); self.parent.append(stack[-1] if stack else -1)
                self.offset.append(None); self.channels.append([]); last = len(self.names) - 1; k += 2
            elif t == 'End':
                k += 2; assert toks[k] == '{'
                assert toks[k + 1] == 'OFFSET'; self.end[last] = np.array([float(x) for x in toks[k + 2:k + 5]]); k += 5
                assert toks[k] == '}'; k += 1
            elif t == '{': stack.append(last); k += 1
            elif t == '}': stack.pop(); k += 1
            elif t == 'OFFSET': self.offset[last] = np.array([float(x) for x in toks[k + 1:k + 4]]); k += 4
            elif t == 'CHANNELS':
                n = int(toks[k + 1]); self.channels[last] = toks[k + 2:k + 2 + n]; k += 2 + n
            else: k += 1
        k += 1; assert toks[k] == 'Frames:'; nf = int(toks[k + 1]); k += 2
        assert toks[k] == 'Frame' and toks[k + 1] == 'Time:'; self.dt = float(toks[k + 2]); k += 3
        nc = sum(len(c) for c in self.channels)
        self.data = np.array(toks[k:k + nf * nc], float).reshape(nf, nc)
        self.offset = np.array(self.offset)
        self.idx = {n: i for i, n in enumerate(self.names)}

    def fk(self, frames=None):
        """Returns global rotation (F,J,3,3) and position (F,J,3)."""
        D = self.data if frames is None else self.data[frames]
        F, J = len(D), len(self.names)
        Rg = np.zeros((F, J, 3, 3)); P = np.zeros((F, J, 3))
        c = 0
        for j in range(J):
            R = np.broadcast_to(np.eye(3), (F, 3, 3)).copy(); t = np.broadcast_to(self.offset[j], (F, 3)).copy()
            for ch in self.channels[j]:
                v = D[:, c]; c += 1
                if ch.endswith('position'): t[:, 'XYZ'.index(ch[0])] = v + (self.offset[j]['XYZ'.index(ch[0])] if False else 0)
                else: R = R @ _rot(ch[0], v)
            p = self.parent[j]
            if p < 0: Rg[:, j] = R; P[:, j] = t
            else:
                Rg[:, j] = Rg[:, p] @ R
                P[:, j] = P[:, p] + np.einsum('fij,j->fi', Rg[:, p], self.offset[j])
        return Rg, P

    def rest_dir(self, j, child_name=None):
        """Direction of the bone that starts at joint j (to the named child, else first child, else end site)."""
        kids = [i for i, p in enumerate(self.parent) if p == j]
        if child_name and child_name in self.idx and self.idx[child_name] in kids: o = self.offset[self.idx[child_name]]
        elif kids:
            o = max((self.offset[i] for i in kids), key=lambda x: np.linalg.norm(x))
        else: o = self.end.get(j, np.array([0, 1, 0.]))
        n = np.linalg.norm(o)
        return o / n if n > 1e-9 else None
