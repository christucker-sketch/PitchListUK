// Adapters from every existing source of opportunities into catalogue
// candidates (see model.normalise). Pure mapping, no I/O.
//
//   mk1Uk / mk1International  the operator-reviewed PitchList catalogues
//   producerRecord            the discovery producer's export (findpitches-discovery-export-v1);
//                             this is the ongoing feed
//   siteOpportunity           records already in the site's opportunity shape
//   v3Entity                  rows exported from the V3 database (migration)
//   directRecord              an organiser's own submission, approved by an administrator
//                             (findpitches-direct-v1, delivered by the customer site)
import { siteType, siteSells, cleanOrganiser } from '../../web/findpitches-v3-web/contract/reference/map-producer-record.mjs';
import { DIRECT_ORIGIN } from './model.mjs';

const noon = date => (/^\d{4}-\d{2}-\d{2}$/.test(date ?? '') ? date + 'T12:00:00.000Z' : null);
const dateOrNull = value => (/^\d{4}-\d{2}-\d{2}/.test(value ?? '') ? value.slice(0, 10) : null);

// One directly submitted opportunity, as the customer site delivers it once an
// administrator has approved it, edited it, or its organiser has confirmed,
// filled or withdrawn it. Every delivery carries the submission's revision; the
// catalogue applies a revision once and ignores repeats and older ones
// (store.upsertDirect). Everything here is re-validated by model.normalise.
//
//   schema          "findpitches-direct-v1"
//   submission_id   the private submission's id (never shown)        -> origin_ref
//   revision        positive integer, increased on every change      -> origin_revision
//   listing_id      the listing to write: derived from the submission
//                   (direct.directListingId), or an existing listing the
//                   administrator chose to take over (keeps its URL)
//   distinct_from   listing ids the administrator confirmed are different opportunities
//   availability    available | filled | withdrawn | unconfirmed | rejected
//   confirmed_at    when the organiser last confirmed (or the administrator approved)
//   arrangement     permanent | recurring | temporary | one_off
//   country, title, type, organiser, location, locality, region, region_code,
//   lat, lng (administrator-entered), event_start, event_end, application_deadline,
//   sells, website, application_url, verified_email
//   details         description, rent_text, free_pitch, trading, busiest_times,
//                   facilities {electricity, water, toilets, other}, requirements,
//                   trader_types, photos
//   contact         {name, email, phone}: the enquiry contact the organiser chose
//                   to give traders. Subscriber-only.
export const DIRECT_SCHEMA = 'findpitches-direct-v1';
export function directRecord(rec) {
  if (rec.schema !== DIRECT_SCHEMA) throw new Error('unknown_direct_schema');
  const d = rec.details && typeof rec.details === 'object' && !Array.isArray(rec.details) ? rec.details : {};
  const usable = rec.availability === 'available', deadline = dateOrNull(rec.application_deadline);
  const lat = Number(rec.lat), lng = Number(rec.lng), placed = rec.lat != null && rec.lng != null && Number.isFinite(lat) && Number.isFinite(lng);
  return {
    id: rec.listing_id, country: rec.country, title: rec.title, type: rec.type,
    organiser: rec.organiser, organiser_type: rec.organiser_type === 'council' ? 'council' : null,
    location: rec.location, locality: rec.locality, region: rec.region, region_code: rec.region_code,
    lat: placed ? lat : null, lng: placed ? lng : null, coordinate_precision: placed ? 'venue' : null,
    event_start: dateOrNull(rec.event_start), event_end: dateOrNull(rec.event_end), application_deadline: deadline,
    recurring: rec.arrangement === 'recurring',
    // "Enquire with the organiser", or "Taking applications" until a stated deadline.
    application_state: usable ? (deadline ? 'OPEN_NOW' : 'ENQUIRY_AVAILABLE') : 'HISTORICAL',
    sells: Array.isArray(rec.sells) ? rec.sells : [],
    source_url: rec.website ?? rec.application_url ?? null, application_url: rec.application_url ?? rec.website ?? null,
    source_checked_at: rec.confirmed_at,
    origin: DIRECT_ORIGIN, origin_ref: rec.submission_id, origin_revision: rec.revision,
    details: {
      ...d, arrangement: rec.arrangement,
      provenance: { kind: 'organiser', verified_email: rec.verified_email === true },
      availability: { status: rec.availability, confirmed_at: rec.confirmed_at },
      restricted: { contact: rec.contact, application_url: rec.application_url },
    },
    distinct_from: Array.isArray(rec.distinct_from) ? rec.distinct_from.filter(id => /^ent_[a-f0-9]{32}$/.test(id ?? '')) : [],
  };
}

const MK1_TYPES = {
  street_trading_pitch: 'street_trading', food_festival: 'food_festival', market: 'market', farmers_market: 'market',
  recurring_market: 'market', artisan_market: 'market', council_event: 'event', christmas_market: 'christmas_market',
  concession: 'concession', brewery_taproom: 'concession', agricultural_show: 'show', exhibition: 'show',
  festival: 'festival', community_event: 'event',
};
const MK1_RECURRING = new Set(['market', 'farmers_market', 'recurring_market', 'artisan_market']);

