-- FindPitches catalogue. One mutable row per opportunity; no revision history.
-- Storage is proportional to the number of opportunities, not to how often
-- they are re-delivered or re-checked.

CREATE TABLE listings (
  id TEXT PRIMARY KEY,
  url_key TEXT NOT NULL,
  title_key TEXT NOT NULL,
  country TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('evergreen','recurring','dated')),
  type TEXT,
  title TEXT NOT NULL,
  organiser TEXT,
  organiser_type TEXT,
  location TEXT,
  locality TEXT,
  region TEXT,
  region_code TEXT,
  lat REAL,
  lng REAL,
  coordinate_precision TEXT,
  event_start TEXT,
  event_end TEXT,
  application_deadline TEXT,
  application_state TEXT NOT NULL,
  source_url TEXT NOT NULL,
  application_url TEXT NOT NULL,
  source_host TEXT,
  sells TEXT NOT NULL DEFAULT '[]',
  origin TEXT NOT NULL,
  origin_ref TEXT,
  review TEXT NOT NULL DEFAULT 'auto' CHECK (review IN ('auto','approved','rejected')),
  status TEXT NOT NULL CHECK (status IN ('published','suppressed')),
  status_reason TEXT,
  content_hash TEXT NOT NULL,
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  last_changed_at TEXT NOT NULL,
  source_checked_at TEXT,
  next_check_at TEXT NOT NULL,
  check_failures INTEGER NOT NULL DEFAULT 0,
  last_check_at TEXT,
  last_check_result TEXT,
  page_hash TEXT
);
CREATE INDEX listings_url_key ON listings(url_key);
CREATE INDEX listings_due ON listings(next_check_at);
CREATE INDEX listings_status ON listings(status, country);

-- Publication changes only (published / suppressed / changed). Pruned to 90 days.
CREATE TABLE listing_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  listing_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  detail TEXT,
  at TEXT NOT NULL
);
CREATE INDEX listing_events_at ON listing_events(at);

CREATE TABLE catalogue_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
