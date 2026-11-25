// The customer site never queries the catalogue database. It reads one
// prebuilt snapshot (a single KV value) of every published listing.
import { eventKey, day, USABLE_STATES, withoutHost, DIRECT_ORIGIN, detailsOf } from './model.mjs';
import { publishedListings, refreshStatuses, prune } from './store.mjs';

export const SNAPSHOT_SCHEMA = 'findpitches-catalogue-snapshot-v1';
export const SNAPSHOT_KEY = 'catalogue:current';

const commonPrefix = titles => {
  let prefix = titles[0];
  for (const title of titles) while (!title.toLowerCase().startsWith(prefix.toLowerCase())) prefix = prefix.slice(0, -1);
  prefix = prefix.replace(/[\s\-–—:|,(]+(?:at|for|the)?\s*$/i, '').trim();
  return prefix.length >= 10 ? prefix : null;
};

const item = l => ({
  // Rows stored before the hostname rule existed are cleaned here as well, so
  // a source hostname cannot reach public text whatever the row holds.
  id: l.id, country: l.country, kind: l.kind, type: l.type, title: withoutHost(l.title) ?? l.title,
  organiser: withoutHost(l.organiser), organiser_type: l.organiser_type,
  location: l.location, locality: l.locality, region: l.region, region_code: l.region_code,
  lat: l.lat, lng: l.lng, coordinate_precision: l.coordinate_precision,
  event_start: l.event_start, event_end: l.event_end, application_deadline: l.application_deadline,
  // An operator approval publishes a listing whatever its recorded state. The
  // site only shows states a trader can act on, so it is shown as "enquire".
  application_state: l.review === 'approved' && !USABLE_STATES.includes(l.application_state) ? 'ENQUIRY_AVAILABLE' : l.application_state, sells: l.sells,
  source_url: l.source_url, application_url: l.application_url, checked_at: l.source_checked_at,
  // Only listings that have them carry these keys, so every other item is
  // exactly as before. `details.restricted` is subscriber-only: the site maps it
  // into its paid fields (customer-read.mapListing) and never renders it publicly.
  ...(detailsOf(l) ? { details: detailsOf(l) } : {}),
  ...(l.origin === DIRECT_ORIGIN ? { provenance: 'organiser', revision: l.origin_revision ?? 0 } : {}),
});

// One entry per opportunity. Several application forms for the same event
// (same organiser, date and place) become one entry carrying every route.
export function groupListings(listings) {
  const groups = new Map(), out = [];
  for (const listing of listings) {
    const key = eventKey(listing);
    if (!key) { out.push(item(listing)); continue; }
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(listing);
  }
  for (const members of groups.values()) {
    members.sort((a, b) => a.id.localeCompare(b.id));
    const primary = item(members[0]);
    if (members.length > 1) {
      primary.title = commonPrefix(members.map(m => m.title)) ?? members[0].title;
      primary.routes = members.map(m => ({ label: m.title, url: m.application_url }));
      primary.alias_ids = members.slice(1).map(m => m.id);
      primary.sells = [...new Set(members.flatMap(m => m.sells))].sort();
      const deadlines = members.map(m => m.application_deadline).filter(Boolean).sort();
      primary.application_deadline = deadlines.length === members.length ? deadlines[deadlines.length - 1] : null;
      primary.checked_at = members.map(m => m.source_checked_at).filter(Boolean).sort().pop() ?? null;
    }
    out.push(primary);
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

export async function buildSnapshot(db, now = new Date().toISOString(), { deferMeta = false } = {}) {
  const refreshed = await refreshStatuses(db, now), pruned = await prune(db, now);
  const listings = await publishedListings(db), items = groupListings(listings);
  const snapshot = { schema: SNAPSHOT_SCHEMA, built_at: now, day: day(now), count: items.length, listings: listings.length, items };
  if (!deferMeta) await recordSnapshot(db, snapshot);
  return { snapshot, refreshed, pruned };
}

// The times /health reports. The Worker records them only after the snapshot
// is stored, so a failed store can never look like a fresh snapshot.
export async function recordSnapshot(db, snapshot) {
  for (const [key, value] of [['snapshot_built_at', snapshot.built_at], ['snapshot_count', String(snapshot.count)], ['snapshot_listings', String(snapshot.listings)]])
    await db.prepare('INSERT INTO catalogue_meta(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').bind(key, value).run();
}

export async function storeSnapshot(kv, snapshot) {
  const body = JSON.stringify(snapshot);
  await kv.put(SNAPSHOT_KEY, body);
  return { bytes: body.length };
}