function sellsFromText(text) {
  const t = String(text ?? '').toLowerCase(), out = [];
  if (/food|cater|drink|street food|coffee|bar\b/.test(t)) out.push('food');
  if (/craft|artisan|handmade|\bart\b|maker/.test(t)) out.push('craft');
  if (/produce|farm|grocer|plants?/.test(t)) out.push('market');
  if (/stall|trader|retail|general|vendor|exhibitor/.test(t)) out.push('general');
  return out;
}

// PitchList catalogue row in the UK layout (functions/_data/opportunities.mjs;
// the small Canadian file uses the same layout with jurisdiction 'CA-xx').
export function mk1Uk(r) {
  const dated = Boolean(dateOrNull(r.event_start) || dateOrNull(r.event_end));
  return {
    country: String(r.jurisdiction || 'GB').slice(0, 2).toUpperCase(), title: r.event_name, organiser: r.organiser,
    organiser_type: ['local_council', 'public_service'].includes(r.organiser_type) ? 'council' : null,
    location: r.location, region: r.region || r.county || null,
    lat: r.latitude, lng: r.longitude, coordinate_precision: r.coordinate_precision,
    event_start: dateOrNull(r.event_start), event_end: dateOrNull(r.event_end), application_deadline: dateOrNull(r.application_deadline),
    recurring: !dated && MK1_RECURRING.has(r.route_type),
    // The old catalogue lists routes a trader can use; it never claimed a
    // verified open window. Standing routes are "apply any time", dated ones "enquire".
    application_state: dated ? 'ENQUIRY_AVAILABLE' : 'ROLLING',
    type: MK1_TYPES[r.route_type] ?? null, sells: sellsFromText(r.vendor_categories + ' ' + (r.buyer_fit_tags ?? '')),
    source_url: r.source_url, application_url: r.application_url || r.source_url,
    source_checked_at: noon(r.last_checked), origin: 'mk1', origin_ref: r.id,
  };
}

// PitchList US / CA catalogue row. These files carry no per-row check date, so
// the snapshot's export time is the last time they were known good.
export function mk1International(r, exportedAt) {
  const rec = { country_code: r.country_code, opportunity_type: r.opportunity_type, vendor_categories: String(r.vendor_categories ?? '').split(/[;,]\s*/) };
  return {
    country: r.country_code, title: r.event_name, organiser: cleanOrganiser(r.organiser),
    location: r.location, locality: r.locality, region: r.region_name || r.region, region_code: r.region_code,
    lat: r.latitude, lng: r.longitude, coordinate_precision: r.coordinate_precision,
    event_start: dateOrNull(r.event_start), event_end: dateOrNull(r.event_end), application_deadline: dateOrNull(r.application_deadline),
    recurring: r.recurring === true || r.recurring === 'true',
    application_state: dateOrNull(r.application_deadline) ? 'OPEN_NOW' : (r.recurring === true || !dateOrNull(r.event_start) ? 'ROLLING' : 'ENQUIRY_AVAILABLE'),
    type: siteType(rec), sells: sellsFromText(r.vendor_categories),
    source_url: r.source_url, application_url: r.application_url || r.source_url,
    source_checked_at: exportedAt, origin: 'mk1', origin_ref: r.stable_id || r.id,
  };
}

