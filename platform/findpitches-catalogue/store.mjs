// Catalogue storage on D1 (or the local SQLite facade in tests).
//
// Every operation updates a listing row in place. Re-delivering or re-checking
// an unchanged opportunity writes at most one small UPDATE and never adds rows.
import { normalise, contentHash, decide, nextCheck, sha256, addDays, CONTENT_FIELDS, RECHECK_DAYS, USABLE_STATES } from './model.mjs';

const q = (db, sql, ...values) => db.prepare(sql).bind(...values);
const HOUR = 3600000;
// A producer re-delivery only counts as fresher evidence if it moves the
// "source seen working" time forward by this much. Stops write churn.
const FRESHNESS_STEP_HOURS = 20;
// Fields an importer may leave empty without erasing a value we already hold.
const KEEP_IF_MISSING = ['type', 'organiser', 'organiser_type', 'location', 'locality', 'region', 'region_code', 'lat', 'lng', 'coordinate_precision', 'application_deadline'];
const ID = /^ent_[a-f0-9]{32}$/;

const row = listing => ({ ...listing, sells: JSON.stringify(listing.sells ?? []) });
const unrow = r => (r ? { ...r, sells: JSON.parse(r.sells ?? '[]') } : null);

async function logEvent(db, id, kind, detail, now) {
  await q(db, 'INSERT INTO listing_events(listing_id,kind,detail,at) VALUES (?,?,?,?)', id, kind, detail ?? null, now).run();
}

async function findExisting(db, listing, requestedId) {
  if (requestedId) {
    const byId = await q(db, 'SELECT * FROM listings WHERE id=?', requestedId).first();
    if (byId) return byId;
  }
  // The delivering pipeline's own id comes first: when it reports a new URL or
  // a new date for a record it already sent, that is an update to the same
  // listing, not a second listing.
  if (listing.origin_ref) {
    const byOrigin = await q(db, 'SELECT * FROM listings WHERE origin=? AND origin_ref=? LIMIT 1', listing.origin, listing.origin_ref).first();
    if (byOrigin) return byOrigin;
  }
  const candidates = (await q(db, 'SELECT * FROM listings WHERE url_key=?', listing.url_key).all()).results;
  if (!candidates.length) return null;
  return candidates.find(c => c.origin === listing.origin && listing.origin_ref && c.origin_ref === listing.origin_ref)
    ?? candidates.find(c => c.title_key === listing.title_key)
    // The same page reported by a different source (e.g. the old PitchList
    // catalogue and the discovery producer) is the same opportunity.
    ?? (candidates.length === 1 && candidates[0].origin !== listing.origin ? candidates[0] : null);
}

