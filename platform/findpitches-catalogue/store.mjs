// Catalogue storage on D1 (or the local SQLite facade in tests).
//
// Every operation updates a listing row in place. Re-delivering or re-checking
// an unchanged opportunity writes at most one small UPDATE and never adds rows.
import { normalise, contentHash, decide, nextCheck, sha256, addDays, CONTENT_FIELDS, RECHECK_DAYS, USABLE_STATES, HISTORICAL_ORIGINS, sameTitle, DIRECT_ORIGIN, detailsOf } from './model.mjs';
import { directListingId, duplicateCandidates } from './direct.mjs';

const MYCELIUM_ORIGIN = 'mycelium';

const q = (db, sql, ...values) => db.prepare(sql).bind(...values);
const HOUR = 3600000;
// A producer re-delivery only counts as fresher evidence if it moves the
// "source seen working" time forward by this much. Stops write churn.
const FRESHNESS_STEP_HOURS = 20;
// Fields an importer may leave empty without erasing a value we already hold.
const KEEP_IF_MISSING = ['type', 'organiser', 'organiser_type', 'location', 'locality', 'region', 'region_code', 'lat', 'lng', 'coordinate_precision', 'application_deadline'];
const ID = /^ent_[a-f0-9]{32}$/;
// Precedence of the pipelines that can hold a listing: the historical imports
// in the order they are loaded, then every live pipeline.
const rank = origin => { const i = HISTORICAL_ORIGINS.indexOf(origin); return i < 0 ? HISTORICAL_ORIGINS.length : i; };
const historical = origin => HISTORICAL_ORIGINS.includes(origin);
// Dated listings that ended this long ago are pruned, so they are not stored either.
const KEEP_ENDED_DAYS = 180;

const row = listing => ({ ...listing, sells: JSON.stringify(listing.sells ?? []), ...('details' in listing ? { details: listing.details == null ? null : typeof listing.details === 'string' ? listing.details : JSON.stringify(listing.details) } : {}) });
const unrow = r => (r ? { ...r, sells: JSON.parse(r.sells ?? '[]'), ...(typeof r.details === 'string' ? { details: detailsOf(r) } : {}) } : null);
// Direct listings are never source-checked; a far-future check date also keeps
// an earlier catalogue version (after a rollback) from checking them.
const NEVER = '9999-12-31T00:00:00.000Z';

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
    // A re-run of a historical import finds the listing a live pipeline has since taken over,
    // and a discovery pipeline finds the listing an organiser's own submission took over
    // from it (upsertDirect), which it then cannot change. This comes first, so that a row
    // the same record created while an earlier catalogue version was running (after a
    // rollback) never takes the record back.
    const adopted = await q(db, 'SELECT * FROM listings WHERE imported_from=? LIMIT 1', listing.origin + ':' + listing.origin_ref).first();
    if (adopted) return adopted;
    const byOrigin = await q(db, 'SELECT * FROM listings WHERE origin=? AND origin_ref=? LIMIT 1', listing.origin, listing.origin_ref).first();
    if (byOrigin) return byOrigin;
  }
  const candidates = (await q(db, 'SELECT * FROM listings WHERE url_key=?', listing.url_key).all()).results;
  if (!candidates.length) return null;
  return candidates.find(c => c.origin === listing.origin && listing.origin_ref && c.origin_ref === listing.origin_ref)
    ?? candidates.find(c => c.title_key === listing.title_key)
    // The same page reported by a different source (e.g. the old PitchList
    // catalogue and the discovery producer) is the same opportunity.
    // (Not when that listing was taken over from another record of this same import.)
    // Only a confident match counts: the one listing on that exact page, with
    // a title that describes the same thing. Otherwise the record is a separate
    // opportunity on the same page and gets its own listing.
    ?? (candidates.length === 1 && candidates[0].origin !== listing.origin && !candidates[0].imported_from?.startsWith(listing.origin + ':') && sameTitle(candidates[0].title, listing.title) ? candidates[0] : null);
}

