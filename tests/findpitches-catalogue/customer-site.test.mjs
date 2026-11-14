// The real customer Worker serving the real opportunity data held in this
// repository (PitchList UK/US/CA catalogues + 1,903 discovery-producer
// records) from a catalogue snapshot. Covers breadth, paid-field protection,
// crawlable server-rendered pages, burst behaviour and failure modes.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { openLocalD1 } from '../../operations/findpitches-v3/local-d1.mjs';
import { openCatalogue, loadRealSources } from '../../operations/findpitches-catalogue/local.mjs';
import { buildSnapshot, SNAPSHOT_SCHEMA } from '../../platform/findpitches-catalogue/snapshot.mjs';
import { upsertListing } from '../../platform/findpitches-catalogue/store.mjs';
import worker from '../../platform/findpitches-v3/customer-worker.mjs';
import { readCatalogue, present } from '../../platform/findpitches-v3/customer-catalogue.mjs';

// Fixed clock for the catalogue build; requests run at the real current time,
// so the snapshot age limit is widened for these fixtures.
const BUILT = new Date().toISOString();
let shared;
async function realSnapshot() {
  if (shared) return shared;
  const db = openCatalogue();
  await loadRealSources(db, BUILT);
  // Two application forms for one event, the pattern seen on Eventeny (separate
  // concession and marketing forms for the same festival).
  for (const [n, label] of [[9001, 'Concessionaires'], [9002, 'Mobile Marketing']]) await upsertListing(db, { country: 'US', title: '2027 Riverbend Harvest Festival ' + label, organiser: 'Riverbend Harvest Festival Association', location: 'Riverbend Park, Macon, Georgia', region_code: 'GA', event_start: '2027-03-19', event_end: '2027-03-28', application_deadline: '2027-01-15', application_state: 'OPEN_NOW', source_url: 'https://www.eventeny.com/events/vendor/?id=' + n, origin: 'producer', origin_ref: 'riverbend' + n, source_checked_at: BUILT }, BUILT);
  const { snapshot } = await buildSnapshot(db, BUILT);
  db.close();
  return (shared = snapshot);
}
function environment(t, snapshot, overrides = {}) {
  const db = openLocalD1(':memory:', { migrationsDirectory: new URL('../../operations/findpitches-v3/customer-production-migrations/', import.meta.url) });
  t.after(() => db.close());
  const counters = { kv: 0, api: 0 }, body = JSON.stringify(snapshot);
  const env = {
    V3_CUSTOMER_DB: db, V3_CUSTOMER_MODE: 'production_public', V3_STRIPE_MODE: 'live', V3_CHECKOUT_ENABLED: 'live', V3_PUBLIC_ENABLED: 'true', V3_ACCOUNT_RECOVERY_ENABLED: 'true',
    V3_PUBLIC_ORIGIN: 'https://findpitches.com', V3_SESSION_SECRET: 'fixture'.repeat(10), V3_PRODUCTION_OPERATOR_TOKEN: 'operator_fixture'.repeat(5),
    STRIPE_SECRET_KEY: 'sk_live_fixture', STRIPE_WEBHOOK_SECRET: 'whsec_' + 'fixture'.repeat(8), V3_LIVE_PRODUCT_ID: 'prod_fixture',
    V3_LIVE_PRICE_IDS: JSON.stringify({ GBP: 'price_GBP', USD: 'price_USD', EUR: 'price_EUR' }), STRIPE_PORTAL_CONFIGURATION_ID: 'bpc_fixture', V3_STAGING_TOKEN: 'fixture',
    // The old live read path must never be used once the snapshot is on.
    V3_READY_API: { fetch: async () => { counters.api++; return new Response('', { status: 500 }); } },
    CATALOGUE_SOURCE: 'snapshot', CATALOGUE_MAX_AGE_HOURS: '48',
    CATALOGUE_KV: { get: async () => { counters.kv++; return JSON.parse(body); } },
    ASSETS: { fetch: async u => { try { return new Response(fs.readFileSync(new URL('../../web/findpitches-v3-web/public/' + new URL(u).pathname.slice(1), import.meta.url))); } catch { return new Response('', { status: 404 }); } } },
    ...overrides,
  };
  return { env, counters, get: (path, headers) => worker.fetch(new Request('https://findpitches.com' + path, { headers }), env) };
}
const paidStrings = snapshot => { const out = new Set(); for (const i of snapshot.items) for (const u of [i.source_url, i.application_url, ...(i.routes ?? []).map(r => r.url)]) if (u) out.add(u.replace(/\/$/, '')); return [...out]; };
const leaks = (text, strings) => strings.filter(s => text.includes(s));

