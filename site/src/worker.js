import { Hono } from "hono";

const DEFAULT_SITE_URL = "https://buildingtc.com";
const SITEMAP_PAGE_SIZE = 10000;
const app = new Hono();

const CSP_HEADER = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://tiles.openfreemap.org",
  "connect-src 'self' https://tiles.openfreemap.org",
  "font-src 'self' data: https://tiles.openfreemap.org",
  "worker-src 'self' blob:",
  "child-src 'self' blob:",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

function siteUrl(env) {
  return String(env?.SITE_URL || DEFAULT_SITE_URL).replace(/\/+$/, "");
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function escapeXml(value) {
  return escapeHtml(value).replaceAll("&#039;", "&apos;");
}

function safeJsonLd(data) {
  return JSON.stringify(data).replaceAll("<", "\\u003c");
}

function safeUrl(value) {
  try {
    const parsed = new URL(String(value ?? ""));
    if (parsed.protocol === "https:" || parsed.protocol === "http:") return parsed.toString();
  } catch {}
  return null;
}

export function normalizePin(value) {
  const digits = String(value ?? "").replace(/^PIN\s*/i, "").replace(/\D/g, "");
  if (!digits) return null;
  const county = digits.startsWith("28") ? digits : `28${digits}`;
  if (county.length === 12) {
    return `${county.slice(0, 2)}-${county.slice(2, 4)}-${county.slice(4, 7)}-${county.slice(7, 10)}-${county.slice(10)}`;
  }
  const trimmed = String(value ?? "").trim().toUpperCase();
  return trimmed || null;
}

function parcelPath(parcel) {
  return `/parcel/${encodeURIComponent(parcel.slug || parcel.parcel_id)}`;
}

function indexableWhere() {
  return `address IS NOT NULL AND address != '' AND geometry_ref IS NOT NULL AND geometry_ref != '' AND (tier = 1 OR EXISTS (SELECT 1 FROM sales WHERE sales.parcel_id = parcels.parcel_id) OR EXISTS (SELECT 1 FROM auctions WHERE auctions.parcel_id = parcels.parcel_id))`;
}

function htmlPage(title, body, { description = "", canonical = "", extraHead = "", activeNav = "" } = {}) {
  const metaDesc = description ? `<meta name="description" content="${escapeHtml(description)}">` : "";
  const canonicalTag = canonical ? `<link rel="canonical" href="${escapeHtml(canonical)}">` : "";
  const ogTags = `<meta property="og:title" content="${escapeHtml(title)}">${description ? `<meta property="og:description" content="${escapeHtml(description)}">` : ""}${canonical ? `<meta property="og:url" content="${escapeHtml(canonical)}">` : ""}<meta property="og:type" content="website">`;
  const nav = (href, label, key) => `<a${activeNav === key ? ' class="active"' : ""} href="${href}">${label}</a>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#17352f"><title>${escapeHtml(title)}</title>${metaDesc}${canonicalTag}${ogTags}<link rel="icon" href="/favicon.ico" sizes="any"><link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png"><link rel="apple-touch-icon" href="/apple-touch-icon.png">${extraHead}<style>:root{--ink:#17352f;--muted:#606d67;--paper:#fffdf8;--bg:#f4f2ec;--orange:#e56d3f;--line:#d9ddd5}*{box-sizing:border-box}body{font-family:"Avenir Next",Avenir,system-ui,sans-serif;margin:0;color:var(--ink);background:var(--bg);line-height:1.5}.mast{position:sticky;top:0;z-index:10;display:flex;align-items:center;justify-content:space-between;gap:16px;padding:14px 24px;background:#fffdfbf5;border-bottom:1px solid var(--line);backdrop-filter:blur(10px)}.brand{display:flex;align-items:center;gap:10px;color:var(--ink);text-decoration:none;font-weight:700;font-size:20px;letter-spacing:-.04em}.brand span{color:var(--orange)}.mast nav{display:flex;gap:20px}.mast nav a{color:var(--muted);text-decoration:none;font-size:14px;font-weight:600;padding-bottom:2px}.mast nav a:hover,.mast nav a.active{color:var(--ink);border-bottom:2px solid var(--orange)}.wrap{max-width:960px;margin:0 auto;padding:28px 20px 56px}a{color:#1d5f4e}.card{background:var(--paper);border:1px solid var(--line);border-radius:12px;padding:22px;margin:16px 0;box-shadow:0 8px 24px rgba(23,53,47,.06)}h1{margin:0 0 8px;font-size:clamp(26px,4vw,34px);line-height:1.15;letter-spacing:-.03em}h2{margin:0 0 12px;font-size:19px}table{border-collapse:collapse;width:100%;font-size:14px}th,td{border-bottom:1px solid #e6e8e2;text-align:left;padding:10px 8px;vertical-align:top}.table-wrap{overflow-x:auto}.muted{color:var(--muted)}.badge{display:inline-block;background:#fef1e4;color:#8a3d14;border-radius:999px;padding:3px 10px;font-size:12px;font-weight:600;text-transform:capitalize}.badge-done{background:#e9ece9;color:#4a5751}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:10px}.parcel-link{display:block;padding:10px 12px;border:1px solid var(--line);border-radius:8px;background:#fff;text-decoration:none;font-weight:600}.parcel-link:hover{border-color:var(--orange)}.cta{display:inline-block;margin-top:8px;padding:10px 16px;background:var(--ink);color:#fff;text-decoration:none;border-radius:8px;font-size:14px;font-weight:600}.cta:hover{background:#234e45}.facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px;margin:14px 0}.fact{padding:12px;border:1px solid #e6e8e2;border-radius:8px;background:#fff}.fact dt{font-size:11px;text-transform:uppercase;letter-spacing:.08em;color:var(--muted)}.fact dd{margin:4px 0 0;font-size:16px;font-weight:700}.alert-form{display:flex;flex-wrap:wrap;gap:10px;align-items:center}.alert-form input[type=email]{flex:1 1 240px;padding:10px 12px;border:1px solid #bfc9c0;border-radius:8px;font:inherit}.alert-form button{padding:10px 18px;border:0;border-radius:8px;background:var(--ink);color:#fff;font:inherit;font-weight:600;cursor:pointer}.hp{position:absolute;left:-9999px;width:1px;height:1px;opacity:0}</style></head><body><header class="mast"><a class="brand" href="/">building<span>TC</span></a><nav aria-label="Primary navigation">${nav("/", "Map", "map")}${nav("/auctions", "Auctions", "auctions")}${nav("/about-data", "About", "about")}</nav></header><main class="wrap">${body}</main></body></html>`;
}

function xml(c, body) {
  return c.body(body, 200, { "content-type": "application/xml; charset=utf-8", "cache-control": "public, s-maxage=86400" });
}

function sourceLabel(auction) {
  if (auction.case_no) return auction.case_no;
  try {
    const u = new URL(auction.source_url);
    const last = decodeURIComponent(u.pathname.split("/").filter(Boolean).pop() || "");
    if (last && !/^\d+$/.test(last)) return last.replace(/[-_]+/g, " ");
    return u.hostname.replace(/^www\./, "");
  } catch {
    return "Source";
  }
}

async function asset(c) {
  if (c.env?.ASSETS?.fetch) return c.env.ASSETS.fetch(c.req.raw);
  return c.text("Not found", 404);
}

// Canonical host redirect (www -> apex) + baseline security headers on all responses.
app.use("*", async (c, next) => {
  const url = new URL(c.req.url);
  if (url.hostname.toLowerCase() === "www.buildingtc.com") {
    return c.redirect(`${siteUrl(c.env)}${url.pathname}${url.search}`, 301);
  }
  await next();
  // Clone headers before mutating: Cloudflare ASSETS.fetch() returns immutable Headers.
  const headers = new Headers(c.res.headers);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("X-Frame-Options", "DENY");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set("Permissions-Policy", "geolocation=(), camera=(), microphone=()");
  const ct = headers.get("content-type") || "";
  if (ct.includes("text/html")) {
    headers.set("Content-Security-Policy", CSP_HEADER);
  }
  c.res = new Response(c.res.body, {
    status: c.res.status,
    statusText: c.res.statusText,
    headers,
  });
});

app.get("/index.html", (c) => c.redirect("/", 301));
app.get("/map-v2", (c) => c.redirect("/", 301));
app.get("/map-v2/", (c) => c.redirect("/", 301));

app.get("/health", (c) => c.json({ ok: true, site: "buildingtc.com" }));

app.get("/about-data", (c) => {
  const base = siteUrl(c.env);
  const body = `<h1>About buildingTC.com data</h1>
    <div class="card">
      <p>buildingTC.com aggregates public Grand Traverse County and City of Traverse City property records into an interactive parcel explorer and searchable property archive.</p>
      <h2>Sources &amp; update cadence</h2>
      <ul>
        <li><strong>County parcels &amp; assessments:</strong> Grand Traverse County Equalization/GIS public Tax Parcel layer, synced weekly and enriched with City of Traverse City building year-built records (city parcels, <code>28-51-*</code>).</li>
        <li><strong>Recorded property sales:</strong> City of Traverse City municipal GIS sales table (city parcels, <code>28-51-*</code>), synced daily.</li>
        <li><strong>Foreclosure &amp; tax auctions:</strong> Grand Traverse County Sheriff foreclosure summaries and Michigan public tax-foreclosure catalog listings, synced daily.</li>
      </ul>
      <h2>Privacy &amp; data corrections</h2>
      <p>Owner names are suppressed by default across parcel pages and bulk map data. Public records can contain errors or omissions; always verify important details directly with Grand Traverse County or the City of Traverse City.</p>
      <p class="muted">To request owner-name suppression or flag a data issue, email <a href="mailto:privacy@buildingtc.com">privacy@buildingtc.com</a>.</p>
    </div>`;
  return c.html(
    htmlPage("About data | buildingTC.com", body, {
      description: "Data sources, update cadence, and privacy posture for buildingTC.com Grand Traverse County property records.",
      canonical: `${base}/about-data`,
      activeNav: "about",
    }),
    200,
    { "cache-control": "public, s-maxage=86400" }
  );
});

app.get("/api/sales/:pin", async (c) => {
  const pnum = normalizePin(c.req.param("pin"));
  if (!pnum) return c.json({ error: "invalid_pin" }, 400);
  if (!c.env?.DB) return c.json({ pnum, records: [] }, 200, { "cache-control": "public, max-age=300, s-maxage=3600" });

  const legacy = await c.env.DB.prepare("SELECT sale_date, price, instrument, buyer, seller FROM sales WHERE parcel_id = ? ORDER BY sale_date DESC").bind(pnum).all();
  const records = (legacy.results ?? []).map((row) => ({
    pnum,
    DateOfSale: row.sale_date,
    saleprice: row.price,
    terms: row.instrument,
    grantee: row.buyer,
    grantor: row.seller,
  }));
  return c.json({ pnum, records }, 200, { "cache-control": "public, max-age=300, s-maxage=3600" });
});

app.on("HEAD", "/map-data/parcels.pmtiles", async (c) => {
  if (!c.env?.GEOMETRY) return c.json({ error: "r2_binding_unavailable" }, 503);
  const head = await c.env.GEOMETRY.head("parcels.pmtiles");
  if (!head) return c.json({ error: "pmtiles_not_loaded" }, 404);
  const headers = new Headers({
    "accept-ranges": "bytes",
    "cache-control": "public, max-age=86400, s-maxage=604800",
    "content-type": "application/octet-stream",
    "content-length": String(head.size),
    etag: head.httpEtag,
  });
  head.writeHttpMetadata?.(headers);
  return new Response(null, { status: 200, headers });
});

app.get("/map-data/parcels.pmtiles", async (c) => {
  if (!c.env?.GEOMETRY) return c.json({ error: "r2_binding_unavailable" }, 503);
  const object = await c.env.GEOMETRY.get("parcels.pmtiles", {
    // R2 accepts a Headers object (or a parsed R2Range), not the raw Range
    // header string. Passing the request headers also preserves suffix ranges.
    range: c.req.raw.headers,
  });
  if (!object) return c.json({ error: "pmtiles_not_loaded" }, 404);
  const headers = new Headers({
    "accept-ranges": "bytes",
    "cache-control": "public, max-age=86400, s-maxage=604800",
    "content-type": "application/octet-stream",
    etag: object.httpEtag,
  });
  object.writeHttpMetadata?.(headers);
  if (object.range) {
    let offset = 0;
    let length = object.size;
    if ("suffix" in object.range && object.range.suffix != null) {
      length = Math.min(object.size, Number(object.range.suffix));
      offset = Math.max(0, object.size - length);
    } else {
      offset = Number(object.range.offset ?? 0);
      length = Number(object.range.length ?? Math.max(0, object.size - offset));
    }
    if (length > 0 && offset < object.size) {
      const end = Math.min(object.size - 1, offset + length - 1);
      headers.set("content-range", `bytes ${offset}-${end}/${object.size}`);
      headers.set("content-length", String(end - offset + 1));
      return new Response(object.body, { status: 206, headers });
    }
  }
  if (Number.isFinite(object.size)) {
    headers.set("content-length", String(object.size));
  }
  return new Response(object.body, { headers });
});

app.get("/map-data/:name", async (c) => {
  const name = c.req.param("name");
  if (!["parcel-search.json", "map-stats.json"].includes(name)) return c.json({ error: "not_found" }, 404);
  if (!c.env?.GEOMETRY) return c.json({ error: "r2_binding_unavailable" }, 503);
  const object = await c.env.GEOMETRY.get(name);
  if (!object) return c.json({ error: "map_data_not_loaded" }, 404);
  return new Response(object.body, {
    headers: { "content-type": "application/json", "cache-control": "public, max-age=86400, s-maxage=604800" },
  });
});

app.post("/api/auction-alerts", async (c) => {
  const base = siteUrl(c.env);
  const origin = c.req.header("origin");
  if (origin) {
    try {
      const originHost = new URL(origin).hostname.toLowerCase();
      const siteHost = new URL(base).hostname.toLowerCase();
      const allowed = originHost === siteHost || originHost === `www.${siteHost}` || originHost === "localhost" || originHost === "127.0.0.1";
      if (!allowed) return c.text("Invalid origin", 403);
    } catch {
      return c.text("Invalid origin", 403);
    }
  }

  let form;
  try {
    form = await c.req.formData();
  } catch {
    return c.text("Invalid form submission", 400);
  }

  // Honeypot field for trivial form-bot submissions.
  if (String(form.get("company") || "").trim()) {
    return c.html(htmlPage("Auction alerts | buildingTC.com", `<div class="card"><h1>You're on the list.</h1><p><a href="/auctions">Back to auctions</a></p></div>`, { activeNav: "auctions" }));
  }

  const email = String(form.get("email") || "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    return c.text("Invalid email", 400);
  }
  if (!c.env?.DB) return c.text("D1 binding unavailable", 503);
  await c.env.DB.prepare("INSERT OR IGNORE INTO auction_alerts (email) VALUES (?)").bind(email).run();
  return c.html(
    htmlPage("Auction alerts | buildingTC.com", `<div class="card"><h1>You're on the list.</h1><p>We'll notify <strong>${escapeHtml(email)}</strong> when automated Grand Traverse County auction alerts launch.</p><p><a href="/auctions">← Back to auctions</a></p></div>`, {
      activeNav: "auctions",
    })
  );
});

app.get("/sitemap.xml", async (c) => {
  const base = siteUrl(c.env);
  const total = c.env?.DB ? await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM parcels WHERE ${indexableWhere()}`).first() : { n: 0 };
  const count = Number(total?.n || 0);
  const pages = Math.max(1, Math.ceil(count / SITEMAP_PAGE_SIZE));
  const entries = Array.from({ length: pages }, (_, i) => `<sitemap><loc>${escapeXml(base)}/sitemap-parcels-${i}.xml</loc></sitemap>`).join("");
  return xml(c, `<?xml version="1.0" encoding="UTF-8"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${entries}</sitemapindex>`);
});

// Hono requires full-segment regex syntax for partial-segment parameters like sitemap-parcels-0.xml.
app.get("/:file{sitemap-parcels-\\d+\\.xml}", async (c) => {
  const base = siteUrl(c.env);
  const match = /^sitemap-parcels-(\d+)\.xml$/.exec(c.req.param("file"));
  if (!match) return c.text("Not found", 404);
  const page = Math.max(0, Number(match[1]) || 0);
  const offset = page * SITEMAP_PAGE_SIZE;
  const rows = c.env?.DB
    ? await c.env.DB.prepare(`SELECT slug, updated_at FROM parcels WHERE ${indexableWhere()} ORDER BY parcel_id LIMIT ? OFFSET ?`).bind(SITEMAP_PAGE_SIZE, offset).all()
    : { results: [] };
  const urls = (rows.results ?? [])
    .map((row) => `<url><loc>${escapeXml(base)}/parcel/${escapeXml(encodeURIComponent(row.slug))}</loc>${row.updated_at ? `<lastmod>${escapeXml(String(row.updated_at).slice(0, 10))}</lastmod>` : ""}</url>`)
    .join("");
  return xml(c, `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>`);
});

app.get("/parcel/:slug", async (c) => {
  const base = siteUrl(c.env);
  const rawSlug = c.req.param("slug");
  let decoded;
  try {
    decoded = decodeURIComponent(rawSlug);
  } catch {
    return c.html(htmlPage("Invalid parcel URL | buildingTC.com", `<div class="card"><h1>Invalid parcel URL</h1><p><a href="/">Return to the map</a>.</p></div>`), 400);
  }
  const slugPrefix = decoded.split("-").slice(0, 5).join("-");
  const parcelId = normalizePin(slugPrefix) || slugPrefix;
  if (!c.env?.DB) return c.text("D1 binding unavailable", 503);

  const parcel = await c.env.DB.prepare("SELECT * FROM parcels WHERE parcel_id = ? OR slug = ?").bind(parcelId, rawSlug).first();
  if (!parcel) {
    return c.html(htmlPage("Parcel not found | buildingTC.com", `<div class="card"><h1>Parcel not found</h1><p>No Grand Traverse County parcel matched that link.</p><p><a href="/">Return to the map</a>.</p></div>`), 404);
  }

  if (parcel.slug && parcel.slug !== rawSlug) {
    return c.redirect(`${base}${parcelPath(parcel)}`, 301);
  }

  const [sales, auctions, neighbors, nearbySales] = await Promise.all([
    c.env.DB.prepare("SELECT sale_date, price, instrument, buyer, seller FROM sales WHERE parcel_id = ? ORDER BY sale_date DESC").bind(parcel.parcel_id).all(),
    c.env.DB.prepare("SELECT type, sale_date, min_bid, status, source_url, case_no FROM auctions WHERE parcel_id = ? ORDER BY sale_date DESC").bind(parcel.parcel_id).all(),
    c.env.DB.prepare("SELECT p.parcel_id, p.slug, p.address FROM parcel_neighbors n JOIN parcels p ON p.parcel_id = n.neighbor_parcel_id WHERE n.parcel_id = ? ORDER BY p.address LIMIT 12").bind(parcel.parcel_id).all(),
    c.env.DB.prepare("SELECT p.slug, p.address, s.sale_date, s.price FROM sales s JOIN parcels p ON p.parcel_id = s.parcel_id WHERE s.parcel_id != ? AND (p.street_slug = ? OR p.plat_slug = ?) AND s.price > 100 AND s.sale_date >= date('now', '-24 months') ORDER BY s.sale_date DESC LIMIT 8").bind(parcel.parcel_id, parcel.street_slug, parcel.plat_slug).all(),
  ]);

  const showOwner = c.env.OWNER_NAMES_ENABLED === "true" && !parcel.suppress_owner && parcel.owner_name;
  const indexable = Boolean((sales.results?.length || auctions.results?.length || parcel.tier === 1) && parcel.address && parcel.geometry_ref);
  const robots = indexable ? "index,follow" : "noindex,follow";
  const canonical = `${base}${parcelPath(parcel)}`;
  const displayName = parcel.address || parcel.parcel_id;

  const salesRows = (sales.results ?? [])
    .map((sale) => `<tr><td>${escapeHtml(sale.sale_date ?? "")}</td><td>${sale.price == null ? "" : `$${Number(sale.price).toLocaleString()}`}</td><td>${escapeHtml(sale.instrument ?? "")}</td><td>${escapeHtml(sale.buyer ?? "")}</td><td>${escapeHtml(sale.seller ?? "")}</td></tr>`)
    .join("") || `<tr><td colspan="5" class="muted">No recorded city sales loaded for this parcel.</td></tr>`;

  const neighborList = neighbors.results ?? [];
  const neighborSection = neighborList.length
    ? `<div class="card"><h2>Neighboring parcels</h2><div class="grid">${neighborList.map((n) => `<a class="parcel-link" href="${parcelPath(n)}">${escapeHtml(n.address || n.parcel_id)}</a>`).join("")}</div></div>`
    : "";

  const nearbyRows = (nearbySales.results ?? [])
    .map((sale) => `<tr><td><a href="${parcelPath(sale)}">${escapeHtml(sale.address || "Nearby parcel")}</a></td><td>${escapeHtml(sale.sale_date ?? "")}</td><td>${sale.price == null ? "" : `$${Number(sale.price).toLocaleString()}`}</td></tr>`)
    .join("") || `<tr><td colspan="3" class="muted">No recent nearby arm's-length sales in the last 24 months.</td></tr>`;

  const auctionBlock = (auctions.results ?? []).map((auction) => {
    const href = safeUrl(auction.source_url);
    const badgeClass = auction.status === "completed" ? "badge badge-done" : "badge";
    return `<p><span class="${badgeClass}">${escapeHtml(auction.type)} · ${escapeHtml(auction.status)}</span> ${escapeHtml(auction.sale_date ?? "Date TBD")} ${auction.min_bid == null ? "" : `· minimum bid $${Number(auction.min_bid).toLocaleString()}`}${href ? ` · <a href="${escapeHtml(href)}" rel="noopener noreferrer">${escapeHtml(sourceLabel(auction))}</a>` : ""}</p>`;
  }).join("");

  const breadcrumbs = [
    { "@type": "ListItem", position: 1, name: "Home", item: base },
    { "@type": "ListItem", position: 2, name: displayName, item: canonical },
  ];
  const jsonLd = [
    { "@context": "https://schema.org", "@type": "Place", name: displayName, identifier: parcel.parcel_id, url: canonical },
    { "@context": "https://schema.org", "@type": "BreadcrumbList", itemListElement: breadcrumbs },
  ];

  const hubLinks = [
    parcel.street_slug ? `<a href="/street/${encodeURIComponent(parcel.street_slug)}">Browse ${escapeHtml(parcel.street_name || "this street")}</a>` : "",
    parcel.plat_slug ? `<a href="/plat/${encodeURIComponent(parcel.plat_slug)}">Browse ${escapeHtml(parcel.plat_name || "this plat")}</a>` : "",
  ].filter(Boolean).join(" · ");

  const body = `<h1>${escapeHtml(displayName)}</h1>
    <p class="muted">Grand Traverse County parcel ${escapeHtml(parcel.parcel_id)}</p>
    <div class="card">
      <dl class="facts">
        <div class="fact"><dt>Parcel ID</dt><dd>${escapeHtml(parcel.parcel_id)}</dd></div>
        <div class="fact"><dt>Assessed value</dt><dd>${parcel.assessed_value == null ? "Unknown" : `$${Number(parcel.assessed_value).toLocaleString()}`}</dd></div>
        <div class="fact"><dt>Lot size</dt><dd>${parcel.acreage == null ? "Unknown" : `${Number(parcel.acreage).toFixed(2)} acres`}</dd></div>
        ${showOwner ? `<div class="fact"><dt>Owner</dt><dd>${escapeHtml(parcel.owner_name)}</dd></div>` : ""}
      </dl>
      <p><a class="cta" href="/?parcel=${encodeURIComponent(parcel.parcel_id)}">Inspect on interactive map →</a></p>
      ${hubLinks ? `<p>${hubLinks}</p>` : ""}
    </div>
    <div class="card"><h2>Sales history</h2><div class="table-wrap"><table><thead><tr><th>Date</th><th>Price</th><th>Instrument</th><th>Buyer</th><th>Seller</th></tr></thead><tbody>${salesRows}</tbody></table></div></div>
    ${neighborSection}
    <div class="card"><h2>Nearby recent sales (24 months)</h2><div class="table-wrap"><table><thead><tr><th>Parcel</th><th>Date</th><th>Price</th></tr></thead><tbody>${nearbyRows}</tbody></table></div></div>
    ${auctionBlock ? `<div class="card"><h2>Auction history</h2>${auctionBlock}</div>` : ""}
    <p class="muted">Public records can contain errors or omissions. Verify details with Grand Traverse County. <a href="/about-data">Sources &amp; privacy</a>.</p>
    <script type="application/ld+json">${safeJsonLd(jsonLd)}</script>`;

  const desc = `Property record for ${displayName} (Parcel ${parcel.parcel_id}) in Grand Traverse County, MI — assessed value, lot size, and recorded sales history.`;
  return c.html(
    htmlPage(`${displayName} | buildingTC.com`, body, {
      description: desc,
      canonical,
      extraHead: `<meta name="robots" content="${robots}">`,
    }),
    200,
    { "cache-control": "public, s-maxage=86400" }
  );
});

async function hubPage(c, kind) {
  const base = siteUrl(c.env);
  const slug = c.req.param("slug");
  const column = kind === "plat" ? "plat_slug" : "street_slug";
  const nameColumn = kind === "plat" ? "plat_name" : "street_name";
  if (!c.env?.DB) return c.text("D1 binding unavailable", 503);
  const rows = await c.env.DB.prepare(`SELECT parcel_id, slug, address, ${nameColumn} AS hub_name FROM parcels WHERE ${column} = ? AND address IS NOT NULL ORDER BY address LIMIT 500`).bind(slug).all();
  const list = rows.results ?? [];
  if (!list.length) {
    return c.html(
      htmlPage(`${kind} not found | buildingTC.com`, `<div class="card"><h1>No parcels found</h1><p>No parcels matched this ${escapeHtml(kind)}.</p><p><a href="/">Return to the map</a>.</p></div>`, {
        extraHead: `<meta name="robots" content="noindex,follow">`,
      }),
      404
    );
  }
  const hubName = list[0].hub_name || slug.replaceAll("-", " ");
  const countLabel = list.length === 1 ? "1 parcel" : `${list.length} parcels`;
  const links = list.map((p) => `<a class="parcel-link" href="${parcelPath(p)}">${escapeHtml(p.address || p.parcel_id)}</a>`).join("");
  return c.html(
    htmlPage(`${hubName} ${kind} parcels | buildingTC.com`, `<h1>${escapeHtml(hubName)}</h1><div class="card"><p>${countLabel} on this ${escapeHtml(kind)}.</p><div class="grid">${links}</div></div>`, {
      description: `Browse ${countLabel} for ${hubName} in Grand Traverse County, Michigan.`,
      canonical: `${base}/${kind}/${encodeURIComponent(slug)}`,
      extraHead: `<meta name="robots" content="noindex,follow">`,
    }),
    200,
    { "cache-control": "public, s-maxage=86400" }
  );
}

app.get("/street/:slug", (c) => hubPage(c, "street"));
app.get("/plat/:slug", (c) => hubPage(c, "plat"));

app.get("/auctions", async (c) => {
  const base = siteUrl(c.env);
  const rows = c.env?.DB
    ? await c.env.DB.prepare("SELECT parcel_id, case_no, type, sale_date, min_bid, status, source_url FROM auctions ORDER BY CASE WHEN status = 'scheduled' THEN 0 ELSE 1 END, sale_date DESC LIMIT 200").all()
    : { results: [] };
  const todayIso = new Date().toISOString().slice(0, 10);
  const tr = (rows.results ?? []).map((a) => {
    const effectiveStatus = a.status === "scheduled" && a.sale_date && a.sale_date < todayIso ? "completed" : a.status;
    const badgeClass = effectiveStatus === "completed" ? "badge badge-done" : "badge";
    const parcelCell = a.parcel_id
      ? `<a href="/parcel/${encodeURIComponent(a.parcel_id)}">${escapeHtml(a.parcel_id)}</a>`
      : `<span class="muted">Summary PDF</span>`;
    const href = safeUrl(a.source_url);
    const linkCell = href
      ? `<a href="${escapeHtml(href)}" rel="noopener noreferrer">${escapeHtml(sourceLabel(a))}</a>`
      : `<span class="muted">Unavailable</span>`;
    return `<tr><td>${escapeHtml(a.sale_date ?? "—")}</td><td>${escapeHtml(a.type)}</td><td>${parcelCell}</td><td>${a.min_bid == null ? "—" : `$${Number(a.min_bid).toLocaleString()}`}</td><td><span class="${badgeClass}">${escapeHtml(effectiveStatus)}</span></td><td>${linkCell}</td></tr>`;
  }).join("") || `<tr><td colspan="6" class="muted">No auction records loaded yet.</td></tr>`;

  const body = `<h1>Grand Traverse foreclosure &amp; tax auctions</h1>
    <div class="card">
      <h2>Get notified about upcoming auctions</h2>
      <form class="alert-form" method="post" action="/api/auction-alerts">
        <label for="alert-email" class="muted">Email address</label>
        <input id="alert-email" type="email" name="email" required placeholder="you@example.com">
        <input class="hp" type="text" name="company" tabindex="-1" autocomplete="off" aria-hidden="true">
        <button type="submit">Notify me</button>
      </form>
      <p class="muted">Join the waitlist for email alerts when new Grand Traverse County foreclosure and tax-sale listings are posted.</p>
    </div>
    <div class="card">
      <div class="table-wrap">
        <table>
          <thead><tr><th>Date</th><th>Type</th><th>Parcel</th><th>Min bid</th><th>Status</th><th>Source</th></tr></thead>
          <tbody>${tr}</tbody>
        </table>
      </div>
    </div>`;

  return c.html(
    htmlPage("Foreclosure & tax auctions | buildingTC.com", body, {
      description: "Grand Traverse County sheriff foreclosure summaries and public tax-foreclosure auction listings.",
      canonical: `${base}/auctions`,
      activeNav: "auctions",
    }),
    200,
    { "cache-control": "public, s-maxage=3600" }
  );
});

app.get("*", asset);

export default app;
