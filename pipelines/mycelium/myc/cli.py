"""python -m myc <command>   (run from pipelines/mycelium; MYC_DB names the isolated database file)

  baseline --hosts FILE [--urls FILE] --source NAME   load what existing pipelines already list (one per line)
  seed --file FILE                                    add seed URLs (one per line, # comments)
  run [--max-requests N] [--max-hops N] [--site-budget N] [--minutes M]   explore; stop any time, run again to resume
  status                                              counts
  report [--out FILE]                                 measured results as JSON
  export --out FILE [--new-only]                      findpitches-discovery-export-v1 records for the catalogue's /imports

The producer's code is imported from MYC_PRODUCER (default: ../../producer/fp-discovery-lab). Mycelium never opens
the producer's database or export. Its page cache goes next to MYC_DB.
"""
from __future__ import annotations

import argparse
import asyncio
import datetime as dt
import json
import os
import sys
import time
from pathlib import Path

from . import __version__, store

HERE = Path(__file__).resolve().parent.parent


def _producer():
    p = Path(os.environ.get("MYC_PRODUCER", HERE.parent.parent / "producer" / "fp-discovery-lab")).resolve()
    if str(p) not in sys.path:
        sys.path.insert(0, str(p))


def _db():
    path = os.environ.get("MYC_DB")
    if not path:
        raise SystemExit("set MYC_DB to the experiment's own database file (never the producer's)")
    return Path(path)


def _lines(file):
    return [l.strip() for l in Path(file).read_text(encoding="utf-8").splitlines() if l.strip() and not l.startswith("#")]


def cmd_baseline(args):
    _producer()
    from fpd.urlutil import reg_domain
    conn = store.connect(_db())
    n = u = 0
    if args.hosts:
        for h in _lines(args.hosts):
            n += conn.execute("INSERT OR IGNORE INTO baseline_hosts VALUES (?,?)", (reg_domain(h), args.source)).rowcount
    if args.urls:
        for x in _lines(args.urls):
            u += conn.execute("INSERT OR IGNORE INTO baseline_urls VALUES (?,?)", (store.url_key(x), args.source)).rowcount
            n += conn.execute("INSERT OR IGNORE INTO baseline_hosts VALUES (?,?)", (reg_domain(x), args.source)).rowcount
    conn.execute("UPDATE sites SET known=1 WHERE host IN (SELECT host FROM baseline_hosts)")
    print(json.dumps({"hosts_added": n, "urls_added": u, "baseline_hosts": conn.execute("SELECT COUNT(*) FROM baseline_hosts").fetchone()[0],
                      "baseline_urls": conn.execute("SELECT COUNT(*) FROM baseline_urls").fetchone()[0]}))


def _explorer(conn, limits):
    _producer()
    from fpd.config import Config
    from fpd.fetch import Fetcher
    from .engine import Explorer
    data = _db().parent
    cfg = Config(data_dir=data, db_path=_db(), snapshot_path=None,
                 user_agent="FPDiscoveryLab/0.1 (+research prototype; respects robots.txt)", concurrency=limits.concurrency)
    fetcher = Fetcher(cfg)
    return Explorer(conn, fetcher, limits), fetcher


def cmd_seed(args):
    from .engine import Limits
    conn = store.connect(_db())
    ex, fetcher = _explorer(conn, Limits())
    added = sum(ex.seed(u) for u in _lines(args.file))
    asyncio.run(fetcher.close())
    print(json.dumps({"seeds_added": added, "pending": conn.execute("SELECT COUNT(*) FROM pages WHERE state='pending'").fetchone()[0]}))


def cmd_run(args):
    from .engine import Limits
    conn = store.connect(_db())
    limits = Limits(args.max_requests, args.max_hops, args.site_budget, args.concurrency, args.minutes * 60)

    async def go():
        ex, fetcher = _explorer(conn, limits)
        try:
            return await ex.run()
        finally:
            await fetcher.close()
    print(json.dumps(asyncio.run(go())))


