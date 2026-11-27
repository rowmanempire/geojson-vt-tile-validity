// Time per tile when tiles are cut on demand, as in a map client: the index is built with the default options
// of geojson-vt (indexMaxZoom 5, indexMaxPoints 100000), then every tile of z0..maxZ that has data is requested
// once, zoom by zoom (as when a user zooms in), and the time of getTile plus the post-processing of the variant
// is recorded. All variants run in one process, each with its own index, and they alternate on every tile.
// node timing_per_tile.mjs <data> <maxZ> <label=lib.mjs:variant> ...   (variants as in timing.mjs)
import fs from 'node:fs';
import {pathToFileURL} from 'node:url';
import {performance} from 'node:perf_hooks';
import {postTile, optsOf} from './timing.mjs';
const [dataPath, maxZArg, ...specs] = process.argv.slice(2);
const data = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
const maxZ = Number(maxZArg);
const runs = [];
for (const s of specs) {
    const [label, lib, variant] = s.split(':');
    const gvt = await import(pathToFileURL(lib).href + '?' + label);
    runs.push({label, gvt, variant, t: [], tz: [], indexMs: 0});
}
// tile list: the tiles with data of a full stock pyramid (first build), sorted by zoom, then x, y
const first = runs[0];
const full = new first.gvt.GeoJSONVT(data, optsOf('base', {indexMaxZoom: maxZ, indexMaxPoints: 0}));
const list = Object.values(full.tileIndex.tiles).map(t => [t.z, t.x, t.y]).sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
for (const r of runs) {
    if (global.gc) global.gc();
    const t0 = performance.now();
    r.index = new r.gvt.GeoJSONVT(data, optsOf(r.variant, {}));
    r.indexMs = performance.now() - t0;
}
for (let k = 0; k < list.length; k++) {
    const [z, x, y] = list[k];
    for (let j = 0; j < runs.length; j++) {
        const r = runs[(j + k) % runs.length];
        const t0 = performance.now();
        const tile = r.index.getTile(z, x, y);
        if (tile) postTile(tile, r.variant);
        const dt = performance.now() - t0;
        r.t.push(dt);
        if (z > 5) r.tz.push(dt); // beyond indexMaxZoom: cut on demand
    }
}
const q = (s, p) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
const st = a => {
    const s = [...a].sort((x, y) => x - y);
    if (!s.length) return null;
    return {n: s.length, medianMs: +q(s, 0.5).toFixed(3), p95Ms: +q(s, 0.95).toFixed(3), p99Ms: +q(s, 0.99).toFixed(3),
        maxMs: +s[s.length - 1].toFixed(1), totalMs: +s.reduce((x, y) => x + y, 0).toFixed(0)};
};
const out = {data: dataPath.split('/').pop(), maxZ, tiles: list.length, runs: runs.map(r => ({label: r.label, variant: r.variant,
    indexMs: +r.indexMs.toFixed(1), all: st(r.t), onDemand: st(r.tz)}))};
console.log(JSON.stringify(out));
