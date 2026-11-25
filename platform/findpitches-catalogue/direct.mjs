// Directly submitted opportunities (organisers advertising through FindPitches):
//
//   directListingId     the listing id a submission publishes under
//   duplicateMatch      is a direct opportunity the same as another listing?
//   duplicateCandidates the listings an administrator must look at before publishing
//   deliver / classifyDelivery / deliveryStep / verifyLive
//                       the delivery client the customer site uses: idempotent,
//                       retried with back-off, and "live" only once the site
//                       itself serves the expected revision
//
// Pure functions, except deliver(), which makes one HTTP call through the
// fetcher it is given (a service binding in production).
import { sha256, sameTitle, slug, hostOf, detailsOf } from './model.mjs';

export const directListingId = async submissionId => 'ent_' + (await sha256('direct|' + submissionId)).slice(0, 32);

// ---------------------------------------------------------------------------
// Duplicates between a direct opportunity and discovered listings.
//
//   strong    same opportunity: same title, compatible dates, and the same
//             website or place. A direct submission is not published over a
//             strong match the administrator has not looked at; a discovered
//             record that strongly matches a direct listing is not listed again.
//   possible  shares enough to deserve a look; published, and flagged.
//
// Nothing is merged automatically: the administrator either takes the existing
// listing over (keeping its URL) or confirms the two are different.

// Hosts that carry many unrelated organisers' pages: sharing one proves nothing.
const SHARED_HOSTS = ['facebook.com', 'instagram.com', 'x.com', 'twitter.com', 'linktr.ee', 'eventbrite.com', 'eventbrite.co.uk', 'eventbrite.ca', 'eventbrite.com.au', 'eventeny.com',
  'docs.google.com', 'forms.gle', 'google.com', 'sites.google.com', 'jotform.com', 'typeform.com', 'wufoo.com', 'cognitoforms.com', 'formstack.com', 'marketspread.com',
  'ukcraftfairs.com', 'localstalls.co.uk', 'cluemart.com', 'entrythingy.com', 'zapplication.org', 'wixsite.com', 'squarespace.com', 'findpitches.com', 'pitchlist.uk'];
const EXACT_SHARED_HOSTS = ['gov.uk', 'gov.wales', 'gov.scot'];
const shared = host => EXACT_SHARED_HOSTS.includes(host) || SHARED_HOSTS.some(d => host === d || host.endsWith('.' + d));
const GENERIC_PLACES = new Set(['uk', 'united kingdom', 'great britain', 'england', 'wales', 'scotland', 'northern ireland', 'usa', 'us', 'united states', 'united states of america',
  'canada', 'australia', 'new zealand', 'ireland', 'france', 'singapore', 'hong kong']);
