# Ma ravine

Maps of the French overseas departments, Corsica, Saint-Barthélemy and Saint-Martin (both sides), with the IGN terrain, and of Mauritius. A click drops a water droplet, which runs down to
the sea: path, named ravines and rivers in order, distance, elevation profile (point at it to find the
place on the map).

| Site | Territory | Relief | Grid | Flow data |
|---|---|---|---|---|
| https://ma-ravine.sysdev.re | La Réunion | LiDAR HD 50 cm | 10 m | 7.3 MB |
| https://ma-ravine-gp.sysdev.re | Guadeloupe | LiDAR HD 50 cm | 10 m | 5.0 MB |
| https://ma-ravine-mq.sysdev.re | Martinique | RGE ALTI 1 m | 10 m | 3.3 MB |
| https://ma-ravine-yt.sysdev.re | Mayotte | RGE ALTI 1 m | 10 m | 1.0 MB |
| https://ma-ravine-gf.sysdev.re | Guyane | RGE ALTI 5 m | 20 m | 57 MB |
| https://ma-ravine-corsica.sysdev.re | Corsica | LiDAR HD 50 cm | 10 m | 21 MB |
| https://ma-ravine-bl.sysdev.re | Saint-Barthélemy | RGE ALTI 1 m | 2 m | 1.2 MB |
| https://ma-ravine-sxm.sysdev.re | Saint-Martin, French and Dutch sides | Litto3D 1 m, Google GEM-15 15 m in the south | 2 m | 3.9 MB |
| https://ma-ravine-mu.sysdev.re | Mauritius (main island) | Google GEM-15, 15 m | 15 m | 2.1 MB |

Static sites (Vite, TypeScript, MapLibre), no backend, one per folder of `territories/`: `site.json` holds its
settings and texts. `/#<lat>,<lon>` opens a given droplet.

## Data

| What | From |
|---|---|
| Relief (tint, hillshade, 3D, profile), base map | `terrain/<territory>.pmtiles` and `osm/france.pmtiles` (`osm/maurice.pmtiles`) of https://tiles.sysdev.re |
| Flow directions and watercourse names, about 10 small files per click | `territories/<id>/flow/`, committed |

Walking downhill on the terrain itself does not work (in La Réunion, 9,916 of 10,000 test droplets got stuck in a
small hollow), so the directions are computed beforehand by `scripts/flow/flow.py`, whose header
documents the method and the format. Hollows are drained by cutting through their lowest rim; where
the cut is deeper than 5 m over more than 50 m, the site draws the path dashed with a note.

In La Réunion the path crosses 6 blocks on average, up to 20, and each one tells which comes next. To avoid as many
round trips, `scripts/flow/predict.py` follows a droplet from every cell and lists, for each block, those
that at least 5 % of its droplets cross; a click loads them together. 97 % of the droplets then find all
their blocks at once, for about 80 kB loaded in excess. The path is drawn as the blocks arrive.

Limits: no infiltration (strong on the volcano of La Réunion and the limestone of Grande-Terre and
Marie-Galante, and Bonifacio), no pipes, no culverts (except in La Réunion, see below), 10 to 20 m cells. Guyane borders Suriname and Brazil along rivers: the
grid stops at the border line, and water follows the French half of the river. Its terrain model is noisy under
the forest, so small hollows are filled before the computation. `scripts/flow/check.py`
compares the network with the watercourses of BD TOPO; where at least 5 km² drains through, share within 25 m:
90 % in La Réunion, 96 % in Mayotte, 89 % in
Martinique, 94 % in Corsica, 86 % in Guadeloupe, 51 % in Guyane (89 % within 100 m).

LiDAR HD has no elevation in Corsica over 3 km² of the Solenzara airfield and three small water surfaces: tiles.sysdev.re fills them
with RGE ALTI.

