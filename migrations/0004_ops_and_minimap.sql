-- Track 1 (parcel inline SVG mini-maps & centroid coordinates)
-- Track 3 (drop unused auction_alert_signups table; add v2 alert delivery tracking)

ALTER TABLE parcels ADD COLUMN outline_svg TEXT;
ALTER TABLE parcels ADD COLUMN lat REAL;
ALTER TABLE parcels ADD COLUMN lng REAL;

ALTER TABLE auction_alerts ADD COLUMN unsubscribe_token TEXT;
ALTER TABLE auction_alerts ADD COLUMN unsubscribed_at TEXT;
ALTER TABLE auction_alerts ADD COLUMN last_notified_at TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_auction_alerts_token ON auction_alerts(unsubscribe_token);

CREATE TABLE IF NOT EXISTS auction_alert_deliveries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL,
  auction_key TEXT NOT NULL,
  sent_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(email, auction_key)
);

DROP TABLE IF EXISTS auction_alert_signups;
