// First-party statistics (16 Dec 2026): anonymous events, bot and internal exclusion, place reduction, the
// account_created server event, daily totals and retention, and the administrator page.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import worker from '../../platform/findpitches-v3/customer-worker.mjs';
import { issueChallenge } from '../../platform/findpitches-v3/customer-auth.mjs';
import { placeQuery, sourceOf, exclusion, deviceOf, normalise, recordBrowserEvent, rollUp, analyticsTick, cleanHost, EVENTS } from '../../platform/findpitches-v3/customer-analytics.mjs';
import { analyticsPage } from '../../platform/findpitches-v3/customer-analytics-report.mjs';
import { openLocalD1 } from '../../operations/findpitches-v3/local-d1.mjs';

const CHROME = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
function env(t, extra = {}) {
  const db = openLocalD1(':memory:', { migrationsDirectory: new URL('../../operations/findpitches-v3/customer-production-migrations/', import.meta.url) });
  t.after(() => db.close());
  return { V3_CUSTOMER_DB: db, V3_CUSTOMER_MODE: 'production_public', V3_STRIPE_MODE: 'live', V3_CHECKOUT_ENABLED: 'live', V3_PUBLIC_ENABLED: 'true', V3_PUBLIC_ORIGIN: 'https://findpitches.com',
    V3_SESSION_SECRET: 'fixture'.repeat(10), V3_RATE_LIMIT_SECRET: 'r'.repeat(40), V3_DIRECT_MAIL: 'outbox', V3_ADMIN_EMAILS: 'owner@findpitches.test', V3_ANALYTICS_ENABLED: 'true',
    V3_READY_API: { fetch: async () => new Response('', { status: 500 }) }, CATALOGUE_SOURCE: 'snapshot', CATALOGUE_MAX_AGE_HOURS: '100000', CATALOGUE_KV: { get: async () => null },
    ASSETS: { fetch: async u => { try { return new Response(fs.readFileSync(new URL('../../web/findpitches-v3-web/public/' + new URL(u).pathname.slice(1), import.meta.url))); } catch { return new Response('', { status: 404 }); } } }, ...extra };
}
const rows = (db, sql, ...a) => db.sqlite.prepare(sql).all(...a).map(r => ({ ...r }));
const req = (headers = {}, cf = { country: 'US' }) => { const r = new Request('https://findpitches.com/api/v3/events', { method: 'POST', headers: { 'user-agent': CHROME, 'sec-fetch-site': 'same-origin', origin: 'https://findpitches.com', ...headers } }); Object.defineProperty(r, 'cf', { value: cf }); return r; };
const post = (e, body, headers = {}, cf = { country: 'US' }) => { const r = new Request('https://findpitches.com/api/v3/events', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', 'user-agent': CHROME, 'sec-fetch-site': 'same-origin', origin: 'https://findpitches.com', 'CF-Connecting-IP': '203.0.113.7', ...headers } }); Object.defineProperty(r, 'cf', { value: cf }); return worker.fetch(r, e); };

test('search places are reduced so they never identify a home', () => {
  assert.equal(placeQuery('ME15 6AB'), 'me15');
  assert.equal(placeQuery('me156ab'), 'me15');
  assert.equal(placeQuery('ME15'), 'me15');
  assert.equal(placeQuery('90210'), '90210');
  assert.equal(placeQuery('90210-1234'), '90210');
  assert.equal(placeQuery('  Los   Angeles, CA '), 'los angeles, ca');
  assert.equal(placeQuery('TX'), 'tx');
  for (const bad of ['12 High Street', '221b Baker Street', 'me@example.com', '07700 900123', 'https://x.test/a', 'a'.repeat(61), '']) assert.equal(placeQuery(bad), undefined, bad);
});

test('visit sources: campaign tags, search engines, AI assistants, social, PitchList, internal, direct', () => {
  assert.equal(sourceOf('google.com'), 'organic'); assert.equal(sourceOf('google.co.uk'), 'organic'); assert.equal(sourceOf('bing.com'), 'organic'); assert.equal(sourceOf('duckduckgo.com'), 'organic');
  assert.equal(sourceOf('gemini.google.com'), 'ai'); assert.equal(sourceOf('chatgpt.com'), 'ai'); assert.equal(sourceOf('perplexity.ai'), 'ai');
  assert.equal(sourceOf('l.facebook.com'), 'social'); assert.equal(sourceOf('t.co'), 'social');
  assert.equal(sourceOf('mail.google.com'), 'email'); assert.equal(sourceOf('pitchlist.uk'), 'pitchlist');
  assert.equal(sourceOf('findpitches.com'), 'internal'); assert.equal(sourceOf(''), 'direct'); assert.equal(sourceOf('eventeny.com'), 'referral');
  assert.equal(sourceOf('google.com', { utm_source: 'newsletter' }), 'campaign'); assert.equal(sourceOf('', { utm_source: 'fb', utm_medium: 'cpc' }), 'paid');
  assert.equal(cleanHost('https://www.Google.com/search?q=x'), 'google.com'); assert.equal(cleanHost('not a host'), '');
});

test('automated traffic is recognised; browsers are not', () => {
  for (const ua of ['Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)', 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; bingbot/2.0)', 'curl/8.4.0', 'python-requests/2.31',
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36', 'FindPitchesLiveAudit/1.0', 'FindPitches-deploy-check', 'Chrome-Lighthouse', '', 'Mozilla/5.0'])
    assert.equal(exclusion(req({ 'user-agent': ua })), 'bot', ua);
  assert.equal(exclusion(req()), null); assert.equal(exclusion(req({ 'user-agent': DESKTOP })), null);
  assert.equal(exclusion(req({ 'sec-fetch-site': 'cross-site' })), 'cross_site');
  assert.equal(exclusion(req({}, { country: 'US', botManagement: { verifiedBot: true } })), 'bot');
  const noFetchMetadata = req(); noFetchMetadata.headers.delete('sec-fetch-site'); assert.equal(exclusion(noFetchMetadata), null, 'older Safari sends no Sec-Fetch-Site');
  assert.equal(deviceOf(CHROME), 'mobile'); assert.equal(deviceOf(DESKTOP), 'desktop'); assert.equal(deviceOf('Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)'), 'tablet');
});

test('only allowlisted events and properties are kept; no identifier, IP or browser string is stored', () => {
  const r = normalise(req(), { event: 'page_view', path: '/us/?utm_source=x', props: { market: 'US', market_source: 'default', ref: 'https://www.google.com/', utm_source: 'Spring_Mail', email: 'a@b.c', visitor: 'abc', session: 'x' } }, '2026-12-16T10:00:00.000Z');
  assert.deepEqual({ ...r, props: JSON.parse(r.props) }, { at: '2026-12-16T10:00:00.000Z', day: '2026-12-16', event: 'page_view', path: '/us/', market: 'US', country: 'US', device: 'mobile', source: 'campaign', ref_host: 'google.com', entry: 1, props: { market_source: 'default', utm_source: 'spring_mail' } });
  const internal = normalise(req(), { event: 'page_view', path: '/finder.html', props: { ref: 'findpitches.com' } }, '2026-12-16T10:00:00.000Z');
  assert.equal(internal.entry, 0); assert.equal(internal.source, 'internal'); assert.equal(internal.ref_host, null);
  assert.equal(normalise(req(), { event: 'account_created' }, '2026-12-16T10:00:00.000Z'), null, 'server-only events are refused from browsers');
  assert.equal(normalise(req(), { event: 'made_up' }, '2026-12-16T10:00:00.000Z'), null);
  const s = normalise(req(), { event: 'search_results', props: { market: 'GB', trigger: 'search', total: 0, location_kind: 'point', q: 'TN8 5JT', raw: 'x' } }, '2026-12-16T10:00:00.000Z');
  assert.deepEqual(JSON.parse(s.props), { trigger: 'search', total: 0, location_kind: 'point', q: 'tn8' });
  assert.ok(Object.keys(EVENTS).length >= 25);
});

test('the events endpoint records people, counts excluded traffic, and records nothing while switched off', async t => {
  const e = env(t), db = e.V3_CUSTOMER_DB, pv = { event: 'page_view', path: '/', props: { market: 'GB', market_source: 'default', ref: 'google.com' } };
  assert.equal((await post(e, pv)).status, 202);
  assert.equal((await post(e, pv, { 'user-agent': 'Mozilla/5.0 (compatible; Googlebot/2.1)' })).status, 202);
  assert.equal((await post(e, pv, { 'user-agent': 'curl/8.4.0' })).status, 202);
  await post(e, { event: 'advertise_cta_clicked', dim: 'home_hero' });
  const ev = rows(db, 'SELECT * FROM analytics_events');
  assert.equal(ev.length, 1); assert.equal(ev[0].country, 'US'); assert.equal(ev[0].source, 'organic'); assert.equal(ev[0].entry, 1);
  assert.ok(!JSON.stringify(ev).includes('203.0.113.7') && !JSON.stringify(ev).includes('iPhone'), 'no IP address or browser string');
  assert.deepEqual(rows(db, "SELECT event,n FROM analytics_daily"), [{ event: 'excluded:bot', n: 2 }]);
  assert.equal(rows(db, "SELECT n FROM supply_daily_counts WHERE event='advertise_cta_clicked'")[0].n, 1, 'supply counters unchanged');
  const off = env(t, { V3_ANALYTICS_ENABLED: 'false' });
  assert.equal((await post(off, pv)).status, 202);
  assert.equal(rows(off.V3_CUSTOMER_DB, 'SELECT COUNT(*) AS n FROM analytics_events')[0].n, 0);
  assert.equal(rows(off.V3_CUSTOMER_DB, 'SELECT COUNT(*) AS n FROM analytics_daily')[0].n, 0);
  const cross = await post(e, pv, { origin: 'https://evil.test' });
  assert.equal(cross.status, 404, 'other sites cannot post events');
});

test('administrators are excluded; a new account is counted once with its country only', async t => {
  const e = env(t), db = e.V3_CUSTOMER_DB, now = new Date().toISOString();
  const signIn = async (email, cf) => { const token = await issueChallenge(db, { email, next: '/account.html', now }); const r = new Request('https://findpitches.com/api/v3/session/verify?token=' + token, { redirect: 'manual', headers: { 'user-agent': CHROME } }); Object.defineProperty(r, 'cf', { value: cf }); const res = await worker.fetch(r, e); return res.headers.getSetCookie().find(c => c.startsWith('__Host-fp_v3_session=')).split(';')[0]; };
  const trader = await signIn('trader@shop.test', { country: 'US' });
  await signIn('trader@shop.test', { country: 'US' }); // signing in again is not a new account
  const owner = await signIn('owner@findpitches.test', { country: 'GB' });
  await signIn('tester@example.com', { country: 'GB' });
  assert.deepEqual(rows(db, "SELECT event,country,market,props FROM analytics_events"), [{ event: 'account_created', country: 'US', market: null, props: '{}' }]);
  assert.equal(rows(db, "SELECT n FROM analytics_daily WHERE event='excluded:internal'")[0].n, 2);
  await post(e, { event: 'upgrade_viewed', props: { context: 'finder_locked' } }, { cookie: owner });
  await post(e, { event: 'upgrade_viewed', props: { context: 'finder_locked' } }, { cookie: trader });
  assert.equal(rows(db, "SELECT COUNT(*) AS n FROM analytics_events WHERE event='upgrade_viewed'")[0].n, 1);
  assert.equal(rows(db, "SELECT n FROM analytics_daily WHERE event='excluded:internal'")[0].n, 3);
});

test('daily totals: visits by landing page, searches by outcome; re-running a day is safe; retention', async t => {
  const e = env(t), db = e.V3_CUSTOMER_DB, put = (day, event, o = {}) => db.sqlite.prepare('INSERT INTO analytics_events(at,day,event,path,market,country,source,entry,props) VALUES (?,?,?,?,?,?,?,?,?)').run(day + 'T10:00:00.000Z', day, event, o.path ?? null, o.market ?? null, o.country ?? null, o.source ?? null, o.entry ?? 0, JSON.stringify(o.props ?? {}));
  put('2026-12-14', 'page_view', { path: '/us/', country: 'US', source: 'organic', entry: 1, market: 'US' });
  put('2026-12-14', 'page_view', { path: '/us/', country: 'US', source: 'organic', entry: 1, market: 'US' });
  put('2026-12-14', 'page_view', { path: '/finder.html', country: 'US', source: 'internal', entry: 0, market: 'US' });
  put('2026-12-14', 'search_results', { country: 'FR', market: 'US', props: { location_kind: 'unresolved', total: 0 } });
  await rollUp(db, '2026-12-14'); await rollUp(db, '2026-12-14');
  const d = rows(db, "SELECT event,market,country,source,dim,n FROM analytics_daily ORDER BY event,dim");
  assert.deepEqual(d, [{ event: 'page_view', market: 'US', country: 'US', source: 'internal', dim: '', n: 1 }, { event: 'search_results', market: 'US', country: 'other', source: '', dim: 'unresolved:zero', n: 1 }, { event: 'visit', market: 'US', country: 'US', source: 'organic', dim: '/us/', n: 2 }]);
  put('2026-08-01', 'page_view', { entry: 1 });
  db.sqlite.prepare("INSERT INTO analytics_daily(day,event,n) VALUES ('2024-10-01','visit',5)").run();
  const out = await analyticsTick(e, '2026-12-16T00:01:00.000Z');
  assert.deepEqual(out, { raw: 1, daily: 1 });
  assert.equal(rows(db, "SELECT COUNT(*) AS n FROM analytics_events WHERE day='2026-12-14'")[0].n, 4, 'recent raw events kept');
});

test('administrator page shows the funnel without email addresses, and only to administrators', async t => {
  const e = env(t), db = e.V3_CUSTOMER_DB, now = new Date().toISOString(), day = now.slice(0, 10);
  db.sqlite.prepare('INSERT INTO customers(id,email,created_at) VALUES (?,?,?)').run('cusv3_a', 'buyer@shop.test', now);
  db.sqlite.prepare('INSERT INTO customers(id,email,created_at) VALUES (?,?,?)').run('cusv3_b', 'owner@findpitches.test', now);
  db.sqlite.prepare("INSERT INTO checkout_attempts(id,customer_id,market,created_at,completed_at,currency,price_id) VALUES ('ca1','cusv3_a','GLOBAL',?,?,'USD','price_x'),('ca2','cusv3_b','GLOBAL',?,NULL,'GBP','price_x')").run(now, now, now);
  db.sqlite.prepare('INSERT INTO analytics_events(at,day,event,path,market,country,source,entry,props) VALUES (?,?,?,?,?,?,?,?,?)').run(now, day, 'page_view', '/us/', 'GB', 'US', 'organic', 1, '{"market_source":"default"}');
  db.sqlite.prepare('INSERT INTO analytics_events(at,day,event,path,market,country,source,entry,props) VALUES (?,?,?,?,?,?,?,?,?)').run(now, day, 'search_results', null, 'US', 'US', null, 0, '{"trigger":"search","total":0,"location_kind":"point","q":"90210"}');
  db.sqlite.prepare('INSERT INTO analytics_events(at,day,event,path,market,country,source,entry,props) VALUES (?,?,?,?,?,?,?,?,?)').run(now, day, 'page_view', '/', 'US', 'US', 'ai', 1, '{"market_source":"url","utm_source":"chatgpt.com"}');
  db.sqlite.prepare("INSERT INTO stripe_customers(customer_id,stripe_id,livemode,created_at) VALUES ('cusv3_a','cus_1',1,?)").run(now);
  db.sqlite.prepare("INSERT INTO stripe_subscriptions(id,customer_id,stripe_customer_id,price_id,market,status,period_end,trial_end,cancel_at_period_end,livemode,checked_at,currency,stripe_product_id) VALUES ('sub_1','cusv3_a','cus_1','price_x','GLOBAL','active',?,?,0,1,?,'USD','prod_x')").run(now, now, now);
  const html = await analyticsPage(e, now, new URLSearchParams('days=7'));
  assert.match(html, /<td>US<\/td><td>2<\/td><td>1 \(50%\)<\/td><td>2<\/td><td>1<\/td><td>1 \(100%\)<\/td>/, 'visits, organic, page views, searches, no results');
  assert.match(html, /Checkouts created in the period<\/td><td>0<\/td><td>1<\/td><td>0<\/td>/, 'the internal checkout is excluded');
  assert.match(html, /Checkouts completed in the period<\/td><td>0<\/td><td>1<\/td><td>0<\/td>/);
  assert.match(html, /Subscriptions now: paying \(active\)<\/td><td>0<\/td><td>1<\/td>/);
  assert.match(html, /… now paying<\/td><td>0<\/td><td>1<\/td>/, 'a trial that ended in the period and is paying');
  assert.match(html, /<td>US<\/td><td>GB<\/td><td>default<\/td><td>1<\/td>/);
  assert.match(html, /<td>ai<\/td><td>chatgpt.com<\/td><td>1<\/td>/, 'AI assistants by name');
  assert.match(html, /<td>90210<\/td>/);
  assert.ok(!html.includes('@'), 'no email address on the page');
  const anon = await worker.fetch(new Request('https://findpitches.com/ops/analytics', { headers: { 'user-agent': DESKTOP } }), e);
  assert.equal(anon.status, 401);
});

test('typed search text is kept only when it was recognised as a place or matched listing locations', () => {
  const at = '2026-12-16T10:00:00.000Z', s = props => JSON.parse(normalise(req(), { event: 'search_results', props: { market: 'GB', trigger: 'search', ...props } }, at).props);
  assert.equal(s({ total: 0, location_kind: 'point', q: 'ME15 6AB' }).q, 'me15');
  assert.equal(s({ total: 0, location_kind: 'region', q: 'Kent' }).q, 'kent');
  assert.equal(s({ total: 3, location_kind: 'unresolved', q: 'Maidstone' }).q, 'maidstone');
  const typedName = s({ total: 0, location_kind: 'unresolved', q: 'John Smith' });
  assert.equal(typedName.q, undefined); assert.equal(typedName.q_unrecognised, true);
  assert.equal(s({ total: 0, location_kind: 'unknown', q: 'Jane Doe' }).q, undefined);
  assert.equal(s({ total: 0, location_kind: 'error', q: 'Jane Doe' }).q, undefined);
  const utm = JSON.parse(normalise(req(), { event: 'page_view', props: { utm_source: 'sms', utm_campaign: '07700900123' } }, at).props);
  assert.equal(utm.utm_campaign, undefined, 'no phone-number-like campaign values');
  assert.equal(sourceOf('', { utm_source: 'chatgpt.com' }), 'ai', 'ChatGPT tags its links');
});

test('the statistics page: 401 signed out, 403 for a signed-in customer, 200 for an administrator; never cached or indexed', async t => {
  const e = env(t), db = e.V3_CUSTOMER_DB, now = new Date().toISOString();
  const signIn = async email => { const token = await issueChallenge(db, { email, next: '/account.html', now }); const res = await worker.fetch(new Request('https://findpitches.com/api/v3/session/verify?token=' + token, { redirect: 'manual', headers: { 'user-agent': DESKTOP } }), e); return res.headers.getSetCookie().find(c => c.startsWith('__Host-fp_v3_session=')).split(';')[0]; };
  const get = (cookie, path = '/ops/analytics?days=7', method = 'GET') => worker.fetch(new Request('https://findpitches.com' + path, { method, headers: { 'user-agent': DESKTOP, ...(cookie ? { cookie } : {}) } }), e);
  const anon = await get(); assert.equal(anon.status, 401); assert.ok(!(await anon.text()).includes('Totals by visitor country'));
  const customer = await get(await signIn('trader@shop.test')); assert.equal(customer.status, 403); assert.ok(!(await customer.text()).includes('Totals by visitor country'));
  const admin = await get(await signIn('owner@findpitches.test'));
  assert.equal(admin.status, 200); const html = await admin.text();
  assert.match(html, /Totals by visitor country/); assert.match(html, /visits are not unique visitors/); assert.match(html, /does not track anyone/);
  assert.equal(admin.headers.get('cache-control'), 'private, no-store'); assert.match(admin.headers.get('x-robots-tag'), /noindex/);
  const bearer = await worker.fetch(new Request('https://findpitches.com/ops/analytics', { headers: { authorization: 'Bearer ' + 'x'.repeat(40), 'user-agent': DESKTOP } }), e);
  assert.equal(bearer.status, 401, 'an operator-style token is not a way in');
  assert.equal((await get(null, '/ops/analytics', 'POST')).status, 401);
  assert.equal((await get(null, '/ops/analytics/', 'GET')).status === 200, false);
});

test('opting out (?fp_analytics=off) stops the browser sending anything, on later pages and visits too, until ?fp_analytics=on', async () => {
  const src = fs.readFileSync(new URL('../../web/findpitches-v3-web/public/assets/js/v3-api.js', import.meta.url), 'utf8');
  const storage = new Map(), beacons = [];
  const load = search => {
    const window = { FP: { i18n: { tr: s => s, html: s => s, current: 'en' } } };
    const context = vm.createContext({ window, document: { cookie: '', getElementById: () => null }, location: { search, pathname: '/finder.html' }, URLSearchParams, Blob, JSON, Promise, console,
      localStorage: { getItem: k => storage.has(k) ? storage.get(k) : null, setItem: (k, v) => storage.set(k, String(v)), removeItem: k => storage.delete(k) },
      navigator: { sendBeacon: (url, blob) => { beacons.push(url); return true; } }, fetch: async () => { throw new Error('no network'); } });
    vm.runInContext(src, context);
    return window.FP.v3Api.analytics;
  };
  load('').track('page_view', {}); assert.equal(beacons.length, 1);
  load('?fp_analytics=off').track('page_view', {}); assert.equal(beacons.length, 1, 'not sent on the opt-out page');
  load('').track('search_results', { total: 0 }); assert.equal(beacons.length, 1, 'a later page, no parameter: still off');
  load('?utm_source=x').track('upgrade_viewed', {}); assert.equal(beacons.length, 1, 'a later visit: still off');
  assert.equal(storage.get('fp:pref:analytics'), '"off"');
  load('?fp_analytics=on').track('page_view', {}); assert.equal(beacons.length, 2, 'back on');
  assert.equal(storage.has('fp:pref:analytics'), false);
  load('').track('made_up_event', {}); assert.equal(beacons.length, 2, 'unknown events are never sent');
});
