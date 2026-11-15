"""Offline tests: a stub fetcher serves a tiny web. Run from the repository root:
   python -m pytest -q pipelines/mycelium/tests
"""
import asyncio
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "pipelines" / "mycelium"))
sys.path.insert(0, str(ROOT / "producer" / "fp-discovery-lab"))

from fpd.fetch import FetchResult  # noqa: E402
from fpd.parse import parse_html  # noqa: E402
from myc import routes, store  # noqa: E402
from myc.cli import record, summary  # noqa: E402
from myc.engine import Explorer, Limits  # noqa: E402

FILLER = "<p>" + "Our town has a long tradition of markets and independent traders. " * 8 + "</p>"


def html(title, body, h1=None):
    return f"<html><head><title>{title}</title></head><body><h1>{h1 or title}</h1>{FILLER}{body}</body></html>"


WEB = {
    "https://www.oldtown.gov.uk/": html("Oldtown Council", '<a href="/business/licensing">Licensing</a> <a href="/news/1">News</a>'),
    "https://www.oldtown.gov.uk/business/licensing": html("Licensing", '<a href="/business/licensing/street-trading">Street trading consent</a>'),
    "https://www.oldtown.gov.uk/business/licensing/street-trading": html(
        "Street trading consent - Oldtown Council",
        '<p>You need consent to trade in the street. The application fee is £120. To apply, complete the form.</p>'
        '<a href="/forms/street-trading-application">Street trading application form</a>'
        '<p>Our Saturday market is run by <a href="https://www.oldtownmarkets.co.uk/traders">Oldtown Markets - become a trader</a>.</p>'
        '<p>See also the <a href="https://www.example-insurance.co.uk/">insurance provider</a>.</p>', h1="Street trading consent"),
    "https://www.oldtownmarkets.co.uk/traders": html(
        "Become a market trader | Oldtown Markets",
        '<p>We welcome new traders. To apply for a stall email markets@oldtownmarkets.co.uk or apply online. Pitch fees from £25. OL1 2AB</p>'
        '<a href="https://www.oldtownmarkets.co.uk/apply">Apply for a stall</a>'
        '<p>Sister market: <a href="https://www.newvillagefayre.org.uk/">Newvillage Fayre and craft market</a></p>', h1="Become a market trader"),
    "https://www.oldtownmarkets.co.uk/": html("Oldtown Markets", '<a href="/traders">Become a trader</a>'),
    "https://www.newvillagefayre.org.uk/": html("Newvillage Fayre", '<a href="/stallholders">Stallholder information</a>'),
    "https://www.newvillagefayre.org.uk/stallholders": html(
        "Stallholder applications - Newvillage Fayre",
        "<p>Applications are now closed for this year.</p>", h1="Stallholder applications"),
    "https://www.oldtown.gov.uk/news/1": html("Street trading policy consultation", "<p>Have your say. Apply common sense. £5.</p>"),
}


class StubFetcher:
    def __init__(self):
        self.calls = []

    async def get(self, url, check_robots=True, max_bytes=None):
        self.calls.append(url)
        if url in WEB:
            return FetchResult(url=url, final_url=url, status=200, content_type="text/html; charset=utf-8", body=WEB[url].encode())
        return FetchResult(url=url, status=404, error="http_404")


def explore(conn, fetcher, **limits):
    ex = Explorer(conn, fetcher, Limits(**{"max_requests": 50, "max_hops": 2, "site_budget": 10, "concurrency": 2, "seconds": 60, **limits}))
    return ex, asyncio.run(ex.run())


def test_standing_route_rules():
    page = parse_html(WEB["https://www.oldtown.gov.uk/business/licensing/street-trading"], "https://www.oldtown.gov.uk/business/licensing/street-trading")
    r = routes.standing_route(page)
    assert r and r["kind"] == "street_trading" and r["application_url"].endswith("/forms/street-trading-application")
    assert "apply_link" in r["evidence"] and r["organiser"] == "Oldtown Council"
    closed = parse_html(WEB["https://www.newvillagefayre.org.uk/stallholders"], "https://www.newvillagefayre.org.uk/stallholders")
    assert routes.standing_route(closed) is None, "a page that says applications are closed is not a route"
    news = parse_html(WEB["https://www.oldtown.gov.uk/news/1"], "https://www.oldtown.gov.uk/news/1")
    assert routes.standing_route(news) is None, "a consultation or news page is not a route"
    assert routes.link_priority("Street trading consent", "https://x.gov.uk/a") >= 0.9
    assert routes.link_priority("Licensing", "https://x.gov.uk/licensing") == 0.5
    assert routes.link_priority("Council tax", "https://x.gov.uk/council-tax") == 0
    assert routes.link_priority("Street trading minutes", "https://x.gov.uk/committees/street-trading") == 0


