// Measures polygon validity in geojson-vt tiles with an independent validator (JTS IsValidOp in JSTS 2.12.1),
// for every non-empty tile of every listed zoom (children of the non-empty tiles of the zoom above), and on a seeded
// sample of PIXN tiles per zoom the pixel metrics (earcut fill against an unsimplified, unrounded reference).
// Also: lost features against the stock output, an estimate of the MVT geometry size, and the variants below.
//   node measure.mjs <data.geojson> <variant> <zooms comma> all [pixel]
//   GVT_LIB=<geojson-vt build .mjs>, run from a folder with jsts 2.12.1, earcut 3.2.4 and geos-wasm 3.1.1 installed.
// variant:
//   base    geojson-vt as is (tolerance 3, rounding). With DUMP=<file>: every invalid feature is written as a JSON
//           line (input of geos_repair.py), and the CPU time of the JTS validation is recorded (valMs).
//   refine | snap   the repair (polygonFix 'refine' or 'snap'; snap = refine+snap)
//   repair  base + JSTS buffer(0) on the invalid features after tiling
//   mv      with MV=<file from geos_repair.py>: in tiles with an invalid stock feature, validate the GEOS repairs with
//           JTS and compute the pixel metrics for stock and for each repair
//   hyb     the hybrid: the build with polygonFix 'detect' (step 1 and the detector of the repair, no repair) flags
//           features; every flagged feature is repaired with GEOS buffer(0) in WebAssembly (geos-wasm), rounded to
//           the integer tile grid as a tile encoder must do, oriented as geojson-vt rings and written back into the
//           tile. Extra counts: hybFlagged, hybFlaggedInvalid / hybFlaggedValid (JTS before the repair), hybMissed
//           (not flagged and invalid), hybInvalidFloat (GEOS output invalid before rounding), hybEmptied, hybMs.
//           With DUMP=<file> the flagged features are written for geos_repair.py (native GEOS times).
//   noSimp | noRound | raw | clean   diagnostics (no simplification, no rounding, neither, step 1 only)
//   TOL=<n>: another simplification tolerance (default 3).
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import GeometryFactory from 'jsts/org/locationtech/jts/geom/GeometryFactory.js';
import Coordinate from 'jsts/org/locationtech/jts/geom/Coordinate.js';
import IsValidOp from 'jsts/org/locationtech/jts/operation/valid/IsValidOp.js';
import GeoJSONReader from 'jsts/org/locationtech/jts/io/GeoJSONReader.js';
import BufferOp from 'jsts/org/locationtech/jts/operation/buffer/BufferOp.js';
import earcut from 'earcut';

const LIB = process.env.GVT_LIB || path.resolve('../maplibre-geojson-vt/dist/geojson-vt.mjs');
const gvt = await import(pathToFileURL(LIB).href);
const {GeoJSONVT} = gvt;
let geos = null, g2g = null, gg2j = null;
// HYBFIX=<file from geos_repair.py run on the dump of the flagged features>: take GEOS buffer(0) from that file
// (native GEOS through Shapely) instead of GEOS in WebAssembly
const HYBFIX = new Map();
if (process.argv[3] === 'hyb' && process.env.HYBFIX) {
    for (const line of fs.readFileSync(process.env.HYBFIX, 'utf8').split('\n')) {
        if (!line) continue;
        const o = JSON.parse(line);
        HYBFIX.set(`${o.k}#${o.id}`, o.m.buffer0);
    }
}
if (process.argv[3] === 'hyb') {
    geos = await (await import('geos-wasm')).default({noticeHandler: () => {}});
    ({geojsonToGeosGeom: g2g, geosGeomToGeojson: gg2j} = await import('geos-wasm/helpers'));
}

