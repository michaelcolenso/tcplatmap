"use strict";

require("dotenv").config();

const SITE_URL = (process.env.SITE_URL || "https://buildingtc.com").replace(/\/+$/, "");
const RESEND_API_KEY = (process.env.RESEND_API_KEY || "").trim();
const ALERTS_FROM_EMAIL = (process.env.ALERTS_FROM_EMAIL || "BuildingTC Alerts <alerts@buildingtc.com>").trim();
const CLOUDFLARE_ACCOUNT_ID = (process.env.CLOUDFLARE_ACCOUNT_ID || "").trim();
const CLOUDFLARE_API_TOKEN = (process.env.CLOUDFLARE_API_TOKEN || "").trim();
const D1_DATABASE_ID = (process.env.D1_DATABASE_ID || "4d486555-c42b-4ccf-9ef9-ca371b1b452f").trim();

function auctionKey(row) {
  return [row.type || "", row.parcel_id || "", row.sale_date || "", row.source_url || ""].join("|");
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function buildDigestEmail(auctions, unsubscribeToken, siteUrl = SITE_URL) {
  const unsubUrl = unsubscribeToken ? `${siteUrl}/api/auction-alerts/unsubscribe?token=${encodeURIComponent(unsubscribeToken)}` : `${siteUrl}/auctions`;
  const count = auctions.length;
  const subject = `${count} new Grand Traverse County foreclosure / tax auction ${count === 1 ? "listing" : "listings"}`;
  const htmlItems = auctions.map((a) => {
    const label = a.parcel_id ? `Parcel ${escapeHtml(a.parcel_id)}` : escapeHtml(a.case_no || "Sheriff foreclosure summary");
    const detail = [
      a.sale_date ? `Date: ${escapeHtml(a.sale_date)}` : null,
      a.min_bid != null ? `Min bid: $${Number(a.min_bid).toLocaleString()}` : null,
      `Type: ${escapeHtml(a.type)}`,
    ].filter(Boolean).join(" · ");
    const link = a.parcel_id ? `${siteUrl}/parcel/${encodeURIComponent(a.parcel_id)}` : `${siteUrl}/auctions`;
    return `<li style="margin:8px 0"><strong><a href="${escapeHtml(link)}">${label}</a></strong><br><span style="color:#55635d;font-size:13px">${detail}</span></li>`;
  }).join("");

  const html = `<div style="font-family:system-ui,sans-serif;color:#17352f;max-width:600px;margin:0 auto;line-height:1.5">
    <h2 style="margin-bottom:4px">New Grand Traverse County auction listings</h2>
    <p style="color:#606d67;margin-top:0">Detected during the latest BuildingTC public-records sync:</p>
    <ul>${htmlItems}</ul>
    <p><a href="${escapeHtml(siteUrl)}/auctions" style="display:inline-block;padding:10px 16px;background:#17352f;color:#fff;text-decoration:none;border-radius:6px;font-weight:600">View all auctions on BuildingTC</a></p>
    <hr style="border:0;border-top:1px solid #d9ddd5;margin:24px 0">
    <p style="font-size:12px;color:#606d67">You received this because you subscribed at buildingtc.com/auctions. <a href="${escapeHtml(unsubUrl)}">Unsubscribe in one click</a>.</p>
  </div>`;

  const text = [
    `New Grand Traverse County auction listings (${count}):`,
    "",
    ...auctions.map((a) => `- ${a.parcel_id || a.case_no || "Summary"} (${a.type}, ${a.sale_date || "Date TBD"}${a.min_bid != null ? `, min bid $${Number(a.min_bid).toLocaleString()}` : ""})`),
    "",
    `View all auctions: ${siteUrl}/auctions`,
    `Unsubscribe: ${unsubUrl}`,
  ].join("\n");

  return { subject, html, text };
}

async function d1Query(sql, params = []) {
  const url = `https://api.cloudflare.com/client/v4/accounts/${CLOUDFLARE_ACCOUNT_ID}/d1/database/${D1_DATABASE_ID}/query`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      authorization: `Bearer ${CLOUDFLARE_API_TOKEN}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ sql, params }),
  });
  const json = await res.json();
  if (!res.ok || !json.success) {
    throw new Error(`D1 REST query failed (${res.status}): ${JSON.stringify(json.errors || json)}`);
  }
  return json.result?.[0]?.results ?? [];
}

async function sendViaResend({ to, subject, html, text }) {
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      authorization: `Bearer ${RESEND_API_KEY}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ from: ALERTS_FROM_EMAIL, to: [to], subject, html, text }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Resend HTTP ${res.status}: ${body}`);
  }
  return res.json();
}

async function main() {
  if (!RESEND_API_KEY) {
    console.log("[alerts] RESEND_API_KEY is not set; skipping auction alert email delivery.");
    return;
  }
  if (!CLOUDFLARE_ACCOUNT_ID || !CLOUDFLARE_API_TOKEN) {
    console.log("[alerts] Cloudflare credentials not set; skipping auction alert email delivery.");
    return;
  }

  const upcoming = await d1Query(
    "SELECT parcel_id, case_no, type, sale_date, min_bid, status, source_url FROM auctions WHERE status = 'scheduled' AND (sale_date IS NULL OR sale_date >= date('now')) ORDER BY sale_date ASC LIMIT 100"
  );
  if (!upcoming.length) {
    console.log("[alerts] no upcoming scheduled auctions to notify about.");
    return;
  }

  const subscribers = await d1Query(
    "SELECT email, unsubscribe_token FROM auction_alerts WHERE unsubscribed_at IS NULL"
  );
  if (!subscribers.length) {
    console.log("[alerts] no active subscribers.");
    return;
  }

  const deliveredRows = await d1Query("SELECT email, auction_key FROM auction_alert_deliveries");
  const delivered = new Set(deliveredRows.map((r) => `${r.email}||${r.auction_key}`));

  let sentCount = 0;
  for (const sub of subscribers) {
    const unsent = upcoming.filter((a) => !delivered.has(`${sub.email}||${auctionKey(a)}`));
    if (!unsent.length) continue;
    const digest = buildDigestEmail(unsent, sub.unsubscribe_token);
    await sendViaResend({ to: sub.email, ...digest });
    for (const a of unsent) {
      await d1Query("INSERT OR IGNORE INTO auction_alert_deliveries (email, auction_key) VALUES (?, ?)", [sub.email, auctionKey(a)]);
    }
    await d1Query("UPDATE auction_alerts SET last_notified_at = CURRENT_TIMESTAMP WHERE email = ?", [sub.email]);
    sentCount += 1;
  }
  console.log(`[alerts] delivered ${sentCount} auction digest email(s) across ${subscribers.length} subscriber(s).`);
}

if (require.main === module) main().catch((error) => { console.error(error); process.exit(1); });

module.exports = { auctionKey, buildDigestEmail };
