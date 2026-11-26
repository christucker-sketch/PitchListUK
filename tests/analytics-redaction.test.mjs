import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { normaliseAnalyticsEvent, recordAnalyticsEvent, summariseAnalytics } from '../functions/_lib/analytics.mjs';
import { onRequestPost as analyticsPost } from '../functions/api/analytics/event.js';

const FIXTURES = {
  session: 'fixture-session-value',
  access: 'fixture-access-value',
  token: 'fixture-token-value',
  checkout: 'fixture-checkout-value',
  gclid: 'gclid-fixture',
  fbclid: 'fbclid-fixture'
};
const BROWSER_SESSION_A = `as_${'a'.repeat(32)}`;
const BROWSER_SESSION_B = `as_${'b'.repeat(32)}`;
const LEGACY_SESSION = 'c'.repeat(24);

function contextFor(input = {}, options = {}) {
  const writes = [];
  const request = new Request(options.requestUrl || 'https://pitchlist.uk/api/analytics/event', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      referer: options.headerReferrer || '',
      'user-agent': 'analytics-redaction-test',
      'cf-connecting-ip': '192.0.2.10'
    },
    body: JSON.stringify(input)
  });
  const env = {
    PITCHLIST_ANALYTICS_KV: {
      async put(key, value, metadata) {
        writes.push({ key, value, metadata });
      }
    }
  };
  if (!options.noSalt) env.PITCHLIST_ANALYTICS_SALT = 'test-only-salt';
  Object.assign(env, options.env || {});
  return { context: { request, env }, writes };
}

function assertNoCredentials(value) {
  const serialised = typeof value === 'string' ? value : JSON.stringify(value);
  for (const fixture of Object.values(FIXTURES)) assert.equal(serialised.includes(fixture), false);
  assert.doesNotMatch(serialised, /"(?:session_id|access_token|checkout_session_id)"\s*:/i);
}

function memoryStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
    clear: () => values.clear()
  };
}

function deterministicCrypto(byte) {
  return {
    getRandomValues(array) {
      array.fill(byte);
      return array;
    }
  };
}

async function runAnalyticsClient(options = {}) {
  const source = fs.readFileSync(new URL('../src/analytics.js', import.meta.url), 'utf8');
  const beacons = [];
  const sessionStorage = options.sessionStorage || memoryStorage();
  const localStorage = options.localStorage || memoryStorage();
  const location = options.location || {
    href: `https://pitchlist.uk/find-pitches?utm_source=newsletter&utm_medium=email&gclid=${FIXTURES.gclid}&session_id=${FIXTURES.session}&access_token=${FIXTURES.access}`,
    pathname: '/find-pitches',
    search: `?utm_source=newsletter&utm_medium=email&gclid=${FIXTURES.gclid}&session_id=${FIXTURES.session}&access_token=${FIXTURES.access}`,
    origin: 'https://pitchlist.uk'
  };
  const document = {
    title: 'Find pitches',
    referrer: options.referrer ?? `https://referrer.test/source?token=${FIXTURES.token}`,
    addEventListener() {}
  };
  const window = { location, sessionStorage, localStorage };
  if (options.crypto !== null) window.crypto = options.crypto || deterministicCrypto(0xaa);
  const sandbox = {
    window,
    document,
    sessionStorage,
    localStorage,
    navigator: { sendBeacon: (url, blob) => { beacons.push({ url, blob }); return true; } },
    Blob,
    URL,
    URLSearchParams,
    console
  };
  vm.runInNewContext(source, sandbox);
  return { window, beacons, sessionStorage, localStorage };
}

async function beaconBody(beacon) {
  return JSON.parse(await beacon.blob.text());
}