const [dataPath, variant = 'base', zoomsArg = '4,6,8,10,12', perZoomArg = '300', pixelArg] = process.argv.slice(2);
const zooms = zoomsArg.split(',').map(Number);
const ALL = perZoomArg === 'all';
const perZoom = ALL ? 0 : Number(perZoomArg);
const PIXN = Number(process.env.PIXN || 200);
const doPixel = pixelArg === 'pixel';
const DUMP = process.env.DUMP ? fs.openSync(process.env.DUMP, 'w') : null;
const MV = new Map();
const MVM = ['structure', 'linework', 'buffer0'];
if (variant === 'mv') {
    for (const line of fs.readFileSync(process.env.MV, 'utf8').split('\n')) {
        if (!line) continue;
        const o = JSON.parse(line);
        if (!MV.has(o.k)) MV.set(o.k, new Map());
        MV.get(o.k).set(o.id, o.m);
    }
}

const gf = new GeometryFactory();
const reader = new GeoJSONReader(gf);

// ---------- load data, keep only valid polygon features ----------
const raw = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
const feats = [];
let srcInvalid = 0, srcTotal = 0;
for (const f of raw.features) {
    if (!f.geometry || (f.geometry.type !== 'Polygon' && f.geometry.type !== 'MultiPolygon')) continue;
    srcTotal++;
    let ok = false;
    try { ok = new IsValidOp(reader.read(f.geometry)).isValid(); } catch { ok = false; }
    if (!ok) { srcInvalid++; continue; }
    feats.push({type: 'Feature', properties: {}, geometry: f.geometry});
}
const data = {type: 'FeatureCollection', features: feats};

// ---------- tile sampling: tiles that contain boundary vertices ----------
let seed = 12345;
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const verts = [];
for (const f of feats) {
    const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
    for (const p of polys) for (const r of p) for (const c of r) verts.push(c);
}
function lngLatToTile(lng, lat, z) {
    const n = 1 << z;
    const x = Math.floor((lng + 180) / 360 * n);
    const s = Math.sin(lat * Math.PI / 180);
    const y = Math.floor((0.5 - 0.25 * Math.log((1 + s) / (1 - s)) / Math.PI) * n);
    return [Math.min(n - 1, Math.max(0, x)), Math.min(n - 1, Math.max(0, y))];
}
const tilesByZoom = {};
if (!ALL) for (const z of zooms) {
    seed = 1000 + z;
    const set = new Set();
    let tries = 0;
    while (set.size < perZoom && tries < perZoom * 50) {
        tries++;
        const c = verts[Math.floor(rnd() * verts.length)];
        const [x, y] = lngLatToTile(c[0], c[1], z);
        set.add(`${x}/${y}`);
    }
    tilesByZoom[z] = [...set].map(s => s.split('/').map(Number));
}

// ---------- options per variant ----------
const opts = {maxZoom: 14, indexMaxZoom: 5, tolerance: 3, extent: 4096, buffer: 64, generateId: true};
if (process.env.TOL) opts.tolerance = Number(process.env.TOL); // other simplification tolerance (default 3)
let round = true;
if (variant === 'noSimp') opts.tolerance = 0;
if (variant === 'noRound') round = false;
if (variant === 'raw') { opts.tolerance = 0; round = false; }
if (variant === 'clean') opts.polygonFix = 'clean';
if (variant === 'refine') opts.polygonFix = 'refine';
if (variant === 'snap') opts.polygonFix = 'snap';
if (variant === 'detect' || variant === 'hyb') opts.polygonFix = 'detect';
if (variant === 'refineNoRound') { opts.polygonFix = 'refine'; round = false; }
if (gvt.setRoundCoords) gvt.setRoundCoords(round);
if (gvt.resetFixStats) gvt.resetFixStats();