test('UK search serves a broad catalogue: evergreen council routes, recurring markets and dated events from many organisers', async t => {
  const snapshot = await realSnapshot(), { get, counters } = environment(t, snapshot);
  const r = await get('/api/v3/opportunities?market=GB&page_size=100'), body = await r.json();
  assert.equal(r.status, 200);
  assert.ok(body.total >= 300, 'UK total ' + body.total);
  assert.ok(body.facets.undated >= 200, 'undated routes ' + body.facets.undated);
  assert.ok(body.facets.types.street_trading >= 50, 'street trading routes');
  assert.ok(Object.keys(body.facets.types).length >= 7, 'breadth of types');
  const uk = snapshot.items.filter(i => i.country === 'GB');
  assert.ok(new Set(uk.map(i => new URL(i.source_url).hostname)).size >= 150, 'distinct UK source sites');
  assert.ok(uk.filter(i => i.organiser_type === 'council').length >= 80, 'council routes');
  // Street-trading filter returns standing, undated, council-run routes.
  const street = await (await get('/api/v3/opportunities?market=GB&types=street_trading&page_size=100')).json();
  assert.ok(street.results.length >= 50);
  assert.ok(street.results.every(o => o.type === 'street_trading' && o.application.status === 'rolling' && o.access.locked));
  assert.ok(street.results.some(o => o.organiser.type === 'council' && !o.dates.start));
  // Region and free-text search work on the snapshot.
  assert.ok((await (await get('/api/v3/opportunities?market=GB&region=gb/scotland')).json()).total >= 10);
  assert.ok((await (await get('/api/v3/opportunities?market=GB&q_text=christmas')).json()).total >= 10);
  assert.equal(counters.api, 0, 'no live database-backed reads');
});

test('paid fields never reach an anonymous visitor: JSON, search pages, home and server-rendered HTML', async t => {
  const snapshot = await realSnapshot(), { get } = environment(t, snapshot), paid = paidStrings(snapshot);
  assert.ok(paid.length > 1500);
  const pages = ['/api/v3/home', '/api/v3/markets', '/uk/', '/us/', '/', '/sitemap.xml'];
  for (const market of ['GB', 'US', 'AU', 'NZ', 'CA']) for (const page of [1, 2, 3]) pages.push(`/api/v3/opportunities?market=${market}&page_size=100&page=${page}`);
  const grouped = snapshot.items.find(i => i.routes), council = snapshot.items.find(i => i.country === 'GB' && i.kind === 'evergreen');
  pages.push('/api/v3/opportunities/' + grouped.id, '/us/opportunity/' + grouped.id + '/', '/api/v3/opportunities/' + council.id, '/uk/opportunity/' + council.id + '/');
  for (const path of pages) {
    const r = await get(path), text = await r.text();
    assert.equal(r.status, 200, path);
    assert.deepEqual(leaks(text, paid).slice(0, 3), [], 'paid URL leaked on ' + path);
    assert.doesNotMatch(text, /application_routes/, path);
  }
  const detail = await (await get('/api/v3/opportunities/' + grouped.id)).json(), o = detail.opportunity ?? detail;
  assert.equal(o.access.locked, true); assert.equal(o.access.application_url, null); assert.equal(o.access.source_url, null);
  assert.equal(o.application.route_count, 2, 'the number of application forms is public, the forms are not');
});

test('a subscriber is given the application route, and every route of a grouped event', async t => {
  const snapshot = await realSnapshot(), { env } = environment(t, snapshot);
  const { rows } = await readCatalogue(env, new Date().toISOString());
  const grouped = rows.find(r => r._restricted.application_routes), pro = present(grouped, { tier: 'trial', scope: 'global' }), free = present(grouped, { tier: 'free' });
  assert.equal(pro.access.locked, false);
  assert.match(pro.access.application_url, /^https:\/\/www\.eventeny\.com\/events\/vendor\/\?id=900[12]$/);
  assert.deepEqual(pro.access.application_routes.map(r => r.label).sort(), ['2027 Riverbend Harvest Festival Concessionaires', '2027 Riverbend Harvest Festival Mobile Marketing']);
  assert.equal(free.access.application_routes, undefined); assert.equal(free.access.application_url, null);
  assert.equal(JSON.stringify(free).includes('eventeny.com'), false);
  // A second form's own id still resolves to the grouped opportunity (saved items, old links).
  const snapshotItem = snapshot.items.find(i => i.id === grouped.id);
  const byAlias = await readCatalogue(env, new Date().toISOString(), { ids: snapshotItem.alias_ids });
  assert.deepEqual(byAlias.rows.map(r => r.id), [grouped.id]);
});