test('normal and legacy campaign attribution are preserved without arbitrary query data', async () => {
  const { context } = contextFor();
  const event = await normaliseAnalyticsEvent(context, {
    event: 'page_view',
    url: 'https://pitchlist.uk/find-pitches?utm_source=newsletter&utm_medium=email&utm_campaign=summer&utm_term=food&utm_content=hero&gclid=gclid-fixture&fbclid=fbclid-fixture&ignored=nope'
  });
  assert.equal(event.path, '/find-pitches');
  assert.deepEqual(event.campaign, {
    source: 'newsletter', medium: 'email', campaign: 'summer', content: 'hero', term: 'food',
    fbclid: true, gclid: true
  });
  assert.equal(JSON.stringify(event).includes('ignored'), false);

  const legacy = await normaliseAnalyticsEvent(context, {
    path: '/database',
    source: 'legacy-source',
    medium: 'legacy-medium',
    campaign: 'legacy-campaign',
    term: 'legacy-term',
    content: 'legacy-content',
    unknown: 'not-attribution'
  });
  assert.deepEqual(legacy.campaign, {
    source: 'legacy-source', medium: 'legacy-medium', campaign: 'legacy-campaign',
    content: 'legacy-content', term: 'legacy-term', fbclid: false, gclid: false
  });
  assert.equal(JSON.stringify(legacy).includes('not-attribution'), false);
});

test('duplicate, mixed-case and encoded sensitive parameters are removed', async () => {
  const { context } = contextFor();
  const event = await normaliseAnalyticsEvent(context, {
    event: 'page_view',
    url: `https://pitchlist.uk/find-pitches?session_id=${FIXTURES.session}&SESSION_ID=duplicate&access_token=${FIXTURES.access}&ToKeN=${FIXTURES.token}&%2573ession_id=encoded&utm_source=first&utm_source=second`,
    session_id: FIXTURES.session,
    session: FIXTURES.session,
    token: FIXTURES.token
  });
  assert.equal(event.path, '/find-pitches');
  assert.equal(event.campaign.source, 'first');
  assert.equal(Object.hasOwn(event, 'session_id'), false);
  assert.equal(Object.hasOwn(event, 'analytics_session_id'), false);
  assertNoCredentials(event);
});

test('percent-encoded sensitive values and non-scalar attribution are rejected', async () => {
  const { context } = contextFor();
  const event = await normaliseAnalyticsEvent(context, {
    path: '/find-pitches',
    utm_campaign: '%2573ession_id%253Dfixture-session-value',
    source: { nested: 'not-scalar' },
    properties: { note: '%2561ccess_token%253Dfixture-access-value', safe: 'kept' }
  });
  assert.equal(event.campaign.campaign, '');
  assert.equal(event.campaign.source, '');
  assert.deepEqual(event.properties, { safe: 'kept' });
  assertNoCredentials(event);
});

test('malformed URLs fail safely without retaining fragments', async () => {
  const { context } = contextFor();
  const event = await normaliseAnalyticsEvent(context, {
    url: `/find-pitches%ZZ?session_id=${FIXTURES.session}`,
    referrer: `https://example.test/source%ZZ?access_token=${FIXTURES.access}`
  });
  assert.equal(event.path, '/');
  assert.equal(event.referrer, '');
  assert.equal(event.referrer_host, '');
  assertNoCredentials(event);
});

test('nested properties, query fields, URLs and referrers are recursively sanitised', async () => {
  const { context } = contextFor();
  const event = await normaliseAnalyticsEvent(context, {
    path: '/safe',
    referrer: `https://referrer.test/start?session_id=${FIXTURES.session}`,
    properties: {
      query: `session_id=${FIXTURES.session}`,
      nested: {
        ACCESS_TOKEN: FIXTURES.access,
        '%2574oken': FIXTURES.token,
        api_token: FIXTURES.token,
        checkout: FIXTURES.checkout,
        stripe_session: FIXTURES.session,
        safe: 'kept',
        url: `https://example.test/path?checkout_session_id=${FIXTURES.checkout}`,
        referrer: `https://origin.test/from?token=${FIXTURES.token}`
      }
    }
  });
  assert.equal(event.referrer, 'https://referrer.test/start');
  assert.deepEqual(event.properties, {
    nested: { safe: 'kept', url: '/path', referrer: 'https://origin.test/from' }
  });
  assertNoCredentials(event);
});

