// Automatic publication with quality controls (17 November 2026): genuine opportunities publish without
// review; demonstrably invalid ones are refused; genuinely ambiguous ones are held and re-assessed; source
// checks and pipelines cannot get round any of it, and audited decisions stand.
import test from 'node:test';
import assert from 'node:assert/strict';
import { openCatalogue } from '../../operations/findpitches-catalogue/local.mjs';
import { assess } from '../../platform/findpitches-catalogue/assess.mjs';
import { wrongCountry } from '../../platform/findpitches-catalogue/page-country.mjs';
import { upsertListing, applyCheck, setReview } from '../../platform/findpitches-catalogue/store.mjs';
import { checkSource, runChecks } from '../../platform/findpitches-catalogue/freshness.mjs';
import catalogue from '../../platform/findpitches-catalogue/worker.mjs';

const NOW = '2026-11-17T12:00:00.000Z';
const L = (title, url, extra = {}) => ({ title, source_url: url, application_url: url, country: 'US', origin: 'producer', ...extra });
const verdict = (...a) => { const r = assess(L(...a), NOW); return r.verdict + (r.reason ? ':' + r.reason : ''); };

test('genuine routes publish on their own; ordinary consumer shows are not mistaken for trade fairs', () => {
  assert.equal(verdict('Riverside Farmers Market Vendor Application', 'https://riversidefarmersmarket.example.org/apply'), 'publish');
  assert.equal(verdict('Outdoor Market Trader Application Form', 'https://www.townmarkets.example.com/trader-application/', { country: 'GB', origin: 'v3' }), 'publish', 'a UK route with no place given is not held for that');
  // The launch audit kept these as genuine.
  assert.equal(verdict('The Wellness Conference 2027', 'https://www.eventeny.com/events/vendor/?id=1'), 'publish');
  assert.equal(verdict('Two Story Annual Book Fair - 2nd Edition', 'https://www.eventeny.com/events/vendor/?id=2'), 'publish');
  assert.equal(verdict('World Ag Expo', 'https://www.worldagexpo.com/exhibitors-3/'), 'publish');
  assert.equal(verdict('2026 Vendor Application – The Mum Festival', 'https://mumfestival.example.com/2026/04/29/2026-vendor-application/'), 'publish', 'a current dated page is not an old article');
});

test('demonstrably invalid records are refused: discussion posts, directories, guides, B2B trade fairs, old articles', () => {
  assert.equal(verdict('Pop Up Vendor Events | applications open', 'https://www.facebook.com/groups/123/posts/456/'), 'reject:discussion_or_search_page');
  assert.equal(verdict('Flea Market Vendor Application', 'https://www.instagram.com/popular/flea-market-vendor-application/'), 'reject:discussion_or_search_page');
  assert.equal(verdict('Save the dates', 'https://www.threads.com/@maker/post/abc'), 'reject:discussion_or_search_page');
  assert.equal(verdict('State Fair 2027 | Vendor Applications', 'https://vendorsmap.com/events/1'), 'reject:directory_or_guide');
  assert.equal(verdict('Community Event Food Vendor Application free printable template', 'https://www.pdffiller.com/1-x'), 'reject:directory_or_guide');
  assert.equal(verdict('Weekend Markets in London: A Guide to Trading and Booking a Stall', 'https://blog.example.com/x', { country: 'GB' }), 'reject:not_an_application_route');
  assert.equal(verdict('Farmer’s Market Vendor Application Meeting', 'https://visit.example.com/events/meeting'), 'reject:not_an_application_route');
  assert.equal(verdict('We are no longer accepting vendor applications for the 2026 Pride Fest', 'https://form.jotform.com/1'), 'reject:not_an_application_route');
  assert.equal(verdict('Register a food business', 'https://www.council.example.gov.uk/food', { country: 'GB' }), 'reject:not_an_application_route');
  assert.equal(verdict('Electronic and Biomedical Engineering Expo', 'https://ebme.example.com/pre-registration', { country: 'GB' }), 'reject:industry_trade_event');
  assert.equal(verdict('World of Concrete', 'https://www.worldofconcrete.com/exhibit/'), 'reject:industry_trade_event');
  assert.equal(verdict('East Lansing Farmers Market vendor application deadline is Friday', 'https://news.example.com/2022/04/08/east-lansing-farmers-market/'), 'reject:old_article');
});

test('genuinely ambiguous records are held, not refused', () => {
  assert.equal(verdict('Vendor applications are open! - Westside Market', 'https://www.facebook.com/WestsideMarket/posts/vendor-applications'), 'hold:social_post');
  assert.equal(verdict('Apply to be a Tradeshow Exhibitor', 'https://exhibition.example.com/tradeshow-application/'), 'hold:trade_show');
  assert.equal(verdict('Exhibitor Application – Horse Expo', 'https://horseexpo.ca/exhibitor-application/', { country: 'IE' }), 'hold:country_mismatch');
  assert.equal(verdict('Christmas Market Stall Application', 'https://harpenden.example.co.uk/christmas', { country: 'HK' }), 'hold:country_mismatch');
  assert.equal(verdict('Winter Market Vendor Application', 'https://example-market.org/form', { country: 'IE', origin: 'v3' }), 'hold:country_unconfirmed');
  assert.equal(verdict('Winter Market Vendor Application', 'https://example-market.org/form', { country: 'IE', origin: 'producer' }), 'publish', 'the Pi sets country from its own geography evidence');
  assert.equal(verdict('Kauneonga Lake Farm & Makers Market 2025', 'https://docs.google.com/forms/d/e/x/viewform'), 'hold:past_season');
});

