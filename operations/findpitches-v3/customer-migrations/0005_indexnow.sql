-- IndexNow: where the site is in its own inventory change log, and which pages
-- were announced (listing id -> [path, public-content fingerprint]), so that new,
-- meaningfully changed and withdrawn pages are each announced once. Additive.
CREATE TABLE indexnow_state(
  id INTEGER PRIMARY KEY CHECK(id=1),
  cursor INTEGER NOT NULL DEFAULT 0,
  initial_done INTEGER NOT NULL DEFAULT 0,
  static_hash TEXT,
  pages TEXT,
  next_at TEXT,
  last_at TEXT,
  last_outcome TEXT
);
