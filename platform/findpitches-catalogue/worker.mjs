// The whole catalogue back end: one Worker, one D1 database, one KV value.
//
//   cron            check a small batch of due sources, rebuild the snapshot
//   POST /ingest    discovery producer delivers export records (ingest token)
//   POST /import    operator loads an existing catalogue (operator token)
//   POST /review    operator approves or rejects one listing
//   POST /snapshot  operator forces a rebuild
//   GET  /status    operator counts and health
//   GET  /health    public liveness (no listing data)
import { upsertMany, setReview, status } from './store.mjs';
import { runChecks } from './freshness.mjs';
import { buildSnapshot, storeSnapshot } from './snapshot.mjs';
import { mk1Uk, mk1International, producerRecord, siteOpportunity, v3Entity } from './importers.mjs';
import { sha256 } from './model.mjs';

const MAX_RECORDS = 250, MAX_BODY_BYTES = 4000000;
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
  producer: rows => rows.map(producerRecord),
  site: rows => rows.map(siteOpportunity),
  v3: rows => rows.map(v3Entity),
};

export async function rebuild(env, now) {
  const { snapshot, refreshed, pruned } = await buildSnapshot(env.CATALOGUE_DB, now);
  const stored = await storeSnapshot(env.CATALOGUE_KV, snapshot);
  return { built_at: snapshot.built_at, count: snapshot.count, listings: snapshot.listings, bytes: stored.bytes, refreshed, pruned };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url), now = new Date().toISOString(), db = env.CATALOGUE_DB;
    try {
      if (url.pathname === '/health' && request.method === 'GET') {
        const built = await db.prepare("SELECT value FROM catalogue_meta WHERE key='snapshot_built_at'").first();
        return json({ ok: true, snapshot_built_at: built?.value ?? null });
      }
      if (url.pathname === '/ingest' && request.method === 'POST') {
        if (!await authorised(request, env.CATALOGUE_INGEST_TOKEN)) return json({ error: 'unauthorised' }, 401);
        const { records } = await readRecords(request);
        return json({ accepted: await upsertMany(db, records.map(producerRecord), now) });
      }
      // The existing producer delivery client (operations/findpitches-v3/producer-delivery.mjs)
      // can be pointed here unchanged: same routes, same receipt shape. The
      // catalogue schedules its own source checks, so it never asks the
      // producer for rechecks.
      if (['/imports', '/rechecks', '/rechecks/ack'].includes(url.pathname)) {
        if (!await authorised(request, env.CATALOGUE_INGEST_TOKEN)) return json({ error: 'unauthorised' }, 401);
        if (url.pathname === '/rechecks' && request.method === 'GET') return json({ requests: [], next_cursor: null });
        if (url.pathname === '/rechecks/ack' && request.method === 'POST') return json({ acknowledged: 0 });
        if (url.pathname === '/imports' && request.method === 'POST') {
          const { records } = await readRecords(request), summary = await upsertMany(db, records.map(producerRecord), now);
          const rejected = Object.entries(summary).filter(([k]) => k.startsWith('rejected:')).reduce((n, [, v]) => n + v, 0);
          const inserted = (summary.inserted ?? 0) + (summary.changed ?? 0);
          return json({ accepted: records.length - rejected, rejected, inserted, duplicates: records.length - inserted, record_ids: [], errors: [] });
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
        return json(await setReview(db, body.id, body.review, now));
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
      if (env.CATALOGUE_CHECKS_ENABLED === 'true') await runChecks(env.CATALOGUE_DB, { now, limit, userAgent: env.CATALOGUE_USER_AGENT || undefined });
      await rebuild(env, now);
    })());
  },
};
