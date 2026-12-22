const assert = require("node:assert/strict");
const test = require("node:test");
const { computeParcelNeighbors, geometryToSvgPath } = require("../scripts/lib/geometry-utils");
const { buildAuctionStatusMap, buildLatestSalesMap, compactFeature } = require("../scripts/lib/map-data");
const { extractSitemapUrls } = require("../scripts/ping-indexnow");
const { auctionKey, buildDigestEmail } = require("../scripts/send-auction-alerts");

test("geometryToSvgPath creates a compact valid SVG path preserving polygon geometry", () => {
  const rect = {
    type: "Polygon",
    coordinates: [[[-85.62, 44.76], [-85.619, 44.76], [-85.619, 44.761], [-85.62, 44.761], [-85.62, 44.76]]],
  };
  const d = geometryToSvgPath(rect);
  assert.ok(d);
  assert.match(d, /^M\d+ \d+(?:L\d+ \d+)+Z$/);
  assert.equal(geometryToSvgPath({ type: "Point", coordinates: [-85.62, 44.76] }), null);
});

test("computeParcelNeighbors links adjacent parcels and deprioritizes stacked condo siblings", () => {
  const poly = (x0, y0, x1, y1) => ({
    type: "Polygon",
    coordinates: [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]],
  });
  const features = [
    { geometry: poly(-85.6200, 44.7600, -85.6195, 44.7605), properties: { parcel_id: "28-51-001-001-00", address: "100 FRONT ST" } },
    // Co-located condo unit at exact same footprint
    { geometry: poly(-85.6200, 44.7600, -85.6195, 44.7605), properties: { parcel_id: "28-51-001-001-01", address: "100 FRONT ST UNIT 2" } },
    // Directly touching neighbor to the east
    { geometry: poly(-85.6195, 44.7600, -85.6190, 44.7605), properties: { parcel_id: "28-51-001-002-00", address: "102 FRONT ST" } },
    // Far away parcel (should not be linked)
    { geometry: poly(-85.5000, 44.7000, -85.4995, 44.7005), properties: { parcel_id: "28-51-999-001-00", address: "999 FAR RD" } },
  ];
  const edges = computeParcelNeighbors(features, { maxNeighbors: 1 });
  const for100 = edges.filter((e) => e.parcel_id === "28-51-001-001-00");
  assert.equal(for100.length, 1);
  // Surrounding touching parcel beats exact co-located condo stack sibling!
  assert.equal(for100[0].neighbor_parcel_id, "28-51-001-002-00");
  assert.equal(for100[0].relation, "adjacent");
  assert.equal(edges.filter((e) => e.parcel_id === "28-51-999-001-00").length, 0);
});

test("map-data enriches compactFeature with latest arm's-length sale and auction status without owner names", () => {
  const salesByPin = buildLatestSalesMap([
    { parcel_id: "28-51-746-001-00", sale_date: "2024-05-01", price: 425000 },
    { parcel_id: "28-51-746-001-00", sale_date: "2026-01-01", price: 1 }, // nominal $1 ignored
    { parcel_id: "28-51-746-001-00", sale_date: "2025-11-15", price: 510000 },
  ]);
  const auctionsByPin = buildAuctionStatusMap([
    { parcel_id: "28-51-746-001-00", status: "completed" },
    { parcel_id: "28-51-746-001-00", status: "scheduled" },
  ]);
  const compact = compactFeature(
    {
      geometry: { type: "Polygon", coordinates: [[[-85.62, 44.76], [-85.619, 44.76], [-85.619, 44.761], [-85.62, 44.76]]] },
      properties: { parcel_id: "28-51-746-001-00", address: "120 HURON ST", owner_name: "SECRET OWNER", assessed_value: 200000 },
    },
    { salesByPin, auctionsByPin }
  );
  assert.equal(compact.properties.last_sale_ym, 202511);
  assert.equal(compact.properties.last_sale_price, 510000);
  assert.equal(compact.properties.auction_status, "scheduled");
  assert.equal("owner_name" in compact.properties, false);
});

test("IndexNow extracts sitemap URLs and Resend alert builder includes unsubscribe link", () => {
  const urls = extractSitemapUrls("<urlset><url><loc>https://buildingtc.com/parcel/a</loc></url><url><loc>https://buildingtc.com/parcel/b</loc></url></urlset>");
  assert.deepEqual(urls, ["https://buildingtc.com/parcel/a", "https://buildingtc.com/parcel/b"]);

  const row = { type: "tax", parcel_id: "28-02-310-058-00", sale_date: "2027-08-27", min_bid: 6524, source_url: "https://www.tax-sale.info/listings/catalog/2852" };
  assert.match(auctionKey(row), /^tax\|28-02-310-058-00\|2027-08-27\|/);
  const email = buildDigestEmail([row], "tok-123");
  assert.match(email.subject, /1 new Grand Traverse County/);
  assert.match(email.html, /\/api\/auction-alerts\/unsubscribe\?token=tok-123/);
  assert.match(email.text, /\$6,524/);
});
