// US locations for catalogue listings (16 Dec 2026, Phase 2), from the listing's own location text, city and state
// only, with local public-domain US Census data (../findpitches-geo/us-geo.mjs): no network, no API, no cost.
//
//   a ZIP written after its state            -> the ZIP area's centre, precision 'postcode' (approximate)
//   the listing's city in its state           -> the city's centre,     precision 'town'     (approximate)
//   a state only                              -> no point; the missing state is filled
//   nothing, or text that contradicts itself  -> no change; queued for location enrichment (location_enrichment)
//
// Rules (approved by Chris, 16 Dec 2026):
//   - conservative: a name that could be several places is never guessed; a ZIP in another state is not used;
//   - non-destructive: venue, address, place and area positions are never touched (only rows with no position, or
//     one this step set, are read); a state already on the listing is never replaced;
//   - a city or ZIP centre is never a venue: the precision says what it is, and the site labels it approximate;
//   - idempotent and resumable: a listing is read again only when its location text changes (a 'geo_us' event
//     records the text read) or US_GEO_VERSION changes; at most `maxWrites` listings are read per run, the rest wait;
//   - auditable and reversible: every read is a 'geo_us' listing event; a change keeps the previous position and
//     state in `was`, so it can be undone exactly.
import { contentHash, detailsOf } from './model.mjs';
import { locateListing, STATES } from '../findpitches-geo/us-geo.mjs';

export const US_GEO_VERSION = 'us1';
const OURS = ['postcode', 'town'];
export const locationKey = row => [US_GEO_VERSION, row.location ?? '', row.locality ?? '', row.region_code ?? '', row.region ?? ''].join('|');
const host = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return null; } };

// What a listing becomes, from what was read. Only fields that change are returned.
export function usPlacement(row, r) {
  const out = {}, current = row.coordinate_precision ?? null;
  if (r.outcome === 'zip' || r.outcome === 'city') {
    if (row.lat !== r.lat || row.lng !== r.lng || current !== r.precision) Object.assign(out, { lat: r.lat, lng: r.lng, coordinate_precision: r.precision });
  } else if (OURS.includes(current)) Object.assign(out, { lat: null, lng: null, coordinate_precision: null }); // placed by us from text that changed
  if (!row.region_code && r.state && (r.outcome === 'zip' || r.outcome === 'city' || r.outcome === 'state_only')) Object.assign(out, { region_code: r.state, region: row.region ?? STATES[r.state] });
  return out;
}
export const enrichmentReason = r => r.outcome === 'none' ? 'no_location' : r.outcome === 'conflict' ? 'conflict' : r.outcome === 'state_only' ? 'no_point' : null;

export async function assignUS(db, now, { maxWrites = 200, dryRun = false } = {}) {
  const rows = (await db.prepare("SELECT * FROM listings WHERE status='published' AND country='US' AND (coordinate_precision IS NULL OR coordinate_precision IN ('postcode','town'))").all()).results;
  const read = new Map();
  for (const e of (await db.prepare("SELECT listing_id, detail FROM listing_events WHERE kind='geo_us' ORDER BY id").all()).results) { try { read.set(e.listing_id, JSON.parse(e.detail).key); } catch { /* not ours */ } }
  const summary = { listings: rows.length, waiting: 0, read: 0, placed_zip: 0, placed_city: 0, state_filled: 0, cleared: 0, queued: { no_location: 0, no_point: 0, conflict: 0 }, resolved: 0, deferred: 0 };
  let writes = 0;
  for (const row of rows) {
    const k = locationKey(row);
    if (read.get(row.id) === k) continue;
    summary.waiting++;
    if (writes >= maxWrites) { summary.deferred++; continue; }
    // The listing's own state: its code, or its state name where only the name was imported.
    const r = locateListing({ location: row.location, locality: row.locality, region_code: row.region_code ?? row.region }), change = usPlacement(row, r), reason = enrichmentReason(r);
    if ('lat' in change) { if (change.lat === null) summary.cleared++; else summary[r.outcome === 'zip' ? 'placed_zip' : 'placed_city']++; }
    if ('region_code' in change) summary.state_filled++;
    if (reason) summary.queued[reason]++;
    summary.read++; writes++;
    if (dryRun) continue;
    if (Object.keys(change).length) {
      const next = { ...row, ...change }, listing = { ...next, sells: JSON.parse(row.sells ?? '[]'), ...(typeof row.details === 'string' ? { details: detailsOf(row) } : {}) };
      await db.prepare('UPDATE listings SET lat=?,lng=?,coordinate_precision=?,region=?,region_code=?,content_hash=?,last_changed_at=? WHERE id=?')
        .bind(next.lat ?? null, next.lng ?? null, next.coordinate_precision ?? null, next.region ?? null, next.region_code ?? null, await contentHash(listing), now, row.id).run();
    }
    if (reason) await db.prepare(`INSERT INTO location_enrichment(listing_id,country,reason,note,source_host,discovery_source,status,first_queued_at,last_seen_at) VALUES (?,?,?,?,?,?,'open',?,?)
      ON CONFLICT(listing_id) DO UPDATE SET reason=excluded.reason,note=excluded.note,status='open',last_seen_at=excluded.last_seen_at,resolved_at=NULL`)
      .bind(row.id, 'US', reason, r.note ?? null, host(row.source_url), row.discovery_source ?? null, now, now).run();
    else if ((await db.prepare("UPDATE location_enrichment SET status='resolved',resolved_at=?,last_seen_at=? WHERE listing_id=? AND status='open'").bind(now, now, row.id).run()).meta?.changes) summary.resolved++;
    // The key of the text as it now stands (a filled state is part of it), so the listing is not read again for it.
    const detail = { key: locationKey({ ...row, ...change }), outcome: r.outcome, ...(r.label ? { place: r.label } : {}), ...(r.state ? { state: r.state } : {}), ...(r.note ? { note: r.note } : {}), source: 'us-census-2024',
      ...('lat' in change ? { precision: change.coordinate_precision, was: [row.lat ?? null, row.lng ?? null, row.coordinate_precision ?? null] } : {}),
      ...('region_code' in change ? { state_filled: change.region_code, was_state: [row.region ?? null, row.region_code ?? null] } : {}) };
    await db.prepare('INSERT INTO listing_events(listing_id,kind,detail,at) VALUES (?,?,?,?)').bind(row.id, 'geo_us', JSON.stringify(detail), now).run();
  }
  return summary;
}
