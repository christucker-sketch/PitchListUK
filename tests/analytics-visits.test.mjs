// Visits without an identifier (16 Dec 2026): a page view that did not come from another pitchlist.uk page starts a
// visit. Direct visits (no referrer) were recorded as coming from pitchlist.uk itself, because the beacon's own Referer
// header was used when the page sent an empty referrer; the page's referrer is now taken as sent.
import assert from 'node:assert/strict';
import test from 'node:test';
import { normaliseAnalyticsEvent, summariseAnalytics, isEntry } from '../functions/_lib/analytics.mjs';

const ctx = (headerReferrer = 'https://pitchlist.uk/food-truck-pitches') => ({ env: {}, request: new Request('https://pitchlist.uk/api/analytics/event', { method: 'POST', headers: { referer: headerReferrer } }) });

test('a direct visit keeps its empty referrer instead of the beacon page', async () => {
  const direct = await normaliseAnalyticsEvent(ctx(), { event: 'page_view', path: '/food-truck-pitches', referrer: '' });
  assert.equal(direct.referrer_host, ''); assert.equal(direct.entry, true);
  const google = await normaliseAnalyticsEvent(ctx(), { event: 'page_view', path: '/', referrer: 'https://www.google.com/' });
  assert.equal(google.referrer_host, 'google.com'); assert.equal(google.entry, true);
  const internal = await normaliseAnalyticsEvent(ctx(), { event: 'page_view', path: '/buy', referrer: 'https://pitchlist.uk/find-pitches' });
  assert.equal(internal.entry, false);
  const oldScript = await normaliseAnalyticsEvent(ctx('https://pitchlist.uk/'), { event: 'page_view', path: '/' });
  assert.equal(oldScript.referrer_host, 'pitchlist.uk', 'without the field, the header is still used');
  const stripe = await normaliseAnalyticsEvent(ctx(), { event: 'page_view', path: '/database', referrer: 'https://checkout.stripe.com/' });
  assert.equal(stripe.entry, false, 'returning from checkout continues the visit');
  const click = await normaliseAnalyticsEvent(ctx(), { event: 'checkout_start', referrer: '' });
  assert.equal('entry' in click, false, 'only page views can start a visit');
  assert.equal('visitor' in direct, false); assert.ok(!JSON.stringify(direct).includes('192.0.2'));
});

test('visits are counted from new events, from 26 Nov-16 Dec events, and never from visitor-code events', () => {
  const pv = (o) => ({ event: 'page_view', ts: '2026-12-10T10:00:00Z', day: '2026-12-10', path: '/', ...o });
  const events = [
    pv({ entry: true, referrer_host: 'google.com', path: '/food-truck-pitches' }),
    pv({ entry: false, referrer_host: 'pitchlist.uk' }),
    pv({ properties: { first_landing_path: '/' } }),                                         // 26 Nov-16 Dec, no referrer: direct
    pv({ properties: { first_referrer: 'https://www.google.com/' }, path: '/food-truck-pitches' }),
    pv({ properties: { first_referrer: 'https://pitchlist.uk/' } }),                          // internal
    pv({ visitor: 'abc', properties: { first_referrer: 'https://www.google.com/' } }),        // before 26 Nov: not a visit
    { event: 'checkout_start', ts: '2026-12-10T10:01:00Z', day: '2026-12-10' }
  ];
  assert.deepEqual(events.map(e => e.event === 'page_view' ? isEntry(e) : null), [true, false, true, true, false, false, null]);
  const s = summariseAnalytics(events);
  assert.equal(s.totals.visits, 3); assert.equal(s.totals.page_views, 6);
  assert.deepEqual(s.landing_pages, { '/food-truck-pitches': 2, '/': 1 });
  assert.deepEqual(s.visit_sources, { Google: 2, 'direct or unknown': 1 });
});
