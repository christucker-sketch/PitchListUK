// The catalogue Worker end to end: authentication, the producer feed, the
// initial load, the scheduled run and the snapshot it publishes.
import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../../platform/findpitches-catalogue/worker.mjs';
import { openCatalogue, realSources } from '../../operations/findpitches-catalogue/local.mjs';
import { SNAPSHOT_KEY, SNAPSHOT_SCHEMA } from '../../platform/findpitches-catalogue/snapshot.mjs';

const INGEST = 'ingest-token-fixture-0123456789', OPERATOR = 'operator-token-fixture-0123456789';
function setup(t, vars = {}) {
  const db = openCatalogue(), store = new Map();
  t.after(() => db.close());
  const env = { CATALOGUE_DB: db, CATALOGUE_KV: { put: async (k, v) => { store.set(k, v); }, get: async k => store.get(k) ?? null }, CATALOGUE_INGEST_TOKEN: INGEST, CATALOGUE_OPERATOR_TOKEN: OPERATOR, ...vars };
  const call = (method, path, token, body) => worker.fetch(new Request('https://catalogue.internal' + path, { method, headers: token ? { authorization: 'Bearer ' + token } : {}, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) }), env);
  return { env, db, store, call };
}
const producer = (n, extra = {}) => ({ schema_version: 'findpitches-discovery-export-v1', opportunity_id: 'fdx1_' + String(n).padStart(20, '0'), channel: 'current', lifecycle_event: 'UNCHANGED', export_readiness: 'READY', country_code: 'GB', event_name: 'Makers Market ' + n, organiser: 'Makers Collective', location: 'Town Hall, Leeds', event_start: '2099-05-0' + n, application_state: 'OPEN_NOW', source_url: 'https://makers.example.org.uk/markets/' + n, last_checked: new Date().toISOString(), opportunity_type: 'craft_fair', vendor_categories: ['craft'], ...extra });

test('every write and status route needs the right token; health exposes no listing data', async t => {
  const { call } = setup(t);
  assert.equal((await call('POST', '/ingest', null, { records: [] })).status, 401);
  assert.equal((await call('POST', '/ingest', OPERATOR + 'x', { records: [] })).status, 401);
  assert.equal((await call('POST', '/import', INGEST, { format: 'producer', rows: [] })).status, 401, 'the producer token cannot run operator actions');
  assert.equal((await call('GET', '/status', null)).status, 401);
  assert.equal((await call('POST', '/review', INGEST, {})).status, 401);
  const health = await call('GET', '/health', null);
  assert.equal(health.status, 200); assert.deepEqual(Object.keys(await health.json()).sort(), ['checks', 'deliveries', 'ok', 'snapshot_built_at']);
  const short = setup(t, { CATALOGUE_INGEST_TOKEN: 'short' });
  assert.equal((await short.call('POST', '/ingest', 'short', { records: [] })).status, 401, 'weak secrets are refused');
});

test('the producer feed is accepted as JSON or JSON lines; daily re-delivery adds no rows', async t => {
  const { call, db } = setup(t), records = [1, 2, 3].map(n => producer(n));
  const first = await (await call('POST', '/ingest', INGEST, { records })).json();
  assert.deepEqual(first.accepted, { total: 3, inserted: 3 });
  const again = await (await call('POST', '/ingest', INGEST, records.map(r => JSON.stringify(r)).join('\n'))).json();
  assert.deepEqual(again.accepted, { total: 3, unchanged: 3 });
  assert.equal(db.sqlite.prepare('SELECT COUNT(*) AS n FROM listings').get().n, 3);
  const withdrawn = await (await call('POST', '/ingest', INGEST, { records: [producer(1, { lifecycle_event: 'WITHDRAWN', last_checked: new Date(Date.now() + 86400000 * 2).toISOString() })] })).json();
  assert.deepEqual(withdrawn.accepted, { total: 1, changed: 1 });
  assert.equal(db.sqlite.prepare("SELECT status_reason FROM listings WHERE origin_ref=?").get(producer(1).opportunity_id).status_reason, 'not_open_to_traders');
  assert.equal((await call('POST', '/ingest', INGEST, { records: Array.from({ length: 101 }, (_, i) => producer(1, { opportunity_id: 'x' + i })) })).status, 413);
});

test('initial load through /import matches the local dry run, and the scheduled run publishes the snapshot', async t => {
  const { call, env, store } = setup(t), sources = realSources();
  let imported = 0;
  const send = async (format, rows, extra = {}) => { for (let i = 0; i < rows.length; i += 100) { const r = await call('POST', '/import', OPERATOR, { format, rows: rows.slice(i, i + 100), ...extra }); assert.equal(r.status, 200); imported += (await r.json()).imported.total; } };
  await send('mk1_uk', sources.mk1_uk.rows);
  await send('site', sources.producer.rows.filter(o => o.market === 'GB'));
  assert.equal(imported, 290 + sources.producer.rows.filter(o => o.market === 'GB').length);
  assert.equal((await call('POST', '/import', OPERATOR, { format: 'nope', rows: [] })).status, 400);

  // Cron: checks are off by default, so the run only rebuilds and stores the snapshot.
  const pending = [];
  await worker.scheduled({}, env, { waitUntil: p => pending.push(p) });
  await Promise.all(pending);
  const snapshot = JSON.parse(store.get(SNAPSHOT_KEY));
  assert.equal(snapshot.schema, SNAPSHOT_SCHEMA);
  assert.ok(snapshot.count >= 300, 'UK listings in snapshot: ' + snapshot.count);
  assert.ok(snapshot.items.some(i => i.kind === 'evergreen' && i.organiser_type === 'council'));
  const status = await (await call('GET', '/status', OPERATOR)).json();
  assert.equal(status.meta.snapshot_count, String(snapshot.count));
  assert.ok(status.counts.some(c => c.country === 'GB' && c.status === 'published'));

  // Operator rejects one listing; the next build drops it.
  const victim = snapshot.items[0].id;
  assert.equal((await (await call('POST', '/review', OPERATOR, { id: victim, review: 'rejected' })).json()).status, 'suppressed');
  const rebuilt = await (await call('POST', '/snapshot', OPERATOR)).json();
  assert.equal(rebuilt.count, snapshot.count - 1);
  assert.equal(JSON.parse(store.get(SNAPSHOT_KEY)).items.some(i => i.id === victim), false);
  assert.equal((await call('POST', '/review', OPERATOR, { id: 'ent_' + '0'.repeat(32), review: 'approved' })).status, 404);
});

