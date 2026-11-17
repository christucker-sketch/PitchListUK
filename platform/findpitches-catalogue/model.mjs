// FindPitches catalogue: one mutable row per opportunity.
//
// The catalogue answers one question for a trader: "where can I apply to trade,
// and how?". That covers evergreen routes (council street-trading consents,
// standing market pitch applications, concessions), recurring markets and dated
// events alike. A listing is published when it is a usable route that we have
// seen working recently; it is suppressed by plain, explainable rules.
//
// Pure functions only. No I/O.
import { assess } from './assess.mjs';

export const COUNTRIES = ['GB', 'US', 'CA', 'AU', 'NZ', 'IE', 'FR', 'SG', 'HK'];
export const KINDS = ['evergreen', 'recurring', 'dated'];
export const SITE_TYPES = ['christmas_market', 'holiday_market', 'food_festival', 'festival', 'market', 'street_trading', 'show', 'concession', 'event', 'sport'];
// States under which a trader can act today.
export const USABLE_STATES = ['OPEN_NOW', 'ROLLING', 'ENQUIRY_AVAILABLE', 'UPCOMING_NOT_OPEN'];
export const STATES = [...USABLE_STATES, 'CLOSED_CURRENT_CYCLE', 'HISTORICAL', 'UNKNOWN', 'NOT_RELEVANT'];

// How long a listing may stay published without anyone (the discovery producer
// or our own link check) seeing its source working.
export const STALE_AFTER_DAYS = { evergreen: 120, recurring: 120, dated: 60 };
// Routine recheck interval when the last check was fine.
export const RECHECK_DAYS = { evergreen: 30, recurring: 30, dated: 7 };
export const NEAR_EVENT_DAYS = 14;
// Imports that are loaded once and never re-delivered. A live pipeline's record
// for the same page takes such a listing over (store.upsertListing).
export const HISTORICAL_ORIGINS = ['mk1', 'v3'];
export const NEAR_EVENT_RECHECK_DAYS = 2;
// A source must be reported gone (404/410) this many consecutive times before
// the listing is withdrawn. One bad day does not remove a listing.
export const GONE_CONFIRMATIONS = 2;

const DAY = 86400000;
export const day = iso => String(iso ?? '').slice(0, 10);
export const addDays = (iso, n) => new Date(Date.parse(iso) + n * DAY).toISOString();
// The day against which a listing's dates lapse. Midnight UTC is the afternoon
// of the same day in North America, so a deadline or event there gets one
// further day before it counts as past. `now` is an ISO time or YYYY-MM-DD.
const WEST_OF_UTC = ['US', 'CA'];
export const lapseDay = (country, now) => day(WEST_OF_UTC.includes(country) ? addDays(now, -1) : now);
const isDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
const clean = value => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '') || null;

