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

test('after a historical load, the published listing closest to going stale is checked first, and one large site cannot starve the rest', async t => {
  const db = setup(t), seen = [];
  // Everything is due at once. 70 listings of one organiser were seen most
  // recently; one published listing elsewhere is days from the 120-day limit;
  // one listing is withheld because it was never checked.
  for (let i = 0; i < 70; i++) await upsertListing(db, council({ title: 'Big market pitch ' + i, origin_ref: 'big' + i, source_url: 'https://www.bigorganiser.co.uk/pitch-' + i, source_checked_at: '2026-09-20T00:00:00.000Z' }), NOW);
  const { id: oldest } = await upsertListing(db, council({ title: 'Nearly stale consent', origin_ref: 'old', source_url: 'https://smallcouncil.gov.uk/consent', source_checked_at: '2026-07-20T00:00:00.000Z' }), NOW);
  const { id: unchecked } = await upsertListing(db, council({ title: 'Never checked consent', origin_ref: 'never', source_url: 'https://othercouncil.gov.uk/consent', source_checked_at: null }), NOW);
  assert.equal(get(db, oldest).status, 'published'); assert.equal(get(db, unchecked).status_reason, 'never_checked');
  const due = await dueListings(db, NOW, 200);
  assert.equal(due[0].id, oldest, 'oldest sighting among published listings comes first');
  assert.equal(due.at(-1).id, unchecked, 'withheld listings follow the published ones');
  const summary = await runChecks(db, { now: NOW, limit: 20, perHost: 2, fetcher: async url => { seen.push(new URL(url).hostname); return page(200)(url); } });
  assert.equal(summary.checked, 4, 'two from the large site, and both other sites are still reached');
  assert.ok(seen.includes('smallcouncil.gov.uk') && seen.includes('othercouncil.gov.uk'));
  assert.equal(get(db, unchecked).status, 'published', 'a withheld listing is published once its source has been seen working');
});