// ---------- validator helpers ----------
function signedArea(ring) {
    let sum = 0;
    for (let i = 0, len = ring.length, j = len - 1; i < len; j = i++) {
        const p1 = ring[i], p2 = ring[j];
        sum += (p2[0] - p1[0]) * (p1[1] + p2[1]);
    }
    return sum;
}
// same as maplibre-gl classifyRings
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
function closed(ring) {
    const a = ring[0], b = ring[ring.length - 1];
    return (a[0] === b[0] && a[1] === b[1]) ? ring : ring.concat([a]);
}
function toJsts(polygons) {
    const ps = [];
    for (const poly of polygons) {
        const lr = poly.map(r => gf.createLinearRing(closed(r).map(c => new Coordinate(c[0], c[1]))));
        ps.push(gf.createPolygon(lr[0], lr.slice(1)));
    }
    return gf.createMultiPolygon(ps);
}
const B = opts.buffer, E = opts.extent;
function onClipBorder(c) {
    if (!c) return false;
    const near = v => Math.abs(v + B) <= 1 || Math.abs(v - (E + B)) <= 1;
    return near(c.x) || near(c.y);
}

// ---------- pixel metric: earcut fill (as the renderer) vs reference ----------
const PX = Number(process.env.PX || 1024); // raster size for the visible tile (4 tile units per pixel at 1024)
function rasterTriangles(polygons, grid, count = false) {
    for (const poly of polygons) {
        const flat = [], holes = [];
        for (let k = 0; k < poly.length; k++) {
            if (k > 0) holes.push(flat.length / 2);
            for (const c of poly[k]) flat.push(c[0], c[1]);
        }
        const tri = earcut(flat, holes);
        for (let t = 0; t < tri.length; t += 3) {
            const a = tri[t] * 2, b = tri[t + 1] * 2, c = tri[t + 2] * 2;
            fillTri(grid, flat[a], flat[a + 1], flat[b], flat[b + 1], flat[c], flat[c + 1], count);
        }
    }
}
function fillTri(grid, x1, y1, x2, y2, x3, y3, count = false) {
    const s = PX / E;
    x1 *= s; y1 *= s; x2 *= s; y2 *= s; x3 *= s; y3 *= s;
    const minX = Math.max(0, Math.floor(Math.min(x1, x2, x3))), maxX = Math.min(PX - 1, Math.ceil(Math.max(x1, x2, x3)));
    const minY = Math.max(0, Math.floor(Math.min(y1, y2, y3))), maxY = Math.min(PX - 1, Math.ceil(Math.max(y1, y2, y3)));
    const d = (x2 - x1) * (y3 - y1) - (y2 - y1) * (x3 - x1);
    if (d === 0) return;
    for (let py = minY; py <= maxY; py++) {
        for (let px = minX; px <= maxX; px++) {
            const cx = px + 0.5, cy = py + 0.5;
            const w1 = ((x2 - cx) * (y3 - cy) - (y2 - cy) * (x3 - cx)) / d;
            const w2 = ((x3 - cx) * (y1 - cy) - (y3 - cy) * (x1 - cx)) / d;
            const w3 = 1 - w1 - w2;
            if (count) { if (w1 > 1e-9 && w2 > 1e-9 && w3 > 1e-9 && grid[py * PX + px] < 255) grid[py * PX + px]++; }
            else if (w1 >= 0 && w2 >= 0 && w3 >= 0) grid[py * PX + px] = 1;
        }
    }
}
// reference: even-odd scanline fill of the ORIGINAL (unsimplified, unrounded) geometry in tile space
function rasterEvenOdd(rings, grid, bb = null) {
    const s = PX / E;
    const py0 = bb ? bb[2] : 0, py1 = bb ? bb[3] : PX - 1;
    for (let py = py0; py <= py1; py++) {
        const cy = (py + 0.5) / s;
        const xs = [];
        for (const ring of rings) {
            for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
                const [ax, ay] = ring[j], [bx, by] = ring[i];
                if ((ay > cy) !== (by > cy)) xs.push(ax + (cy - ay) * (bx - ax) / (by - ay));
            }
        }
        xs.sort((a, b) => a - b);
        for (let k = 0; k + 1 < xs.length; k += 2) {
            const x0 = Math.max(0, Math.ceil(xs[k] * s - 0.5)), x1 = Math.min(PX - 1, Math.floor(xs[k + 1] * s - 0.5));
            for (let px = x0; px <= x1; px++) grid[py * PX + px] ^= 1;
        }
    }
}
// scratch grid reused per feature; pixel bbox of a set of rings (clamped), cleared after use
const SCR = new Uint8Array(PX * PX);
function pixBox(rings) {
    const s = PX / E;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const r of rings) for (const c of r) {
        if (c[0] < x0) x0 = c[0]; if (c[0] > x1) x1 = c[0];
        if (c[1] < y0) y0 = c[1]; if (c[1] > y1) y1 = c[1];
    }
    if (x0 === Infinity) return null;
    const bx0 = Math.max(0, Math.floor(x0 * s) - 1), bx1 = Math.min(PX - 1, Math.ceil(x1 * s) + 1);
    const by0 = Math.max(0, Math.floor(y0 * s) - 1), by1 = Math.min(PX - 1, Math.ceil(y1 * s) + 1);
    if (bx0 > bx1 || by0 > by1) return null;
    return [bx0, bx1, by0, by1];
}
function orAndClear(src, dst, bb) {
    for (let py = bb[2]; py <= bb[3]; py++) for (let px = bb[0]; px <= bb[1]; px++) {
        const i = py * PX + px;
        dst[i] |= src[i]; src[i] = 0;
    }
}
function dilate(g) {
    const o = new Uint8Array(g.length);
    for (let y = 0; y < PX; y++) for (let x = 0; x < PX; x++) {
        let v = 0;
        for (let dy = -1; dy <= 1 && !v; dy++) for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx, yy = y + dy;
            if (xx >= 0 && yy >= 0 && xx < PX && yy < PX && g[yy * PX + xx]) { v = 1; break; }
        }
        o[y * PX + x] = v;
    }
    return o;
}
function erode(g) {
    const inv = g.map(v => v ? 0 : 1);
    return dilate(inv).map(v => v ? 0 : 1);
}

