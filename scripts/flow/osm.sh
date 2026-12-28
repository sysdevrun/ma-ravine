#!/usr/bin/env bash
# osm.sh <territory> <extract.osm.pbf> <out folder>: outside France, the land and the watercourses of OpenStreetMap
# (for example https://download.geofabrik.de/africa/mauritius.html), written with the file and field names of
# BD TOPO that dem.sh, flow.py and check.py read. Only rivers and streams are kept: a canal does not follow the slope.
# Needs flow.extent in site.json.
set -euo pipefail
site="$(dirname "$0")/../../territories/$1/site.json"; pbf="$2"; out="$3"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
read -r epsg x0 y0 x1 y1 < <(python3 -c "import json, sys; f = json.load(open(sys.argv[1]))['flow']; print(f['epsg'], *f['extent'])" "$site")
# A coastline that closes on itself (an islet) must stay a line.
printf '[lines]\nosm_id=yes\nattributes=name,waterway,natural\n[multipolygons]\nosm_id=yes\n' > "$tmp/osm.ini"
export OSM_CONFIG_FILE="$tmp/osm.ini" OGR_GEOMETRY_ACCEPT_UNCLOSED_RING=YES
rm -rf "$out"; mkdir -p "$out/ADMINISTRATIF" "$out/HYDROGRAPHIE"
ogr2ogr -q -f GPKG "$tmp/all.gpkg" "$pbf" lines -t_srs "EPSG:$epsg" -where "waterway IN ('river', 'stream') OR natural = 'coastline'"
box="ST_Intersects(geom, BuildMbr($x0, $y0, $x1, $y1))"
ogr2ogr -q "$out/HYDROGRAPHIE/TRONCON_HYDROGRAPHIQUE.shp" "$tmp/all.gpkg" -dialect sqlite -lco ENCODING=UTF-8 \
  -sql "SELECT geom, name AS NOM_C_EAU FROM lines WHERE waterway IS NOT NULL AND $box"
# The coastline comes in pieces: joined into islands.
ogr2ogr -q "$out/ADMINISTRATIF/COMMUNE.shp" "$tmp/all.gpkg" -dialect sqlite -nlt POLYGON -explodecollections \
  -sql "SELECT ST_Polygonize(geom) AS geom FROM lines WHERE natural = 'coastline' AND $box"