// Insert or update one candidate. Returns {id, outcome} where outcome is one of
// inserted | changed | refreshed | unchanged | older_ignored | superseded | expired | rejected:<reason>.
export async function upsertListing(db, candidate, now) {
  const { listing, rejected } = normalise(candidate);
  if (rejected) {
    await recordRejection(db, candidate, rejected, now);
    // If this pipeline's earlier, valid version of the record is listed, the
    // listing must not stay up on the strength of a record that is now refused.
    // (Not for a direct listing: a refused update is reported to the administrator,
    // and the organiser's approved listing stays as it was.)
    if (typeof candidate.origin === 'string' && typeof candidate.origin_ref === 'string' && candidate.origin !== DIRECT_ORIGIN) {
      const owned = await q(db, "SELECT id FROM listings WHERE origin=? AND origin_ref=? AND status='published' LIMIT 1", candidate.origin, candidate.origin_ref).first();
      if (owned) {
        await q(db, "UPDATE listings SET application_state='UNKNOWN',status='suppressed',status_reason='not_open_to_traders',last_changed_at=? WHERE id=?", now, owned.id).run();
        await logEvent(db, owned.id, 'suppressed', 'owner_record_refused:' + rejected, now);
      }
    }
    return { id: null, outcome: 'rejected:' + rejected };
  }
  if (listing.origin === DIRECT_ORIGIN) return upsertDirect(db, listing, candidate, now);
  const requestedId = ID.test(candidate.id ?? '') ? candidate.id : null;
  const existing = unrow(await findExisting(db, listing, requestedId));
  // An organiser's own approved listing is changed only by its own submission
  // (or by an operator). A discovered record of the same opportunity, including
  // the record of a listing the submission took over, changes nothing.
  if (existing && existing.origin === DIRECT_ORIGIN) return { id: existing.id, outcome: 'superseded' };
  // Mycelium (Chris, 27 Nov 2026): its records add listings of their own and keep those up to date. A Mycelium
  // record that matches a listing another source holds (the producer, an organiser, a historical import) never
  // changes it, never takes it over and never closes it: the match only tells Mycelium the opportunity is known.
  if (existing && listing.origin === MYCELIUM_ORIGIN && existing.origin !== MYCELIUM_ORIGIN)
    return { id: existing.id, outcome: 'known_elsewhere' };

  if (!existing) {
    let id = requestedId ?? 'ent_' + (await sha256(listing.url_key + '|' + listing.title_key)).slice(0, 32);
    // A listing keeps its id when its page or title later changes, so the id
    // derived from this page and title may already belong to another listing.
    if (!requestedId && await q(db, 'SELECT 1 AS x FROM listings WHERE id=?', id).first())
      id = 'ent_' + (await sha256([listing.origin, listing.origin_ref, listing.url_key, listing.title_key, now])).slice(0, 32);
    const seen = listing.source_checked_at;
    const due = seen ? addDays(seen, RECHECK_DAYS[listing.kind]) : now;
    const fresh = { ...listing, id, review: 'auto', check_failures: 0, last_check_result: null };
    const verdict = decide(fresh, now);
    // An event that ended so long ago that prune() would delete the row at the
    // next snapshot is not stored: otherwise every repeat of an import inserts
    // it again and the next snapshot deletes it again.
    if (listing.kind === 'dated' && ['event_ended', 'deadline_passed'].includes(verdict.reason) && (listing.event_end ?? listing.event_start ?? listing.application_deadline) < addDays(now, -KEEP_ENDED_DAYS).slice(0, 10))
      return { id: null, outcome: 'expired' };
    // The organiser already advertises this opportunity directly: a strong match
    // is not listed a second time (it stays on the refusal list, with the listing
    // it duplicates); a possible match is listed and flagged for the administrator.
    const twin = await directTwin(db, listing);
    if (twin?.level === 'strong') {
      await recordRejection(db, candidate, 'duplicate_of_direct:' + twin.id, now);
      return { id: null, outcome: 'rejected:duplicate_of_direct' };
    }
    await q(db, `INSERT INTO listings (id,url_key,title_key,country,kind,type,title,organiser,organiser_type,location,locality,region,region_code,lat,lng,coordinate_precision,event_start,event_end,application_deadline,application_state,source_url,application_url,source_host,sells,origin,origin_ref,review,status,status_reason,content_hash,first_seen_at,last_seen_at,last_changed_at,source_checked_at,next_check_at,discovery_source,discovery_detail)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'auto',?,?,?,?,?,?,?,?,?,?)`,
      id, listing.url_key, listing.title_key, listing.country, listing.kind, listing.type, listing.title, listing.organiser, listing.organiser_type, listing.location, listing.locality, listing.region, listing.region_code, listing.lat, listing.lng, listing.coordinate_precision, listing.event_start, listing.event_end, listing.application_deadline, listing.application_state, listing.source_url, listing.application_url, listing.source_host, JSON.stringify(listing.sells), listing.origin, listing.origin_ref,
      verdict.publish ? 'published' : 'suppressed', verdict.reason, await contentHash(listing), now, now, now, seen, due < now ? now : due, listing.discovery_source, listing.discovery_detail).run();
    // A record that was refused earlier and is now listable no longer counts as refused.
    if (listing.origin_ref) await q(db, 'DELETE FROM ingest_rejections WHERE key=?', listing.origin + '|' + listing.origin_ref).run();
    if (twin) await flagDuplicate(db, id, twin, now);
    return { id, outcome: 'inserted', published: verdict.publish, reason: verdict.reason };
  }

  // One pipeline can hold two records for the same page (an old id it has
  // withdrawn and the id it now uses). The withdrawn one must not close the
  // listing the live one keeps open: a closure only counts from the record
  // that owns the listing, from another pipeline, or from our own checks.
  if (existing.origin === listing.origin && listing.origin_ref && existing.origin_ref && existing.origin_ref !== listing.origin_ref && !USABLE_STATES.includes(listing.application_state))
    return { id: existing.id, outcome: 'superseded' };

  const had = Date.parse(existing.source_checked_at ?? '') || 0, got = Date.parse(listing.source_checked_at ?? '') || 0;
  // A historical import is a fixed set of records, and repeating it must write
  // nothing. These rules make the result independent of how often, and in
  // which order, its records arrive:
  //  - an older pipeline's record never rewrites a listing a newer pipeline
  //    holds (mk1 < v3 < live);
  //  - of two records in one import that describe the same listing, the one
  //    with the later source check holds it; without that, the first one does;
  //  - a record with no source check never rewrites what a checked one said.
  // The listing's own record, matched by its reference, still updates it.
  if (historical(listing.origin)) {
    if (rank(existing.origin) > rank(listing.origin)) return { id: existing.id, outcome: 'superseded' };
    if (existing.origin === listing.origin) {
      const another = (listing.origin_ref && existing.origin_ref && existing.origin_ref !== listing.origin_ref) || (requestedId && requestedId !== existing.id && !existing.imported_from);
      if (another && !(got > had + FRESHNESS_STEP_HOURS * HOUR)) return { id: existing.id, outcome: 'superseded' };
      if (had && !got) return { id: existing.id, outcome: 'older_ignored' };
    }
  }

  const usable = USABLE_STATES.includes(listing.application_state);
  // A listing that came from a historical import has no live owner. The first
  // usable record a live pipeline delivers for the page takes it over, keeping
  // the public id. A second record of that pipeline for the same page with a
  // different title is then a separate listing instead of the two overwriting
  // each other on every delivery.
  //
  // A later historical import takes over an earlier one's listing in the same
  // way, whatever state it reports (V3 is the later account of the page), so
  // that the earlier import's record cannot write its own version back when
  // that import is repeated. The earlier title and reference are kept.
  const succeed = Boolean(listing.origin_ref) && historical(listing.origin) && rank(listing.origin) > rank(existing.origin);
  const adopt = succeed || (usable && Boolean(listing.origin_ref) && historical(existing.origin) && !historical(listing.origin));
  const owner = existing.origin === listing.origin || adopt;
  // The record that owns the listing is the same record: the one named on the
  // listing, or (after the pipeline re-identified the page) a usable record of
  // the same pipeline, which then takes the listing over.
  // (An import that succeeds another fills gaps like any second source: a
  // deadline it does not carry is not a deadline removed.)
  const ownRecord = owner && !succeed && (!existing.origin_ref || !listing.origin_ref || existing.origin_ref === listing.origin_ref || usable);
  // An older sighting is ignored, except a withdrawal from the owning record:
  // a withdrawn record carries the time it was last stored, which can predate
  // our own later check of the page, and it must still take effect.
  if (got && had && got < had - FRESHNESS_STEP_HOURS * HOUR && !(ownRecord && !usable)) return { id: existing.id, outcome: 'older_ignored' };

  const merged = { ...existing };
  for (const field of CONTENT_FIELDS) {
    const value = listing[field];
    const empty = value === null || value === undefined || (Array.isArray(value) && !value.length);
    // The owning record removing its deadline is a real change (next cycle
    // opened, or a correction); other gaps never erase what we hold.
    if (empty && KEEP_IF_MISSING.includes(field) && !(field === 'application_deadline' && ownRecord)) continue;
    if (field === 'sells' && empty) continue;
    merged[field] = value;
  }
  const hash = await contentHash(merged), changed = hash !== existing.content_hash;
  const fresher = got > had + FRESHNESS_STEP_HOURS * HOUR;
  if (!changed && !fresher && !adopt) {
    // Same content under the pipeline's new id for this page: the new id takes
    // the listing over now, so the old id's withdrawal cannot close it later.
    if (owner && usable && listing.origin_ref && existing.origin_ref && existing.origin_ref !== listing.origin_ref)
      await q(db, 'UPDATE listings SET origin_ref=? WHERE id=?', listing.origin_ref, existing.id).run();
    return { id: existing.id, outcome: 'unchanged' };
  }

  if (fresher) {
    merged.source_checked_at = listing.source_checked_at;
    // Newer first-hand evidence that the source works supersedes an older
    // failed check of ours (for example a host that blocks our egress).
    if (!existing.last_check_at || got > Date.parse(existing.last_check_at)) { merged.check_failures = 0; merged.last_check_result = 'producer_ok'; }
  }
  const verdict = decide(merged, now), status = verdict.publish ? 'published' : 'suppressed';
  // The pipeline that owns the listing keeps its identity keys and its lane
  // up to date; another pipeline reporting the same page does not take it over.
  await q(db, `UPDATE listings SET origin=?,imported_from=?,imported_title=?,origin_ref=?,url_key=?,title_key=?,discovery_source=?,discovery_detail=?,kind=?,type=?,title=?,organiser=?,organiser_type=?,location=?,locality=?,region=?,region_code=?,lat=?,lng=?,coordinate_precision=?,event_start=?,event_end=?,application_deadline=?,application_state=?,source_url=?,application_url=?,source_host=?,sells=?,
      content_hash=?,last_seen_at=?,last_changed_at=?,source_checked_at=?,check_failures=?,last_check_result=?,status=?,status_reason=? WHERE id=?`,
    adopt ? listing.origin : existing.origin, adopt ? existing.origin + ':' + (existing.origin_ref ?? '') : existing.imported_from ?? null, adopt ? existing.title : existing.imported_title ?? null,
    (owner && usable) || succeed ? listing.origin_ref ?? existing.origin_ref ?? null : existing.origin_ref ?? null,
    owner ? listing.url_key : existing.url_key, owner ? listing.title_key : existing.title_key,
    owner ? listing.discovery_source ?? existing.discovery_source ?? null : existing.discovery_source ?? null, owner ? listing.discovery_detail ?? existing.discovery_detail ?? null : existing.discovery_detail ?? null,
    merged.kind, merged.type, merged.title, merged.organiser, merged.organiser_type, merged.location, merged.locality, merged.region, merged.region_code, merged.lat, merged.lng, merged.coordinate_precision, merged.event_start, merged.event_end, merged.application_deadline, merged.application_state, merged.source_url, merged.application_url, listing.source_host ?? existing.source_host, JSON.stringify(merged.sells),
    hash, now, changed ? now : existing.last_changed_at, merged.source_checked_at, merged.check_failures, merged.last_check_result, status, verdict.reason, existing.id).run();
  if (adopt) await logEvent(db, existing.id, 'adopted', existing.origin + ' -> ' + listing.origin, now);
  if (status !== existing.status) await logEvent(db, existing.id, status, verdict.reason, now);
  else if (changed) await logEvent(db, existing.id, 'changed', null, now);
  // A record refused earlier and accepted now (by matching this listing) no longer counts as refused.
  if (changed && listing.origin_ref) await q(db, 'DELETE FROM ingest_rejections WHERE key=?', listing.origin + '|' + listing.origin_ref).run();
  return { id: existing.id, outcome: changed ? 'changed' : 'refreshed', published: verdict.publish, reason: verdict.reason };
}

