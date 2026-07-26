"use strict";

/*
 * Slippy-tile helpers shared by the R2 tile builder and the local dev server,
 * so both agree on which parcels land in which tile.
 *
 * The whole county is ~21 MB of GeoJSON. Serving it in one response meant
 * every visitor downloaded all 56k parcels before the map was usable; cutting
 * it into tiles lets the client fetch only what the viewport covers.
 */

/** Zoom level the parcel tiles are cut at. */
const TILE_ZOOM = 14;

function lonToTileX(lon, z) {
  return Math.floor(((lon + 180) / 360) * 2 ** z);
}

function latToTileY(lat, z) {
  const rad = (lat * Math.PI) / 180;
  const y = (1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2;
  return Math.floor(y * 2 ** z);
}

function featureBounds(geometry) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const visit = (coords) => {
    if (typeof coords[0] === "number") {
      const [x, y] = coords;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      return;
    }
    for (const c of coords) visit(c);
  };

  if (!geometry?.coordinates) return null;
  visit(geometry.coordinates);
  if (!Number.isFinite(minX) || !Number.isFinite(minY)) return null;
  return { minX, minY, maxX, maxY };
}

/**
 * Every tile key a feature touches. A parcel straddling a tile edge is written
 * into both tiles; the client de-duplicates by parcel id.
 */
function tileKeysForFeature(feature, z = TILE_ZOOM) {
  const bounds = featureBounds(feature?.geometry);
  if (!bounds) return [];

  const x0 = lonToTileX(bounds.minX, z);
  const x1 = lonToTileX(bounds.maxX, z);
  // Tile Y grows southward, so the northern edge produces the smaller index.
  const y0 = latToTileY(bounds.maxY, z);
  const y1 = latToTileY(bounds.minY, z);

  const keys = [];
  for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++) {
    for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y++) {
      keys.push(`${z}/${x}/${y}`);
    }
  }
  return keys;
}

function centroidOf(feature, decimals = 5) {
  const bounds = featureBounds(feature?.geometry);
  if (!bounds) return null;
  const f = 10 ** decimals;
  return [
    Math.round(((bounds.minY + bounds.maxY) / 2) * f) / f,
    Math.round(((bounds.minX + bounds.maxX) / 2) * f) / f,
  ];
}

/** Group features into `{ "z/x/y": [feature, …] }`. */
function groupIntoTiles(features, z = TILE_ZOOM) {
  const tiles = new Map();
  for (const feature of features) {
    for (const key of tileKeysForFeature(feature, z)) {
      const bucket = tiles.get(key);
      if (bucket) bucket.push(feature);
      else tiles.set(key, [feature]);
    }
  }
  return tiles;
}

/*
 * Every Grand Traverse parcel id starts with the same county prefix; hoisting
 * it out of 55k rows is worth about 165 KB before compression.
 */
const ID_PREFIX = "28-";
/* ~11 m, which is plenty to centre the map on a parcel. */
const INDEX_COORD_DECIMALS = 4;

/**
 * Compact search rows: [parcel_id, address, lat, lng]. Arrays rather than
 * objects because this file is fetched by the client and the key names would
 * otherwise be repeated 56k times.
 */
function buildSearchIndex(features, { id, address } = {}) {
  const getId = id ?? ((p) => p?.parcel_id ?? p?.PIN ?? "");
  const getAddress = address ?? ((p) => p?.address ?? p?.propstreetcombined ?? "");

  const rows = [];
  const seen = new Set();
  for (const feature of features) {
    const props = feature?.properties ?? {};
    const parcelId = String(getId(props) ?? "").trim();
    const label = String(getAddress(props) ?? "").trim();
    if (!parcelId || seen.has(parcelId)) continue;
    const centre = centroidOf(feature, INDEX_COORD_DECIMALS);
    if (!centre) continue;
    seen.add(parcelId);
    rows.push([
      parcelId.startsWith(ID_PREFIX) ? parcelId.slice(ID_PREFIX.length) : parcelId,
      label,
      centre[0],
      centre[1],
    ]);
  }
  return { zoom: TILE_ZOOM, idPrefix: ID_PREFIX, parcels: rows };
}

module.exports = {
  TILE_ZOOM,
  lonToTileX,
  latToTileY,
  featureBounds,
  tileKeysForFeature,
  centroidOf,
  groupIntoTiles,
  buildSearchIndex,
};