// Insert or update one candidate. Returns {id, outcome} where outcome is one of
// inserted | changed | refreshed | unchanged | older_ignored | superseded | rejected:<reason>.
export async function upsertListing(db, candidate, now) {
  const { listing, rejected } = normalise(candidate);
  if (rejected) { await recordRejection(db, candidate, rejected, now); return { id: null, outcome: 'rejected:' + rejected }; }
  const requestedId = ID.test(candidate.id ?? '') ? candidate.id : null;
  const existing = unrow(await findExisting(db, listing, requestedId));

  if (!existing) {
    const id = requestedId ?? 'ent_' + (await sha256(listing.url_key + '|' + listing.title_key)).slice(0, 32);
    const seen = listing.source_checked_at;
    const due = seen ? addDays(seen, RECHECK_DAYS[listing.kind]) : now;
    const fresh = { ...listing, id, review: 'auto', check_failures: 0, last_check_result: null };
    const verdict = decide(fresh, now);
    await q(db, `INSERT INTO listings (id,url_key,title_key,country,kind,type,title,organiser,organiser_type,location,locality,region,region_code,lat,lng,coordinate_precision,event_start,event_end,application_deadline,application_state,source_url,application_url,source_host,sells,origin,origin_ref,review,status,status_reason,content_hash,first_seen_at,last_seen_at,last_changed_at,source_checked_at,next_check_at,discovery_source,discovery_detail)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'auto',?,?,?,?,?,?,?,?,?,?)`,
      id, listing.url_key, listing.title_key, listing.country, listing.kind, listing.type, listing.title, listing.organiser, listing.organiser_type, listing.location, listing.locality, listing.region, listing.region_code, listing.lat, listing.lng, listing.coordinate_precision, listing.event_start, listing.event_end, listing.application_deadline, listing.application_state, listing.source_url, listing.application_url, listing.source_host, JSON.stringify(listing.sells), listing.origin, listing.origin_ref,
      verdict.publish ? 'published' : 'suppressed', verdict.reason, await contentHash(listing), now, now, now, seen, due < now ? now : due, listing.discovery_source, listing.discovery_detail).run();
    // A record that was refused earlier and is now listable no longer counts as refused.
    if (listing.origin_ref) await q(db, 'DELETE FROM ingest_rejections WHERE key=?', listing.origin + '|' + listing.origin_ref).run();
    return { id, outcome: 'inserted', published: verdict.publish, reason: verdict.reason };
  }

  // One pipeline can hold two records for the same page (an old id it has
  // withdrawn and the id it now uses). The withdrawn one must not close the
  // listing the live one keeps open: a closure only counts from the record
  // that owns the listing, from another pipeline, or from our own checks.
  if (existing.origin === listing.origin && listing.origin_ref && existing.origin_ref && existing.origin_ref !== listing.origin_ref && !USABLE_STATES.includes(listing.application_state))
    return { id: existing.id, outcome: 'superseded' };

  const had = Date.parse(existing.source_checked_at ?? '') || 0, got = Date.parse(listing.source_checked_at ?? '') || 0;
  if (got && had && got < had - FRESHNESS_STEP_HOURS * HOUR) return { id: existing.id, outcome: 'older_ignored' };

  const merged = { ...existing };
  for (const field of CONTENT_FIELDS) {
    const value = listing[field];
    const empty = value === null || value === undefined || (Array.isArray(value) && !value.length);
    if (empty && KEEP_IF_MISSING.includes(field)) continue;
    if (field === 'sells' && empty) continue;
    merged[field] = value;
  }
  const hash = await contentHash(merged), changed = hash !== existing.content_hash;
  const fresher = got > had + FRESHNESS_STEP_HOURS * HOUR;
  if (!changed && !fresher) return { id: existing.id, outcome: 'unchanged' };

  if (fresher) {
    merged.source_checked_at = listing.source_checked_at;
    // Newer first-hand evidence that the source works supersedes an older
    // failed check of ours (for example a host that blocks our egress).
    if (!existing.last_check_at || got > Date.parse(existing.last_check_at)) { merged.check_failures = 0; merged.last_check_result = 'producer_ok'; }
  }
  const verdict = decide(merged, now), status = verdict.publish ? 'published' : 'suppressed';
  // The pipeline that owns the listing keeps its identity keys and its lane
  // up to date; another pipeline reporting the same page does not take it over.
  const owner = existing.origin === listing.origin;
  await q(db, `UPDATE listings SET url_key=?,title_key=?,discovery_source=?,discovery_detail=?,kind=?,type=?,title=?,organiser=?,organiser_type=?,location=?,locality=?,region=?,region_code=?,lat=?,lng=?,coordinate_precision=?,event_start=?,event_end=?,application_deadline=?,application_state=?,source_url=?,application_url=?,source_host=?,sells=?,
      content_hash=?,last_seen_at=?,last_changed_at=?,source_checked_at=?,check_failures=?,last_check_result=?,status=?,status_reason=? WHERE id=?`,
    owner ? listing.url_key : existing.url_key, owner ? listing.title_key : existing.title_key,
    owner ? listing.discovery_source ?? existing.discovery_source ?? null : existing.discovery_source ?? null, owner ? listing.discovery_detail ?? existing.discovery_detail ?? null : existing.discovery_detail ?? null,
    merged.kind, merged.type, merged.title, merged.organiser, merged.organiser_type, merged.location, merged.locality, merged.region, merged.region_code, merged.lat, merged.lng, merged.coordinate_precision, merged.event_start, merged.event_end, merged.application_deadline, merged.application_state, merged.source_url, merged.application_url, listing.source_host ?? existing.source_host, JSON.stringify(merged.sells),
    hash, now, changed ? now : existing.last_changed_at, merged.source_checked_at, merged.check_failures, merged.last_check_result, status, verdict.reason, existing.id).run();
  if (status !== existing.status) await logEvent(db, existing.id, status, verdict.reason, now);
  else if (changed) await logEvent(db, existing.id, 'changed', null, now);
  return { id: existing.id, outcome: changed ? 'changed' : 'refreshed', published: verdict.publish, reason: verdict.reason };
}

