// node shift.mjs <lib> <data> <maxZ>: full pyramid in 'snap' mode with the shift probe on
// (all non-empty tiles to maxZ, as samecheck.mjs), prints fixStats as one JSON line
import fs from 'node:fs';
import {pathToFileURL} from 'node:url';
const [lib, dataPath, maxZ] = process.argv.slice(2);
const gvt = await import(pathToFileURL(lib).href);
// keep only valid polygon sources, as measure.mjs (JSTS from $ROOT/harness)
const J = process.env.JSTS || '$ROOT/harness/node_modules/jsts/org/locationtech/jts/';
const GF = (await import(pathToFileURL(J + 'geom/GeometryFactory.js').href)).default;
const RD = (await import(pathToFileURL(J + 'io/GeoJSONReader.js').href)).default;
const IV = (await import(pathToFileURL(J + 'operation/valid/IsValidOp.js').href)).default;
const reader = new RD(new GF());
const raw = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
const feats = [];
let srcInvalid = 0;
for (const f of raw.features) {
    if (!f.geometry || (f.geometry.type !== 'Polygon' && f.geometry.type !== 'MultiPolygon')) continue;
    let ok = false;
    try { ok = new IV(reader.read(f.geometry)).isValid(); } catch { ok = false; }
    if (!ok) { srcInvalid++; continue; }
    feats.push({type: 'Feature', properties: {}, geometry: f.geometry});
}
const data = {type: 'FeatureCollection', features: feats};
gvt.resetFixStats(); gvt.probeSnapShift(true); if (process.env.LOG) gvt.probeSnapShiftLog(true);
const t0 = Date.now();
const index = new gvt.GeoJSONVT(data, {maxZoom: 14, indexMaxZoom: Number(maxZ), indexMaxPoints: 0, tolerance: 3, extent: 4096, buffer: 64, polygonFix: 'snap'});
let tiles = 0;
for (const id in index.tileIndex.tiles) tiles++;
const s = gvt.fixStats;
console.log(JSON.stringify({data: dataPath.split('/').pop(), maxZ: Number(maxZ), tiles, sources: feats.length, srcInvalid, ms: Date.now() - t0,
  snappedFeatures: s.snappedFeatures, snapLocal: s.snapLocal, snapFull: s.snapFull, snapIterations: s.snapIterations,
  shiftFeatures: s.shiftFeatures, shiftMaxOut: s.shiftMaxOut, shiftMaxIn: s.shiftMaxIn, shiftOutOver: s.shiftOutOver, shiftInOver: s.shiftInOver}));
if (process.env.LOG) fs.writeFileSync(process.env.LOG, JSON.stringify(gvt.PROBE_LOG_DATA, null, 1));
