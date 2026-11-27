# Builds data/n03_amami.geojson from National Land Numerical Information N03 (administrative areas),
# 2025 edition, Kagoshima (prefecture code 46), CC BY 4.0, MLIT:
#   https://nlftp.mlit.go.jp/ksj/gml/data/N03/N03-2025/N03-20250101_46_GML.zip
# Keeps the features of Amami City (N03_007 = 46222) whose bounding box meets the extent of the file attached to
# geojson-vt issue 185 (129.633811-129.778392 E, 28.397037-28.758762 N). Geometry is not changed.
# usage: python3 prep_n03.py N03-20250101_46.geojson n03_amami.geojson
import json, sys
src, dst = sys.argv[1:3]
d = json.load(open(src))
B = (129.633811, 129.778392, 28.397037, 28.758762)

def pts(c):
    if isinstance(c[0], (int, float)):
        yield c
    else:
        for x in c:
            yield from pts(x)

out = []
for f in d['features']:
    if f['properties'].get('N03_007') != '46222':
        continue
    p = list(pts(f['geometry']['coordinates']))
    x0 = min(q[0] for q in p); x1 = max(q[0] for q in p)
    y0 = min(q[1] for q in p); y1 = max(q[1] for q in p)
    if x1 < B[0] or x0 > B[1] or y1 < B[2] or y0 > B[3]:
        continue
    out.append({'type': 'Feature', 'properties': {'N03_004': f['properties']['N03_004'], 'N03_007': '46222'}, 'geometry': f['geometry']})
json.dump({'type': 'FeatureCollection', 'features': out}, open(dst, 'w'))
print(len(out), 'features')
