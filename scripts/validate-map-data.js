"use strict";
const fs = require("fs");
const path = require("path");
const root = path.resolve(process.env.MAP_DATA_OUT || "data/dist");
for (const file of ["parcels.pmtiles", "parcel-search.json", "map-stats.json"]) {
  const target = path.join(root, file);
  if (!fs.existsSync(target) || fs.statSync(target).size === 0) throw new Error(`Missing ${target}`);
}
const search = JSON.parse(fs.readFileSync(path.join(root, "parcel-search.json")));
const stats = JSON.parse(fs.readFileSync(path.join(root, "map-stats.json")));
if (search.length !== stats.parcelCount) throw new Error("Search and archive feature counts differ");
if (search.some((r) => !r.id || !Number.isFinite(r.lng) || !Number.isFinite(r.lat))) throw new Error("Invalid search row");
console.log(`[map-data] valid: ${stats.parcelCount} parcels; ${stats.bounds.join(",")}`);