test('a page placed in another country is caught before it is published; one clear mark of its own country is enough to keep it', () => {
  assert.equal(wrongCountry('GB', 'Holiday Night Market at the Gardens, 5100 Chicago Ave, Minneapolis, MN 55417'), 'US');
  assert.equal(wrongCountry('GB', 'Stall fees £45. The Square, Pershore WR10 1BB'), null);
  assert.equal(wrongCountry('GB', 'Apply below for a pitch.'), null, 'no marks at all is not evidence');
  assert.equal(wrongCountry('GB', 'Limavady BT49 0HA, Northern Ireland'), null);
  assert.equal(wrongCountry('NZ', 'Join us in Los Angeles, CA 90012, USA'), 'US');
});

const council = (extra = {}) => ({ country: 'GB', title: 'Market trader application', location: 'Leeds', application_state: 'ROLLING', source_url: 'https://www.leeds-markets.example.co.uk/apply', origin: 'v3', origin_ref: 'v3-1', source_checked_at: null, ...extra });
const page = (body, status = 200) => async url => Object.defineProperty(new Response('<html><body>' + body + '</body></html>', { status, headers: { 'content-type': 'text/html' } }), 'url', { value: String(url) });
const get = (db, id) => db.sqlite.prepare('SELECT * FROM listings WHERE id=?').get(id);

test('the source check publishes a never-checked import only if it is a genuine route in the right country, and cannot publish junk', async t => {
  const db = openCatalogue(); t.after(() => db.close());
  const { id: good } = await upsertListing(db, council(), NOW);
  const { id: post } = await upsertListing(db, council({ title: 'Leeds events group | vendor applications open', source_url: 'https://www.facebook.com/groups/999/posts/1/', origin_ref: 'v3-2' }), NOW);
  const { id: misfiled } = await upsertListing(db, council({ title: 'Holiday Night Market Vendor Application', location: null, source_url: 'https://gardens.example.com/holiday-market', origin_ref: 'v3-3' }), NOW);
  for (const id of [good, post, misfiled]) assert.equal(get(db, id).status_reason, 'never_checked');
  const bodies = { [good]: 'Market trader application. Kirkgate, Leeds LS2 7HY. Pitch £20.', [post]: 'Group post', [misfiled]: 'Gardens, 5100 Chicago Ave, Minneapolis, MN 55417' };
  for (const id of [good, post, misfiled]) await applyCheck(db, get(db, id), await checkSource(get(db, id), { fetcher: page(bodies[id]) }), NOW);
  assert.equal(get(db, good).status, 'published', 'a genuine route publishes as soon as its page is seen working');
  assert.deepEqual([get(db, post).status, get(db, post).status_reason], ['suppressed', 'not_trader_route:discussion_or_search_page']);
  assert.deepEqual([get(db, misfiled).status, get(db, misfiled).status_reason], ['suppressed', 'wrong_country']);
  // Reversible: it stays in the check queue, and once the page is corrected the next check publishes it.
  db.sqlite.prepare("UPDATE listings SET next_check_at='2000-01-01T00:00:00.000Z' WHERE id=?").run(misfiled);
  await runChecks(db, { now: NOW, limit: 5, fetcher: page('Leeds Corn Exchange, LS1 7BR') });
  assert.equal(get(db, misfiled).status, 'published');
  // A public listing is never re-judged on page text (audited listings stay as they are).
  await applyCheck(db, get(db, good), await checkSource(get(db, good), { fetcher: page('Sister market in Austin, TX 78701') }), NOW);
  assert.equal(get(db, good).status, 'published');
});

test('an Eventeny form in draft mode or sold out is withdrawn by the check and returns when it opens again', async t => {
  const db = openCatalogue(); t.after(() => db.close());
  const { id } = await upsertListing(db, { country: 'US', title: 'Holiday Market 2026', event_start: '2026-12-05', application_state: 'OPEN_NOW', source_url: 'https://www.eventeny.com/events/vendor/?id=1', origin: 'producer', origin_ref: 'fdx1_e', source_checked_at: NOW }, NOW);
  assert.equal(get(db, id).status, 'published');
  for (const [body, status] of [['Application is in draft mode by event organizer', 'suppressed'], ['Start Application', 'published'], ['All available price options are sold out', 'suppressed'], ['Application deadline has passed', 'suppressed'], ['Start Application', 'published']]) {
    await applyCheck(db, get(db, id), await checkSource(get(db, id), { fetcher: page(body) }), NOW);
    assert.equal(get(db, id).status, status, body);
  }
});

