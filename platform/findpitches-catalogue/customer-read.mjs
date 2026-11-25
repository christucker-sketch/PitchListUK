// Customer-side read of the catalogue snapshot.
//
// A page view costs one KV read (edge-cached) and zero database queries. The
// snapshot is parsed once per isolate and reused until a newer one appears.
// Date rules (event ended, deadline passed) are applied at request time, so a
// listing drops out on the right day even between snapshot builds.
import { toSiteOpportunity } from '../../web/findpitches-v3-web/contract/reference/map-producer-record.mjs';
import { SNAPSHOT_SCHEMA, SNAPSHOT_KEY } from './snapshot.mjs';
import { publicUrl, lapseDay } from './model.mjs';

const REFRESH_MS = 60000, DEFAULT_MAX_AGE_HOURS = 48, MAX_ITEMS = 50000;
const memo = new WeakMap(); // KV binding -> {fetched_at, snapshot, rows: Map<today, {rows, aliases}>}

const unavailable = () => Object.assign(new Error('service_unavailable'), { code: 'service_unavailable', status: 503 });

// The public part of a listing's optional details. The description and the
// rent fill the site's existing `notes` and `fee.text`; `restricted` (the
// enquiry contact) never appears here: it goes only into the paid fields.
const PUBLIC_DETAILS = ['free_pitch', 'arrangement', 'trading', 'busiest_times', 'facilities', 'requirements', 'trader_types', 'photos', 'availability'];
const publicDetails = details => {
  const out = Object.fromEntries(PUBLIC_DETAILS.filter(k => details[k] !== undefined && details[k] !== null).map(k => [k, k === 'availability' ? { status: details.availability.status ?? null, confirmed_at: details.availability.confirmed_at ?? null } : details[k]]));
  return Object.keys(out).length ? out : null;
};

// One snapshot item -> the opportunity object the site renders. Returns null
// when the listing should not be shown today.
export function mapListing(item, today, { regionOf, typeLabel, pathOf }) {
  // An organiser's own listing may have no web page: traders then enquire through
  // the contact details the organiser gave (shown to subscribers only).
  const direct = item.provenance === 'organiser', details = item.details && typeof item.details === 'object' ? item.details : null;
  const contact = direct && (details?.restricted?.contact?.email || details?.restricted?.contact?.phone) ? details.restricted.contact : null;
  if (!/^ent_[a-f0-9]{32}$/.test(item.id ?? '') || !item.title || !(publicUrl(item.application_url) || contact)) return null;
  today = lapseDay(item.country, today);
  // A recurring market's last known date may have passed; the market itself has not ended.
  const lapsed = item.kind !== 'dated' && (item.event_end ?? item.event_start ?? '9999') < today;
  if (lapsed) item = { ...item, event_start: null, event_end: null };
  const row = toSiteOpportunity({
    opportunity_id: item.id, country_code: item.country, event_name: item.title, organiser: item.organiser,
    location: item.location, locality: item.locality, region: item.region,
    event_start: item.event_start, event_end: item.event_end, application_deadline: item.application_deadline,
    application_state: item.application_state, recurring: item.kind !== 'dated',
    source_url: publicUrl(item.source_url), application_url: publicUrl(item.application_url) ? item.application_url : null, last_checked: item.checked_at,
  }, today);
  if (['ended', 'closed', 'unknown'].includes(row.application.status)) return null;
  row.type = item.type ?? null; row.sells = item.sells ?? []; row.kind = item.kind;
  row.organiser.type = item.organiser_type === 'council' ? 'council' : null; row.organiser.type_label = null;
  const region = regionOf({ country: item.country, region: item.region_code, location: item.location })
    ?? regionOf({ country: item.country, region: item.region, location: item.location });
  row.location = { ...row.location, region: item.region ?? null, region_id: region?.id ?? null, region_name: region?.name ?? null };
  if (Number.isFinite(item.lat) && Number.isFinite(item.lng)) row.location = { ...row.location, lat: item.lat, lng: item.lng, precision: item.coordinate_precision ?? 'place' };
  // Every application form for a grouped event is a paid field; only the count is public.
  const routes = (item.routes ?? []).filter(r => publicUrl(r.url));
  row.application.route_count = Math.max(1, routes.length);
  if (routes.length > 1) row._restricted.application_routes = routes.map(r => ({ label: r.label, url: r.url }));
  row.type_label = typeLabel(row.type); row.canonical_path = pathOf(row.market, row.id); row.distance_km = null;
  // The catalogue has no expiring proofs; the inventory change log still wants a value.
  row._proof = { expires_at: '9999-12-31T00:00:00.000Z', revision: 1, verification_id: null };
  // Optional richer information, only on listings that have it.
  if (details) {
    if (details.description) row.notes = details.description;
    if (details.rent_text) row.fee = { ...row.fee, text: details.rent_text };
    const shown = publicDetails(details);
    if (shown) row.details = shown;
  }
  if (direct) {
    row.provenance = 'organiser';
    if (contact) row._restricted.contact = { name: contact.name ?? null, email: contact.email ?? null, phone: contact.phone ?? null };
    // Not public (present() drops _proof): lets the direct pipeline see which revision the site serves.
    row._proof.revision = Number.isSafeInteger(item.revision) ? item.revision : 1;
  }
  return row;
}

