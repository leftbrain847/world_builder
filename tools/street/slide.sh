#!/bin/bash
# foot-slide test: in-place clip; planted foot must move back at exactly the clip's ground speed
cd "$(dirname "$0")"
for m in ${MODELS:-walter clara}; do for c in ${CLIPS:-walk walk2}; do
node shoot.cjs "http://127.0.0.1:8765/lab/char.html?m=$m&clip=$c&bones=^(Left|Right)(Foot|ToeBase)$" /tmp/x.png "(() => { const o = []; for (let i = 0; i < 60; i++) o.push(window.footY(i / 30)); return o; })()" > /tmp/slide.json
python3 - $m $c <<'P'
import json,sys,numpy as np
m,c=sys.argv[1:]
d=json.load(open('/tmp/slide.json')); v=json.load(open(f'../build/{m}.json'))['clips'][c]['speed']
errs=[]
for s in ('Left','Right'):
    a=np.array([f[s+'Foot'] for f in d]); h=a[:,1]; vz=np.gradient(a[:,2])*30
    st=h<np.percentile(h,25); errs+=list(np.abs(np.abs(vz[st])-v))
e=np.array(errs); print(f"{m:8s} {c:6s} speed {v:.3f}  slide median {np.median(e):.3f} m/s  p90 {np.percentile(e,90):.3f}  {'PASS' if np.median(e)<0.05 else 'FAIL'}")
P
done; done
