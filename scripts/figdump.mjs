// Dumps one tile window for the figures: per panel (reference, stock, refine, refine+snap) the rings and the
// earcut triangles of every polygon feature, in tile units. The drawing is in fig.py.
// node figdump.mjs <data> <z> <x> <y> <out.json>
import fs from 'node:fs';
import {pathToFileURL} from 'node:url';
import earcut from 'earcut';
const [dataPath, zA, xA, yA, out] = process.argv.slice(2);
const [z, x, y] = [zA, xA, yA].map(Number);
const gvt = await import(pathToFileURL(process.env.GVT_LIB).href);
const data = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
const panels = [
    ['reference', {tolerance: 0}, false],
    ['stock', {}, true],
    ['refine', {polygonFix: 'refine'}, true],
    ['refine+snap', {polygonFix: 'snap'}, true],
];
function signedArea(r) { let s = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) s += (r[j][0] - r[i][0]) * (r[i][1] + r[j][1]); return s; }
function classify(rings) { // as maplibre-gl classifyRings
    if (rings.length <= 1) return [rings];
    const ps = []; let p, ccw;
    for (const r of rings) { const a = signedArea(r); if (!a) continue; if (ccw === undefined) ccw = a < 0; if (ccw === a < 0) { if (p) ps.push(p); p = [r]; } else p.push(r); }
    if (p) ps.push(p); return ps;
}
const res = {z, x, y, panels: []};
for (const [name, o, round] of panels) {
    gvt.setRoundCoords(round);
    const index = new gvt.GeoJSONVT(data, {indexMaxZoom: 0, ...o});
    const tile = index.getTile(z, x, y);
    const feats = [];
    for (const f of (tile ? tile.features : [])) {
        if (f.type !== 3) continue;
        const tris = [];
        for (const poly of classify(f.geometry)) {
            const flat = [], holes = [];
            poly.forEach((r, i) => { if (i) holes.push(flat.length / 2); for (const c of r) flat.push(c[0], c[1]); });
            const t = earcut(flat, holes);
            for (let i = 0; i < t.length; i += 3) tris.push([0, 1, 2].map(k => [flat[2 * t[i + k]], flat[2 * t[i + k] + 1]]));
        }
        feats.push({rings: f.geometry, tris});
    }
    res.panels.push({name, features: feats});
}
fs.writeFileSync(out, JSON.stringify(res));
console.log('wrote', out);
