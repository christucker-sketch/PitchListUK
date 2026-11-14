// Catalogue rules, storage behaviour and freshness handling.
import test from 'node:test';
import assert from 'node:assert/strict';
import { openCatalogue } from '../../operations/findpitches-catalogue/local.mjs';
import { normalise, decide, nextCheck, canonicalUrl, publicUrl, addDays, eventKey } from '../../platform/findpitches-catalogue/model.mjs';
import { upsertListing, applyCheck, dueListings, refreshStatuses, prune, setReview } from '../../platform/findpitches-catalogue/store.mjs';
import { checkSource, runChecks } from '../../platform/findpitches-catalogue/freshness.mjs';
import { groupListings } from '../../platform/findpitches-catalogue/snapshot.mjs';
import { v3Entity, producerRecord, standingRoute } from '../../platform/findpitches-catalogue/importers.mjs';

const NOW = '2026-11-14T12:00:00.000Z';
const setup = t => { const db = openCatalogue(); t.after(() => db.close()); return db; };
const count = (db, sql = 'SELECT COUNT(*) AS n FROM listings') => db.sqlite.prepare(sql).get().n;
const get = (db, id) => { const r = db.sqlite.prepare('SELECT * FROM listings WHERE id=?').get(id); return { ...r, sells: JSON.parse(r.sells) }; };

const council = (extra = {}) => ({
  country: 'GB', title: 'Street trading consent application', organiser: 'Lichfield District Council', organiser_type: 'council',
  location: 'Lichfield', application_state: 'ROLLING', source_url: 'https://www.lichfielddc.gov.uk/street-trading', origin: 'mk1', origin_ref: 'OPP-1',
  source_checked_at: '2026-11-01T12:00:00.000Z', ...extra,
});
const festival = (extra = {}) => ({
  country: 'GB', title: 'Harbour Food Festival 2027 trader application', organiser: 'Harbour Events', location: 'Quay, Bristol',
  event_start: '2027-06-12', event_end: '2027-06-13', application_deadline: '2027-03-01', application_state: 'OPEN_NOW',
  source_url: 'https://harbourfood.co.uk/traders', application_url: 'https://harbourfood.co.uk/traders/apply', origin: 'producer', origin_ref: 'fdx1_aaaa',
  source_checked_at: '2026-11-10T08:00:00.000Z', ...extra,
});
const page = (status, body = '<html><body><h1>Traders</h1><p>Apply for a pitch.</p></body></html>', url) =>
  async requested => Object.defineProperty(new Response(body, { status, headers: { 'content-type': 'text/html' } }), 'url', { value: url ?? requested });

test('URLs: identity ignores www, fragments, tracking and trailing slashes; private targets are refused', () => {
  assert.equal(canonicalUrl('https://www.Example.co.uk/apply/?utm_source=x&id=5#top'), canonicalUrl('http://example.co.uk/apply?id=5'));
  assert.notEqual(canonicalUrl('https://www.eventeny.com/events/vendor/?id=1'), canonicalUrl('https://www.eventeny.com/events/vendor/?id=2'));
  for (const bad of ['http://localhost/x', 'https://10.0.0.1/x', 'https://[::1]/x', 'ftp://example.co.uk', 'https://user:pw@example.co.uk', 'javascript:alert(1)', 'https://intranet/x', '', null]) assert.equal(publicUrl(bad), null, String(bad));
});

test('an undated council route is a first-class, publishable listing', () => {
  const { listing } = normalise(council());
  assert.equal(listing.kind, 'evergreen');
  assert.deepEqual(decide(listing, NOW), { publish: true, reason: null });
  // No organiser, no location, no dates: still a usable route.
  const bare = normalise({ country: 'GB', title: 'Outdoor Market Trader Application Form', application_state: 'ROLLING', source_url: 'https://www.nottinghammarkets.com/contact-us/outdoor-market-trader-application-form/', source_checked_at: NOW }).listing;
  assert.equal(decide(bare, NOW).publish, true);
});

