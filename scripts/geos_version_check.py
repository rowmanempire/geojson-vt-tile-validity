# The feature written by geos_version_check.mjs, with GEOS through Shapely: area, validity, buffer(0), MakeValid.
# usage: python geos_version_check.py <feature.json>
import json, sys
import shapely
from shapely.geometry import Polygon, MultiPolygon
d = json.load(open(sys.argv[1]))
g = MultiPolygon([Polygon(p[0], p[1:]) for p in d['polys']])
print(json.dumps({'geos': shapely.geos_version_string, 'tile': d['tile'], 'isValid': bool(g.is_valid), 'area': g.area,
                  'buffer0': g.buffer(0).area, 'makeValid': shapely.make_valid(g).area}))
