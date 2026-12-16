// The whole catalogue back end: one Worker, one D1 database, one KV value.
//
//   cron            check a small batch of due sources, rebuild the snapshot
//   POST /imports   a discovery pipeline delivers export records (its own token)
//   POST /ingest    the same, with a plain summary instead of a delivery receipt
//   POST /import    operator loads an existing catalogue (operator token)
//   POST /review    operator approves or rejects one listing
//   POST /snapshot  operator forces a rebuild
//   GET  /status    operator counts and health
//   GET  /health    public liveness (no listing data)
//
// The direct pipeline (organisers' own submissions, delivered by the customer
// site with its own token) also has, for that token only:
//   GET  /direct/status?ids=…   where its listings stand, and whether the site serves the latest change
//   POST /direct/candidates     listings a submission may duplicate (read-only)
//   GET  /direct/flags          discovered listings that may duplicate a direct one
import { upsertMany, setReview, status, directStatus, duplicateFlags, candidatesFor } from './store.mjs';
import { runChecks } from './freshness.mjs';
import { assignTowns } from './geo-town.mjs';
import { assignUS } from './geo-us.mjs';
import { buildSnapshot, storeSnapshot, recordSnapshot } from './snapshot.mjs';
import { mk1Uk, mk1International, producerRecord, siteOpportunity, v3Entity, directRecord } from './importers.mjs';
import { sha256, DIRECT_ORIGIN } from './model.mjs';

// 100 records keeps one request (about four database queries per new record)
// well inside D1's limit of 1,000 queries per invocation.
const MAX_RECORDS = 100, MAX_BODY_BYTES = 4000000;
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });

async function authorised(request, secret) {
  const header = request.headers.get('authorization') ?? '';
  if (!secret || secret.length < 24 || !header.startsWith('Bearer ')) return false;
  const [a, b] = await Promise.all([sha256(header.slice(7)), sha256(secret)]);
  return a === b;
}

async function readRecords(request) {
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) throw Object.assign(new Error('body_too_large'), { status: 413 });
  let body;
  try { body = JSON.parse(text); } catch { body = { records: text.split('\n').filter(line => line.trim()).map(line => JSON.parse(line)) }; }
  const records = Array.isArray(body) ? body : body.records ?? body.rows ?? [];
  if (!Array.isArray(records) || records.length > MAX_RECORDS) throw Object.assign(new Error('too_many_records'), { status: 413 });
  return { body, records };
}

const IMPORTERS = {
  mk1_uk: rows => rows.map(mk1Uk),
  mk1_international: (rows, body) => rows.map(r => mk1International(r, body.exported_at)),
  producer: rows => rows.map(r => producerRecord(r)),
  site: rows => rows.map(siteOpportunity),
  v3: rows => rows.map(v3Entity),
};

// Discovery pipelines that may deliver, each with its own secret. The origin
// recorded on a listing comes from the token, not from the payload. A pipeline
// whose secret is not set cannot deliver. Adding a pipeline is one line here
// and one secret; nothing else in the catalogue knows which pipelines exist.
const PIPELINES = [['producer', 'CATALOGUE_INGEST_TOKEN'], ['mycelium', 'CATALOGUE_MYCELIUM_TOKEN'], [DIRECT_ORIGIN, 'CATALOGUE_DIRECT_TOKEN']];
async function pipelineOf(request, env) {
  for (const [origin, secret] of PIPELINES) if (await authorised(request, env[secret])) return origin;
  return null;
}

