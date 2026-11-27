#!/bin/bash
# All runs of the paper, in the order of the results folders. Paths:
#   $ROOT     a folder with data/ (fetch_data.sh), harness/ (this scripts/ folder plus node_modules with
#             jsts 2.12.1, earcut 3.2.4 and geos-wasm 3.1.1), lib/ (the builds below) and a Python venv with Shapely 2.2.0
#   $OUT      the results folder
# Builds: lib/geojson-vt-6.3.1.mjs (npm @maplibre/geojson-vt 6.3.1, dist/geojson-vt.mjs), lib/polygon-fix.mjs
# (geojson-vt v6.3.1 with patch/geojson-vt-6.3.1-polygon-fix.patch, npm run build, dist/geojson-vt.mjs),
# lib/geojson-vt-6.3.3.mjs and lib/geojson-vt-7.0.1.mjs (npm).
# The stock, refine and refine+snap counts were produced with earlier builds of the same code. Their tile output
# is identical to lib/polygon-fix.mjs at every zoom of the runs (results/identity), so this script uses one build.
# All runs used nice -n 10 and at most two processes at a time; the timing runs ran alone.
set -e
cd $ROOT/harness
LIB=$ROOT/lib/polygon-fix.mjs
NODE="nice -n 10 node --expose-gc --max-old-space-size=12288"
SETS="n03_amami:0,1,2,3,4,5,6,7,8,9,10,11,12,13:13
osm_turku_islands:0,1,2,3,4,5,6,7,8,9,10,11,12,13,14:14
osm_saimaa_water:0,1,2,3,4,5,6,7,8,9,10,11:11
ne_50m_admin_0_countries:0,1,2,3,4,5,6,7,8:8
ne_10m_lakes:0,1,2,3,4,5,6,7,8:8
ne_10m_admin_0_countries:0,1,2,3,4,5,6,7,8:8
ne_10m_admin_1_states_provinces:0,1,2,3,4,5,6,7,8:8
ne_10m_land:0,1,2,3,4,5,6,7,8:8"
mkdir -p $OUT/validity $OUT/repair_after_tiling $OUT/hybrid $OUT/versions/6.3.3 $OUT/versions/7.0.1 $OUT/identity \
         $OUT/tolerance $OUT/jsts_vs_geos $OUT/timing $OUT/shift
for s in $SETS; do IFS=: read n z m <<< "$s"; D=$ROOT/data/$n.geojson
  # validity: stock, refine, refine+snap, stock + JSTS buffer(0)
  GVT_LIB=$LIB $NODE measure.mjs $D base $z all pixel > $OUT/validity/${n}__stock.json
  GVT_LIB=$LIB $NODE measure.mjs $D refine $z all pixel > $OUT/validity/${n}__refine.json
  GVT_LIB=$LIB $NODE measure.mjs $D snap $z all pixel > $OUT/validity/${n}__snap.json
  GVT_LIB=$LIB $NODE measure.mjs $D repair $z all pixel > $OUT/validity/${n}__jsts_repair.json
  # repair after tiling with GEOS (native, Shapely): dump of the invalid stock features, repairs, redraw
  GVT_LIB=$LIB DUMP=/tmp/$n.dump.jsonl $NODE measure.mjs $D base $z all > $OUT/repair_after_tiling/${n}__stock_validation.json
  nice -n 10 python geos_repair.py /tmp/$n.dump.jsonl /tmp/$n.fix.jsonl $OUT/repair_after_tiling/${n}__geos_times.json
  GVT_LIB=$LIB MV=/tmp/$n.fix.jsonl $NODE measure.mjs $D mv $z all pixel > $OUT/repair_after_tiling/${n}__redraw.json
  # hybrid: detector of the repair + GEOS buffer(0) in WebAssembly; native GEOS times of the same features
  GVT_LIB=$LIB DUMP=/tmp/$n.flagged.jsonl $NODE measure.mjs $D hyb $z all pixel > $OUT/hybrid/$n.json
  nice -n 10 python geos_repair.py /tmp/$n.flagged.jsonl /tmp/$n.hfix.jsonl $OUT/hybrid/${n}__geos_native_times.json
  # the same hybrid with native GEOS (Shapely) buffer(0) instead of WebAssembly
  HYBFIX=/tmp/$n.hfix.jsonl GVT_LIB=$LIB $NODE measure.mjs $D hyb $z all pixel > $OUT/hybrid/${n}__native.json
  # published versions with the ring reversal (6.3.2 and later), validity only
  GVT_LIB=$ROOT/lib/geojson-vt-6.3.3.mjs $NODE measure.mjs $D base $z all > $OUT/versions/6.3.3/$n.json
  GVT_LIB=$ROOT/lib/geojson-vt-7.0.1.mjs $NODE measure.mjs $D base $z all > $OUT/versions/7.0.1/$n.json
  # identity of the tile output (hash of every tile of the full pyramid to the last zoom of the validity runs)
  $NODE tile_hash.mjs $D $m none $ROOT/lib/geojson-vt-6.3.1.mjs $LIB >> $OUT/identity/option_off.jsonl