// reference tiles (unsimplified, unrounded), built lazily with the stock code path
let refIndex = null;
function refTile(z, x, y) {
    if (!refIndex) {
        if (gvt.setRoundCoords) gvt.setRoundCoords(false);
        refIndex = new GeoJSONVT(data, {...opts, tolerance: 0, polygonFix: 'none', indexMaxZoom: 0});
    }
    if (gvt.setRoundCoords) gvt.setRoundCoords(false);
    const t = refIndex.getTile(z, x, y);
    if (gvt.setRoundCoords) gvt.setRoundCoords(round);
    return t;
}

// ---------- MVT geometry size (zigzag varints of the command stream), bytes ----------
function vlen(v) { v = v < 0 ? -2 * v - 1 : 2 * v; let n = 1; while (v >= 128) { v = Math.floor(v / 128); n++; } return n; }
function geomBytes(geometry) {
    let b = 0, px = 0, py = 0;
    for (const ring of geometry) {
        if (ring.length < 3) continue;
        const n = ring.length - (ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1] ? 1 : 0);
        b += 1 + vlen(n - 1) + 1; // MoveTo, LineTo(count), ClosePath commands (approx.)
        for (let i = 0; i < n; i++) { b += vlen(ring[i][0] - px) + vlen(ring[i][1] - py); px = ring[i][0]; py = ring[i][1]; }
    }
    return b + 4; // id, type, geometry tag/length
}
function absArea(rings) { let a = 0; for (const r of rings) a += signedArea(r); return Math.abs(a) / 2; }
// stock output for the lost-feature count (a separate index, stock code path)
let stockIndex = null;
function stockTile(z, x, y) {
    if (variant === 'base' || variant === 'repair') return null;
    if (!stockIndex) {
        if (gvt.setRoundCoords) gvt.setRoundCoords(true);
        stockIndex = new GeoJSONVT(data, {...opts, polygonFix: 'none'});
        if (gvt.setRoundCoords) gvt.setRoundCoords(round);
    }
    return stockIndex.getTile(z, x, y);
}
const LOST_AREA = 64; // tile units^2 (1 screen pixel at 512 px tiles)

