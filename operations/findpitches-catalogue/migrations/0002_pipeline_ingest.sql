-- Continuous ingestion from discovery pipelines (the Pi producer today,
-- other pipelines later). Still one row per opportunity.

-- Which lane of the delivering pipeline found the opportunity, for example
-- "eventeny", "council", "directory". `origin` stays the pipeline itself.
ALTER TABLE listings ADD COLUMN discovery_source TEXT;
ALTER TABLE listings ADD COLUMN discovery_detail TEXT;

-- A pipeline's own id for a record is the first way to find its listing, so a
-- changed source URL or date updates the listing instead of adding a second one.
CREATE INDEX listings_origin ON listings(origin, origin_ref);

-- Records a pipeline delivered that cannot be listed at all (no usable link,
-- no title, unsupported country, a discussion thread). One row per record,
-- updated in place, so nothing is dropped without trace and re-delivery adds
-- no rows. Removed if the record is later accepted, or 90 days after it was
-- last delivered.
CREATE TABLE ingest_rejections (
  key TEXT PRIMARY KEY,
  origin TEXT NOT NULL,
  origin_ref TEXT,
  reason TEXT NOT NULL,
  title TEXT,
  source_url TEXT,
  country TEXT,
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  times INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX ingest_rejections_seen ON ingest_rejections(last_seen_at);
