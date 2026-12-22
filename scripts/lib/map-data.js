"use strict";

const fs = require("fs");
const { boundsOf } = require("./geometry-utils");

function normalizePin(value) {
  const digits = String(value ?? "").toUpperCase().replace(/^PIN\s*/i, "").replace(/[^0-9]/g, "");
  if (!digits) return "";
  const county = digits.startsWith("28") ? digits : `28${digits}`;
  return county.length === 12
    ? `${county.slice(0, 2)}-${county.slice(2, 4)}-${county.slice(4, 7)}-${county.slice(7, 10)}-${county.slice(10)}`
    : String(value).trim().toUpperCase();
}

function classKey(value) {
  const s = String(value ?? "").toLowerCase();
  if (/residen|^4\d\d/.test(s)) return "residential";
  if (/commerc|^2\d\d/.test(s)) return "commercial";
  if (/industr|^3\d\d/.test(s)) return "industrial";
  if (/agric|^1\d\d/.test(s)) return "agricultural";
  if (/exempt|^7\d\d/.test(s)) return "exempt";
  return "other";
}

function loadFeatures(input) {
  const json = JSON.parse(fs.readFileSync(input, "utf8"));
  if (!Array.isArray(json.features)) throw new Error("Parcel source must be a FeatureCollection");
  return json.features;
}

function saleDateToYm(saleDate) {
  const m = /^(\d{4})-(\d{2})-\d{2}/.exec(String(saleDate || ""));
  if (!m) return null;
  return Number(m[1]) * 100 + Number(m[2]);
}

function buildLatestSalesMap(salesRows = []) {
  const map = new Map();
  for (const row of salesRows) {
    if (!row?.parcel_id || !row?.sale_date) continue;
    const price = Number(row.price);
    if (!Number.isFinite(price) || price <= 100) continue;
    const ym = saleDateToYm(row.sale_date);
    if (!ym) continue;
    const pin = normalizePin(row.parcel_id);
    if (!pin) continue;
    const prev = map.get(pin);
    if (!prev || row.sale_date > prev.sale_date) {
      map.set(pin, { sale_date: row.sale_date, sale_ym: ym, price: Math.round(price) });
    }
  }
  return map;
}

function buildAuctionStatusMap(auctionRows = []) {
  const map = new Map();
  for (const row of auctionRows) {
    if (!row?.parcel_id) continue;
    const pin = normalizePin(row.parcel_id);
    if (!pin) continue;
    const status = String(row.status || "source_found");
    const prev = map.get(pin);
    // Prefer active 'scheduled' status over historical 'completed'.
    if (!prev || (prev.status !== "scheduled" && status === "scheduled")) {
      map.set(pin, { status, sale_date: row.sale_date || null, min_bid: row.min_bid ?? null, type: row.type || null });
    }
  }
  return map;
}

function compactFeature(feature, { salesByPin = null, auctionsByPin = null } = {}) {
  const p = feature.properties || {};
  const id = normalizePin(p.pnum || p.parcel_id || p.PIN);
  const bounds = boundsOf(feature.geometry);
  if (!id || !bounds) return null;
  const year = Number(p.resb_yearbuilt || p.cib_yearbuilt || p.year_built) || null;
  const sale = salesByPin?.get(id) || null;
  const auction = auctionsByPin?.get(id) || null;
  return {
    type: "Feature",
    id,
    geometry: feature.geometry,
    properties: {
      id,
      pin: id,
      address: String(p.propstreetcombined || p.address || "").trim(),
      class: classKey(p.classdesc || p.propclass),
      classdesc: String(p.classdesc || "").trim(),
      assessed: Number(p.adjass_3 ?? p.assessed_value) || 0,
      acreage: Number(p.land_netAcres ?? p.acreage) || 0,
      year_built: year,
      last_sale_ym: sale ? sale.sale_ym : 0,
      last_sale_date: sale ? sale.sale_date : "",
      last_sale_price: sale ? sale.price : 0,
      auction_status: auction ? auction.status : "",
      lng: +((bounds[0] + bounds[2]) / 2).toFixed(6),
      lat: +((bounds[1] + bounds[3]) / 2).toFixed(6),
    },
  };
}

module.exports = {
  boundsOf,
  buildAuctionStatusMap,
  buildLatestSalesMap,
  classKey,
  compactFeature,
  loadFeatures,
  normalizePin,
  saleDateToYm,
};