test('suppression rules are plain and each gives one reason', () => {
  const l = extra => ({ ...normalise(festival()).listing, ...extra });
  assert.equal(decide(l({ event_start: '2026-10-01', event_end: '2026-10-02' }), NOW).reason, 'event_ended');
  assert.equal(decide(l({ application_deadline: '2026-11-13' }), NOW).reason, 'deadline_passed');
  assert.equal(decide(l({ application_deadline: '2026-11-14' }), NOW).publish, true, 'deadline day itself is still open');
  assert.equal(decide(l({ application_state: 'CLOSED_CURRENT_CYCLE' }), NOW).reason, 'not_open_to_traders');
  assert.equal(decide(l({ application_state: 'UNKNOWN' }), NOW).reason, 'not_open_to_traders');
  assert.equal(decide(l({ application_state: 'UNKNOWN', review: 'approved' }), NOW).publish, true, 'operator approval overrides an unknown state');
  assert.equal(decide(l({ review: 'rejected' }), NOW).reason, 'operator_rejected');
  assert.equal(decide(l({ source_checked_at: null }), NOW).reason, 'never_checked');
  assert.equal(decide(l({ source_checked_at: addDays(NOW, -61) }), NOW).reason, 'stale_unchecked');
  assert.equal(decide({ ...normalise(council()).listing, source_checked_at: addDays(NOW, -119) }, NOW).publish, true, 'evergreen routes tolerate 120 days');
  assert.equal(decide(l({ last_check_result: 'gone', check_failures: 1 }), NOW).publish, true, 'one 404 is not enough');
  assert.equal(decide(l({ last_check_result: 'gone', check_failures: 2 }), NOW).reason, 'source_gone');
  assert.equal(decide(l({ last_check_result: 'closed_signal' }), NOW).reason, 'source_says_closed');
  assert.equal(normalise({ ...festival(), country: 'ZZ' }).rejected, 'unsupported_country');
  assert.equal(normalise({ ...festival(), source_url: null, application_url: null }).rejected, 'missing_route');
  assert.equal(normalise({ ...council(), source_url: 'https://www.reddit.com/r/smallbusinessuk/comments/abc/market_stalls/' }).rejected, 'discussion_site_is_not_a_route');
  assert.equal(normalise({ ...council(), source_url: 'https://www.facebook.com/somemarket', application_url: 'https://somemarket.co.uk/apply' }).rejected, undefined);
});

test('re-delivering an unchanged record writes nothing; a fresher check updates one row in place', async t => {
  const db = setup(t);
  const first = await upsertListing(db, festival(), NOW);
  assert.equal(first.outcome, 'inserted'); assert.equal(first.published, true);
  const before = get(db, first.id);
  // Same content, check time moved by an hour: nothing to record.
  assert.equal((await upsertListing(db, festival({ source_checked_at: '2026-11-10T09:00:00.000Z' }), addDays(NOW, 1))).outcome, 'unchanged');
  assert.deepEqual(get(db, first.id), before);
  // A day later the producer saw it again: one in-place update, no new rows.
  assert.equal((await upsertListing(db, festival({ source_checked_at: '2026-11-11T09:00:00.000Z' }), addDays(NOW, 1))).outcome, 'refreshed');
  assert.equal(get(db, first.id).source_checked_at, '2026-11-11T09:00:00.000Z');
  assert.equal(get(db, first.id).last_changed_at, before.last_changed_at);
  // Thirty daily re-deliveries later there is still exactly one row and no event log growth.
  for (let d = 2; d < 32; d++) await upsertListing(db, festival({ source_checked_at: addDays('2026-11-10T08:00:00.000Z', d) }), addDays(NOW, d));
  assert.equal(count(db), 1); assert.equal(count(db, 'SELECT COUNT(*) AS n FROM listing_events'), 0);
  // An older delivery never overwrites newer knowledge.
  assert.equal((await upsertListing(db, festival({ title: 'Old title', source_checked_at: '2026-10-01T00:00:00.000Z' }), addDays(NOW, 40))).outcome, 'older_ignored');
});

