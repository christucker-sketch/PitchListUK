// Static files keep the asset store's own Cache-Control (cached by browsers, revalidated on each use); pages and API
// responses stay 'private, no-store'. Before the fix, assets carried both: "public, max-age=0, must-revalidate, private, no-store".
import assert from 'node:assert/strict';
import test from 'node:test';
import { openLocalD1 } from '../../operations/findpitches-v3/local-d1.mjs';
import worker from '../../platform/findpitches-v3/customer-worker.mjs';

const STORE_CACHE = 'public, max-age=0, must-revalidate', ETAG = '"fp-css-1"';
function setup(t) {
  const db = openLocalD1(':memory:', { migrationsDirectory: new URL('../../operations/findpitches-v3/customer-production-migrations/', import.meta.url) });
  t.after(() => db.close());
  const env = {
    V3_CUSTOMER_DB: db, V3_CUSTOMER_MODE: 'production_public', V3_STRIPE_MODE: 'live', V3_CHECKOUT_ENABLED: 'live', V3_PUBLIC_ENABLED: 'true', V3_ACCOUNT_RECOVERY_ENABLED: 'true',
    V3_PUBLIC_ORIGIN: 'https://findpitches.com', V3_SESSION_SECRET: 'fixture'.repeat(10), V3_PRODUCTION_OPERATOR_TOKEN: 'operator_fixture'.repeat(5), STRIPE_SECRET_KEY: 'sk_live_fixture',
    STRIPE_WEBHOOK_SECRET: 'whsec_' + 'fixture'.repeat(8), V3_LIVE_PRODUCT_ID: 'prod_fixture', V3_LIVE_PRICE_IDS: JSON.stringify({ GBP: 'price_GBP', USD: 'price_USD', EUR: 'price_EUR' }),
    STRIPE_PORTAL_CONFIGURATION_ID: 'bpc_fixture', V3_STAGING_TOKEN: 'fixture',
    V3_READY_API: { fetch: async () => Response.json({ schema: 'findpitches-v3-customer-proof-snapshot-v1', as_of: new Date().toISOString(), publication_enabled: false, production_cutover_enabled: false, items: [], shadow_ready: 0, producer_policy_withheld: 0 }) },
    // Like Cloudflare's asset store: an ETag, its own Cache-Control, 304 for a matching If-None-Match, 404 for anything else.
    ASSETS: { fetch: async r => {
      const req = r instanceof Request ? r : new Request(r), path = new URL(req.url).pathname;
      if (path === '/assets/css/fp.css') return req.headers.get('if-none-match') === ETAG ? new Response(null, { status: 304, headers: { etag: ETAG, 'cache-control': STORE_CACHE } }) : new Response('body{}', { headers: { 'content-type': 'text/css', etag: ETAG, 'cache-control': STORE_CACHE } });
      if (path === '/index.html' || path === '/') return new Response('<!doctype html><html><head><title>FindPitches</title></head><body></body></html>', { headers: { 'content-type': 'text/html', 'cache-control': STORE_CACHE } });
      return new Response('', { status: 404 });
    } }
  };
  return (path, headers = {}) => worker.fetch(new Request('https://findpitches.com' + path, { headers: { 'CF-Connecting-IP': '203.0.113.20', ...headers } }), env);
}

test('static files: the asset store caching only, with an ETag, and the security headers kept', async t => {
  const get = setup(t), r = await get('/assets/css/fp.css');
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('cache-control'), STORE_CACHE, 'one consistent directive, not "…, private, no-store"');
  assert.equal(r.headers.get('etag'), ETAG);
  assert.match(r.headers.get('content-security-policy'), /default-src 'self'/);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(r.headers.get('strict-transport-security'), 'max-age=31536000');
  assert.equal(await r.text(), 'body{}');
});

test('static files: a browser revalidating gets 304, so a release is picked up at once and nothing is downloaded twice', async t => {
  const get = setup(t), r = await get('/assets/css/fp.css', { 'If-None-Match': ETAG });
  assert.equal(r.status, 304);
  assert.equal(r.headers.get('cache-control'), STORE_CACHE);
});

test('a missing static file without its own caching header is not cached', async t => {
  const r = await setup(t)('/assets/js/missing.js');
  assert.equal(r.status, 404);
  assert.equal(r.headers.get('cache-control'), 'private, no-store');
});

test('pages and API responses stay private, no-store', async t => {
  const get = setup(t);
  for (const path of ['/robots.txt', '/api/v3/markets']) assert.equal((await get(path)).headers.get('cache-control'), 'private, no-store', path);
});
