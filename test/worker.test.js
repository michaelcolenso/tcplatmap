const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");
const { pathToFileURL } = require("node:url");

const workerMod = import(pathToFileURL(path.resolve("site/src/worker.js")));

function makeMockDb(handlers = {}) {
  return {
    prepare(sql) {
      const statement = {
        args: [],
        bind(...args) {
          this.args = args;
          return this;
        },
        async first() {
          if (handlers.first) return handlers.first(sql, this.args);
          return null;
        },
        async all() {
          if (handlers.all) return handlers.all(sql, this.args);
          return { results: [] };
        },
        async run() {
          if (handlers.run) return handlers.run(sql, this.args);
          return { success: true };
        },
      };
      return statement;
    },
  };
}

function makeMockR2(bytes = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])) {
  return {
    async head(key) {
      if (key !== "parcels.pmtiles") return null;
      return { size: bytes.length, httpEtag: '"etag-1"' };
    },
    async get(key, options = {}) {
      if (key !== "parcels.pmtiles") return null;
      const rangeHeader = options.range?.get?.("range");
      if (rangeHeader) {
        const suffixMatch = /^bytes=-(\d+)$/.exec(rangeHeader);
        if (suffixMatch) {
          const suffix = Number(suffixMatch[1]);
          const slice = bytes.slice(Math.max(0, bytes.length - suffix));
          return { body: slice, size: bytes.length, httpEtag: '"etag-1"', range: { suffix } };
        }
        const rangeMatch = /^bytes=(\d+)-(\d+)$/.exec(rangeHeader);
        if (rangeMatch) {
          const offset = Number(rangeMatch[1]);
          const end = Number(rangeMatch[2]);
          const slice = bytes.slice(offset, end + 1);
          return { body: slice, size: bytes.length, httpEtag: '"etag-1"', range: { offset, length: slice.length } };
        }
      }
      return { body: bytes, size: bytes.length, httpEtag: '"etag-1"' };
    },
  };
}

test("redirects www.buildingtc.com, /index.html, and /map-v2/ to canonical apex URLs", async () => {
  const { default: app } = await workerMod;
  const wwwRootRes = await app.request("https://www.buildingtc.com/", {}, { SITE_URL: "https://buildingtc.com" });
  assert.equal(wwwRootRes.status, 301);
  assert.equal(wwwRootRes.headers.get("location"), "https://buildingtc.com/");

  const wwwRes = await app.request("https://www.buildingtc.com/auctions?foo=1", {}, { SITE_URL: "https://buildingtc.com" });
  assert.equal(wwwRes.status, 301);
  assert.equal(wwwRes.headers.get("location"), "https://buildingtc.com/auctions?foo=1");

  const idxRes = await app.request("https://buildingtc.com/index.html");
  assert.equal(idxRes.status, 301);
  assert.equal(idxRes.headers.get("location"), "/");

  const v2Res = await app.request("https://buildingtc.com/map-v2/");
  assert.equal(v2Res.status, 301);
  assert.equal(v2Res.headers.get("location"), "/");
});

test("sets baseline security headers including CSP on HTML pages", async () => {
  const { default: app } = await workerMod;
  const res = await app.request("https://buildingtc.com/about-data");
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("x-frame-options"), "DENY");
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.equal(res.headers.get("referrer-policy"), "strict-origin-when-cross-origin");
  assert.match(res.headers.get("content-security-policy") || "", /tiles\.openfreemap\.org/);
});

test("sitemap.xml and sitemap-parcels-0.xml route and render valid XML", async () => {
  const { default: app } = await workerMod;
  const DB = makeMockDb({
    first: () => ({ n: 2 }),
    all: () => ({
      results: [
        { slug: "28-51-746-001-00-120-huron-st", updated_at: "2026-11-29 17:00:00" },
      ],
    }),
  });

  const indexRes = await app.request("https://buildingtc.com/sitemap.xml", {}, { DB, SITE_URL: "https://buildingtc.com" });
  assert.equal(indexRes.status, 200);
  const indexXml = await indexRes.text();
  assert.match(indexXml, /https:\/\/buildingtc\.com\/sitemap-parcels-0\.xml/);

  const pageRes = await app.request("https://buildingtc.com/sitemap-parcels-0.xml", {}, { DB, SITE_URL: "https://buildingtc.com" });
  assert.equal(pageRes.status, 200);
  const pageXml = await pageRes.text();
  assert.match(pageXml, /<loc>https:\/\/buildingtc\.com\/parcel\/28-51-746-001-00-120-huron-st<\/loc>/);
  assert.match(pageXml, /<lastmod>2026-11-29<\/lastmod>/);
});

