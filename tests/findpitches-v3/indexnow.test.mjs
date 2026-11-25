// IndexNow: the key file; the one-off announcement; then new, meaningfully
// changed, withdrawn and expired pages (each once, after the live site reflects
// it), never routine checks or internal changes, never non-indexable pages,
// durable retries, deduplication, and never outside production or without a key.
// Every run goes through the real scheduled job and the existing inventory
// change log. No request leaves the test.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import worker, { SUPPLY_PAGES } from '../../platform/findpitches-v3/customer-worker.mjs';
import { publicFingerprintSource } from '../../platform/findpitches-v3/indexnow.mjs';
import { openLocalD1 } from '../../operations/findpitches-v3/local-d1.mjs';
import { openCatalogue } from '../../operations/findpitches-catalogue/local.mjs';
import { upsertListing } from '../../platform/findpitches-catalogue/store.mjs';
import { buildSnapshot } from '../../platform/findpitches-catalogue/snapshot.mjs';

const KEY = '0123456789abcdef0123456789abcdef';
const posts = [];
let reply = 200;
const realFetch = globalThis.fetch;
test.before(() => { globalThis.fetch = async (url, init) => {
  if (String(url) === 'https://api.indexnow.org/indexnow') { posts.push(JSON.parse(init.body)); return new Response('', { status: reply }); }
  throw new Error('unexpected network call ' + url);
}; });
test.after(() => { globalThis.fetch = realFetch; });

const day = n => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
let base;
async function baseSnapshot() {
  if (base) return base;
  const db = openCatalogue(), now = new Date().toISOString();
  const add = (ref, country, extra = {}) => upsertListing(db, { country, title: 'Makers Market ' + ref, organiser: 'Makers', location: country === 'GB' ? 'Leeds' : country === 'US' ? 'Austin, Texas' : 'Perth',
    application_state: 'ROLLING', source_url: country === 'GB' ? `https://makers-${ref}.example.org.uk/apply` : `https://makers-${ref}-${country.toLowerCase()}.com/apply`, origin: 'producer', origin_ref: ref, source_checked_at: now, ...extra }, now);
  await add('a', 'GB'); await add('b', 'GB'); await add('c', 'US'); await add('d', 'AU');
  await add('e', 'GB', { title: 'Winter Fair', event_start: day(20), event_end: day(21), application_state: 'OPEN_NOW' });
  base = (await buildSnapshot(db, now)).snapshot; db.close();
  return base;
}
// A copy of the live snapshot with some items changed, removed or added.
const variant = (snap, edit) => { const s = structuredClone(snap); s.built_at = new Date().toISOString(); s.items = edit(s.items); s.count = s.items.length; return s; };
const byTitle = (items, title) => items.find(i => i.title === title);

function site(t, { mode = 'production_public', key = KEY, direct = true } = {}) {
  const db = openLocalD1(':memory:', { migrationsDirectory: new URL('../../operations/findpitches-v3/' + (mode === 'production_public' ? 'customer-production-migrations' : 'customer-migrations') + '/', import.meta.url) });
  t.after(() => db.close());
  let snapshot = null;
  const env = { V3_CUSTOMER_DB: db, V3_CUSTOMER_MODE: mode, V3_STRIPE_MODE: 'live', V3_CHECKOUT_ENABLED: 'live', V3_PUBLIC_ENABLED: 'true', V3_PUBLIC_ORIGIN: 'https://findpitches.com',
    V3_SESSION_SECRET: 'fixture'.repeat(10), V3_READY_API: { fetch: async () => new Response('', { status: 500 }) }, CATALOGUE_SOURCE: 'snapshot', CATALOGUE_MAX_AGE_HOURS: '100000',
    CATALOGUE_KV: { get: async () => snapshot }, ASSETS: { fetch: async u => { try { return new Response(fs.readFileSync(new URL('../../web/findpitches-v3-web/public/' + new URL(u).pathname.slice(1), import.meta.url))); } catch { return new Response('', { status: 404 }); } } },
    ...(key ? { INDEXNOW_KEY: key } : {}), ...(direct ? { V3_DIRECT_SUBMISSIONS: 'live' } : {}) };
  const run = async () => { const jobs = []; await worker.scheduled({}, env, { waitUntil: p => jobs.push(p) }); await Promise.all(jobs); };
  // The site caches the snapshot per KV binding for a minute: a new binding object reads the new snapshot.
  const use = s => { snapshot = s; env.CATALOGUE_KV = { get: async () => snapshot }; };
  const pathOf = async title => { const r = await worker.fetch(new Request('https://findpitches.com/api/v3/opportunities?market=' + (title.includes('Makers Market c') ? 'US' : 'GB') + '&page_size=100'), env); return (await r.json()).results.find(o => o.title === title)?.canonical_path; };
  return { env, db, run, use, pathOf };
}
const sent = () => posts.at(-1).urlList.map(u => u.replace('https://findpitches.com', ''));

