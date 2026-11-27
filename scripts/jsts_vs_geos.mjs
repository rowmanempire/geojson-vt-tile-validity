// Why does buffer(0) in JSTS empty far more features than buffer(0) in GEOS on the same input?
// Input: the dump of the invalid stock features (measure.mjs base with DUMP=...).
// For every feature: JSTS buffer(0) as in the repair variant, GEOS buffer(0) (geos-wasm), and two diagnostics:
// JSTS buffer(0) with all rings reversed, and JSTS buffer(0) per polygon of the multipolygon.
// node jsts_vs_geos.mjs <dump.jsonl>
import fs from 'node:fs';
import GeometryFactory from 'jsts/org/locationtech/jts/geom/GeometryFactory.js';
import Coordinate from 'jsts/org/locationtech/jts/geom/Coordinate.js';
import BufferOp from 'jsts/org/locationtech/jts/operation/buffer/BufferOp.js';
import IsValidOp from 'jsts/org/locationtech/jts/operation/valid/IsValidOp.js';
import Orientation from 'jsts/org/locationtech/jts/algorithm/Orientation.js';
import initGeosJs from 'geos-wasm';
import {geojsonToGeosGeom} from 'geos-wasm/helpers';
const geos = await initGeosJs({noticeHandler: () => {}});
const gf = new GeometryFactory();
const closed = r => (r[0][0] === r[r.length - 1][0] && r[0][1] === r[r.length - 1][1]) ? r : r.concat([r[0]]);
const ring = (r, rev) => { const c = closed(r).map(p => new Coordinate(p[0], p[1])); if (rev) c.reverse(); return gf.createLinearRing(c); };
const mp = (polys, rev = false) => gf.createMultiPolygon(polys.map(p => gf.createPolygon(ring(p[0], rev), p.slice(1).map(h => ring(h, rev)))));
function areaOf(polys) {
    let a = 0;
    for (const p of polys) {
        const sa = r => { let s = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) s += (r[j][0] - r[i][0]) * (r[i][1] + r[j][1]); return s / 2; };
        a += Math.abs(sa(p[0])); for (let h = 1; h < p.length; h++) a -= Math.abs(sa(p[h]));
    }
    return a;
}
function geosArea(polys) {
    const ptr = geojsonToGeosGeom({type: 'MultiPolygon', coordinates: polys.map(p => p.map(closed))}, geos);
    const b = geos.GEOSBuffer(ptr, 0, 8);
    const ap = geos.Module._malloc(8);
    geos.GEOSArea(b, ap);
    const a = geos.Module.getValue(ap, 'double');
    geos.Module._free(ap); geos.GEOSGeom_destroy(ptr); geos.GEOSGeom_destroy(b);
    return a;
}
const S = {features: 0, jstsEmpty: 0, jstsEmptyGe64: 0, jstsEmptyCcwDisagree: 0, otherCcwDisagree: 0, geosEmpty: 0, jstsEmptyGeosNot: 0, revRescues: 0, perPolyRescues: 0,
    jstsEmptyMulti: 0, jstsEmptyFirstShellCW: 0, jstsEmptyFirstShellCCW: 0, allShellsCW: 0, allShellsCCW: 0, examples: []};
for (const line of fs.readFileSync(process.argv[2], 'utf8').split('\n')) {
    if (!line) continue;
    const o = JSON.parse(line);
    S.features++;
    const shellCCW = o.polys.map(p => Orientation.isCCW(ring(p[0], false).getCoordinates()));
    if (shellCCW.every(x => x)) S.allShellsCCW++; else if (shellCCW.every(x => !x)) S.allShellsCW++;
    const j = BufferOp.bufferOp(mp(o.polys), 0);
    const ga = geosArea(o.polys);
    const jEmpty = j.isEmpty() || j.getArea() === 0, gEmpty = ga === 0;
    if (jEmpty) { S.jstsEmpty++; if (areaOf(o.polys) >= 64) S.jstsEmptyGe64++; } // 64 units^2 = one pixel of a 512-pixel tile
    if (gEmpty) S.geosEmpty++;
    // the orientation test at the highest vertex (Orientation.isCCW) against the orientation by signed area
    const disagree = o.polys.some(p => { const c = ring(p[0], false).getCoordinates(); let a = 0; for (let i = 0; i + 1 < c.length; i++) a += c[i].x * c[i + 1].y - c[i + 1].x * c[i].y; return Orientation.isCCW(c) !== (a > 0); });
    if (jEmpty && disagree) S.jstsEmptyCcwDisagree++;
    if (!jEmpty && disagree) S.otherCcwDisagree++;
    if (jEmpty && !gEmpty) {
        S.jstsEmptyGeosNot++;
        if (o.polys.length > 1) S.jstsEmptyMulti++;
        if (shellCCW[0]) S.jstsEmptyFirstShellCCW++; else S.jstsEmptyFirstShellCW++;
        const jr = BufferOp.bufferOp(mp(o.polys, true), 0);
        if (!jr.isEmpty() && jr.getArea() > 0) S.revRescues++;
        let pp = 0;
        for (const p of o.polys) { const g = BufferOp.bufferOp(mp([p]), 0); pp += g.isEmpty() ? 0 : g.getArea(); }
        if (pp > 0) S.perPolyRescues++;
        if (S.examples.length < 6) {
            const err = new IsValidOp(mp(o.polys)).getValidationError();
            S.examples.push({k: o.k, id: o.id, polygons: o.polys.length, rings: o.polys.reduce((a, p) => a + p.length, 0),
                inputArea: areaOf(o.polys), geosArea: ga, jstsArea: j.getArea(), jstsReversedArea: jr.getArea(), jstsPerPolygonArea: pp,
                error: err ? err.getMessage() : null, shellCCW: shellCCW.slice(0, 4)});
        }
    }
}
console.log(JSON.stringify(S, null, 1));
