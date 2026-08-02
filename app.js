const fs = require("fs");
const path = require("path");

const compression = require("compression");
const express = require("express");
const morgan = require("morgan");

const { TILE_ZOOM, groupIntoTiles, buildSearchIndex } = require("./scripts/lib/tiles");

require("dotenv").config();

const PORT = Number(process.env.PORT) || 8080;
const HOST = process.env.HOST || "127.0.0.1";
const SALES_DATA_PATH =
  process.env.SALES_DATA_PATH || path.join(__dirname, "data", "sales.json");

function normalizePin(pin) {
  const p = String(pin ?? "").trim();
  if (!p) return null;
  if (p.startsWith("28-")) return p;
  return `28-${p}`;
}

function loadSalesIndex(filePath) {
  let raw;
  try {
    raw = fs.readFileSync(filePath, "utf8");
  } catch (err) {
    if (err && err.code === "ENOENT") {
      console.warn(
        `[sales] Missing ${filePath}. Run: npm run data:convert:legacy-sales (offline) or npm run data:fetch:sales (ArcGIS)`
      );
      return new Map();
    }
    throw err;
  }

  let rows;
  try {
    rows = JSON.parse(raw);
  } catch (err) {
    console.warn(`[sales] Failed to parse ${filePath}: ${err?.message ?? err}`);
    return new Map();
  }

  if (!Array.isArray(rows)) {
    console.warn(`[sales] Expected an array in ${filePath}, got ${typeof rows}`);
    return new Map();
  }

  const index = new Map();
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const key = typeof row.pnum === "string" ? row.pnum.trim() : null;
    if (!key) continue;
    const arr = index.get(key) ?? [];
    arr.push(row);
    index.set(key, arr);
  }

  for (const [key, arr] of index) {
    arr.sort((a, b) => {
      const av = Number(a?.saledate ?? 0);
      const bv = Number(b?.saledate ?? 0);
      return av - bv;
    });
    index.set(key, arr);
  }

  console.log(`[sales] Loaded ${rows.length} records from ${filePath}`);
  return index;
}

const salesIndex = loadSalesIndex(SALES_DATA_PATH);

const app = express();
app.disable("x-powered-by");
app.use(compression());
app.use(morgan("dev"));

app.get("/health", (req, res) => res.json({ ok: true }));

app.get("/api/sales/:pin", (req, res) => {
  const pnum = normalizePin(req.params.pin);
  if (!pnum) return res.status(400).json({ error: "invalid_pin" });
  return res.json({ pnum, records: salesIndex.get(pnum) ?? [] });
});

// The Worker serves this from R2; locally, fall back to the bundled extract so
// the map renders under `npm run dev` the same way it does in production.
const LOCAL_GEOJSON_PATH =
  process.env.GEOJSON_PATH || path.join(__dirname, "public", "js", "tcgeo.json");

app.get("/api/geojson", (req, res) => {
  if (!fs.existsSync(LOCAL_GEOJSON_PATH)) {
    return res.status(404).json({ error: "geojson_not_loaded" });
  }
  res.type("application/geo+json");
  res.set("cache-control", "public, max-age=3600");
  return res.sendFile(LOCAL_GEOJSON_PATH);
});

/*
 * Production serves pre-built tiles out of R2. Locally, slice the same extract
 * in memory on first request so the viewport-tiling path is exercised in dev
 * rather than only in production.
 */
let tileIndex = null;

function buildTileIndex() {
  if (tileIndex) return tileIndex;
  if (!fs.existsSync(LOCAL_GEOJSON_PATH)) return null;

  const started = Date.now();
  const { features } = JSON.parse(fs.readFileSync(LOCAL_GEOJSON_PATH, "utf8"));
  tileIndex = {
    tiles: groupIntoTiles(features, TILE_ZOOM),
    searchIndex: buildSearchIndex(features),
    classes: [
      ...new Set(
        features.map((f) => String(f?.properties?.classdesc ?? "").trim()).filter(Boolean)
      ),
    ].sort(),
  };
  console.log(
    `[tiles] indexed ${features.length} features into ${tileIndex.tiles.size} z${TILE_ZOOM} tiles in ${Date.now() - started}ms`
  );
  return tileIndex;
}

app.get("/api/tiles/manifest", (req, res) => {
  const index = buildTileIndex();
  if (!index) return res.status(404).json({ error: "tiles_not_loaded" });
  res.set("cache-control", "public, max-age=3600");
  return res.json({
    zoom: TILE_ZOOM,
    tiles: [...index.tiles.keys()].map((key) => key.split("/").slice(1).join("/")),
    classes: index.classes,
  });
});

app.get("/api/tiles/:z/:x/:y", (req, res) => {
  const index = buildTileIndex();
  if (!index) return res.status(404).json({ error: "tiles_not_loaded" });
  const { z, x, y } = req.params;
  if (![z, x, y].every((v) => /^\d{1,5}$/.test(v))) {
    return res.status(400).json({ error: "bad_tile" });
  }
  res.type("application/geo+json");
  res.set("cache-control", "public, max-age=3600");
  return res.json({
    type: "FeatureCollection",
    features: index.tiles.get(`${z}/${x}/${y}`) ?? [],
  });
});

app.get("/api/search-index", (req, res) => {
  const index = buildTileIndex();
  if (!index) return res.status(404).json({ error: "search_index_not_loaded" });
  res.set("cache-control", "public, max-age=3600");
  return res.json(index.searchIndex);
});

app.use(express.static(path.join(__dirname, "public"), { maxAge: 0 }));
app.use("/map-data", express.static(path.join(__dirname, "data", "dist"), {
  maxAge: "1d",
  setHeaders(res, file) {
    if (file.endsWith(".pmtiles")) res.type("application/octet-stream");
  },
}));

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

app.listen(PORT, HOST, () => {
  console.log(`tcplatmap listening on http://${HOST}:${PORT}`);
});
