"use strict";

/*
 * Cuts the simplified county GeoJSON into slippy tiles plus a compact search
 * index, ready to upload to R2 alongside county-simplified.geojson.
 *
 *   node scripts/build-geometry-tiles.js
 *   npx wrangler r2 object put tcplatmap-geometry/tiles/... (see README)
 */

const fs = require("fs");
const path = require("path");

const { TILE_ZOOM, groupIntoTiles, buildSearchIndex } = require("./lib/tiles");

const INPUT_PATH = path.resolve(
  process.env.R2_GEOMETRY_OUT || "data/seed/county-simplified.geojson"
);
const OUTPUT_DIR = path.resolve(process.env.R2_TILES_OUT || "data/seed");

function main() {
  if (!fs.existsSync(INPUT_PATH)) {
    console.error(
      `[tiles] Missing ${INPUT_PATH}. Run: node scripts/build-r2-geometry.js first.`
    );
    process.exit(1);
  }

  const { features } = JSON.parse(fs.readFileSync(INPUT_PATH, "utf8"));
  const tiles = groupIntoTiles(features, TILE_ZOOM);

  const tilesRoot = path.join(OUTPUT_DIR, "tiles");
  fs.rmSync(tilesRoot, { recursive: true, force: true });

  let bytes = 0;
  let largest = 0;
  for (const [key, bucket] of tiles) {
    const file = path.join(tilesRoot, `${key}.geojson`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const body = JSON.stringify({ type: "FeatureCollection", features: bucket });
    fs.writeFileSync(file, body);
    bytes += body.length;
    if (body.length > largest) largest = body.length;
  }

  /*
   * The manifest is what tells the client tiles exist at all: if it 404s the
   * client falls back to the whole-county file, so a deploy that has not had
   * tiles uploaded yet keeps working. It also lets the client skip fetching
   * tiles it knows are empty (most of the county's bounding box is water or
   * unparcelled land).
   */
  const manifestPath = path.join(OUTPUT_DIR, "tiles-manifest.json");
  /*
   * The raw class vocabulary travels with the manifest so the client can hide
   * legend categories the data cannot produce. Different county exports use
   * different vocabularies, and hard-coding the list is what left three dead
   * filters in the legend.
   */
  const classes = [
    ...new Set(features.map((f) => String(f?.properties?.classdesc ?? "").trim()).filter(Boolean)),
  ].sort();

  const manifestBody = JSON.stringify({
    zoom: TILE_ZOOM,
    tiles: [...tiles.keys()].map((key) => key.split("/").slice(1).join("/")),
    classes,
  });
  fs.writeFileSync(manifestPath, manifestBody);

  const index = buildSearchIndex(features);
  const indexPath = path.join(OUTPUT_DIR, "search-index.json");
  const indexBody = JSON.stringify(index);
  fs.writeFileSync(indexPath, indexBody);

  const mb = (n) => (n / 1024 / 1024).toFixed(2);
  console.log(
    `[tiles] wrote ${tiles.size} tiles at z${TILE_ZOOM} to ${tilesRoot} ` +
      `(${mb(bytes)} MB total, largest ${(largest / 1024).toFixed(0)} KB)`
  );
  console.log(
    `[tiles] wrote ${index.parcels.length} search rows to ${indexPath} (${mb(indexBody.length)} MB)`
  );
  console.log(`[tiles] wrote manifest to ${manifestPath}`);
}

main();
