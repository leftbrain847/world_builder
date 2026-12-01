"""Fetch CC0 Poly Haven assets (models as glTF, textures as diff/nor_gl/arm, HDRIs) into ps4/assets/raw."""
import json, os, sys, urllib.request, concurrent.futures as cf
UA = {'User-Agent': 'world-builder-asset-fetch/1.0 (CC0 assets)'}
def req(u): return urllib.request.Request(u, headers=UA)

ROOT = os.path.join(os.path.dirname(__file__), '..', 'assets', 'raw')
API = 'https://api.polyhaven.com/files/'

def get(url, dest):
    if os.path.exists(dest) and os.path.getsize(dest) > 0: return dest
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    with urllib.request.urlopen(req(url), timeout=120) as r, open(dest + '.part', 'wb') as f:
        f.write(r.read())
    os.replace(dest + '.part', dest); return dest

def files(a):
    with urllib.request.urlopen(req(API + a), timeout=60) as r: return json.load(r)

def model(a, res='1k'):
    d = files(a)['gltf']; res = res if res in d else sorted(d)[0]
    g = d[res]['gltf']; base = os.path.join(ROOT, 'models', a)
    jobs = [(g['url'], os.path.join(base, os.path.basename(g['url'])))]
    for rel, v in g.get('include', {}).items(): jobs.append((v['url'], os.path.join(base, rel)))
    return jobs

def texture(a, res='1k'):
    d = files(a); base = os.path.join(ROOT, 'tex', a); jobs = []
    for key, name in (('Diffuse', 'diff'), ('nor_gl', 'nor'), ('arm', 'arm'), ('Displacement', 'disp')):
        if key not in d: continue
        r = d[key].get(res) or d[key][sorted(d[key])[0]]
        f = r.get('jpg') or r.get('png')
        jobs.append((f['url'], os.path.join(base, f'{name}.jpg')))
    return jobs

def hdri(a, res='2k'):
    d = files(a)['hdri']; f = d[res]['hdr']
    return [(f['url'], os.path.join(ROOT, 'hdri', f'{a}_{res}.hdr'))]

if __name__ == '__main__':
    kind, *names = sys.argv[1:]
    res = os.environ.get('RES')
    fn = {'model': model, 'tex': texture, 'hdri': hdri}[kind]
    jobs = [j for n in names for j in (fn(n, res) if res else fn(n))]
    with cf.ThreadPoolExecutor(6) as ex:
        for p in ex.map(lambda j: get(*j), jobs): print(os.path.relpath(p, ROOT), os.path.getsize(p) // 1024, 'KB')
