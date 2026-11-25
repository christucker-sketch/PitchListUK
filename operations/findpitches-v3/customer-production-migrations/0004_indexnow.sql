-- IndexNow: where the site is in its own inventory change log, so each listing
-- that appears is announced to participating search engines once. Additive.
CREATE TABLE indexnow_state(
  id INTEGER PRIMARY KEY CHECK(id=1),
  cursor INTEGER NOT NULL DEFAULT 0,
  initial_done INTEGER NOT NULL DEFAULT 0,
  static_hash TEXT,
  next_at TEXT,
  last_at TEXT,
  last_outcome TEXT
);
