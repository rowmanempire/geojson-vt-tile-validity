// Signed area of the features of five Antarctica tiles of NE land in each mode (see results/shift).
// node antarctica_area.mjs <geojson-vt build with the patch .mjs>, run from a folder next to data/
import fs from 'node:fs';
import {pathToFileURL} from 'node:url';
const gvt = await import(pathToFileURL(process.argv[2]).href);
const data = JSON.parse(fs.readFileSync('../data/ne_10m_land.geojson','utf8'));
const area = r => { let s=0; for (let i=0;i<r.length;i++){const a=r[i],b=r[(i+1)%r.length]; s+=a[0]*b[1]-b[0]*a[1];} return s/2; };
for (const [z,x,y] of [[7,7,127],[6,3,63],[5,1,31],[4,0,15],[3,0,7]]) {
  const out = {};
  for (const v of ['none','refine','snap']) {
    const idx = new gvt.GeoJSONVT(data, {maxZoom: 14, indexMaxZoom: 0, tolerance: 3, extent: 4096, buffer: 64, polygonFix: v});
    const t = idx.getTile(z,x,y);
    out[v] = t.features.filter(f=>f.type===3).map(f => ({rings: f.geometry.length, area: f.geometry.reduce((s,r)=>s+area(r),0), vis: 0}));
  }
  console.log(z,x,y, JSON.stringify(out));
}