// ---------------------------------------------------------------------------
// Directly submitted opportunities (origin "direct", see importers.directRecord).
//
// The submission's revision orders its deliveries: a repeat writes nothing, an
// older revision is ignored, a newer one is applied. The record owns its listing
// completely (an emptied field is emptied); nothing else can change it except an
// operator review. A submission publishes either under its own listing id or,
// when the administrator chose it, by taking over an existing listing: that
// keeps the listing's id, URL and identity keys, so the pipeline that found it
// keeps matching it and is then ignored. A new listing is not published over a
// strong duplicate the administrator has not ruled on (outcome needs_review).
async function upsertDirect(db, listing, candidate, now) {
  const ref = listing.origin_ref, revision = listing.origin_revision, derived = await directListingId(ref);
  const requested = ID.test(candidate.id ?? '') ? candidate.id : derived;
  const own = unrow(await q(db, 'SELECT * FROM listings WHERE origin=? AND origin_ref=? LIMIT 1', DIRECT_ORIGIN, ref).first());
  const refuse = async (reason, id = own?.id ?? null) => { await recordRejection(db, candidate, reason, now); return { id, outcome: 'rejected:' + reason, revision }; };
  if (own) {
    if (requested !== own.id) return refuse('direct_listing_mismatch');
    const held = own.origin_revision ?? 0;
    if (revision < held) return { id: own.id, outcome: 'older_ignored', status: own.status, reason: own.status_reason, revision: held };
    if (revision === held) {
      // The same revision again (a retry after a timeout): applied once already.
      if (await contentHash(listing) === own.content_hash) return { id: own.id, outcome: 'unchanged', status: own.status, reason: own.status_reason, revision };
      return refuse('revision_conflict');
    }
    return writeDirect(db, own, listing, now, false);
  }
  if (requested !== derived) {
    const target = unrow(await q(db, 'SELECT * FROM listings WHERE id=?', requested).first());
    if (!target) return refuse('unknown_listing');
    if (target.origin === DIRECT_ORIGIN) return refuse('listing_held_by_another_submission');
    if (target.country !== listing.country) return refuse('listing_in_another_country');
    return writeDirect(db, target, listing, now, true);
  }
  if (await q(db, 'SELECT 1 AS x FROM listings WHERE id=?', derived).first()) return refuse('listing_id_taken');
  const pool = (await q(db, "SELECT * FROM listings WHERE country=? AND NOT (status='suppressed' AND status_reason IN ('event_ended','deadline_passed','operator_rejected'))", listing.country).all()).results.map(unrow);
  const candidates = duplicateCandidates({ ...listing, id: derived }, pool, { exclude: candidate.distinct_from ?? [] });
  if (candidates.some(c => c.level === 'strong')) {
    await recordRejection(db, candidate, 'needs_review:possible_duplicate', now);
    return { id: null, outcome: 'needs_review', revision, candidates };
  }
  const verdict = decide({ ...listing, id: derived, review: 'auto', check_failures: 0, last_check_result: null }, now), status = verdict.publish ? 'published' : 'suppressed';
  await q(db, `INSERT INTO listings (id,url_key,title_key,country,kind,type,title,organiser,organiser_type,location,locality,region,region_code,lat,lng,coordinate_precision,event_start,event_end,application_deadline,application_state,source_url,application_url,source_host,sells,origin,origin_ref,origin_revision,details,review,status,status_reason,content_hash,first_seen_at,last_seen_at,last_changed_at,source_checked_at,next_check_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'auto',?,?,?,?,?,?,?,?)`,
    derived, listing.url_key, listing.title_key, listing.country, listing.kind, listing.type, listing.title, listing.organiser, listing.organiser_type, listing.location, listing.locality, listing.region, listing.region_code, listing.lat, listing.lng, listing.coordinate_precision, listing.event_start, listing.event_end, listing.application_deadline, listing.application_state, listing.source_url, listing.application_url, listing.source_host, JSON.stringify(listing.sells), DIRECT_ORIGIN, ref, revision, listing.details == null ? null : JSON.stringify(listing.details),
    status, verdict.reason, await contentHash(listing), now, now, now, listing.source_checked_at, NEVER).run();
  await logEvent(db, derived, status, verdict.reason ?? 'direct', now);
  await q(db, 'DELETE FROM ingest_rejections WHERE key=?', DIRECT_ORIGIN + '|' + ref).run();
  return { id: derived, outcome: 'inserted', status, reason: verdict.reason, revision, candidates };
}

