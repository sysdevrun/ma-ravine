#!/usr/bin/env bash
# dem.sh <territory> <mosaic (.vrt)> <BD TOPO data folder> <out.tif>: terrain model of the territory at half the cell
# size of its flow grid (5 m for 10 m cells), mean of the source cells.
# The mosaic is a GDAL virtual raster over the IGN terrain tiles (LiDAR HD or RGE ALTI MNT), nodata -9999. The extent is
# the one of territories/<territory>/site.json, or the communes with 500 m around.
set -euo pipefail
site="$(dirname "$0")/../../territories/$1/site.json"
read -r epsg from res te < <(python3 - "$site" "$3" <<'P'
import json, struct, sys
s = json.load(open(sys.argv[1])); f = s['flow']; e = f.get('extent')
if not e:
    with open(sys.argv[2] + '/ADMINISTRATIF/COMMUNE.shp', 'rb') as shp: x0, y0, x1, y1 = struct.unpack('<4d', shp.read(100)[36:68])
    m = 500; e = [int((x0 - m) // m) * m, int((y0 - m) // m) * m, int(-(-(x1 + m) // m)) * m, int(-(-(y1 + m) // m)) * m]
print(f['epsg'], f.get('sourceEpsg', f['epsg']), s['cell'] / 2, *e)
P
)
# shellcheck disable=SC2086
gdalwarp -overwrite -t_srs "EPSG:$epsg" -s_srs "EPSG:$from" -tr "$res" "$res" -te $te -r average \
  -srcnodata -9999 -dstnodata -9999 -ot Float32 -wm 1000 --config GDAL_CACHEMAX 1000 -multi -wo NUM_THREADS=3 \
  -co TILED=YES -co COMPRESS=DEFLATE -co BIGTIFF=YES "$2" "$4"