test('with checks enabled the scheduled run looks at a bounded number of due sources', async t => {
  const { env, call, db } = setup(t, { CATALOGUE_CHECKS_ENABLED: 'true', CATALOGUE_CHECK_BATCH: '5' });
  await call('POST', '/ingest', INGEST, { records: Array.from({ length: 9 }, (_, i) => producer(i + 1, { source_url: `https://site${i}.example.org.uk/apply`, last_checked: new Date(Date.now() - 20 * 86400000).toISOString() })) });
  const real = globalThis.fetch, seen = [];
  globalThis.fetch = async url => { seen.push(String(url)); return Object.defineProperty(new Response('<p>Apply now</p>', { status: 200, headers: { 'content-type': 'text/html' } }), 'url', { value: String(url) }); };
  t.after(() => { globalThis.fetch = real; });
  const pending = [];
  await worker.scheduled({}, env, { waitUntil: p => pending.push(p) });
  await Promise.all(pending);
  assert.equal(seen.length, 5);
  assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS n FROM listings WHERE last_check_result='ok'").get().n, 5);
});

test('the existing producer delivery client can deliver to the catalogue unchanged', async t => {
  const { call, db } = setup(t), batch = [producer(1), producer(2), producer(3, { country_code: 'ZZ' })];
  const receipt = await (await call('POST', '/imports', INGEST, { environment: 'shadow', records: batch })).json();
  // The client validates exactly these identities before recording a delivery.
  assert.equal(receipt.accepted + receipt.rejected, batch.length);
  assert.equal(receipt.inserted + receipt.duplicates, batch.length);
  // A record the catalogue cannot list is still taken into custody: it is on
  // the refusal list with its reason, and the delivery itself has not failed.
  assert.deepEqual([receipt.accepted, receipt.rejected, receipt.inserted, Array.isArray(receipt.record_ids), Array.isArray(receipt.errors)], [3, 0, 2, true, true]);
  assert.deepEqual(receipt.not_listed, { unsupported_country: 1 });
  assert.deepEqual({ ...db.sqlite.prepare('SELECT origin,origin_ref,reason,times FROM ingest_rejections').get() }, { origin: 'producer', origin_ref: batch[2].opportunity_id, reason: 'unsupported_country', times: 1 });
  const replay = await (await call('POST', '/imports', INGEST, { environment: 'shadow', records: batch })).json();
  assert.deepEqual([replay.inserted, replay.duplicates], [0, 3]);
  assert.equal(db.sqlite.prepare('SELECT COUNT(*) AS n FROM listings').get().n, 2);
  assert.equal(db.sqlite.prepare('SELECT COUNT(*) AS n FROM ingest_rejections').get().n, 1, 're-delivery adds no refusal rows');
  assert.deepEqual(await (await call('GET', '/rechecks?probe=1', INGEST)).json(), { requests: [], next_cursor: null });
  assert.equal((await call('POST', '/rechecks/ack', INGEST, { acknowledgements: [] })).status, 200);
  assert.equal((await call('POST', '/imports', null, { records: batch })).status, 401);
});

test('a snapshot that cannot be stored never looks fresh to the monitor, and an emptied catalogue is not published', async t => {
  const { env, store, call } = setup(t);
  assert.equal((await call('POST', '/ingest', INGEST, { records: [producer(1)] })).status, 200);
  assert.equal((await call('POST', '/snapshot', OPERATOR)).status, 200);
  const good = (await (await call('GET', '/health', null)).json()).snapshot_built_at, stored = store.get(SNAPSHOT_KEY);
  assert.ok(good && JSON.parse(stored).count === 1);
  // The KV write fails: /health must keep the time of the last snapshot that was really stored.
  const put = env.CATALOGUE_KV.put;
  env.CATALOGUE_KV.put = async () => { throw new Error('kv_unavailable'); };
  await new Promise(r => setTimeout(r, 5));
  assert.equal((await call('POST', '/snapshot', OPERATOR)).status, 500);
  assert.equal((await (await call('GET', '/health', null)).json()).snapshot_built_at, good);
  env.CATALOGUE_KV.put = put;
  // Every listing vanishes from the database: the last good snapshot stays in place.
  env.CATALOGUE_DB.sqlite.prepare('DELETE FROM listings').run();
  assert.equal((await call('POST', '/snapshot', OPERATOR)).status, 500);
  assert.equal(store.get(SNAPSHOT_KEY), stored);
  assert.equal((await (await call('GET', '/health', null)).json()).snapshot_built_at, good);
});
