const VALID_VIEWS = ["parcels", "land-use", "assessed-value", "year-built", "recent-sales", "auctions"];

export function normalizePin(value) {
  const d = String(value ?? "").replace(/^PIN\s*/i, "").replace(/\D/g, "");
  if (!d) return "";
  const x = d.startsWith("28") ? d : `28${d}`;
  return x.length === 12
    ? `${x.slice(0, 2)}-${x.slice(2, 4)}-${x.slice(4, 7)}-${x.slice(7, 10)}-${x.slice(10)}`
    : String(value).trim().toUpperCase();
}

export function normalizeClass(v) {
  const s = String(v ?? "").toLowerCase();
  if (/residen|^4\d\d/.test(s)) return "residential";
  if (/commerc|^2\d\d/.test(s)) return "commercial";
  if (/industr|^3\d\d/.test(s)) return "industrial";
  if (/agric|^1\d\d/.test(s)) return "agricultural";
  if (/exempt|^7\d\d/.test(s)) return "exempt";
  return "other";
}

export function normalizeText(v) {
  return String(v ?? "").toLowerCase().replace(/[^a-z0-9]/g, " ").replace(/\s+/g, " ").trim();
}

export function rankSearch(rows, query, limit = 8) {
  const q = normalizeText(query);
  const pin = normalizePin(query);
  if (!q) return [];
  return rows
    .filter((r) => r && ((r.address != null && String(r.address).trim()) || (r.pin != null && String(r.pin).trim())))
    .map((r) => {
      const a = normalizeText(r.address);
      const p = normalizePin(r.pin);
      const score = a === q || p === pin ? 0 : a.startsWith(q) || p.startsWith(pin) ? 1 : a.includes(q) || p.includes(pin) ? 2 : 99;
      return { r, score };
    })
    .filter((x) => x.score < 99)
    .sort((a, b) => a.score - b.score || String(a.r.address || "").localeCompare(String(b.r.address || "")))
    .slice(0, limit)
    .map((x) => x.r);
}

export function readUrl(url = location.href) {
  const p = new URL(url).searchParams;
  return {
    parcel: normalizePin(p.get("parcel")),
    view: VALID_VIEWS.includes(p.get("view")) ? p.get("view") : "parcels",
  };
}

export function writeUrl(state, url = location.href) {
  const u = new URL(url);
  for (const k of ["parcel", "view", "recent"]) u.searchParams.delete(k);
  if (state.parcel) u.searchParams.set("parcel", state.parcel);
  if (state.view && state.view !== "parcels") u.searchParams.set("view", state.view);
  return u;
}

export function valueBand(v, q) {
  return q.findIndex((x, i) => i < q.length - 1 && v >= x && v < q[i + 1]);
}

export function saleTime(row) {
  const raw = row?.saledate ?? row?.sale_date ?? row?.DateOfSale;
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  const time = Date.parse(String(raw ?? "").trim());
  return Number.isFinite(time) ? time : -Infinity;
}

export function sortSalesNewest(records) {
  return [...records].sort((a, b) => saleTime(b) - saleTime(a));
}

export function monthsAgoYm(months, now = new Date()) {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - months, 1));
  return d.getUTCFullYear() * 100 + (d.getUTCMonth() + 1);
}

export function dedupeFeaturesByPin(features = []) {
  const seen = new Set();
  const out = [];
  for (const f of features) {
    const pin = f?.properties?.pin || f?.id;
    if (!pin || seen.has(pin)) continue;
    seen.add(pin);
    out.push(f);
  }
  return out.sort((a, b) =>
    String(a.properties?.address || a.properties?.pin || "").localeCompare(
      String(b.properties?.address || b.properties?.pin || ""),
      undefined,
      { numeric: true }
    )
  );
}