async function loadSnapshot(env, now) {
  const kv = env.CATALOGUE_KV, cached = memo.get(kv), nowMs = Date.parse(now);
  let entry = cached;
  if (!cached || nowMs - cached.fetched_at > REFRESH_MS || nowMs < cached.fetched_at) {
    let snapshot;
    try { snapshot = await kv.get(SNAPSHOT_KEY, { type: 'json', cacheTtl: 60 }); } catch { snapshot = null; }
    if (snapshot && snapshot.schema === SNAPSHOT_SCHEMA && Array.isArray(snapshot.items) && snapshot.items.length <= MAX_ITEMS && Number.isFinite(Date.parse(snapshot.built_at))) {
      entry = cached && cached.snapshot.built_at === snapshot.built_at ? { ...cached, fetched_at: nowMs } : { fetched_at: nowMs, snapshot, rows: new Map() };
      memo.set(kv, entry);
    } else if (!cached) throw unavailable();
    // A failed refresh keeps serving the last good snapshot, within the age limit below.
  }
  const hours = Number(env.CATALOGUE_MAX_AGE_HOURS ?? DEFAULT_MAX_AGE_HOURS), limit = (Number.isFinite(hours) && hours > 0 ? hours : DEFAULT_MAX_AGE_HOURS) * 3600000;
  if (nowMs - Date.parse(entry.snapshot.built_at) > limit) throw unavailable();
  return entry;
}

// Same contract as the previous readCatalogue: {as_of, scope, rows}.
export async function readSnapshotCatalogue(env, now, scope, helpers) {
  const entry = await loadSnapshot(env, now), today = helpers.today(now);
  let mapped = entry.rows.get(today);
  if (!mapped) {
    const rows = [], aliases = new Map();
    for (const item of entry.snapshot.items) {
      const row = mapListing(item, today, helpers);
      if (!row) continue;
      rows.push(row);
      for (const alias of item.alias_ids ?? []) aliases.set(alias, row.id);
    }
    mapped = { rows, aliases };
    entry.rows.clear(); entry.rows.set(today, mapped);
  }
  const resolve = id => mapped.aliases.get(id) ?? id;
  let rows = mapped.rows;
  if (scope.kind === 'market') rows = rows.filter(r => r.market === scope.market);
  else if (scope.kind === 'ids') { const wanted = new Set(scope.ids.map(resolve)); rows = rows.filter(r => wanted.has(r.id)); }
  else if (scope.kind === 'detail') { const target = rows.find(r => r.id === resolve(scope.id)); rows = target ? rows.filter(r => r.market === target.market) : []; }
  // Callers sort and mutate nothing on the row objects themselves, but they do
  // sort the array, so hand each request its own array.
  return { schema: SNAPSHOT_SCHEMA, as_of: entry.snapshot.built_at, scope, source: 'catalogue_snapshot', rows: [...rows] };
}
