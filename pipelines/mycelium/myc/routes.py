"""Recognising a standing trader route, and deciding which links are worth following.

The producer's classifier is built around dated events: an undated "apply for a market pitch" page is
held back as uncertain because it has no current date. This module answers the narrower question the
catalogue needs for standing routes: is this page, today, a way for a trader to apply to trade?

Pure functions over the producer's parsed Page. No I/O.
"""
from __future__ import annotations

import re
from urllib.parse import urlsplit

# What the page is about (must appear in the title or main heading).
TRADER_INTENT = re.compile(
    r"street[\s-]trading|market\s+(?:trader|trading|stall|pitch)|(?:trader|stall\s?holder|stall|pitch|vendor|exhibitor)s?\s+"
    r"(?:application|enquir|booking|information|opportunit|registration)|become\s+a\s+(?:market\s+)?(?:trader|stall\s?holder)|"
    r"(?:apply|applying|application)\s+(?:for|to)\s+(?:a\s+|an\s+)?(?:market\s+)?(?:stall|pitch|street|trade|trading|be\s+a\s+(?:market\s+)?trader)|"
    r"(?:book|hire|rent)\s+a\s+(?:market\s+)?(?:stall|pitch)|casual\s+trad|trading\s+(?:licen[cs]e|consent|pitch|opportunit)|"
    r"pedlar|mobile\s+(?:catering|trader|trading)|trade\s+(?:at|with)\s+(?:us|our|the)|stalls?\s+(?:for|to)\s+(?:hire|rent|let)|"
    r"concession\s+(?:opportunit|tender|licen[cs]e)|trading\s+(?:at|on|in)\s+(?:the|our)\s+market", re.I)
# Evidence that the page tells a trader how to act.
APPLY_TEXT = re.compile(
    r"\bapply\b|application form|how to apply|apply online|book (?:a|your) (?:stall|pitch)|expression of interest|"
    r"to (?:enquire|register)|contact (?:the|our) (?:markets?|licensing|events?) (?:team|office|manager|department)|"
    r"(?:stall|pitch|licen[cs]e|consent|application) fees?|£\s?\d", re.I)
APPLY_LINK = re.compile(r"apply|application|form|book|register|enquir|licen[cs]e|consent", re.I)
CLOSED = re.compile(
    r"applications?\s+(?:are|is|have|has)\s+(?:now\s+|currently\s+)?(?:closed|been closed)|no longer (?:accepting|taking)\s+(?:applications|traders|stallholders)|"
    r"not (?:currently )?accepting (?:new )?(?:applications|traders)|waiting list is (?:closed|full)|(?:market|scheme) (?:has|is) (?:now )?closed", re.I)
# Pages that mention trading but are not a route.
NOT_A_ROUTE_PATH = re.compile(
    r"/(?:news|blog|press|minutes|agendas?|committees?|meetings?|consultations?|decisions?|democracy|moderngov|planning|"
    r"jobs?|vacanc|privacy|cookies?|foi|complaints?|register-of|public-registers?|enforcement|report-(?:a|an|it))(?:/|$|-)|"
    r"\.(?:pdf|docx?|xlsx?)$|mgConvert|ieListDocuments|ieDecisionDetails", re.I)
NOT_A_ROUTE_TITLE = re.compile(
    r"\b(?:polic(?:y|ies)|consultation|minutes|agenda|committee|register of|prosecut|enforcement|illegal|complain|report (?:a|an)|"
    r"privacy|review of|proposed|designation|resolution|notice of)\b", re.I)
EMAIL = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
UK_POSTCODE = re.compile(r"\b[A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2}\b")
COUNCIL_HOST = re.compile(r"\.gov\.uk$|council|\.gov\.wales$|\.llyw\.cymru$", re.I)

# Internal links worth following when hunting for a route on a site, strongest first.
ROUTE_LINK = re.compile(
    r"street[\s_-]?trading|market[\s_-]?(?:trader|trading|stall|pitch)|stall[\s_-]?holder|become[\s_-]?a[\s_-]?(?:market[\s_-]?)?trader|"
    r"casual[\s_-]?trad|trader[\s_-]?(?:application|info|opportunit|enquir)|book[\s_-]?a[\s_-]?(?:stall|pitch)|pedlar|"
    r"(?:stall|pitch)[\s_-]?(?:application|hire|booking)|trade[\s_-]?(?:at|with)[\s_-]?(?:us|our)|apply[\s_-]?to[\s_-]?trade", re.I)
