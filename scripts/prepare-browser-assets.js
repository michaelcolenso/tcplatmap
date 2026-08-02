"use strict";

/*
 * Browser dependencies are pinned in package-lock.json. Copy only their
 * distributable files into the static tree at build/start time instead of
 * committing megabytes of generated vendor output to Git.
 */
const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..");
const output = path.join(root, "public", "vendor");
const files = [
  ["node_modules/maplibre-gl/dist/maplibre-gl.mjs", "maplibre/maplibre-gl.mjs"],
  ["node_modules/maplibre-gl/dist/maplibre-gl-shared.mjs", "maplibre/maplibre-gl-shared.mjs"],
  ["node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs", "maplibre/maplibre-gl-worker.mjs"],
  ["node_modules/maplibre-gl/dist/maplibre-gl.css", "maplibre/maplibre-gl.css"],
  ["node_modules/pmtiles/dist/pmtiles.js", "pmtiles/pmtiles.js"],
];

fs.rmSync(output, { recursive: true, force: true });
for (const [sourceName, destinationName] of files) {
  const source = path.join(root, sourceName);
  const destination = path.join(output, destinationName);
  if (!fs.existsSync(source)) {
    throw new Error(`Missing ${sourceName}; run npm install before preparing browser assets`);
  }
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.copyFileSync(source, destination);
}
console.log(`[assets] prepared ${files.length} browser distribution files`);
