// Regression fingerprint of the catalogue on the real repository data, at fixed
// times, for one code tree: the initial loads, a producer delivery and its
// repeat, operator reviews, three rounds of source checks against deterministic
// fake pages, the rebuild, the stored snapshot, the site rows (free and paid
// views) and several searches. Prints hashes only, never listing data.
//
// Run it on two trees and compare: every hash must match unless a change to
// existing behaviour is intended.
//   node operations/findpitches-catalogue/regression-fingerprint.mjs <repo root> > a.json
// Phase 1 of direct submissions (25 Nov 2026) matched production 9fc47cd4 on all 16 checkpoints.
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';

const root = process.argv[2];
const imp = rel => import(pathToFileURL(path.join(root, rel)).href);
const { openCatalogue, loadRealSources } = await imp('operations/findpitches-catalogue/local.mjs');
const { upsertMany, setReview } = await imp('platform/findpitches-catalogue/store.mjs');
const { producerRecord } = await imp('platform/findpitches-catalogue/importers.mjs');
const { runChecks } = await imp('platform/findpitches-catalogue/freshness.mjs');
const { rebuild } = await imp('platform/findpitches-catalogue/worker.mjs');
const cat = await imp('platform/findpitches-v3/customer-catalogue.mjs');

const sha = v => crypto.createHash('sha256').update(typeof v === 'string' ? v : JSON.stringify(v)).digest('hex');
const COLUMNS = 'id,url_key,title_key,country,kind,type,title,organiser,organiser_type,location,locality,region,region_code,lat,lng,coordinate_precision,event_start,event_end,application_deadline,application_state,source_url,application_url,source_host,sells,origin,origin_ref,review,status,status_reason,content_hash,first_seen_at,last_seen_at,last_changed_at,source_checked_at,next_check_at,check_failures,last_check_at,last_check_result,page_hash,discovery_source,discovery_detail,imported_from,imported_title';
const out = {};
const db = openCatalogue(':memory:'), store = new Map();
const kv = { put: async (k, v) => { store.set(k, v); }, get: async (k, o) => { const v = store.get(k); return v === undefined ? null : o?.type === 'json' ? JSON.parse(v) : v; } };
const env = { CATALOGUE_DB: db, CATALOGUE_KV: kv };
const rows = () => db.sqlite.prepare(`SELECT ${COLUMNS} FROM listings ORDER BY id`).all();
const step = async (name, fn) => { const r = await fn(); out[name] = { result: r === undefined ? null : sha(r), listings: sha(rows()), count: rows().length }; };

const T0 = '2026-11-25T12:00:00.000Z', T1 = '2026-11-26T12:00:00.000Z', T2 = '2027-01-10T12:00:00.000Z';
await step('load_real_sources', () => loadRealSources(db, T0));
await step('reload_is_noop', () => loadRealSources(db, T0));
const lines = fs.readFileSync(path.join(root, 'tests/findpitches-catalogue/fixtures/producer-export-sample.jsonl'), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
await step('producer_delivery', () => upsertMany(db, lines.map(r => producerRecord(r, 'producer')), T1));
await step('producer_redelivery', () => upsertMany(db, lines.map(r => producerRecord(r, 'producer')), T1));
const some = db.sqlite.prepare("SELECT id FROM listings WHERE status='published' ORDER BY id LIMIT 3").all().map(r => r.id);
await step('operator_reviews', async () => [await setReview(db, some[0], 'rejected', T1, { action: 'EXCLUDE-PERMANENT', evidence_ref: 'fp' }), await setReview(db, some[1], 'approved', T1), await setReview(db, some[2], 'auto', T1)]);
// Deterministic fake source pages: 404 for some, closure wording for some, 200 for the rest.
const fetcher = async url => { const h = sha(url); const status = h.startsWith('0') ? 404 : h.startsWith('1') ? 503 : 200; const body = h.startsWith('2') ? '<p>Applications are now closed</p>' : '<p>Apply for a pitch</p>'; return Object.defineProperty(new Response(body, { status, headers: { 'content-type': 'text/html' } }), 'url', { value: url }); };
for (const [i, when] of [[1, T1], [2, '2026-12-20T12:00:00.000Z'], [3, T2]]) await step('checks_' + i, () => runChecks(db, { now: when, limit: 40, fetcher }));
await step('rebuild', async () => { const r = await rebuild(env, T2); return { count: r.count, listings: r.listings }; });
out.snapshot = sha(store.get('catalogue:current'));
const site = await cat.readCatalogue({ CATALOGUE_SOURCE: 'snapshot', CATALOGUE_KV: kv }, T2, {});
out.site_rows = { n: site.rows.length, free: sha(site.rows.map(r => cat.present(r))), pro: sha(site.rows.map(r => cat.present(r, { tier: 'pro', scope: 'global' }))) };
for (const q of [{ market: 'GB' }, { market: 'US' }, { market: 'GB', region: 'Wales' }, { market: 'GB', q_text: 'market' }, { market: 'US', types: 'festival' }]) out['search ' + JSON.stringify(q)] = sha(cat.search(site.rows, { ...q, page_size: '100' }, { tier: 'free' }, T2));
console.log(JSON.stringify(out, null, 1));
