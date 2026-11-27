# geojson-vt-tile-validity

Code, scripts and results for the paper "Keeping polygons valid in client-side vector tiles: measuring and repairing simplification errors inside geojson-vt" (Roman Radchenko, Independent Researcher).

## Contents

- `patch/geojson-vt-6.3.1-polygon-fix.patch` - the change to MapLibre geojson-vt 6.3.1 (tag v6.3.1 of https://github.com/maplibre/geojson-vt). It adds the option `polygonFix: 'refine' | 'snap'` (off by default, then the tiles are the same as with 6.3.1), the repair in `src/polygon-fix.ts`, four tests in `src/polygon-fix.test.ts`, a research mode `'detect'` (step 1 and the tests only, the feature is flagged in the tile output) for the hybrid with GEOS, and a measurement probe for the snap rounding shift that is off by default. Apply with `git apply` on v6.3.1, then `npm install && npm test && npm run build`.
- `scripts/` - measurement, repair, timing and figure scripts. `run_all.sh` lists every run of the paper with its arguments.
  - `measure.mjs` - validity (JTS IsValidOp through JSTS), lost features, misfilled pixels, double fill and size for every non-empty tile, with the variants stock, refine, refine+snap, stock + JSTS buffer(0), the redraw of the GEOS repairs and the hybrid.
  - `geos_repair.py` - GEOS repairs (buffer(0), MakeValid 'linework' and 'structure') through Shapely.
  - `timing.mjs`, `timing_per_tile.mjs` - time of the whole pyramid (variants alternate in every repetition) and time per tile on demand, including GEOS in WebAssembly (geos-wasm).
  - `tile_hash.mjs` - hash of the geometry of every tile, to compare builds.
  - `jsts_vs_geos.mjs` - buffer(0) in JSTS against GEOS on the same features.
  - `geos_version_check.mjs`, `geos_version_check.py` - buffer(0) of one feature in GEOS 3.13.0 (WebAssembly) and 3.14.1 (Shapely).
  - `parent_child.mjs`, `fixture_diff.mjs`, `shift.mjs`, `antarctica_area.mjs`, `visiblecheck.mjs`, `samecheck.mjs` - the smaller checks of the paper.
  - `figdump.mjs`, `fig.py` - figures 1, 2 and 4.
  - `summarize.py` - all tables of the paper from `results/`, written to `results/summary.md` and `results/summary.json`.
  - `fetch_data.sh`, `osm2geojson.py`, `srcfix.mjs`, `prep_n03.py` - download and preparation of the data.
- `results/` - raw JSON output of every run (one file per data set and variant) and `summary.md`. Folders: `validity`, `repair_after_tiling`, `hybrid`, `versions` (published 6.3.3 and 7.0.1), `identity`, `timing`, `tolerance`, `jsts_vs_geos`, `parent_child`, `shift`, `ablation`, `fixture`. The tags in square brackets in the paper name these folders.
- `data/` - the prepared extracts: `osm_turku_islands.geojson`, `osm_saimaa_water.geojson` (© OpenStreetMap contributors, ODbL 1.0, downloaded through the Overpass API on 17 November 2026), `n03_amami.geojson` (see below). Natural Earth files are downloaded by `fetch_data.sh` (public domain, natural-earth-vector commit ca96624a56).
- `figures/` - figures of the paper.

## Builds behind the results

The stock, refine and refine+snap counts were produced with earlier builds of the same code during the work. `results/identity` shows that their tiles have the same geometry as the build from `patch/` (and, with the option off, as the npm package @maplibre/geojson-vt 6.3.1) at every zoom of the validity runs, on all eight data sets. The hybrid, timing, tolerance and check runs used the build from `patch/`. `measure.mjs` is the final version of the measurement script. The earlier runs used earlier versions of it with the same metrics, and the stock counts of `results/validity` are reproduced by `measure.mjs` (for example `results/jsts_vs_geos` and the check in the next section).

## Reproducing one number

From a folder with `jsts@2.12.1`, `earcut@3.2.4` and `geos-wasm@3.1.1` installed (`npm install`), with `data/` and a build of the patched library:

```
GVT_LIB=<geojson-vt.mjs built from patch/> node measure.mjs data/n03_amami.geojson base 0,1,2,3,4,5,6,7,8,9,10,11,12,13 all pixel
```

prints the stock row of the Amami Islands: 466 features in tiles, 5 invalid inside the tile, 8 including the clip line, 38 misfilled and 32 double-filled pixels (`results/validity/n03_amami__stock.json`).

## Data sources and licences

- Natural Earth: public domain.
- OpenStreetMap: © OpenStreetMap contributors, Open Database License 1.0. The two extracts in `data/` are derived databases under the ODbL.
- Amami Islands: "National Land Numerical Information (Administrative areas, N03), 2025 edition" (Ministry of Land, Infrastructure, Transport and Tourism of Japan), https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-N03-2025.html, CC BY 4.0. Processed by the author: features of Amami City in the extent of geojson-vt issue 185 (`prep_n03.py`). 出典：「国土数値情報（行政区域データ）」（国土交通省）を加工して作成.
- The file attached to geojson-vt issue 185 (a different data set with a non-commercial licence) is not used and not included.

## Licence

The scripts and the patch are released under the MIT licence (`LICENSE`). MapLibre geojson-vt itself is under the MIT licence of its authors (MapLibre contributors), which applies to the parts of the patch context taken from it. The data keep their own licences listed above.

## Environment of the runs

Apple M5 Pro, macOS 27.2, Node.js 24.22, JSTS 2.12.1, earcut 3.2.4, geos-wasm 3.1.1 (GEOS 3.13.0), Python 3.14 with Shapely 2.2.0 (GEOS 3.14.1).
