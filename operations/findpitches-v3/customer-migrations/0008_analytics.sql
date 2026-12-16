-- First-party statistics (customer-analytics.mjs). Anonymous by design: no identifier, no IP address,
-- no browser details beyond a device class, no account link. Raw events are kept 90 days; daily totals 25 months.
CREATE TABLE analytics_events(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,            -- ISO time (UTC)
  day TEXT NOT NULL,           -- YYYY-MM-DD (UTC)
  event TEXT NOT NULL,
  path TEXT,                   -- page path only (no query string)
  market TEXT,                 -- GB, US, … (the site market the event is about)
  country TEXT,                -- visitor country from Cloudflare (2 letters), never finer
  device TEXT,                 -- mobile | tablet | desktop
  source TEXT,                 -- page views: organic | direct | internal | social | ai | email | pitchlist | campaign | paid | referral
  ref_host TEXT,               -- page views: the referring site (host only), external referrers only
  entry INTEGER NOT NULL DEFAULT 0, -- 1 = a page view that starts a visit (arrived from outside the site)
  props TEXT NOT NULL DEFAULT '{}'  -- validated, allowlisted properties only
);
CREATE INDEX analytics_events_day ON analytics_events(day, event);
CREATE TABLE analytics_daily(
  day TEXT NOT NULL,
  event TEXT NOT NULL,         -- an event name, or excluded:<reason>
  market TEXT NOT NULL DEFAULT '',
  country TEXT NOT NULL DEFAULT '',  -- GB | US | other | ''
  source TEXT NOT NULL DEFAULT '',
  dim TEXT NOT NULL DEFAULT '',      -- landing path, search outcome, upgrade context …
  n INTEGER NOT NULL,
  PRIMARY KEY(day, event, market, country, source, dim)
);
