// US localisation (16 Dec 2026, Phase 3): the visitor's country selects the market for people only (robots see the
// default page; no redirects); US hub pages carry a search form that works without JavaScript, in US words.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import worker from '../../platform/findpitches-v3/customer-worker.mjs';
import { openLocalD1 } from '../../operations/findpitches-v3/local-d1.mjs';

const now = new Date().toISOString(), day = now.slice(0, 10), next = new Date(Date.now() + 40 * 864e5).toISOString().slice(0, 10);
const it = (n, o) => ({ id: 'ent_' + String(n).padStart(32, '0'), country: o.country ?? 'US', kind: 'dated', type: 'market', title: o.title, organiser: 'Org ' + n, organiser_type: null, location: o.location ?? null, locality: o.locality ?? null,
  region: o.region ?? null, region_code: o.region_code ?? null, lat: o.lat ?? null, lng: o.lng ?? null, coordinate_precision: o.precision ?? null, event_start: next, event_end: next, application_deadline: null, application_state: 'OPEN_NOW', sells: ['food'],
  source_url: 'https://example.org/' + n, application_url: 'https://example.org/a/' + n, checked_at: now });
const ITEMS = [it(1, { title: 'Austin Food Truck Rally', locality: 'Austin', region: 'Texas', region_code: 'TX', lat: 30.3, lng: -97.75, precision: 'town' }), it(2, { title: 'Dallas Makers Fair', locality: 'Dallas', region: 'Texas', region_code: 'TX', lat: 32.78, lng: -96.8, precision: 'town' }),
  it(3, { country: 'GB', title: 'Maidstone Market', locality: 'Maidstone', region: 'Kent', region_code: 'KEN', lat: 51.27, lng: 0.52, precision: 'town' })];
const SNAPSHOT = { schema: 'findpitches-catalogue-snapshot-v1', built_at: now, day, count: 3, listings: 3, items: ITEMS };
function env(t) {
  const db = openLocalD1(':memory:', { migrationsDirectory: new URL('../../operations/findpitches-v3/customer-production-migrations/', import.meta.url) }); t.after(() => db.close());
  return { V3_CUSTOMER_DB: db, V3_CUSTOMER_MODE: 'production_public', V3_STRIPE_MODE: 'live', V3_PUBLIC_ENABLED: 'true', V3_PUBLIC_ORIGIN: 'https://findpitches.com', V3_SESSION_SECRET: 'fixture'.repeat(10), V3_RATE_LIMIT_SECRET: 'r'.repeat(40),
    V3_READY_API: { fetch: async () => new Response('', { status: 500 }) }, CATALOGUE_SOURCE: 'snapshot', CATALOGUE_MAX_AGE_HOURS: '48', CATALOGUE_KV: { get: async () => JSON.parse(JSON.stringify(SNAPSHOT)) },
    ASSETS: { fetch: async u => { try { return new Response(fs.readFileSync(new URL('../../web/findpitches-v3-web/public/' + new URL(u).pathname.slice(1), import.meta.url))); } catch { return new Response('', { status: 404 }); } } } };
}
const page = async (e, path, ua, country) => { const r = new Request('https://findpitches.com' + path, { headers: { 'user-agent': ua, 'sec-fetch-site': 'cross-site' } }); Object.defineProperty(r, 'cf', { value: { country } }); const res = await worker.fetch(r, e); return { status: res.status, location: res.headers.get('location'), html: await res.text() }; };
const BROWSER = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Version/18.1 Mobile/15E148 Safari/604.1', GOOGLEBOT = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';

test('the visitor country is passed to pages for people in a live market only; robots and others get none; never a redirect', async t => {
  const e = env(t);
  const us = await page(e, '/', BROWSER, 'US'); assert.equal(us.status, 200); assert.match(us.html, /<meta name="fp-visitor-country" content="US">/, 'arriving from Google (cross-site) still counts');
  assert.match((await page(e, '/finder.html', BROWSER, 'GB')).html, /fp-visitor-country" content="GB"/);
  const bot = await page(e, '/', GOOGLEBOT, 'US'); assert.equal(bot.status, 200); assert.ok(!bot.html.includes('fp-visitor-country'), 'crawlers see the default page');
  assert.ok(!(await page(e, '/', BROWSER, 'FR')).html.includes('fp-visitor-country'));
  assert.equal(us.location, null);
  const strip = h => h.replace(/<meta name="fp-visitor-country"[^>]*>/, '');
  assert.equal(strip(us.html), strip(bot.html), 'apart from the hint, people and robots get the same page');
});

test('US hub and state pages: a search form that works without JavaScript, in US words; the UK hub keeps its own', async t => {
  const e = env(t);
  const us = await page(e, '/us/', GOOGLEBOT, 'US');
  assert.match(us.html, /<form class="ssr-search" action="\/finder.html" method="get" role="search"><input type="hidden" name="market" value="US"><label for="ssr-q">ZIP Code, city or state<\/label>/);
  assert.match(us.html, /placeholder="e.g. 75201 or Austin, TX"/); assert.match(us.html, /<option value="25" selected>25 miles<\/option>/);
  assert.match(us.html, /Have vendor spaces to fill\?/); assert.ok(!us.html.includes('Have a pitch to fill?'));
  const tx = await page(e, '/us/texas/', GOOGLEBOT, 'US');
  assert.equal(tx.status, 200); assert.match(tx.html, /name="q" value="Texas"/, 'a state page searches its state by default');
  const uk = await page(e, '/uk/', GOOGLEBOT, 'GB');
  assert.match(uk.html, /<label for="ssr-q">Postcode or town<\/label>/); assert.match(uk.html, /<option value="50" selected>50 miles<\/option>/); assert.match(uk.html, /Have a pitch to fill\?/);
});

test('the homepage links to both country hubs, every landing page and the largest US states in its own HTML', async t => {
  const e = env(t), home = (await page(e, '/', GOOGLEBOT, 'US')).html;
  for (const p of ['/us/', '/uk/', '/us/food-vendors-wanted/', '/us/festival-vendor-applications/', '/us/craft-fair-vendor-applications/', '/us/farmers-market-vendors/', '/us/holiday-market-vendors/', '/us/texas/', '/us/california/', '/uk/christmas-market-stalls/'])
    assert.ok(home.includes(`href="${p}"`), p);
  for (const p of ['/us/texas/', '/us/food-vendors-wanted/', '/us/holiday-market-vendors/']) assert.equal((await page(e, p, GOOGLEBOT, 'US')).status, 200, p);
});

test('the US food page targets food truck searches in US words, with a ZIP search form, at its existing address', async t => {
  const e = env(t), r = await page(e, '/us/food-vendors-wanted/', GOOGLEBOT, 'US');
  assert.equal(r.status, 200);
  assert.match(r.html, /<h1>Food truck events &amp; food vendor opportunities in the US<\/h1>/);
  assert.match(r.html, /looking for food vendors, with the organizer’s own application link/);
  assert.match(r.html, /<label for="ssr-q">ZIP Code, city or state<\/label>/);
  assert.ok(!/food traders/.test(r.html.match(/<main id="page">[\s\S]*?<\/main>/)[0]), 'no UK wording in the page body');
  const uk = await page(e, '/uk/food-traders-wanted/', GOOGLEBOT, 'GB');
  assert.match(uk.html, /events that want food traders/);
});