test('public pages are server-rendered with real listing content for crawlers, and listed in the sitemap', async t => {
  const snapshot = await realSnapshot(), { get } = environment(t, snapshot);
  const council = snapshot.items.find(i => i.country === 'GB' && i.kind === 'evergreen' && i.organiser_type === 'council');
  const uk = await (await get('/uk/')).text();
  assert.match(uk, /<meta name="description" content="\d{3} /, 'UK page states its real listing count');
  assert.doesNotMatch(uk, /noindex/i);
  const listing = await get('/uk/opportunity/' + council.id + '/'), html = await listing.text();
  assert.equal(listing.status, 200);
  assert.ok(html.includes(council.title.replace(/&/g, '&amp;').slice(0, 20)), 'listing title is in the HTML');
  assert.match(html, /<link rel="canonical" href="https:\/\/findpitches\.com\/uk\/opportunity\//);
  const sitemap = await (await get('/sitemap.xml')).text();
  assert.ok(sitemap.includes('/uk/opportunity/' + council.id + '/'), 'evergreen listing is in the sitemap');
  assert.match(await (await get('/robots.txt')).text(), /Sitemap: https:\/\/findpitches\.com\/sitemap\.xml/);
  // A listing that is not in the catalogue is a real 404, not a soft page.
  assert.equal((await get('/uk/opportunity/ent_' + '0'.repeat(32) + '/')).status, 404);
});

test('a burst of 150 concurrent page views is served from one snapshot read with no failures', async t => {
  const snapshot = await realSnapshot(), { get, counters } = environment(t, snapshot);
  const paths = Array.from({ length: 150 }, (_, i) => ['/uk/', '/us/', '/api/v3/opportunities?market=GB&page=' + (1 + i % 5), '/api/v3/home', '/api/v3/opportunities?market=US&q_text=market'][i % 5]);
  // Fifty different visitors (the site rate-limits each address separately).
  const statuses = (await Promise.all(paths.map((p, i) => get(p, { 'CF-Connecting-IP': '203.0.113.' + (i % 50) })))).map(r => r.status);
  assert.deepEqual([...new Set(statuses)], [200]);
  assert.ok(counters.kv <= 150 && counters.api === 0);
  // Once warm, further requests reuse the parsed snapshot.
  const warm = counters.kv; await get('/uk/'); await get('/api/v3/home');
  assert.equal(counters.kv, warm);
});

test('listings drop out on the right day at request time, without waiting for a rebuild', async t => {
  const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10), yesterday = new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10);
  const base = { country: 'GB', kind: 'dated', type: 'market', organiser: 'Org', location: 'Leeds', application_state: 'OPEN_NOW', sells: [], source_url: 'https://org.example.org.uk/a', application_url: 'https://org.example.org.uk/a', checked_at: BUILT };
  const snapshot = { schema: SNAPSHOT_SCHEMA, built_at: BUILT, items: [
    { ...base, id: 'ent_' + '1'.repeat(32), title: 'Still to come', event_start: tomorrow, event_end: tomorrow },
    { ...base, id: 'ent_' + '2'.repeat(32), title: 'Already over', event_start: yesterday, event_end: yesterday },
    { ...base, id: 'ent_' + '3'.repeat(32), title: 'Deadline gone', event_start: '2099-01-01', event_end: '2099-01-01', application_deadline: yesterday },
    { ...base, id: 'ent_' + '4'.repeat(32), title: 'Weekly market', kind: 'recurring', event_start: yesterday, event_end: yesterday, application_state: 'ROLLING' },
  ] };
  const { env } = environment(t, snapshot), { rows } = await readCatalogue(env, new Date().toISOString());
  assert.deepEqual(rows.map(r => r.title).sort(), ['Still to come', 'Weekly market']);
  assert.equal(rows.find(r => r.title === 'Weekly market').dates.start, null, 'a recurring market does not show a date that has passed');
});

test('failure modes: a missing or too-old snapshot fails closed; a failed refresh keeps the last good one; unsetting the flag restores the old path', async t => {
  const snapshot = await realSnapshot();
  const missing = environment(t, snapshot, { CATALOGUE_KV: { get: async () => null } });
  assert.equal((await missing.get('/api/v3/opportunities?market=GB')).status, 503);
  const old = environment(t, { ...snapshot, built_at: new Date(Date.now() - 49 * 3600000).toISOString() });
  assert.equal((await old.get('/api/v3/opportunities?market=GB')).status, 503);
  const wrong = environment(t, { ...snapshot, schema: 'something-else' });
  assert.equal((await wrong.get('/api/v3/opportunities?market=GB')).status, 503);
  // Good read, then KV starts failing: the parsed snapshot keeps serving.
  let fail = false; const body = JSON.stringify(snapshot);
  const flaky = environment(t, snapshot, { CATALOGUE_KV: { get: async () => { if (fail) throw new Error('kv down'); return JSON.parse(body); } } });
  assert.equal((await flaky.get('/api/v3/opportunities?market=GB')).status, 200);
  fail = true;
  const later = new Date(Date.now() + 5 * 60000).toISOString();
  assert.ok((await readCatalogue(flaky.env, later)).rows.length > 1000);
  // Rollback: without the flag the Worker uses the previous live read (here a failing stub).
  const rolledBack = environment(t, snapshot, { CATALOGUE_SOURCE: undefined });
  assert.equal((await rolledBack.get('/api/v3/opportunities?market=GB')).status, 503);
  assert.equal(rolledBack.counters.api > 0 && rolledBack.counters.kv === 0, true);
});