test('forged direct POST is sanitised before KV storage and emits no sensitive logs', async () => {
  const { context, writes } = contextFor({
    event: `page_view?token=${FIXTURES.token}`,
    url: `https://pitchlist.uk/find-pitches?access_token=${FIXTURES.access}&utm_medium=direct&gclid=${FIXTURES.gclid}&fbclid=${FIXTURES.fbclid}`,
    referrer: `https://forged.test/path?session_id=${FIXTURES.session}`,
    session_id: FIXTURES.session,
    analytics_session_id: `as_${FIXTURES.checkout.padEnd(32, 'x').slice(0, 32)}`,
    properties: {
      checkout_session_id: FIXTURES.checkout,
      nested: {
        token: FIXTURES.token,
        copied_browser_id: BROWSER_SESSION_A,
        copied_legacy_id: LEGACY_SESSION,
        gclid: FIXTURES.gclid,
        fbclid: [FIXTURES.fbclid],
        result: 'safe'
      }
    }
  });
  const original = { log: console.log, warn: console.warn, error: console.error };
  const logged = [];
  console.log = (...args) => logged.push(args);
  console.warn = (...args) => logged.push(args);
  console.error = (...args) => logged.push(args);
  try {
    const response = await analyticsPost(context);
    assert.equal(response.status, 200);
  } finally {
    Object.assign(console, original);
  }
  assert.equal(writes.length, 1);
  assert.equal(logged.length, 0);
  assertNoCredentials(writes[0].value);
  const stored = JSON.parse(writes[0].value);
  assert.equal(stored.event, 'event');
  assert.equal(stored.path, '/find-pitches');
  assert.equal(stored.campaign.medium, 'direct');
  assert.equal(stored.campaign.gclid, true);
  assert.equal(stored.campaign.fbclid, true);
  assert.deepEqual(stored.properties, { nested: { gclid: true, result: 'safe' } });
  assert.equal(Object.hasOwn(stored, 'analytics_session_id'), false);
});

test('server stores click attribution as presence booleans and rejects objects and arrays', async () => {
  const scalar = await normaliseAnalyticsEvent(contextFor().context, {
    path: '/safe',
    gclid: FIXTURES.gclid,
    fbclid: 42
  });
  assert.equal(scalar.campaign.gclid, true);
  assert.equal(scalar.campaign.fbclid, true);
  assertNoCredentials(scalar);

  const forged = await normaliseAnalyticsEvent(contextFor().context, {
    path: '/safe',
    gclid: { value: FIXTURES.gclid },
    fbclid: [FIXTURES.fbclid]
  });
  assert.equal(forged.campaign.gclid, false);
  assert.equal(forged.campaign.fbclid, false);
  assertNoCredentials(forged);

  const legacyBooleans = await normaliseAnalyticsEvent(contextFor().context, {
    path: '/safe',
    gclid: true,
    fbclid: false
  });
  assert.equal(legacyBooleans.campaign.gclid, true);
  assert.equal(legacyBooleans.campaign.fbclid, false);
});

test('missing analytics salt omits session correlation entirely', async () => {
  const { context, writes } = contextFor({}, { noSalt: true });
  const result = await recordAnalyticsEvent(context, { path: '/safe', analytics_session_id: BROWSER_SESSION_A });
  assert.equal(result.stored, true);
  const stored = JSON.parse(writes[0].value);
  assert.equal(Object.hasOwn(stored, 'analytics_session_id'), false);
  assert.equal(writes[0].value.includes(BROWSER_SESSION_A), false);
});

