#!/usr/bin/env bash
set -euo pipefail
: "${R2_BUCKET:=tcplatmap-geometry}"
npx wrangler r2 object put "$R2_BUCKET/parcels.pmtiles" --file data/dist/parcels.pmtiles --content-type application/octet-stream
npx wrangler r2 object put "$R2_BUCKET/parcel-search.json" --file data/dist/parcel-search.json --content-type application/json
npx wrangler r2 object put "$R2_BUCKET/map-stats.json" --file data/dist/map-stats.json --content-type application/json
