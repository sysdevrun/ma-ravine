"""How far the computed network is from the watercourses of BD TOPO.

Usage: check.py <territory> <.npz written by flow.py> <BD TOPO data folder>

For cells through which at least 0.5, 5 and 50 km2 drain: share within 25, 50 and 100 m of a watercourse.
"""
import json, os, sys
import numpy as np, shapefile, shapely

territory, npz, topo = sys.argv[1:4]
with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../territories', territory, 'flow/meta.json')) as f: m = json.load(f)
acc = np.load(npz)['acc']; km2 = (m['cell'] / 1000) ** 2
r = shapefile.Reader(topo + '/HYDROGRAPHIE/TRONCON_HYDROGRAPHIQUE.shp', encoding='utf-8', encodingErrors='replace')
tree = shapely.STRtree([shapely.force_2d(shapely.geometry.shape(s.__geo_interface__)) for s in r.iterShapes() if s.points])
rng = np.random.default_rng(1)
for low in (0.5, 5, 50):
    at = np.flatnonzero(acc.ravel() >= low / km2)
    if not at.size: continue
    n = at.size; at = rng.choice(at, min(n, 200_000), replace=False)
    p = shapely.points(m['x0'] + (at % m['cols'] + .5) * m['cell'], m['y0'] - (at // m['cols'] + .5) * m['cell'])
    d = np.full(at.size, np.inf); (i, _), q = tree.query_nearest(p, max_distance=1000, return_distance=True, all_matches=False); d[i] = q
    print(f'{territory} >= {low} km2: {n * m["cell"] / 1000:.0f} km,', ', '.join(f'{(d <= k).mean():.1%} within {k} m' for k in (25, 50, 100)))
