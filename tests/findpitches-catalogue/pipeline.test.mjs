// The live discovery flow, end to end, on genuine producer records:
//
//   producer export file -> the Pi's own delivery runner (unchanged code)
//     -> catalogue Worker -> listing -> snapshot -> the real customer Worker
//
// fixtures/producer-export-sample.jsonl holds 26 records copied from the
// discovery producer's export of 5 October 2026 (current, watch and held
// channels; council, directory, entity-seed and platform lanes), unaltered
// except that published contact email addresses are masked. The only thing
// the tests change is time: `delivered()` stamps a record as checked an
// hour ago and moves a future event's dates forward together, so the suite
// does not expire as those events pass.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import catalogue from '../../platform/findpitches-catalogue/worker.mjs';
import customer from '../../platform/findpitches-v3/customer-worker.mjs';
import { readCatalogue, present } from '../../platform/findpitches-v3/customer-catalogue.mjs';
import { runChecks } from '../../platform/findpitches-catalogue/freshness.mjs';
import { SNAPSHOT_KEY } from '../../platform/findpitches-catalogue/snapshot.mjs';
import { openCatalogue } from '../../operations/findpitches-catalogue/local.mjs';
import { openLocalD1 } from '../../operations/findpitches-v3/local-d1.mjs';
import { deliveryCycle } from '../../producer/fp-discovery-lab/deploy/pi/delivery/producer-runner.mjs';

const DAY = 86400000, FIXTURE_DAY = '2026-10-05';
const SAMPLE = fs.readFileSync(new URL('./fixtures/producer-export-sample.jsonl', import.meta.url), 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line));
const iso = ms => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z'), dayOf = ms => new Date(ms).toISOString().slice(0, 10);
const shift = (date, days) => (date ? dayOf(Date.parse(date + 'T12:00:00Z') + days * DAY) : date);

function delivered(record, { checkedHoursAgo = 1 } = {}) {
  const anchor = record.event_start ?? record.application_deadline;
  const days = anchor && anchor >= FIXTURE_DAY ? Math.round((Date.now() + (record.event_start ? 60 : 30) * DAY - Date.parse(anchor + 'T12:00:00Z')) / DAY) : 0;
  const checked = iso(Date.now() - checkedHoursAgo * 3600000);
  return { ...record, last_checked: checked, last_seen: checked, event_start: shift(record.event_start, days), event_end: shift(record.event_end, days), application_deadline: shift(record.application_deadline, days) };
}
const byName = name => { const r = SAMPLE.find(x => x.event_name.startsWith(name)); assert.ok(r, name); return r; };
const current = SAMPLE.filter(r => r.channel === 'current');

const INGEST = 'ingest-token-fixture-0123456789', OPERATOR = 'operator-token-fixture-0123456789', MYCELIUM = 'mycelium-token-fixture-012345678';