const UK_POSTCODE = /\b([A-Z]{1,2}\d[A-Z\d]?)\s*(\d[A-Z]{2})\b/i;
const norm = v => String(v ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

function hostsOf(l) {
  const restricted = detailsOf(l)?.restricted?.application_url;
  return new Set([l.source_url, l.application_url, restricted].map(u => hostOf(u)).filter(h => h && !shared(h)));
}
function placesOf(l) {
  const region = norm(l.region);
  return new Set([l.locality, ...String(l.location ?? '').split(/[,;\n]/)].map(norm).filter(p => p.length > 2 && !/\d/.test(p) && !GENERIC_PLACES.has(p) && p !== region));
}
const postcodeOf = l => { const m = String(l.location ?? '').match(UK_POSTCODE); return m ? (m[1] + m[2]).toUpperCase() : null; };

export function duplicateMatch(a, b) {
  if (!a || !b || a.country !== b.country || (a.id && a.id === b.id)) return null;
  const reasons = [];
  const title = sameTitle(a.title, b.title);
  if (title) reasons.push('title');
  const hb = hostsOf(b), host = [...hostsOf(a)].some(h => hb.has(h));
  if (host) reasons.push('website');
  const pa = postcodeOf(a), postcode = Boolean(pa && pa === postcodeOf(b));
  const pb = placesOf(b), town = [...placesOf(a)].some(p => pb.has(p));
  const place = postcode || town;
  if (place) reasons.push(postcode ? 'postcode' : 'place');
  const organiser = Boolean(a.organiser && b.organiser && (slug(a.organiser) === slug(b.organiser) || sameTitle(a.organiser, b.organiser)));
  if (organiser) reasons.push('organiser');
  const aDated = a.kind === 'dated', bDated = b.kind === 'dated';
  const dates = aDated && bDated ? (a.event_start ?? a.event_end) === (b.event_start ?? b.event_end) : aDated === bDated;
  if (!dates) reasons.push('different_dates');
  const strong = title && dates && (host || place);
  const possible = !strong && ((title && (organiser || place || host)) || (host && place) || (organiser && place && dates));
  return strong ? { level: 'strong', reasons } : possible ? { level: 'possible', reasons } : null;
}

// What an administrator (or the catalogue's own guard) is shown: enough to
// recognise the other listing, and nothing private.
export function duplicateCandidates(listing, rows, { exclude = [] } = {}) {
  return rows.filter(r => !exclude.includes(r.id)).map(r => ({ r, m: duplicateMatch(listing, r) })).filter(x => x.m)
    .sort((x, y) => (x.m.level === y.m.level ? x.r.id.localeCompare(y.r.id) : x.m.level === 'strong' ? -1 : 1))
    .map(({ r, m }) => ({ id: r.id, level: m.level, reasons: m.reasons, title: r.title, organiser: r.organiser ?? null, location: r.location ?? null,
      kind: r.kind, event_start: r.event_start ?? null, origin: r.origin, status: r.status ?? null, status_reason: r.status_reason ?? null }));
}

// ---------------------------------------------------------------------------
// Delivery client. One record per delivery; the same revision may be sent any
// number of times (after a timeout, say) and is applied once.
//
// Submission delivery states (stored by the customer site):
//   pending                 to be sent, or being retried with back-off
//   awaiting_verification   the catalogue accepted it; waiting for the site to serve it
//   live                    the site serves the expected result (published, or gone)
//   needs_review            possible duplicates: the administrator must decide
//   failed                  the catalogue refused it, or it never became live; shown to the administrator
export const RETRY_SECONDS = [60, 300, 900, 3600, 10800, 21600];
// After this many failed attempts in a row the administrator sees the delivery as failing.
export const FAILING_AFTER_ATTEMPTS = 3;
// The catalogue publishes on its 30-minute rebuild and the site caches for a
// minute: a delivery that is not live after this long has gone wrong.
export const VERIFY_WITHIN_MINUTES = 120;

export const nextAttemptAt = (attempts, now) => new Date(Date.parse(now) + RETRY_SECONDS[Math.min(Math.max(attempts, 1), RETRY_SECONDS.length) - 1] * 1000).toISOString();

// {http, body} or {error} -> what happened to the record.
export function classifyDelivery(response) {
  if (!response || response.error) return { result: 'retry', detail: response?.error ?? 'no_response' };
  const { http, body } = response;
  if (http === 401 || http === 403) return { result: 'failed', detail: 'catalogue_refused_token' };
  if (http === 408 || http === 429 || http >= 500) return { result: 'retry', detail: 'http_' + http };
  if (http !== 200) return { result: 'failed', detail: body?.error ?? 'http_' + http };
  const r = Array.isArray(body?.results) ? body.results[0] : null;
  if (!r) return body?.malformed ? { result: 'failed', detail: 'malformed_record' } : { result: 'retry', detail: 'no_result' };
  const listing = { id: r.id ?? null, status: r.status ?? null, reason: r.reason ?? null, revision: r.revision ?? null };
  if (['inserted', 'changed', 'refreshed', 'claimed'].includes(r.outcome)) return { result: 'applied', listing };
  // The catalogue already holds this revision (a repeat) or a newer one.
  if (['unchanged', 'older_ignored'].includes(r.outcome)) return { result: 'applied', listing, detail: r.outcome };
  if (r.outcome === 'needs_review') return { result: 'needs_review', candidates: r.candidates ?? [] };
  return { result: 'failed', detail: r.outcome ?? 'unknown_outcome', listing };
}

export async function deliver(record, { fetcher, url, token, timeoutMs = 20000 }) {
  try {
    const response = await fetcher(url, { method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: JSON.stringify({ records: [record] }), signal: AbortSignal.timeout(timeoutMs) });
    let body = null;
    try { body = await response.json(); } catch { /* not JSON: classified by status */ }
    return classifyDelivery({ http: response.status, body });
  } catch (error) {
    return classifyDelivery({ error: error?.name === 'TimeoutError' ? 'timeout' : 'network_error' });
  }
}

// The site's own view decides "live". `row` is the listing as the customer site
// reads it from the catalogue snapshot (null when the site does not serve it).
export function verifyLive(row, { id, revision, expect }) {
  if (expect === 'withdrawn') return !row;
  return Boolean(row && row.id === id && (row._proof?.revision ?? 0) >= revision);
}

// One step of a submission's delivery. `delivery` is what the site stores:
// {state, attempts, delivered_at}. `event` is either a classifyDelivery()
// result ({result}) or a verification ({verified: boolean}).
export function deliveryStep(delivery, event, now) {
  const attempts = delivery.attempts ?? 0;
  if ('verified' in event) {
    if (event.verified) return { state: 'live', attempts: 0, next_attempt_at: null, detail: null };
    const waited = (Date.parse(now) - Date.parse(delivery.delivered_at ?? now)) / 60000;
    return waited > VERIFY_WITHIN_MINUTES ? { state: 'failed', attempts, next_attempt_at: null, detail: 'not_live_after_delivery' }
      : { state: 'awaiting_verification', attempts, next_attempt_at: new Date(Date.parse(now) + 300000).toISOString(), detail: null };
  }
  switch (event.result) {
    case 'applied': return { state: 'awaiting_verification', attempts: 0, delivered_at: now, next_attempt_at: new Date(Date.parse(now) + 300000).toISOString(), detail: event.detail ?? null };
    case 'retry': return { state: 'pending', attempts: attempts + 1, next_attempt_at: nextAttemptAt(attempts + 1, now), failing: attempts + 1 >= FAILING_AFTER_ATTEMPTS, detail: event.detail };
    case 'needs_review': return { state: 'needs_review', attempts: 0, next_attempt_at: null, detail: 'possible_duplicates' };
    default: return { state: 'failed', attempts: attempts + 1, next_attempt_at: null, detail: event.detail ?? 'refused' };
  }
}
