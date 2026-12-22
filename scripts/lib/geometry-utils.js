"use strict";

function boundsOf(geometry) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  function visit(coords) {
    if (!Array.isArray(coords)) return;
    if (typeof coords[0] === "number" && typeof coords[1] === "number") {
      if (coords[0] < minX) minX = coords[0];
      if (coords[0] > maxX) maxX = coords[0];
      if (coords[1] < minY) minY = coords[1];
      if (coords[1] > maxY) maxY = coords[1];
      return;
    }
    for (const c of coords) visit(c);
  }
  visit(geometry?.coordinates);
  return Number.isFinite(minX) ? [minX, minY, maxX, maxY] : null;
}

function centroidOf(geometry) {
  const b = boundsOf(geometry);
  if (!b) return null;
  return {
    lng: +((b[0] + b[2]) / 2).toFixed(6),
    lat: +((b[1] + b[3]) / 2).toFixed(6),
    bounds: b,
  };
}

function sqDistToSeg(p, a, b) {
  let x = a[0];
  let y = a[1];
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
  const ex = p[0] - x;
  const ey = p[1] - y;
  return ex * ex + ey * ey;
}

function simplifyPoints(pts, tolSq) {
  if (pts.length <= 4) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = 1;
  keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [first, last] = stack.pop();
    let maxDist = tolSq;
    let index = -1;
    for (let i = first + 1; i < last; i++) {
      const d = sqDistToSeg(pts[i], pts[first], pts[last]);
      if (d > maxDist) {
        maxDist = d;
        index = i;
      }
    }
    if (index !== -1) {
      keep[index] = 1;
      if (index - first > 1) stack.push([first, index]);
      if (last - index > 1) stack.push([index, last]);
    }
  }
  const out = [];
  for (let i = 0; i < pts.length; i++) if (keep[i]) out.push(pts[i]);
  return out.length >= 4 ? out : pts;
}

function exteriorRings(geometry) {
  if (!geometry) return [];
  if (geometry.type === "Polygon" && Array.isArray(geometry.coordinates?.[0])) {
    return [geometry.coordinates[0]];
  }
  if (geometry.type === "MultiPolygon" && Array.isArray(geometry.coordinates)) {
    return geometry.coordinates.map((poly) => poly?.[0]).filter((r) => Array.isArray(r) && r.length >= 3);
  }
  return [];
}

/**
 * Converts a GeoJSON Polygon/MultiPolygon into a compact SVG <path d="...">
 * normalized to a 240x160 viewBox with aspect ratio preserved (cos(lat) scaling).
 * Returns null for non-polygon or degenerate geometries.
 */