test('the key file is served on findpitches.com in production only, and only when a key is set', async t => {
  const on = site(t), off = site(t, { key: null });
  on.use(await baseSnapshot()); off.use(await baseSnapshot());
  const r = await worker.fetch(new Request('https://findpitches.com/' + KEY + '.txt'), on.env);
  assert.equal(r.status, 200); assert.equal(await r.text(), KEY); assert.match(r.headers.get('content-type'), /text\/plain/);
  assert.equal((await worker.fetch(new Request('https://findpitches.com/' + KEY + '.txt'), off.env)).status, 404);
  assert.equal((await worker.fetch(new Request('https://findpitches.com/abcdefabcdef.txt'), on.env)).status, 404);
});

test('the fingerprint ignores what moves on its own and sees real content changes', () => {
  const row = { title: 'Market', type: 'market', kind: 'evergreen', organiser: { name: 'Makers' }, location: { label: 'Leeds', region_id: null }, dates: { start: null, end: null, recurring: true },
    application: { status: 'open', deadline: '2027-01-10', days_left: 40 }, fee: { text: null }, notes: null, sells: ['craft'], checked: { last_checked: '2026-11-25' } };
  const same = { ...row, application: { ...row.application, status: 'closing_soon', days_left: 9 }, checked: { last_checked: '2026-12-31' }, _restricted: { application_url: 'https://x.example.org.uk/new' }, distance_km: 3 };
  assert.equal(publicFingerprintSource(same), publicFingerprintSource(row), 'check dates, days left, "closing soon", paid fields: not content');
  for (const changed of [{ title: 'Market (new name)' }, { application: { ...row.application, deadline: '2027-02-01' } }, { fee: { text: '£20' } }, { notes: 'Now with power' }, { location: { label: 'York', region_id: null } }, { details: { facilities: { water: 'yes' } } }])
    assert.notEqual(publicFingerprintSource({ ...row, ...changed }), publicFingerprintSource(row), JSON.stringify(changed));
});

test('new, meaningfully changed, withdrawn, expired and re-appearing pages are announced once each; routine checks and non-indexable pages never', async t => {
  const s = site(t), snap = await baseSnapshot();
  posts.length = 0; reply = 200;
  s.use(snap); await s.run();
  // First run: every indexable page once.
  assert.equal(posts.length, 1);
  const first = posts[0];
  assert.equal(first.host, 'findpitches.com'); assert.equal(first.key, KEY); assert.equal(first.keyLocation, 'https://findpitches.com/' + KEY + '.txt');
  for (const p of ['/', '/uk/', '/us/', ...Object.keys(SUPPLY_PAGES)]) assert.ok(first.urlList.includes('https://findpitches.com' + p), p);
  assert.ok(!first.urlList.some(u => u.includes('/submit/')), 'the form is not indexable');
  const listings = first.urlList.filter(u => u.includes('/opportunity/'));
  assert.equal(listings.length, 4, 'three GB and one US; AU is not a live market (noindex)');
  assert.equal(new Set(first.urlList).size, first.urlList.length, 'each address once');
  const pathA = await s.pathOf('Makers Market a'), pathE = await s.pathOf('Winter Fair');

  // A routine source check only moves the check date: logged as an update, not announced.
  s.use(variant(snap, items => items.map(i => ({ ...i, checked_at: new Date(Date.now() + 2 * 86400000).toISOString() })))); await s.run();
  assert.ok(s.db.sqlite.prepare("SELECT COUNT(*) AS n FROM preview_inventory_changes WHERE kind='updated'").get().n >= 4, 'the change log did record updates');
  assert.equal(posts.length, 1, 'routine checks are not announced');

  // A meaningful change (the title) is announced, once, for that listing only.
  let now = variant(snap, items => items.map(i => (i.title === 'Makers Market a' ? { ...i, title: 'Makers Market a – now with power' } : i)));
  s.use(now); await s.run();
  assert.equal(posts.length, 2); assert.deepEqual(sent(), [pathA]);
  s.use(structuredClone(now)); await s.run(); assert.equal(posts.length, 2, 'not again');

  // AU changes and goes: never announced (it was never indexable).
  now = variant(now, items => items.filter(i => i.country !== 'AU')); s.use(now); await s.run();
  assert.equal(posts.length, 2);

  // Withdrawn: announced at its URL once the live site no longer serves it, then not again.
  now = variant(now, items => items.filter(i => i.title !== 'Makers Market b'));
  const pathB = '/uk/opportunity/' + snap.items.find(i => i.title === 'Makers Market b').id + '/';
  s.use(now); await s.run();
  assert.equal(posts.length, 3); assert.deepEqual(sent(), [pathB]);
  s.use(structuredClone(now)); await s.run(); assert.equal(posts.length, 3);

  // Expired: a dated event whose end has passed drops off the live site and is announced.
  now = variant(now, items => items.map(i => (i.title === 'Winter Fair' ? { ...i, event_start: day(-3), event_end: day(-2) } : i)));
  s.use(now); await s.run();
  assert.equal(posts.length, 4); assert.deepEqual(sent(), [pathE]);

  // Re-appearing: announced again as a page that exists.
  now = variant(now, items => [...items, byTitle(snap.items, 'Makers Market b')]);
  s.use(now); await s.run();
  assert.equal(posts.length, 5); assert.deepEqual(sent(), [pathB]);

  // Several changes in one run: one request, each address once.
  now = variant(now, items => items.map(i => (i.title === 'Makers Market b' ? { ...i, title: 'Makers Market b (Saturdays)' } : i.title === 'Makers Market c' ? { ...i, location: 'Dallas, Texas' } : i)));
  s.use(now); await s.run();
  assert.equal(posts.length, 6); assert.equal(sent().length, 2); assert.equal(new Set(sent()).size, 2);
});

