"""Persistent state: everything Mycelium knows lives in one SQLite file, so a run can stop and resume.

  sites          one row per registered domain it has seen: where it was found, how many hops from a seed,
                 whether it was already a known source (the baseline), whether it turned out relevant
  pages          the work frontier and fetch log (pending -> leased -> done/failed/skipped)
  edges          the graph: site A links to site B, with the relation and the page and anchor that said so
  opportunities  trader routes and events found, with the path through the graph that led there
  baseline_*     hosts and URLs that existing pipelines already list (for novelty)
"""
from __future__ import annotations

import sqlite3
import time

SCHEMA = """
CREATE TABLE IF NOT EXISTS sites (
    host TEXT PRIMARY KEY, first_seen REAL NOT NULL, seed INTEGER NOT NULL DEFAULT 0, hops INTEGER NOT NULL DEFAULT 0,
    found_from TEXT, known INTEGER NOT NULL DEFAULT 0, pages_queued INTEGER NOT NULL DEFAULT 0,
    pages_fetched INTEGER NOT NULL DEFAULT 0, relevant INTEGER NOT NULL DEFAULT 0, name TEXT);
CREATE TABLE IF NOT EXISTS pages (
    url TEXT PRIMARY KEY, host TEXT NOT NULL, purpose TEXT NOT NULL, priority REAL NOT NULL, hops INTEGER NOT NULL,
    state TEXT NOT NULL DEFAULT 'pending', parent TEXT, anchor TEXT, created REAL NOT NULL, fetched REAL,
    http INTEGER, error TEXT, label TEXT, title TEXT, run INTEGER);
CREATE INDEX IF NOT EXISTS pages_work ON pages(state, priority DESC);
CREATE TABLE IF NOT EXISTS edges (
    src TEXT NOT NULL, dst TEXT NOT NULL, relation TEXT NOT NULL, via TEXT, anchor TEXT, first_seen REAL NOT NULL,
    PRIMARY KEY (src, dst, relation));
CREATE TABLE IF NOT EXISTS opportunities (
    id TEXT PRIMARY KEY, host TEXT NOT NULL, url TEXT NOT NULL, kind TEXT NOT NULL, standing INTEGER NOT NULL,
    title TEXT NOT NULL, organiser TEXT, council INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL, country TEXT,
    event_start TEXT, event_end TEXT, deadline TEXT, application_url TEXT, evidence TEXT, quote TEXT,
    hops INTEGER NOT NULL, path TEXT, new_source INTEGER NOT NULL, new_url INTEGER NOT NULL,
    first_seen REAL NOT NULL, last_checked REAL NOT NULL);
CREATE TABLE IF NOT EXISTS baseline_hosts (host TEXT PRIMARY KEY, source TEXT);
CREATE TABLE IF NOT EXISTS baseline_urls (url TEXT PRIMARY KEY, source TEXT);
CREATE TABLE IF NOT EXISTS runs (id INTEGER PRIMARY KEY, started REAL, ended REAL, requests INTEGER, note TEXT);
"""


def connect(path) -> sqlite3.Connection:
    conn = sqlite3.connect(str(path), isolation_level=None)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.executescript(SCHEMA)
    return conn


def known_host(conn, host: str) -> bool:
    return conn.execute("SELECT 1 FROM baseline_hosts WHERE host=?", (host,)).fetchone() is not None


def known_url(conn, url: str) -> bool:
    return conn.execute("SELECT 1 FROM baseline_urls WHERE url=?", (url_key(url),)).fetchone() is not None


def url_key(url: str) -> str:
    """Host without www + path without trailing slash: the same page under small URL differences."""
    from urllib.parse import urlsplit
    sp = urlsplit(url)
    host = (sp.hostname or "").lower()
    return (host[4:] if host.startswith("www.") else host) + (sp.path.rstrip("/") or "")


def ensure_site(conn, host: str, hops: int, found_from: str | None, seed: bool = False) -> bool:
    """Record a site the first time it is seen. Returns True if it is new to this database."""
    cur = conn.execute("INSERT OR IGNORE INTO sites(host, first_seen, seed, hops, found_from, known) VALUES (?,?,?,?,?,?)",
                       (host, time.time(), int(seed), hops, found_from, int(known_host(conn, host))))
    if not cur.rowcount and seed:
        conn.execute("UPDATE sites SET seed=1, hops=0 WHERE host=?", (host,))
    return bool(cur.rowcount)


def add_page(conn, url: str, host: str, purpose: str, priority: float, hops: int, parent: str | None, anchor: str | None,
             site_budget: int) -> bool:
    """Queue a page unless it is already known or the site's page budget is used up."""
    if conn.execute("SELECT 1 FROM pages WHERE url=?", (url,)).fetchone():
        conn.execute("UPDATE pages SET priority=MAX(priority, ?) WHERE url=? AND state='pending'", (priority, url))
        return False
    if conn.execute("SELECT pages_queued FROM sites WHERE host=?", (host,)).fetchone()[0] >= site_budget:
        return False
    conn.execute("INSERT INTO pages(url, host, purpose, priority, hops, parent, anchor, created) VALUES (?,?,?,?,?,?,?,?)",
                 (url, host, purpose, priority, hops, parent, (anchor or "")[:200], time.time()))
    conn.execute("UPDATE sites SET pages_queued=pages_queued+1 WHERE host=?", (host,))
    return True


def add_edge(conn, src: str, dst: str, relation: str, via: str, anchor: str | None) -> None:
    conn.execute("INSERT OR IGNORE INTO edges(src, dst, relation, via, anchor, first_seen) VALUES (?,?,?,?,?,?)",
                 (src, dst, relation, via, (anchor or "")[:200], time.time()))


def path_to(conn, host: str, limit: int = 6) -> list[str]:
    """The chain of sites from a seed to this site, as first discovered."""
    chain = [host]
    while len(chain) < limit:
        row = conn.execute("SELECT found_from, seed FROM sites WHERE host=?", (chain[0],)).fetchone()
        if not row or row["seed"] or not row["found_from"] or row["found_from"] in chain:
            break
        chain.insert(0, row["found_from"])
    return chain