test('long-finished events and old log rows are pruned so the database stays bounded', async t => {
  const db = setup(t);
  // Stored while it was recent (a record that is already this old on arrival is not stored at all).
  await upsertListing(db, festival({ event_start: '2026-03-01', event_end: '2026-03-01', application_deadline: null }), '2026-04-01T12:00:00.000Z');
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

test('audited temporary closures retain reversible hold provenance without changing source facts',async t=>{
  const db=setup(t),{id}=await upsertListing(db,council(),NOW),before=get(db,id);
  await setReview(db,id,'rejected',NOW,{action:'EXCLUDE-UNTIL-REOPENS',evidence_ref:'independent-launch-audit'});
  let policy=JSON.parse(db.sqlite.prepare('SELECT value FROM catalogue_meta WHERE key=?').get('review-policy:'+id).value);
  assert.equal(policy.kind,'temporary_hold');assert.equal(policy.restore_review,'auto');
  await upsertListing(db,council({source_checked_at:NOW}),addDays(NOW,1));assert.equal(get(db,id).status,'suppressed','delivery alone is not reopening proof');
  await setReview(db,id,'auto',addDays(NOW,1));assert.equal(get(db,id).status,'published');
  policy=JSON.parse(db.sqlite.prepare('SELECT value FROM catalogue_meta WHERE key=?').get('review-policy:'+id).value);assert.ok(policy.released_at);
  for(const field of ['id','origin','origin_ref','source_url','application_url','event_start','application_state'])assert.equal(get(db,id)[field],before[field]);
  await assert.rejects(setReview(db,id,'rejected',NOW,{action:'invented',evidence_ref:'invalid'}),/invalid_review_policy/);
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

// Phase 4: the review findings that were still open after phase 3.
test('finding 7: a live pipeline takes over an imported listing, and its second record for the page is a separate listing', async t => {
  const db = setup(t), later = addDays(NOW, 1);
  const mk1 = await upsertListing(db, council(), NOW);
  // 'Street trading consents' confidently matches the imported 'Street trading consent application'; 'Market pitch licence' does not.
  const a = { title: 'Street trading consents', origin: 'producer', origin_ref: 'fdx1_a', source_checked_at: NOW, discovery_source: 'council' };
  const b = { title: 'Market pitch licence', origin: 'producer', origin_ref: 'fdx1_b', source_checked_at: NOW, discovery_source: 'council' };
  const first = await upsertListing(db, council(a), NOW), second = await upsertListing(db, council(b), NOW);
  assert.equal(first.id, mk1.id, 'the public id is kept');
  assert.notEqual(second.id, mk1.id); assert.equal(count(db), 2);
  const row = get(db, mk1.id);
  assert.deepEqual([row.origin, row.origin_ref, row.imported_from, row.imported_title, row.title, row.organiser], ['producer', 'fdx1_a', 'mk1:OPP-1', 'Street trading consent application', 'Street trading consents', 'Lichfield District Council']);
  // Further deliveries of both records change nothing and add no event rows.
  const events = count(db, 'SELECT COUNT(*) AS n FROM listing_events');
  for (const record of [a, b, a, b]) assert.equal((await upsertListing(db, council(record), later)).outcome, 'unchanged');
  assert.equal(count(db, 'SELECT COUNT(*) AS n FROM listing_events'), events);
  assert.deepEqual([get(db, mk1.id).title, get(db, second.id).title], ['Street trading consents', 'Market pitch licence']);
  // Re-running the import finds the listing that was taken over; it adds nothing.
  assert.equal((await upsertListing(db, council(), later)).id, mk1.id); assert.equal(count(db), 2);
  // An unsure match never retitles: a differently titled record that arrives first on an imported page is its own listing.
  const page2 = await upsertListing(db, council({ source_url: 'https://www.lichfielddc.gov.uk/licensing', origin_ref: 'OPP-7' }), NOW);
  const stranger = await upsertListing(db, council({ source_url: 'https://www.lichfielddc.gov.uk/licensing', title: 'Christmas market stalls', origin: 'producer', origin_ref: 'fdx1_d', source_checked_at: NOW }), NOW);
  assert.notEqual(stranger.id, page2.id);
  assert.deepEqual([get(db, page2.id).origin, get(db, page2.id).title, get(db, page2.id).imported_title], ['mk1', 'Street trading consent application', null]);
  // A record that is not usable does not take a listing over.
  const other = await upsertListing(db, council({ source_url: 'https://www.lichfielddc.gov.uk/markets', origin_ref: 'OPP-9' }), NOW);
  await upsertListing(db, council({ source_url: 'https://www.lichfielddc.gov.uk/markets', title: 'Street trading consent', origin: 'producer', origin_ref: 'fdx1_c', application_state: 'UNKNOWN', source_checked_at: NOW }), NOW);
  assert.equal(get(db, other.id).origin, 'mk1');
});

test('finding 10: a listing the operator approved is shown as "enquire" when its recorded state is not usable', async t => {
  const db = setup(t), { id } = await upsertListing(db, council({ application_state: 'UNKNOWN' }), NOW);
  await setReview(db, id, 'approved', NOW);
  const [shown] = groupListings([get(db, id)]);
  assert.equal(shown.application_state, 'ENQUIRY_AVAILABLE');
  assert.equal(get(db, id).application_state, 'UNKNOWN', 'the stored state is not rewritten');
  assert.equal(groupListings([{ ...get(db, id), review: 'auto', application_state: 'ROLLING' }])[0].application_state, 'ROLLING');
});

test('finding 12: a North American deadline or event day does not lapse at midnight UTC', () => {
  // (A US event on a US page: a .co.uk page listed in the US is held as a country mismatch, see assess.mjs.)
  const us = extra => ({ ...normalise(festival({ country: 'US', source_url: 'https://harbourfood.example.com/traders', application_url: 'https://harbourfood.example.com/traders/apply', ...extra })).listing, review: 'auto', source_checked_at: NOW });
  // 15 November 00:30 UTC is 16:30 on 14 November in Los Angeles.
  const early = '2026-11-15T00:30:00.000Z', nextDay = '2026-11-16T00:30:00.000Z';
  assert.equal(decide(us({ application_deadline: '2026-11-14' }), early).publish, true);
  assert.equal(decide(us({ application_deadline: '2026-11-14' }), nextDay).reason, 'deadline_passed');
  assert.equal(decide(us({ event_start: '2026-11-14', event_end: '2026-11-14', application_deadline: null }), early).publish, true);
  assert.equal(decide(us({ event_start: '2026-11-14', event_end: '2026-11-14', application_deadline: null }), nextDay).reason, 'event_ended');
  // The UK rule is unchanged.
  assert.equal(decide({ ...us({ application_deadline: '2026-11-14' }), country: 'GB' }, early).reason, 'deadline_passed');
});

test('finding 14: every redirect hop is validated before it is requested', async () => {
  const listing = normalise(council()).listing, asked = [];
  const hops = map => async requested => { asked.push(requested); const to = map[requested]; return to ? new Response(null, { status: 302, headers: { location: to } }) : new Response('<html><body><p>Apply for a pitch.</p></body></html>', { status: 200, headers: { 'content-type': 'text/html' } }); };
  const start = 'https://www.lichfielddc.gov.uk/street-trading';
  for (const bad of ['http://127.0.0.1/admin', 'https://localhost/x', 'https://10.0.0.8/', 'ftp://files.example.co.uk/x', 'https://metadata.internal/latest']) {
    asked.length = 0;
    assert.deepEqual(await checkSource(listing, { fetcher: hops({ [start]: bad }) }), { result: 'transient', detail: 'unsafe_redirect' });
    assert.deepEqual(asked, [start], 'the unsafe address is never requested');
  }
  asked.length = 0;
  assert.equal((await checkSource(listing, { fetcher: hops({ [start]: '/licensing/street-trading' }) })).result, 'ok');
  assert.deepEqual(asked, [start, 'https://www.lichfielddc.gov.uk/licensing/street-trading']);
  assert.equal((await checkSource(listing, { fetcher: hops({ [start]: 'https://www.lichfielddc.gov.uk/' }) })).detail, 'redirected_to_home');
  assert.equal((await checkSource(listing, { fetcher: async u => new Response(null, { status: 302, headers: { location: u + 'x' } }) })).detail, 'too_many_redirects');
});

test('a source hostname never becomes public text: not as an organiser, not as a title suffix', () => {
  const of = extra => normalise(council(extra)).listing;
  for (const host of ['countyfair.example.com', 'www2.gov.example.ca', 'www.province.example.ca', 'Province.example.ca']) assert.equal(of({ organiser: host }).organiser, null, host);
  assert.equal(of({ title: "Start an approved farmers' market | Province.example.ca" }).title, "Start an approved farmers' market");
  assert.equal(of({ title: 'Street trading - www.lichfielddc.gov.uk' }).title, 'Street trading');
  assert.equal(normalise(council({ title: 'lichfielddc.gov.uk' })).rejected, 'missing_title');
  // Ordinary names and titles are untouched.
  assert.equal(of({ organiser: 'Lichfield District Council' }).organiser, 'Lichfield District Council');
  assert.equal(of({ organiser: 'St. Albans Markets Ltd.' }).organiser, 'St. Albans Markets Ltd.');
  assert.equal(of({ title: 'Makers Market - Winter 2027' }).title, 'Makers Market - Winter 2027');
  assert.equal(of({ title: 'Food festival: apply by 1 March' }).title, 'Food festival: apply by 1 March');
  // A row stored before the rule is cleaned when the snapshot is built.
  const stored = { ...of({}), id: 'ent_' + 'a'.repeat(32), organiser: 'province.example.ca', title: 'Start a market | Province.example.ca' };
  assert.deepEqual([groupListings([stored])[0].organiser, groupListings([stored])[0].title], [null, 'Start a market']);
});

test('repeating a historical import writes nothing: no rewrites between overlapping records, no re-inserted expired events', async t => {
  const db = setup(t), later = addDays(NOW, 1);
  const ID_A = 'ent_' + 'a'.repeat(32), ID_B = 'ent_' + 'b'.repeat(32), ID_C = 'ent_' + 'c'.repeat(32), ID_D = 'ent_' + 'd'.repeat(32);
  const v3 = extra => council({ origin: 'v3', source_checked_at: null, ...extra });
  const records = [
    // 1. The old catalogue and V3 describe the same page; V3 has no check time and a different title and state.
    council(),
    v3({ id: ID_A, origin_ref: 'src-1', title: 'Street trading consent | Lichfield', application_state: 'UNKNOWN', application_deadline: null }),
    // 2. Two V3 entities for one source record that contradict each other, neither checked: the first holds the listing.
    v3({ id: ID_B, origin_ref: 'src-2', title: 'Makers market stall application', source_url: 'https://makers.example.co.uk/apply', application_state: 'OPEN_NOW' }),
    v3({ id: ID_C, origin_ref: 'src-2', title: 'Makers market stall application', source_url: 'https://makers.example.co.uk/apply', application_state: 'CLOSED_CURRENT_CYCLE' }),
    // 3. Two V3 entities for one page, the second with a verified check: the checked one holds the listing.
    v3({ id: ID_D, origin_ref: 'src-3', title: 'Farmers market pitches', source_url: 'https://farm.example.co.uk/pitches', application_state: 'UNKNOWN' }),
    v3({ origin_ref: 'src-4', title: 'Farmers market pitches', source_url: 'https://farm.example.co.uk/pitches', application_state: 'ROLLING', source_checked_at: '2026-11-10T12:00:00.000Z' }),
    // 4. An event that ended more than 180 days ago.
    v3({ origin_ref: 'src-5', title: 'Spring fair traders', source_url: 'https://fair.example.co.uk/traders', event_start: '2026-03-01', event_end: '2026-03-01', application_state: 'OPEN_NOW' }),
  ];
  const first = [];
  for (const record of records) first.push(await upsertListing(db, record, NOW));
  assert.deepEqual(first.map(r => r.outcome), ['inserted', 'changed', 'inserted', 'superseded', 'inserted', 'changed', 'expired']);
  assert.equal(count(db), 3);
  // 1. V3 took the old catalogue's listing over; the earlier title and reference are kept, and a deadline V3 does not carry is not erased.
  const one = get(db, first[0].id);
  assert.deepEqual([one.origin, one.origin_ref, one.imported_from, one.imported_title, one.title, one.application_state], ['v3', 'src-1', 'mk1:OPP-1', 'Street trading consent application', 'Street trading consent | Lichfield', 'UNKNOWN']);
  // 2 and 3.
  assert.equal(get(db, ID_B).application_state, 'OPEN_NOW');
  assert.deepEqual([get(db, ID_D).application_state, get(db, ID_D).origin_ref, get(db, ID_D).status], ['ROLLING', 'src-4', 'published']);
  const before = db.sqlite.prepare('SELECT * FROM listings ORDER BY id').all(), events = count(db, 'SELECT COUNT(*) AS n FROM listing_events');
  // The same import again, twice, and once in reverse order: nothing is written.
  for (const run of [records, records, [...records].reverse()]) for (const record of run) {
    const { outcome } = await upsertListing(db, record, later);
    assert.ok(['unchanged', 'superseded', 'older_ignored', 'expired'].includes(outcome), record.origin + ' ' + record.origin_ref + ': ' + outcome);
  }
  assert.deepEqual(db.sqlite.prepare('SELECT * FROM listings ORDER BY id').all(), before);
  assert.equal(count(db, 'SELECT COUNT(*) AS n FROM listing_events'), events);
  // A real update still arrives: the listing's own record with a later check and a new deadline.
  const update = await upsertListing(db, v3({ id: ID_B, origin_ref: 'src-2', title: 'Makers market stall application', source_url: 'https://makers.example.co.uk/apply', application_state: 'OPEN_NOW', application_deadline: '2027-02-01', source_checked_at: '2026-11-14T09:00:00.000Z' }), later);
  assert.equal(update.outcome, 'changed'); assert.equal(get(db, ID_B).application_deadline, '2027-02-01');
  // And a live pipeline still takes an imported listing over; the import repeated after that changes nothing.
  const live = await upsertListing(db, council({ title: 'Street trading consents', origin: 'producer', origin_ref: 'fdx1_z', source_checked_at: NOW }), later);
  assert.equal(live.id, first[0].id); assert.equal(get(db, live.id).origin, 'producer');
  for (const record of records.slice(0, 2)) assert.equal((await upsertListing(db, record, later)).outcome, 'superseded');
  assert.equal(get(db, live.id).title, 'Street trading consents');
});

