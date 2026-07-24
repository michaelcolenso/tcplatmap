const fs = require("fs");
const path = require("path");

const PARCELS_PATH = path.resolve(process.env.PARCELS_SYNC_OUT || "data/parcels-sync.geojson");
const SALES_PATH = path.resolve(process.env.SALES_SYNC_OUT || "data/sales-sync.json");
const AUCTIONS_PATH = path.resolve(process.env.AUCTIONS_SYNC_OUT || "data/auctions-sync.json");
const OUT_DIR = path.resolve(process.env.D1_SEED_OUT_DIR || "data/seed");
const BATCH_SIZE = Number(process.env.D1_SEED_BATCH_SIZE) || 300;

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

function buildParcelsSql() {
  if (!fs.existsSync(PARCELS_PATH)) return "";
  const { features } = JSON.parse(fs.readFileSync(PARCELS_PATH, "utf8"));
  const rows = features
    .map((f) => f.properties)
    .filter((p) => p.parcel_id);
  const columns = ["parcel_id", "slug", "address", "acreage", "assessed_value", "owner_name", "suppress_owner", "street_name", "street_slug", "plat_name", "plat_slug", "tier"];
  const statements = batches(rows, BATCH_SIZE).map((batch) => {
    const values = batch.map((p) => `(${[
      sqlStr(p.parcel_id),
      sqlStr(p.slug),
      sqlStr(p.address),
      sqlNum(p.acreage),
      sqlNum(p.assessed_value),
      sqlStr(p.owner_name),
      sqlBool(p.suppress_owner),
      sqlStr(p.street_name),
      sqlStr(p.street_slug),
      sqlStr(p.plat_name),
      sqlStr(p.plat_slug),
      sqlNum(p.tier ?? 0),
    ].join(",")})`).join(",\n");
    return `INSERT OR REPLACE INTO parcels (${columns.join(",")}) VALUES\n${values};`;
  });
  return statements.join("\n");
}

function buildSalesSql() {
  if (!fs.existsSync(SALES_PATH)) return "";
  const rows = JSON.parse(fs.readFileSync(SALES_PATH, "utf8")).filter((r) => r.parcel_id);
  const columns = ["parcel_id", "sale_date", "price", "instrument", "buyer", "seller", "source_object_id"];
  const statements = batches(rows, BATCH_SIZE).map((batch) => {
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

function buildAuctionsSql() {
  if (!fs.existsSync(AUCTIONS_PATH)) return "";
  const rows = JSON.parse(fs.readFileSync(AUCTIONS_PATH, "utf8")).filter((r) => r.source_url && r.type);
  const columns = ["parcel_id", "case_no", "type", "sale_date", "min_bid", "status", "source_url"];
  const statements = batches(rows, BATCH_SIZE).map((batch) => {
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

function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const files = { "parcels.sql": buildParcelsSql(), "sales.sql": buildSalesSql(), "auctions.sql": buildAuctionsSql() };
  for (const [name, sql] of Object.entries(files)) {
    if (!sql) continue;
    fs.writeFileSync(path.join(OUT_DIR, name), sql);
    console.log(`[d1-seed] wrote ${path.join(OUT_DIR, name)} (${sql.length} bytes)`);
  }
}

main();
