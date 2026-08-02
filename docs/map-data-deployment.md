# PMTiles build and R2 deployment

Install Node 22+, project dependencies, and `tippecanoe` 2.49 or newer. Then run:

```sh
npm run data:build:pmtiles
npm run data:build:search
npm run data:validate:map
```

`PARCEL_SOURCE` and `MAP_DATA_OUT` override the input and output paths. Outputs are `data/dist/parcels.pmtiles`, `parcel-search.json`, and `map-stats.json`. The builder whitelists public summary properties and never emits owner names.

These outputs are deliberately ignored by Git. The PMTiles archive is a
deployment artifact stored in R2, while JSON outputs are regenerated from the
authoritative parcel source. This keeps binary archives and timestamped build
metadata out of pull-request diffs.

Authenticate Wrangler, then upload all three artifacts with:

```sh
npm run data:upload:pmtiles
```

The script targets `tcplatmap-geometry` unless `R2_BUCKET` is set. The Worker serves the archive with byte-range support at `/map-data/parcels.pmtiles`; static JSON is deployed with the site assets for now. Validate `/map-v2/` before changing the root route. Never add R2 credentials to the repository.
