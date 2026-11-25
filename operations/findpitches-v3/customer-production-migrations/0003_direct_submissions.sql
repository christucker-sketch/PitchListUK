-- Direct submissions: organisers advertising an opportunity on FindPitches for
-- free. Additive only: new tables, nothing existing changes. Private contact
-- details live only here, never in the catalogue or any public response.

CREATE TABLE direct_submissions(
  id TEXT PRIMARY KEY,                       -- ds_<uuid>
  status TEXT NOT NULL CHECK(status IN ('unverified','pending_review','approved','published','rejected','withdrawn','filled','unconfirmed','archived')),
  market TEXT NOT NULL,
  listing_id TEXT,                           -- ent_… it publishes under (derived, or an existing listing taken over)
  takeover INTEGER NOT NULL DEFAULT 0,
  contact_json TEXT NOT NULL,                -- PRIVATE administrative contact {name,email,phone}
  email_hash TEXT NOT NULL,
  submitted_json TEXT NOT NULL,              -- the organiser's original public fields and enquiry route, never modified
  published_json TEXT,                       -- the administrator-reviewed version that is published
  consent_json TEXT NOT NULL,                -- authorised to advertise, terms and privacy versions, time
  flags_json TEXT NOT NULL DEFAULT '[]',     -- automatic warnings (contact details in public text, links)
  distinct_from TEXT NOT NULL DEFAULT '[]',  -- listings the administrator confirmed are different opportunities
  revision INTEGER NOT NULL DEFAULT 0,       -- last catalogue revision queued
  delivery_state TEXT CHECK(delivery_state IN ('pending','awaiting_verification','live','needs_review','failed')),
  delivery_expect TEXT CHECK(delivery_expect IN ('published','withdrawn')),
  delivery_attempts INTEGER NOT NULL DEFAULT 0,
  delivery_next_at TEXT,
  delivery_at TEXT,
  delivery_detail TEXT,
  delivery_record TEXT,                      -- the exact record, resent unchanged on every retry
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  verified_at TEXT,
  reviewed_at TEXT,
  published_at TEXT,
  last_confirmed_at TEXT,
  next_confirmation_at TEXT,
  confirmation_sent_at TEXT,
  reminder_sent_at TEXT,
  unconfirmed_at TEXT,
  closed_at TEXT,
  redacted_at TEXT
);
CREATE INDEX direct_submissions_status ON direct_submissions(status, created_at);
CREATE INDEX direct_submissions_delivery ON direct_submissions(delivery_state, delivery_next_at);
CREATE INDEX direct_submissions_confirmation ON direct_submissions(status, next_confirmation_at);

-- Single-purpose links sent by email. Only a hash is stored.
CREATE TABLE direct_tokens(
  token_hash TEXT PRIMARY KEY,
  submission_id TEXT NOT NULL,
  purpose TEXT NOT NULL CHECK(purpose IN ('verify','manage')),
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX direct_tokens_submission ON direct_tokens(submission_id);

-- Audit history of every submission. Details never hold contact data.
CREATE TABLE direct_events(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  submission_id TEXT NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  detail TEXT,
  at TEXT NOT NULL
);
CREATE INDEX direct_events_submission ON direct_events(submission_id, id);

-- Every email the direct workflow produces. Outside production (mode "outbox")
-- the message is held here and never sent; in production only the template,
-- status and a hash of the recipient are kept.
CREATE TABLE direct_outbox(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  submission_id TEXT,
  template TEXT NOT NULL,
  recipient_hash TEXT NOT NULL,
  recipient TEXT,
  subject TEXT,
  body_text TEXT,
  status TEXT NOT NULL CHECK(status IN ('held','sent','failed','blocked')),
  detail TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX direct_outbox_created ON direct_outbox(created_at);

-- Supply-side measurement: anonymous daily counters, nothing per visitor.
CREATE TABLE supply_daily_counts(
  day TEXT NOT NULL,
  event TEXT NOT NULL,
  dim TEXT NOT NULL DEFAULT '',
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(day, event, dim)
);
