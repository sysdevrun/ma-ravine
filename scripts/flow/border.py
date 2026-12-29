"""Land, watercourses, water surfaces and names of an island shared by France and another country (Saint-Martin).

Usage: border.py <territory> <BD TOPO .gpkg> <OpenStreetMap .json> <fine terrain model> <out folder>

BD TOPO on the French side, OpenStreetMap beyond, written with the file and field names that dem.sh, flow.py and check.py
read. OpenStreetMap also completes the names on the French side. The .json is the answer of Overpass ("out geom") for the
coastline, natural=water, natural=bay, waterway, place and administrative boundaries of the island.
The fine terrain model is the one that does not cover everything: RELIEF/GROSSIER.shp is the land outside it.
`border` in site.json: OpenStreetMap relation of the other side, and of the lagoon the border crosses, which its coastline leaves out.
"""
import json, os, re, shutil, sqlite3, sys, unicodedata
import numpy as np, rasterio, shapefile, shapely
from pyproj import Transformer
from rasterio.enums import Resampling
from rasterio.features import shapes
from shapely.geometry import mapping, shape
from shapely.ops import polygonize, unary_union

TERRITORY, GPKG, OSM, FINE, OUT = sys.argv[1:6]
with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../territories', TERRITORY, 'site.json')) as f: CONF = json.load(f)['flow']
TO = Transformer.from_crs(4326, CONF['epsg'], always_xy=True)
with open(OSM) as f: ITEMS = json.load(f)['elements']
POND_M2 = 300
key = lambda s: re.sub(r'[^a-z]', '', unicodedata.normalize('NFD', s.lower()))

def line(points): return shapely.linestrings(np.column_stack(TO.transform([p['lon'] for p in points], [p['lat'] for p in points])))
def surface(e):
    if e['type'] == 'way': return unary_union(list(polygonize(line(e['geometry']))))
    ring = lambda inner: unary_union(list(polygonize(unary_union([line(m['geometry']) for m in e['members'] if m.get('geometry') and (m.get('role') == 'inner') == inner]))))
    return ring(False).difference(ring(True))
def osm(**want): return [(e, e['tags']) for e in ITEMS if e.get('tags') and all(e['tags'].get(k) in v for k, v in want.items())]
def bdtopo(layer, column, where='1'):
    for g, value in sqlite3.connect(GPKG).execute(f'SELECT geometrie, {column} FROM {layer} WHERE {where}'):
        yield shapely.force_2d(shapely.from_wkb(g[8 + (0, 32, 48, 48, 64)[g[3] >> 1 & 7]:])), value   # GeoPackage header, then WKB
def write(path, kind, rows):
    os.makedirs(os.path.dirname(f'{OUT}/{path}'), exist_ok=True)
    with shapefile.Writer(f'{OUT}/{path}', shapeType=kind, encoding='utf-8') as w:
        w.field('NOM', 'C', 100); w.field('NOM_C_EAU', 'C', 100); w.field('NATURE', 'C', 40)
        for g, name, nature in rows:
            if kind == shapefile.POINT: w.point(g.x, g.y)
            else: w.shape(mapping(g))
            w.record(name or '', name or '', nature or '')
    with open(f'{OUT}/{path}.cpg', 'w') as f: f.write('UTF-8')
    print(path, len(rows))

