# Repairs the dumped features (measure.mjs with DUMP=...) with GEOS through Shapely:
# make_valid(method='structure'), make_valid(method='linework') and buffer(0). Keeps polygonal parts only.
# Times each call (perf_counter, single thread). Writes the repaired polygons for measure.mjs (variant mv)
# and a summary JSON.
# usage: python geos_repair.py <dump.jsonl> <out.jsonl> <summary.json>
import json, sys, time
import shapely
from shapely.geometry import Polygon, MultiPolygon

dump, out, summ = sys.argv[1:4]
import os
M = os.environ.get('METHODS', 'structure,linework,buffer0').split(',')  # METHODS=buffer0: only buffer(0)
S = {m: {'features': 0, 'ms': 0.0, 'invalid': 0, 'emptied': 0, 'border': 0, 'inside': 0} for m in M}
S['is_valid_ms'] = 0.0
S['features'] = 0

def polys_of(g):
    res = []
    if g.is_empty:
        return res
    gs = g.geoms if hasattr(g, 'geoms') else [g]
    for p in gs:
        if p.geom_type == 'Polygon':
            res.append([[list(c) for c in p.exterior.coords]] + [[list(c) for c in h.coords] for h in p.interiors])
        elif p.geom_type in ('MultiPolygon', 'GeometryCollection'):
            res.extend(polys_of(p))
    return res

with open(dump) as fi, open(out, 'w') as fo:
    for line in fi:
        o = json.loads(line)
        ps = [Polygon(p[0], p[1:]) for p in o['polys']]
        g = MultiPolygon(ps) if len(ps) > 1 else ps[0]
        S['features'] += 1
        t = time.perf_counter(); shapely.is_valid(g); S['is_valid_ms'] += (time.perf_counter() - t) * 1000
        res = {}
        for m in M:
            t = time.perf_counter()
            if m == 'buffer0':
                h = g.buffer(0)
            else:
                h = shapely.make_valid(g, method=m, keep_collapsed=False) if m == 'structure' else shapely.make_valid(g, method=m)
            S[m]['ms'] += (time.perf_counter() - t) * 1000
            S[m]['features'] += 1
            pp = polys_of(h)
            if not pp:
                S[m]['emptied'] += 1
                S[m]['border' if o['border'] else 'inside'] += 1
            else:
                hv = MultiPolygon([Polygon(p[0], p[1:]) for p in pp])
                if not hv.is_valid:
                    S[m]['invalid'] += 1
            res[m] = pp
        fo.write(json.dumps({'k': o['k'], 'id': o['id'], 'm': res}) + '\n')

for m in M:
    S[m]['ms'] = round(S[m]['ms'], 1)
S['is_valid_ms'] = round(S['is_valid_ms'], 1)
S['geos'] = shapely.geos_version_string
S['shapely'] = shapely.__version__
json.dump(S, open(summ, 'w'), indent=1)
print(json.dumps(S))
