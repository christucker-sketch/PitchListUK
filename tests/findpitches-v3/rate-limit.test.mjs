// Production rate limits: page views (browsing and crawling), the API with writes, and pricing each have their own
// per-IP allowance; a 429 carries Retry-After, as HTML for a browser navigating and JSON for scripts.
// The clock is frozen inside one minute so the fixed windows never roll over during a test.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { openLocalD1 } from '../../operations/findpitches-v3/local-d1.mjs';
import worker from '../../platform/findpitches-v3/customer-worker.mjs';

const NOW = Date.parse('2026-11-26T12:00:05Z');   // 55 s left in the minute, 3,595 s left in the hour
const future = () => new Date(Date.now() + 86400000).toISOString();
const proof = country => ({ id: 'ent_' + (country === 'GB' ? '1' : '2').repeat(32), country, title: 'River Festival', organiser: 'River Association', location: country === 'GB' ? 'Kent Town Hall' : 'Oregon Park', event_start: '2099-11-03', event_end: '2099-11-04', application_url: 'https://organiser.example.org/apply', application_state: 'OPEN_NOW', source_url: 'https://organiser.example.org/event', verified_at: new Date(Date.now() - 1000).toISOString(), proof_expires_at: future(), entity_revision: 1, verification_id: 1 });

const frozen = new WeakSet();
function setup(t) {
  if (!frozen.has(t)) { t.mock.timers.enable({ apis: ['Date'], now: NOW }); frozen.add(t); }
  const db = openLocalD1(':memory:', { migrationsDirectory: new URL('../../operations/findpitches-v3/customer-production-migrations/', import.meta.url) });
  t.after(() => db.close());
  const env = {
    V3_CUSTOMER_DB: db, V3_CUSTOMER_MODE: 'production_public', V3_STRIPE_MODE: 'live', V3_CHECKOUT_ENABLED: 'live', V3_PUBLIC_ENABLED: 'true', V3_ACCOUNT_RECOVERY_ENABLED: 'true',
    V3_PUBLIC_ORIGIN: 'https://findpitches.com', V3_SESSION_SECRET: 'fixture'.repeat(10), V3_PRODUCTION_OPERATOR_TOKEN: 'operator_fixture'.repeat(5), STRIPE_SECRET_KEY: 'sk_live_fixture',
    STRIPE_WEBHOOK_SECRET: 'whsec_' + 'fixture'.repeat(8), V3_LIVE_PRODUCT_ID: 'prod_fixture', V3_LIVE_PRICE_IDS: JSON.stringify({ GBP: 'price_GBP', USD: 'price_USD', EUR: 'price_EUR' }),
    STRIPE_PORTAL_CONFIGURATION_ID: 'bpc_fixture', V3_STAGING_TOKEN: 'fixture', V3_RATE_LIMIT_SECRET: 'rate-limit-fixture-'.repeat(3),
    V3_READY_API: { fetch: async () => Response.json({ schema: 'findpitches-v3-customer-proof-snapshot-v1', as_of: new Date().toISOString(), publication_enabled: false, production_cutover_enabled: false, items: [proof('GB'), proof('US')], shadow_ready: 2, producer_policy_withheld: 0 }) },
    ASSETS: { fetch: async u => { try { return new Response(fs.readFileSync(new URL('../../web/findpitches-v3-web/public/' + new URL(u).pathname.slice(1), import.meta.url))); } catch { return new Response('', { status: 404 }); } } }
  };
  // One visitor (one IP). `as` picks the request type: a browser navigating, or the site's own scripts.
  const fetch = (path, { method = 'GET', ip = '203.0.113.7', as = 'browser', ua = 'Mozilla/5.0' } = {}) => worker.fetch(new Request('https://findpitches.com' + path, {
    method, headers: { 'CF-Connecting-IP': ip, 'User-Agent': ua, Accept: as === 'browser' ? 'text/html,application/xhtml+xml,*/*;q=0.8' : 'application/json', ...(method === 'POST' ? { 'Content-Type': 'application/json', Origin: 'https://findpitches.com' } : {}) },
    body: method === 'POST' ? '{}' : undefined
  }), env);
  const times = async (n, path, options) => { const statuses = []; for (let i = 0; i < n; i++) statuses.push((await fetch(path, options)).status); return statuses; };
  const counterKeys = async () => (await db.prepare('SELECT key FROM customer_rate_limits').all()).results.map(r => r.key);
  return { fetch, times, counterKeys };
}
const PAGES = ['/', '/pricing.html', '/finder.html', '/uk/', '/crawler', '/robots.txt'];
const browse = async (site, n, options) => { const statuses = []; for (let i = 0; i < n; i++) statuses.push((await site.fetch(PAGES[i % PAGES.length], options)).status); return statuses; };