// Store one delivery. Every record ends in exactly one place: a listing
// (published or suppressed with a reason), the refusal list (with a reason),
// or `malformed` when it is not a record at all.
async function ingest(db, origin, records, now) {
  // A record whose fields cannot even be read (wrong types) is counted with
  // the input that is not a record; it never fails the request.
  const map = origin === DIRECT_ORIGIN ? directRecord : r => producerRecord(r, origin);
  const mapped = records.map(r => { if (!r || typeof r !== 'object' || Array.isArray(r)) return null; try { return map(r); } catch { return null; } }).filter(Boolean);
  const malformed = records.length - mapped.length;
  // The direct pipeline is told what happened to each record; the discovery
  // pipelines' receipts are unchanged.
  const results = origin === DIRECT_ORIGIN ? [] : null;
  const summary = await upsertMany(db, mapped, now, { results });
  const not_listed = Object.fromEntries(Object.entries(summary).filter(([k]) => k.startsWith('rejected:')).map(([k, v]) => [k.slice(9), v]));
  const inserted = summary.inserted ?? 0, changed = (summary.changed ?? 0) + (summary.claimed ?? 0);
  // Delivery heartbeat for monitoring, one small row per pipeline. Written when
  // something arrived or every ten minutes, not on every batch.
  const key = 'ingest:' + origin, had = JSON.parse((await db.prepare('SELECT value FROM catalogue_meta WHERE key=?').bind(key).first())?.value ?? '{}');
  if (inserted || changed || !had.last_at || Date.parse(now) - Date.parse(had.last_at) > 600000) {
    const next = { last_at: now, last_new_at: inserted ? now : had.last_new_at ?? null, last_change_at: inserted || changed ? now : had.last_change_at ?? null };
    await db.prepare('INSERT INTO catalogue_meta(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').bind(key, JSON.stringify(next)).run();
  }
  return { summary, malformed, not_listed, inserted, changed, results };
}

