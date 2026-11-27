#!/bin/bash
# Downloads and prepares the eight data sets into ./data. Needs curl, python3, node (with jsts for srcfix.mjs).
# Natural Earth: GeoJSON files of nvkelso/natural-earth-vector at commit ca96624a56 (public domain).
# OSM: Overpass API. The extracts of the paper were downloaded on 17 November 2026. The queries below are
#   written from the parameters recorded at download time (bounding box, tags, "out geom"). A new download gives the
#   current OSM state, not that of 17 November 2026. The prepared extracts used in the paper are in data/ (ODbL).
# N03: MLIT, CC BY 4.0, see prep_n03.py.
set -e
mkdir -p data && cd data
NE=https://raw.githubusercontent.com/nvkelso/natural-earth-vector/ca96624a56
for f in 50m_cultural/ne_50m_admin_0_countries 10m_physical/ne_10m_lakes 10m_cultural/ne_10m_admin_0_countries \
         10m_cultural/ne_10m_admin_1_states_provinces 10m_physical/ne_10m_land; do
  curl -sSfL -o $(basename $f).geojson "$NE/geojson/$(basename $f).geojson" || echo "check the path of $f in the repository"
done
OP=https://overpass-api.de/api/interpreter
curl -sSf --data-urlencode 'data=[out:json][timeout:180];way["natural"="coastline"](60.0,21.6,60.3,22.2);out geom;' $OP -o osm_turku_coast_raw.json
curl -sSf --data-urlencode 'data=[out:json][timeout:180];(way["natural"="water"](61.05,28.0,61.45,28.8);relation["natural"="water"](61.05,28.0,61.45,28.8););out geom;' $OP -o osm_saimaa_water_raw.json
python3 ../scripts/osm2geojson.py coast osm_turku_coast_raw.json osm_turku_islands.geojson
python3 ../scripts/osm2geojson.py water osm_saimaa_water_raw.json osm_saimaa_water_assembled.geojson
node ../scripts/srcfix.mjs osm_saimaa_water_assembled.geojson osm_saimaa_water.geojson  # removes holes at the error places of the assembly
curl -sSfL -o n03_46.zip https://nlftp.mlit.go.jp/ksj/gml/data/N03/N03-2025/N03-20250101_46_GML.zip
unzip -o -q n03_46.zip -d n03_46
python3 ../scripts/prep_n03.py n03_46/N03-20250101_46.geojson n03_amami.geojson
