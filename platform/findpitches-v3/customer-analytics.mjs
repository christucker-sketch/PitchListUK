// First-party statistics for findpitches.com (16 Dec 2026, Phase 1 of the US acquisition work).
//
// What it answers: how many visits arrive (by country, source and landing page), what people search for and how
// often a search finds nothing, which listings are opened, how often the paywall is seen, and how many sign-ups and
// checkouts follow. Sign-ups, checkouts and subscriptions themselves are read from the account tables, not from here.
//
// Anonymous by design, like PitchList's statistics since 26 Nov 2026:
//   - no cookie, no browser storage and no identifier of any kind; events cannot be linked to each other or to a person;
//   - no IP address and no browser string is kept: only the country (from Cloudflare) and a device class;
//   - no account link: signed-in administrators are left out, other accounts are not recorded as such;
//   - every property is allowlisted and validated; free text is limited to search places, reduced first
//     (a full UK postcode keeps only its district, a ZIP+4 only its five digits, anything address-like is dropped).
// A visit is counted when a page is opened from outside the site (an "entry"), not by recognising a visitor.
// Automated traffic is excluded and counted separately, so the exclusions can be checked.
// Recording is on only when V3_ANALYTICS_ENABLED is "true" (after the privacy notice says so).
import { stmt } from './customer-security.mjs';

export const RAW_DAYS = 90, DAILY_DAYS = 760;
export const enabled = env => env?.V3_ANALYTICS_ENABLED === 'true';

const MARKET = /^[A-Z]{2}$/;
const v = {
  market: x => typeof x === 'string' && MARKET.test(x) ? x : undefined,
  bool: x => typeof x === 'boolean' ? x : undefined,
  int: x => Number.isSafeInteger(x) && x >= 0 && x <= 1e7 ? x : undefined,
  num: x => typeof x === 'number' && Number.isFinite(x) && x >= 0 && x <= 1e5 ? Math.round(x * 10) / 10 : undefined,
  slug: x => typeof x === 'string' && /^[a-z0-9_:-]{1,40}$/.test(x) ? x : undefined,
  id: x => typeof x === 'string' && /^ent_[a-f0-9]{32}$/.test(x) ? x : undefined,
  host: x => typeof x === 'string' ? cleanHost(x) || undefined : undefined,
  // Campaign tags: short words only (no @, no long numbers such as phone numbers).
  tag: x => typeof x === 'string' && /^[A-Za-z0-9 _.+-]{1,60}$/.test(x) && !/\d{6,}/.test(x) ? x.toLowerCase() : undefined,
  q: x => typeof x === 'string' ? placeQuery(x) : undefined,
  oneOf: (...ok) => x => ok.includes(x) ? x : undefined,
};
// Every event the site may record, with the properties it may carry. Anything else is dropped.
export const EVENTS = Object.freeze({
  page_view: { market: v.market, market_source: v.oneOf('url', 'pref', 'default', 'country'), ref: v.host, utm_source: v.tag, utm_medium: v.tag, utm_campaign: v.tag, lang: v.oneOf('en', 'de', 'fr'), page: v.slug },
  home_search_submitted: { market: v.market, has_location: v.bool, what: v.slug },
  search_submitted: { market: v.market, has_location: v.bool, radius_km: v.num, sells: v.slug, when: v.slug },
  search_results: { market: v.market, trigger: v.oneOf('initial', 'search', 'filter', 'sort', 'month', 'suggestion'), total: v.int, location_kind: v.oneOf('none', 'point', 'region', 'ambiguous', 'unresolved', 'unknown', 'error'), precision: v.slug, radius_km: v.num, q: v.q, coverage: v.slug },
  filters_changed: { changed: v.slug },
  sort_changed: { sort: v.slug },
  view_changed: { view: v.slug },
  results_loaded_more: { page: v.int },
  opportunity_opened: { id: v.id, market: v.market, from: v.slug, locked: v.bool },
  application_clicked: { id: v.id },
  source_clicked: { id: v.id },
  opportunity_saved: {}, opportunity_unsaved: {},
  alert_created: { market: v.market, frequency: v.slug }, alert_updated: {}, alert_deleted: {},
  upgrade_viewed: { context: v.slug, market: v.market },
  checkout_started: { plan: v.slug, market: v.market },
  signin_link_requested: {}, signed_in: {}, signed_out: {},
  market_changed: { from: v.market, to: v.market },
  waitlist_joined: { market: v.market, from: v.slug },
  report_submitted: {},
  seo_page_viewed: { type: v.slug, count: v.int, indexable: v.bool },
});
// Recorded by the server itself (never accepted from a browser).
const SERVER_EVENTS = new Set(['account_created']);

