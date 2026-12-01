# PMTiles build and R2 deployment

Install Node 22+, project dependencies, and Felt's `tippecanoe` (2.49+). Then run:

```sh
npm run sync:parcels
npm run data:build:pmtiles
npm run data:validate:map
```

`PARCEL_SOURCE` (defaults to `data/parcels-sync.geojson`) and `MAP_DATA_OUT` (defaults to `data/dist`) override the input and output paths. Outputs are `data/dist/parcels.pmtiles`, `parcel-search.json`, and `map-stats.json`. The builder whitelists public summary properties and never emits owner names.

These outputs are intentionally ignored by Git. The PMTiles archive and JSON metadata are uploaded to the `tcplatmap-geometry` R2 bucket (automated weekly and on `workflow_dispatch` in `.github/workflows/sync.yml`).

To upload manually after authenticating Wrangler:

```sh
npm run data:upload:pmtiles
```

The Worker serves the archive with byte-range and `HEAD` support at `/map-data/parcels.pmtiles`, and serves `parcel-search.json` and `map-stats.json` from `/map-data/:name`. Browser vendor bundles (`public/vendor/`) are generated automatically on every `wrangler dev` / `wrangler deploy` via `[build]` in `wrangler.toml`. Never commit R2 credentials or raw parcel files with owner names to the repository.
