"use strict";

const fs = require("fs");
const path = require("path");

const PARCELS_PATH = path.resolve(process.env.PARCELS_SYNC_OUT || "data/parcels-sync.geojson");
const SALES_PATH = path.resolve(process.env.SALES_SYNC_OUT || "data/sales-sync.json");
const AUCTIONS_PATH = path.resolve(process.env.AUCTIONS_SYNC_OUT || "data/auctions-sync.json");
const OUT_DIR = path.resolve(process.env.D1_SEED_OUT_DIR || "data/seed");
const BATCH_SIZE = Number(process.env.D1_SEED_BATCH_SIZE) || 300;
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

function buildParcelsSqlFromFeatures(features = [], batchSize = BATCH_SIZE) {
  // Deduplicate by parcel_id (case-insensitive) and guarantee unique slugs across
  // all emitted rows so multi-row upserts never trip UNIQUE(parcels.slug).
  const byId = new Map();
  for (const f of features) {
    const p = f?.properties;
    if (!p?.parcel_id) continue;
    const key = String(p.parcel_id).trim().toUpperCase();
    const candidate = {
      ...p,
      parcel_id: String(p.parcel_id).trim(),
      geometry_ref: f.geometry ? GEOMETRY_REF : null,
    };
    const prev = byId.get(key);
    if (!prev || (!prev.geometry_ref && candidate.geometry_ref) || (!prev.address && candidate.address)) {
      byId.set(key, candidate);
    }
  }

  const seenSlugs = new Set();
  const rows = [];
  for (const p of byId.values()) {
    const baseSlug = String(p.slug || p.parcel_id.toLowerCase()).trim();
    let slug = baseSlug;
    let n = 2;
    while (seenSlugs.has(slug)) {
      slug = `${baseSlug}-${n++}`;
    }
    seenSlugs.add(slug);
    rows.push({ ...p, slug });
  }
  if (!rows.length) return "";

  const columns = [
    "parcel_id", "slug", "address", "geometry_ref", "acreage", "assessed_value",
    "owner_name", "suppress_owner", "street_name", "street_slug", "plat_name", "plat_slug", "tier",
  ];
  const nonKeyUpdate = [
    "address = excluded.address",
    "geometry_ref = excluded.geometry_ref",
    "acreage = excluded.acreage",
    "assessed_value = excluded.assessed_value",
    "owner_name = excluded.owner_name",
    "street_name = excluded.street_name",
    "street_slug = excluded.street_slug",
    "plat_name = excluded.plat_name",
    "plat_slug = excluded.plat_slug",
    "updated_at = CURRENT_TIMESTAMP",
  ].join(", ");
  const idConflictUpdate = [
    "slug = CASE WHEN EXISTS (SELECT 1 FROM parcels p2 WHERE p2.slug = excluded.slug AND p2.parcel_id != parcels.parcel_id) THEN parcels.slug ELSE excluded.slug END",
    nonKeyUpdate,
  ].join(", ");

  // Upsert preserves suppress_owner and tier overrides, avoids DELETE+INSERT
  // FK issues, and handles pre-existing slug collisions cleanly.
  const statements = batches(rows, batchSize).map((batch) => {
    const values = batch.map((p) => `(${[
      sqlStr(p.parcel_id),
      sqlStr(p.slug),
      sqlStr(p.address),
      sqlStr(p.geometry_ref),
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
    return `INSERT INTO parcels (${columns.join(",")}) VALUES\n${values}\nON CONFLICT(parcel_id) DO UPDATE SET ${idConflictUpdate}\nON CONFLICT(slug) DO UPDATE SET ${nonKeyUpdate};`;
  });
  return statements.join("\n");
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
  return ["DELETE FROM sales;", ...statements].join("\n");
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
  return ["DELETE FROM auctions;", ...statements].join("\n");
}

function buildParcelsSql() {
  if (!fs.existsSync(PARCELS_PATH)) return "";
  const { features } = JSON.parse(fs.readFileSync(PARCELS_PATH, "utf8"));
  return buildParcelsSqlFromFeatures(features);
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
  const files = { "parcels.sql": buildParcelsSql(), "sales.sql": buildSalesSql(), "auctions.sql": buildAuctionsSql() };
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
  buildParcelsSqlFromFeatures,
  buildSalesSqlFromRows,
};
