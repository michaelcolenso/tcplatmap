"use strict";

const fs = require("fs");
const path = require("path");
const { centroidOf, computeParcelNeighbors, geometryToSvgPath } = require("./lib/geometry-utils");

const PARCELS_PATH = path.resolve(process.env.PARCELS_SYNC_OUT || "data/parcels-sync.geojson");
const SALES_PATH = path.resolve(process.env.SALES_SYNC_OUT || "data/sales-sync.json");
const AUCTIONS_PATH = path.resolve(process.env.AUCTIONS_SYNC_OUT || "data/auctions-sync.json");
const OUT_DIR = path.resolve(process.env.D1_SEED_OUT_DIR || "data/seed");
const BATCH_SIZE = Number(process.env.D1_SEED_BATCH_SIZE) || 300;
const NEIGHBOR_BATCH_SIZE = Number(process.env.D1_NEIGHBOR_BATCH_SIZE) || 500;
const GEOMETRY_REF = "pmtiles:parcels";

function sqlStr(value) {
  if (value == null || value === "") return "NULL";
  return `'${String(value).replace(/'/g, "''")}'`;
}
function sqlNum(value) {
  return Number.isFinite(value) ? String(value) : "NULL";
}
function sqlBool(value) {
  return value ? "1" : "0";
}

function batches(rows, size) {
  const out = [];
  for (let i = 0; i < rows.length; i += size) out.push(rows.slice(i, i + size));
  return out;
}

function syncRunSql(source, rowCount) {
  return `INSERT INTO sync_runs (source, started_at, finished_at, rows, status, error) VALUES (${sqlStr(source)}, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, ${sqlNum(rowCount)}, 'ok', NULL);`;
}

function deduplicateFeatures(features = []) {
  const byId = new Map();
  for (const f of features) {
    const p = f?.properties;
    if (!p?.parcel_id) continue;
    const id = String(p.parcel_id).trim();
    if (!id) continue;
    const prev = byId.get(id);
    if (!prev || (!prev.geometry && f.geometry) || (!prev.properties.address && p.address)) {
      byId.set(id, { ...f, properties: { ...p, parcel_id: id } });
    }
  }
  return [...byId.values()];
}

function buildParcelsSqlFromFeatures(features = [], batchSize = BATCH_SIZE) {
  // Deduplicate by exact parcel_id (preserving distinct case-sensitive IDs) and
  // guarantee unique slugs across all emitted rows.
  const uniqueFeatures = deduplicateFeatures(features);
  const seenSlugs = new Set();
  const rows = [];
  for (const f of uniqueFeatures) {
    const p = f.properties;
    const baseSlug = String(p.slug || p.parcel_id.toLowerCase()).trim();
    let slug = baseSlug;
    let n = 2;
    while (seenSlugs.has(slug)) {
      slug = `${baseSlug}-${n++}`;
    }
    seenSlugs.add(slug);
    const center = f.geometry ? centroidOf(f.geometry) : null;
    rows.push({
      ...p,
      slug,
      geometry_ref: f.geometry ? GEOMETRY_REF : null,
      outline_svg: f.geometry ? geometryToSvgPath(f.geometry) : null,
      lat: center ? center.lat : null,
      lng: center ? center.lng : null,
    });
  }
  if (!rows.length) return "";

  const columns = [
    "parcel_id", "slug", "address", "geometry_ref", "outline_svg", "lat", "lng",
    "acreage", "assessed_value", "owner_name", "suppress_owner",
    "street_name", "street_slug", "plat_name", "plat_slug", "tier",
  ];
  const updateSet = [
    "slug = excluded.slug",
    "address = excluded.address",
    "geometry_ref = excluded.geometry_ref",
    "outline_svg = excluded.outline_svg",
    "lat = excluded.lat",
    "lng = excluded.lng",
    "acreage = excluded.acreage",
    "assessed_value = excluded.assessed_value",
    "owner_name = excluded.owner_name",
    "street_name = excluded.street_name",
    "street_slug = excluded.street_slug",
    "plat_name = excluded.plat_name",
    "plat_slug = excluded.plat_slug",
    "updated_at = CURRENT_TIMESTAMP",
  ].join(", ");

  // Before each batch upsert, park any pre-existing row holding a colliding
  // slug under a different parcel_id (or a swapped slug within the batch) to a
  // unique hex(parcel_id) slug. This preserves both rows' identities, foreign
  // keys, suppress_owner, and tier without overwriting the wrong parcel.
  const statements = batches(rows, batchSize).map((batch) => {
    const incomingPairs = batch.map((p) => `(${sqlStr(p.parcel_id)},${sqlStr(p.slug)})`).join(",\n");
    const parkSql =
      `WITH incoming(parcel_id, slug) AS (VALUES\n${incomingPairs}\n)\n` +
      `UPDATE parcels SET slug = lower(parcel_id) || '-p-' || hex(parcel_id)\n` +
      `WHERE slug IN (SELECT slug FROM incoming)\n` +
      `  AND NOT EXISTS (SELECT 1 FROM incoming WHERE incoming.parcel_id = parcels.parcel_id AND incoming.slug = parcels.slug);`;

    const values = batch.map((p) => `(${[
      sqlStr(p.parcel_id),
      sqlStr(p.slug),
      sqlStr(p.address),
      sqlStr(p.geometry_ref),
      sqlStr(p.outline_svg),
      sqlNum(p.lat),
      sqlNum(p.lng),
      sqlNum(p.acreage),
      sqlNum(p.assessed_value),
      sqlStr(p.owner_name),
      sqlBool(p.suppress_owner ?? true),
      sqlStr(p.street_name),
      sqlStr(p.street_slug),
      sqlStr(p.plat_name),
      sqlStr(p.plat_slug),
      sqlNum(p.tier ?? 0),
    ].join(",")})`).join(",\n");
    const upsertSql = `INSERT INTO parcels (${columns.join(",")}) VALUES\n${values}\nON CONFLICT(parcel_id) DO UPDATE SET ${updateSet};`;
    return `${parkSql}\n${upsertSql}`;
  });
  return [...statements, syncRunSql("parcels", rows.length)].join("\n");
}