// Apply a direct record to its own listing, or take an existing listing over.
async function writeDirect(db, existing, listing, now, takeover) {
  const merged = { ...existing, origin: DIRECT_ORIGIN, origin_ref: listing.origin_ref, origin_revision: listing.origin_revision, details: listing.details,
    source_checked_at: listing.source_checked_at, check_failures: 0, last_check_result: null };
  for (const field of CONTENT_FIELDS) merged[field] = listing[field] ?? (field === 'sells' ? [] : null);
  const hash = await contentHash(merged), changed = hash !== existing.content_hash;
  const verdict = decide(merged, now), status = verdict.publish ? 'published' : 'suppressed';
  // Identity keys stay as they are: for a listing taken over they are what the
  // discovering pipeline matches, and it must keep matching it (and be ignored).
  await q(db, `UPDATE listings SET origin=?,origin_ref=?,origin_revision=?,imported_from=?,imported_title=?,kind=?,type=?,title=?,organiser=?,organiser_type=?,location=?,locality=?,region=?,region_code=?,lat=?,lng=?,coordinate_precision=?,event_start=?,event_end=?,application_deadline=?,application_state=?,source_url=?,application_url=?,source_host=?,sells=?,details=?,
      content_hash=?,last_seen_at=?,last_changed_at=?,source_checked_at=?,next_check_at=?,check_failures=0,last_check_result=NULL,status=?,status_reason=? WHERE id=?`,
    DIRECT_ORIGIN, listing.origin_ref, listing.origin_revision,
    takeover ? existing.origin + ':' + (existing.origin_ref ?? '') : existing.imported_from ?? null, takeover ? existing.imported_title ?? existing.title : existing.imported_title ?? null,
    merged.kind, merged.type, merged.title, merged.organiser, merged.organiser_type, merged.location, merged.locality, merged.region, merged.region_code, merged.lat, merged.lng, merged.coordinate_precision, merged.event_start, merged.event_end, merged.application_deadline, merged.application_state, merged.source_url, merged.application_url, listing.source_host ?? null, JSON.stringify(merged.sells),
    merged.details == null ? null : JSON.stringify(merged.details), hash, now, changed ? now : existing.last_changed_at, merged.source_checked_at, NEVER, status, verdict.reason, existing.id).run();
  if (takeover) await logEvent(db, existing.id, 'adopted', `${existing.origin}:${existing.origin_ref ?? ''}${existing.imported_from ? ' (from ' + existing.imported_from + ')' : ''} -> ${DIRECT_ORIGIN}`, now);
  if (status !== existing.status) await logEvent(db, existing.id, status, verdict.reason, now);
  else if (changed) await logEvent(db, existing.id, 'changed', null, now);
  await q(db, 'DELETE FROM ingest_rejections WHERE key=?', DIRECT_ORIGIN + '|' + listing.origin_ref).run();
  return { id: existing.id, outcome: takeover ? 'claimed' : changed ? 'changed' : 'refreshed', status, reason: verdict.reason, revision: listing.origin_revision };
}

