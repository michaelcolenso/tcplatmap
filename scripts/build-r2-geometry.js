const fs = require("fs");
const path = require("path");

const PARCELS_PATH = path.resolve(process.env.PARCELS_SYNC_OUT || "data/parcels-sync.geojson");
const OUTPUT_PATH = path.resolve(process.env.R2_GEOMETRY_OUT || "data/seed/county-simplified.geojson");

// ~3m at this latitude — enough to keep parcel outlines recognizable on an
// overview map while dropping near-collinear vertices.
const SIMPLIFY_TOLERANCE_DEG = 0.00003;
// ~1.1m precision; plenty for a simplified overview map, cuts coordinate
// string length roughly in half versus raw ArcGIS float precision.
const COORD_DECIMALS = 5;

function round(n) {
  return Math.round(n * 10 ** COORD_DECIMALS) / 10 ** COORD_DECIMALS;
}

function sqDistToSegment(p, a, b) {
  let [x, y] = a;
  const dx = b[0] - x;
  const dy = b[1] - y;
  if (dx !== 0 || dy !== 0) {
    const t = ((p[0] - x) * dx + (p[1] - y) * dy) / (dx * dx + dy * dy);
    if (t > 1) {
      x = b[0];
      y = b[1];
    } else if (t > 0) {
      x += dx * t;
      y += dy * t;
    }
  }
  const ddx = p[0] - x;
  const ddy = p[1] - y;
  return ddx * ddx + ddy * ddy;
}

// Ramer-Douglas-Peucker, operating on a single ring's points.
function simplifyRing(points, toleranceDeg) {
  if (points.length <= 4) return points;
  const sqTolerance = toleranceDeg * toleranceDeg;

  function simplifySection(pts, first, last, out) {
    let maxSqDist = sqTolerance;
    let index = -1;
    for (let i = first + 1; i < last; i++) {
      const sqDist = sqDistToSegment(pts[i], pts[first], pts[last]);
      if (sqDist > maxSqDist) {
        index = i;
        maxSqDist = sqDist;
      }
    }
    if (index !== -1) {
      if (index - first > 1) simplifySection(pts, first, index, out);
      out.push(pts[index]);
      if (last - index > 1) simplifySection(pts, index, last, out);
    }
  }

  const out = [points[0]];
  simplifySection(points, 0, points.length - 1, out);
  out.push(points[points.length - 1]);
  return out.length >= 4 ? out : points;
}

function simplifyGeometry(geometry) {
  if (!geometry) return null;
  if (geometry.type === "Polygon") {
    const rings = geometry.coordinates
      .map((ring) => simplifyRing(ring, SIMPLIFY_TOLERANCE_DEG).map(([x, y]) => [round(x), round(y)]))
      .filter((ring) => ring.length >= 4);
    if (!rings.length) return null;
    return { type: "Polygon", coordinates: rings };
  }
  if (geometry.type === "MultiPolygon") {
    const polys = geometry.coordinates
      .map((poly) => poly.map((ring) => simplifyRing(ring, SIMPLIFY_TOLERANCE_DEG).map(([x, y]) => [round(x), round(y)])).filter((ring) => ring.length >= 4))
      .filter((poly) => poly.length);
    if (!polys.length) return null;
    return { type: "MultiPolygon", coordinates: polys };
  }
  return geometry;
}

function main() {
  const { features } = JSON.parse(fs.readFileSync(PARCELS_PATH, "utf8"));
  const out = [];
  for (const f of features) {
    const geometry = simplifyGeometry(f.geometry);
    const p = f.properties;
    if (!geometry || !p?.parcel_id) continue;
    out.push({
      type: "Feature",
      geometry,
      // Deliberately excludes owner_name: this file is served whole via
      // /api/geojson and cached/downloadable in bulk, unlike the
      // one-parcel-at-a-time /parcel/:slug page, so it must not bypass the
      // suppress_owner / OWNER_NAMES_ENABLED gate on owner names.
      properties: {
        parcel_id: p.parcel_id,
        address: p.address,
        assessed_value: p.assessed_value,
        acreage: p.acreage,
        classdesc: p.classdesc,
        year_built: p.year_built,
      },
    });
  }
  fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
  const body = JSON.stringify({ type: "FeatureCollection", features: out });
  fs.writeFileSync(OUTPUT_PATH, body);
  console.log(`[r2-geometry] wrote ${out.length} simplified features to ${OUTPUT_PATH} (${(body.length / 1024 / 1024).toFixed(1)} MB)`);
}

main();