test('pipelines publish genuine discoveries at once and cannot publish junk; audited exclusions and approvals stand', async t => {
  const db = openCatalogue(), kv = new Map(); t.after(() => db.close());
  const TOKEN = 'ingest-token-fixture-0123456789', OP = 'operator-token-fixture-0123456789';
  const env = { CATALOGUE_DB: db, CATALOGUE_KV: { put: async (k, v) => { kv.set(k, v); }, get: async k => kv.get(k) ?? null }, CATALOGUE_INGEST_TOKEN: TOKEN, CATALOGUE_OPERATOR_TOKEN: OP };
  const rec = (n, extra) => ({ schema_version: 'findpitches-discovery-export-v1', opportunity_id: 'fdx1_' + String(n).padStart(20, '0'), channel: 'current', lifecycle_event: 'UNCHANGED', export_readiness: 'READY', country_code: 'GB', location: 'York', application_state: 'OPEN_NOW', event_start: '2027-05-01', last_checked: NOW, ...extra });
  const post = async (records, token = TOKEN) => (await catalogue.fetch(new Request('https://c.internal/imports', { method: 'POST', headers: { authorization: 'Bearer ' + token }, body: JSON.stringify({ records }) }), env)).json();
  const review = body => catalogue.fetch(new Request('https://c.internal/review', { method: 'POST', headers: { authorization: 'Bearer ' + OP }, body: JSON.stringify(body) }), env);
  const r = await post([rec(1, { event_name: 'York Makers Market', source_url: 'https://yorkmakers.example.co.uk/stalls' }), rec(2, { event_name: 'Biomedical Engineering Expo', source_url: 'https://ebme.example.co.uk/stands' })]);
  assert.equal(r.new_listings, 2);
  const rows = Object.fromEntries(db.sqlite.prepare('SELECT title,status,status_reason,id FROM listings').all().map(x => [x.title, x]));
  assert.equal(rows['York Makers Market'].status, 'published', 'no human step between discovery and publication');
  assert.deepEqual([rows['Biomedical Engineering Expo'].status, rows['Biomedical Engineering Expo'].status_reason], ['suppressed', 'not_trader_route:industry_trade_event']);
  // An audited exclusion stays excluded whatever the pipeline or a check says.
  assert.equal((await review({ id: rows['York Makers Market'].id, review: 'rejected', policy: { action: 'EXCLUDE-PERMANENT', evidence_ref: 'audit' } })).status, 200);
  await post([rec(1, { event_name: 'York Makers Market', source_url: 'https://yorkmakers.example.co.uk/stalls', last_checked: '2026-11-19T12:00:00.000Z' })]);
  await applyCheck(db, get(db, rows['York Makers Market'].id), { result: 'ok' }, NOW);
  assert.equal(get(db, rows['York Makers Market'].id).status_reason, 'operator_rejected');
  // An operator approval stands over the automatic judgement.
  assert.equal((await setReview(db, rows['Biomedical Engineering Expo'].id, 'approved', NOW)).status, 'published');
  // A repeat delivery writes nothing.
  const before = db.sqlite.prepare('SELECT COUNT(*) AS n FROM listing_events').get().n;
  await post([rec(2, { event_name: 'Biomedical Engineering Expo', source_url: 'https://ebme.example.co.uk/stands' })]);
  assert.equal(db.sqlite.prepare('SELECT COUNT(*) AS n FROM listing_events').get().n, before);
});

test('newly published listings are checked first, so a closed form found by discovery is caught within a day', async t => {
  const db = openCatalogue(); t.after(() => db.close());
  // 30 older public listings on other hosts, all due; one new listing published today.
  for (let i = 0; i < 30; i++) await upsertListing(db, council({ title: 'Older market ' + i, origin_ref: 'o' + i, source_url: `https://older${i}.example.co.uk/apply`, source_checked_at: '2026-08-01T00:00:00.000Z' }), '2026-08-01T00:00:00.000Z');
  db.sqlite.exec("UPDATE listings SET next_check_at='2000-01-01T00:00:00.000Z'");
  const { id } = await upsertListing(db, { country: 'US', title: 'Holiday Market 2026', event_start: '2026-12-05', application_state: 'OPEN_NOW', source_url: 'https://www.eventeny.com/events/vendor/?id=9', origin: 'producer', origin_ref: 'fdx1_n', source_checked_at: NOW }, NOW);
  db.sqlite.exec("UPDATE listings SET next_check_at='2000-01-01T00:00:00.000Z'");
  const seen = [];
  await runChecks(db, { now: NOW, limit: 5, fetcher: async url => { seen.push(String(url)); return page('Application is in draft mode by event organizer')(url); } });
  assert.ok(seen[0].includes('eventeny'), 'the new listing is checked in the first batch');
  assert.equal(get(db, id).status_reason, 'source_says_closed');
});