def summary(conn) -> dict:
    q = lambda s, *a: conn.execute(s, a).fetchall()  # noqa: E731
    one = lambda s, *a: conn.execute(s, a).fetchone()[0]  # noqa: E731
    opp = "SELECT COUNT(*) FROM opportunities WHERE "
    return {
        "mycelium_version": __version__, "generated_at": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "baseline": {"hosts": one("SELECT COUNT(*) FROM baseline_hosts"), "urls": one("SELECT COUNT(*) FROM baseline_urls")},
        "runs": [dict(r) for r in q("SELECT id, requests, ROUND(ended-started) AS seconds FROM runs")],
        "pages": {r[0]: r[1] for r in q("SELECT state, COUNT(*) FROM pages GROUP BY 1")},
        "fetch_errors": {r[0]: r[1] for r in q("SELECT substr(error,1,24), COUNT(*) FROM pages WHERE state IN ('failed','skipped') GROUP BY 1 ORDER BY 2 DESC LIMIT 8")},
        "sites": {"seen": one("SELECT COUNT(*) FROM sites"), "seeds": one("SELECT COUNT(*) FROM sites WHERE seed=1"),
                  "fetched": one("SELECT COUNT(*) FROM sites WHERE pages_fetched>0"),
                  "not_in_baseline": one("SELECT COUNT(*) FROM sites WHERE known=0"),
                  "trader_relevant": one("SELECT COUNT(*) FROM sites WHERE relevant=1"),
                  "trader_relevant_not_in_baseline": one("SELECT COUNT(*) FROM sites WHERE relevant=1 AND known=0"),
                  "trader_relevant_found_by_following_links": one("SELECT COUNT(*) FROM sites WHERE relevant=1 AND seed=0"),
                  "by_hops": {r[0]: {"seen": r[1], "fetched": r[2], "relevant": r[3]} for r in
                              q("SELECT hops, COUNT(*), SUM(pages_fetched>0), SUM(relevant) FROM sites GROUP BY 1")}},
        "graph": {"edges": one("SELECT COUNT(*) FROM edges"), "by_relation": {r[0]: r[1] for r in q("SELECT relation, COUNT(*) FROM edges GROUP BY 1")}},
        "opportunities": {
            "total": one(opp + "1"), "standing_routes": one(opp + "standing=1"), "dated_events": one(opp + "standing=0"),
            "on_council_sites": one(opp + "council=1"),
            "from_sources_not_in_baseline": one(opp + "new_source=1"),
            "new_pages_on_known_sources": one(opp + "new_source=0 AND new_url=1"),
            "already_listed_page": one(opp + "new_url=0"),
            "source_sites_with_an_opportunity": one("SELECT COUNT(DISTINCT host) FROM opportunities"),
            "new_source_sites_with_an_opportunity": one("SELECT COUNT(DISTINCT host) FROM opportunities WHERE new_source=1"),
            "by_kind": {r[0]: r[1] for r in q("SELECT kind, COUNT(*) FROM opportunities GROUP BY 1")},
            "by_hops": {r[0]: r[1] for r in q("SELECT hops, COUNT(*) FROM opportunities GROUP BY 1")},
            "found_on_non_seed_sites": one(opp + "host IN (SELECT host FROM sites WHERE seed=0)"),
        },
        "requests_per_opportunity": round(one("SELECT COALESCE(SUM(requests),0) FROM runs") / max(1, one(opp + "1")), 1),
    }


def cmd_status(args):
    print(json.dumps(summary(store.connect(_db())), indent=1))


def cmd_report(args):
    conn = store.connect(_db())
    rep = summary(conn)
    rep["opportunity_list"] = [dict(r) for r in conn.execute(
        "SELECT title, organiser, host, kind, standing, council, state, event_start, hops, path, new_source, new_url, evidence "
        "FROM opportunities ORDER BY new_source DESC, hops DESC, host")]
    text = json.dumps(rep, indent=1)
    if args.out:
        Path(args.out).write_text(text + "\n", encoding="utf-8")
    print(text)


