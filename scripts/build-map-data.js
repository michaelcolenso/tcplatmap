"use strict";

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const { buildAuctionStatusMap, buildLatestSalesMap, compactFeature, loadFeatures } = require("./lib/map-data");

const input = path.resolve(process.env.PARCEL_SOURCE || "data/parcels-sync.geojson");
const salesInput = path.resolve(process.env.SALES_SYNC_OUT || "data/sales-sync.json");
const auctionsInput = path.resolve(process.env.AUCTIONS_SYNC_OUT || "data/auctions-sync.json");
const out = path.resolve(process.env.MAP_DATA_OUT || "data/dist");
const mode = process.argv[2] || "all";

if (!fs.existsSync(input)) {
  throw new Error(`Missing parcel source ${input}; run npm run sync:parcels or set PARCEL_SOURCE`);
}

function readOptionalJson(filePath) {
  if (!fs.existsSync(filePath)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

const salesByPin = buildLatestSalesMap(readOptionalJson(salesInput));
const auctionsByPin = buildAuctionStatusMap(readOptionalJson(auctionsInput));

fs.mkdirSync(out, { recursive: true });
const features = loadFeatures(input)
  .map((f) => compactFeature(f, { salesByPin, auctionsByPin }))
  .filter(Boolean);

function quantile(values, q) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) * q)] || 0;
}

function writeMetadata() {
  const search = features.map(({ id, properties: p }) => ({ id, pin: p.pin, address: p.address, lng: p.lng, lat: p.lat }));
  fs.writeFileSync(path.join(out, "parcel-search.json"), JSON.stringify(search));
  const bounds = features.reduce((all, f) => {
    const p = f.properties;
    return [Math.min(all[0], p.lng), Math.min(all[1], p.lat), Math.max(all[2], p.lng), Math.max(all[3], p.lat)];
  }, [Infinity, Infinity, -Infinity, -Infinity]);
  const values = features.map((f) => f.properties.assessed).filter((v) => v > 0);
  const classes = features.reduce((a, f) => ((a[f.properties.class] = (a[f.properties.class] || 0) + 1), a), {});
  const years = features.map((f) => f.properties.year_built).filter(Boolean);
  const minYear = years.length ? Math.min(...years) : null;
  const maxYear = years.length ? Math.max(...years) : null;
  const parcelsWithSales = features.filter((f) => f.properties.last_sale_ym > 0).length;
  const parcelsWithAuctions = features.filter((f) => Boolean(f.properties.auction_status)).length;
  fs.writeFileSync(path.join(out, "map-stats.json"), JSON.stringify({
    parcelCount: features.length,
    bounds,
    dataVintage: process.env.DATA_VINTAGE || new Date().toISOString().slice(0, 10),
    assessedValueQuantiles: [0, 0.2, 0.4, 0.6, 0.8, 1].map((q) => quantile(values, q)),
    propertyClassCounts: classes,
    minimumYearBuilt: minYear,
    maximumYearBuilt: maxYear,
    parcelsWithSales,
    parcelsWithAuctions,
    lastBuildTimestamp: new Date().toISOString(),
    sourceAttribution: "Grand Traverse County GIS Tax Parcel layer",
  }, null, 2));
}

if (mode === "search" || mode === "all") writeMetadata();
if (mode === "pmtiles" || mode === "all") {
  writeMetadata();
  const ndjson = path.join(out, "parcels.ndjson");
  fs.writeFileSync(ndjson, features.map(JSON.stringify).join("\n"));
  const result = spawnSync(process.env.TIPPECANOE || "tippecanoe", [
    "-o", path.join(out, "parcels.pmtiles"), "--force", "--name=Grand Traverse County parcels",
    "--layer=parcels", "--minimum-zoom=9", "--maximum-zoom=16",
    "--coalesce-densest-as-needed", "--extend-zooms-if-still-dropping",
    "--simplification=10", "--detect-shared-borders", ndjson,
  ], { stdio: "inherit" });
  fs.rmSync(ndjson, { force: true });
  if (result.error?.code === "ENOENT") throw new Error("tippecanoe is required (see docs/map-data-deployment.md)");
  if (result.status !== 0) process.exit(result.status || 1);
}
console.log(`[map-data] prepared ${features.length} owner-free parcel records (${salesByPin.size} sales joined, ${auctionsByPin.size} auction lots joined) in ${out}`);
