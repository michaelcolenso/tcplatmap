# BuildingTC (`tcplatmap`)

Interactive Grand Traverse County & Traverse City property explorer, recorded sales archive, and foreclosure/tax auction tracker at **buildingtc.com**.

## Architecture

- **Cloudflare Worker (`site/src/worker.js`)** — Hono app serving static map assets, SSR parcel/hub/auction/about pages, D1-backed sales & parcel queries, tiered sitemaps, and R2 byte-range PMTiles delivery.
- **Interactive map (`public/index.html`, `public/map-v2/`)** — MapLibre GL JS + PMTiles vector parcel layer over OpenFreeMap Positron, with owner-free client search index and URL-synced parcel/layer state.
- **Data pipelines (`scripts/` + `.github/workflows/sync.yml`)** — Daily City of Traverse City sales & county auction syncs into D1; weekly Grand Traverse County GIS parcel sync into D1 + county-wide `parcels.pmtiles` / `parcel-search.json` / `map-stats.json` into R2.

## Run locally

1. Install dependencies (Node 22+):

```sh
npm install
```

2. Start the Cloudflare Worker locally (automatically runs `npm run assets:vendor` via `wrangler.toml` `[build]`):

```sh
npm run dev
```

3. Run tests:

```sh
npm test
```

## Sync & build data

```sh
npm run sync:parcels        # writes data/parcels-sync.geojson
npm run sync:sales          # writes data/sales-sync.json
npm run sync:auctions       # writes data/auctions-sync.json
node scripts/build-d1-seed.js
npm run data:build:pmtiles  # requires tippecanoe; writes data/dist/*
npm run data:validate:map
npm run data:upload:pmtiles # uploads data/dist/* to production R2 (--remote)
```

See [DATA-SOURCES.md](DATA-SOURCES.md) for source authority and terms, and [docs/map-data-deployment.md](docs/map-data-deployment.md) for PMTiles / R2 deployment details.
