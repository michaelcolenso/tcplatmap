# Map rebuild results

Recorded 2026-08-02 for the validation route `/map-v2/`.

## Data and architecture

The 10.6 MiB GeoJSON source builds into a 3.1 MiB PMTiles archive. Browsers request archive ranges rather than downloading the archive. The owner-free vector layer has 7,268 stable, promoted parcel IDs; the compact search index is 0.78 MiB. Generated archives, indexes, vendor bundles, and PNG captures are intentionally excluded from Git and reproduced by documented commands. Map rendering, search, formatting/URL state, API calls, and panels are separated into v2 modules while `/` remains untouched.

Selection and hover use `queryRenderedFeatures` and feature state; analytical changes use paint expressions rather than parcel loops. Search is independent of the viewport and capped at eight results. A request generation token prevents stale sales responses from changing a newer selection.

The recent-sales overlay is intentionally not exposed in this validation
build. The bundled assessor/sales extract is too old to support truthful
12-month, three-year, or five-year periods. Add the control only after the
PMTiles build is joined to a current sale date or recent-sale indicator.

## Performance notes

* PMTiles: 3.1 MiB total archive; normal navigation uses byte ranges.
* Search index: 0.78 MiB, idle/focus loaded and browser-cacheable.
* Selection: one rendered-feature query and two feature-state writes; O(rendered hits), not O(all parcels).
* Layer changes: one `setPaintProperty`; no feature iteration.
* Remaining field validation: mobile first-use time, heap size, and p95 interaction timing should be captured on the production R2/CDN deployment and entered here before promotion.

## Migration and rollback

The old Leaflet route remains `/`. Promotion is a static routing change only; rollback points `/` back to `public/index.html`. After approval, removable code is `public/js/app.js`, `public/js/leaflet/`, Leaflet CSS/assets in `public/css/lib/`, `/api/tiles/*`, `/api/geojson`, `scripts/build-geometry-tiles.js`, and the grouping functions in `scripts/lib/tiles.js`. Keep `/api/sales/:pin` and the parcel source/build scripts.
