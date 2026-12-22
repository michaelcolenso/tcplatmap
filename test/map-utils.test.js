const test = require("node:test");
const assert = require("node:assert/strict");
const { pathToFileURL } = require("node:url");
const path = require("node:path");

const utils = import(pathToFileURL(path.resolve("public/map-v2/js/utils.js")));

test("PIN normalization accepts county prefix and punctuation", async () => {
  const { normalizePin } = await utils;
  assert.equal(normalizePin("PIN 51.746.001.00"), "28-51-746-001-00");
  assert.equal(normalizePin("28-51-746-001-00"), "28-51-746-001-00");
});
test("class normalization produces map vocabulary", async () => {
  const { normalizeClass } = await utils;
  assert.equal(normalizeClass("401 RESIDENTIAL IMPROVED"), "residential");
  assert.equal(normalizeClass("Industrial"), "industrial");
  assert.equal(normalizeClass(null), "other");
});
test("value bands use lower-inclusive ranges", async () => {
  const { valueBand } = await utils;
  assert.equal(valueBand(50, [0, 50, 100]), 1);
});
test("URL state restores and serializes parcel and layer", async () => {
  const { readUrl, writeUrl } = await utils;
  const state = readUrl("https://example.test/map-v2/?view=land-use&parcel=51-746-001-00&recent=1");
  assert.deepEqual(state, { view: "land-use", parcel: "28-51-746-001-00" });
  assert.equal(writeUrl(state, "https://example.test/map-v2/").search, "?parcel=28-51-746-001-00&view=land-use");
});
test("search ranks exact PIN and address before partial matches", async () => {
  const { rankSearch } = await utils;
  const rows = [{ pin: "28-1", address: "120 Huron Street" }, { pin: "28-2", address: "120 Huron" }];
  assert.equal(rankSearch(rows, "120 Huron")[0].pin, "28-2");
  assert.deepEqual(rankSearch([{ address: null, pin: null }], "x"), []);
});
test("sales are normalized to newest-first regardless of API order", async () => {
  const { sortSalesNewest } = await utils;
  const ascending = [
    { sale_date: "2001-01-01", price: 1 },
    { DateOfSale: "5/5/2020", price: 2 },
    { saledate: Date.UTC(2024, 0, 1), price: 3 },
  ];
  assert.deepEqual(sortSalesNewest(ascending).map((row) => row.price), [3, 2, 1]);
  assert.deepEqual(sortSalesNewest(ascending.toReversed()).map((row) => row.price), [3, 2, 1]);
});

test("URL state supports recent-sales and auctions views, monthsAgoYm, and stacked condo dedupe", async () => {
  const { dedupeFeaturesByPin, monthsAgoYm, readUrl } = await utils;
  assert.equal(readUrl("https://buildingtc.com/?view=recent-sales").view, "recent-sales");
  assert.equal(readUrl("https://buildingtc.com/?view=auctions").view, "auctions");
  assert.equal(monthsAgoYm(12, new Date("2026-12-21T00:00:00Z")), 202512);
  assert.equal(monthsAgoYm(36, new Date("2026-12-21T00:00:00Z")), 202312);

  const stacked = dedupeFeaturesByPin([
    { id: "28-51-1", properties: { pin: "28-51-1", address: "100 FRONT ST UNIT 10" } },
    { id: "28-51-2", properties: { pin: "28-51-2", address: "100 FRONT ST UNIT 2" } },
    { id: "28-51-1", properties: { pin: "28-51-1", address: "100 FRONT ST UNIT 10" } },
  ]);
  assert.deepEqual(stacked.map((f) => f.properties.pin), ["28-51-2", "28-51-1"]);
});