SECTION_LINK = re.compile(r"\bmarkets?\b|licen[cs]ing|licen[cs]es?\b|business(?:es)?\b|traders?\b|stalls?\b|events?\b|town[\s_-]?centre", re.I)
# External links worth a hop: the anchor, URL or nearby text is about markets, events or trading.
TOPIC = re.compile(
    r"\bmarkets?\b|\bfairs?\b|fayre|festival|\bshows?\b|carnival|trader|stall|street[\s-]food|farmers|artisan|craft|makers|"
    r"town council|parish council|\bbid\b|business improvement|town[\s-]centre|what'?s on|events?", re.I)
NOISE_HOSTS = re.compile(
    r"(?:^|\.)(?:google|gstatic|youtube|youtu|facebook|instagram|twitter|x|linkedin|tiktok|pinterest|whatsapp|apple|microsoft|"
    r"adobe|wikipedia|bbc|nhs|ico|ombudsman|parliament|legislation|ordnancesurvey|royalmail|paypal|eventbrite|ticketsource|"
    r"trustpilot|tripadvisor|booking|airbnb|amazon|ebay|w3|cloudflare|bit|goo|t|wa|mailchi|list-manage|surveymonkey|"
    r"gov|service\.gov|www\.gov)\.(?:com|co\.uk|org|org\.uk|uk|net|ly|gl|me|mp)$", re.I)


def link_priority(text: str, url: str) -> float:
    """0 = do not follow. Used for links inside a site that is being searched for a trader route."""
    hay = f"{text or ''} {urlsplit(url).path}"
    if NOT_A_ROUTE_PATH.search(urlsplit(url).path):
        return 0.0
    if ROUTE_LINK.search(hay):
        return 0.95
    if SECTION_LINK.search(hay):
        return 0.5
    return 0.0


def site_name(page) -> str | None:
    name = (page.og or {}).get("site_name")
    if not name and page.title:
        parts = [p.strip() for p in re.split(r"\s+[|\-–—:]\s+", page.title) if p.strip()]
        name = parts[-1] if len(parts) > 1 else None
    return re.sub(r"\s+", " ", name).strip()[:120] if name else None


def standing_route(page) -> dict | None:
    """Return a description of the standing route on this page, or None."""
    path = urlsplit(page.url).path
    heading = " | ".join(x for x in (page.h1, page.title) if x)
    if not TRADER_INTENT.search(heading) or NOT_A_ROUTE_PATH.search(path) or NOT_A_ROUTE_TITLE.search(page.h1 or page.title or ""):
        return None
    text = page.text or ""
    if len(text) < 200 or CLOSED.search(text[:6000]):
        return None
    applies = [ln for ln in page.links if APPLY_LINK.search(ln.text or "") and TRADER_INTENT.search(f"{ln.text} {ln.context} {heading}")
               and not ln.in_nav and not NOT_A_ROUTE_PATH.search(urlsplit(ln.url).path.replace(".pdf", "").replace(".docx", "").replace(".doc", ""))]
    form = any(f.n_inputs >= 3 and not re.search(r"search|newsletter|subscribe|feedback|cookie|login", f.field_text or "", re.I) for f in page.forms)
    email = EMAIL.search(text)
    how = APPLY_TEXT.search(text)
    evidence = [k for k, v in (("apply_link", applies), ("on_page_form", form), ("contact_email", email), ("apply_text", how)) if v]
    # A route needs something to act on (a link, a form or an address) and wording that says how.
    if not how or not (applies or form or email):
        return None
    title = re.sub(r"\s+", " ", page.h1 or page.title).strip()[:200]
    street = re.search(r"street[\s-]trading|pedlar|mobile\s+(?:catering|trad)|consent", heading, re.I)
    apply_url = next((ln.url for ln in applies if re.search(r"apply|application|form|book", ln.text or "", re.I)), None)
    m = how
    snippet = re.sub(r"\s+", " ", text[max(0, m.start() - 90): m.end() + 110]).strip()
    return {"kind": "street_trading" if street else "market", "title": title, "organiser": site_name(page),
            "application_url": apply_url or page.url, "evidence": evidence, "quote": snippet[:300]}


def looks_british(page) -> bool:
    host = urlsplit(page.url).hostname or ""
    return host.endswith(".uk") or host.endswith(".cymru") or host.endswith(".wales") or host.endswith(".scot") \
        or bool(UK_POSTCODE.search((page.text or "")[:20000]))


def is_council(host: str) -> bool:
    return bool(COUNCIL_HOST.search(host or ""))
