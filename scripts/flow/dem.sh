#!/usr/bin/env bash
# dem.sh <50 cm mosaic (.vrt)> <out.tif>: 5 m DEM of the island, EPSG:2975, mean of the 50 cm cells.
# The mosaic is a GDAL virtual raster over the IGN LiDAR HD terrain tiles (MNT) of the island. The extent leaves 500 m of sea around.
set -euo pipefail
nice gdalwarp -overwrite -t_srs EPSG:2975 -s_srs EPSG:2975 -tr 5 5 -te 313500 7633500 380500 7692500 -r average \
  -srcnodata -9999 -dstnodata -9999 -ot Float32 -wm 1000 --config GDAL_CACHEMAX 1000 -multi -wo NUM_THREADS=3 \
  -co TILED=YES -co COMPRESS=DEFLATE "$1" "$2"