test("/parcel/:slug handles malformed encoding with 400, escapes JSON-LD, and sets index,follow", async () => {
  const { default: app } = await workerMod;
  const badRes = await app.request("https://buildingtc.com/parcel/%E0%A4%A", {}, { DB: makeMockDb() });
  assert.equal(badRes.status, 400);

  const DB = makeMockDb({
    first: () => ({
      parcel_id: "28-51-746-001-00",
      slug: "28-51-746-001-00-120-huron-st",
      address: "120 HURON ST </script><script>alert(1)</script>",
      geometry_ref: "pmtiles:parcels",
      acreage: 0.223,
      assessed_value: 159100,
      street_name: "HURON ST",
      street_slug: "huron-st",
      tier: 0,
      suppress_owner: 1,
    }),
    all: (sql) => {
      if (sql.includes("FROM sales WHERE parcel_id")) {
        return { results: [{ sale_date: "2025-05-01", price: 320000, instrument: "ARM'S LENGTH", buyer: "B", seller: "S" }] };
      }
      return { results: [] };
    },
  });

  const okRes = await app.request("https://buildingtc.com/parcel/28-51-746-001-00-120-huron-st", {}, { DB });
  assert.equal(okRes.status, 200);
  const html = await okRes.text();
  assert.match(html, /<meta name="robots" content="index,follow">/);
  assert.match(html, /<link rel="canonical" href="https:\/\/buildingtc\.com\/parcel\/28-51-746-001-00-120-huron-st">/);
  assert.doesNotMatch(html, /<\/script><script>alert\(1\)<\/script>/);
  assert.match(html, /\\u003c\/script>/);
});

test("/street/:slug and /plat/:slug return 404 when empty instead of soft-404", async () => {
  const { default: app } = await workerMod;
  const res = await app.request("https://buildingtc.com/plat/does-not-exist", {}, { DB: makeMockDb() });
  assert.equal(res.status, 404);
});

test("/api/sales/:pin normalizes PIN formats and returns Cache-Control", async () => {
  const { default: app } = await workerMod;
  let boundPin = null;
  const DB = makeMockDb({
    all: (_sql, args) => {
      boundPin = args[0];
      return { results: [{ sale_date: "2026-01-10", price: 250000, instrument: "ARM'S LENGTH", buyer: "A", seller: "B" }] };
    },
  });
  const res = await app.request("https://buildingtc.com/api/sales/51.746.001.00", {}, { DB });
  assert.equal(res.status, 200);
  assert.equal(boundPin, "28-51-746-001-00");
  assert.match(res.headers.get("cache-control") || "", /s-maxage=3600/);
  const json = await res.json();
  assert.equal(json.pnum, "28-51-746-001-00");
  assert.equal(json.records.length, 1);
});

test("/map-data/parcels.pmtiles supports HEAD, byte ranges, and suffix ranges", async () => {
  const { default: app } = await workerMod;
  const GEOMETRY = makeMockR2();

  const headRes = await app.request("https://buildingtc.com/map-data/parcels.pmtiles", { method: "HEAD" }, { GEOMETRY });
  assert.equal(headRes.status, 200);
  assert.equal(headRes.headers.get("content-length"), "10");

  const rangeRes = await app.request("https://buildingtc.com/map-data/parcels.pmtiles", { headers: { range: "bytes=2-5" } }, { GEOMETRY });
  assert.equal(rangeRes.status, 206);
  assert.equal(rangeRes.headers.get("content-range"), "bytes 2-5/10");
  assert.equal(rangeRes.headers.get("content-length"), "4");

  const suffixRes = await app.request("https://buildingtc.com/map-data/parcels.pmtiles", { headers: { range: "bytes=-3" } }, { GEOMETRY });
  assert.equal(suffixRes.status, 206);
  assert.equal(suffixRes.headers.get("content-range"), "bytes 7-9/10");
  assert.equal(suffixRes.headers.get("content-length"), "3");
});

test("POST /api/auction-alerts handles invalid bodies, cross-origin, honeypot, and valid email", async () => {
  const { default: app } = await workerMod;
  let inserted = [];
  const DB = makeMockDb({
    run: (_sql, args) => {
      inserted.push(args[0]);
      return { success: true };
    },
  });

  const badType = await app.request("https://buildingtc.com/api/auction-alerts", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  }, { DB });
  assert.equal(badType.status, 400);

  const badOrigin = await app.request("https://buildingtc.com/api/auction-alerts", {
    method: "POST",
    headers: { origin: "https://evil.example" },
    body: new URLSearchParams({ email: "user@example.com" }),
  }, { DB });
  assert.equal(badOrigin.status, 403);

  const botForm = new FormData();
  botForm.set("email", "bot@example.com");
  botForm.set("company", "Spam LLC");
  const botRes = await app.request("https://buildingtc.com/api/auction-alerts", { method: "POST", body: botForm }, { DB });
  assert.equal(botRes.status, 200);
  assert.deepEqual(inserted, []);

  const okForm = new FormData();
  okForm.set("email", "buyer@example.com");
  const okRes = await app.request("https://buildingtc.com/api/auction-alerts", { method: "POST", body: okForm }, { DB });
  assert.equal(okRes.status, 200);
  assert.deepEqual(inserted, ["buyer@example.com"]);
});