test('normal browsing: page views have their own allowance and never use up the API one', async t => {
  const site = setup(t);
  // Before the fix, page views and API calls shared 120 a minute: the 121st request of either kind was refused.
  assert.ok((await browse(site, 150)).every(s => s !== 429), '150 page views in a minute are all served');
  const api = await site.times(120, '/api/v3/markets', { as: 'script' });
  assert.ok(api.every(s => s === 200), 'the full API allowance is still there after the page views');
  assert.equal((await site.fetch('/api/v3/billing/plans?market=GB', { as: 'script' })).status, 200, 'pricing still loads');
  assert.notEqual((await site.fetch('/pricing.html')).status, 429, 'pages still load after the API allowance is used up');
  const keys = await site.counterKeys();
  assert.equal(keys.length, 3, 'one counter each for pages, the API and pricing');
  assert.ok(keys.every(k => k.startsWith('k1:') && !k.includes('203.0.113.7')), 'counters are keyed HMACs (Release A), never the IP');
});

test('sitemap access: robots.txt, the sitemap and 300 page views a minute per IP, whatever the user agent', async t => {
  const site = setup(t), googlebot = { ua: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' };
  assert.equal((await site.fetch('/robots.txt', googlebot)).status, 200);
  const sitemap = await site.fetch('/sitemap.xml', googlebot);
  assert.equal(sitemap.status, 200); assert.match(sitemap.headers.get('content-type'), /xml/);
  assert.ok((await browse(site, 298, googlebot)).every(s => s !== 429), '300 page requests in the minute are served');
  const refused = await site.fetch('/uk/', googlebot);
  assert.equal(refused.status, 429, 'the 301st is refused: no exemption by user agent');
  assert.equal(refused.headers.get('retry-after'), '55');
  assert.equal((await site.fetch('/uk/', { ip: '198.51.100.9', ...googlebot })).status, 200, 'the allowance is per IP');
  assert.equal((await site.fetch('/api/v3/markets', { as: 'script' })).status, 200, 'a crawl does not use up the API allowance');
});

test('API limits: 120 a minute per IP, JSON 429 with Retry-After; pricing has its own 120', async t => {
  const site = setup(t);
  assert.ok((await site.times(120, '/api/v3/markets', { as: 'script' })).every(s => s === 200));
  const refused = await site.fetch('/api/v3/markets', { as: 'script' });
  assert.equal(refused.status, 429);
  assert.match(refused.headers.get('content-type'), /application\/json/);
  assert.equal(refused.headers.get('retry-after'), '55');
  assert.equal((await refused.json()).error, 'rate_limited');
  assert.ok((await site.times(120, '/api/v3/billing/plans?market=GB', { as: 'script' })).every(s => s === 200), 'pricing is not crowded out by other API reads');
  assert.equal((await site.fetch('/api/v3/billing/plans?market=US', { as: 'script' })).status, 429, 'pricing is still limited');
});

test('write protection: writes share the API allowance, page views cannot be used for writes, checkout keeps 10 an hour', async t => {
  const site = setup(t);
  await browse(site, 200);
  assert.ok((await site.times(119, '/api/v3/markets', { as: 'script' })).every(s => s === 200));
  assert.notEqual((await site.fetch('/api/v3/saved', { method: 'POST', as: 'script' })).status, 429, 'the 120th API request is a write, and is allowed');
  assert.equal((await site.fetch('/api/v3/saved', { method: 'POST', as: 'script' })).status, 429, 'the next write is refused');
  assert.equal((await site.fetch('/', { method: 'POST', as: 'script' })).status, 429, 'a POST to a page path counts as a write, not a page view');

  const checkout = setup(t), ip = { ip: '192.0.2.44', method: 'POST', as: 'script' };
  const first = await checkout.times(10, '/api/v3/billing/checkout', ip);
  assert.ok(first.every(s => s !== 429), 'ten checkout attempts reach the checkout code (refused there without a session)');
  const refused = await checkout.fetch('/api/v3/billing/checkout', ip);
  assert.equal(refused.status, 429);
  assert.equal(refused.headers.get('retry-after'), '3595', 'the hourly window ends in 3,595 seconds');
});

test('rate-limit responses: HTML for browsers navigating, JSON for scripts, both with Retry-After, never cached or indexed', async t => {
  const site = setup(t);
  await browse(site, 300);
  const page = await site.fetch('/finder.html');
  assert.equal(page.status, 429);
  assert.match(page.headers.get('content-type'), /text\/html/);
  assert.equal(page.headers.get('retry-after'), '55');
  assert.equal(page.headers.get('cache-control'), 'private, no-store');
  assert.match(page.headers.get('x-robots-tag'), /noindex/);
  const body = await page.text();
  assert.match(body, /<h1>Too many requests<\/h1>/); assert.match(body, /<meta name="robots" content="noindex">/);
  assert.doesNotMatch(body, /"rate_limited"/, 'not raw JSON');
  assert.equal((await site.fetch('/finder.html', { method: 'HEAD' })).status, 429);

  // A sign-in link opened from an email is a browser navigation into the API: HTML. The site's scripts get JSON.
  const api = setup(t);
  await api.times(120, '/api/v3/markets', { as: 'script' });
  const link = await api.fetch('/api/v3/session/verify?token=x');
  assert.equal(link.status, 429); assert.match(link.headers.get('content-type'), /text\/html/); assert.equal(link.headers.get('retry-after'), '55');
  const script = await api.fetch('/api/v3/session', { as: 'script' });
  assert.equal(script.status, 429); assert.match(script.headers.get('content-type'), /application\/json/); assert.equal(script.headers.get('retry-after'), '55');
});
