const assert = require("node:assert/strict");
const test = require("node:test");
const {
  GEOMETRY_REF,
  buildAuctionsSqlFromRows,
  buildNeighborsSqlFromFeatures,
  buildParcelsSqlFromFeatures,
  buildSalesSqlFromRows,
} = require("../scripts/build-d1-seed");

test("buildParcelsSqlFromFeatures populates geometry_ref, outline_svg, lat/lng, sync_runs, and uses ON CONFLICT DO UPDATE", () => {
  const sql = buildParcelsSqlFromFeatures([
    {
      geometry: { type: "Polygon", coordinates: [[[-85.6, 44.7], [-85.5, 44.7], [-85.5, 44.8], [-85.6, 44.7]]] },
      properties: {
        parcel_id: "28-51-746-001-00",
        slug: "28-51-746-001-00-120-huron-st",
        address: "120 HURON ST",
        acreage: 0.22,
        assessed_value: 159100,
        owner_name: "TEST OWNER",
        suppress_owner: true,
        street_name: "HURON ST",
        street_slug: "huron-st",
        plat_name: null,
        plat_slug: null,
        tier: 0,
      },
    },
  ]);
  assert.match(sql, /WITH incoming\(parcel_id, slug\) AS \(VALUES/);
  assert.match(sql, /UPDATE parcels SET slug = lower\(parcel_id\) \|\| '-p-' \|\| hex\(parcel_id\)/);
  assert.match(sql, /INSERT INTO parcels \(parcel_id,slug,address,geometry_ref,outline_svg,lat,lng,/);
  assert.match(sql, new RegExp(`'${GEOMETRY_REF}'`));
  assert.match(sql, /'M\d+ \d+L/);
  assert.match(sql, /ON CONFLICT\(parcel_id\) DO UPDATE SET/);
  assert.match(sql, /INSERT INTO sync_runs \(source,/);
  assert.doesNotMatch(sql, /INSERT OR REPLACE/);
  assert.doesNotMatch(sql, /ON CONFLICT\(slug\)/);
  assert.doesNotMatch(sql, /suppress_owner = excluded/);
});

test("buildParcelsSqlFromFeatures deduplicates exact parcel_id and disambiguates duplicate slugs without dropping distinct IDs", () => {
  const geom = { type: "Polygon", coordinates: [[[-85.6, 44.7], [-85.5, 44.7], [-85.5, 44.8], [-85.6, 44.7]]] };
  const sql = buildParcelsSqlFromFeatures([
    { geometry: null, properties: { parcel_id: "28-01-001-001-00A", slug: "same-slug", address: null } },
    { geometry: geom, properties: { parcel_id: "28-01-001-001-00A", slug: "same-slug", address: "100 MAIN ST" } },
    { geometry: geom, properties: { parcel_id: "28-01-001-001-00a", slug: "same-slug", address: "100 MAIN ST" } },
    { geometry: geom, properties: { parcel_id: "28-01-001-002-00", slug: "same-slug", address: "102 MAIN ST" } },
  ]);
  assert.match(sql, /'28-01-001-001-00A','same-slug','100 MAIN ST'/);
  assert.match(sql, /'28-01-001-001-00a','same-slug-2','100 MAIN ST'/);
  assert.match(sql, /'28-01-001-002-00','same-slug-3','102 MAIN ST'/);
});

test("buildNeighborsSqlFromFeatures generates parcel_neighbors seed SQL and sync_runs record", () => {
  const poly = (x0, x1) => ({ type: "Polygon", coordinates: [[[x0, 44.76], [x1, 44.76], [x1, 44.7605], [x0, 44.7605], [x0, 44.76]]] });
  const sql = buildNeighborsSqlFromFeatures([
    { geometry: poly(-85.620, -85.6195), properties: { parcel_id: "28-51-001-001-00", address: "100 FRONT ST" } },
    { geometry: poly(-85.6195, -85.619), properties: { parcel_id: "28-51-001-002-00", address: "102 FRONT ST" } },
  ]);
  assert.match(sql, /DELETE FROM parcel_neighbors;/);
  assert.match(sql, /INSERT OR IGNORE INTO parcel_neighbors/);
  assert.match(sql, /'28-51-001-001-00','28-51-001-002-00','adjacent'/);
  assert.match(sql, /INSERT INTO sync_runs \(source,/);
});

test("buildSalesSqlFromRows and buildAuctionsSqlFromRows refuse to wipe tables when empty", () => {
  assert.equal(buildSalesSqlFromRows([]), "");
  assert.equal(buildAuctionsSqlFromRows([]), "");
});