function setup(t, vars = {}) {
  const db = openCatalogue(), kv = new Map(), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fp-pipeline-'));
  t.after(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const env = { CATALOGUE_DB: db, CATALOGUE_KV: { put: async (k, v) => { kv.set(k, v); }, get: async k => kv.get(k) ?? null }, CATALOGUE_INGEST_TOKEN: INGEST, CATALOGUE_OPERATOR_TOKEN: OPERATOR, ...vars };
  const calls = [];
  let failImports = 0;
  // The runner's HTTP client, pointed at the catalogue Worker in this process.
  const fetcher = async (url, options = {}) => {
    const { pathname } = new URL(url);
    calls.push((options.method ?? 'GET') + ' ' + pathname);
    if (pathname === '/imports' && failImports > 0) { failImports--; return new Response(JSON.stringify({ error: 'request_failed' }), { status: 500 }); }
    return catalogue.fetch(new Request(url, { method: options.method, headers: options.headers, body: options.body }), env);
  };
  fs.writeFileSync(path.join(dir, 'token.env'), 'V3_INGEST_TOKEN=' + INGEST + '\n');
  const exportFile = path.join(dir, 'export.jsonl');
  const config = { input_file: exportFile, ingest_url: 'https://catalogue.internal', token_file: path.join(dir, 'token.env'), state_dir: path.join(dir, 'state'), environment: 'shadow', interval_seconds: 900 };
  // One discovery cycle's export followed by one run of the delivery service.
  const deliver = async records => { fs.writeFileSync(exportFile, records.map(r => JSON.stringify(r)).join('\n') + '\n'); return deliveryCycle(config, { fetcher }); };
  const publish = async () => { const pending = []; await catalogue.scheduled({}, env, { waitUntil: p => pending.push(p) }); await Promise.all(pending); return JSON.parse(kv.get(SNAPSHOT_KEY)); };
  const sql = (query, ...values) => db.sqlite.prepare(query).all(...values);
  const listing = record => sql('SELECT * FROM listings WHERE origin_ref=?', record.opportunity_id)[0];
  const operator = async (method, route) => (await catalogue.fetch(new Request('https://catalogue.internal' + route, { method, headers: { authorization: 'Bearer ' + OPERATOR } }), env)).json();
  return { env, kv, calls, deliver, publish, sql, listing, operator, config, failNextImports: n => { failImports = n; } };
}

// The real customer Worker reading whatever snapshot the catalogue last stored.
function site(t, kv) {
  const db = openLocalD1(':memory:', { migrationsDirectory: new URL('../../operations/findpitches-v3/customer-production-migrations/', import.meta.url) });
  t.after(() => db.close());
  const env = {
    V3_CUSTOMER_DB: db, V3_CUSTOMER_MODE: 'production_public', V3_STRIPE_MODE: 'live', V3_CHECKOUT_ENABLED: 'live', V3_PUBLIC_ENABLED: 'true', V3_ACCOUNT_RECOVERY_ENABLED: 'true',
    V3_PUBLIC_ORIGIN: 'https://findpitches.com', V3_SESSION_SECRET: 'fixture'.repeat(10), V3_PRODUCTION_OPERATOR_TOKEN: 'operator_fixture'.repeat(5),
    STRIPE_SECRET_KEY: 'sk_live_fixture', STRIPE_WEBHOOK_SECRET: 'whsec_' + 'fixture'.repeat(8), V3_LIVE_PRODUCT_ID: 'prod_fixture',
    V3_LIVE_PRICE_IDS: JSON.stringify({ GBP: 'price_GBP', USD: 'price_USD', EUR: 'price_EUR' }), STRIPE_PORTAL_CONFIGURATION_ID: 'bpc_fixture', V3_STAGING_TOKEN: 'fixture',
    V3_READY_API: { fetch: async () => new Response('', { status: 500 }) },
    CATALOGUE_SOURCE: 'snapshot', CATALOGUE_KV: { get: async key => JSON.parse(kv.get(key) ?? 'null') },
    ASSETS: { fetch: async u => { try { return new Response(fs.readFileSync(new URL('../../web/findpitches-v3-web/public/' + new URL(u).pathname.slice(1), import.meta.url))); } catch { return new Response('', { status: 404 }); } } },
  };
  const get = route => customer.fetch(new Request('https://findpitches.com' + route), env);
  return { env, get, search: async market => (await (await get(`/api/v3/opportunities?market=${market}&page_size=100`)).json()).results };
}

test('a newly discovered dated event and a newly discovered standing route reach customers; anonymous visitors see no paid field', async t => {
  const { deliver, publish, listing, kv } = setup(t);
  const dated = byName('South Devon Artisan Market'), standing = byName("Visit Guildford's Markets"), form = byName('Trader Application Form (2027)');
  const fresh = [dated, standing, form], known = current.filter(r => !fresh.includes(r));

  // Cycle 1: everything the producer already knew.
  const first = await deliver(known.map(r => delivered(r)));
  assert.deepEqual([first.status, first.records, first.rejected], ['delivered', known.length, 0]);
  const before = await publish();
  for (const r of fresh) assert.equal(listing(r), undefined);

  // Cycle 2: the next export also carries three records the producer has just found.
  const second = await deliver([...known, ...fresh].map(r => delivered(r)));
  assert.deepEqual([second.status, second.records, second.rejected, second.inserted], ['delivered', known.length + 3, 0, 3]);
  const after = await publish();
  assert.ok(Date.parse(after.built_at) >= Date.parse(before.built_at));
  assert.equal(after.count, before.count + 3, 'the published snapshot grew by exactly the new discoveries');

  // Normalised, classified by kind, and carrying where it came from.
  const d = listing(dated), s = listing(standing), f = listing(form);
  assert.deepEqual([d.kind, d.status, d.country, d.application_state, d.event_start], ['dated', 'published', 'GB', 'OPEN_NOW', delivered(dated).event_start]);
  assert.deepEqual([s.kind, s.status, s.event_start, s.organiser_type], ['recurring', 'published', null, 'council']);
  assert.deepEqual([f.kind, f.status, f.event_start], ['evergreen', 'published', null]);
  assert.deepEqual([d.origin, d.origin_ref, d.discovery_source, d.discovery_detail], ['producer', dated.opportunity_id, 'directory', [dated.discovery_source_detail, 'directory_follow', dated.geography_basis?.length ? 'geo: ' + dated.geography_basis.join(', ') : null].filter(Boolean).join(' / ').slice(0, 120)]);
  assert.deepEqual([s.discovery_source, f.discovery_source], ['council', 'wikidata_seed']);

  // Anonymous: listed, locked, and no source or application URL anywhere.
  const web = site(t, kv), results = await web.search('GB');
  for (const [record, row] of [[dated, d], [standing, s], [form, f]]) {
    const found = results.find(o => o.id === row.id);
    assert.ok(found, record.event_name + ' is in UK search');
    assert.equal(found.access.locked, true);
    const paid = [record.source_url, record.application_url, ...record.application_routes.map(x => x.url)].filter(Boolean).map(u => u.replace(/^https?:\/\/(www\.)?/, '').replace(/[/?#].*$/, ''));
    for (const route of [`/api/v3/opportunities?market=GB&page_size=100`, '/api/v3/opportunities/' + row.id, '/uk/opportunity/' + row.id + '/', '/uk/', '/sitemap.xml']) {
      const response = await web.get(route), text = await response.text();
      assert.equal(response.status, 200, route);
      for (const host of paid) assert.equal(text.includes(host), false, host + ' leaked on ' + route);
    }
  }
  assert.equal(results.find(o => o.id === s.id).dates.start, null, 'a standing route has no date');

  // Entitled: the application route is delivered.
  const { rows } = await readCatalogue(web.env, new Date().toISOString());
  for (const [record, row] of [[dated, d], [standing, s], [form, f]]) {
    const mine = rows.find(r => r.id === row.id), pro = present(mine, { tier: 'trial', scope: 'global' }), free = present(mine, { tier: 'free' });
    assert.equal(pro.access.locked, false);
    assert.equal(pro.access.application_url, new URL(record.application_url ?? record.source_url).toString());
    assert.equal(free.access.application_url, null); assert.equal(free.access.source_url, null);
  }
});

test('a day of three-hourly re-deliveries of unchanged records writes nothing but one freshness stamp per listing', async t => {
  const { deliver, sql, calls } = setup(t);
  const base = current.map(r => delivered(r, { checkedHoursAgo: 30 }));
  await deliver(base);
  const rows = () => sql('SELECT id,content_hash,last_changed_at,source_checked_at,status FROM listings ORDER BY id');
  const start = rows(), events = sql('SELECT COUNT(*) AS n FROM listing_events')[0].n;

  // The same file again: the runner sees an unchanged export and sends nothing.
  const imports = () => calls.filter(c => c === 'POST /imports').length, sent = imports();
  const same = await deliver(base);
  assert.deepEqual([same.status, same.unchanged_export, imports()], ['delivered', true, sent]);

  // Eight cycles in which only the producer's check time moves (what the real
  // full export does). Content is unchanged throughout.
  const stamps = [];
  for (let cycle = 0; cycle < 8; cycle++) {
    const receipt = await deliver(base.map(r => ({ ...r, last_checked: iso(Date.parse(r.last_checked) + (cycle + 1) * 3 * 3600000) })));
    assert.deepEqual([receipt.status, receipt.rejected, receipt.records], ['delivered', 0, base.length], 'cycle ' + cycle + ': ' + receipt.error + ' / ' + receipt.error_detail);
    stamps.push(sql('SELECT source_checked_at AS at FROM listings').filter(r => Date.parse(r.at) !== Date.parse(base[0].last_checked)).length);
  }
  const end = rows();
  assert.equal(end.length, start.length, 'no rows added');
  assert.deepEqual(end.map(r => [r.id, r.content_hash, r.last_changed_at, r.status]), start.map(r => [r.id, r.content_hash, r.last_changed_at, r.status]), 'no content rewritten');
  assert.equal(sql('SELECT COUNT(*) AS n FROM listing_events')[0].n, events, 'no event rows');
  // The freshness stamp moves once (when the producer's check is 20 hours newer), not on every cycle.
  assert.equal(stamps[5], 0, 'six cycles (18 hours) in: no listing has been rewritten');
  assert.equal(stamps[7], start.length, 'after a day each listing carries the newer check time');
});

test('a material change updates the same listing in place, even when the source URL and date both move', async t => {
  const { deliver, publish, listing, sql, kv } = setup(t);
  const record = delivered(byName('World Ag Expo'));
  await deliver([record]);
  const before = listing(record);
  await publish();

  const changed = { ...record, lifecycle_event: 'UPDATED', lifecycle_changes: ['application_deadline', 'event_start', 'source_url'],
    application_deadline: shift(record.application_deadline, 14), event_start: shift(record.event_start, 7), event_end: shift(record.event_end, 7),
    source_url: record.source_url + 'apply/', last_checked: iso(Date.now()) };
  const receipt = await deliver([changed]);
  assert.deepEqual([receipt.status, receipt.inserted], ['delivered', 1]);
  const after = listing(record);
  assert.equal(sql('SELECT COUNT(*) AS n FROM listings')[0].n, 1, 'still one listing');
  assert.equal(after.id, before.id, 'saved items and indexed URLs keep working');
  assert.deepEqual([after.application_deadline, after.event_start, after.source_url], [changed.application_deadline, changed.event_start, changed.source_url]);
  assert.notEqual(after.content_hash, before.content_hash);
  assert.ok(after.url_key.includes('worldagexpo.com/exhibitors-3/apply') && after.url_key.endsWith(changed.event_start), 'identity key follows the record');
  assert.equal(after.first_seen_at, before.first_seen_at);
  const item = (await publish()).items.find(i => i.id === before.id);
  assert.equal(item.application_deadline, changed.application_deadline);
  const shown = (await site(t, kv).search('US')).find(o => o.id === before.id);
  assert.equal(shown.dates.start, changed.event_start);
});

test('a genuine closure withdraws the listing; a record that merely stops arriving stays until rules or checks say otherwise', async t => {
  const { deliver, publish, listing, kv } = setup(t);
  const closing = delivered(byName('Bratwurst Festival 2027')), silent = delivered(byName('Broad Street Market')), other = delivered(byName('Manatee County'));
  await deliver([closing, silent, other]);
  assert.equal((await publish()).count, 3);

  // The producer's lifecycle feed reports the closure; `silent` is simply absent.
  const closed = { ...closing, channel: 'watch', export_readiness: 'WATCH', lifecycle_event: 'CLOSED', previous_application_state: 'OPEN_NOW', application_state: 'CLOSED_CURRENT_CYCLE', last_checked: iso(Date.now()) };
  const receipt = await deliver([closed, other]);
  assert.equal(receipt.status, 'delivered');
  assert.deepEqual([listing(closing).status, listing(closing).status_reason], ['suppressed', 'not_open_to_traders']);
  assert.equal(listing(silent).status, 'published', 'absence is not closure');
  const snapshot = await publish();
  assert.deepEqual(snapshot.items.map(i => i.title).sort(), [other.event_name, silent.event_name].sort());
  const web = site(t, kv);
  assert.equal((await web.get('/api/v3/opportunities/' + listing(closing).id)).status, 404);
  assert.equal((await web.get('/us/opportunity/' + listing(closing).id + '/')).status, 404, 'a closed listing is a real 404 for crawlers');

  // The producer re-identifies a page: the old id is withdrawn while a new id
  // for the same page stays open. The withdrawn record must not close it.
  const stale = { ...other, opportunity_id: 'fdx1_00000000000000000000', channel: 'retired', export_readiness: 'RETIRED', lifecycle_event: 'WITHDRAWN', last_checked: iso(Date.now() + 2000) };
  for (const order of [[stale, other], [other, stale]]) {
    await deliver(order.map(r => ({ ...r, last_checked: iso(Date.parse(r.last_checked) + (order[0] === stale ? 0 : 5000)) })));
    assert.equal(listing(other).status, 'published', 'the live record keeps its listing whichever order they arrive in');
  }

  // It reopens next season: the same listing comes back.
  await deliver([{ ...closed, channel: 'current', export_readiness: 'READY', lifecycle_event: 'REOPENED', application_state: 'OPEN_NOW', last_checked: iso(Date.now() + 1000) }, other]);
  assert.equal(listing(closing).status, 'published');
});

test('a source that cannot be reached keeps its listing; a delivery that fails part-way resumes without duplicates', async t => {
  const { env, deliver, listing, sql, calls, config } = setup(t);
  // Enough genuine records for two request batches (25 per request).
  const records = current.map(r => delivered(r)).concat(SAMPLE.filter(r => r.channel !== 'current').map(r => delivered(r)));
  assert.ok(records.length > 25);

  // The catalogue fails on the second batch. The runner reports a failed cycle.
  const realFetch = globalThis.fetch;
  let seenImports = 0;
  const original = catalogue.fetch;
  t.after(() => { catalogue.fetch = original; globalThis.fetch = realFetch; });
  catalogue.fetch = async (request, e) => { if (new URL(request.url).pathname === '/imports' && ++seenImports === 2) return new Response(JSON.stringify({ error: 'request_failed' }), { status: 500 }); return original.call(catalogue, request, e); };
  const failed = await deliver(records);
  assert.deepEqual([failed.status, failed.error], ['failed', 'ingest_http_500']);
  const partial = sql('SELECT COUNT(*) AS n FROM listings')[0].n;
  assert.ok(partial > 0 && partial <= 25, 'first batch stored: ' + partial);

  // The service restarts (new process, same state directory) and runs again:
  // it resumes at the failed batch and does not resend the first.
  const sentBefore = calls.filter(c => c === 'POST /imports').length;
  const resumed = await deliveryCycle(config, { fetcher: async (url, options = {}) => { calls.push((options.method ?? 'GET') + ' ' + new URL(url).pathname); return original.call(catalogue, new Request(url, { method: options.method, headers: options.headers, body: options.body }), env); } });
  assert.deepEqual([resumed.status, resumed.records, resumed.rejected], ['delivered', records.length, 0]);
  assert.equal(calls.filter(c => c === 'POST /imports').length - sentBefore, 1, 'only the unfinished batch was sent');
  const listed = sql('SELECT origin_ref FROM listings').map(r => r.origin_ref), refused = sql('SELECT origin_ref,reason FROM ingest_rejections');
  assert.equal(new Set(listed).size, listed.length, 'no duplicate listings');

  // Nothing vanished: every delivered record is a listing or a recorded refusal.
  assert.equal(listed.length + refused.length, records.length);
  assert.deepEqual(refused.map(r => r.reason), ['unsupported_country']);
  assert.equal(refused[0].origin_ref, SAMPLE.find(r => r.channel === 'held').opportunity_id);
  // Records the producer itself marked as not open are stored, not shown.
  const watch = SAMPLE.filter(r => r.channel === 'watch').map(listing);
  assert.deepEqual(watch.map(l => [l.application_state, l.status, l.status_reason]).sort(), [['CLOSED_CURRENT_CYCLE', 'suppressed', 'deadline_passed'], ['UNKNOWN', 'suppressed', 'not_open_to_traders'], ['UPCOMING_NOT_OPEN', 'published', null]]);

  // Our own source check meets a 503 and a timeout: listings stay published.
  catalogue.fetch = original;
  const published = sql("SELECT COUNT(*) AS n FROM listings WHERE status='published'")[0].n;
  env.CATALOGUE_DB.sqlite.exec("UPDATE listings SET next_check_at='2000-01-01T00:00:00.000Z'");
  let n = 0;
  globalThis.fetch = async () => { if (++n % 2) return new Response('busy', { status: 503 }); throw Object.assign(new Error('timeout'), { name: 'TimeoutError' }); };
  await runChecks(env.CATALOGUE_DB, { now: new Date().toISOString(), limit: 40 });
  assert.ok(n >= 10);
  assert.equal(sql("SELECT COUNT(*) AS n FROM listings WHERE status='published'")[0].n, published, 'no listing withdrawn by an unreachable source');
  assert.ok(sql("SELECT COUNT(*) AS n FROM listings WHERE last_check_result LIKE 'transient:%'")[0].n >= 10);
  // The producer then sees the page working: its evidence clears our failed check.
  await deliver(records.map(r => ({ ...r, last_checked: iso(Date.now() + 30 * 3600000) })));
  assert.equal(sql("SELECT COUNT(*) AS n FROM listings WHERE last_check_result LIKE 'transient:%'")[0].n, 0);
});

test('each pipeline delivers under its own token and name; a second pipeline does not duplicate or take over a known listing', async t => {
  const { env, deliver, listing, sql, operator } = setup(t), record = delivered(byName('South Downs Food Festival'));
  const post = (token, records) => catalogue.fetch(new Request('https://catalogue.internal/imports', { method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: JSON.stringify({ records }) }), env);

  // Not configured: the second pipeline cannot deliver at all.
  assert.equal((await post(MYCELIUM, [record])).status, 401);
  env.CATALOGUE_MYCELIUM_TOKEN = MYCELIUM;

  await deliver([record]);
  // Mycelium reports the same page under its own id, plus one page nobody had.
  const same = { ...record, opportunity_id: 'myc_0001', discovery_source: 'other', discovery_source_detail: 'graph:organiser->venue', discovery_strategy: 'other' };
  const novel = { ...delivered(byName('Stanislaus County Fair')), opportunity_id: 'myc_0002', discovery_source: 'other', discovery_source_detail: 'graph:venue->event', discovery_strategy: 'other' };
  const receipt = await (await post(MYCELIUM, [same, novel])).json();
  assert.deepEqual([receipt.accepted, receipt.rejected, receipt.new_listings], [2, 0, 1]);
  assert.equal(sql('SELECT COUNT(*) AS n FROM listings')[0].n, 2, 'the shared page is one listing');
  assert.deepEqual([listing(record).origin, listing(record).discovery_source], ['producer', 'directory'], 'first discoverer keeps the credit');
  const mine = sql("SELECT origin,origin_ref,discovery_source,discovery_detail,status FROM listings WHERE origin='mycelium'");
  assert.deepEqual(mine.map(r => ({ ...r })), [{ origin: 'mycelium', origin_ref: 'myc_0002', discovery_source: 'other', discovery_detail: "graph:venue->event / other / geo: city, ST, postcode x1, regions ['California']", status: 'published' }]);
  // A payload cannot claim another pipeline's name.
  await post(MYCELIUM, [{ ...novel, origin: 'producer', opportunity_id: 'myc_0003', source_url: 'https://www.stancofair.com/another-page', event_name: 'Stanislaus County Fair Commercial Exhibits' }]);
  assert.equal(sql("SELECT origin FROM listings WHERE origin_ref='myc_0003'")[0].origin, 'mycelium');

  // The operator can see, per pipeline and lane, what arrived and what was refused.
  await post(MYCELIUM, [{ ...novel, opportunity_id: 'myc_0004', source_url: 'https://www.reddit.com/r/vendors/comments/abc', application_url: null, application_routes: [] }, 'not a record']);
  const status = await operator('GET', '/status');
  assert.ok(status.arrivals.some(a => a.origin === 'mycelium' && a.lane === 'other' && a.new_listings === 2));
  assert.ok(status.arrivals.some(a => a.origin === 'producer' && a.lane === 'directory' && a.country === 'GB'));
  assert.deepEqual(status.rejections.map(r => [r.origin, r.reason, r.n]), [['mycelium', 'discussion_site_is_not_a_route', 1]]);
  const health = await (await catalogue.fetch(new Request('https://catalogue.internal/health'), env)).json();
  assert.deepEqual(Object.keys(health.deliveries).sort(), ['mycelium', 'producer']);
  assert.ok(Date.parse(health.deliveries.producer.last_new_at) > 0);
});

// Regressions for the independent review of 15 November 2026.
test('review fixes: id reuse, held records, re-identified pages, removed deadlines, late withdrawals, bad field types', async t => {
  const { env, deliver, listing, sql } = setup(t);
  const post = records => catalogue.fetch(new Request('https://catalogue.internal/imports', { method: 'POST', headers: { authorization: 'Bearer ' + INGEST, 'content-type': 'application/json' }, body: JSON.stringify({ records }) }), env);
  const base = delivered(byName('World Ag Expo')), later = h => iso(Date.now() + h * 3600000);

  // 1. A record moves to a new URL; another record then appears on the old URL with the same title.
  await deliver([base]);
  await deliver([{ ...base, source_url: base.source_url + 'moved/', last_checked: later(1) }]);
  const second = { ...base, opportunity_id: 'fdx1_11111111111111111111', last_checked: later(2) };
  const r1 = await post([second]);
  assert.equal(r1.status, 200, 'no primary-key collision');
  assert.equal(sql('SELECT COUNT(*) AS n FROM listings')[0].n, 2);
  assert.notEqual(listing(second).id, listing(base).id);

  // 2. The producer pulls a record into `held`: withdrawn, and still withdrawn when re-sent as UNCHANGED.
  const festival = delivered(byName('Bratwurst Festival 2027'));
  await deliver([festival]);
  for (const event of ['WITHDRAWN', 'UNCHANGED', 'UNCHANGED']) {
    await post([{ ...festival, channel: 'held', export_readiness: 'NOT_READY', lifecycle_event: event, last_checked: later(3) }]);
    assert.equal(listing(festival).status, 'suppressed', 'held record (' + event + ') stays withdrawn');
  }
  // ... and a later version the catalogue refuses outright also withdraws the listing.
  const fair = delivered(byName('Stanislaus County Fair'));
  await deliver([fair]);
  const refused = await (await post([{ ...fair, country_code: null, last_checked: later(3) }])).json();
  assert.deepEqual(refused.not_listed, { unsupported_country: 1 });
  assert.equal(listing(fair).status, 'suppressed');

  // 3. The page was first listed under an old id that is now retired; the new id is live. Feed order: current, then lifecycle.
  const old = delivered(byName('Manatee County')), renamed = { ...old, opportunity_id: 'fdx1_22222222222222222222' };
  await deliver([old]);
  const oldId = listing(old).id;
  for (let cycle = 0; cycle < 2; cycle++) {
    await post([renamed, { ...old, channel: 'retired', export_readiness: 'RETIRED', lifecycle_event: 'WITHDRAWN' }]);
    const now = sql('SELECT id,status,origin_ref FROM listings WHERE id=?', oldId)[0];
    assert.deepEqual([now.status, now.origin_ref], ['published', renamed.opportunity_id], 'the live id keeps the listing, cycle ' + cycle);
  }

  // 4. The owning record removes its deadline.
  const dated = delivered(byName('Prosper Christmas Festival 2026'));
  await deliver([{ ...dated, application_deadline: dayOf(Date.now() - 3 * DAY) }]);
  assert.equal(listing(dated).status_reason, 'deadline_passed');
  await post([{ ...dated, application_deadline: null, last_checked: later(1) }]);
  assert.deepEqual([listing(dated).status, listing(dated).application_deadline], ['published', null]);

  // 5. Our own check ran after the producer last stored the record; its withdrawal still counts.
  const market = delivered(byName('Broad Street Market'));
  await deliver([market]);
  env.CATALOGUE_DB.sqlite.prepare('UPDATE listings SET source_checked_at=? WHERE origin_ref=?').run(later(72), market.opportunity_id);
  await post([{ ...market, channel: 'retired', export_readiness: 'RETIRED', lifecycle_event: 'WITHDRAWN' }]);
  assert.equal(listing(market).status, 'suppressed');

  // 8. Oddly typed fields put that record aside; the rest of the batch is stored.
  const good = delivered(byName('South Downs Food Festival'));
  const mixed = await post([{ ...good, opportunity_id: 'fdx1_33333333333333333333', vendor_categories: 'food', region_code: 7, application_routes: { url: 1 } }, good, { ...good, opportunity_id: { a: 1 }, country_code: 'ZZ' }]);
  assert.equal(mixed.status, 200);
  const receipt = await mixed.json();
  assert.equal(receipt.accepted + receipt.rejected, 3);
  assert.equal(listing(good).status, 'published');
});

test('review fixes: transient failures do not count towards "gone"; a mass lapse is written in batches', async t => {
  const { env, deliver, listing, sql, publish } = setup(t);
  const record = delivered(byName('Broad Street Market'));
  await deliver([record]);
  const realFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = realFetch; });
  const check = async status => {
    env.CATALOGUE_DB.sqlite.exec("UPDATE listings SET next_check_at='2000-01-01T00:00:00.000Z'");
    globalThis.fetch = async url => Object.defineProperty(new Response('<p>page</p>', { status, headers: { 'content-type': 'text/html' } }), 'url', { value: String(url) });
    await runChecks(env.CATALOGUE_DB, { now: new Date().toISOString(), limit: 5 });
    return listing(record);
  };
  await check(503); await check(503);
  assert.equal((await check(404)).status, 'published', 'one 404 after two 503s is not "gone twice"');
  assert.deepEqual([(await check(404)).status, listing(record).status_reason], ['suppressed', 'source_gone']);

  // 300 listings lapse on the same day: one scheduled run withdraws them all.
  const many = Array.from({ length: 300 }, (_, i) => ({ ...delivered(byName('Bratwurst Festival 2027')), opportunity_id: 'fdx1_' + String(i).padStart(20, '0'), source_url: 'https://www.eventeny.com/events/vendor/?id=' + (70000 + i), application_url: null, event_name: 'Lapse test event ' + i }));
  for (let i = 0; i < many.length; i += 100) await catalogue.fetch(new Request('https://catalogue.internal/imports', { method: 'POST', headers: { authorization: 'Bearer ' + INGEST, 'content-type': 'application/json' }, body: JSON.stringify({ records: many.slice(i, i + 100) }) }), env);
  assert.equal(sql("SELECT COUNT(*) AS n FROM listings WHERE status='published' AND title LIKE 'Lapse test%'")[0].n, 300);
  env.CATALOGUE_DB.sqlite.prepare("UPDATE listings SET event_start=?, event_end=? WHERE title LIKE 'Lapse test%'").run(dayOf(Date.now() - 5 * DAY), dayOf(Date.now() - 5 * DAY));
  await publish();
  assert.equal(sql("SELECT COUNT(*) AS n FROM listings WHERE status='suppressed' AND status_reason='event_ended' AND title LIKE 'Lapse test%'")[0].n, 300);
  assert.equal(sql("SELECT COUNT(*) AS n FROM listing_events WHERE kind='suppressed' AND detail='event_ended'")[0].n, 300);
});
