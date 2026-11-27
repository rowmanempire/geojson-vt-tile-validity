// Hash of every tile of the full pyramid z0..maxZ (default options, indexMaxPoints 0) for several builds.
// node tile_hash.mjs <data> <maxZ> <mode> <lib1.mjs> [lib2.mjs ...]
// mode 'none' is passed as polygonFix (the published package ignores the option).
import fs from 'node:fs';
import crypto from 'node:crypto';
import {pathToFileURL} from 'node:url';
const [dp, mz, mode, ...libs] = process.argv.slice(2);
const data = JSON.parse(fs.readFileSync(dp, 'utf8'));
const out = {data: dp.split('/').pop(), maxZ: Number(mz), mode, libs: []};
for (const lib of libs) {
    const g = await import(pathToFileURL(lib).href);
    const t0 = process.cpuUsage();
    const idx = new g.GeoJSONVT(data, {indexMaxZoom: Number(mz), indexMaxPoints: 0, polygonFix: mode});
    const u = process.cpuUsage(t0);
    const hash = crypto.createHash('sha1');
    let n = 0;
    const T = idx.tileIndex ? idx.tileIndex.tiles : idx.tiles;
    for (const k of Object.keys(T).sort()) {
        const t = T[k];
        hash.update(k + JSON.stringify(idx.getTile(t.z, t.x, t.y).features.map(f => [f.type, f.geometry])));
        n++;
    }
    out.libs.push({lib: lib.split('/').slice(-3).join('/'), tiles: n, sha1: hash.digest('hex'), buildCpuMs: Math.round((u.user + u.system) / 1000)});
}
out.identical = out.libs.every(l => l.sha1 === out.libs[0].sha1);
console.log(JSON.stringify(out));
