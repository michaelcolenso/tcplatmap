const fs = require("fs");
const path = require("path");
const { arcgisPages } = require("./lib/arcgis");
require("dotenv").config();

// County GIS terms confirmed 2026-07-24 (see DATA-SOURCES.md); layer
// requires /query appended to the MapServer/0 layer root.
const DEFAULT_PARCELS_URL = "https://gis.gtcountymi.gov/arcgis/rest/services/Public_Services/Tax_Parcel_Public/MapServer/0/query";
const sourceUrl = process.env.ARCGIS_PARCELS_URL || DEFAULT_PARCELS_URL;
const outputPath = path.resolve(process.env.PARCELS_SYNC_OUT || "data/parcels-sync.geojson");
const pageSize = Number(process.env.ARCGIS_PAGE_SIZE) || 1000;

function slugify(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 80);
}

function canonicalParcelId(attributes = {}) {
  const raw = attributes.pnum || attributes.PNUM || attributes.parcel_id || attributes.PARCEL_ID || attributes.PARCELNO || attributes.PIN || "";
  const id = String(raw).trim();
  if (!id) return "";
  return id.startsWith("28-") ? id : `28-${id}`;
}

function parcelSlug(parcelId, address) {
  const suffix = slugify(address || "property") || "property";
  return `${String(parcelId).toLowerCase()}-${suffix}`;
}

function streetFromAddress(address) {
  const text = String(address || "").trim();
  const withoutHouseNumber = text.replace(/^\d+[A-Za-z]?(?:-\d+)?\s+/, "");
  const withoutNamedUnit = withoutHouseNumber
    .replace(/\b(?:apt|apartment|unit|ste|suite|lot|bldg|building|spc|space|trlr|trailer|#)\b.*$/i, "")
    .replace(/\s+#\S+.*$/, "")
    .trim();
  // Strip trailing unit codes after a street suffix/direction (e.g. "US 31 NORTH 21-04", "SIMSBURY ST 9", "FRONT ST B")
  const withoutTrailingUnit = withoutNamedUnit
    .replace(
      /\b(st|street|rd|road|ave|avenue|dr|drive|ln|lane|ct|court|cir|circle|way|pl|place|trl|trail|blvd|boulevard|pkwy|parkway|hwy|highway|ter|terrace|loop|pass|path|north|south|east|west|n|s|e|w)\s+(?:\d[\w-]*|[a-z])$/i,
      "$1"
    )
    .trim();
  return withoutTrailingUnit || null;
}

function esriGeometryToGeoJSON(geometry) {
  if (!geometry || typeof geometry !== "object") return null;
  if (geometry.type && (geometry.coordinates || geometry.geometries)) return geometry;
  if (Array.isArray(geometry.rings)) return { type: "Polygon", coordinates: geometry.rings };
  if (Array.isArray(geometry.paths)) return { type: "MultiLineString", coordinates: geometry.paths };
  if (Number.isFinite(geometry.x) && Number.isFinite(geometry.y)) return { type: "Point", coordinates: [geometry.x, geometry.y] };
  return null;
}

function ownerName(a) {
  const first = cleanValue(a.OWNERNME1 ?? a.ownername1 ?? a.OWNER);
  const second = cleanValue(a.OWNERNME2 ?? a.ownername2);
  return [first, second].filter(Boolean).join(" & ") || null;
}

function cleanValue(value) {
  if (value == null) return null;
  const text = String(value).trim();
  return text ? text : null;
}

// Field names verified 2026-07-24 against the live Tax_Parcel_Public/MapServer/0
// service (see DATA-SOURCES.md); the county's fieldAliases differ from what
// earlier field-name guesses in this function expected.
function normalize(feature) {
  const a = feature.attributes || {};
  const parcelId = canonicalParcelId(a);
  const address = cleanValue(a.SITEADDRESS ?? a.propstreetcombined ?? a.SITE_ADDRESS ?? a.address);
  const streetName = streetFromAddress(address);
  const platName = cleanValue(a.CNVYNAME ?? a.platname ?? a.PLAT_NAME ?? a.subdivision);
  return {
    type: "Feature",
    geometry: esriGeometryToGeoJSON(feature.geometry),
    properties: {
      parcel_id: parcelId,
      slug: parcelSlug(parcelId, address),
      address,
      acreage: Number(a.ASSACRES ?? a.land_netAcres ?? a.ACRES ?? a.acreage ?? 0) || null,
      assessed_value: Number(a.CNTASSDVAL ?? a.adjass_3 ?? a.ASSESSED ?? a.assessed_value ?? 0) || null,
      owner_name: ownerName(a),
      suppress_owner: true,
      street_name: streetName,
      street_slug: streetName ? slugify(streetName) : null,
      plat_name: platName,
      plat_slug: platName ? slugify(platName) : null,
      tier: 0,
      // Map-rendering-only fields (not stored in D1, only in the R2 geometry
      // export): classdesc drives marker color, year_built only exists for
      // residential parcels in this source (no separate commercial field).
      classdesc: cleanValue(a.CLASSDSCRP),
      year_built: Number(a.RESYRBLT) || null,
    },
  };
}

async function main() {
  if (!sourceUrl) {
    console.warn("[parcels] ARCGIS_PARCELS_URL is not set; skipping parcel sync. Verify DATA-SOURCES.md terms before enabling.");
    return;
  }
  const features = [];
  for await (const page of arcgisPages(sourceUrl, { pageSize, returnGeometry: true, outFields: "*", outSR: 4326 })) {
    console.log(`[parcels] ${page.url} -> ${page.features.length}`);
    for (const feature of page.features) features.push(normalize(feature));
  }
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, JSON.stringify({ type: "FeatureCollection", features }, null, 2));
  console.log(`[parcels] wrote ${features.length} features to ${outputPath}`);
}

if (require.main === module) main().catch((error) => { console.error(error); process.exit(1); });

module.exports = { canonicalParcelId, esriGeometryToGeoJSON, normalize, parcelSlug, slugify, streetFromAddress };