test('a refused or failed request is retried later with the same pages, and nothing is recorded as announced until it succeeds', async t => {
  const s = site(t), snap = await baseSnapshot();
  posts.length = 0; reply = 200;
  s.use(snap); await s.run();
  reply = 429;
  const changed = variant(snap, items => items.filter(i => i.title !== 'Makers Market a'));
  s.use(changed); await s.run();
  assert.equal(posts.length, 2);
  const refused = posts[1].urlList;
  await s.run(); assert.equal(posts.length, 2, 'backing off');
  assert.ok(s.db.sqlite.prepare("SELECT COUNT(*) AS n FROM customer_operation_events WHERE kind='indexnow' AND outcome='http_429'").get().n >= 1);
  s.db.sqlite.prepare('UPDATE indexnow_state SET next_at=? WHERE id=1').run(new Date(Date.now() - 1000).toISOString());
  reply = 503; await s.run();
  assert.deepEqual(posts.at(-1).urlList, refused, 'the same withdrawal is retried');
  s.db.sqlite.prepare('UPDATE indexnow_state SET next_at=? WHERE id=1').run(new Date(Date.now() - 1000).toISOString());
  reply = 200; await s.run();
  assert.deepEqual(posts.at(-1).urlList, refused);
  const count = posts.length; await s.run(); assert.equal(posts.length, count, 'and then not again');
  // Static pages are announced again only when their list changes (a release adding pages).
  s.db.sqlite.prepare("UPDATE indexnow_state SET static_hash='old' WHERE id=1").run();
  await s.run(); assert.ok(posts.at(-1).urlList.includes('https://findpitches.com/advertise-a-pitch/'));
});

test('never outside production (staging), and never without a key', async t => {
  posts.length = 0; reply = 200;
  const staging = site(t, { mode: 'restricted_shadow_preview' }); staging.use(await baseSnapshot()); await staging.run();
  staging.use(variant(await baseSnapshot(), items => items.slice(1))); await staging.run();
  const nokey = site(t, { key: null }); nokey.use(await baseSnapshot()); await nokey.run();
  assert.equal(posts.length, 0);
  assert.equal((await worker.fetch(new Request('https://findpitches.com/' + KEY + '.txt'), staging.env)).status === 200, false);
});

test('IndexNow is part of the direct submissions release: with the switch off nothing is announced and no key file is served', async t => {
  posts.length = 0; reply = 200;
  const off = site(t, { direct: false }); off.use(await baseSnapshot()); await off.run();
  off.use(variant(await baseSnapshot(), items => items.slice(1))); await off.run();
  assert.equal(posts.length, 0);
  assert.equal((await worker.fetch(new Request('https://findpitches.com/' + KEY + '.txt'), off.env)).status, 404);
  assert.equal(off.db.sqlite.prepare('SELECT COUNT(*) AS n FROM indexnow_state').get().n, 0, 'no state either');
});
