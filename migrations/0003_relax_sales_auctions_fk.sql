-- Sales and auctions are synced independently from parcels (different
-- source, different cadence), so parcel_id references are best-effort —
-- a hard FK aborted the entire bulk load whenever a sale or auction
-- referenced a parcel_id not yet (or never) present in the parcels table.
-- SQLite has no ALTER TABLE DROP CONSTRAINT, so rebuild without the FK.

CREATE TABLE sales_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  parcel_id TEXT NOT NULL,
  sale_date TEXT,
  price INTEGER,
  instrument TEXT,
  buyer TEXT,
  seller TEXT,
  source_object_id TEXT,
  source_url TEXT,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO sales_new (id, parcel_id, sale_date, price, instrument, buyer, seller, source_object_id, source_url, updated_at)
  SELECT id, parcel_id, sale_date, price, instrument, buyer, seller, source_object_id, source_url, updated_at FROM sales;
DROP TABLE sales;
ALTER TABLE sales_new RENAME TO sales;
CREATE INDEX IF NOT EXISTS idx_sales_parcel_date ON sales(parcel_id, sale_date DESC);
CREATE INDEX IF NOT EXISTS idx_sales_date ON sales(sale_date DESC);

CREATE TABLE auctions_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  parcel_id TEXT,
  case_no TEXT,
  type TEXT NOT NULL CHECK (type IN ('sheriff', 'tax')),
  sale_date TEXT,
  min_bid INTEGER,
  status TEXT NOT NULL DEFAULT 'scheduled',
  source_url TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO auctions_new (id, parcel_id, case_no, type, sale_date, min_bid, status, source_url, updated_at)
  SELECT id, parcel_id, case_no, type, sale_date, min_bid, status, source_url, updated_at FROM auctions;
DROP TABLE auctions;
ALTER TABLE auctions_new RENAME TO auctions;
CREATE INDEX IF NOT EXISTS idx_auctions_date ON auctions(sale_date, status);
CREATE INDEX IF NOT EXISTS idx_auctions_parcel ON auctions(parcel_id);
