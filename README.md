# Ma ravine

Maps of the French overseas departments with the IGN terrain. A click drops a water droplet, which runs down to
the sea: path, named ravines and rivers in order, distance, elevation profile (point at it to find the
place on the map).

| Site | Territory | Relief | Grid | Flow data |
|---|---|---|---|---|
| https://ma-ravine.sysdev.re | La Réunion | LiDAR HD 50 cm | 10 m | 7.3 MB |
| https://ma-ravine-gp.sysdev.re | Guadeloupe | LiDAR HD 50 cm | 10 m | 5.0 MB |
| https://ma-ravine-mq.sysdev.re | Martinique | RGE ALTI 1 m | 10 m | 3.3 MB |
| https://ma-ravine-yt.sysdev.re | Mayotte | RGE ALTI 1 m | 10 m | 1.0 MB |
| https://ma-ravine-gf.sysdev.re | Guyane | RGE ALTI 5 m | 20 m | 57 MB |

Static sites (Vite, TypeScript, MapLibre), no backend, one per folder of `territories/`: `site.json` holds its
settings and texts. `/#<lat>,<lon>` opens a given droplet.

## Data

| What | From |
|---|---|
| Relief (tint, hillshade, 3D, profile), base map | `terrain/<territory>.pmtiles` and `osm/france.pmtiles` of https://tiles.sysdev.re |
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
Marie-Galante), no pipes, no culverts, 10 or 20 m cells. Guyane borders Suriname and Brazil along rivers: the
grid stops at the border line, and water follows the French half of the river. Its terrain model is noisy under
the forest, so small hollows are filled before the computation. `scripts/flow/check.py`
compares the network with the watercourses of BD TOPO; where at least 5 km² drains through, share within 25 m:
90 % in La Réunion, 96 % in Mayotte, 89 % in
Martinique, 86 % in Guadeloupe, 51 % in Guyane (89 % within 100 m).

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
python scripts/flow/check.py mq work/mq.npz <BD TOPO data folder>
npm test
```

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

The code is under the [MIT license](LICENSE). The data in `territories/*/flow/` is derived from IGN LiDAR HD,
RGE ALTI and BD TOPO, © IGN, [Licence Ouverte 2.0](https://www.etalab.gouv.fr/licence-ouverte-open-licence/):
keep the attribution to IGN. The base map is © OpenStreetMap contributors (ODbL), via Protomaps.
