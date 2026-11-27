// Removes holes that take part in validation errors (wrongly assembled OSM junctions), up to N rounds.
import fs from 'node:fs';
import GeometryFactory from 'jsts/org/locationtech/jts/geom/GeometryFactory.js';
import GeoJSONReader from 'jsts/org/locationtech/jts/io/GeoJSONReader.js';
import IsValidOp from 'jsts/org/locationtech/jts/operation/valid/IsValidOp.js';
const reader = new GeoJSONReader(new GeometryFactory());
const [src, dst] = process.argv.slice(2);
const d = JSON.parse(fs.readFileSync(src, 'utf8'));
let removedTotal = 0;
for (const f of d.features) {
  if (f.geometry.type !== 'Polygon') continue;
  for (let round = 0; round < 200; round++) {
    const op = new IsValidOp(reader.read(f.geometry));
    if (op.isValid()) { if (round) console.log(f.properties, 'valid after', round, 'rounds'); break; }
    const c = op.getValidationError().getCoordinate();
    const rings = f.geometry.coordinates;
    // holes with a vertex or an edge through the error point
    const hit = [];
    for (let i = 1; i < rings.length; i++) {
      const r = rings[i];
      for (let k = 1; k < r.length; k++) {
        const [x1, y1] = r[k - 1], [x2, y2] = r[k];
        const cr = (x2 - x1) * (c.y - y1) - (y2 - y1) * (c.x - x1);
        const len = Math.hypot(x2 - x1, y2 - y1);
        if (Math.abs(cr) <= 1e-9 * Math.max(len, 1e-9) && c.x >= Math.min(x1, x2) - 1e-9 && c.x <= Math.max(x1, x2) + 1e-9 && c.y >= Math.min(y1, y2) - 1e-9 && c.y <= Math.max(y1, y2) + 1e-9) { hit.push(i); break; }
      }
    }
    if (!hit.length) { console.log(f.properties, 'error not on a hole', c.x, c.y, op.getValidationError().getMessage()); break; }
    for (const i of hit.reverse()) rings.splice(i, 1);
    removedTotal += hit.length;
  }
}
fs.writeFileSync(dst, JSON.stringify(d));
console.log('holes removed', removedTotal);
