# Map rebuild baseline

Recorded 2026-08-02 against the preserved Leaflet application at `/`.

## Behavior inventory

The old map opens downtown at zoom 17, fetches a z14 manifest and viewport GeoJSON, and falls back to the complete GeoJSON. A click uses Leaflet layers plus a full-record near-miss loop, colors parcels by `classdesc`, and opens a draggable mobile bottom sheet. Search lazily loads `/api/search-index`, filters the full static index, and supports address/PIN results. Legend buttons independently hide classes. Parcel selection requests `/api/sales/:pin`; empty, loading, retry, and stale-response states are present. Selection is not represented in the URL, so Back/Forward and direct parcel restoration are absent. Resize/orientation handlers recalculate map chrome and the mobile sheet docks right in landscape.

## Consumed fields and authority

UI fields are `pnum`/`PIN` (identifier), `propstreetcombined`, `classdesc`, `adjass_3`, `land_netAcres`, `resb_yearbuilt`/`cib_yearbuilt`, and legacy owner data. `pnum` is the authoritative normalized identifier because it includes the `28-` county prefix and is also the sales endpoint key. Owner data is intentionally excluded from v2 bulk data.

## Dataset profile

* Source: `public/js/tcgeo.json` (2014 assessor extract).
* Geometry size: 10.6 MiB (uncompressed).
* Search index generated from the source: 0.78 MiB.
* Features: 7,268.
* Coverage: longitude -85.659157 to -85.551311; latitude 44.715358 to 44.782534.

## Runtime measurements

The repository contains no pinned browser/Lighthouse harness for the legacy map. On the local development run, server health and static assets were immediate, while the first geometry request incurs JSON parse/index construction. Browser memory, first-usable-map time, and click latency are therefore marked **not reproducibly instrumented** rather than presenting machine-specific guesses. The v2 browser checks establish a repeatable screenshot basis for later field-device profiling.