Mauritius is outside the IGN data. Its relief is the terrain model (DTM) of
[GEM-15](https://developers.google.com/earth-engine/datasets/catalog/projects_climate-and-sustainability_assets_gem-15_v1_1)
v1.1, an experimental product of Google; its voids (22 km², reservoirs mostly) are filled with Copernicus GLO-30, shifted to
match around each void. 15 m cells blur the narrow ravines, so the rivers and streams of OpenStreetMap are lowered by 5 m
before the computation (`bed` in `site.json`). Compared with paths computed from a lidar survey of the island, for 3,000
droplets: 76 % of the path is within 50 m, and 72 % of the droplets reach the sea within 300 m of the same place (91 % within
1 km). 70 % of the network draining at least 5 km² is within 25 m of a watercourse of OpenStreetMap, which is not complete and
was used to lower the beds. The names are those of OpenStreetMap, in French or English. Rodrigues is not covered.

Saint-Barthélemy is small (20 km²), so its grid is at 2 m. Two things are particular to it, both set in `site.json`:

- `ponds.below`: the droplet stops in a pond whose water is less than 1 m above sea level, instead of being carried on to the
  sea. 27 of the 30 water surfaces of BD TOPO are in that case, at 0.12 to 0.70 m in RGE ALTI (Grande Saline 0.15 m, Grand
  Étang 0.15 m, Ancienne Saline 0.26 m, Étang Saint-Jean 0.31 m); the next ones are at 1.55, 7.3 and 78 m. Of 20,000 random
  droplets, 74 % end in the sea and 26 % in a low pond.
- `places`: BD TOPO names no watercourse there, so the path is told with the closest district and the cove or pond of arrival.
  81 % of the 22 km of watercourses it draws are within 25 m of a line draining at least 1 ha (30 % for the same lines moved by
  100 m). One islet missing from RGE ALTI comes from Litto3D.

Saint-Martin is one island for two countries, so its data come from both sides (`border` in `site.json`, `scripts/flow/border.py`):

- Relief: Litto3D (Shom, IGN, 2019, 1 m) covers the French side and 42 % of the Dutch one. The rest, 21 km² (Philipsburg, Cole Bay,
  Point Blanche, Guana Bay), is only known from Google GEM-15, 15 m. tiles.sysdev.re joins the two. They agree on flat ground
  (median difference 0.02 m) and GEM-15 is 1.2 m too high on the steepest slopes: it is shifted according to the slope, then faded into
  Litto3D over 40 m. Across the edge the join adds 0.15 m on average between two points 30 m apart (1 m if the models are just put side
  by side). `coarseNote` tells when a path runs in the coarse part.
- `ponds.below` is 2 m: of the ponds over 1,500 m², none is between 1.7 and 4.4 m. The large ones are under 0.5 m (Simpson Bay Lagoon,
  Great Salt Pond, Freshwater Pond, Étang aux Poissons, the ponds of Grand-Case), except Little Bay Pond, 1.6 m in the coarse model
  only. Simpson Bay Lagoon counts as a pond although channels link it to the sea. The beds of ravines and tanks are no ponds.
- Names: BD TOPO on the French side, OpenStreetMap beyond. `streams` adds the few named ravines to the districts and bays.
- Of 20,000 random droplets on dry land, none got stuck. French side: 37 % end in the sea, 63 % in a low pond; Dutch side: 24 % and 76 %.
  89 % of the 63 km of watercourses of BD TOPO are within 25 m of a line draining at least 1 ha (42 % for the same lines moved by 100 m).

La Réunion follows the watercourses that BD TOPO maps below the ground (`underground` in `site.json`, `scripts/flow/underground.py`). The
terrain model only knows the surface: in Saint-André the droplet left the Ravine Sèche where it goes under the town centre, and ran
through the streets.

- Of 287 underground sections, 59 are left out: penstocks, canals and aqueducts (18), what is joined to one of them (11), tunnels over 1 km (7),
  sections below a fork, where BD TOPO does not tell which branch takes the water (9), with nothing flowing in (9) or going up (5).
  The water followed 136 of the others already; a trench is dug along the last 92.
- 1.6 % of the island drains to a mouth more than 100 m away from the previous one, mostly near the coast. Of the area whose mouth changed, 87 % now
  ends where the network of BD TOPO does; for the rest BD TOPO has no watercourse to compare with.
- Against the 17 basins of the map of the DEAL (25/01/2017), the Grande Rivière Saint-Jean goes from 86 to 96 % of shared area and the Rivière
  Sainte-Suzanne from 91 to 94 %. The others do not change.
- The watercourses come from the BD TOPO edition of 2026-09-15 and the land (`ADMINISTRATIF/COMMUNE`) from the one of 2024-03-15 as before: the newer
  coastline moves many mouths by tens of metres. flow.py was given a folder holding both.

### Drainage basins

The "Bassin versant" switch shows the basins (colours or divide lines), and on demand the sub-basins; the one of the droplet stands out, with its name
and area, and with sub-basins all those upstream. Nothing is loaded before the switch is turned on.

`scripts/flow/basins.py` computes them from the published flow data, so that a basin and the paths in it always agree; its header
documents the method and the files. A basin is what drains to one mouth, a sub-basin what drains to one reach between two confluences. Slopes that
reach the coast through smaller mouths are put together and hatched. A low pond where droplets stop has its own basin.

| Territory | Smallest basin | Basins | Sub-basins | Data |
|---|---|---|---|---|
| La Réunion | 1 km² | 171 | 1,273 | 2.3 MB |
| Guadeloupe | 1 km² | 154 | 744 | 1.6 MB |
| Martinique | 1 km² | 132 | 466 | 1.1 MB |
| Mayotte | 50 ha | 113 | 295 | 0.5 MB |
| Guyane | 20 km² | 37 | 2,363 | 4.5 MB |
| Corsica | 2 km² | 204 | 2,282 | 3.1 MB |
| Saint-Barthélemy | 5 ha | 40 and 14 low ponds | 152 | 0.4 MB |
| Saint-Martin | 10 ha | 32 and 50 low ponds | 336 | 0.9 MB |
| Mauritius | 1 km² | 133 | 869 | 1.4 MB |

- Areas are counted on the cells; only the outlines are simplified, together, so that neighbours keep the same border.
- The name is the one of the last watercourse followed for at least 10 cells, where at least half of the basin drains; in Saint-Barthélemy and Saint-Martin, the
  cove or pond at the end.
- Guyane: the data stop at the border, so the basins of the Maroni and of the Oyapock are only known in part. The site says so.
- La Réunion: with the same outlets, 86 to 98 % of shared area with the 17 basins of the map of the DEAL (25/01/2017).

### Rebuilding the flow data

By hand, because it needs the whole 50 cm terrain and a few GB of memory: download the LiDAR HD MNT or
RGE ALTI tiles of the territory and its BD TOPO (SHP) from https://geoservices.ign.fr, then, with GDAL and
Python (here for Martinique):

```sh
gdalbuildvrt work/mosaic.vrt <tiles>/*.tif
pip install -r scripts/flow/requirements.txt
scripts/flow/dem.sh mq work/mosaic.vrt <BD TOPO data folder> work/mq.tif
python scripts/flow/flow.py mq work/mq.tif <BD TOPO data folder> work/mq.npz
python scripts/flow/predict.py mq
python scripts/flow/basins.py mq work/basins   # needs tippecanoe
python scripts/flow/check.py mq work/mq.npz <BD TOPO data folder>
npm test
```

IGN data in another projection than UTM (Corsica: Lambert 93, `sourceEpsg` in `site.json`): run
`scripts/flow/topo.sh corsica <BD TOPO data folder> work/corsica-topo` first, and give that folder instead of the BD TOPO one.

BD TOPO in GeoPackage, with the names of places (Saint-Barthélemy): `scripts/flow/gpkg.sh <BD TOPO .gpkg> work/bl-topo`, and
that folder instead of the BD TOPO one.

Across a border (Saint-Martin): `scripts/flow/border.py sxm <BD TOPO .gpkg> <Overpass .json> <Litto3D mosaic> work/sxm-topo`, and that folder
instead of the BD TOPO one; the mosaic is `work/terrain/saint-martin/merged.tif` of tiles.sysdev.re.

Outside France, `scripts/flow/osm.sh mu <extract.osm.pbf> work/mu-osm` writes the land and the watercourses of an OpenStreetMap
extract in a folder that takes the place of the BD TOPO one in these commands. The mosaic is the GEM-15 DTM with its
voids filled, nodata -9999.

## Development

```sh
npm install
npm run dev       # La Réunion, http://localhost:5184; VITE_TERRITORY=gp npm run dev for another
npm run build     # every site, into dist/<id>/
npm test          # projection, known rivers, crater, coast reached from the whole territory
npm run screens   # screenshots into screens/ (dev server of the same VITE_TERRITORY running)
```

## Deployment

`.github/workflows/deploy.yml` tests and builds every push and pull request. On `main` it also uploads
each site to its S3 bucket, invalidates CloudFront and runs `scripts/smoke.sh`. GitHub gets short-lived AWS
credentials through OIDC: the AWS role only trusts the `production` environment of this repository,
which only `main` can use. Its secrets are identifiers, not keys: `AWS_DEPLOY_ROLE_ARN`,
and `SITE_BUCKET`, `DISTRIBUTION_ID` for La Réunion, `SITE_BUCKET_GP`, `DISTRIBUTION_ID_GP`... for the others.

## Licenses

The code is under the [MIT license](LICENSE). The data in `territories/*/flow/` and `basins/` is derived from IGN LiDAR HD,
RGE ALTI and BD TOPO, © IGN, and for one islet of Saint-Barthélemy Litto3D, © Shom and IGN, [Licence Ouverte 2.0](https://www.etalab.gouv.fr/licence-ouverte-open-licence/):
keep the attribution to IGN. `territories/sxm/flow/` is derived from Litto3D, © Shom and IGN (Licence Ouverte 2.0), BD TOPO, and the three sources of Mauritius below. `territories/mu/flow/` is derived from GEM-15 © Google
([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)), Copernicus GLO-30 (© DLR e.V. 2010-2014 and © Airbus Defence and
Space GmbH 2014-2018, provided under COPERNICUS by the European Union and ESA) and OpenStreetMap (ODbL). The base map is © OpenStreetMap contributors (ODbL), via Protomaps.
