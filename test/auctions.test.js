const assert = require("node:assert/strict");
const test = require("node:test");
const { auctionStatusForDate, extractDateFromText, extractSheriffLinks, parseCsv, parseMoney } = require("../scripts/sync-auctions");

test("parseCsv handles quoted fields with embedded commas and quotes", () => {
  const csv = '"Parcel Id","Address","Legal Description"\n' +
    '02-310-058-00,"5319 W MOBILE TRL  TRAVERSE CITY","LOT 58, ""LEISURE COURT"""\n';
  const rows = parseCsv(csv);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]["Parcel Id"], "02-310-058-00");
  assert.equal(rows[0]["Address"], "5319 W MOBILE TRL  TRAVERSE CITY");
  assert.equal(rows[0]["Legal Description"], 'LOT 58, "LEISURE COURT"');
});

test("parseCsv handles multiple rows and blank trailing line", () => {
  const csv = "a,b\n1,2\n3,4\n";
  const rows = parseCsv(csv);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[1], { a: "3", b: "4" });
});

test("parseMoney strips thousands separators and rounds to whole dollars", () => {
  assert.equal(parseMoney("6,524.02"), 6524);
  assert.equal(parseMoney("165.48"), 165);
  assert.equal(parseMoney(""), 0);
  assert.equal(parseMoney("N/A"), null);
});

test("extractSheriffLinks keeps only document links, skips nav pages, and parses dates", () => {
  const html = `
    <a href="/DocumentCenter/View/25341/July-15-2026-Summary-of-Adjournments-and-Sales">July 15, 2026, Summary of Adjournments and Sales</a>
    <a href="/1808/Foreclosure-Sale-FAQs">Foreclosure Sale FAQs</a>
    <a href="/unrelated-page">Contact Us</a>
  `;
  const rows = extractSheriffLinks(html, "https://www.gtcountymi.gov/2246/Foreclosure-SalesAdjournments", "2026-12-01");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].type, "sheriff");
  assert.equal(rows[0].sale_date, "2026-07-15");
  assert.equal(rows[0].status, "completed");
  assert.equal(rows[0].case_no, "July 15, 2026, Summary of Adjournments and Sales");
  assert.equal(rows[0].source_url, "https://www.gtcountymi.gov/DocumentCenter/View/25341/July-15-2026-Summary-of-Adjournments-and-Sales");
});

test("auctionStatusForDate marks past auctions completed and future ones scheduled", () => {
  assert.equal(extractDateFromText("November 18, 2026 Summary"), "2026-11-18");
  assert.equal(auctionStatusForDate("2026-08-27", "2026-12-01"), "completed");
  assert.equal(auctionStatusForDate("2027-08-27", "2026-12-01"), "scheduled");
});
