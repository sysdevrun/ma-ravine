# Ma ravine

Map of La Réunion with the IGN LiDAR HD terrain. A click drops a water droplet, which runs down to
the sea: path, named ravines and rivers in order, distance, elevation profile (point at it to find the
place on the map). https://ma-ravine.sysdev.re

Static site (Vite, TypeScript, MapLibre), no backend. `/#<lat>,<lon>` opens a given droplet.

## Data

| What | From |
|---|---|
| Relief (tint, hillshade, 3D, profile), base map | `terrain/reunion.pmtiles` and `osm/france.pmtiles` of https://tiles.sysdev.re |
| Flow directions and watercourse names, 7.3 MB, about 10 small files per click | `public/flow/`, committed |

Walking downhill on the terrain itself does not work (9,916 of 10,000 test droplets got stuck in a
small hollow), so the directions are computed beforehand by `scripts/flow/flow.py`, whose header
documents the method and the format. Hollows are drained by cutting through their lowest rim; where
the cut is deeper than 5 m over more than 50 m, the site draws the path dashed with a note.

The path crosses 6 blocks on average, up to 20, and each one tells which comes next. To avoid as many
round trips, `scripts/flow/predict.py` follows a droplet from every cell and lists, for each block, those
that at least 5 % of its droplets cross; a click loads them together. 97 % of the droplets then find all
their blocks at once, for about 80 kB loaded in excess. The path is drawn as the blocks arrive.

Limits: no infiltration (strong on the volcano), no pipes, no culverts, 10 m cells. Where at least
5 km² drains through, 90 % of the network is within 25 m of a BD TOPO watercourse.

### Rebuilding the flow data

By hand, because it needs the whole 50 cm terrain and a few GB of memory: download the LiDAR HD MNT tiles
of La Réunion and the BD TOPO D974 (SHP) from https://geoservices.ign.fr, then, with GDAL and Python:

```sh
gdalbuildvrt work/mosaic.vrt <tiles>/*.tif
pip install -r scripts/flow/requirements.txt
scripts/flow/dem.sh work/mosaic.vrt work/dem5.tif
python scripts/flow/flow.py work/dem5.tif <BD TOPO data folder>
python scripts/flow/predict.py
npm test
```

## Development

```sh
npm install
npm run dev       # http://localhost:5184
npm test          # projection, rivers of the cirques, crater, coast reached from the whole island
npm run screens   # screenshots into screens/ (dev server running)
```

## Deployment

`.github/workflows/deploy.yml` tests and builds every push and pull request. On `main` it also uploads
the site to S3, invalidates CloudFront and runs `scripts/smoke.sh`. GitHub gets short-lived AWS
credentials through OIDC: the AWS role only trusts the `production` environment of this repository,
which only `main` can use. Its secrets are identifiers, not keys: `AWS_DEPLOY_ROLE_ARN`,
`SITE_BUCKET`, `DISTRIBUTION_ID`.

## Licenses

The code is under the [MIT license](LICENSE). The data in `public/flow/` is derived from IGN LiDAR HD
and BD TOPO, © IGN, [Licence Ouverte 2.0](https://www.etalab.gouv.fr/licence-ouverte-open-licence/):
keep the attribution to IGN. The base map is © OpenStreetMap contributors (ODbL), via Protomaps.
