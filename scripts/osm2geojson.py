#!/usr/bin/env python3
"""Overpass JSON (out geom) -> GeoJSON polygons.
   coast mode: closed natural=coastline ways become island polygons (land is on the left of a coastline way).
   water mode: closed ways and natural=water multipolygon relations (rings assembled from member ways).
   usage: osm2geojson.py coast|water in.json out.geojson"""
import json, sys

mode, src, dst = sys.argv[1:4]
d = json.load(open(src))

def coords(geom):
    return [[round(p['lon'], 7), round(p['lat'], 7)] for p in geom]

def area(r):
    return sum((r[i][0] - r[i - 1][0]) * (r[i][1] + r[i - 1][1]) for i in range(len(r)))

def ccw(r, want_ccw):
    # GeoJSON: outer counterclockwise, holes clockwise (area() < 0 means counterclockwise here)
    return r if (area(r) < 0) == want_ccw else r[::-1]

def assemble(parts):
    """join open ways into closed rings by shared end points"""
    rings, open_ = [], []
    for p in parts:
        if len(p) >= 4 and p[0] == p[-1]:
            rings.append(p)
        elif len(p) >= 2:
            open_.append(list(p))
    while open_:
        cur = open_.pop()
        changed = True
        while cur[0] != cur[-1] and changed:
            changed = False
            for i, q in enumerate(open_):
                if q[0] == cur[-1]: cur += q[1:]
                elif q[-1] == cur[-1]: cur += q[::-1][1:]
                elif q[-1] == cur[0]: cur = q[:-1] + cur
                elif q[0] == cur[0]: cur = q[::-1][:-1] + cur
                else: continue
                open_.pop(i); changed = True; break
        if cur[0] == cur[-1] and len(cur) >= 4: rings.append(cur)
    return rings

def pip(pt, r):
    x, y = pt; c = False
    for i in range(len(r)):
        (x1, y1), (x2, y2) = r[i - 1], r[i]
        if (y1 > y) != (y2 > y) and x < x1 + (y - y1) * (x2 - x1) / (y2 - y1): c = not c
    return c

feats = []
for e in d['elements']:
    if e['type'] == 'way' and 'geometry' in e:
        g = coords(e['geometry'])
        if len(g) < 4 or g[0] != g[-1]: continue
        if mode == 'coast': g = ccw(g, True)  # land on the left of the way: island ring is counterclockwise
        else: g = ccw(g, True)
        feats.append({'type': 'Feature', 'properties': {'osm': 'w%d' % e['id']}, 'geometry': {'type': 'Polygon', 'coordinates': [g]}})
    elif e['type'] == 'relation' and mode == 'water':
        outer = assemble([coords(m['geometry']) for m in e['members'] if m['type'] == 'way' and m.get('role') != 'inner' and 'geometry' in m])
        inner = assemble([coords(m['geometry']) for m in e['members'] if m['type'] == 'way' and m.get('role') == 'inner' and 'geometry' in m])
        if not outer: continue
        polys = [[ccw(o, True)] for o in outer]
        for h in inner:
            k = 0
            if len(polys) > 1:
                for i, p in enumerate(polys):
                    if pip(h[0], p[0]): k = i; break
            polys[k].append(ccw(h, False))
        geom = {'type': 'Polygon', 'coordinates': polys[0]} if len(polys) == 1 else {'type': 'MultiPolygon', 'coordinates': polys}
        feats.append({'type': 'Feature', 'properties': {'osm': 'r%d' % e['id']}, 'geometry': geom})

json.dump({'type': 'FeatureCollection', 'features': feats}, open(dst, 'w'))
n = sum(len(r) for f in feats for r in (f['geometry']['coordinates'] if f['geometry']['type'] == 'Polygon' else [r for p in f['geometry']['coordinates'] for r in p]))
print(dst, 'features', len(feats), 'points', n)