// A candidate that cannot be listed at all is kept with its reason: one row
// per record, touched at most once a day however often it is re-delivered.
const rejectionKey = async c => (c.origin ?? 'unknown') + '|' + (c.origin_ref ?? 'h:' + (await sha256([c.title ?? null, c.source_url ?? null, c.application_url ?? null])).slice(0, 32));
const short = (value, n) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, n) : null) || null;
async function recordRejection(db, candidate, reason, now) {
  const key = await rejectionKey(candidate), had = await q(db, 'SELECT reason,last_seen_at FROM ingest_rejections WHERE key=?', key).first();
  if (had && had.reason === reason && Date.parse(now) - Date.parse(had.last_seen_at) < FRESHNESS_STEP_HOURS * HOUR) return;
  await q(db, `INSERT INTO ingest_rejections(key,origin,origin_ref,reason,title,source_url,country,first_seen_at,last_seen_at) VALUES (?,?,?,?,?,?,?,?,?)
      ON CONFLICT(key) DO UPDATE SET reason=excluded.reason,title=excluded.title,source_url=excluded.source_url,country=excluded.country,last_seen_at=excluded.last_seen_at,times=times+1`,
    key, candidate.origin ?? 'unknown', candidate.origin_ref ?? null, reason, short(candidate.title, 300), short(candidate.source_url ?? candidate.application_url, 500), short(candidate.country, 8), now, now).run();
}

export async function upsertMany(db, candidates, now) {
  const summary = { total: 0 };
  for (const candidate of candidates) {
    const result = await upsertListing(db, candidate, now);
    summary.total++;
    summary[result.outcome] = (summary[result.outcome] ?? 0) + 1;
  }
  return summary;
}

// Listings whose source should be looked at now. Ended events and operator
// rejections are never rechecked.
export async function dueListings(db, now, limit = 20) {
  const result = await q(db, `SELECT * FROM listings WHERE next_check_at<=? AND review<>'rejected'
      AND (status='published' OR status_reason IN ('source_gone','stale_unchecked','source_says_closed','never_checked'))
    ORDER BY next_check_at LIMIT ?`, now, limit).all();
  return result.results.map(unrow);
}

// Record the outcome of looking at a listing's source. One UPDATE, no new rows
// unless publication status flips.
// outcome: {result: 'ok'|'closed_signal'|'gone'|'transient', page_hash?, detail?}
export async function applyCheck(db, listing, outcome, now) {
  const good = outcome.result === 'ok' || outcome.result === 'closed_signal';
  const next = {
    ...listing,
    check_failures: good ? 0 : (listing.check_failures ?? 0) + 1,
    last_check_result: outcome.result === 'transient' ? 'transient:' + (outcome.detail ?? 'error') : outcome.result,
    source_checked_at: good ? now : listing.source_checked_at,
    page_hash: good ? outcome.page_hash ?? listing.page_hash : listing.page_hash,
  };
  const verdict = decide(next, now), status = verdict.publish ? 'published' : 'suppressed';
  await q(db, 'UPDATE listings SET check_failures=?,last_check_result=?,last_check_at=?,source_checked_at=?,page_hash=?,next_check_at=?,status=?,status_reason=? WHERE id=?',
    next.check_failures, next.last_check_result, now, next.source_checked_at, next.page_hash ?? null, nextCheck(listing, outcome.result, now), status, verdict.reason, listing.id).run();
  if (status !== listing.status) await logEvent(db, listing.id, status, verdict.reason, now);
  return { id: listing.id, status, reason: verdict.reason };
}

