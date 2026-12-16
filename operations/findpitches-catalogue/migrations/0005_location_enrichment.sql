-- US locations (16 Dec 2026). Listings that cannot be placed, or given a state, from their own text are queued here
-- for location enrichment: kept in the catalogue, never discarded and never guessed. The geo-us step (geo-us.mjs)
-- opens an entry when a listing needs more location information and resolves it when a later read succeeds.
CREATE TABLE location_enrichment (
  listing_id TEXT PRIMARY KEY,
  country TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('no_location', 'no_point', 'conflict')),
  note TEXT,
  source_host TEXT,
  discovery_source TEXT,
  status TEXT NOT NULL CHECK (status IN ('open', 'resolved')),
  first_queued_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  resolved_at TEXT
);
CREATE INDEX location_enrichment_open ON location_enrichment(status, reason);
