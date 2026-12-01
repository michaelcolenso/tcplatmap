"use strict";

const fs = require("fs");
const path = require("path");
const { sleep, DEFAULT_USER_AGENT } = require("./lib/arcgis");
const { canonicalParcelId } = require("./sync-parcels.js");
require("dotenv").config();

const SHERIFF_URL = process.env.SHERIFF_FORECLOSURE_URL || "https://www.gtcountymi.gov/2246/Foreclosure-SalesAdjournments";
// Grand Traverse County's tax-sale.info catalog id (see DATA-SOURCES.md).
const TAX_CATALOG_ID = process.env.TAX_SALE_CATALOG_ID || "2852";
const TAX_CATALOG_URL = `https://www.tax-sale.info/listings/catalog/${TAX_CATALOG_ID}`;
const TAX_CSV_URL = `https://www.tax-sale.info/catalog/getCsv/id/${TAX_CATALOG_ID}`;
const outputPath = path.resolve(process.env.AUCTIONS_SYNC_OUT || "data/auctions-sync.json");

const MONTHS = {
  january: "01", february: "02", march: "03", april: "04", may: "05", june: "06",
  july: "07", august: "08", september: "09", october: "10", november: "11", december: "12",
  jan: "01", feb: "02", mar: "03", apr: "04", jun: "06", jul: "07", aug: "08", sep: "09", sept: "09", oct: "10", nov: "11", dec: "12",
};

async function fetchText(url) {
  const response = await fetch(url, { headers: { "user-agent": DEFAULT_USER_AGENT, accept: "text/html,application/xhtml+xml" } });
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
  return response.text();
}

function extractDateFromText(text) {
  const m = String(text || "").match(/\b(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)\.?\s+(\d{1,2}),?\s+(\d{4})\b/i);
  if (!m) return null;
  const month = MONTHS[m[1].toLowerCase()];
  if (!month) return null;
  const day = String(Number(m[2])).padStart(2, "0");
  return `${m[3]}-${month}-${day}`;
}

function auctionStatusForDate(saleDate, todayIso = new Date().toISOString().slice(0, 10)) {
  if (!saleDate) return "source_found";
  return saleDate < todayIso ? "completed" : "scheduled";
}

// Sheriff foreclosure PDFs have corrupted font-mapping on text extraction
// (verified 2026-07-24 against several live documents) and contain no case
// number or parcel ID even when readable. Keep only actual county summary
// documents (skipping static FAQ/overview navigation links) and extract
// document dates when present in the link text or URL.
function extractSheriffLinks(html, base, todayIso = new Date().toISOString().slice(0, 10)) {
  const rows = [];
  const seen = new Set();
  const re = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = re.exec(html))) {
    const text = match[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    if (!/foreclosure|sale|adjourn|auction|grand traverse|summary|lot/i.test(text)) continue;
    let url;
    try {
      url = new URL(match[1], base).toString();
    } catch {
      continue;
    }
    // Keep only document/PDF links, excluding generic county navigation pages
    // like FAQ or overview pages.
    if (!/\/DocumentCenter\/View\/|\.pdf(?:$|\?)/i.test(url)) continue;
    if (seen.has(url)) continue;
    seen.add(url);
    const saleDate = extractDateFromText(text) || extractDateFromText(url.replace(/[-_]/g, " "));
    rows.push({
      parcel_id: null,
      case_no: text.slice(0, 120) || null,
      type: "sheriff",
      sale_date: saleDate,
      min_bid: null,
      status: saleDate ? auctionStatusForDate(saleDate, todayIso) : "source_found",
      source_url: url,
    });
  }
  return rows;
}

// Minimal RFC4180 CSV parser: handles quoted fields, embedded commas/
// newlines, and "" as an escaped quote. tax-sale.info's export needs this —
// legal-description fields routinely contain commas and quoted text.
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += c;
      }
    } else if (c === '"') {
      inQuotes = true;
    } else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      if (row.length > 1 || row[0] !== "") rows.push(row);
      row = [];
    } else {
      field += c;
    }
  }
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  if (!rows.length) return [];
  const header = rows[0];
  return rows.slice(1).map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ""])));
}

function parseMoney(value) {
  const n = Number(String(value ?? "").replace(/,/g, ""));
  return Number.isFinite(n) ? Math.round(n) : null;
}

async function fetchTaxAuctionLots(todayIso = new Date().toISOString().slice(0, 10)) {
  const [catalogHtml, csvText] = await Promise.all([fetchText(TAX_CATALOG_URL), fetchText(TAX_CSV_URL)]);
  const dateMatch = /<time[^>]*datetime="(\d{4}-\d{2}-\d{2})/.exec(catalogHtml);
  const saleDate = dateMatch ? dateMatch[1] : null;
  const status = saleDate ? auctionStatusForDate(saleDate, todayIso) : "scheduled";

  const records = parseCsv(csvText);
  return records
    .map((r) => ({
      parcel_id: r["Parcel Id"] ? canonicalParcelId({ pnum: r["Parcel Id"] }) : null,
      case_no: null,
      type: "tax",
      sale_date: saleDate,
      min_bid: parseMoney(r["Minimum Bid"]),
      status,
      source_url: TAX_CATALOG_URL,
    }))
    .filter((r) => r.parcel_id);
}

async function main() {
  const rows = [];

  const sheriffHtml = await fetchText(SHERIFF_URL);
  rows.push(...extractSheriffLinks(sheriffHtml, SHERIFF_URL));
  await sleep(500);

  try {
    rows.push(...(await fetchTaxAuctionLots()));
  } catch (error) {
    console.warn(`[auctions] tax-sale.info fetch failed, skipping: ${error.message}`);
  }

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, JSON.stringify(rows, null, 2));
  console.log(`[auctions] wrote ${rows.length} rows to ${outputPath}`);
}

if (require.main === module) main().catch((error) => { console.error(error); process.exit(1); });

module.exports = { auctionStatusForDate, extractDateFromText, extractSheriffLinks, parseCsv, parseMoney };