test('real changes update the same row and are logged once', async t => {
  const db = setup(t), { id } = await upsertListing(db, festival(), NOW);
  const changed = await upsertListing(db, festival({ application_deadline: '2027-04-01', source_checked_at: '2026-11-12T08:00:00.000Z' }), addDays(NOW, 2));
  assert.equal(changed.outcome, 'changed'); assert.equal(changed.id, id);
  assert.equal(get(db, id).application_deadline, '2027-04-01');
  const closed = await upsertListing(db, festival({ application_state: 'CLOSED_CURRENT_CYCLE', source_checked_at: '2026-11-14T08:00:00.000Z' }), addDays(NOW, 4));
  assert.equal(closed.published, false); assert.equal(get(db, id).status_reason, 'not_open_to_traders');
  assert.equal(count(db), 1);
  assert.deepEqual(db.sqlite.prepare('SELECT kind FROM listing_events ORDER BY id').all().map(r => r.kind), ['changed', 'suppressed']);
});

test('the same page from two sources is one listing; missing fields never erase known ones', async t => {
  const db = setup(t);
  const mk1 = await upsertListing(db, council({ lat: 52.68, lng: -1.82, coordinate_precision: 'place' }), NOW);
  const producer = await upsertListing(db, council({ title: 'Street trading | Lichfield', organiser: null, origin: 'producer', origin_ref: 'fdx1_bbbb', source_url: 'https://lichfielddc.gov.uk/street-trading/', source_checked_at: '2026-11-13T12:00:00.000Z' }), NOW);
  assert.equal(producer.id, mk1.id); assert.equal(count(db), 1);
  const row = get(db, mk1.id);
  assert.equal(row.organiser, 'Lichfield District Council'); assert.equal(row.lat, 52.68);
  // Two different pitches described on one page by the same source stay separate.
  await upsertListing(db, council({ title: 'Market pitch application', origin_ref: 'OPP-2' }), NOW);
  assert.equal(count(db), 2);
  // Dated markets sharing one organiser page are separate listings per date.
  const a = await upsertListing(db, festival({ source_url: 'https://cjs.example.co.uk/markets', event_start: '2027-01-10', event_end: '2027-01-10', origin_ref: 'a' }), NOW);
  const b = await upsertListing(db, festival({ source_url: 'https://cjs.example.co.uk/markets', event_start: '2027-01-17', event_end: '2027-01-17', origin_ref: 'b' }), NOW);
  assert.notEqual(a.id, b.id);
});

test('a source that cannot be reached is not treated as gone: 520, 403, 429, 5xx and timeouts keep the listing published', async t => {
  const db = setup(t), { id } = await upsertListing(db, festival(), NOW);
  for (const [n, status] of [520, 403, 429, 503, 500].entries()) {
    const outcome = await checkSource(get(db, id), { fetcher: page(status) });
    assert.deepEqual([outcome.result, outcome.detail], ['transient', 'http_' + status]);
    await applyCheck(db, get(db, id), outcome, addDays(NOW, n));
    assert.equal(get(db, id).status, 'published', 'still published after HTTP ' + status);
  }
  const timeout = await checkSource(get(db, id), { fetcher: async () => { throw Object.assign(new Error('t'), { name: 'TimeoutError' }); } });
  assert.deepEqual([timeout.result, timeout.detail], ['transient', 'timeout']);
  // Back-off grows to a week; the row was updated in place the whole time.
  assert.equal(get(db, id).check_failures, 5); assert.equal(count(db), 1);
  assert.equal(nextCheck({ check_failures: 5, kind: 'dated' }, 'transient', NOW), addDays(NOW, 7));
  // It only drops out if nobody has seen it working for the staleness window.
  assert.equal((await refreshStatuses(db, addDays('2026-11-10T08:00:00.000Z', 61))).suppressed, 1);
  assert.equal(get(db, id).status_reason, 'stale_unchecked');
  // ...and a later producer sighting (e.g. from an address the site does not block) restores it.
  const back = await upsertListing(db, festival({ source_checked_at: addDays('2026-11-10T08:00:00.000Z', 62) }), addDays('2026-11-10T08:00:00.000Z', 62));
  assert.equal(back.published, true); assert.equal(get(db, id).check_failures, 0);
});