done
# other tolerances
for t in 1 6; do for s in ne_10m_lakes:0,1,2,3,4,5,6,7,8 osm_turku_islands:0,1,2,3,4,5,6,7,8,9,10,11,12,13,14; do
  n=${s%%:*}; z=${s##*:}
  for v in base snap; do TOL=$t GVT_LIB=$LIB $NODE measure.mjs $ROOT/data/$n.geojson $v $z all > $OUT/tolerance/${n}__tol${t}__$v.json; done
done; done
# buffer(0) in JSTS against GEOS on the invalid stock features of two sets
for s in osm_turku_islands:0,1,2,3,4,5,6,7,8,9,10,11,12,13,14 ne_50m_admin_0_countries:0,1,2,3,4,5,6,7,8; do n=${s%%:*}; z=${s##*:}
  GVT_LIB=$LIB DUMP=/tmp/$n.dump.jsonl $NODE measure.mjs $ROOT/data/$n.geojson base $z all > /dev/null
  nice -n 10 node jsts_vs_geos.mjs /tmp/$n.dump.jsonl > $OUT/jsts_vs_geos/$n.json
done
# snap rounding shift probe (probeSnapShift on) and the Antarctica tiles
for s in osm_turku_islands:14 osm_saimaa_water:11 ne_50m_admin_0_countries:8 ne_10m_lakes:8 ne_10m_admin_0_countries:8 ne_10m_admin_1_states_provinces:8 ne_10m_land:8; do
  $NODE shift.mjs $LIB $ROOT/data/${s%%:*}.geojson ${s##*:} >> $OUT/shift/shift_seven_sets.jsonl; done
$NODE shift.mjs $LIB $ROOT/data/n03_amami.geojson 13 >> $OUT/shift/shift_n03_amami.jsonl
node antarctica_area.mjs $LIB > $OUT/shift/antarctica_area.txt
# two Saimaa features where buffer(0) differs between GEOS 3.13.0 (WebAssembly) and 3.14.1 (Shapely)
for t in 9/295/144:4 7/74/35:0; do
  node geos_version_check.mjs $LIB $ROOT/data/osm_saimaa_water.geojson ${t%%:*} ${t##*:} /tmp/feature.json >> $OUT/hybrid/geos_version_check.jsonl
  python geos_version_check.py /tmp/feature.json >> $OUT/hybrid/geos_version_check.jsonl
done
# parent and child tiles, and the us-states fixture of geojson-vt (test/fixtures/us-states.json)
mkdir -p $OUT/parent_child $OUT/fixture
for s in ne_10m_lakes:6 osm_turku_islands:12; do node parent_child.mjs $LIB $ROOT/data/${s%%:*}.geojson ${s##*:} >> $OUT/parent_child/parent_child.jsonl; done
GVT_LIB=$LIB node fixture_diff.mjs $ROOT/geojson-vt/test/fixtures/us-states.json > $OUT/fixture/us_states.jsonl
# timing (alone on the machine): whole pyramid, then time per tile on demand
V="npm:$ROOT/lib/geojson-vt-6.3.1.mjs:base base:$LIB:base refine:$LIB:refine snap:$LIB:snap detect:$LIB:detect hyb:$LIB:hyb geos:$LIB:geos repair:$LIB:repair"
for s in n03_amami:12:5 osm_turku_islands:12:5 ne_10m_lakes:6:5 ne_50m_admin_0_countries:6:5 ne_10m_admin_0_countries:6:5 ne_10m_land:6:5 ne_10m_admin_1_states_provinces:6:5 ne_10m_admin_0_countries:8:3 osm_saimaa_water:10:3; do
  IFS=: read n z k <<< "$s"
  $NODE timing.mjs $ROOT/data/$n.geojson $z $k $V | tail -1 >> $OUT/timing/pyramid.jsonl
done
for s in ne_10m_admin_0_countries:8 osm_saimaa_water:10; do
  $NODE timing_per_tile.mjs $ROOT/data/${s%%:*}.geojson ${s##*:} base:$LIB:base snap:$LIB:snap hyb:$LIB:hyb geos:$LIB:geos | tail -1 >> $OUT/timing/per_tile.jsonl
done
python3 summarize.py $OUT