test('webhook secrets alone do not produce analytics session correlation', async () => {
  const { context, writes } = contextFor({}, {
    noSalt: true,
    env: { PITCHLIST_WEBHOOK_SECRET: 'webhook-only-test-secret' }
  });
  await recordAnalyticsEvent(context, { path: '/safe', analytics_session_id: BROWSER_SESSION_A });
  assert.equal(Object.hasOwn(JSON.parse(writes[0].value), 'analytics_session_id'), false);
});

test('Stripe webhook secret alone does not produce analytics session correlation', async () => {
  const { context, writes } = contextFor({}, {
    noSalt: true,
    env: { STRIPE_WEBHOOK_SECRET: 'stripe-webhook-only-test-secret' }
  });
  await recordAnalyticsEvent(context, { path: '/safe', analytics_session_id: BROWSER_SESSION_A });
  assert.equal(Object.hasOwn(JSON.parse(writes[0].value), 'analytics_session_id'), false);
});

test('blank or whitespace analytics salt omits session correlation', async () => {
  for (const salt of ['', '   \t  ']) {
    const { context, writes } = contextFor({}, { env: { PITCHLIST_ANALYTICS_SALT: salt } });
    await recordAnalyticsEvent(context, { path: '/safe', analytics_session_id: BROWSER_SESSION_A });
    assert.equal(Object.hasOwn(JSON.parse(writes[0].value), 'analytics_session_id'), false);
  }
});

test('generated analytics and database assets exactly match source', () => {
  assert.equal(
    fs.readFileSync(new URL('../public/analytics.js', import.meta.url), 'utf8'),
    fs.readFileSync(new URL('../src/analytics.js', import.meta.url), 'utf8')
  );
  assert.equal(
    fs.readFileSync(new URL('../public/database.js', import.meta.url), 'utf8'),
    fs.readFileSync(new URL('../src/database.js', import.meta.url), 'utf8')
  );
});

// Anonymous statistics (25 November 2026): no identifier is created, sent or stored,
// and nothing is kept in the browser. Older records (kept 45 days) still summarise.
test('the server stores no session identifier or visitor code, whatever the browser sends', async () => {
  const { context, writes } = contextFor();
  await recordAnalyticsEvent(context, { path: '/one', analytics_session_id: BROWSER_SESSION_A, session_id: LEGACY_SESSION });
  const raw = writes[0].value, stored = JSON.parse(raw);
  assert.equal(Object.hasOwn(stored, 'analytics_session_id'), false);
  assert.equal(Object.hasOwn(stored, 'visitor'), false);
  assert.equal(raw.includes(BROWSER_SESSION_A), false);
  assert.equal(raw.includes(LEGACY_SESSION), false);
  assert.equal(/\b\d{1,3}(\.\d{1,3}){3}\b/.test(raw), false, 'no IP address');
});

test('summaries count identifiers only in older stored records and report none for new ones', async () => {
  const fresh = await normaliseAnalyticsEvent(contextFor().context, { analytics_session_id: BROWSER_SESSION_A });
  const now = summariseAnalytics([fresh, { ...fresh, id: 'duplicate-event' }]);
  assert.equal(now.totals.sessions, null);
  assert.equal(now.totals.visitors, null);
  const older = summariseAnalytics([fresh, { session_id: LEGACY_SESSION, visitor: 'v'.repeat(24) }, { analytics_session_id: `aj_${'d'.repeat(64)}` }]);
  assert.equal(older.totals.sessions, 2);
  assert.equal(older.totals.visitors, 1);
});

test('the browser sends no identifier and stores nothing; campaign tags come from the page itself', async () => {
  const client = await runAnalyticsClient();
  assert.equal(client.beacons.length, 1);
  const body = await beaconBody(client.beacons[0]);
  assert.equal(body.path, '/find-pitches');
  assert.ok(!body.analytics_session_id && !body.session_id);
  assert.equal(body.utm_source, 'newsletter');
  assert.equal(body.utm_medium, 'email');
  assert.equal(body.gclid, true);
  assert.equal(client.sessionStorage.values.size, 0);
  assert.equal(client.localStorage.values.size, 0);
  assertNoCredentials(body);
});