test('a removed page withdraws the listing only after a confirmed second 404, and recovers if it returns', async t => {
  const db = setup(t), { id } = await upsertListing(db, council(), NOW);
  await applyCheck(db, get(db, id), await checkSource(get(db, id), { fetcher: page(404) }), NOW);
  assert.equal(get(db, id).status, 'published'); assert.equal(get(db, id).next_check_at, addDays(NOW, 1));
  await applyCheck(db, get(db, id), await checkSource(get(db, id), { fetcher: page(404) }), addDays(NOW, 1));
  assert.deepEqual([get(db, id).status, get(db, id).status_reason], ['suppressed', 'source_gone']);
  // Withdrawn-for-gone listings are still rechecked, so a restored page comes back by itself.
  assert.equal((await dueListings(db, addDays(NOW, 5))).length, 1);
  await applyCheck(db, get(db, id), await checkSource(get(db, id), { fetcher: page(200) }), addDays(NOW, 5));
  assert.equal(get(db, id).status, 'published'); assert.equal(get(db, id).next_check_at, addDays(addDays(NOW, 5), 30));
  // A deep page that now redirects to the front page has been removed.
  const moved = await checkSource(get(db, id), { fetcher: page(200, '<html></html>', 'https://www.lichfielddc.gov.uk/') });
  assert.deepEqual([moved.result, moved.detail], ['gone', 'redirected_to_home']);
});

test('an explicit closure notice withdraws a dated event but never a standing council page', async t => {
  const closedPage = '<html><body><h1>Traders</h1><p>Trader applications are now closed for 2027.</p><script>var x="applications are closed"</script></body></html>';
  const dated = normalise(festival()).listing, standing = normalise(council()).listing;
  assert.equal((await checkSource(dated, { fetcher: page(200, closedPage) })).result, 'closed_signal');
  assert.equal((await checkSource(standing, { fetcher: page(200, closedPage) })).result, 'ok');
  assert.equal((await checkSource(dated, { fetcher: page(200, '<p>Applications close on 1 March. Apply now.</p>') })).result, 'ok');
  const db = setup(t), { id } = await upsertListing(db, festival(), NOW);
  await applyCheck(db, get(db, id), { result: 'closed_signal' }, NOW);
  assert.equal(get(db, id).status_reason, 'source_says_closed');
  // Checks never fetch private or malformed targets.
  assert.equal((await checkSource({ source_url: 'https://127.0.0.1/admin', kind: 'dated' }, { fetcher: () => { throw new Error('must not fetch'); } })).result, 'gone');
});

