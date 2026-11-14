"""Run the real discovery engine's crawl loop on saved pages, with the network switched off.

Used by the pipeline proof to show a genuinely new page going through the producer's own code path
(frontier lease -> fetch -> parse -> classify -> platform/organiser adapter -> resolve -> persist) without
touching the Pi or any live site. Only the HTTP fetch is replaced: a URL named on the command line returns its
saved page; every other URL fails as "offline".

  FPD_DATA_DIR=<scratch copy of the engine data>  python producer-offline-discovery.py \
      --engine <path to producer/fp-discovery-lab> \
      --page "<lane>|<purpose>|<country>|<url>|<saved html file>" [--page ...]

Run `python -m fpd export full` afterwards to publish what it found. Never point FPD_DATA_DIR at live data.
"""
import argparse
import asyncio
import json
import sys
import time


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--engine", required=True)
    ap.add_argument("--page", action="append", required=True)
    args = ap.parse_args()
    sys.path.insert(0, args.engine)
    from fpd import db as dbm, fetch, pipeline
    from fpd.config import Config
    from fpd.urlutil import canonicalize
    from fpd.watch import finalize

    pages = {}
    for spec in args.page:
        lane, purpose, country, url, file = spec.split("|", 4)
        pages[canonicalize(url) or url] = (lane, purpose, country, open(file, "rb").read())

    class OfflineFetcher(fetch.Fetcher):
        async def get(self, url, check_robots=True, max_bytes=None):
            saved = pages.get(canonicalize(url) or url)
            if not saved:
                return fetch.FetchResult(url=url, error="offline")
            return fetch.FetchResult(url=url, final_url=url, status=200, content_type="text/html; charset=utf-8", body=saved[3])

        def sitemaps_from_robots(self, url):
            return []

    pipeline.Fetcher = OfflineFetcher
    cfg = Config.from_env()
    conn = dbm.connect(cfg.db_path)
    run_id = conn.execute("INSERT INTO runs(started_at, command, args) VALUES (?,?,?)",
                          (time.time(), "crawl", json.dumps({"offline_proof": sorted(pages)}))).lastrowid
    engine = pipeline.Engine(cfg, conn, run_id)
    before = conn.execute("SELECT COUNT(*) FROM opportunities").fetchone()[0]
    known = [u for u in pages if conn.execute("SELECT 1 FROM urls WHERE url=?", (u,)).fetchone()]
    for url, (lane, purpose, country, _) in pages.items():
        engine.frontier.add(url, purpose, lane, 0.95, 1, None, "offline proof",
                            {"country": country, **({"platform": lane.split(":", 1)[1]} if lane.startswith("platform:") else {})},
                            budgeted=False)
    engine.frontier.allowed = {lane for lane, *_ in pages.values()}
    # Only the pages named here: anything else already pending in these lanes is left for the real crawler.
    q = ",".join("?" * len(pages))
    parked = conn.execute(f"UPDATE urls SET state='parked_offline_proof' WHERE state='pending' AND url NOT IN ({q})", tuple(pages)).rowcount
    try:
        result = asyncio.run(engine.crawl(60, max_fetches=len(pages)))
    finally:
        conn.execute("UPDATE urls SET state='pending' WHERE state='parked_offline_proof'")
    states = finalize(conn, cfg.today)
    conn.execute("UPDATE runs SET ended_at=?, status='ok' WHERE id=?", (time.time(), run_id))
    found = [dict(r) for r in conn.execute(
        "SELECT o.name, o.country, o.state, o.status, o.start_date, o.end_date, o.lane, u.url FROM opportunities o "
        "JOIN opportunity_sources s ON s.opportunity_id=o.id JOIN urls u ON u.id=s.url_id WHERE u.url IN (%s)" % q, tuple(pages))]
    print(json.dumps({"today": cfg.today.isoformat(), "already_known_urls": known, "parked_other_urls": parked, "crawl": result,
                      "opportunities_before": before, "opportunities_after": conn.execute("SELECT COUNT(*) FROM opportunities").fetchone()[0],
                      "found": found}, indent=1, default=str))
    conn.close()


if __name__ == "__main__":
    main()