// Discovery producer export record. The producer has already fetched the
// source and judged the application state; the catalogue takes that at face
// value instead of re-proving it.
//
// `origin` names the delivering pipeline. The Worker sets it from the token
// that authenticated the delivery, never from the payload, so one pipeline
// cannot write under another's name.
export function producerRecord(rec, origin = 'producer') {
  // `held` / NOT_READY: the producer has pulled the record for a named problem
  // (suspended lane, geography conflict, stale contradiction). It reports that
  // as WITHDRAWN once and then as UNCHANGED with the old open state, so the
  // channel, not the event, is what says the record is out.
  const withdrawn = ['retired', 'held'].includes(rec.channel) || ['RETIRED', 'NOT_READY'].includes(rec.export_readiness) || ['WITHDRAWN', 'CLOSED'].includes(rec.lifecycle_event);
  const route = (rec.application_routes ?? []).map(r => r?.url).find(u => /^https:\/\//.test(u ?? ''));
  return {
    country: rec.country_code, title: rec.event_name, organiser: cleanOrganiser(rec.organiser),
    organiser_type: rec.source_type === 'council_site' || rec.discovery_source === 'council' ? 'council' : null,
    location: rec.location || rec.venue, locality: rec.locality, region: rec.region, region_code: rec.region_code?.split('-')[1] ?? null,
    event_start: dateOrNull(rec.event_start), event_end: dateOrNull(rec.event_end), application_deadline: dateOrNull(rec.application_deadline),
    recurring: rec.recurring === true,
    application_state: withdrawn ? 'HISTORICAL' : rec.application_state,
    type: siteType(rec), sells: siteSells(rec),
    source_url: rec.source_url, application_url: rec.application_url || route || rec.source_url,
    source_checked_at: rec.last_checked, origin, origin_ref: rec.opportunity_id,
    // Provenance kept (16 Dec 2026): the lane, the strategy, and the producer's evidence for the place ("geo: postcode x2,
    // platform_place_line"), so where a location came from is not lost between discovery and the catalogue. Not content:
    // discovery_detail is outside the content hash, so no listing is marked changed by it.
    discovery_source: rec.discovery_source, discovery_detail: [rec.discovery_source_detail, rec.discovery_strategy, Array.isArray(rec.geography_basis) && rec.geography_basis.length ? 'geo: ' + rec.geography_basis.join(', ') : null].filter(Boolean).join(' / ') || null,
  };
}

const SITE_STATES = { open: 'OPEN_NOW', closing_soon: 'OPEN_NOW', open_now: 'OPEN_NOW', rolling: 'ROLLING', enquire: 'ENQUIRY_AVAILABLE', opens_later: 'UPCOMING_NOT_OPEN', closed: 'CLOSED_CURRENT_CYCLE', ended: 'HISTORICAL' };

// A record already in the site's opportunity shape (what the producer mapping emits).
export function siteOpportunity(o) {
  return {
    country: o.market, title: o.title, organiser: o.organiser?.name, organiser_type: o.organiser?.type,
    location: o.location?.label === 'Location not given' ? null : o.location?.label, locality: o.location?.locality, region: o.location?.region, region_code: o.location?.region_code,
    lat: o.location?.lat, lng: o.location?.lng, coordinate_precision: o.location?.precision,
    event_start: dateOrNull(o.dates?.start), event_end: dateOrNull(o.dates?.end), application_deadline: dateOrNull(o.dates?.application_deadline ?? o.application?.deadline),
    recurring: o.dates?.recurring === true,
    application_state: SITE_STATES[o.application?.status] ?? 'UNKNOWN',
    type: o.type, sells: o.sells,
    source_url: o._restricted?.source_url, application_url: o._restricted?.application_url || o._restricted?.source_url,
    source_checked_at: noon(o.checked?.last_checked), origin: 'producer', origin_ref: o.id,
  };
}

// One V3 entity: {id, market, fields, checked_at}. `fields` is the entity's
// selected-facts JSON (customer_selection_heads.fields_json). The V3 entity id
// is kept so saved opportunities and indexed URLs keep working.
const TRADER_INTENT = /\b(?:trader|stall\s?holder|vendor|exhibitor|pitch|stall|concession|street trading)s?\b[^.]{0,40}\b(?:appl|form|enquir|book|register|wanted|opportunit|information)|\b(?:appl(?:y|ication)|book(?:ing)?)\b[^.]{0,40}\b(?:trader|stall|vendor|exhibitor|pitch|stand)/i;
const EDITORIAL_PATH = /(?:^|\/)(?:news|blog|stories|press|articles?)(?:\/|$)|-news\//i;
const SAYS_CLOSED = /\b(?:closed|cancelled|canceled|sold out|fully booked)\b/i;

// V3 left many standing application pages with no application state because
// they carry no machine-readable event data. A page whose own title is a
// trader application, on a non-news path, is a standing route.
export function standingRoute(title, url, hasDate) {
  if (hasDate || !TRADER_INTENT.test(title ?? '') || SAYS_CLOSED.test(title ?? '')) return false;
  let path = '';
  try { path = new URL(url).pathname; } catch { return false; }
  if (EDITORIAL_PATH.test(path) || /\/closed\/?$/i.test(path)) return false;
  const year = (title.match(/\b(20\d{2})\b/g) ?? []).map(Number);
  return !year.length || Math.max(...year) >= new Date().getUTCFullYear();
}

export function v3Entity({ id, market, fields, checked_at }) {
  const f = typeof fields === 'string' ? JSON.parse(fields) : fields ?? {};
  const undecided = !f.application_state || f.application_state === 'UNKNOWN';
  const standing = undecided && standingRoute(f.event_name, f.canonical_url || f.application_url, Boolean(f.event_start || f.event_end));
  const rec = { country_code: market, opportunity_type: f.opportunity_type, vendor_categories: f.vendor_categories ?? [] };
  return {
    id, country: market, title: f.event_name, organiser: cleanOrganiser(f.organiser),
    organiser_type: f.source_platform === 'council' ? 'council' : null,
    location: f.location, locality: f.locality, region: f.region, region_code: /^[A-Z]{2}-/.test(f.region_code ?? '') ? f.region_code.split('-')[1] : null,
    event_start: dateOrNull(f.event_start), event_end: dateOrNull(f.event_end), application_deadline: dateOrNull(f.application_deadline),
    recurring: f.recurring === true,
    application_state: standing ? 'ROLLING' : f.application_state,
    type: siteType(rec), sells: siteSells(rec),
    source_url: f.canonical_url || f.source_url, application_url: f.application_url || f.canonical_url,
    source_checked_at: checked_at, origin: 'v3', origin_ref: f.source_identifier ?? id,
  };
}