function buildNeighborsSqlFromFeatures(features = [], batchSize = NEIGHBOR_BATCH_SIZE) {
  const uniqueFeatures = deduplicateFeatures(features);
  const edges = computeParcelNeighbors(uniqueFeatures, { maxNeighbors: 6 });
  if (!edges.length) return "";
  const statements = batches(edges, batchSize).map((batch) => {
    const values = batch.map((e) => `(${sqlStr(e.parcel_id)},${sqlStr(e.neighbor_parcel_id)},${sqlStr(e.relation)})`).join(",\n");
    return `INSERT OR IGNORE INTO parcel_neighbors (parcel_id,neighbor_parcel_id,relation) VALUES\n${values};`;
  });
  return ["DELETE FROM parcel_neighbors;", ...statements, syncRunSql("neighbors", edges.length)].join("\n");
}

function buildSalesSqlFromRows(inputRows = [], batchSize = BATCH_SIZE) {
  const rows = inputRows.filter((r) => r?.parcel_id);
  // Never emit a bare DELETE FROM sales when a sync produced zero rows.
  if (!rows.length) return "";

  const columns = ["parcel_id", "sale_date", "price", "instrument", "buyer", "seller", "source_object_id"];
  const statements = batches(rows, batchSize).map((batch) => {
    const values = batch.map((s) => `(${[
      sqlStr(s.parcel_id),
      sqlStr(s.sale_date),
      sqlNum(s.price),
      sqlStr(s.instrument),
      sqlStr(s.buyer),
      sqlStr(s.seller),
      sqlStr(s.source_object_id),
    ].join(",")})`).join(",\n");
    return `INSERT INTO sales (${columns.join(",")}) VALUES\n${values};`;
  });
  return ["DELETE FROM sales;", ...statements, syncRunSql("sales", rows.length)].join("\n");
}

function buildAuctionsSqlFromRows(inputRows = [], batchSize = BATCH_SIZE) {
  const rows = inputRows.filter((r) => r?.source_url && r?.type);
  if (!rows.length) return "";

  const columns = ["parcel_id", "case_no", "type", "sale_date", "min_bid", "status", "source_url"];
  const statements = batches(rows, batchSize).map((batch) => {
    const values = batch.map((a) => `(${[
      sqlStr(a.parcel_id),
      sqlStr(a.case_no),
      sqlStr(a.type),
      sqlStr(a.sale_date),
      sqlNum(a.min_bid),
      sqlStr(a.status || "source_found"),
      sqlStr(a.source_url),
    ].join(",")})`).join(",\n");
    return `INSERT INTO auctions (${columns.join(",")}) VALUES\n${values};`;
  });
  return ["DELETE FROM auctions;", ...statements, syncRunSql("auctions", rows.length)].join("\n");
}

function readParcelFeatures() {
  if (!fs.existsSync(PARCELS_PATH)) return null;
  const { features } = JSON.parse(fs.readFileSync(PARCELS_PATH, "utf8"));
  return Array.isArray(features) ? features : null;
}

function buildSalesSql() {
  if (!fs.existsSync(SALES_PATH)) return "";
  const rows = JSON.parse(fs.readFileSync(SALES_PATH, "utf8"));
  return buildSalesSqlFromRows(rows);
}

function buildAuctionsSql() {
  if (!fs.existsSync(AUCTIONS_PATH)) return "";
  const rows = JSON.parse(fs.readFileSync(AUCTIONS_PATH, "utf8"));
  return buildAuctionsSqlFromRows(rows);
}

function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const parcelFeatures = readParcelFeatures();
  const files = {
    "parcels.sql": parcelFeatures ? buildParcelsSqlFromFeatures(parcelFeatures) : "",
    "neighbors.sql": parcelFeatures ? buildNeighborsSqlFromFeatures(parcelFeatures) : "",
    "sales.sql": buildSalesSql(),
    "auctions.sql": buildAuctionsSql(),
  };
  for (const [name, sql] of Object.entries(files)) {
    if (!sql) continue;
    fs.writeFileSync(path.join(OUT_DIR, name), sql);
    console.log(`[d1-seed] wrote ${path.join(OUT_DIR, name)} (${sql.length} bytes)`);
  }
}

if (require.main === module) main();

module.exports = {
  GEOMETRY_REF,
  buildAuctionsSqlFromRows,
  buildNeighborsSqlFromFeatures,
  buildParcelsSqlFromFeatures,
  buildSalesSqlFromRows,
  syncRunSql,
};