test('scheduled checks are bounded per run and per host, and are spread by kind', async t => {
  const db = setup(t), seen = [];
  for (let i = 0; i < 12; i++) await upsertListing(db, council({ title: 'Pitch ' + i, origin_ref: 'p' + i, source_url: 'https://www.onecouncil.gov.uk/pitch-' + i, source_checked_at: '2026-09-01T00:00:00.000Z' }), NOW);
  for (let i = 0; i < 6; i++) await upsertListing(db, council({ title: 'Other ' + i, origin_ref: 'o' + i, source_url: `https://council${i}.gov.uk/trading`, source_checked_at: '2026-09-01T00:00:00.000Z' }), NOW);
  const summary = await runChecks(db, { now: NOW, limit: 20, perHost: 2, fetcher: async url => { seen.push(new URL(url).hostname); return page(200)(url); } });
  assert.equal(summary.checked, 8); assert.equal(seen.filter(h => h === 'www.onecouncil.gov.uk').length, 2);
  assert.equal(count(db, `SELECT COUNT(*) AS n FROM listings WHERE next_check_at='${addDays(NOW, 30)}'`), 8, 'evergreen routes are next looked at in 30 days');
  assert.equal(nextCheck({ kind: 'dated', event_start: '2027-06-12' }, 'ok', NOW), addDays(NOW, 7));
  assert.equal(nextCheck({ kind: 'dated', event_start: '2026-11-20' }, 'ok', NOW), addDays(NOW, 2), 'events within a fortnight are watched closely');
});

test('long-finished events and old log rows are pruned so the database stays bounded', async t => {
  const db = setup(t);
  await upsertListing(db, festival({ event_start: '2026-03-01', event_end: '2026-03-01', application_deadline: null }), NOW);
  await upsertListing(db, festival({ event_start: '2026-10-01', event_end: '2026-10-01', application_deadline: null, source_url: 'https://harbourfood.co.uk/autumn', origin_ref: 'x2' }), NOW);
  await upsertListing(db, council(), NOW);
  db.sqlite.prepare("INSERT INTO listing_events(listing_id,kind,at) VALUES ('x','changed','2026-06-01T00:00:00.000Z')").run();
  assert.deepEqual(await prune(db, NOW), { events_removed: 1, listings_removed: 1 });
  assert.equal(count(db), 2);
});

test('operator review can reject junk and approve a route the rules could not classify', async t => {
  const db = setup(t), { id } = await upsertListing(db, council({ application_state: 'UNKNOWN' }), NOW);
  assert.equal(get(db, id).status, 'suppressed');
  assert.equal((await setReview(db, id, 'approved', NOW)).status, 'published');
  assert.equal((await setReview(db, id, 'rejected', NOW)).reason, 'operator_rejected');
  // A rejection survives later deliveries of the same record.
  await upsertListing(db, council({ application_state: 'ROLLING', source_checked_at: NOW }), addDays(NOW, 1));
  assert.equal(get(db, id).status, 'suppressed');
  await assert.rejects(setReview(db, 'ent_' + '0'.repeat(32), 'approved', NOW), /listing_not_found/);
});

test('several application forms for one event are shown as one opportunity with every route', () => {
  const form = (title, n) => ({ ...normalise(festival({ country: 'US', title, organiser: 'Macon Georgia Cherry Blossom Festival', location: 'Carolyn Crayton Park, Macon', event_start: '2027-03-19', event_end: '2027-03-28', source_url: 'https://www.eventeny.com/events/vendor/?id=' + n, application_url: 'https://www.eventeny.com/events/vendor/?id=' + n })).listing, id: 'ent_' + String(n).repeat(32).slice(0, 32) });
  const members = [form('2027 Festival at CCP Concessionaires', 1), form('2027 Festival at CCP Mobile Marketing', 2)];
  assert.equal(eventKey(members[0]), eventKey(members[1]));
  const grouped = groupListings([...members, { ...normalise(council()).listing, id: 'ent_' + 'c'.repeat(32) }]);
  assert.equal(grouped.length, 2);
  const event = grouped.find(g => g.routes);
  assert.equal(event.title, '2027 Festival at CCP'); assert.equal(event.routes.length, 2); assert.deepEqual(event.alias_ids, [members[1].id]);
});

