// Compares us-states fixture tiles: stock vs polygonFix modes. Counts tiles/features that differ and why.
import fs from 'node:fs';
import {pathToFileURL} from 'node:url';
const gvt = await import(pathToFileURL(process.env.GVT_LIB).href);
// node fixture_diff.mjs <test/fixtures/us-states.json of geojson-vt>, GVT_LIB=<build with the patch>
const data = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
function gen(mode) {
  const idx = new gvt.GeoJSONVT(data, {indexMaxZoom: 7, indexMaxPoints: 200, polygonFix: mode});
  const out = {};
  const T = idx.tileIndex.tiles; for (const id in T) { const t = T[id]; out[`z${t.z}-${t.x}-${t.y}`] = idx.getTile(t.z, t.x, t.y).features; }
  return out;
}
const base = gen('none');
for (const mode of ['clean', 'refine', 'snap']) {
  const o = gen(mode);
  let tiles = 0, tDiff = 0, fDiff = 0, ringsBase = 0, ringsMode = 0, vB = 0, vM = 0, sameAfterDedupe = 0;
  const dedupe = r => r.filter((p, i) => i === 0 || p[0] !== r[i-1][0] || p[1] !== r[i-1][1]);
  for (const k in base) {
    tiles++;
    const a = base[k], b = o[k] || [];
    if (JSON.stringify(a) === JSON.stringify(b)) continue;
    tDiff++;
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      const fa = a[i], fb = b[i];
      if (JSON.stringify(fa) === JSON.stringify(fb)) continue;
      fDiff++;
      if (fa && fb && fa.type === 3) {
        ringsBase += fa.geometry.length; ringsMode += fb.geometry.length;
        vB += fa.geometry.reduce((s, r) => s + r.length, 0); vM += fb.geometry.reduce((s, r) => s + r.length, 0);
        if (JSON.stringify(fa.geometry.map(dedupe)) === JSON.stringify(fb.geometry.map(dedupe))) sameAfterDedupe++;
      }
    }
  }
  console.log(JSON.stringify({mode, tiles, tilesDiffer: tDiff, featuresDiffer: fDiff, sameAfterDedupe, ringsBase, ringsMode, vertsBase: vB, vertsMode: vM}));
}