test('nothing from an earlier page is remembered, and values stored by earlier versions are removed', async () => {
  const sessionStorage = memoryStorage({ pitchlist_analytics_session_v2: BROWSER_SESSION_A, pitchlist_first_touch_v1: JSON.stringify({ first_landing_path: '/old-landing' }) });
  const localStorage = memoryStorage({ pitchlist_attribution: JSON.stringify({ utm_source: 'old-campaign' }) });
  const location = { href: 'https://pitchlist.uk/pricing', pathname: '/pricing', search: '', origin: 'https://pitchlist.uk' };
  const client = await runAnalyticsClient({ sessionStorage, localStorage, location, referrer: '' });
  const raw = await client.beacons[0].blob.text();
  assert.equal(raw.includes('old-campaign') || raw.includes('/old-landing') || raw.includes(BROWSER_SESSION_A), false);
  assert.equal(sessionStorage.values.size, 0);
  assert.equal(localStorage.values.size, 0);
});

test('analytics still works when browser storage or Web Crypto is unavailable', async () => {
  const broken = { values: new Map(), getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); }, removeItem() { throw new Error('denied'); } };
  const client = await runAnalyticsClient({ sessionStorage: broken, localStorage: broken, crypto: null });
  assert.equal(client.beacons.length, 1);
  assert.ok(!(await beaconBody(client.beacons[0])).analytics_session_id);
});

test('the pitch finder sends no identifier, no href or raw query, and stores nothing', async () => {
  const fullSource = fs.readFileSync(new URL('../src/database.js', import.meta.url), 'utf8');
  const source = fullSource.slice(0, fullSource.indexOf('const esc ='));
  const requests = [];
  const sessionStorage = memoryStorage({ pitchlist_analytics_session_v2: BROWSER_SESSION_A });
  const localStorage = memoryStorage({ pitchlist_attribution: JSON.stringify({ source: 'legacy-source', campaign: 'legacy-campaign', token: FIXTURES.token }) });
  const location = {
    href: `https://pitchlist.uk/database?utm_medium=email&gclid=${FIXTURES.gclid}&session_id=${FIXTURES.session}&access_token=${FIXTURES.access}`,
    pathname: '/database',
    search: `?utm_medium=email&gclid=${FIXTURES.gclid}&session_id=${FIXTURES.session}&access_token=${FIXTURES.access}`,
    origin: 'https://pitchlist.uk'
  };
  const window = { location, sessionStorage, localStorage, crypto: deterministicCrypto(0xee) };
  const sandbox = { window, document: { title: 'Database', referrer: `https://referrer.test/from?token=${FIXTURES.token}`, getElementById: () => ({}) },
    fetch: async (url, options) => { requests.push({ url, options }); return { ok: true }; }, URL, URLSearchParams, console };
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox);
  vm.runInContext(`trackEvent('database_search', { query: 'session_id=${FIXTURES.session}', access_token: '${FIXTURES.access}', safe: 'kept' })`, sandbox);
  assert.equal(requests.length, 1);
  const body = JSON.parse(requests[0].options.body);
  assert.equal(body.path, '/database');
  assert.equal(Object.hasOwn(body, 'url') || Object.hasOwn(body, 'href'), false);
  assert.ok(!body.analytics_session_id);
  assert.equal(body.utm_medium, 'email');
  assert.equal(body.gclid, true);
  assert.equal(Object.hasOwn(body, 'utm_source') || Object.hasOwn(body, 'utm_campaign'), false, 'nothing from storage');
  assert.deepEqual(body.properties, { safe: 'kept' });
  assert.equal(sessionStorage.values.size, 0);
  assert.equal(localStorage.values.size, 0);
  assertNoCredentials(body);
});
