// Can a feature that the detector does not flag in a tile skip the test in the child tiles?
// Builds the full pyramid with polygonFix 'detect' and counts, per zoom, the features that are not flagged in the
// parent tile and flagged in the child tile (conflict, nesting problem or clip-line problem).
// node parent_child.mjs <geojson-vt build with the patch .mjs> <data> <maxZ>
import fs from 'node:fs';
import {pathToFileURL} from 'node:url';
const [lib, dataPath, maxZ] = process.argv.slice(2);
const gvt = await import(pathToFileURL(lib).href);
const raw = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
const feats = raw.features.filter(f => f.geometry && /Polygon/.test(f.geometry.type)).map(f => ({type: 'Feature', properties: {}, geometry: f.geometry}));
const index = new gvt.GeoJSONVT({type: 'FeatureCollection', features: feats}, {maxZoom: 14, indexMaxZoom: +maxZ, indexMaxPoints: 0, tolerance: 3, extent: 4096, buffer: 64, generateId: true, polygonFix: 'detect'});
const F = new Map();
for (const id in index.tileIndex.tiles) {
    const t = index.tileIndex.tiles[id];
    const tile = index.getTile(t.z, t.x, t.y);
    for (const f of tile.features) if (f.type === 3) F.set(`${t.z}/${t.x}/${t.y}#${f.id}`, !!f.flag);
}
const byZ = {};
for (const [k, flag] of F) {
    const [t, id] = k.split('#'); const [z, x, y] = t.split('/').map(Number);
    if (z === 0) continue;
    const p = F.get(`${z - 1}/${x >> 1}/${y >> 1}#${id}`);
    if (p === undefined) continue;
    const s = byZ[z] ??= {pairs: 0, parentClean: 0, parentCleanChildFlagged: 0};
    s.pairs++;
    if (!p) { s.parentClean++; if (flag) s.parentCleanChildFlagged++; }
}
console.log(JSON.stringify({data: dataPath.split('/').pop(), maxZ: +maxZ, byZ}));
