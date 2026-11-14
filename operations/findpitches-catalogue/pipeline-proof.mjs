// End-to-end proof on real producer exports. Local only: no network, no
// Cloudflare, no Pi.
//
//   node operations/findpitches-catalogue/pipeline-proof.mjs \
//     --cycle1 <export dir of one discovery cycle> --cycle2 <export dir of the next> [--out report.json]
//
// Each directory is what `fpd export full` + `fpd v3-feed` write on the Pi
// (full/current.jsonl, full/watch.jsonl, full/held.jsonl, v3/feed.jsonl).
// The Pi's own delivery runner sends v3/feed.jsonl to the catalogue Worker
// running in this process; the snapshot it publishes is then read by the real
// customer Worker. The report holds counts and the journey of the records
// that are new in cycle 2. It contains no source or application URLs.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import catalogue from '../../platform/findpitches-catalogue/worker.mjs';
import customer from '../../platform/findpitches-v3/customer-worker.mjs';
import { readCatalogue, present } from '../../platform/findpitches-v3/customer-catalogue.mjs';
import { SNAPSHOT_KEY } from '../../platform/findpitches-catalogue/snapshot.mjs';
import { openCatalogue } from './local.mjs';
import { openLocalD1 } from '../findpitches-v3/local-d1.mjs';
import { deliveryCycle } from '../../producer/fp-discovery-lab/deploy/pi/delivery/producer-runner.mjs';

const arg = name => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : null);
const cycle1 = arg('--cycle1'), cycle2 = arg('--cycle2'), out = arg('--out');
if (!cycle1 || !cycle2) { console.error('usage: pipeline-proof.mjs --cycle1 <dir> --cycle2 <dir> [--out report.json]'); process.exit(2); }
const lines = file => fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fp-pipeline-proof-'));
const db = openCatalogue(path.join(dir, 'catalogue.sqlite')), kv = new Map();
db.sqlite.exec('PRAGMA synchronous=OFF; PRAGMA journal_mode=MEMORY;');
const all = (sql, ...v) => db.sqlite.prepare(sql).all(...v), one = (sql, ...v) => db.sqlite.prepare(sql).get(...v);
const bytes = () => one('PRAGMA page_count').page_count * one('PRAGMA page_size').page_size;
const TOKEN = 'proof-ingest-token-0123456789abcdef';
const env = { CATALOGUE_DB: db, CATALOGUE_KV: { put: async (k, v) => { kv.set(k, v); }, get: async k => kv.get(k) ?? null }, CATALOGUE_INGEST_TOKEN: TOKEN, CATALOGUE_OPERATOR_TOKEN: 'proof-operator-token-0123456789abcdef' };
let requests = 0;
const localRetries = [];
const fetcher = async (url, o = {}) => { if (new URL(url).pathname === '/imports') requests++; return catalogue.fetch(new Request(url, { method: o.method, headers: o.headers, body: o.body }), env); };
fs.writeFileSync(path.join(dir, 'token.env'), 'V3_INGEST_TOKEN=' + TOKEN + '\n');
const exportFile = path.join(dir, 'feed.jsonl');
const config = { input_file: exportFile, ingest_url: 'https://catalogue.internal', token_file: path.join(dir, 'token.env'), state_dir: path.join(dir, 'state'), environment: 'shadow', interval_seconds: 900 };
async function deliver(records) {
  fs.writeFileSync(exportFile, records.map(r => JSON.stringify(r)).join('\n') + '\n');
  // Like the service on the Pi, a failed cycle is simply run again; the
  // checkpoint makes that safe. Local failures seen here were Windows file
  // locks on the runner's own state files (error_detail EPERM/EBUSY).
  const before = requests, t = performance.now();
  let status, attempts = 0;
  do { status = await deliveryCycle(config, { fetcher }); attempts++; if (status.status === 'failed') localRetries.push(status.error + ':' + status.error_detail); } while (status.status === 'failed' && attempts < 5);
  return { attempts, status: status.status, error: status.error ?? null, records: status.records, accepted: status.accepted, rejected: status.rejected, inserted_or_changed: status.inserted, unchanged: status.duplicates, unchanged_export: status.unchanged_export, import_requests: requests - before, seconds: Math.round((performance.now() - t) / 100) / 10 };
}
async function publish() { const pending = []; await catalogue.scheduled({}, env, { waitUntil: p => pending.push(p) }); await Promise.all(pending); const s = JSON.parse(kv.get(SNAPSHOT_KEY)); return { built_at: s.built_at, opportunities: s.count, bytes: kv.get(SNAPSHOT_KEY).length, items: s.items }; }
const profile = () => ({
  listings: one('SELECT COUNT(*) AS n FROM listings').n,
  published: one("SELECT COUNT(*) AS n FROM listings WHERE status='published'").n,
  published_by_kind: Object.fromEntries(all("SELECT kind,COUNT(*) AS n FROM listings WHERE status='published' GROUP BY 1").map(r => [r.kind, r.n])),
  published_by_country: Object.fromEntries(all("SELECT country,COUNT(*) AS n FROM listings WHERE status='published' GROUP BY 1 ORDER BY 2 DESC").map(r => [r.country, r.n])),
  published_by_lane: Object.fromEntries(all("SELECT discovery_source AS lane,COUNT(*) AS n FROM listings WHERE status='published' GROUP BY 1 ORDER BY 2 DESC").map(r => [r.lane, r.n])),
  published_source_sites: Object.fromEntries(all("SELECT country,COUNT(DISTINCT source_host) AS n FROM listings WHERE status='published' GROUP BY 1 ORDER BY 2 DESC").map(r => [r.country, r.n])),
  not_shown_by_reason: Object.fromEntries(all("SELECT status_reason AS reason,COUNT(*) AS n FROM listings WHERE status='suppressed' GROUP BY 1 ORDER BY 2 DESC").map(r => [r.reason, r.n])),
  refused_by_reason: Object.fromEntries(all('SELECT reason,COUNT(*) AS n FROM ingest_rejections GROUP BY 1 ORDER BY 2 DESC').map(r => [r.reason, r.n])),
});

