"use strict";

const fs = require("fs");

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

function boundsOf(geometry) {
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  function visit(c) {
    if (!Array.isArray(c)) return;
    if (typeof c[0] === "number") {
      b[0] = Math.min(b[0], c[0]); b[1] = Math.min(b[1], c[1]);
      b[2] = Math.max(b[2], c[0]); b[3] = Math.max(b[3], c[1]);
    } else c.forEach(visit);
  }
  visit(geometry?.coordinates);
  return Number.isFinite(b[0]) ? b : null;
}

function loadFeatures(input) {
  const json = JSON.parse(fs.readFileSync(input, "utf8"));
  if (!Array.isArray(json.features)) throw new Error("Parcel source must be a FeatureCollection");
  return json.features;
}

function compactFeature(feature) {
  const p = feature.properties || {};
  const id = normalizePin(p.pnum || p.parcel_id || p.PIN);
  const bounds = boundsOf(feature.geometry);
  if (!id || !bounds) return null;
  const year = Number(p.resb_yearbuilt || p.cib_yearbuilt || p.year_built) || null;
  return {
    type: "Feature",
    id,
    geometry: feature.geometry,
    properties: {
      id, pin: id, address: String(p.propstreetcombined || p.address || "").trim(),
      class: classKey(p.classdesc || p.propclass), classdesc: String(p.classdesc || "").trim(),
      assessed: Number(p.adjass_3 ?? p.assessed_value) || 0,
      acreage: Number(p.land_netAcres ?? p.acreage) || 0,
      year_built: year,
      lng: +((bounds[0] + bounds[2]) / 2).toFixed(6),
      lat: +((bounds[1] + bounds[3]) / 2).toFixed(6),
    },
  };
}

module.exports = { normalizePin, classKey, boundsOf, loadFeatures, compactFeature };