def record(o) -> dict:
    """One opportunity as a findpitches-discovery-export-v1 record (the fields the catalogue contract reads)."""
    iso = lambda t: dt.datetime.fromtimestamp(t, dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")  # noqa: E731
    return {
        "schema_version": "findpitches-discovery-export-v1", "opportunity_id": o["id"], "channel": "current",
        "lifecycle_event": "NEW", "export_readiness": "READY", "country_code": o["country"],
        # A bare "Street trading" says nothing in a list of 200 councils: name the body it belongs to.
        "event_name": display_title(o),
        "organiser": o["organiser"], "location": None, "venue": None, "locality": None, "region": None, "region_code": None,
        "opportunity_type": "street_trading" if o["kind"] == "street_trading" else "market" if o["kind"] == "market" else None,
        "event_types": [], "vendor_categories": [], "application_state": o["state"], "recurring": True if o["standing"] else None,
        "event_start": o["event_start"], "event_end": o["event_end"], "application_deadline": o["deadline"],
        "source_url": o["url"], "application_url": o["application_url"], "application_routes": [],
        "discovery_source": "other", "discovery_source_detail": ("mycelium hop " + str(o["hops"]) + ": " + (o["path"] or ""))[:110],
        "discovery_strategy": "other", "source_type": "council_site" if o["council"] else "organiser_site",
        "first_seen": iso(o["first_seen"]), "last_seen": iso(o["last_checked"]), "last_checked": iso(o["last_checked"]),
        "evidence": {"relevance": [o["quote"]] if o["quote"] else [], "state": o["quote"], "dates": []},
    }


GENERIC_TITLE = __import__("re").compile(r"^(?:street trading(?: and pedlars)?|street trading (?:licen[cs]es?|consents?|permits?)|markets?|"
                                         r"become a (?:market )?trader|market (?:traders?|stalls?|pitches)|apply|licen[cs]es?)$", __import__("re").I)
NOT_A_ROUTE = __import__("re").compile(r"trading standards|^q\d+|^what is|pedlar|\bsports?\b|football|public notice|newsroom|/news/|"
                                       r"\bparking\b|\bbusk|\bto (?:move|improve|close|reopen)\b|\bfees? https?://", __import__("re").I)
TRADER_WORD = __import__("re").compile(r"trad|market|stall|pitch|consent|vendor", __import__("re").I)
KIND_LABEL = {"street_trading": "Street trading", "market": "Market trading"}


def display_title(o) -> str:
    """Some council templates put a breadcrumb or the council's name in the main heading. A title that does not
    mention trading at all is replaced by the kind of route and the body it belongs to."""
    t = o["title"].strip()
    if o["standing"] and not TRADER_WORD.search(t) and o["kind"] in KIND_LABEL:
        return f'{KIND_LABEL[o["kind"]]} - {o["organiser"] or o["host"]}'
    if GENERIC_TITLE.match(t) or len(t) < 28 and not __import__("re").search(r"council|borough|city|county|district", t, __import__("re").I):
        return f'{t} - {o["organiser"] or o["host"]}'
    return t


def best_per_site(rows) -> list:
    """Councils often spread one route over several pages (guide parts, form, fees). Keep one record per site and
    kind: the page with the most evidence, preferring one whose title says apply/application. Dated events are kept."""
    def score(o):
        return (len(json.loads(o["evidence"] or "[]")) + (2 if __import__("re").search(r"appl|book|become", o["title"], __import__("re").I) else 0)
                - 0.1 * o["url"].count("/"))
    best, out = {}, []
    for o in rows:
        if NOT_A_ROUTE.search(o["title"] + " " + o["url"]):
            continue
        if not o["standing"]:
            out.append(o)
            continue
        k = (o["host"], o["kind"])
        if k not in best or score(o) > score(best[k]):
            best[k] = o
    return out + list(best.values())


def cmd_export(args):
    conn = store.connect(_db())
    where = "WHERE new_url=1" if args.new_only else ""
    rows = best_per_site(conn.execute(f"SELECT * FROM opportunities {where} ORDER BY id").fetchall())
    with open(args.out, "w", encoding="utf-8", newline="\n") as f:
        for o in rows:
            f.write(json.dumps(record(o), ensure_ascii=False, sort_keys=True) + "\n")
    print(json.dumps({"exported": len(rows), "file": args.out, "sites": len({o["host"] for o in rows}),
                      "from_sites_not_in_baseline": sum(o["new_source"] for o in rows),
                      "sites_not_in_baseline": len({o["host"] for o in rows if o["new_source"]}),
                      "by_kind": {k: sum(1 for o in rows if o["kind"] == k) for k in sorted({o["kind"] for o in rows})}}))


def main(argv=None):
    p = argparse.ArgumentParser(prog="myc")
    sub = p.add_subparsers(dest="cmd", required=True)
    b = sub.add_parser("baseline"); b.add_argument("--hosts"); b.add_argument("--urls"); b.add_argument("--source", required=True)
    b.set_defaults(func=cmd_baseline)
    s = sub.add_parser("seed"); s.add_argument("--file", required=True); s.set_defaults(func=cmd_seed)
    r = sub.add_parser("run")
    r.add_argument("--max-requests", type=int, default=300); r.add_argument("--max-hops", type=int, default=2)
    r.add_argument("--site-budget", type=int, default=10); r.add_argument("--concurrency", type=int, default=6)
    r.add_argument("--minutes", type=float, default=30)
    r.set_defaults(func=cmd_run)
    sub.add_parser("status").set_defaults(func=cmd_status)
    rp = sub.add_parser("report"); rp.add_argument("--out"); rp.set_defaults(func=cmd_report)
    e = sub.add_parser("export"); e.add_argument("--out", required=True); e.add_argument("--new-only", action="store_true")
    e.set_defaults(func=cmd_export)
    args = p.parse_args(argv)
    args.func(args)