// The direct listing a newly discovered record would duplicate, if any.
async function directTwin(db, listing) {
  const rows = (await q(db, 'SELECT * FROM listings WHERE origin=? AND country=?', DIRECT_ORIGIN, listing.country).all()).results;
  return rows.length ? duplicateCandidates(listing, rows.map(unrow))[0] ?? null : null;
}

// A discovered listing that may duplicate a direct one, for the administrator.
async function flagDuplicate(db, id, twin, now) {
  await q(db, 'INSERT INTO catalogue_meta(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', 'duplicate-flag:' + id,
    JSON.stringify({ listing_id: id, direct_id: twin.id, level: twin.level, reasons: twin.reasons, flagged_at: now })).run();
}

// For the direct pipeline: where its listings stand, and whether the stored
// snapshot (what the site serves) reflects their latest change yet.
export async function directStatus(db, ids) {
  const built = (await q(db, "SELECT value FROM catalogue_meta WHERE key='snapshot_built_at'").first())?.value ?? null;
  const out = [];
  for (const id of ids) {
    const r = await q(db, 'SELECT id,origin,origin_ref,origin_revision,status,status_reason,content_hash,last_changed_at FROM listings WHERE id=?', id).first();
    if (!r) { out.push({ id, found: false }); continue; }
    if (r.origin !== DIRECT_ORIGIN) { out.push({ id, found: true, origin: r.origin, status: r.status }); continue; }
    const current = Boolean(built && built >= r.last_changed_at);
    out.push({ id, found: true, origin: r.origin, submission_id: r.origin_ref, revision: r.origin_revision, status: r.status, reason: r.status_reason, last_changed_at: r.last_changed_at,
      snapshot_built_at: built, published_live: current && r.status === 'published', withdrawn_live: current && r.status === 'suppressed' });
  }
  return out;
}