shutil.rmtree(OUT, ignore_errors=True)
# ---- land: one feature per side
relation = {e['id']: e for e in ITEMS if e['type'] == 'relation'}
french = unary_union([g for g, _ in bdtopo('collectivite_territoriale', 'nom_officiel')])
other = surface(relation[CONF['border']['other']])
lagoon = surface(relation[CONF['border']['lagoon']])
# With its channels to the sea and its arms, mapped apart.
lagoon = unary_union([lagoon, *(g for e, _ in osm(natural=['water']) if 0 < (g := surface(e)).area and g.distance(lagoon) < 20)])
coast = unary_union(list(polygonize(unary_union([line(e['geometry']) for e, _ in osm(natural=['coastline'])]))))
# A harbour basin is sea, unless it is in the lagoon.
harbours = [(g, t.get('name'), '') for e, t in osm(natural=['water'], leisure=['marina']) if (g := surface(e)).distance(lagoon) > 20]
basins = [g for g, *_ in harbours]
whole = unary_union([french, coast, lagoon]).difference(unary_union(basins))
france = french.difference(unary_union(basins))
# Slivers along the French coast, where the two outlines differ, are not the other side.
rest = whole.difference(french)
abroad = unary_union([rest.intersection(other.buffer(60)), rest.intersection(whole.buffer(-60)).intersection(other.buffer(500))])
polygons = lambda g: shapely.multipolygons([p for p in shapely.get_parts(g) if p.geom_type == 'Polygon' and p.area > 1])
france, abroad = polygons(france), polygons(abroad)
write('ADMINISTRATIF/COMMUNE', shapefile.POLYGON, [(france, 'France', ''), (abroad, 'Abroad', '')])
print('km2, French side and other side, with the lagoon:', round(france.area / 1e6, 2), round(abroad.area / 1e6, 2))
here = lambda g: 'abroad' if abroad.distance(g.centroid) < france.distance(g.centroid) else 'france'
def name(t, side): return t.get('name:en' if side == 'abroad' else 'name:fr') or t.get('name')

# ---- water
beds = [(g, n, 'Ecoulement naturel') for g, n in bdtopo('troncon_hydrographique', "cpx_toponyme_de_cours_d_eau", "nature = 'Ecoulement naturel'")]
known = [(g, n) for g, n, _ in beds if n]
for e, t in osm(waterway=['river', 'stream']):
    g = line(e['geometry']).difference(french.buffer(20))
    if g.is_empty or g.distance(abroad) > 50: continue
    n = t.get('name')
    if n and known:   # the same ravine across the border, sometimes misspelled
        d, m = min((q.distance(g), m) for q, m in known)
        if d < 100 and m != n: print('OpenStreetMap', n, '->', m); n = m
    beds.append((g, n, 'OpenStreetMap'))
write('HYDROGRAPHIE/TRONCON_HYDROGRAPHIQUE', shapefile.POLYLINE, beds)
# The bed of a ravine leads somewhere: it is no pond, even at sea level. Nor are tanks and puddles.
ponds = [(g, '', n) for g, n in bdtopo('surface_hydrographique', "nature", "nature NOT IN ('Ecoulement naturel', 'Réservoir-bassin')") if g.area >= POND_M2 and lagoon.intersection(g).area < g.area / 2] + [(lagoon, '', 'Lagune')]
mapped = unary_union([g for g, *_ in ponds]); names = []
for e, t in osm(natural=['water']):
    g = surface(e)
    if g.area < POND_M2 or t.get('water') in ('river', 'channel') or t.get('leisure') == 'marina': continue
    side = 'abroad' if g.intersects(lagoon) else here(g)
    if side == 'abroad' and not g.within(lagoon.buffer(1)) and g.centroid.distance(abroad) < 1 and mapped.intersection(g).area < g.area / 2: ponds.append((g, '', 'OpenStreetMap')); mapped = mapped.union(g)
    if t.get('name'): names.append((g, name(t, side), 'OpenStreetMap'))
write('HYDROGRAPHIE/SURFACE_HYDROGRAPHIQUE', shapefile.POLYGON, ponds)
# In flow.py the last name wins: land parcels named after a pond that has no other name, then OpenStreetMap, then the ponds of BD TOPO.
surely = [(g, n, '') for g, n in bdtopo('plan_d_eau', 'toponyme', 'toponyme IS NOT NULL')]
called = unary_union([g for g, *_ in names + surely])
names.sort(key=lambda q: q[0].area)   # an arm of the lagoon does not name it
write('LIEUX/ETANG', shapefile.POLYGON, [(g, n, '') for g, n in bdtopo('parc_ou_reserve', "toponyme", "toponyme LIKE 'Étang %'") if called.intersection(g).area < g.area * .3] + names
    + [(g.buffer(10), n, '') for g, n in bdtopo('detail_hydrographique', "toponyme", "nature = 'Marais' AND toponyme IS NOT NULL")]
    + surely)

