"use strict";

require("dotenv").config();

const SITE_URL = (process.env.SITE_URL || "https://buildingtc.com").replace(/\/+$/, "");
const INDEXNOW_KEY = (process.env.INDEXNOW_KEY || "").trim();
const INDEXNOW_ENDPOINT = process.env.INDEXNOW_ENDPOINT || "https://api.indexnow.org/indexnow";
const MAX_URLS_PER_BATCH = 10000;

function extractSitemapUrls(xml) {
  const urls = [];
  const re = /<loc>([^<]+)<\/loc>/gi;
  let match;
  while ((match = re.exec(String(xml || "")))) {
    const loc = match[1].trim();
    if (loc) urls.push(loc);
  }
  return urls;
}

async function fetchLiveSitemapUrls(siteUrl = SITE_URL) {
  const indexRes = await fetch(`${siteUrl}/sitemap.xml`);
  if (!indexRes.ok) throw new Error(`Failed to fetch sitemap.xml: HTTP ${indexRes.status}`);
  const sitemapLocs = extractSitemapUrls(await indexRes.text());
  const allUrls = [];
  for (const loc of sitemapLocs) {
    const pageRes = await fetch(loc);
    if (!pageRes.ok) continue;
    allUrls.push(...extractSitemapUrls(await pageRes.text()));
  }
  return [...new Set(allUrls)];
}

async function submitIndexNow(urls, { siteUrl = SITE_URL, key = INDEXNOW_KEY, endpoint = INDEXNOW_ENDPOINT } = {}) {
  if (!key) {
    console.log("[indexnow] INDEXNOW_KEY is not set; skipping submission.");
    return { submitted: 0, skipped: true };
  }
  const host = new URL(siteUrl).host;
  let submitted = 0;
  for (let i = 0; i < urls.length; i += MAX_URLS_PER_BATCH) {
    const batch = urls.slice(i, i + MAX_URLS_PER_BATCH);
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json; charset=utf-8" },
      body: JSON.stringify({
        host,
        key,
        keyLocation: `${siteUrl}/${key}.txt`,
        urlList: batch,
      }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`IndexNow HTTP ${res.status}: ${body}`);
    }
    submitted += batch.length;
  }
  console.log(`[indexnow] submitted ${submitted} URLs to ${endpoint}`);
  return { submitted, skipped: false };
}

async function main() {
  if (!INDEXNOW_KEY) {
    console.log("[indexnow] INDEXNOW_KEY is not set; skipping submission.");
    return;
  }
  const urls = await fetchLiveSitemapUrls();
  if (!urls.length) {
    console.log("[indexnow] no sitemap URLs found; skipping.");
    return;
  }
  await submitIndexNow(urls);
}

if (require.main === module) main().catch((error) => { console.error(error); process.exit(1); });

module.exports = { extractSitemapUrls, submitIndexNow };
