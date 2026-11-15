"""Exploration loop. Resumable: all state is in the store; a stopped run continues where it left off.

Reused from the discovery producer (imported, not copied): the polite fetcher (robots.txt, per-host
delay, size caps), the HTML parser, the URL helpers and the event classifier. Nothing here touches the
producer's database, export or services.

What is different from the producer:
  * every site-to-site link it follows is kept as a graph edge with its relation;
  * a relevant page on ANY site can lead to other sites (the producer only fans out from directories);
  * a site already listed by an existing pipeline is marked known, so novelty is measured, not assumed;
  * an undated page that is a way to apply to trade is a result in its own right (routes.standing_route).
"""
from __future__ import annotations

import asyncio
import datetime as dt
import hashlib
import json
import re
import time
from urllib.parse import urlsplit

from . import routes, store

LOC = re.compile(r"<loc>\s*([^<\s]+)\s*</loc>", re.I)
NOISE = {"google.com", "youtube.com", "youtu.be", "facebook.com", "instagram.com", "twitter.com", "x.com", "linkedin.com",
         "tiktok.com", "pinterest.com", "pinterest.co.uk", "whatsapp.com", "apple.com", "microsoft.com", "adobe.com",
         "wikipedia.org", "bbc.co.uk", "nhs.uk", "ico.org.uk", "parliament.uk", "legislation.gov.uk", "www.gov.uk",
         "service.gov.uk", "royalmail.com", "paypal.com", "eventbrite.co.uk", "eventbrite.com", "ticketsource.co.uk",
         "trustpilot.com", "tripadvisor.co.uk", "tripadvisor.com", "amazon.co.uk", "ebay.co.uk", "w3.org", "bit.ly",
         "mailchi.mp", "list-manage.com", "surveymonkey.com", "surveymonkey.co.uk", "goo.gl", "office.com", "sharepoint.com",
         "what3words.com", "getadobe.com", "browsealoud.com", "recite.me", "reciteme.com", "lgo.org.uk", "police.uk"}
USABLE = ("OPEN_NOW", "ROLLING", "ENQUIRY_AVAILABLE")


class Limits:
    def __init__(self, max_requests=300, max_hops=2, site_budget=10, concurrency=6, seconds=1800):
        self.max_requests, self.max_hops, self.site_budget = max_requests, max_hops, site_budget
        self.concurrency, self.seconds = concurrency, seconds


