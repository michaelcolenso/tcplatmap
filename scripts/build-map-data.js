"use strict";

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const { loadFeatures, compactFeature } = require("./lib/map-data");

const input = path.resolve(process.env.PARCEL_SOURCE || "public/js/tcgeo.json");
const out = path.resolve(process.env.MAP_DATA_OUT || "data/dist");
const mode = process.argv[2] || "all";
fs.mkdirSync(out, { recursive: true });
const features = loadFeatures(input).map(compactFeature).filter(Boolean);

function quantile(values, q) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) * q)] || 0;
}

function writeMetadata() {
  const search = features.map(({ id, properties: p }) => ({ id, pin: p.pin, address: p.address, lng: p.lng, lat: p.lat }));
  fs.writeFileSync(path.join(out, "parcel-search.json"), JSON.stringify(search));
  const bounds = features.reduce((all, f) => {
    const p = f.properties; return [Math.min(all[0], p.lng), Math.min(all[1], p.lat), Math.max(all[2], p.lng), Math.max(all[3], p.lat)];
  }, [Infinity, Infinity, -Infinity, -Infinity]);
  const values = features.map((f) => f.properties.assessed).filter((v) => v > 0);
  const classes = features.reduce((a, f) => ((a[f.properties.class] = (a[f.properties.class] || 0) + 1), a), {});
  const years = features.map((f) => f.properties.year_built).filter(Boolean);
  fs.writeFileSync(path.join(out, "map-stats.json"), JSON.stringify({
    parcelCount: features.length, bounds, dataVintage: "2014 assessor extract",
    assessedValueQuantiles: [0, .2, .4, .6, .8, 1].map((q) => quantile(values, q)),
    propertyClassCounts: classes, minimumYearBuilt: Math.min(...years), maximumYearBuilt: Math.max(...years),
    lastBuildTimestamp: new Date().toISOString(), sourceAttribution: "Grand Traverse County public assessor data",
  }, null, 2));
}

if (mode === "search" || mode === "all") writeMetadata();
if (mode === "pmtiles" || mode === "all") {
  writeMetadata();
  const ndjson = path.join(out, "parcels.ndjson");
  fs.writeFileSync(ndjson, features.map(JSON.stringify).join("\n"));
  const result = spawnSync(process.env.TIPPECANOE || "tippecanoe", [
    "-o", path.join(out, "parcels.pmtiles"), "--force", "--name=Traverse City parcels",
    "--layer=parcels", "--minimum-zoom=12", "--maximum-zoom=17", "--no-feature-limit",
    "--no-tile-size-limit", "--simplification=10", "--detect-shared-borders", ndjson,
  ], { stdio: "inherit" });
  fs.rmSync(ndjson, { force: true });
  if (result.error?.code === "ENOENT") throw new Error("tippecanoe is required (see docs/map-data-deployment.md)");
  if (result.status !== 0) process.exit(result.status || 1);
}
console.log(`[map-data] prepared ${features.length} owner-free parcel records in ${out}`);