function geometryToSvgPath(geometry, { width = 240, height = 160, padding = 16 } = {}) {
  const rings = exteriorRings(geometry);
  if (!rings.length) return null;
  const bounds = boundsOf(geometry);
  if (!bounds) return null;

  const [minX, minY, maxX, maxY] = bounds;
  const midLat = (minY + maxY) / 2;
  const cosLat = Math.cos((midLat * Math.PI) / 180) || 1;
  const spanX = (maxX - minX) * cosLat;
  const spanY = maxY - minY;
  if (spanX <= 0 && spanY <= 0) return null;

  const innerW = width - padding * 2;
  const innerH = height - padding * 2;
  const scale = Math.min(spanX > 0 ? innerW / spanX : Infinity, spanY > 0 ? innerH / spanY : Infinity);
  if (!Number.isFinite(scale) || scale <= 0) return null;

  const drawW = spanX * scale;
  const drawH = spanY * scale;
  const offX = (width - drawW) / 2;
  const offY = (height - drawH) / 2;

  const parts = [];
  for (const ring of rings) {
    const projected = ring.map(([x, y]) => [
      offX + (x - minX) * cosLat * scale,
      offY + (maxY - y) * scale,
    ]);
    // 1.5px simplification keeps outlines crisp while staying tiny (~30-80 bytes).
    const simplified = simplifyPoints(projected, 2.25);
    const rounded = [];
    for (const [px, py] of simplified) {
      const rx = Math.round(px);
      const ry = Math.round(py);
      const prev = rounded[rounded.length - 1];
      if (!prev || prev[0] !== rx || prev[1] !== ry) rounded.push([rx, ry]);
    }
    if (rounded.length > 1 && rounded[0][0] === rounded[rounded.length - 1][0] && rounded[0][1] === rounded[rounded.length - 1][1]) {
      rounded.pop();
    }
    if (rounded.length < 3) continue;
    const cmd = rounded.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x} ${y}`).join("");
    parts.push(`${cmd}Z`);
  }
  return parts.length ? parts.join("") : null;
}

function bboxDistanceSq(a, b) {
  const dx = a[2] < b[0] ? b[0] - a[2] : b[2] < a[0] ? a[0] - b[2] : 0;
  const dy = a[3] < b[1] ? b[1] - a[3] : b[3] < a[1] ? a[1] - b[3] : 0;
  return dx * dx + dy * dy;
}

/**
 * Spatial-grid adjacency computation over normalized parcel features.
 * Returns [{ parcel_id, neighbor_parcel_id, relation }] capped at maxNeighbors
 * per addressed parcel. Fast O(N) over 56k+ parcels with zero native deps.
 */
function computeParcelNeighbors(features, { maxNeighbors = 6, toleranceDeg = 0.00022, cellSizeDeg = 0.002 } = {}) {
  const items = [];
  const grid = new Map();

  for (const f of features) {
    const p = f?.properties;
    if (!p?.parcel_id || !f?.geometry) continue;
    const info = centroidOf(f.geometry);
    if (!info) continue;
    const item = {
      id: String(p.parcel_id).trim(),
      address: String(p.address || "").trim(),
      bounds: info.bounds,
      lng: info.lng,
      lat: info.lat,
    };
    const idx = items.length;
    items.push(item);

    // Index addressed parcels as neighbor targets.
    if (!item.address) continue;
    const x0 = Math.floor((item.bounds[0] - toleranceDeg) / cellSizeDeg);
    const x1 = Math.floor((item.bounds[2] + toleranceDeg) / cellSizeDeg);
    const y0 = Math.floor((item.bounds[1] - toleranceDeg) / cellSizeDeg);
    const y1 = Math.floor((item.bounds[3] + toleranceDeg) / cellSizeDeg);
    // Guard against huge multi-mile outlier parcels blowing up grid cells.
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > 64) continue;
    for (let gx = x0; gx <= x1; gx++) {
      for (let gy = y0; gy <= y1; gy++) {
        const key = `${gx},${gy}`;
        let bucket = grid.get(key);
        if (!bucket) {
          bucket = [];
          grid.set(key, bucket);
        }
        bucket.push(idx);
      }
    }
  }

  const tolSq = toleranceDeg * toleranceDeg;
  const edges = [];

  for (let i = 0; i < items.length; i++) {
    const a = items[i];
    if (!a.address) continue;
    const x0 = Math.floor((a.bounds[0] - toleranceDeg) / cellSizeDeg);
    const x1 = Math.floor((a.bounds[2] + toleranceDeg) / cellSizeDeg);
    const y0 = Math.floor((a.bounds[1] - toleranceDeg) / cellSizeDeg);
    const y1 = Math.floor((a.bounds[3] + toleranceDeg) / cellSizeDeg);
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > 64) continue;

    const seen = new Set([i]);
    const candidates = [];
    for (let gx = x0; gx <= x1; gx++) {
      for (let gy = y0; gy <= y1; gy++) {
        const bucket = grid.get(`${gx},${gy}`);
        if (!bucket) continue;
        for (const j of bucket) {
          if (seen.has(j)) continue;
          seen.add(j);
          const b = items[j];
          if (b.id === a.id) continue;
          const bDistSq = bboxDistanceSq(a.bounds, b.bounds);
          if (bDistSq > tolSq) continue;
          const cDistSq = (a.lng - b.lng) ** 2 + (a.lat - b.lat) ** 2;
          // Skip exact co-located condo stack siblings when looking for spatial neighbors
          // so condo units link to surrounding parcels instead of 6 units at the same point.
          const sameFootprint = cDistSq < 1e-11;
          candidates.push({ id: b.id, bDistSq, cDistSq, sameFootprint });
        }
      }
    }

    if (!candidates.length) continue;
    candidates.sort((u, v) =>
      Number(u.sameFootprint) - Number(v.sameFootprint) ||
      u.bDistSq - v.bDistSq ||
      u.cDistSq - v.cDistSq ||
      u.id.localeCompare(v.id)
    );
    const picked = candidates.slice(0, maxNeighbors);
    for (const c of picked) {
      edges.push({
        parcel_id: a.id,
        neighbor_parcel_id: c.id,
        relation: c.bDistSq === 0 ? "adjacent" : "nearby",
      });
    }
  }

  return edges;
}

module.exports = {
  bboxDistanceSq,
  boundsOf,
  centroidOf,
  computeParcelNeighbors,
  geometryToSvgPath,
};
