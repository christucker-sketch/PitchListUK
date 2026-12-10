// PitchList UK's catalogue: FindPitches' UK listings, merged with PitchList's own published listings.
//
// One-way. findpitches.com writes the UK listings it serves once an hour into a KV namespace used for nothing else
// (findpitches-pitchlist-catalogue, binding PITCHLIST_CATALOGUE_KV here; key findpitches:uk:catalogue). PitchList only
// reads that value, and never writes anything back to FindPitches.
//
// Safety: if the export is missing, unreadable, smaller than MIN_ROWS or more than 7 days old, PitchList serves its own
// listings (functions/_data/opportunities.mjs) exactly as before. A failed, incomplete or empty upstream therefore never
// empties or shrinks the catalogue.
//
// Merge rules:
// - A FindPitches listing is mapped to PitchList's fields. It carries coordinates only where FindPitches has proved a
//   location at place level or better (venue and address as exact, place as place); nothing is derived from names or
//   county centroids, so PitchList's postcode-radius rules (exact and place only) are unchanged. Other listings are found
//   by county, keyword and "Any distance". Confidence is left unrated: FindPitches has no such evidence.
// - A PitchList listing that FindPitches also has (same organiser or application page) is replaced by FindPitches'
//   fresh copy, which keeps the PitchList id (saved shortlists keep working), PitchList's own confidence rating, and
//   PitchList's own coordinates where FindPitches has none at place level or better.
// - A PitchList-only listing stays unless its event has ended, or FindPitches has since withdrawn a listing for the
//   same page.
// - Listings whose event has ended are left out. Undated (standing or recurring) listings never expire by date.
import { opportunitySnapshot } from '../_data/opportunities.mjs';

export const EXPORT_KEY = 'findpitches:uk:catalogue';
export const EXPORT_SCHEMA = 'findpitches-pitchlist-export-v1';
const MIN_ROWS = 100, MAX_AGE_MS = 7 * 864e5, FRESH_DAYS = 30;

// FindPitches vocabulary -> PitchList's.
const ROUTE = { market: 'market', christmas_market: 'christmas_market', food_festival: 'food_festival', street_trading: 'street_trading_pitch', festival: 'festival', show: 'show', event: 'event', concession: 'concession' };
const SELLS = { food: 'food vendors', craft: 'craft traders', market: 'market stallholders', general: 'general traders' };
const ORGANISER = { council: 'local_council' };
// FindPitches' town-level points (a town centre from Ordnance Survey Open Names, or a postcode written in the listing)
// count as place level, as PitchList's own town points do. County and region centres ('area', 'region') never do.
const PRECISION = { venue: 'exact', address: 'exact', place: 'place', town: 'place', postcode: 'place' };
const COORDINATE_FIELDS = ['latitude', 'longitude', 'coordinate_source', 'coordinate_precision', 'coordinate_label', 'area_confidence'];