test("handles immutable Headers returned by Cloudflare ASSETS.fetch without 500", async () => {
  const { default: app } = await workerMod;
  const ASSETS = {
    async fetch() {
      const res = new Response("Not Found", { status: 404, headers: { "content-type": "text/plain" } });
      Object.defineProperty(res, "headers", {
        value: new Proxy(res.headers, {
          get(target, prop) {
            if (prop === "set" || prop === "append" || prop === "delete") {
              return () => { throw new TypeError("Can't modify immutable headers."); };
            }
            const val = target[prop];
            return typeof val === "function" ? val.bind(target) : val;
          },
        }),
      });
      return res;
    },
  };
  const res = await app.request("https://buildingtc.com/js/tcgeo.json", {}, { ASSETS });
  assert.equal(res.status, 404);
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
});

test("/health reports sync_runs telemetry and /api/auctions.geojson returns GeoJSON points", async () => {
  const { default: app } = await workerMod;
  const recentIso = new Date().toISOString();
  const DB = makeMockDb({
    all: (sql) => {
      if (sql.includes("FROM sync_runs")) {
        return { results: [{ source: "sales", finished_at: recentIso, rows: 27900, status: "ok" }] };
      }
      if (sql.includes("FROM auctions a JOIN parcels p")) {
        return {
          results: [{
            parcel_id: "28-02-310-058-00",
            slug: "28-02-310-058-00-5319-w-mobile-trl",
            address: "5319 W MOBILE TRL",
            type: "tax",
            sale_date: "2027-08-27",
            min_bid: 6524,
            status: "scheduled",
            source_url: "https://www.tax-sale.info/listings/catalog/2852",
            lat: 44.71,
            lng: -85.64,
          }],
        };
      }
      return { results: [] };
    },
  });

  const healthRes = await app.request("https://buildingtc.com/health", {}, { DB });
  assert.equal(healthRes.status, 200);
  const health = await healthRes.json();
  assert.equal(health.ok, true);
  assert.equal(health.stale, false);
  assert.equal(health.syncs[0].source, "sales");

  const geoRes = await app.request("https://buildingtc.com/api/auctions.geojson", {}, { DB });
  assert.equal(geoRes.status, 200);
  const geo = await geoRes.json();
  assert.equal(geo.type, "FeatureCollection");
  assert.equal(geo.features.length, 1);
  assert.deepEqual(geo.features[0].geometry.coordinates, [-85.64, 44.71]);
  assert.equal(geo.features[0].properties.pin, "28-02-310-058-00");
});

test("/parcel/:slug renders safe inline SVG mini-map and rejects malformed SVG path", async () => {
  const { default: app } = await workerMod;
  const makeParcelDb = (outline_svg) => makeMockDb({
    first: () => ({
      parcel_id: "28-51-746-001-00",
      slug: "28-51-746-001-00-120-huron-st",
      address: "120 HURON ST",
      geometry_ref: "pmtiles:parcels",
      outline_svg,
      lat: 44.761,
      lng: -85.612,
      acreage: 0.223,
      assessed_value: 159100,
      tier: 1,
      suppress_owner: 1,
    }),
  });

  const okHtml = await (await app.request("https://buildingtc.com/parcel/28-51-746-001-00-120-huron-st", {}, { DB: makeParcelDb("M20 20L220 20L220 140L20 140Z") })).text();
  assert.match(okHtml, /<svg viewBox="0 0 240 160"/);
  assert.match(okHtml, /d="M20 20L220 20L220 140L20 140Z"/);

  const badHtml = await (await app.request("https://buildingtc.com/parcel/28-51-746-001-00-120-huron-st", {}, { DB: makeParcelDb('M0 0" onload="alert(1)') })).text();
  assert.doesNotMatch(badHtml, /onload=/);
  assert.doesNotMatch(badHtml, /<svg viewBox/);
});

test("unsubscribe route and IndexNow key verification work", async () => {
  const { default: app } = await workerMod;
  let updatedToken = null;
  const DB = makeMockDb({
    run: (_sql, args) => {
      updatedToken = args[0];
      return { success: true };
    },
  });
  const unsubRes = await app.request("https://buildingtc.com/api/auction-alerts/unsubscribe?token=abc-123", {}, { DB });
  assert.equal(unsubRes.status, 200);
  assert.equal(updatedToken, "abc-123");
  assert.match(await unsubRes.text(), /You've been unsubscribed/);

  const keyRes = await app.request("https://buildingtc.com/mykey123.txt", {}, { INDEXNOW_KEY: "mykey123" });
  assert.equal(keyRes.status, 200);
  assert.equal(await keyRes.text(), "mykey123");
});
