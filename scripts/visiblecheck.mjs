// node visiblecheck.mjs <libA> <libB> <data> <z> <variant>
// per tile and feature: signed area of the rings clipped to the visible tile [0, 4096]^2
// (Sutherland-Hodgman, so it is the integral of the winding number there). Prints differences.
import fs from 'node:fs';
import {pathToFileURL} from 'node:url';
const [libA, libB, dataPath, z, variant] = process.argv.slice(2);
const raw = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
const feats = raw.features.filter(f => f.geometry && /Polygon/.test(f.geometry.type)).map(f => ({type: 'Feature', properties: {}, geometry: f.geometry}));
function clip(ring, k, lo, hi) {
    const out = [];
    const n = ring.length;
    for (let i = 0; i < n; i++) {
        const a = ring[i], b = ring[(i + 1) % n];
        const ina = a[k] >= lo && a[k] <= hi, inb = b[k] >= lo && b[k] <= hi;
        if (ina) out.push(a);
        for (const edge of (b[k] >= a[k] ? [lo, hi] : [hi, lo])) {
            if ((a[k] - edge) * (b[k] - edge) < 0) {
                const t = (edge - a[k]) / (b[k] - a[k]);
                const p = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
                p[k] = edge;
                out.push(p);
            }
        }
        void inb;
    }
    return out;
}
function area(r) { let s = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) s += (r[j][0] - r[i][0]) * (r[i][1] + r[j][1]); return s / 2; }
function visible(geom) {
    let s = 0;
    for (const ring of geom) {
        let r = ring;
        if (r.length > 1 && r[0][0] === r.at(-1)[0] && r[0][1] === r.at(-1)[1]) r = r.slice(0, -1);
        r = clip(clip(r, 0, 0, 4096), 1, 0, 4096);
        if (r.length >= 3) s += area(r);
    }
    return s;
}
async function run(lib) {
    const gvt = await import(pathToFileURL(lib).href + '?' + Math.random());
    const index = new gvt.GeoJSONVT({type: 'FeatureCollection', features: JSON.parse(JSON.stringify(feats))}, {maxZoom: 14, indexMaxZoom: +z, indexMaxPoints: 0, tolerance: 3, extent: 4096, buffer: 64, generateId: true, polygonFix: variant});
    const res = new Map();
    for (const id in index.tileIndex.tiles) {
        const t = index.tileIndex.tiles[id];
        if (t.z !== +z) continue;
        const tile = index.getTile(t.z, t.x, t.y);
        if (!tile) continue;
        for (const f of tile.features) if (f.type === 3) res.set(`${t.z}/${t.x}/${t.y}#${f.id}`, visible(f.geometry));
    }
    return res;
}
const A = await run(libA), B = await run(libB);
let diff = 0, maxd = 0, n = 0;
for (const [k, a] of A) {
    n++;
    const b = B.get(k) ?? 0;
    const d = Math.abs(a - b);
    if (d > 1e-6) { diff++; if (diff <= 5) console.log('diff', k, a, b); }
    if (d > maxd) maxd = d;
}
for (const k of B.keys()) if (!A.has(k)) { diff++; console.log('only in B', k); }
console.log(dataPath.split('/').pop(), 'z', z, 'features', n, 'visible area differs', diff, 'max', maxd);
