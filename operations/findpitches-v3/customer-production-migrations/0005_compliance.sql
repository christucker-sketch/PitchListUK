-- Compliance fixes (25 November 2026). Additive only: new columns and tables; no data is removed here.
--
-- D2: rate-limit counters record when they were last used, so the retention job can
-- delete counters unused for 30 days. Existing counters use the old unkeyed hash:
-- they are kept for 2 more days (long enough for their counts to carry into the new
-- keyed counters within the same window, so no abuse gap opens), then deleted.
ALTER TABLE customer_rate_limits ADD COLUMN seen_at TEXT;
UPDATE customer_rate_limits SET seen_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-28 days') WHERE seen_at IS NULL;

-- D15 and D3: inbox items (listing reports, complaints, enquiries, launch requests,
-- 14-day cancellations) become cases with a status, a priority, an administrator
-- notification that is retried until sent, and a resolution. Unresolved cases are
-- never deleted automatically.
ALTER TABLE customer_inbox ADD COLUMN status TEXT NOT NULL DEFAULT 'open';        -- open | investigating | resolved | waiting (launch requests)
ALTER TABLE customer_inbox ADD COLUMN priority TEXT NOT NULL DEFAULT 'normal';    -- normal | urgent (possible fraud or unlawful content, refunds due)
ALTER TABLE customer_inbox ADD COLUMN subject_id TEXT;                            -- the listing (ent_…) or subscription it concerns
ALTER TABLE customer_inbox ADD COLUMN reporter_hash TEXT;                         -- keyed hash of the sender's IP, to ignore repeats; never the address
ALTER TABLE customer_inbox ADD COLUMN notified_at TEXT;
ALTER TABLE customer_inbox ADD COLUMN notify_attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE customer_inbox ADD COLUMN notify_next_at TEXT;
ALTER TABLE customer_inbox ADD COLUMN resolved_at TEXT;
ALTER TABLE customer_inbox ADD COLUMN resolution TEXT;

-- D9: what a subscriber agreed to at checkout (document versions, the request to
-- start straight away, when). Recorded only for checkouts made after this release;
-- nobody is recorded as having accepted terms they were never shown.
CREATE TABLE terms_acceptances(
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES customers(id),
  context TEXT NOT NULL CHECK(context IN ('checkout')),
  terms_version TEXT NOT NULL,
  privacy_version TEXT NOT NULL,
  start_now INTEGER NOT NULL CHECK(start_now IN (0, 1)),
  currency TEXT,
  subscription_id TEXT,
  accepted_at TEXT NOT NULL
);
CREATE INDEX terms_acceptances_customer ON terms_acceptances(customer_id, accepted_at);

-- D9: durable customer notices about a subscription (the contract confirmation and
-- the acknowledgement of a 14-day cancellation): one per subscription and kind,
-- retried until sent, never sent twice.
CREATE TABLE billing_notices(
  subscription_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('contract_confirmation', 'cooling_off_ack')),
  customer_id TEXT NOT NULL REFERENCES customers(id),
  details_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending', 'sent')),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_at TEXT,
  created_at TEXT NOT NULL,
  sent_at TEXT,
  PRIMARY KEY(subscription_id, kind)
);