export async function rebuild(env, now) {
  const { snapshot, refreshed, pruned } = await buildSnapshot(env.CATALOGUE_DB, now, { deferMeta: true });
  // An empty snapshot would blank every listing page. A catalogue that held
  // listings a moment ago and now holds none is a fault, not a result.
  const previous = Number((await env.CATALOGUE_DB.prepare("SELECT value FROM catalogue_meta WHERE key='snapshot_count'").first())?.value ?? 0);
  if (snapshot.count === 0 && previous > 0) throw new Error('empty_snapshot_refused');
  const stored = await storeSnapshot(env.CATALOGUE_KV, snapshot);
  await recordSnapshot(env.CATALOGUE_DB, snapshot);
  return { built_at: snapshot.built_at, count: snapshot.count, listings: snapshot.listings, bytes: stored.bytes, refreshed, pruned };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url), now = new Date().toISOString(), db = env.CATALOGUE_DB;
    try {
      if (url.pathname === '/health' && request.method === 'GET') {
        const meta = Object.fromEntries((await db.prepare("SELECT key,value FROM catalogue_meta WHERE key='snapshot_built_at' OR key LIKE 'ingest:%'").all()).results.map(r => [r.key, r.value]));
        // Times only, so an outside monitor can tell a stalled feed or snapshot
        // from a healthy one. No listing data.
        const deliveries = Object.fromEntries(Object.entries(meta).filter(([k]) => k.startsWith('ingest:')).map(([k, v]) => [k.slice(7), JSON.parse(v)]));
        // When a source was last looked at: tells a monitor that the check scheduler is alive.
        const checks = { enabled: env.CATALOGUE_CHECKS_ENABLED === 'true', last_at: (await db.prepare('SELECT MAX(last_check_at) AS at FROM listings').first())?.at ?? null };
        return json({ ok: true, snapshot_built_at: meta.snapshot_built_at ?? null, deliveries, checks });
      }
      if (url.pathname === '/ingest' && request.method === 'POST') {
        const origin = await pipelineOf(request, env);
        if (!origin) return json({ error: 'unauthorised' }, 401);
        const { records } = await readRecords(request), result = await ingest(db, origin, records, now);
        return json({ accepted: result.summary, malformed: result.malformed, ...(result.results ? { results: result.results } : {}) });
      }
      if (url.pathname.startsWith('/direct/')) {
        // The direct pipeline's own token only: not another pipeline's, not the operator's.
        if (!await authorised(request, env.CATALOGUE_DIRECT_TOKEN)) return json({ error: 'unauthorised' }, 401);
        if (url.pathname === '/direct/status' && request.method === 'GET') {
          const ids = (url.searchParams.get('ids') ?? '').split(',').filter(Boolean);
          if (!ids.length || ids.length > 100 || ids.some(id => !/^ent_[a-f0-9]{32}$/.test(id))) return json({ error: 'invalid_ids' }, 400);
          return json({ listings: await directStatus(db, ids) });
        }
        if (url.pathname === '/direct/candidates' && request.method === 'POST') {
          const { records } = await readRecords(request);
          if (records.length !== 1) return json({ error: 'one_record_expected' }, 400);
          let candidate;
          try { candidate = directRecord(records[0]); } catch { return json({ error: 'malformed_record' }, 400); }
          return json(await candidatesFor(db, candidate));
        }
        if (url.pathname === '/direct/flags' && request.method === 'GET') return json({ flags: await duplicateFlags(db) });
        return json({ error: 'not_found' }, 404);
      }
      // The existing producer delivery client (operations/findpitches-v3/producer-delivery.mjs)
      // can be pointed here unchanged: same routes, same receipt shape. The
      // catalogue schedules its own source checks, so it never asks the
      // producer for rechecks.
      if (['/imports', '/rechecks', '/rechecks/ack'].includes(url.pathname)) {
        const origin = await pipelineOf(request, env);
        if (!origin) return json({ error: 'unauthorised' }, 401);
        // The discovery pipelines' delivery-client routes; the direct pipeline uses /ingest.
        if (origin === DIRECT_ORIGIN) return json({ error: 'not_found' }, 404);
        if (url.pathname === '/rechecks' && request.method === 'GET') return json({ requests: [], next_cursor: null });
        if (url.pathname === '/rechecks/ack' && request.method === 'POST') return json({ acknowledged: 0 });
        if (url.pathname === '/imports' && request.method === 'POST') {
          // Receipt in the shape the delivery client checks. `accepted` means the
          // catalogue has taken custody of the record: it is a listing, or it is
          // on the refusal list with its reason (`not_listed`). `rejected` is only
          // for input that is not a record. A refusal is therefore visible in the
          // receipt and in /status without making the delivery client report a
          // failed delivery and re-alert every cycle.
          const { records } = await readRecords(request), result = await ingest(db, origin, records, now);
          const inserted = result.inserted + result.changed;
          return json({ accepted: records.length - result.malformed, rejected: result.malformed, inserted, duplicates: records.length - inserted, record_ids: [], errors: [],
            new_listings: result.inserted, changed_listings: result.changed, not_listed: result.not_listed });
        }
        return json({ error: 'not_found' }, 404);
      }
      if (!await authorised(request, env.CATALOGUE_OPERATOR_TOKEN)) return json({ error: 'unauthorised' }, 401);
      if (url.pathname === '/import' && request.method === 'POST') {
        const { body, records } = await readRecords(request), map = IMPORTERS[body.format];
        if (!map) return json({ error: 'unknown_format' }, 400);
        return json({ imported: await upsertMany(db, map(records, body), now) });
      }
      if (url.pathname === '/review' && request.method === 'POST') {
        const body = await request.json();
        return json(await setReview(db, body.id, body.review, now, body.policy ?? null));
      }
      if (url.pathname === '/snapshot' && request.method === 'POST') return json(await rebuild(env, now));
      if (url.pathname === '/status' && request.method === 'GET') return json(await status(db));
      return json({ error: 'not_found' }, 404);
    } catch (error) {
      return json({ error: error.message === 'listing_not_found' || error.status ? error.message : 'request_failed' }, error.status ?? (error.message === 'listing_not_found' ? 404 : 500));
    }
  },

  async scheduled(_event, env, ctx) {
    ctx.waitUntil((async () => {
      const now = new Date().toISOString(), limit = Math.min(40, Math.max(1, Number(env.CATALOGUE_CHECK_BATCH ?? 20)));
      // A failure while checking sources must never cost that run's snapshot.
      if (env.CATALOGUE_CHECKS_ENABLED === 'true') { try { await runChecks(env.CATALOGUE_DB, { now, limit, userAgent: env.CATALOGUE_USER_AGENT || undefined }); } catch { /* next run retries */ } }
      // Town-level locations for UK listings (geo-town.mjs). Never costs the snapshot.
      if (env.CATALOGUE_TOWNS_ENABLED === 'true') { try { await assignTowns(env.CATALOGUE_DB, now); } catch { /* next run retries */ } }
      // US ZIP Code and city locations from local Census data (geo-us.mjs): no network; at most 200 listings a run.
      if (env.CATALOGUE_US_GEO_ENABLED === 'true') { try { await assignUS(env.CATALOGUE_DB, now); } catch { /* next run retries */ } }
      await rebuild(env, now);
    })());
  },
};
