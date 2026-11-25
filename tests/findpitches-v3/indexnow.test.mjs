// IndexNow: the key file, the one-off bulk announcement, then only newly
// appeared listings and changed static pages; back-off on refusal; never
// outside production or without a key. No request leaves the test.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import worker, { SUPPLY_PAGES } from '../../platform/findpitches-v3/customer-worker.mjs';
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

async function snapshotOf(extra = 0) {
  const db = openCatalogue(), now = new Date().toISOString();
  const add = (n, country) => upsertListing(db, { country, title: 'Makers Market ' + n, organiser: 'Makers', location: country === 'GB' ? 'Leeds' : 'Austin, Texas', application_state: 'ROLLING',
    source_url: country === 'GB' ? `https://makers${n}.example.org.uk/apply` : `https://makers${n}-${country.toLowerCase()}.com/apply`, origin: 'producer', origin_ref: 'm' + n, source_checked_at: now }, now);
  for (let n = 1; n <= 3; n++) await add(n, 'GB');
  await add(4, 'US'); await add(5, 'AU');
  for (let n = 0; n < extra; n++) await add(10 + n, 'GB');
  const { snapshot } = await buildSnapshot(db, now); db.close();
  return snapshot;
}
function site(t, { mode = 'production_public', key = KEY } = {}) {
  const db = openLocalD1(':memory:', { migrationsDirectory: new URL('../../operations/findpitches-v3/' + (mode === 'production_public' ? 'customer-production-migrations' : 'customer-migrations') + '/', import.meta.url) });
  t.after(() => db.close());
  let snapshot = null;
  const env = { V3_CUSTOMER_DB: db, V3_CUSTOMER_MODE: mode, V3_STRIPE_MODE: 'live', V3_CHECKOUT_ENABLED: 'live', V3_PUBLIC_ENABLED: 'true', V3_PUBLIC_ORIGIN: 'https://findpitches.com',
    V3_SESSION_SECRET: 'fixture'.repeat(10), V3_READY_API: { fetch: async () => new Response('', { status: 500 }) }, CATALOGUE_SOURCE: 'snapshot', CATALOGUE_MAX_AGE_HOURS: '100000',
    CATALOGUE_KV: { get: async () => snapshot }, ASSETS: { fetch: async u => { try { return new Response(fs.readFileSync(new URL('../../web/findpitches-v3-web/public/' + new URL(u).pathname.slice(1), import.meta.url))); } catch { return new Response('', { status: 404 }); } } },
    ...(key ? { INDEXNOW_KEY: key } : {}) };
  const run = async () => { const jobs = []; await worker.scheduled({}, env, { waitUntil: p => jobs.push(p) }); await Promise.all(jobs); };
  // The site caches the snapshot per KV binding for a minute: a new binding object reads the new snapshot.
  const use = s => { snapshot = s; env.CATALOGUE_KV = { get: async () => snapshot }; };
  return { env, db, run, use };
}

test('the key file is served on findpitches.com in production only, and only when a key is set', async t => {
  const on = site(t), off = site(t, { key: null });
  on.use(await snapshotOf()); off.use(await snapshotOf());
  const r = await worker.fetch(new Request('https://findpitches.com/' + KEY + '.txt'), on.env);
  assert.equal(r.status, 200); assert.equal(await r.text(), KEY); assert.match(r.headers.get('content-type'), /text\/plain/);
  assert.equal((await worker.fetch(new Request('https://findpitches.com/' + KEY + '.txt'), off.env)).status, 404);
  assert.equal((await worker.fetch(new Request('https://findpitches.com/abcdefabcdef.txt'), on.env)).status, 404);
});

test('first run announces every live page once; later runs only new listings and changed static pages; refusals back off', async t => {
  const s = site(t);
  s.use(await snapshotOf());
  posts.length = 0; reply = 200;
  await s.run();
  assert.equal(posts.length, 1);
  const first = posts[0];
  assert.equal(first.host, 'findpitches.com'); assert.equal(first.key, KEY); assert.equal(first.keyLocation, 'https://findpitches.com/' + KEY + '.txt');
  for (const p of ['/', '/uk/', '/us/', ...Object.keys(SUPPLY_PAGES)]) assert.ok(first.urlList.includes('https://findpitches.com' + p), p);
  const listings = first.urlList.filter(u => u.includes('/opportunity/'));
  assert.equal(listings.length, 4, 'three GB and one US listing; AU is not a live market');
  assert.ok(listings.every(u => /^https:\/\/findpitches\.com\/(uk|us)\/opportunity\/ent_[a-f0-9]{32}\/$/.test(u)));
  // Nothing new: nothing sent, even though routine re-checks change the inventory log.
  await s.run(); assert.equal(posts.length, 1);
  // A new listing appears: only that one is announced.
  s.use(await snapshotOf(1)); await s.run();
  assert.equal(posts.length, 2);
  assert.equal(posts[1].urlList.length, 1); assert.match(posts[1].urlList[0], /\/uk\/opportunity\/ent_[a-f0-9]{32}\/$/);
  // A refusal: the same pages are retried after the back-off, not lost.
  reply = 429; s.use(await snapshotOf(2)); await s.run();
  assert.equal(posts.length, 3);
  const refused = posts[2].urlList;
  await s.run(); assert.equal(posts.length, 3, 'backing off');
  s.db.sqlite.prepare('UPDATE indexnow_state SET next_at=? WHERE id=1').run(new Date(Date.now() - 1000).toISOString());
  reply = 200; await s.run();
  assert.equal(posts.length, 4); assert.deepEqual(posts[3].urlList, refused);
  assert.ok(s.db.sqlite.prepare("SELECT COUNT(*) AS n FROM customer_operation_events WHERE kind='indexnow' AND outcome='http_429'").get().n >= 1);
  // Static pages are sent again only when their list changes (a release adding pages).
  s.db.sqlite.prepare("UPDATE indexnow_state SET static_hash='old' WHERE id=1").run();
  await s.run(); assert.equal(posts.length, 5); assert.ok(posts[4].urlList.includes('https://findpitches.com/advertise-a-pitch/'));
});

test('never outside production, and never without a key', async t => {
  posts.length = 0; reply = 200;
  const preview = site(t, { mode: 'restricted_shadow_preview' }); preview.use(await snapshotOf()); await preview.run();
  const nokey = site(t, { key: null }); nokey.use(await snapshotOf()); await nokey.run();
  assert.equal(posts.length, 0);
});