// ---------- GEOS repairs of the invalid stock features (variant mv), only in tiles that have one ----------
function ownPolys(f) {
    const live = f.geometry.filter(rg => signedArea(rg) !== 0);
    return live.length ? classifyRings(live.map(rg => rg.slice())) : null;
}
function pixOf(features, refGrid) {
    const outGrid = new Uint8Array(PX * PX);
    let od = 0;
    for (const fp of features) {
        rasterTriangles(fp, outGrid);
        const bb = pixBox(fp.flat());
        if (!bb) continue;
        rasterTriangles(fp, SCR, true);
        for (let py = bb[2]; py <= bb[3]; py++) for (let px = bb[0]; px <= bb[1]; px++) {
            const i = py * PX + px;
            if (SCR[i] >= 2) od++;
            SCR[i] = 0;
        }
    }
    const dil = dilate(refGrid), ero = erode(refGrid);
    let gross = 0;
    for (let i = 0; i < outGrid.length; i++) {
        if (outGrid[i] && !dil[i]) gross++;
        else if (!outGrid[i] && ero[i]) gross++;
    }
    return [gross, od];
}
function mvTile(z, x, y, tile, r, sampled) {
    const fixes = MV.get(`${z}/${x}/${y}`);
    if (!fixes) return;
    if (!r.mv) { r.mv = {}; for (const m of ['stock', ...MVM]) r.mv[m] = {features: 0, invalid: 0, emptied: 0, lost: 0, areaIn: 0, areaOut: 0, gross: 0, overdraw: 0, pixTiles: 0}; }
    const base = [];
    const per = {}; for (const m of MVM) per[m] = [];
    for (let fi = 0; fi < tile.features.length; fi++) {
        const f = tile.features[fi];
        if (f.type !== 3) continue;
        const own = ownPolys(f);
        if (!own) continue;
        base.push(own);
        const fx = fixes.get(fi); // features are keyed by their index in the tile (wrapped copies share an id)
        for (const m of MVM) {
            if (!fx) { per[m].push(own); continue; }
            const polys = fx[m];
            const st = r.mv[m];
            st.features++;
            const aIn = absArea(f.geometry);
            st.areaIn += aIn;
            if (!polys.length) { st.emptied++; if (aIn >= LOST_AREA) st.lost++; continue; }
            let a = 0; for (const p of polys) { a += Math.abs(signedArea(p[0])) / 2; for (let h = 1; h < p.length; h++) a -= Math.abs(signedArea(p[h])) / 2; }
            st.areaOut += a;
            let bad = false;
            try { bad = !!new IsValidOp(toJsts(polys)).getValidationError(); } catch { bad = true; }
            if (bad) st.invalid++;
            per[m].push(polys);
        }
        if (fx) r.mv.stock.features++;
    }
    if (!(doPixel && sampled)) return;
    const ref = refTile(z, x, y);
    const refGrid = new Uint8Array(PX * PX);
    if (ref) for (const f of ref.features) if (f.type === 3) {
        const bb = pixBox(f.geometry);
        if (!bb) continue;
        rasterEvenOdd(f.geometry, SCR, bb);
        orAndClear(SCR, refGrid, bb);
    }
    for (const [m, feats] of [['stock', base], ...MVM.map(m => [m, per[m]])]) {
        const [g, od] = pixOf(feats, refGrid);
        r.mv[m].gross += g; r.mv[m].overdraw += od; r.mv[m].pixTiles++;
    }
}

