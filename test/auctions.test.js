const assert = require("node:assert/strict");
const test = require("node:test");
const { parseCsv, parseMoney, extractSheriffLinks } = require("../scripts/sync-auctions");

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

test("extractSheriffLinks keeps only foreclosure-relevant links", () => {
  const html = `
    <a href="/DocumentCenter/View/25341/July-15-2026-Summary-of-Adjournments-and-Sales">July 15, 2026, Summary of Adjournments and Sales</a>
    <a href="/unrelated-page">Contact Us</a>
  `;
  const rows = extractSheriffLinks(html, "https://www.gtcountymi.gov/2246/Foreclosure-SalesAdjournments");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].type, "sheriff");
  assert.equal(rows[0].status, "source_found");
  assert.equal(rows[0].source_url, "https://www.gtcountymi.gov/DocumentCenter/View/25341/July-15-2026-Summary-of-Adjournments-and-Sales");
});
