const fs = require("fs");
const path = require("path");
const { arcgisPages } = require("./lib/arcgis");
require("dotenv").config();

// County GIS terms confirmed 2026-07-24 (see DATA-SOURCES.md); layer
// requires /query appended to the MapServer/0 layer root.
const DEFAULT_PARCELS_URL = "https://gis.gtcountymi.gov/arcgis/rest/services/Public_Services/Tax_Parcel_Public/MapServer/0/query";
// City of Traverse City parcel layer (same service as Sales table; provides
// resb_yearbuilt and cib_yearbuilt which are blank in the county layer).
const DEFAULT_CITY_PARCELS_URL = "https://tcgis.traversecitymi.gov/arcgis/rest/services/Property/CityParcelViewer/MapServer/0/query";
const sourceUrl = process.env.ARCGIS_PARCELS_URL || DEFAULT_PARCELS_URL;
const citySourceUrl = process.env.ARCGIS_CITY_PARCELS_URL !== undefined ? process.env.ARCGIS_CITY_PARCELS_URL : DEFAULT_CITY_PARCELS_URL;
const outputPath = path.resolve(process.env.PARCELS_SYNC_OUT || "data/parcels-sync.geojson");
const pageSize = Number(process.env.ARCGIS_PAGE_SIZE) || 1000;

const MIN_YEAR_BUILT = 1850;
const MAX_YEAR_BUILT = new Date().getUTCFullYear() + 1;

function slugify(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 80);
}

function canonicalParcelId(attributes = {}) {
  const raw = attributes.pnum || attributes.PNUM || attributes.PIN_Full || attributes.parcel_id || attributes.PARCEL_ID || attributes.PARCELNO || attributes.PIN || "";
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

function validYearBuilt(value) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < MIN_YEAR_BUILT || n > MAX_YEAR_BUILT) return null;
  return n;
}

function extractYearBuilt(a = {}) {
  return validYearBuilt(a.RESYRBLT) ?? validYearBuilt(a.resb_yearbuilt) ?? validYearBuilt(a.cib_yearbuilt) ?? validYearBuilt(a.year_built) ?? null;
}

// Field names verified 2026-07-24 against the live Tax_Parcel_Public/MapServer/0
// service (see DATA-SOURCES.md); enriched with City of Traverse City year_built
// values when county RESYRBLT is empty.
function normalize(feature, yearBuiltByPin = null) {
  const a = feature.attributes || {};
  const parcelId = canonicalParcelId(a);
  const address = cleanValue(a.SITEADDRESS ?? a.propstreetcombined ?? a.SITE_ADDRESS ?? a.address);
  const streetName = streetFromAddress(address);
  const platName = cleanValue(a.CNVYNAME ?? a.platname ?? a.PLAT_NAME ?? a.subdivision);
  const yearBuilt = extractYearBuilt(a) ?? (yearBuiltByPin?.get(parcelId) ?? null);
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
      // Map-rendering-only fields (not stored in D1, only in the PMTiles export).
      classdesc: cleanValue(a.CLASSDSCRP),
      year_built: yearBuilt,
    },
  };
}

async function fetchCityYearBuilt(url = citySourceUrl) {
  const map = new Map();
  if (!url || url.toLowerCase() === "none") return map;
  try {
    for await (const page of arcgisPages(url, {
      pageSize: 2000,
      where: `resb_yearbuilt >= ${MIN_YEAR_BUILT} OR cib_yearbuilt >= ${MIN_YEAR_BUILT}`,
      outFields: "pnum,PIN_Full,resb_yearbuilt,cib_yearbuilt",
      returnGeometry: false,
    })) {
      for (const feature of page.features) {
        const a = feature.attributes || {};
        const id = canonicalParcelId(a);
        const yr = extractYearBuilt(a);
        if (id && yr) map.set(id, yr);
      }
    }
    console.log(`[parcels] loaded ${map.size} Traverse City year_built records`);
  } catch (error) {
    console.warn(`[parcels] Traverse City year_built enrichment failed, continuing without it: ${error.message}`);
  }
  return map;
}

async function main() {
  if (!sourceUrl) {
    console.warn("[parcels] ARCGIS_PARCELS_URL is not set; skipping parcel sync. Verify DATA-SOURCES.md terms before enabling.");
    return;
  }
  const yearBuiltByPin = await fetchCityYearBuilt();
  const features = [];
  let enriched = 0;
  for await (const page of arcgisPages(sourceUrl, { pageSize, returnGeometry: true, outFields: "*", outSR: 4326 })) {
    console.log(`[parcels] ${page.url} -> ${page.features.length}`);
    for (const feature of page.features) {
      const normalized = normalize(feature, yearBuiltByPin);
      if (normalized.properties.year_built) enriched += 1;
      features.push(normalized);
    }
  }
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, JSON.stringify({ type: "FeatureCollection", features }, null, 2));
  console.log(`[parcels] wrote ${features.length} features (${enriched} with year_built) to ${outputPath}`);
}

if (require.main === module) main().catch((error) => { console.error(error); process.exit(1); });

module.exports = {
  canonicalParcelId,
  esriGeometryToGeoJSON,
  extractYearBuilt,
  fetchCityYearBuilt,
  normalize,
  parcelSlug,
  slugify,
  streetFromAddress,
  validYearBuilt,
};