// ---------- hybrid (variant hyb): GEOS buffer(0) in WebAssembly on the flagged features ----------
function polysOfGeojson(g, out) {
    if (!g) return out;
    if (g.type === 'Polygon') out.push(g.coordinates);
    else if (g.type === 'MultiPolygon') for (const p of g.coordinates) out.push(p);
    else if (g.type === 'GeometryCollection') for (const h of g.geometries) polysOfGeojson(h, out);
    return out;
}
function geosBuffer0(polygons) {
    const gj = {type: 'MultiPolygon', coordinates: polygons.map(p => p.map(r => closed(r)))};
    const ptr = g2g(gj, geos);
    if (!ptr) return null;
    const b = geos.GEOSBuffer(ptr, 0, 8);
    geos.GEOSGeom_destroy(ptr);
    if (!b) return null;
    const res = gg2j(b, geos);
    geos.GEOSGeom_destroy(b);
    return polysOfGeojson(res, []);
}
// round to the grid as a tile encoder must, drop repeated points and rings without area,
// orient shells like the first ring of the feature (geojson-vt writes a shell first), holes the other way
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
            const want = k === 0 ? shellSign : -shellSign;
            if (Math.sign(a) !== want) r.reverse();
            r.push(r[0]);
            out.push(r);
        }
    }
    return out;
}
function hybTile(z, x, y, tile, r) {
    for (let fi = 0; fi < tile.features.length; fi++) {
        const f = tile.features[fi];
        if (f.type !== 3 || !f.flag) continue;
        r.hybFlagged++;
        const live = f.geometry.filter(rg => signedArea(rg) !== 0);
        if (!live.length) continue;
        const polygons = classifyRings(live.map(rg => rg.slice()));
        let bad = true;
        try { bad = !!new IsValidOp(toJsts(polygons)).getValidationError(); } catch { bad = true; }
        if (bad) r.hybFlaggedInvalid++; else r.hybFlaggedValid++;
        if (DUMP) fs.writeSync(DUMP, JSON.stringify({k: `${z}/${x}/${y}`, id: fi, border: false, polys: polygons}) + '\n');
        const shellSign = Math.sign(signedArea(f.geometry[0]));
        const tg = cpu();
        let fixed = null;
        if (HYBFIX.size) fixed = HYBFIX.get(`${z}/${x}/${y}#${fi}`) || null;
        else { try { fixed = geosBuffer0(polygons); } catch { fixed = null; } }
        r.hybMs += cpu() - tg;
        if (!fixed) { r.hybFailed++; continue; }
        if (fixed.length) {
            let badF = true;
            try { badF = !!new IsValidOp(toJsts(fixed)).getValidationError(); } catch { badF = true; }
            if (badF) r.hybInvalidFloat++;
        }
        const rings = roundRings(fixed, shellSign);
        if (!rings.length) r.hybEmptied++;
        f.geometry = rings;
        f.hybFixed = 1;
    }
}

// ---------- run ----------
const cpu = () => { const u = process.cpuUsage(); return (u.user + u.system) / 1000; }; // ms of CPU, robust to a busy machine
const t0 = cpu();
const index = new GeoJSONVT(data, opts);
const tIndex = cpu() - t0;

