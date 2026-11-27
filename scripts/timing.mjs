// Interleaved timing of the whole tile pyramid, with two GEOS variants in WebAssembly.
// One process, variants alternate in every repetition, CPU time, median over repetitions.
// node timing.mjs <data> <maxZ> <reps> <label=lib.mjs:variant> ...
// variant:
//   base    polygonFix off (the build passed, for example the npm package or our build)
//   refine | snap   our repair
//   detect  step 1 and the detector of the repair only, no repair
//   hyb     detect, then GEOS buffer(0) (geos-wasm) on every flagged feature, rounded back to the grid
//   geos    stock tiling, then GEOS isValid (geos-wasm) on every polygon feature and buffer(0) on the invalid ones
//   repair  stock tiling, then JTS IsValidOp (JSTS) on every feature and JSTS buffer(0) on the invalid ones
import fs from 'node:fs';
import {pathToFileURL} from 'node:url';
import GeometryFactory from 'jsts/org/locationtech/jts/geom/GeometryFactory.js';
import Coordinate from 'jsts/org/locationtech/jts/geom/Coordinate.js';
import IsValidOp from 'jsts/org/locationtech/jts/operation/valid/IsValidOp.js';
import BufferOp from 'jsts/org/locationtech/jts/operation/buffer/BufferOp.js';
import initGeosJs from 'geos-wasm';
import {geojsonToGeosGeom, geosGeomToGeojson} from 'geos-wasm/helpers';
const geos = await initGeosJs({noticeHandler: () => {}}); // GEOS notices (validity reasons) are not printed
const gf = new GeometryFactory();
export function signedArea(ring) {
    let sum = 0;
    for (let i = 0, len = ring.length, j = len - 1; i < len; j = i++) {
        const p1 = ring[i], p2 = ring[j];
        sum += (p2[0] - p1[0]) * (p1[1] + p2[1]);
    }
    return sum;
}
function classifyRings(rings) {
    if (rings.length <= 1) return [rings];
    const polygons = [];
    let polygon, ccw;
    for (const ring of rings) {
        const area = signedArea(ring);
        if (area === 0) continue;
        if (ccw === undefined) ccw = area < 0;
        if (ccw === area < 0) { if (polygon) polygons.push(polygon); polygon = [ring]; }
        else polygon.push(ring);
    }
    if (polygon) polygons.push(polygon);
    return polygons;
}
const closed = r => (r[0][0] === r[r.length - 1][0] && r[0][1] === r[r.length - 1][1]) ? r : r.concat([r[0]]);
function repairFeature(geometry) {
    const live = geometry.filter(rg => signedArea(rg) !== 0);
    if (!live.length) return;
    const ps = [];
    for (const poly of classifyRings(live.map(rg => rg.slice()))) {
        const lr = poly.map(r => gf.createLinearRing(closed(r).map(c => new Coordinate(c[0], c[1]))));
        ps.push(gf.createPolygon(lr[0], lr.slice(1)));
    }
    const g = gf.createMultiPolygon(ps);
    if (!new IsValidOp(g).isValid()) BufferOp.bufferOp(g, 0);
}
function polysOfGeojson(g, out) {
    if (!g) return out;
    if (g.type === 'Polygon') out.push(g.coordinates);
    else if (g.type === 'MultiPolygon') for (const p of g.coordinates) out.push(p);
    else if (g.type === 'GeometryCollection') for (const h of g.geometries) polysOfGeojson(h, out);
    return out;
}
function roundRings(polys, shellSign) {
    const out = [];
    for (const p of polys) {
        for (let k = 0; k < p.length; k++) {
            const r = [];
            for (const c of p[k]) {
                const x = Math.round(c[0]), y = Math.round(c[1]);
                if (r.length && r[r.length - 1][0] === x && r[r.length - 1][1] === y) continue;
                r.push([x, y]);
            }
            if (r.length > 1 && r[0][0] === r[r.length - 1][0] && r[0][1] === r[r.length - 1][1]) r.pop();
            const a = r.length >= 3 ? signedArea(r) : 0;
            if (a === 0) { if (k === 0) break; continue; }
            if (Math.sign(a) !== (k === 0 ? shellSign : -shellSign)) r.reverse();
            r.push(r[0]);
            out.push(r);
        }
    }
    return out;
}
// GEOS on one feature: optional isValid first; buffer(0) when needed; the result goes back into the feature
export function geosFeature(f, check) {
    const live = f.geometry.filter(rg => signedArea(rg) !== 0);
    if (!live.length) return 0;
    const polygons = classifyRings(live.map(rg => rg.slice()));
    const ptr = geojsonToGeosGeom({type: 'MultiPolygon', coordinates: polygons.map(p => p.map(closed))}, geos);
    if (!ptr) return 0;
    if (check && geos.GEOSisValid(ptr) === 1) { geos.GEOSGeom_destroy(ptr); return 0; }
    const b = geos.GEOSBuffer(ptr, 0, 8);
    geos.GEOSGeom_destroy(ptr);
    if (!b) return 0;
    const res = geosGeomToGeojson(b, geos);
    geos.GEOSGeom_destroy(b);
    f.geometry = roundRings(polysOfGeojson(res, []), Math.sign(signedArea(f.geometry[0])));
    return 1;
}
export function postTile(tile, variant) {
    let n = 0;
    for (const f of tile.features) {
        if (f.type !== 3) continue;
        if (variant === 'repair') { try { repairFeature(f.geometry); } catch { /* counted as done */ } }
        else if (variant === 'hyb') { if (f.flag) { try { n += geosFeature(f, false); } catch { /* counted as done */ } } }
        else if (variant === 'geos') { try { n += geosFeature(f, true); } catch { /* counted as done */ } }
    }
    return n;
}
export function optsOf(variant, extra) {
    const opts = {maxZoom: 14, tolerance: 3, extent: 4096, buffer: 64, ...extra};
    if (variant === 'hyb' || variant === 'detect') opts.polygonFix = 'detect';
    else if (variant === 'refine' || variant === 'snap') opts.polygonFix = variant;
    return opts;
}
const isMain = import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
    const [dataPath, maxZArg, repArg, ...specs] = process.argv.slice(2);
    const data = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
    const maxZ = Number(maxZArg);
    const cpu = () => { const u = process.cpuUsage(); return (u.user + u.system) / 1000; };
    const runs = [];
    for (const s of specs) {
        const [label, lib, variant] = s.split(':');
        const gvt = await import(pathToFileURL(lib).href + '?' + label);
        runs.push({label, gvt, variant, times: [], verts: 0, feats: 0, geosCalls: 0});
    }
    const once = (r) => {
        const opts = optsOf(r.variant, {indexMaxZoom: maxZ, indexMaxPoints: 0});
        if (global.gc) global.gc();
        const t0 = cpu();
        const index = new r.gvt.GeoJSONVT(data, opts);
        let verts = 0, feats = 0, calls = 0;
        const all = index.tileIndex.tiles;
        for (const id in all) {
            const t = all[id];
            const tile = index.getTile(t.z, t.x, t.y);
            if (!tile) continue;
            calls += postTile(tile, r.variant);
            for (const f of tile.features) {
                if (f.type !== 3) continue;
                feats++;
                for (const g of f.geometry) verts += g.length;
            }
        }
        r.times.push(cpu() - t0);
        r.verts = verts; r.feats = feats; r.geosCalls = calls;
    };
    const reps = Number(repArg);
    for (const r of runs) once(r); // warm-up, not counted
    for (const r of runs) r.times = [];
    for (let k = 0; k < reps; k++) {
        const order = runs.map((_, i) => (i + k) % runs.length);
        for (const i of order) once(runs[i]);
    }
    const med = a => { const s = [...a].sort((x, y) => x - y); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };
    const base = med(runs[0].times);
    const out = {data: dataPath.split('/').pop(), maxZ, reps, geosWasm: geos.GEOSversion(), runs: runs.map(r => ({
        label: r.label, variant: r.variant, medianCpuMs: Math.round(med(r.times)), minCpuMs: Math.round(Math.min(...r.times)), maxCpuMs: Math.round(Math.max(...r.times)),
        ratio: +(med(r.times) / base).toFixed(2),
        pairedRatio: +med(r.times.map((t, i) => t / runs[0].times[i])).toFixed(2),
        feats: r.feats, verts: r.verts, geosCalls: r.geosCalls}))};
    console.log(JSON.stringify(out));
}