export const slug = value => String(value ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

const DISCUSSION_HOSTS = /(?:^|\.)(?:reddit\.com|youtube\.com|youtu\.be|tiktok\.com|x\.com|twitter\.com|pinterest\.[a-z.]+)$/;
const TRACKING = /^(utm_[a-z]+|fbclid|gclid|mc_cid|mc_eid|ref|source)$/i;

// A public https URL on a real hostname, or null. Used for every stored route
// and before every outbound check.
export function publicUrl(value) {
  if (typeof value !== 'string' || value.length > 2000) return null;
  let url;
  try { url = new URL(value.trim()); } catch { return null; }
  if (url.protocol === 'http:') url.protocol = 'https:';
  if (url.protocol !== 'https:' || url.username || url.password) return null;
  const host = url.hostname.toLowerCase();
  if (!host.includes('.') || /^[\d.]+$/.test(host) || host.includes(':') || /(^|\.)(localhost|local|internal|invalid|test|example)$/.test(host)) return null;
  return url.toString();
}

// Two titles describe the same opportunity when most of the distinctive words
// of the shorter one appear in the other. Used before one source's record is
// matched to another source's listing on the same page: a page can carry two
// different opportunities, and an unsure match must not merge or retitle them.
const TITLE_NOISE = new Set(['the', 'and', 'for', 'our', 'your', 'with', 'from', 'apply', 'application', 'applications', 'form', 'forms', 'information', 'info', 'council', 'city', 'borough', 'district', 'county', 'town', 'page', 'home']);
const titleWords = title => new Set(slug(title).split('-').filter(w => w.length > 2 && !TITLE_NOISE.has(w)));
export function sameTitle(a, b) {
  const x = titleWords(a), y = titleWords(b);
  if (!x.size || !y.size) return false;
  let shared = 0;
  for (const word of x) if (y.has(word)) shared++;
  return shared / Math.min(x.size, y.size) >= 0.6;
}

// Stable form of a URL for identity: host without www, no fragment, no
// tracking parameters, no trailing slash. Identifying parameters are kept.
export function canonicalUrl(value) {
  const safe = publicUrl(value);
  if (!safe) return null;
  const url = new URL(safe);
  url.hash = '';
  for (const key of [...url.searchParams.keys()]) if (TRACKING.test(key)) url.searchParams.delete(key);
  url.searchParams.sort();
  const path = url.pathname.replace(/\/+$/, '');
  const query = url.searchParams.toString();
  return url.hostname.toLowerCase().replace(/^www\./, '') + path + (query ? '?' + query : '');
}

export const hostOf = value => { const c = canonicalUrl(value); return c ? c.split(/[/?]/)[0] : null; };

export async function sha256(value) {
  const bytes = new TextEncoder().encode(typeof value === 'string' ? value : JSON.stringify(value));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

export function kindOf({ event_start, event_end, recurring }) {
  if (recurring === true) return 'recurring';
  return isDate(event_start) || isDate(event_end) ? 'dated' : 'evergreen';
}

// Normalise any candidate (from an importer or the producer feed) into the
// listing shape. Returns {listing} or {rejected: reason}. The only hard
// requirements are the ones without which a trader cannot use the listing.
// The source site is a paid field, and titles and organiser names are public.
// Some sources give the site's own hostname as the organiser, or append it to
// the page title ("Start a market | Province.example.ca"). Neither may reach the public
// text: a bare hostname is not an organiser name, and the suffix is dropped.
const HOSTNAME = /^(?:www\d*\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/i;
const HOST_SUFFIX = /\s*[|–—:-]\s*(?:www\d*\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}\s*$/i;
export const withoutHost = value => { let v = clean(value); while (v && HOST_SUFFIX.test(v)) v = clean(v.replace(HOST_SUFFIX, '')); return v && !HOSTNAME.test(v) ? v : null; };

export function normalise(candidate) {
  const country = String(candidate.country ?? '').toUpperCase();
  if (!COUNTRIES.includes(country)) return { rejected: 'unsupported_country' };
  const title = withoutHost(candidate.title);
  if (!title || title.length < 3) return { rejected: 'missing_title' };
  const source_url = publicUrl(candidate.source_url), application_url = publicUrl(candidate.application_url);
  if (!source_url && !application_url) return { rejected: 'missing_route' };
  // A discussion thread or video is where an opportunity was mentioned, not a route to apply.
  if (DISCUSSION_HOSTS.test(hostOf(source_url ?? application_url) ?? '') && DISCUSSION_HOSTS.test(hostOf(application_url ?? source_url) ?? '')) return { rejected: 'discussion_site_is_not_a_route' };
  const event_start = isDate(candidate.event_start) ? candidate.event_start : null;
  const event_end = isDate(candidate.event_end) ? candidate.event_end : null;
  const kind = kindOf({ event_start, event_end, recurring: candidate.recurring });
  const state = STATES.includes(candidate.application_state) ? candidate.application_state : 'UNKNOWN';
  const number = v => (Number.isFinite(v) ? v : null);
  const lat = number(candidate.lat), lng = number(candidate.lng);
  const listing = {
    country, kind, title: title.slice(0, 300),
    type: SITE_TYPES.includes(candidate.type) ? candidate.type : null,
    organiser: withoutHost(candidate.organiser)?.slice(0, 200) ?? null,
    organiser_type: clean(candidate.organiser_type),
    location: clean(candidate.location)?.slice(0, 300) ?? null,
    locality: clean(candidate.locality), region: clean(candidate.region), region_code: clean(candidate.region_code),
    lat: lat !== null && lng !== null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? lat : null,
    lng: lat !== null && lng !== null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? lng : null,
    coordinate_precision: clean(candidate.coordinate_precision),
    event_start, event_end: event_end ?? (kind === 'dated' ? event_start : null),
    application_deadline: isDate(candidate.application_deadline) ? candidate.application_deadline : null,
    application_state: state,
    source_url: source_url ?? application_url, application_url: application_url ?? source_url,
    sells: [...new Set((candidate.sells ?? []).filter(s => ['food', 'craft', 'market', 'general'].includes(s)))].sort(),
    origin: clean(candidate.origin) ?? 'unknown', origin_ref: clean(candidate.origin_ref),
    // Provenance only: never part of the customer content or its hash.
    discovery_source: clean(candidate.discovery_source)?.slice(0, 60) ?? null,
    discovery_detail: clean(candidate.discovery_detail)?.slice(0, 120) ?? null,
    source_checked_at: Number.isFinite(Date.parse(candidate.source_checked_at)) ? new Date(candidate.source_checked_at).toISOString() : null,
  };
  listing.source_host = hostOf(listing.source_url);
  // Identity: the page that describes the opportunity, plus its date for dated
  // events (one organiser page can carry many dated markets).
  listing.url_key = [country, canonicalUrl(listing.source_url), kind === 'dated' ? event_start ?? event_end : ''].join('|');
  listing.title_key = slug(title).slice(0, 120);
  return { listing };
}

// The fields a customer sees. A change here is a real change; anything else
// (timestamps, check bookkeeping) is not and must not create new data.
export const CONTENT_FIELDS = ['country', 'kind', 'type', 'title', 'organiser', 'organiser_type', 'location', 'locality', 'region', 'region_code', 'lat', 'lng', 'coordinate_precision', 'event_start', 'event_end', 'application_deadline', 'application_state', 'source_url', 'application_url', 'sells'];
export const contentHash = listing => sha256(CONTENT_FIELDS.map(f => listing[f] ?? null));

// Publish or suppress, with a single reason. `today` is YYYY-MM-DD.
export function decide(listing, now) {
  const today = lapseDay(listing.country, now);
  const no = reason => ({ publish: false, reason });
  if (listing.review === 'rejected') return no('operator_rejected');
  if (!listing.title) return no('missing_title');
  if (!publicUrl(listing.application_url) && !publicUrl(listing.source_url)) return no('missing_route');
  const end = listing.event_end ?? listing.event_start;
  if (listing.kind === 'dated' && end && end < today) return no('event_ended');
  if (listing.application_deadline && listing.application_deadline < today && listing.application_state !== 'ROLLING') return no('deadline_passed');
  if (!USABLE_STATES.includes(listing.application_state) && listing.review !== 'approved') return no('not_open_to_traders');
  if (listing.last_check_result === 'closed_signal') return no('source_says_closed');
  if (listing.last_check_result === 'wrong_country') return no('wrong_country');
  if (listing.last_check_result === 'gone' && (listing.check_failures ?? 0) >= GONE_CONFIRMATIONS) return no('source_gone');
  const seen = Date.parse(listing.source_checked_at ?? '');
  if (!Number.isFinite(seen)) return no('never_checked');
  if (Date.parse(now) - seen > STALE_AFTER_DAYS[listing.kind] * DAY) return no('stale_unchecked');
  // Is it a genuine trader opportunity at all? Judged on the listing's own content, here, so that no
  // source check or pipeline delivery can publish a listing this says no to. An operator approval stands.
  if (listing.review !== 'approved') {
    const judged = assess(listing, now);
    if (judged.verdict !== 'publish') return no((judged.verdict === 'reject' ? 'not_trader_route:' : 'ambiguous:') + judged.reason);
  }
  return { publish: true, reason: null };
}

// When to look at the source again after a check outcome.
export function nextCheck(listing, outcome, now) {
  if (outcome === 'ok' || outcome === 'closed_signal' || outcome === 'wrong_country') {
    const soon = [listing.event_start, listing.application_deadline].filter(Boolean).some(d => {
      const gap = (Date.parse(d + 'T12:00:00Z') - Date.parse(now)) / DAY;
      return gap >= -1 && gap <= NEAR_EVENT_DAYS;
    });
    return addDays(now, listing.kind === 'dated' && soon ? NEAR_EVENT_RECHECK_DAYS : RECHECK_DAYS[listing.kind]);
  }
  // gone or transient: back off 1, 2, 4, 7, 7... days. The listing stays
  // published meanwhile unless decide() says otherwise.
  const failures = (listing.check_failures ?? 0) + 1;
  return addDays(now, Math.min(7, 2 ** (failures - 1)));
}

// Listings that are the same event with several application forms (for
// example separate food / craft / sponsor forms) are shown as one opportunity.
export function eventKey(listing) {
  if (listing.kind !== 'dated' || !listing.organiser || !listing.location || !listing.event_start) return null;
  return [listing.country, slug(listing.organiser), listing.event_start, slug(listing.location)].join('|');
}
