## Traverse City Plat Map

buildingTC.com

Modernized map-only rebuild of the original tcplatmap app.

### Run locally
1. Install deps:

```sh
npm install
```

2. Generate `data/sales.json` (offline, using the bundled legacy ArcGIS export):

```sh
npm run data:convert:legacy-sales
```

3. Start the server:

```sh
npm run dev
```

Open `http://localhost:8080`.

### Refresh sales data from ArcGIS REST (on-demand)
1. Copy env template:

```sh
cp .env.example .env
```

2. Set `ARCGIS_SALES_URL` in `.env` to the ArcGIS layer `/query` endpoint, then run:

```sh
npm run data:fetch:sales
```

### Parcel geometry tiles

The map fetches only the geometry the viewport covers, as z14 tiles, instead of
the whole county in one response (~56k parcels, 3.6 MB gzipped). Locally the dev
server slices the bundled extract in memory, so there is nothing to build.

For production, build the tiles and upload them alongside
`county-simplified.geojson`:

```sh
node scripts/build-r2-geometry.js     # writes data/seed/county-simplified.geojson
npm run data:build:tiles              # writes tiles/, tiles-manifest.json, search-index.json
```

Then put the three artifacts in the `tcplatmap-geometry` R2 bucket, preserving
paths (`tiles/14/<x>/<y>.geojson`, `tiles-manifest.json`, `search-index.json`).

The client asks for `tiles-manifest.json` first and falls back to the whole
`/api/geojson` file when it is missing, so the map keeps working on a deployment
whose bucket has no tiles yet — uploading them is what switches it over.

### Legacy code
The original 2014-era app (auth + API demos + Mongo) is preserved under `legacy/` and is not used by the current server.