def test_follows_the_graph_records_edges_and_measures_novelty(tmp_path):
    conn = store.connect(tmp_path / "m.sqlite")
    conn.execute("INSERT INTO baseline_hosts VALUES ('oldtown.gov.uk','catalogue')")   # the council is already a known source
    conn.execute("INSERT INTO baseline_urls VALUES ('oldtown.gov.uk/some/other/page','catalogue')")
    ex, _ = explore(conn, StubFetcher(), max_requests=0)
    ex.seed("https://www.oldtown.gov.uk/")
    f = StubFetcher()
    _, res = explore(conn, f)
    assert res["pending"] == 0
    opps = {o["host"]: dict(o) for o in conn.execute("SELECT * FROM opportunities")}
    assert set(opps) == {"oldtown.gov.uk", "oldtownmarkets.co.uk"}, "closed fayre and news page produce nothing"
    council, market = opps["oldtown.gov.uk"], opps["oldtownmarkets.co.uk"]
    assert (council["kind"], council["council"], council["new_source"], council["new_url"], council["hops"]) == ("street_trading", 1, 0, 1, 0)
    assert (market["kind"], market["council"], market["new_source"], market["hops"]) == ("market", 0, 1, 1)
    assert market["path"] == "oldtown.gov.uk > oldtownmarkets.co.uk"
    edges = {(e["src"], e["dst"]): e["relation"] for e in conn.execute("SELECT * FROM edges")}
    assert edges[("oldtown.gov.uk", "oldtownmarkets.co.uk")] == "trader_route"
    assert edges[("oldtownmarkets.co.uk", "newvillagefayre.org.uk")] == "topical"
    assert edges[("oldtown.gov.uk", "example-insurance.co.uk")] == "mentions"
    assert not any("example-insurance" in u for u in f.calls), "an off-topic link is recorded but not followed"
    assert any("newvillagefayre" in u for u in f.calls), "a topical link from a relevant page is followed (hop 2)"
    s = summary(conn)
    assert s["opportunities"]["from_sources_not_in_baseline"] == 1 and s["opportunities"]["new_pages_on_known_sources"] == 1
    assert s["sites"]["trader_relevant_found_by_following_links"] >= 1


def test_stop_and_resume_fetches_nothing_twice(tmp_path):
    conn = store.connect(tmp_path / "m.sqlite")
    f = StubFetcher()
    ex, _ = explore(conn, f, max_requests=0)
    ex.seed("https://www.oldtown.gov.uk/")
    _, first = explore(conn, f, max_requests=3)
    assert first["leased"] == 3 and first["pending"] > 0
    conn.execute("UPDATE pages SET state='leased' WHERE url=(SELECT url FROM pages WHERE state='pending' LIMIT 1)")  # killed mid-fetch
    conn.close()
    conn = store.connect(tmp_path / "m.sqlite")  # a new process
    _, second = explore(conn, f)
    assert second["pending"] == 0
    assert len(f.calls) == len(set(f.calls)), "no page fetched twice across the restart"
    assert conn.execute("SELECT COUNT(*) FROM opportunities").fetchone()[0] == 2
    assert conn.execute("SELECT COUNT(*) FROM runs").fetchone()[0] == 3
    # running again with nothing pending does nothing
    before = len(f.calls)
    explore(conn, f)
    assert len(f.calls) == before


def test_hop_limit_and_site_budget(tmp_path):
    conn = store.connect(tmp_path / "m.sqlite")
    f = StubFetcher()
    ex, _ = explore(conn, f, max_requests=0)
    ex.seed("https://www.oldtown.gov.uk/")
    explore(conn, f, max_hops=1)
    assert not any("newvillagefayre" in u for u in f.calls), "hop 2 is not fetched when the limit is 1"
    assert conn.execute("SELECT COUNT(*) FROM sites WHERE host='newvillagefayre.org.uk'").fetchone()[0] == 0
    assert conn.execute("SELECT COUNT(*) FROM edges WHERE dst='newvillagefayre.org.uk'").fetchone()[0] == 1, "the edge is still recorded"


def test_export_is_a_contract_record(tmp_path):
    conn = store.connect(tmp_path / "m.sqlite")
    f = StubFetcher()
    ex, _ = explore(conn, f, max_requests=0)
    ex.seed("https://www.oldtown.gov.uk/")
    explore(conn, f)
    recs = [record(o) for o in conn.execute("SELECT * FROM opportunities ORDER BY host")]
    for r in recs:
        assert r["schema_version"] == "findpitches-discovery-export-v1" and r["opportunity_id"].startswith("myc1_")
        assert r["country_code"] == "GB" and r["application_state"] == "ROLLING" and r["event_start"] is None
        assert r["source_url"].startswith("https://") and r["application_url"].startswith("https://") and r["last_checked"].endswith("Z")
        assert len(r["event_name"]) >= 3 and r["discovery_source_detail"].startswith("mycelium hop ")
        json.dumps(r)
    assert [r["source_type"] for r in recs] == ["council_site", "organiser_site"]
    assert len({r["opportunity_id"] for r in recs}) == 2


def test_welsh_councils_are_separate_sites(tmp_path):
    ex = Explorer(store.connect(tmp_path / "m.sqlite"), StubFetcher(), Limits())
    site = ex.f["reg_domain"]
    assert site("https://www.carmarthenshire.gov.wales/council-services/markets/") == "carmarthenshire.gov.wales"
    assert site("https://www.powys.gov.wales/") == "powys.gov.wales" and site("https://www.guildford.gov.uk/x") == "guildford.gov.uk"
