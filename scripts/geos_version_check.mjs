// One Saimaa feature where buffer(0) differs between GEOS versions: writes the feature of tile <z/x/y>, index <i>
// (build with polygonFix 'detect', rings grouped into polygons) to <out.json> and prints its area, GEOSisValid and the
// area of buffer(0) and MakeValid in geos-wasm (GEOS 3.13.0). geos_version_check.py repeats it with Shapely.
// node geos_version_check.mjs <build .mjs> <data> <z/x/y> <i> <out.json>
import fs from 'node:fs';
import {pathToFileURL} from 'node:url';
import initGeosJs from 'geos-wasm';
import {geojsonToGeosGeom} from 'geos-wasm/helpers';
const geos = await initGeosJs({noticeHandler: () => {}});
const [lib, dataPath, key, fiA, outPath] = process.argv.slice(2);
const [z, x, y] = key.split('/').map(Number);
const gvt = await import(pathToFileURL(lib).href);
const data = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
const idx = new gvt.GeoJSONVT(data, {maxZoom: 14, indexMaxZoom: 0, tolerance: 3, extent: 4096, buffer: 64, polygonFix: 'detect'});
const f = idx.getTile(z, x, y).features[Number(fiA)];
const sa = r => { let s = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) s += (r[j][0] - r[i][0]) * (r[i][1] + r[j][1]); return s; };
const s0 = Math.sign(sa(f.geometry[0]));
const polys = []; let cur = null;
for (const r of f.geometry) { if (Math.sign(sa(r)) === s0) { cur = [r]; polys.push(cur); } else cur.push(r); }
fs.writeFileSync(outPath, JSON.stringify({tile: key, index: Number(fiA), flag: f.flag || 0, polys}));
const area = g => { const p = geos.Module._malloc(8); geos.GEOSArea(g, p); const a = geos.Module.getValue(p, 'double'); geos.Module._free(p); return a; };
const g = geojsonToGeosGeom({type: 'MultiPolygon', coordinates: polys}, geos);
console.log(JSON.stringify({geos: geos.GEOSversion(), tile: key, rings: f.geometry.length, flagged: f.flag || 0, isValid: geos.GEOSisValid(g),
    area: area(g), buffer0: area(geos.GEOSBuffer(g, 0, 8)), makeValid: area(geos.GEOSMakeValid(g))}));
