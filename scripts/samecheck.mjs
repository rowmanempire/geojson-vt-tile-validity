// node samecheck.mjs <libA> <libB> <data> <maxZ> <variant> [variantB]
// builds the pyramid with both libraries and compares the tile output (geometry + type + tags)
import fs from 'node:fs';
import crypto from 'node:crypto';
import {pathToFileURL} from 'node:url';
const [libA, libB, dataPath, maxZ, variant, variantB = variant] = process.argv.slice(2);
const data = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
async function run(lib, v) {
    const gvt = await import(pathToFileURL(lib).href + '?' + Math.random());
    const index = new gvt.GeoJSONVT(JSON.parse(JSON.stringify(data)), {maxZoom: 14, indexMaxZoom: Number(maxZ), indexMaxPoints: 0, tolerance: 3, extent: 4096, buffer: 64, polygonFix: v});
    const out = new Map();
    for (const id in index.tileIndex.tiles) {
        const t = index.tileIndex.tiles[id];
        const tile = index.getTile(t.z, t.x, t.y);
        if (!tile) continue;
        const h = crypto.createHash('sha1').update(JSON.stringify(tile.features.map(f => [f.type, f.geometry, f.tags]))).digest('hex');
        out.set(`${t.z}/${t.x}/${t.y}`, h);
    }
    return out;
}
const a = await run(libA, variant), b = await run(libB, variantB);
let diff = 0, only = 0;
const diffs = [];
for (const [k, h] of a) { if (!b.has(k)) only++; else if (b.get(k) !== h) { diff++; if (diffs.length < 10) diffs.push(k); } }
for (const k of b.keys()) if (!a.has(k)) only++;
console.log(dataPath.split('/').pop(), variant, variantB, 'tiles', a.size, 'differ', diff, 'missing', only, diffs.join(' '));