export const londonDay = (now = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(now);

// An organiser or application page, as a match key. Site roots match nothing: too many listings share them.
export function urlKey(value) {
  try {
    const u = new URL(value), key = (u.hostname.replace(/^www\./, '') + u.pathname.replace(/\/+$/, '') + u.search).toLowerCase();
    return key.includes('/') ? key : '';
  } catch { return ''; }
}
const keysOf = row => [...new Set([urlKey(row.application_url), urlKey(row.source_url)].filter(Boolean))];
const ended = (row, today) => { const last = row.event_end || row.event_start || ''; return Boolean(last) && last < today; };
const text = value => String(value ?? '').toLowerCase().replace(/\s+/g, ' ').trim();

// One FindPitches listing (as findpitches.com serves it) -> a PitchList row. null when it cannot be shown.
export function toPitchListRow(r, today) {
  if (!r || !/^ent_[a-f0-9]{32}$/.test(r.id ?? '') || !r.title || !(r.application_url || r.source_url)) return null;
  const checked = r.checked?.last_checked || '';
  const age = checked ? Math.max(0, Math.round((Date.parse(today + 'T12:00:00Z') - Date.parse(checked + 'T12:00:00Z')) / 864e5)) : null;
  const fresh = age !== null && age <= FRESH_DAYS, type = r.type || '', place = r.location?.region_name || r.location?.region || '';
  const row = {
    id: r.id,
    event_name: r.title,
    organiser: r.organiser?.name || '',
    location: r.location?.label || '',
    county: place,
    region: place,
    event_start: r.dates?.start || '',
    event_end: r.dates?.end || r.dates?.start || '',
    application_deadline: r.dates?.application_deadline || r.application?.deadline || '',
    stall_fee: r.fee?.text || '',
    vendor_categories: (r.sells || []).map(s => SELLS[s] || s).filter(Boolean).join('; '),
    last_checked: checked,
    freshness_status: fresh ? 'fresh' : 'aging',
    freshness_age_days: age ?? '',
    confidence: '',
    quality_status: 'customer_ready',
    publishable: true,
    route_type: ROUTE[type] || '',
    organiser_type: ORGANISER[r.organiser?.type] || r.organiser?.type || 'unknown',
    country: 'United Kingdom',
    jurisdiction: 'GB',
    currency: 'GBP',
    market_domain: 'pitchlist.uk',
    tax_region: 'UK',
    buyer_fit_tags: [...new Set(['findpitches', type, ...(r.sells || [])].filter(Boolean))].join(';'),
    notes: r.notes || '',
    application_url: r.application_url || r.source_url,
    source_url: r.source_url || r.application_url
  };
  // Only FindPitches' own proved coordinates, and only at place level or better. Undefined, not '', otherwise: the
  // search reads Number('') as 0, which would place a listing at 0,0.
  const lat = r.location?.lat, lng = r.location?.lng, precision = PRECISION[r.location?.precision];
  const coords = Number.isFinite(lat) && Number.isFinite(lng) && precision;
  return {
    ...row,
    area_confidence: !coords ? 'region' : precision === 'exact' ? 'exact' : 'inferred',
    latitude: coords ? lat : undefined,
    longitude: coords ? lng : undefined,
    // Provenance: FindPitches' town centre (Ordnance Survey Open Names), a postcode in the listing, or its older point.
    coordinate_source: coords ? { town: 'findpitches-town', postcode: 'findpitches-postcode' }[r.location.precision] ?? 'findpitches' : '',
    coordinate_precision: coords ? precision : '',
    coordinate_label: coords ? row.location : ''
  };
}

// The export and PitchList's own rows -> the rows PitchList serves, with counts for each outcome.
export function mergeCatalogue(payload, legacyRows, today) {
  const summary = { synced: 0, rejected: 0, expired: 0, duplicates: 0, pitchlist_updated: 0, pitchlist_duplicates: 0, pitchlist_only: 0, pitchlist_expired: 0, pitchlist_withdrawn: 0 };
  const synced = [], seen = new Set(), byKey = new Map();
  for (const item of payload.rows) {
    const row = toPitchListRow(item, today);
    if (!row) { summary.rejected++; continue; }
    if (ended(row, today)) { summary.expired++; continue; }
    const same = [text(row.event_name), text(row.location), row.event_start, urlKey(row.application_url)].join('|');
    if (seen.has(same)) { summary.duplicates++; continue; }
    seen.add(same); synced.push(row);
    for (const key of keysOf(row)) { if (!byKey.has(key)) byKey.set(key, []); byKey.get(key).push(row); }
  }
  const withdrawn = new Set((payload.retired || []).flatMap(r => r.keys || []).map(urlKey).filter(Boolean));
  const claimed = new Set(), kept = [];
  for (const legacy of legacyRows) {
    const keys = keysOf(legacy), matches = [...new Set(keys.flatMap(k => byKey.get(k) || []))];
    if (matches.length) {
      const target = matches.length === 1 ? matches[0] : matches.find(m => m.event_start && m.event_start === legacy.event_start);
      if (target && !claimed.has(target)) {
        claimed.add(target); target.findpitches_id = target.id; target.id = legacy.id; target.confidence = legacy.confidence || '';
        // PitchList's own location for this listing stays unless FindPitches has proved one at place level or better.
        // FindPitches' older points were copied from PitchList, so PitchList's own point and label (which tell a venue such
        // as Borough Market from a London-wide centre) stay, unless FindPitches has a town or postcode from the listing itself.
        // A hand-placed venue point ('export-place-override') is closer than any town centre and always stays.
        const ownPoint = ['exact', 'place'].includes(legacy.coordinate_precision) && (target.coordinate_source === 'findpitches' || legacy.coordinate_source === 'export-place-override');
        if ((!target.coordinate_precision && legacy.coordinate_precision) || ownPoint) for (const f of COORDINATE_FIELDS) target[f] = legacy[f];
        summary.pitchlist_updated++;
      }
      else summary.pitchlist_duplicates++;
      continue;
    }
    if (keys.some(k => withdrawn.has(k))) { summary.pitchlist_withdrawn++; continue; }
    if (ended(legacy, today)) { summary.pitchlist_expired++; continue; }
    kept.push(legacy); summary.pitchlist_only++;
  }
  summary.synced = synced.length;
  return { rows: [...synced, ...kept], summary };
}

export function usableExport(payload, nowMs) {
  const built = Date.parse(payload?.built_at);
  return Boolean(payload) && payload.schema === EXPORT_SCHEMA && Array.isArray(payload.rows) && payload.rows.length >= MIN_ROWS
    && Number.isFinite(built) && nowMs - built <= MAX_AGE_MS && built - nowMs <= 300000;
}

let memo = null;
// The catalogue the search serves: {rows, total, updated, source, synced, summary}.
export async function loadCatalogue(env, now = new Date(), legacy = opportunitySnapshot) {
  let payload = null;
  try { payload = await env?.PITCHLIST_CATALOGUE_KV?.get(EXPORT_KEY, { type: 'json', cacheTtl: 300 }); } catch { payload = null; }
  if (!usableExport(payload, now.getTime())) {
    // PitchList's own listings alone: events that have ended drop out on the right day here too.
    const today = londonDay(now), rows = legacy.rows.filter(row => !ended(row, today));
    return { rows, total: rows.length, updated: legacy.exported_at, source: legacy.source, synced: false };
  }
  const today = londonDay(now), key = `${payload.built_at}|${today}|${legacy.exported_at}`;
  if (memo?.key !== key) {
    const merged = mergeCatalogue(payload, legacy.rows, today);
    memo = { key, value: { rows: merged.rows, total: merged.rows.length, updated: payload.catalogue_as_of || payload.built_at, source: 'findpitches.com catalogue and PitchList listings', synced: true, summary: merged.summary } };
  }
  return memo.value;
}