class Explorer:
    def __init__(self, conn, fetcher, limits: Limits, today: dt.date | None = None, fpd=None):
        self.conn, self.fetcher, self.limits = conn, fetcher, limits
        self.today = today or dt.date.today()
        self.requests = 0
        if fpd is None:  # the producer's components
            from fpd.classify import classify
            from fpd.parse import parse_html
            from fpd.urlutil import canonicalize, is_social, reg_domain, should_skip
            fpd = dict(classify=classify, parse_html=parse_html, canonicalize=canonicalize, is_social=is_social,
                       reg_domain=reg_domain, should_skip=should_skip)
        self.f = dict(fpd)
        base = fpd["reg_domain"]

        def site_of(url_or_host: str) -> str:
            # Welsh and Scottish public bodies sit under gov.wales / gov.scot, which the suffix list treats as one
            # registrable domain. Each body is its own site (experiment 1 merged every Welsh council into "gov.wales").
            rd = base(url_or_host)
            if rd in ("gov.wales", "gov.scot", "llyw.cymru"):
                host = (urlsplit(url_or_host).hostname or url_or_host).lower() if "//" in url_or_host else url_or_host.lower()
                labels = host.split(".")
                n = len(rd.split("."))
                return ".".join(labels[-(n + 1):]) if len(labels) > n else rd
            return rd
        self.f["reg_domain"] = site_of

    # ------------------------------------------------------------------ seeds
    def seed(self, url: str) -> bool:
        c = self.f["canonicalize"](url)
        if not c:
            return False
        host = self.f["reg_domain"](c)
        store.ensure_site(self.conn, host, 0, None, seed=True)
        added = store.add_page(self.conn, c, host, "seed", 1.0, 0, None, "seed", 10 ** 6)
        sp = urlsplit(c)
        store.add_page(self.conn, f"{sp.scheme}://{sp.netloc}/sitemap.xml", host, "sitemap", 0.9, 0, c, "sitemap", 10 ** 6)
        return added

    # ------------------------------------------------------------------ one page
    async def visit(self, row) -> None:
        url, host = row["url"], row["host"]
        try:
            res = await self.fetcher.get(url, max_bytes=4_000_000 if row["purpose"] == "sitemap" else None)
        except Exception as e:  # noqa: BLE001
            self._done(url, "failed", None, f"{type(e).__name__}: {e}"[:200])
            return
        self.requests += 1
        if getattr(res, "robots_blocked", False):
            self._done(url, "skipped", None, "robots")
            return
        if not res.ok:
            self._done(url, "failed", res.status, (res.error or f"http_{res.status}")[:200])
            return
        text = res.text()
        self.conn.execute("UPDATE sites SET pages_fetched=pages_fetched+1 WHERE host=?", (host,))
        if row["purpose"] == "sitemap" or "<urlset" in text[:3000].lower() or "<sitemapindex" in text[:3000].lower():
            self._sitemap(row, text)
            self._done(url, "done", res.status, None, label="sitemap")
            return
        if "html" not in (res.content_type or "").lower() and not text.lstrip()[:15].lower().startswith(("<!doctype", "<html")):
            self._done(url, "done", res.status, None, label="not_html")
            return
        final = self.f["canonicalize"](res.final_url or url) or url
        if self.f["reg_domain"](final) != host:  # redirected to another site: record the hop, do not assess it here
            self._external(row, host, final, "redirect", "redirects_to", relevant=True)
            self._done(url, "done", res.status, None, label="redirected")
            return
        page = self.f["parse_html"](text, final)
        label = self._assess(row, host, page)
        self._links(row, host, page, relevant=label != "none")
        self._done(url, "done", res.status, None, label=label, title=(page.h1 or page.title or "")[:200])

    def _done(self, url, state, http, error, label=None, title=None):
        self.conn.execute("UPDATE pages SET state=?, fetched=?, http=?, error=?, label=?, title=? WHERE url=?",
                          (state, time.time(), http, error, label, title, url))

    # ------------------------------------------------------------------ assessment
    def _assess(self, row, host, page) -> str:
        if not routes.looks_british(page):
            return "none"
        found = "none"
        standing = routes.standing_route(page)
        if standing:
            self._record(row, host, page.url, standing["kind"], True, standing["title"], standing["organiser"], "ROLLING",
                         None, None, None, standing["application_url"], standing["evidence"], standing["quote"])
            found = "standing_route"
        else:
            a = self.f["classify"](page, self.today, hint={"country_weak": "GB", "site_role": "organiser"})
            ex = a.get("extracted") or {}
            if a.get("label") == "actionable" and ex.get("state") in USABLE and (ex.get("country") in (None, "GB")):
                end = ex.get("end_date") or ex.get("start_date")
                if not end or end >= self.today.isoformat():
                    self._record(row, host, page.url, "event", not ex.get("start_date"), ex.get("name") or page.h1 or page.title,
                                 ex.get("organiser") or routes.site_name(page), ex["state"], ex.get("start_date"), ex.get("end_date"),
                                 ex.get("deadline"), ex.get("apply_url") or page.url, a.get("reasons") or [],
                                 (ex.get("state_evidence") or "")[:300])
                    found = "event"
            elif a.get("label") in ("actionable", "uncertain") or (a.get("features") or {}).get("vendor_signal") == "strong":
                found = "trader_related"
        if found != "none":
            self.conn.execute("UPDATE sites SET relevant=1, name=COALESCE(name, ?) WHERE host=?", (routes.site_name(page), host))
        return found

    def _record(self, row, host, url, kind, standing, title, organiser, state, start, end, deadline, apply_url, evidence, quote):
        title = re.sub(r"\s+", " ", title or "").strip()[:200]
        if len(title) < 3:
            return
        oid = "myc1_" + hashlib.sha256(f"{host}|{store.url_key(url)}|{kind}|{start or ''}".encode()).hexdigest()[:20]
        now = time.time()
        site = self.conn.execute("SELECT known, hops FROM sites WHERE host=?", (host,)).fetchone()
        self.conn.execute(
            "INSERT INTO opportunities(id, host, url, kind, standing, title, organiser, council, state, country, event_start, event_end, "
            "deadline, application_url, evidence, quote, hops, path, new_source, new_url, first_seen, last_checked) "
            "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title, state=excluded.state, "
            "application_url=excluded.application_url, evidence=excluded.evidence, quote=excluded.quote, last_checked=excluded.last_checked",
            (oid, host, url, kind, int(bool(standing)), title, organiser, int(routes.is_council(urlsplit(url).hostname or host)), state, "GB",
             start, end, deadline, apply_url, json.dumps(evidence), quote, site["hops"], " > ".join(store.path_to(self.conn, host)),
             int(not site["known"]), int(not store.known_url(self.conn, url)), now, now))

    # ------------------------------------------------------------------ links
    def _links(self, row, host, page, relevant: bool) -> None:
        hops, lim = row["hops"], self.limits
        for ln in page.links:
            u = self.f["canonicalize"](ln.url)
            if not u or self.f["should_skip"](u) or self.f["is_social"](u):
                continue
            dst = self.f["reg_domain"](u)
            if dst == host:
                pr = routes.link_priority(ln.text, u)
                # Section pages (Markets, Licensing, Business) are only worth opening from a seed or section page.
                if pr >= 0.9 or (pr > 0 and row["purpose"] in ("seed", "home", "section")):
                    store.add_page(self.conn, u, host, "route" if pr >= 0.9 else "section", pr, hops, page.url, ln.text, lim.site_budget)
                continue
            self._external(row, host, u, ln.text, None, relevant, context=ln.context)

    def _external(self, row, host, u, anchor, relation, relevant, context=""):
        dst = self.f["reg_domain"](u)
        if dst in NOISE or dst == host:
            return
        hay = f"{anchor or ''} {urlsplit(u).path} {context or ''}"
        strong = bool(routes.ROUTE_LINK.search(f"{anchor or ''} {urlsplit(u).path}"))
        topical = strong or bool(routes.TOPIC.search(hay))
        if not relation:
            relation = "trader_route" if strong else "topical" if topical else "mentions"
        store.add_edge(self.conn, host, dst, relation, row["url"], anchor)
        # Follow only links that are about markets, events or trading, found on a seed or a page that was itself relevant.
        if relation == "mentions" or not (relevant or row["purpose"] == "seed") or row["hops"] + 1 > self.limits.max_hops:
            return
        store.ensure_site(self.conn, dst, row["hops"] + 1, host)
        site = self.conn.execute("SELECT known, hops FROM sites WHERE host=?", (dst,)).fetchone()
        hop = site["hops"]
        novelty = 0.0 if site["known"] else 0.15
        if strong or relation == "redirects_to":
            store.add_page(self.conn, u, dst, "route", 0.8 + novelty - 0.1 * hop, hop, row["url"], anchor, self.limits.site_budget)
        sp = urlsplit(u)
        store.add_page(self.conn, f"{sp.scheme}://{sp.netloc}/", dst, "home", 0.55 + novelty - 0.1 * hop, hop, row["url"], anchor,
                       self.limits.site_budget)

    def _sitemap(self, row, xml: str) -> None:
        host, picked, children = row["host"], 0, 0
        index = "<sitemapindex" in xml[:3000].lower()
        for u in LOC.findall(xml):
            u = self.f["canonicalize"](u.replace("&amp;", "&"))
            if not u or self.f["reg_domain"](u) != host:
                continue
            if index or re.search(r"sitemap[^/]*\.xml", u, re.I):
                if children < 3 and not re.search(r"image|video|news|post|tag|author|media|document|pdf", u, re.I):
                    children += store.add_page(self.conn, u, host, "sitemap", 0.85, row["hops"], row["url"], "child sitemap", 10 ** 6)
                continue
            if picked < 6 and routes.link_priority("", u) >= 0.9:
                picked += store.add_page(self.conn, u, host, "route", 0.92, row["hops"], row["url"], "sitemap", self.limits.site_budget + 6)

    # ------------------------------------------------------------------ loop
    async def run(self) -> dict:
        self.conn.execute("UPDATE pages SET state='pending' WHERE state='leased'")  # a previous run was interrupted
        run_id = self.conn.execute("INSERT INTO runs(started, requests) VALUES (?,0)", (time.time(),)).lastrowid
        deadline, tasks, busy = time.monotonic() + self.limits.seconds, {}, set()
        leased = 0
        while True:
            room = self.limits.concurrency - len(tasks)
            if room > 0 and leased < self.limits.max_requests and time.monotonic() < deadline:
                rows = self.conn.execute("SELECT * FROM pages WHERE state='pending' ORDER BY priority DESC, created LIMIT 200").fetchall()
                for r in rows:
                    if room <= 0 or leased >= self.limits.max_requests:
                        break
                    h = urlsplit(r["url"]).netloc
                    if h in busy:
                        continue
                    self.conn.execute("UPDATE pages SET state='leased', run=? WHERE url=?", (run_id, r["url"]))
                    busy.add(h)
                    tasks[asyncio.create_task(self.visit(r))] = (r["url"], h)
                    room -= 1
                    leased += 1
            if not tasks:
                break
            done, _ = await asyncio.wait(list(tasks), timeout=1.0, return_when=asyncio.FIRST_COMPLETED)
            for t in done:
                url, h = tasks.pop(t)
                busy.discard(h)
                if t.exception():
                    self._done(url, "failed", None, f"task:{t.exception()}"[:200])
        pending = self.conn.execute("SELECT COUNT(*) FROM pages WHERE state='pending'").fetchone()[0]
        self.conn.execute("UPDATE runs SET ended=?, requests=? WHERE id=?", (time.time(), self.requests, run_id))
        return {"run": run_id, "requests": self.requests, "leased": leased, "pending": pending}