// Real V3 entities read from production on 14 Nov 2026 (public source data),
// all blocked or withheld by V3. Expected decisions under the catalogue rules.
test('real V3-blocked records: useful standing routes publish, junk stays out', () => {
  const entity = (name, url, extra = {}) => v3Entity({ id: null, market: 'GB', checked_at: '2026-11-10T00:00:00.000Z', fields: { event_name: name, canonical_url: url, application_state: 'UNKNOWN', ...extra } });
  const verdict = c => { const n = normalise(c); return n.rejected ?? (decide(n.listing, NOW).reason ?? 'published'); };
  // V3: single_event_source_data_missing + organiser_missing + source_backed_location_missing
  assert.equal(verdict(entity('Outdoor Market Trader Application Form', 'https://www.nottinghammarkets.com/contact-us/outdoor-market-trader-application-form/')), 'published');
  assert.equal(verdict(entity('Swadlincote Market Trader Application Form', 'https://www.smartsurvey.co.uk/s/MarketTraderApplication/')), 'published');
  // V3: watch, application_state_requires_recheck
  assert.equal(verdict(entity('HOOKED! National 2027', 'https://hookednationalfishingfestival.co.uk/apply-for-a-stand/', { event_start: '2027-09-18', application_state: 'ENQUIRY_AVAILABLE', organiser: 'Elevate Exhibitions Ltd' })), 'published');
  // V3: source_http_520 (UKCraftFairs blocks the Worker; the producer can read it)
  assert.equal(verdict(entity('Folk and Bespoke Artisan Craft Fair', 'https://www.ukcraftfairs.com/craft-events/26949/x', { event_start: '2027-10-02', application_state: 'ENQUIRY_AVAILABLE', location: 'York' })), 'published');
  // Correctly kept out.
  assert.equal(verdict(entity('Festival Of Tomorrow 2024 Exhibitor Application 2023', 'https://vendelux.com/app/event/festival-of-tomorrow-2024/1de8ee58', { event_start: '2023-02-16' })), 'event_ended');
  assert.equal(verdict(entity('Event Closed', 'https://marketspread.com/market/21680/easton-farmers-market/apply/6608/closed/')), 'not_open_to_traders');
  assert.equal(verdict(entity('Hillsdale, N.Y.: Flea market vendor applications available', 'https://www.berkshireeagle.com/community-news/hillsdale-ny-flea-market-vendor-applications-available/796771')), 'not_open_to_traders');
  assert.equal(verdict(entity('Milton Keynes Pride Festival: Small and local businesses can now apply', 'https://www.buckinghamshirelive.com/whats-on/whats-on-news/milton-keynes-pride-festival-small-5631723')), 'not_open_to_traders');
  assert.equal(verdict(entity('Pop Up Shops', 'https://www.ukcraftfairs.com/craft-events/26688/x', { event_start: '2026-10-29', application_state: 'ENQUIRY_AVAILABLE' })), 'event_ended');
  assert.equal(standingRoute('Trader Application Form (2024)', 'https://example.co.uk/apply', false), false, 'a past-year form is not a current route');
});

test('producer export records map straight in; withdrawn records are never published', () => {
  const rec = { country_code: 'GB', event_name: 'Winter Makers Market', organiser: 'ukcraftfairs', location: 'York', event_start: '2026-12-11', application_state: 'ENQUIRY_AVAILABLE', source_url: 'https://www.ukcraftfairs.com/craft-events/26857/x', application_url: null, last_checked: '2026-11-14T07:00:00Z', opportunity_id: 'fdx1_' + 'a'.repeat(20), opportunity_type: 'craft_fair', vendor_categories: ['craft'], channel: 'current', lifecycle_event: 'UNCHANGED', export_readiness: 'READY' };
  const live = normalise(producerRecord(rec)).listing;
  assert.equal(live.organiser, null, 'a platform name is not an organiser'); assert.equal(live.type, 'market'); assert.deepEqual(live.sells, ['craft']);
  assert.equal(decide(live, NOW).publish, true);
  assert.equal(decide(normalise(producerRecord({ ...rec, lifecycle_event: 'WITHDRAWN' })).listing, NOW).reason, 'not_open_to_traders');
});