# ---- places
districts = [(g.centroid, n) for g, n in bdtopo('zone_d_habitation', "toponyme", "nature IN ('Lieu-dit habité', 'Quartier') AND CAST(importance AS INTEGER) IN (2, 3)")]
taken = {key(n) for _, n in districts}
confirmed = {key(n) for table in ('zone_d_habitation', 'detail_hydrographique', 'detail_orographique') for _, n in bdtopo(table, 'toponyme', 'toponyme IS NOT NULL')}
quarters = [(g, n, 'France') for g, n in districts]
for e, t in osm(place=['town', 'village', 'suburb', 'hamlet']):
    if e['type'] != 'node' or not t.get('name'): continue
    g = shapely.Point(TO.transform(e['lon'], e['lat'])); side = here(g); n = name(t, side)
    if side == 'france':   # OpenStreetMap also has housing estates there
        if key(n) in taken or key(n) not in confirmed or n[-1].isdigit(): continue
        taken.add(key(n))
    quarters.append((g, n, 'France' if side == 'france' else 'Abroad'))
write('LIEUX/QUARTIER', shapefile.POINT, quarters)
write('LIEUX/ILE', shapefile.POINT, [(g.centroid, n, '') for g, n in bdtopo('detail_orographique', "toponyme", "nature = 'Ile' AND toponyme IS NOT NULL")]
    + [(g.centroid, name(t, 'abroad'), '') for e, t in osm(place=['islet']) if t.get('name') and e['type'] == 'way' and here(g := surface(e)) == 'abroad' and g.distance(lagoon) > 20])
points = [(g.centroid, n) for g, n in bdtopo('detail_hydrographique', "toponyme", "nature IN ('Baie', 'Espace maritime')") if not lagoon.contains(g.centroid)]
bays = []
for e, t in osm(natural=['bay']):
    if not t.get('name'): continue
    if e['type'] == 'node':
        g = shapely.Point(TO.transform(e['lon'], e['lat']))
        if here(g) == 'abroad' and not lagoon.buffer(20).contains(g) and 'Pond' not in t['name']: points.append((g, name(t, 'abroad')))
        continue
    g = surface(e)
    if g.is_empty: continue
    inside = [q for q in points if g.contains(q[0])]
    side = 'abroad' if g.distance(abroad) < 5 else 'france'
    bays.append((g, inside[0][1] if inside and side == 'france' else name(t, side), ''))
    points = [q for q in points if q not in inside]
# On the other side, a named beach stands for a bay that has no name.
for e, t in osm(natural=['beach']):
    g = surface(e)
    if t.get('name') and not g.is_empty and g.distance(abroad) < 5 and g.distance(france) > 100 and min(g.distance(b) for b, *_ in bays) > 100 and min(g.distance(q) for q, _ in points) > 400:
        bays.append((g, name(t, 'abroad'), '')); print('beach', name(t, 'abroad'))
write('LIEUX/ANSE', shapefile.POINT, [(g, n, '') for g, n in points])
write('LIEUX/BAIE', shapefile.POLYGON, bays + [h for h in harbours if h[1]])

# ---- where the fine terrain model stops
with rasterio.open(FINE) as ds:
    a = ds.read(1, out_shape=(ds.height // 10, ds.width // 10), resampling=Resampling.nearest)
    gone = (a == ds.nodata) | ~np.isfinite(a)
    rough = unary_union([shape(g) for g, v in shapes(gone.astype(np.uint8), mask=gone, transform=ds.transform * rasterio.Affine.scale(10))])
rough = polygons(rough.intersection(whole)); write('RELIEF/GROSSIER', shapefile.POLYGON, [(rough, '', '')])
print('land outside the fine terrain model, km2: French side', round(rough.intersection(france).area / 1e6, 3), 'other side', round(rough.intersection(abroad).area / 1e6, 2))