export async function duplicateFlags(db) {
  return (await q(db, "SELECT value FROM catalogue_meta WHERE key LIKE 'duplicate-flag:%' ORDER BY key").all()).results.map(r => JSON.parse(r.value));
}

// The listings an administrator should look at before publishing a submission.
export async function candidatesFor(db, candidate) {
  const { listing, rejected } = normalise(candidate);
  if (rejected) return { rejected };
  const pool = (await q(db, "SELECT * FROM listings WHERE country=? AND NOT (status='suppressed' AND status_reason IN ('event_ended','deadline_passed','operator_rejected')) AND NOT (origin=? AND origin_ref=?)", listing.country, DIRECT_ORIGIN, listing.origin_ref).all()).results.map(unrow);
  return { candidates: duplicateCandidates({ ...listing, id: ID.test(candidate.id ?? '') ? candidate.id : null }, pool, { exclude: candidate.distinct_from ?? [] }) };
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

// `results`, when given, receives one entry per record (the direct pipeline's
// delivery client needs to know what happened to each record).
export async function upsertMany(db, candidates, now, { results = null } = {}) {
  const summary = { total: 0 };
  for (const candidate of candidates) {
    let result;
    // One record that cannot be stored (an unexpected field type, say) goes on
    // the refusal list. It must not fail the request: the delivery client would
    // retry the same batch for ever and nothing behind it would arrive.
    try { result = await upsertListing(db, candidate, now); } catch {
      result = { id: null, outcome: 'rejected:record_error' };
      try { await recordRejection(db, { origin: short(candidate?.origin, 40) ?? 'unknown', origin_ref: short(candidate?.origin_ref, 80), title: candidate?.title, source_url: candidate?.source_url, country: candidate?.country }, 'record_error', now); } catch { /* counted in the receipt */ }
    }
    summary.total++;
    summary[result.outcome] = (summary[result.outcome] ?? 0) + 1;
    if (results) results.push({ submission_id: typeof candidate?.origin_ref === 'string' ? candidate.origin_ref : null, ...result });
  }
  return summary;
}

// Listings whose source should be looked at now. Ended events and operator
// rejections are never rechecked, and neither are directly submitted
// opportunities: a working website does not prove a pitch is still available.
// Order: published listings first; among them, listings published in the last
// two weeks that we have never looked at ourselves (a newly discovered form
// may already be closed or in draft), then the one whose last sighting is oldest,
// because that is the one closest to being withdrawn as stale. After
// a historical load thousands of listings are due at once, and the order then
// decides which listings survive; withheld listings follow once those are done.
export async function dueListings(db, now, limit = 20) {
  const result = await q(db, `SELECT * FROM listings WHERE next_check_at<=? AND review<>'rejected' AND origin<>'direct'
      AND (status='published' OR status_reason IN ('source_gone','stale_unchecked','source_says_closed','wrong_country','never_checked'))
    ORDER BY (status='published') DESC, (status='published' AND last_check_at IS NULL AND first_seen_at>?) DESC, COALESCE(source_checked_at,''), next_check_at, id LIMIT ?`, now, addDays(now, -14), limit).all();
  return result.results.map(unrow);
}

// Record the outcome of looking at a listing's source. One UPDATE, no new rows
// unless publication status flips.
// outcome: {result: 'ok'|'closed_signal'|'wrong_country'|'gone'|'transient', page_hash?, detail?}
export async function applyCheck(db, listing, outcome, now) {
  // The page answered: a closure notice or a page in another country is still a working page.
  const good = ['ok', 'closed_signal', 'wrong_country'].includes(outcome.result);
  const next = {
    ...listing,
    // Earlier timeouts or 5xx answers do not count towards "confirmed gone":
    // the count restarts at the first 404/410.
    check_failures: good ? 0 : outcome.result === 'gone' && listing.last_check_result !== 'gone' ? 1 : (listing.check_failures ?? 0) + 1,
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
  const writes = [];
  for (const listing of published) {
    const verdict = decide(listing, now);
    if (verdict.publish) continue;
    writes.push(q(db, "UPDATE listings SET status='suppressed',status_reason=? WHERE id=?", verdict.reason, listing.id),
      q(db, 'INSERT INTO listing_events(listing_id,kind,detail,at) VALUES (?,?,?,?)', listing.id, 'suppressed', verdict.reason, now));
  }
  const suppressed = writes.length / 2;
  // A direct listing held back by anything but the rules as they stand now (for
  // example by an earlier catalogue version running after a rollback, which did
  // not know organisers' listings) is published again at the next rebuild,
  // without waiting for the organiser's next confirmation. Few rows.
  let restored = 0;
  for (const listing of (await q(db, "SELECT * FROM listings WHERE status='suppressed' AND origin=?", DIRECT_ORIGIN).all()).results.map(unrow)) {
    if (!decide(listing, now).publish) continue;
    restored++;
    writes.push(q(db, "UPDATE listings SET status='published',status_reason=NULL WHERE id=?", listing.id),
      q(db, 'INSERT INTO listing_events(listing_id,kind,detail,at) VALUES (?,?,?,?)', listing.id, 'published', 'direct_restored', now));
  }
  // Batched so that a day on which hundreds of listings lapse together stays
  // far inside the per-run query limit.
  for (let i = 0; i < writes.length; i += 80) await db.batch(writes.slice(i, i + 80));
  return restored ? { published: published.length - suppressed + restored, suppressed, restored } : { published: published.length - suppressed, suppressed };
}

// Keep the database bounded: drop old event-log rows and long-finished events.
export async function prune(db, now) {
  const events = await q(db, 'DELETE FROM listing_events WHERE at<?', addDays(now, -90)).run();
  await q(db, 'DELETE FROM ingest_rejections WHERE last_seen_at<?', addDays(now, -90)).run();
  const ended = await q(db, "DELETE FROM listings WHERE kind='dated' AND status='suppressed' AND status_reason IN ('event_ended','deadline_passed') AND COALESCE(event_end,event_start,application_deadline)<?", addDays(now, -180).slice(0, 10)).run();
  return { events_removed: events.meta?.changes ?? 0, listings_removed: ended.meta?.changes ?? 0 };
}

export async function setReview(db, id, review, now, policy = null) {
  if (!['auto', 'approved', 'rejected'].includes(review)) throw new Error('invalid_review');
  const actions=['EXCLUDE-PERMANENT','EXCLUDE-DUPLICATE','EXCLUDE-UNTIL-REOPENS','HOLD','PUBLISH'];
  if(policy&&(!actions.includes(policy.action)||typeof policy.evidence_ref!=='string'||policy.evidence_ref.length>250))throw Error('invalid_review_policy');
  const existing = unrow(await q(db, 'SELECT * FROM listings WHERE id=?', id).first());
  if (!existing) throw new Error('listing_not_found');
  const verdict = decide({ ...existing, review }, now), status = verdict.publish ? 'published' : 'suppressed';
  await q(db, 'UPDATE listings SET review=?,status=?,status_reason=? WHERE id=?', review, status, verdict.reason, id).run();
  await logEvent(db, id, 'review:' + review, verdict.reason, now);
  const key='review-policy:'+id;
  if(policy){
    const temporary=['HOLD','EXCLUDE-UNTIL-REOPENS'].includes(policy.action);
    const value={action:policy.action,kind:temporary?'temporary_hold':review==='approved'?'approval':'permanent_exclusion',evidence_ref:policy.evidence_ref,reviewed_at:now,restore_review:temporary?'auto':null,release_requires:temporary?'fresh evidence that the correct application is open; never HTTP 200 alone':null};
    await q(db,'INSERT INTO catalogue_meta(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',key,JSON.stringify(value)).run();
  }else if(review==='auto'){
    const old=await q(db,'SELECT value FROM catalogue_meta WHERE key=?',key).first();
    if(old){const value={...JSON.parse(old.value),released_at:now};await q(db,'UPDATE catalogue_meta SET value=? WHERE key=?',JSON.stringify(value),key).run();}
  }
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
  const arrivals = (await q(db, `SELECT substr(first_seen_at,1,10) AS day,CASE WHEN imported_from IS NOT NULL THEN substr(imported_from,1,instr(imported_from,':')-1) ELSE origin END AS origin,COALESCE(discovery_source,'') AS lane,country,COUNT(*) AS new_listings,SUM(status='published') AS published,COUNT(DISTINCT source_host) AS source_sites
      FROM listings WHERE first_seen_at>=? GROUP BY 1,2,3,4 ORDER BY 1 DESC,5 DESC`, since).all()).results;
  const rejections = (await q(db, 'SELECT origin,reason,COUNT(*) AS n,MAX(last_seen_at) AS last_seen_at FROM ingest_rejections GROUP BY 1,2 ORDER BY 3 DESC').all()).results;
  return { counts, checks_due: due?.n ?? 0, arrivals, rejections, meta };
}

export { row, unrow };