const result = {dataset: path.basename(dataPath), variant, srcTotal, srcInvalid, srcUsed: feats.length, indexMs: +tIndex.toFixed(1), zooms: {}};
let prevNonEmpty = [[0, 0]];
let prevZ = 0;
for (const z of zooms) {
    if (ALL) { // children of the non-empty tiles of the zoom above (zooms are listed without gaps)
        if (z === 0) tilesByZoom[0] = [[0, 0]];
        else {
            const d = 1 << (z - prevZ), list = [];
            for (const [px, py] of prevNonEmpty) for (let dx = 0; dx < d; dx++) for (let dy = 0; dy < d; dy++) list.push([px * d + dx, py * d + dy]);
            tilesByZoom[z] = list;
        }
    }
    const nonEmpty = [];
    // pixel sample: seeded choice of PIXN tiles among the candidates (all candidate tiles when there are fewer)
    let pixSet = null;
    if (ALL && tilesByZoom[z].length > PIXN) {
        seed = 2000 + z; pixSet = new Set();
        const L = tilesByZoom[z];
        let guard = 0;
        while (pixSet.size < PIXN && guard++ < PIXN * 50) pixSet.add(Math.floor(rnd() * L.length));
    }
    const r = {hybFlagged: 0, hybFlaggedInvalid: 0, hybFlaggedValid: 0, hybMissed: 0, hybInvalidFloat: 0, hybEmptied: 0, hybFailed: 0, hybMs: 0, hybInvalidFixed: 0,
        geomBytes: 0, lostFeatures: 0, lostArea: 0, candidates: tilesByZoom[z].length, tiles: 0, polyFeatures: 0, collapsedFeatures: 0, repaired: 0, invalidAfterRepair: 0, repairEmptied: 0, pixInconsistent: 0, pixTilesInconsistent: 0, pixOverdraw: 0, pixTilesOverdraw: 0, invalidFeatures: 0, invalidNonBorder: 0, rings: 0, degenerateRings: 0, vertices: 0,
        tileMs: 0, repairMs: 0, repairAreaChange: 0, errors: {}, pixTiles: 0, pixGross: 0, pixTilesWithGross: 0, examples: []};
    for (let ti = 0; ti < tilesByZoom[z].length; ti++) {
        const [x, y] = tilesByZoom[z][ti];
        const ts = cpu();
        const tile = index.getTile(z, x, y);
        r.tileMs += cpu() - ts;
        if (!tile) continue;
        nonEmpty.push([x, y]); // the tile exists (has source data): descend even if all rings collapsed here
        if (!tile.features.some(f => f.type === 3)) continue;
        r.tiles++;
        if (variant === 'mv') { mvTile(z, x, y, tile, r, !pixSet || pixSet.has(ti)); continue; }
        if (variant === 'hyb') hybTile(z, x, y, tile, r);
        const st = stockTile(z, x, y);
        if (st) {
            const have = new Set();
            for (const f of tile.features) if (f.type === 3 && f.geometry.some(rg => signedArea(rg) !== 0)) have.add(f.id);
            for (const f of st.features) {
                if (f.type !== 3 || have.has(f.id)) continue;
                const a = absArea(f.geometry);
                if (a >= LOST_AREA) { r.lostFeatures++; r.lostArea += a; }
            }
        }
        const renderPolys = [];
        const renderFeatures = [];
        for (const f of tile.features) {
            if (f.type !== 3) continue;
            r.polyFeatures++;
            r.geomBytes += geomBytes(f.geometry);
            for (const ring of f.geometry) { r.rings++; r.vertices += ring.length; if (signedArea(ring) === 0) r.degenerateRings++; }
            // zero-area rings are dropped by the renderer (harmless), count them apart
            const live = f.geometry.filter(rg => signedArea(rg) !== 0);
            if (!live.length) { r.collapsedFeatures++; continue; }
            const polygons = classifyRings(live.map(rg => rg.slice()));
            let err = null, geom = null;
            try {
                const tv = cpu();
                geom = toJsts(polygons);
                const op = new IsValidOp(geom);
                err = op.getValidationError();
                r.valMs = (r.valMs || 0) + cpu() - tv;
            } catch (e) { err = {getMessage: () => 'construct failed', getCoordinate: () => null}; }
            if (err) {
                const border = onClipBorder(err.getCoordinate());
                const key = err.getMessage() + (border ? ' @clipBorder' : '');
                r.errors[key] = (r.errors[key] || 0) + 1;
                r.invalidFeatures++;
                if (variant === 'hyb') { if (f.hybFixed) r.hybInvalidFixed++; else r.hybMissed++; }
                if (DUMP && variant !== 'hyb') fs.writeSync(DUMP, JSON.stringify({k: `${z}/${x}/${y}`, id: tile.features.indexOf(f), border, polys: polygons}) + '\n');
                if (!border) {
                    r.invalidNonBorder++;
                    if (r.examples.length < 5) r.examples.push({z, x, y, msg: err.getMessage(), at: err.getCoordinate() ? [err.getCoordinate().x, err.getCoordinate().y] : null});
                }
                if (variant === 'repair' && geom) {
                    const tr = cpu();
                    const fixed = BufferOp.bufferOp(geom, 0);
                    r.repairMs += cpu() - tr;
                    r.repaired++;
                    const e2 = new IsValidOp(fixed).getValidationError();
                    if (e2) r.invalidAfterRepair++;
                    if (fixed.isEmpty()) r.repairEmptied++;
                    // render the repaired geometry instead
                    polygons.length = 0;
                    for (let gi = 0; gi < fixed.getNumGeometries(); gi++) {
                        const pg = fixed.getGeometryN(gi);
                        if (pg.getGeometryType() !== 'Polygon') continue;
                        const rings = [pg.getExteriorRing()];
                        for (let h = 0; h < pg.getNumInteriorRing(); h++) rings.push(pg.getInteriorRingN(h));
                        polygons.push(rings.map(rg => rg.getCoordinates().map(c => [c.x, c.y])));
                    }
                }
            }
            renderPolys.push(...polygons);
            renderFeatures.push(polygons);
        }
        if (doPixel && (!pixSet || pixSet.has(ti))) {
            const ref = refTile(z, x, y);
            const refGrid = new Uint8Array(PX * PX);
            if (ref) for (const f of ref.features) if (f.type === 3) {
                // even-odd per feature, OR across features (work only inside the feature bbox)
                const bb = pixBox(f.geometry);
                if (!bb) continue;
                rasterEvenOdd(f.geometry, SCR, bb);
                orAndClear(SCR, refGrid, bb);
            }
            const outGrid = new Uint8Array(PX * PX);
            rasterTriangles(renderPolys, outGrid);
            // overdraw: pixels covered by two or more triangles of the same feature
            // (a valid polygon triangulates without overlap; overlap shows as dark bands with opacity < 1)
            let od = 0;
            for (const fp of renderFeatures) {
                const bb = pixBox(fp.flat());
                if (!bb) continue;
                rasterTriangles(fp, SCR, true);
                for (let py = bb[2]; py <= bb[3]; py++) for (let px = bb[0]; px <= bb[1]; px++) {
                    const i = py * PX + px;
                    if (SCR[i] >= 2) od++;
                    SCR[i] = 0;
                }
            }
            r.pixOverdraw += od;
            if (od > 0) r.pixTilesOverdraw++;
            // what the output geometry itself says (even-odd per feature), vs what the renderer draws
            const ownGrid = new Uint8Array(PX * PX);
            for (const fp of renderFeatures) {
                const rings = fp.flat();
                const bb = pixBox(rings);
                if (!bb) continue;
                rasterEvenOdd(rings, SCR, bb);
                orAndClear(SCR, ownGrid, bb);
            }
            const odil = dilate(ownGrid), oero = erode(ownGrid);
            let inc = 0;
            for (let i = 0; i < outGrid.length; i++) {
                if (outGrid[i] && !odil[i]) inc++;
                else if (!outGrid[i] && oero[i]) inc++;
            }
            r.pixInconsistent += inc;
            if (inc > 0) r.pixTilesInconsistent++;
            const dil = dilate(refGrid), ero = erode(refGrid);
            let gross = 0;
            for (let i = 0; i < outGrid.length; i++) {
                if (outGrid[i] && !dil[i]) gross++;
                else if (!outGrid[i] && ero[i]) gross++;
            }
            r.pixTiles++;
            r.pixGross += gross;
            if (gross > 0) r.pixTilesWithGross++;
        }
    }
    r.tileMs = +r.tileMs.toFixed(1);
    r.repairMs = +r.repairMs.toFixed(1);
    r.hybMs = +r.hybMs.toFixed(1);
    r.lostArea = Math.round(r.lostArea);
    result.zooms[z] = r;
    prevNonEmpty = nonEmpty; prevZ = z;
    if (global.gc) global.gc();
}
if (gvt.fixStats) result.fixStats = {...gvt.fixStats};
if (geos) result.geosWasm = geos.GEOSversion();
console.log(JSON.stringify(result));