// The real customer Worker over the snapshot the catalogue last stored.
const customerDb = openLocalD1(':memory:', { migrationsDirectory: new URL('../findpitches-v3/customer-production-migrations/', import.meta.url) });
const site = () => {
  const cenv = {
    V3_CUSTOMER_DB: customerDb, V3_CUSTOMER_MODE: 'production_public', V3_STRIPE_MODE: 'live', V3_CHECKOUT_ENABLED: 'live', V3_PUBLIC_ENABLED: 'true', V3_ACCOUNT_RECOVERY_ENABLED: 'true',
    V3_PUBLIC_ORIGIN: 'https://findpitches.com', V3_SESSION_SECRET: 'fixture'.repeat(10), V3_PRODUCTION_OPERATOR_TOKEN: 'operator_fixture'.repeat(5),
    STRIPE_SECRET_KEY: 'sk_live_fixture', STRIPE_WEBHOOK_SECRET: 'whsec_' + 'fixture'.repeat(8), V3_LIVE_PRODUCT_ID: 'prod_fixture',
    V3_LIVE_PRICE_IDS: JSON.stringify({ GBP: 'price_GBP', USD: 'price_USD', EUR: 'price_EUR' }), STRIPE_PORTAL_CONFIGURATION_ID: 'bpc_fixture', V3_STAGING_TOKEN: 'fixture',
    V3_READY_API: { fetch: async () => new Response('', { status: 500 }) }, CATALOGUE_SOURCE: 'snapshot', CATALOGUE_KV: { get: async key => JSON.parse(kv.get(key) ?? 'null') },
    ASSETS: { fetch: async u => { try { return new Response(fs.readFileSync(new URL('../../web/findpitches-v3-web/public/' + new URL(u).pathname.slice(1), import.meta.url))); } catch { return new Response('', { status: 404 }); } } },
  };
  return { env: cenv, get: route => customer.fetch(new Request('https://findpitches.com' + route), cenv) };
};
const PREFIX = { GB: 'uk', US: 'us', AU: 'au', NZ: 'nz', CA: 'ca', IE: 'ie' };
// What an anonymous visitor and an entitled user each get for one record.
async function journey(record, snapshot) {
  const l = one('SELECT * FROM listings WHERE origin=? AND origin_ref=?', 'producer', record.opportunity_id);
  const paid = [record.source_url, record.application_url, ...(record.application_routes ?? []).map(r => r.url)].filter(Boolean).map(u => u.replace(/^https?:\/\/(www\.)?/, '').replace(/[/?#].*$/, ''));
  const web = site(), leaks = [], statuses = {};
  for (const route of ['/api/v3/opportunities/' + l.id, `/${PREFIX[l.country]}/opportunity/${l.id}/`, `/api/v3/opportunities?market=${l.country}&page_size=100`]) {
    const r = await web.get(route), text = await r.text();
    statuses[route.replace(l.id, '<id>')] = r.status;
    for (const host of paid) if (text.includes(host)) leaks.push(route.replace(l.id, '<id>'));
  }
  const row = (await readCatalogue(web.env, new Date().toISOString())).rows.find(r => r.id === l.id);
  const pro = row && present(row, { tier: 'trial', scope: 'global' }), free = row && present(row, { tier: 'free' });
  return {
    producer: { title: record.event_name, lifecycle_event: record.lifecycle_event, channel: record.channel, country: record.country_code, lane: record.discovery_source, lane_detail: record.discovery_source_detail, state: record.application_state, event_start: record.event_start, recurring: record.recurring },
    listing: { kind: l.kind, status: l.status, reason: l.status_reason, origin: l.origin, origin_ref_matches: l.origin_ref === record.opportunity_id, discovery_source: l.discovery_source, discovery_detail: l.discovery_detail },
    in_snapshot: snapshot.items.some(i => i.id === l.id),
    anonymous: { http: statuses, locked: free?.access.locked ?? null, application_url_given: free ? free.access.application_url !== null : null, paid_host_leaks: leaks },
    entitled: { locked: pro?.access.locked ?? null, application_url_is_the_producer_route: pro ? pro.access.application_url === new URL(record.application_url ?? record.source_url).toString() : null },
  };
}

const feed1 = lines(path.join(cycle1, 'v3', 'feed.jsonl')), feed2 = lines(path.join(cycle2, 'v3', 'feed.jsonl'));
const report = { generated_at: new Date().toISOString(), inputs: { cycle1_records: feed1.length, cycle2_records: feed2.length } };

// A. First delivery of a full real export.
report.first_delivery = await deliver(feed1);
const snap1 = await publish();
report.after_first_delivery = { ...profile(), snapshot: { opportunities: snap1.opportunities, bytes: snap1.bytes }, database_bytes: bytes() };

// B. The service runs again before the export changes: nothing is sent.
report.unchanged_export_cycle = await deliver(feed1);

// C. Next discovery cycle: the export now carries the records the engine just found.
const known = new Set(feed1.map(r => r.opportunity_id)), fresh = feed2.filter(r => !known.has(r.opportunity_id));
report.second_delivery = await deliver(feed2);
const snap2 = await publish();
report.new_in_cycle2 = { count: fresh.length, snapshot_before: snap1.opportunities, snapshot_after: snap2.opportunities, records: [] };
for (const r of fresh) report.new_in_cycle2.records.push(await journey(r, snap2));

// D. One published standing (undated) route and one dated event from the full export, same checks.
const pick = sql => { const l = one(sql); return l && feed2.find(r => r.opportunity_id === l.origin_ref); };
const standing = pick("SELECT origin_ref FROM listings WHERE status='published' AND kind IN ('evergreen','recurring') AND event_start IS NULL AND country='GB' ORDER BY id LIMIT 1")
  ?? pick("SELECT origin_ref FROM listings WHERE status='published' AND kind IN ('evergreen','recurring') AND event_start IS NULL ORDER BY id LIMIT 1");
const dated = pick("SELECT origin_ref FROM listings WHERE status='published' AND kind='dated' AND country='US' ORDER BY id LIMIT 1");
report.standing_route_example = standing ? await journey(standing, snap2) : null;
report.dated_event_example = dated ? await journey(dated, snap2) : null;

// E. Thirty days of the producer's real cadence: eight full exports a day in
// which only the check time moves.
const rows0 = one('SELECT COUNT(*) AS n FROM listings').n, bytes0 = bytes(), events0 = one('SELECT COUNT(*) AS n FROM listing_events').n, changes0 = one('SELECT total_changes() AS n').n;
let deliveries = 0, sentRecords = 0;
const t0 = Date.now();
for (let cycle = 1; cycle <= 240; cycle++) {
  const r = await deliver(feed2.map(x => ({ ...x, last_checked: new Date(Date.parse(x.last_checked) + cycle * 3 * 3600000).toISOString().replace(/\.\d+Z$/, 'Z') })));
  if (r.status !== 'delivered') throw new Error('redelivery failed at cycle ' + cycle + ': ' + r.error + ' ' + JSON.stringify(JSON.parse(fs.readFileSync(path.join(config.state_dir, 'status.json'), 'utf8')).error_detail));
  deliveries++; sentRecords += r.records;
  // Keep the runner's private export copies bounded, as fpd-v3-prune does on the Pi.
  for (const sub of ['exports', 'checkpoints']) for (const f of fs.readdirSync(path.join(config.state_dir, sub))) fs.rmSync(path.join(config.state_dir, sub, f), { force: true });
}
report.thirty_days_of_redelivery = {
  deliveries, records_sent: sentRecords, listing_rows_before: rows0, listing_rows_after: one('SELECT COUNT(*) AS n FROM listings').n,
  row_updates: one('SELECT total_changes() AS n').n - changes0, event_rows_added: one('SELECT COUNT(*) AS n FROM listing_events').n - events0,
  database_bytes_before: bytes0, database_bytes_after: bytes(), seconds: Math.round((Date.now() - t0) / 1000),
  note: 'check times are advanced 3 hours per delivery, so the 20-hour freshness step allows at most one small update per listing per day',
};

// F. Everything else the producer holds (watch and held channels), delivered
// the same way, to show how the catalogue accounts for records it will not show.
const rest = [...lines(path.join(cycle2, 'full', 'watch.jsonl')), ...lines(path.join(cycle2, 'full', 'held.jsonl'))].filter(r => !known.has(r.opportunity_id));
const beforeRest = profile();
report.watch_and_held_delivery = await deliver([...feed2, ...rest]);
const afterRest = profile();
report.watch_and_held = { records: rest.length, by_channel: rest.reduce((m, r) => (m[r.channel] = (m[r.channel] ?? 0) + 1, m), {}), newly_published: afterRest.published - beforeRest.published,
  published_by_producer_state: Object.fromEntries(all("SELECT application_state AS s,COUNT(*) AS n FROM listings WHERE status='published' AND origin_ref IN (SELECT value FROM json_each(?)) GROUP BY 1", JSON.stringify(rest.map(r => r.opportunity_id))).map(r => [r.s, r.n])),
  not_shown_by_reason: afterRest.not_shown_by_reason, refused_by_reason: afterRest.refused_by_reason,
  // A watch/held record either becomes its own listing, is refused with a
  // reason, or describes a page another of the producer's records already
  // owns (the producer re-identified it), in which case that listing stands.
  new_listings: afterRest.listings - beforeRest.listings, refused: Object.values(afterRest.refused_by_reason).reduce((a, b) => a + b, 0),
  same_page_as_an_existing_listing: rest.length - (afterRest.listings - beforeRest.listings) - Object.values(afterRest.refused_by_reason).reduce((a, b) => a + b, 0) };
report.operator_status_sample = await (await catalogue.fetch(new Request('https://catalogue.internal/status', { headers: { authorization: 'Bearer ' + env.CATALOGUE_OPERATOR_TOKEN } }), env)).json().then(s => ({ arrivals_rows: s.arrivals.length, rejections: s.rejections, deliveries: s.meta['ingest:producer'] }));

report.local_delivery_retries = localRetries.reduce((m, e) => (m[e] = (m[e] ?? 0) + 1, m), {});
db.close(); customerDb.close(); fs.rmSync(dir, { recursive: true, force: true });
const text = JSON.stringify(report, null, 1);
if (out) fs.writeFileSync(out, text + '\n');
console.log(text);