// Date- and age-driven withdrawals (event ended, deadline passed, gone stale).
// Only published rows can change here, so this is a small pass.
export async function refreshStatuses(db, now) {
  const published = (await q(db, "SELECT * FROM listings WHERE status='published'").all()).results.map(unrow);
  let suppressed = 0;
  for (const listing of published) {
    const verdict = decide(listing, now);
    if (verdict.publish) continue;
    await q(db, "UPDATE listings SET status='suppressed',status_reason=? WHERE id=?", verdict.reason, listing.id).run();
    await logEvent(db, listing.id, 'suppressed', verdict.reason, now);
    suppressed++;
  }
  return { published: published.length - suppressed, suppressed };
}

// Keep the database bounded: drop old event-log rows and long-finished events.
export async function prune(db, now) {
  const events = await q(db, 'DELETE FROM listing_events WHERE at<?', addDays(now, -90)).run();
  await q(db, 'DELETE FROM ingest_rejections WHERE last_seen_at<?', addDays(now, -90)).run();
  const ended = await q(db, "DELETE FROM listings WHERE kind='dated' AND status='suppressed' AND status_reason IN ('event_ended','deadline_passed') AND COALESCE(event_end,event_start,application_deadline)<?", addDays(now, -180).slice(0, 10)).run();
  return { events_removed: events.meta?.changes ?? 0, listings_removed: ended.meta?.changes ?? 0 };
}

export async function setReview(db, id, review, now) {
  if (!['auto', 'approved', 'rejected'].includes(review)) throw new Error('invalid_review');
  const existing = unrow(await q(db, 'SELECT * FROM listings WHERE id=?', id).first());
  if (!existing) throw new Error('listing_not_found');
  const verdict = decide({ ...existing, review }, now), status = verdict.publish ? 'published' : 'suppressed';
  await q(db, 'UPDATE listings SET review=?,status=?,status_reason=? WHERE id=?', review, status, verdict.reason, id).run();
  await logEvent(db, id, 'review:' + review, verdict.reason, now);
  return { id, status, reason: verdict.reason };
}

export async function publishedListings(db) {
  return (await q(db, "SELECT * FROM listings WHERE status='published' ORDER BY id").all()).results.map(unrow);
}

export async function status(db) {
  const counts = (await q(db, 'SELECT country,status,COALESCE(status_reason,\'\') AS reason,COUNT(*) AS n FROM listings GROUP BY 1,2,3 ORDER BY 1,2,4 DESC').all()).results;
  const due = await q(db, "SELECT COUNT(*) AS n FROM listings WHERE next_check_at<=? AND status='published'", new Date().toISOString()).first();
  const meta = Object.fromEntries((await q(db, 'SELECT key,value FROM catalogue_meta').all()).results.map(r => [r.key, r.value]));
  // Replenishment: listings first seen per day, by pipeline and lane, for the
  // last 14 days. A historical import shows up as one large day under its own
  // origin, so it cannot be mistaken for discovery.
  const since = addDays(new Date().toISOString(), -14);
  const arrivals = (await q(db, `SELECT substr(first_seen_at,1,10) AS day,origin,COALESCE(discovery_source,'') AS lane,country,COUNT(*) AS new_listings,SUM(status='published') AS published,COUNT(DISTINCT source_host) AS source_sites
      FROM listings WHERE first_seen_at>=? GROUP BY 1,2,3,4 ORDER BY 1 DESC,5 DESC`, since).all()).results;
  const rejections = (await q(db, 'SELECT origin,reason,COUNT(*) AS n,MAX(last_seen_at) AS last_seen_at FROM ingest_rejections GROUP BY 1,2 ORDER BY 3 DESC').all()).results;
  return { counts, checks_due: due?.n ?? 0, arrivals, rejections, meta };
}

export { row, unrow };
