#!/usr/bin/env bash
# topo.sh <territory> <BD TOPO data folder> <out folder>: where IGN does not publish in UTM (Corsica: Lambert 93,
# flow.sourceEpsg in site.json), the layers of BD TOPO read by dem.sh, flow.py and check.py in the projection of the
# flow grid, with the same file and field names. The out folder takes the place of the BD TOPO one.
set -euo pipefail
site="$(dirname "$0")/../../territories/$1/site.json"; topo="$2"; out="$3"
read -r epsg from < <(python3 -c "import json, sys; f = json.load(open(sys.argv[1]))['flow']; print(f['epsg'], f['sourceEpsg'])" "$site")
rm -rf "$out"; mkdir -p "$out/ADMINISTRATIF" "$out/HYDROGRAPHIE"
for layer in ADMINISTRATIF/COMMUNE HYDROGRAPHIE/TRONCON_HYDROGRAPHIQUE HYDROGRAPHIE/SURFACE_HYDROGRAPHIQUE; do
  ogr2ogr -q -s_srs "EPSG:$from" -t_srs "EPSG:$epsg" -lco ENCODING=UTF-8 "$out/$layer.shp" "$topo/$layer.shp"
done
