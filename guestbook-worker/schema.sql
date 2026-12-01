-- Guestbook schema. Entries store only the drawing JSON.
-- No timestamps and no raw IPs are stored. Ordering uses the autoincrement id
-- (older entries have smaller ids). Rate-limit buckets are an internal table.

CREATE TABLE IF NOT EXISTS entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  drawing TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS rate_buckets (
  ip_hash TEXT NOT NULL,
  bucket INTEGER NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (ip_hash, bucket)
);