export function cleanHost(value) {
  let h = String(value).trim().toLowerCase();
  if (/^[a-z][a-z0-9+.-]*:\/\//.test(h)) { try { h = new URL(h).hostname; } catch { return ''; } }
  h = h.replace(/^www\./, '');
  return /^(?=.{3,100}$)[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(h) ? h : '';
}
// A search place, reduced so it never identifies a home: a full UK postcode keeps its district (ME15 6AB -> me15),
// a ZIP+4 its five digits; anything with an @, a long number or a leading house number is dropped.
export function placeQuery(value) {
  const s = String(value).normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
  if (!s) return undefined;
  if (s.length > 60 || /[@/\\:]/.test(s) || /\d{6,}/.test(s.replace(/[\s-]/g, '').replace(/^\d{5}-?\d{4}$/, ''))) return undefined;
  const uk = s.match(/^([a-z]{1,2}\d[a-z\d]?) ?\d[a-z]{2}$/); if (uk) return uk[1];
  const zip = s.match(/^(\d{5})(?:-?\d{4})?$/); if (zip) return zip[1];
  if (/^\d+[a-z]?\s+[a-z]/.test(s)) return undefined; // "12 high street", "221b baker street"
  return /^[\p{L}\p{N} ,.'&()-]+$/u.test(s) ? s : undefined;
}

const SEARCH = /(^|\.)(google\.[a-z.]+|bing\.com|duckduckgo\.com|yahoo\.[a-z.]+|ecosia\.org|yandex\.[a-z.]+|baidu\.com|search\.brave\.com|startpage\.com|qwant\.com|aol\.com|ask\.com)$/;
const AI = /(^|\.)(chatgpt\.com|chat\.openai\.com|openai\.com|perplexity\.ai|claude\.ai|gemini\.google\.com|copilot\.microsoft\.com|you\.com|phind\.com)$/;
const SOCIAL = /(^|\.)(facebook\.com|fb\.com|instagram\.com|t\.co|x\.com|twitter\.com|linkedin\.com|lnkd\.in|reddit\.com|pinterest\.[a-z.]+|tiktok\.com|youtube\.com|nextdoor\.(com|co\.uk)|threads\.net|whatsapp\.com)$/;
const EMAIL = /(^|\.)(mail\.google\.com|outlook\.(live|office|office365)\.com|mail\.yahoo\.com|mail\.aol\.com)$/;
// Our own pages, and returning from Stripe checkout (which continues the visit that went there).
const OWN = /(^|\.)(findpitches\.com|stripe\.com)$/;
// Where a page view came from. Campaign tags win; then the referring site; no referrer is "direct".
export function sourceOf(ref, utm = {}) {
  if (utm.utm_medium && /^(cpc|ppc|paid|paidsocial|paid_social|display)$/.test(utm.utm_medium)) return 'paid';
  // AI assistants tag their links themselves (ChatGPT adds utm_source=chatgpt.com) and often send no referrer.
  if (utm.utm_source && AI.test(cleanHost(utm.utm_source) || utm.utm_source)) return 'ai';
  if (utm.utm_source) return 'campaign';
  if (!ref) return 'direct';
  if (OWN.test(ref)) return 'internal';
  if (AI.test(ref)) return 'ai';
  if (EMAIL.test(ref)) return 'email';
  if (SEARCH.test(ref)) return 'organic';
  if (SOCIAL.test(ref)) return 'social';
  if (/(^|\.)pitchlist\.uk$/.test(ref)) return 'pitchlist';
  return 'referral';
}

// Automated traffic: declared robots and tools, our own checks, Cloudflare-verified bots, and requests a browser page
// would never make (cross-site, or not from a page). People using browsers are what is left.
const AUTOMATED = /bot\b|bot\/|crawl|spider|slurp|mediapartners|adsbot|bingpreview|facebookexternalhit|embedly|preview|headless|phantomjs|puppeteer|playwright|selenium|webdriver|lighthouse|pagespeed|chrome-lighthouse|gtmetrix|pingdom|uptime|monitor|statuscake|curl|wget|python|httpie|httpclient|okhttp|go-http|java\/|node-fetch|node\.js|axios|undici|libwww|scrapy|findpitches|^mozilla\/5\.0$|^$/i;
// A robot or tool, by its declared browser string or Cloudflare's verified-bot flag (for page requests, where arriving
// from another site, Google included, is normal).
export const automated = request => AUTOMATED.test(request.headers.get('user-agent') ?? '') || !!(request.cf?.botManagement?.verifiedBot || request.cf?.verifiedBotCategory);
export function exclusion(request) {
  const ua = request.headers.get('user-agent') ?? '';
  if (AUTOMATED.test(ua)) return 'bot';
  const cf = request.cf ?? {};
  if (cf.botManagement?.verifiedBot || cf.verifiedBotCategory) return 'bot';
  const site = request.headers.get('sec-fetch-site');
  if (site && site !== 'same-origin') return 'cross_site';
  return null;
}
export const deviceOf = ua => /ipad|tablet|kindle|silk|playbook|(android(?!.*mobile))/i.test(ua) ? 'tablet' : /mobi|iphone|ipod|android|blackberry|opera mini|iemobile/i.test(ua) ? 'mobile' : 'desktop';
const countryOf = request => { const c = String(request.cf?.country ?? '').toUpperCase(); return MARKET.test(c) && c !== 'XX' && c !== 'T1' ? c : null; };
export const countryGroup = c => c === 'GB' || c === 'US' ? c : c ? 'other' : '';
export function cleanPath(value) {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//')) return null;
  const p = value.split(/[?#]/)[0];
  return p.length <= 200 && /^[A-Za-z0-9/._~%-]*$/.test(p) ? p : null;
}

// Validates one browser event into a row, or returns null. Unknown events and properties are dropped.
export function normalise(request, input, now) {
  const schema = EVENTS[input?.event];
  if (!schema || SERVER_EVENTS.has(input.event)) return null;
  const raw = input.props && typeof input.props === 'object' && !Array.isArray(input.props) ? input.props : {}, props = {};
  for (const [k, check] of Object.entries(schema)) { if (Object.hasOwn(raw, k)) { const x = check(raw[k]); if (x !== undefined && x !== null) props[k] = x; } }
  const row = { at: now, day: now.slice(0, 10), event: input.event, path: cleanPath(input.path), market: props.market ?? null, country: countryOf(request),
    device: deviceOf(request.headers.get('user-agent') ?? ''), source: null, ref_host: null, entry: 0 };
  if (input.event === 'page_view') {
    const ref = props.ref ?? '', own = OWN.test(ref);
    row.source = sourceOf(ref, props); row.entry = own ? 0 : 1; row.ref_host = ref && !own ? ref : null;
    delete props.ref;
  }
  // The searched text is kept only when it was recognised as a place (a postcode district, ZIP, town or city, county or
  // state) or when it matched listings' own locations (public place names). Anything else someone types into the
  // location box (a name, for example) is not kept: only that an unrecognised search was made.
  if (input.event === 'search_results' && props.q !== undefined && !(['point', 'region', 'ambiguous'].includes(props.location_kind) || (props.location_kind === 'unresolved' && props.total > 0))) {
    delete props.q; props.q_unrecognised = true;
  }
  delete props.market;
  row.props = JSON.stringify(props);
  return row;
}

const insert = (db, r) => stmt(db, 'INSERT INTO analytics_events(at,day,event,path,market,country,device,source,ref_host,entry,props) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
  r.at, r.day, r.event, r.path, r.market, r.country, r.device, r.source, r.ref_host, r.entry, r.props).run();
const excluded = (db, day, reason) => stmt(db, "INSERT INTO analytics_daily(day,event,n) VALUES (?,?,1) ON CONFLICT(day,event,market,country,source,dim) DO UPDATE SET n=n+1", day, 'excluded:' + reason).run();

// POST /api/v3/events with an analytics event. isAdmin(request) says whether a signed-in administrator sent it.
// Never throws: measurement must not break a page.
export async function recordBrowserEvent(env, request, input, now, { isAdmin = async () => false } = {}) {
  try {
    if (!enabled(env)) return 'disabled';
    const db = env.V3_CUSTOMER_DB, row = normalise(request, input, now);
    if (!row) return 'invalid';
    const reason = exclusion(request) ?? (await isAdmin(request) ? 'internal' : null);
    if (reason) { await excluded(db, row.day, reason); return reason; }
    await insert(db, row);
    return 'recorded';
  } catch { return 'failed'; }
}
// An event the server observed itself (account_created). Same exclusions; no account identifier is kept.
export async function recordServerEvent(env, request, event, props, now) {
  try {
    if (!enabled(env) || !SERVER_EVENTS.has(event)) return 'invalid';
    const db = env.V3_CUSTOMER_DB, day = now.slice(0, 10);
    if (props?.internal) { await excluded(db, day, 'internal'); return 'internal'; }
    const reason = exclusion(request); if (reason === 'bot') { await excluded(db, day, reason); return reason; }
    await insert(db, { at: now, day, event, path: null, market: v.market(props?.market) ?? null, country: countryOf(request), device: deviceOf(request.headers.get('user-agent') ?? ''), source: null, ref_host: null, entry: 0, props: '{}' });
    return 'recorded';
  } catch { return 'failed'; }
}
export const internalEmail = (env, email) => {
  const e = String(email ?? '').toLowerCase();
  return /@example\.(com|org|net)$/.test(e) || String(env?.V3_ADMIN_EMAILS ?? '').toLowerCase().split(',').map(s => s.trim()).filter(Boolean).includes(e);
};

// Daily totals that outlive the raw events (kept 25 months): visits by country, source and landing page; searches by
// outcome; paywall views by context; every other event by market and country. Rebuilt for a whole day, so re-running is safe.
export async function rollUp(db, day) {
  await stmt(db, "DELETE FROM analytics_daily WHERE day=? AND event NOT LIKE 'excluded:%'", day).run();
  await stmt(db, `INSERT INTO analytics_daily(day,event,market,country,source,dim,n)
    SELECT day, CASE WHEN event='page_view' AND entry=1 THEN 'visit' ELSE event END, COALESCE(market,''),
      CASE WHEN country IN ('GB','US') THEN country WHEN country IS NULL THEN '' ELSE 'other' END, COALESCE(source,''),
      CASE WHEN event='page_view' AND entry=1 THEN COALESCE(path,'')
           WHEN event='search_results' THEN COALESCE(json_extract(props,'$.location_kind'),'') || ':' || CASE WHEN json_extract(props,'$.total')=0 THEN 'zero' ELSE 'found' END
           WHEN event='upgrade_viewed' THEN COALESCE(json_extract(props,'$.context'),'')
           ELSE '' END,
      COUNT(*)
    FROM analytics_events WHERE day=? GROUP BY 1,2,3,4,5,6`, day).run();
}
// Hourly (from the compliance tick): roll up yesterday and the day before, then delete what is past retention.
export async function analyticsTick(env, now) {
  const db = env.V3_CUSTOMER_DB, at = Date.parse(now), dayAgo = n => new Date(at - n * 864e5).toISOString().slice(0, 10);
  for (const d of [dayAgo(2), dayAgo(1)]) await rollUp(db, d);
  const raw = (await stmt(db, 'DELETE FROM analytics_events WHERE rowid IN (SELECT rowid FROM analytics_events WHERE day<? LIMIT 2000)', dayAgo(RAW_DAYS)).run()).meta?.changes ?? 0;
  const daily = (await stmt(db, 'DELETE FROM analytics_daily WHERE rowid IN (SELECT rowid FROM analytics_daily WHERE day<? LIMIT 2000)', dayAgo(DAILY_DAYS)).run()).meta?.changes ?? 0;
  return { raw, daily };
}
