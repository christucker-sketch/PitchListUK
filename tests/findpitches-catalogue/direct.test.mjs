// Directly submitted opportunities (phase 1): the "direct" pipeline, optional
// rich details, identity protection, cross-pipeline duplicates, reliable
// delivery, and the guarantee that subscriber-only contact details and private
// data never reach an anonymous visitor.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import worker, { rebuild } from '../../platform/findpitches-catalogue/worker.mjs';
import { openCatalogue } from '../../operations/findpitches-catalogue/local.mjs';
import { openLocalD1 } from '../../operations/findpitches-v3/local-d1.mjs';
import { SNAPSHOT_KEY } from '../../platform/findpitches-catalogue/snapshot.mjs';
import { cleanDetails, contentHash, CONTENT_FIELDS, sha256, normalise, addDays } from '../../platform/findpitches-catalogue/model.mjs';
import { dueListings, refreshStatuses } from '../../platform/findpitches-catalogue/store.mjs';
import { runChecks } from '../../platform/findpitches-catalogue/freshness.mjs';
import { directRecord } from '../../platform/findpitches-catalogue/importers.mjs';
import { directListingId, duplicateMatch, classifyDelivery, deliver, deliveryStep, verifyLive, nextAttemptAt, FAILING_AFTER_ATTEMPTS } from '../../platform/findpitches-catalogue/direct.mjs';
import customerWorker from '../../platform/findpitches-v3/customer-worker.mjs';
import { readCatalogue, present } from '../../platform/findpitches-v3/customer-catalogue.mjs';

const DIRECT = 'direct-token-fixture-0123456789', INGEST = 'ingest-token-fixture-0123456789', OPERATOR = 'operator-token-fixture-0123456789';
const NOW = () => new Date().toISOString();
const CONTACT = { name: 'Site Manager Fixture', email: 'pitches@riverside-charging.example.org', phone: '+44 1234 567890' };
const PRIVATE = [CONTACT.name, CONTACT.email, '567890', 'ds_fixture'];

function setup(t) {
  const db = openCatalogue(), store = new Map();
  t.after(() => db.close());
  const kv = { put: async (k, v) => { store.set(k, v); }, get: async (k, o) => { const v = store.get(k); return v === undefined ? null : o?.type === 'json' ? JSON.parse(v) : v; } };
  const env = { CATALOGUE_DB: db, CATALOGUE_KV: kv, CATALOGUE_INGEST_TOKEN: INGEST, CATALOGUE_OPERATOR_TOKEN: OPERATOR, CATALOGUE_DIRECT_TOKEN: DIRECT };
  const call = async (method, path, token, body) => {
    const r = await worker.fetch(new Request('https://catalogue.internal' + path, { method, headers: token ? { authorization: 'Bearer ' + token, 'content-type': 'application/json' } : {}, body: body === undefined ? undefined : JSON.stringify(body) }), env);
    return { status: r.status, body: await r.json() };
  };
  const send = async rec => { const r = await call('POST', '/ingest', DIRECT, { records: [rec] }); return { ...r, result: r.body.results?.[0] }; };
  const row = id => db.sqlite.prepare('SELECT * FROM listings WHERE id=?').get(id) ?? null;
  const byKey = urlKey => db.sqlite.prepare('SELECT * FROM listings WHERE url_key=?').get(urlKey) ?? null;
  const events = id => db.sqlite.prepare('SELECT kind, detail FROM listing_events WHERE listing_id=? ORDER BY id').all(id);
  const items = () => JSON.parse(store.get(SNAPSHOT_KEY)).items;
  // A fresh KV wrapper per read: the site's per-isolate snapshot cache is keyed by the binding.
  const siteRows = async () => (await readCatalogue({ CATALOGUE_SOURCE: 'snapshot', CATALOGUE_KV: { get: kv.get } }, NOW(), {})).rows;
  return { db, env, store, call, send, row, byKey, events, items, siteRows };
}
const record = (extra = {}) => ({
  schema: 'findpitches-direct-v1', submission_id: 'ds_fixture_1', revision: 1, availability: 'available', confirmed_at: NOW(), arrangement: 'permanent', verified_email: true,
  country: 'GB', title: 'Rent-free food truck pitch at the Riverside charging hub', type: 'concession', organiser: 'Riverside Charging Ltd',
  location: 'Unit 4, Riverside Business Park, Abergele, LL22 7AA', locality: 'Abergele', region: 'Wales', sells: ['food'],
  details: { description: 'A rent-free pitch for one food truck.\n\nElectricity is available.', rent_text: 'Free', free_pitch: true, trading: 'Monday to Saturday, 08:00 to 18:00',
    facilities: { electricity: 'yes', water: 'no', toilets: 'arranged' }, trader_types: 'Burger vans, coffee vans and food trucks' },
  contact: CONTACT,
  ...extra,
});
const producer = (n, extra = {}) => ({ schema_version: 'findpitches-discovery-export-v1', opportunity_id: 'fdx1_' + String(n).padStart(20, '0'), channel: 'current', lifecycle_event: 'UNCHANGED', export_readiness: 'READY', country_code: 'GB',
  event_name: 'Makers Market ' + n, organiser: 'Makers Collective', location: 'Town Hall, Leeds', application_state: 'ROLLING', source_url: 'https://makers.example.org.uk/markets/' + n, last_checked: NOW(), opportunity_type: 'craft_fair', vendor_categories: ['craft'], ...extra });

test('details are plain text or closed choices, bounded, optional, and leave every other listing hash exactly as it was', async () => {
  const d = cleanDetails({ description: '  Line one\r\n\r\n\r\n\r\nLine two\u0007  ', rent_text: 'x'.repeat(500), free_pitch: 'yes', arrangement: 'forever', unknown: 'dropped',
    facilities: { electricity: 'yes', water: 'maybe', toilets: 'arranged', sauna: 'yes' }, photos: ['/media/direct/ds_1/a.jpg', 'https://evil.example.com/x.jpg', '/media/direct/ds_1/b.svg', '/media/direct/ds_1/a.jpg'],
    restricted: { contact: { email: 'Not An Email', phone: '<script>' }, application_url: 'javascript:alert(1)' }, availability: { status: 'available', confirmed_at: 'not a date' } });
  assert.deepEqual(d, { description: 'Line one\n\nLine two', rent_text: 'x'.repeat(200), facilities: { electricity: 'yes', toilets: 'arranged' }, photos: ['/media/direct/ds_1/a.jpg'], availability: { status: 'available' } });
  assert.equal(cleanDetails({}), null);
  assert.equal(cleanDetails('string'), null);
  // Without details the hash is the original formula, so no existing listing changes.
  const { listing } = normalise({ country: 'GB', title: 'Street trading consent', application_state: 'ROLLING', source_url: 'https://www.lichfielddc.gov.uk/street-trading', origin: 'mk1', origin_ref: 'OPP-1', source_checked_at: NOW() });
  assert.equal(listing.details, null);
  assert.equal(await contentHash(listing), await sha256(CONTENT_FIELDS.map(f => listing[f] ?? null)));
  // Key order never changes a hash.
  const a = { ...listing, details: { description: 'x', facilities: { water: 'no', electricity: 'yes' } } }, b = { ...listing, details: { facilities: { electricity: 'yes', water: 'no' }, description: 'x' } };
  assert.equal(await contentHash(a), await contentHash(b));
});

test('a direct submission publishes under its own id with rich details, and is never source-checked or re-judged', async t => {
  const { send, row, items, db, env, call } = setup(t);
  // A title the automatic rules would hold ("trade show") stands once an administrator approved it.
  const r = await send(record({ title: 'Street food trade show pitch, Riverside hub', website: 'https://www.riverside-charging.co.uk/food-pitch' }));
  assert.equal(r.status, 200);
  assert.equal(r.result.outcome, 'inserted');
  assert.equal(r.result.id, await directListingId('ds_fixture_1'));
  assert.equal(r.result.status, 'published');
  const stored = row(r.result.id);
  assert.equal(stored.origin, 'direct'); assert.equal(stored.origin_ref, 'ds_fixture_1'); assert.equal(stored.origin_revision, 1);
  assert.equal(stored.url_key, 'GB|direct:ds_fixture_1|');
  assert.equal(stored.application_state, 'ENQUIRY_AVAILABLE');
  assert.equal(stored.next_check_at, '9999-12-31T00:00:00.000Z');
  // Never due for a check, and a check run never fetches its pages.
  assert.equal((await dueListings(db, addDays(NOW(), 400), 100)).length, 0);
  const fetched = [];
  await runChecks(db, { now: addDays(NOW(), 400), fetcher: async url => { fetched.push(url); return new Response('gone', { status: 404 }); } });
  assert.deepEqual(fetched, []);
  // The snapshot item carries the details, its provenance and revision; other items do not.
  await call('POST', '/ingest', INGEST, { records: [producer(1)] });
  await rebuild(env, NOW());
  const direct = items().find(i => i.id === r.result.id), other = items().find(i => i.id !== r.result.id);
  assert.equal(direct.provenance, 'organiser'); assert.equal(direct.revision, 1);
  assert.equal(direct.details.description, 'A rent-free pitch for one food truck.\n\nElectricity is available.');
  assert.deepEqual(direct.details.restricted.contact, { name: CONTACT.name, email: CONTACT.email, phone: CONTACT.phone });
  assert.ok(!('details' in other) && !('provenance' in other) && !('revision' in other));
});

test('a repeat is applied once, an older revision is ignored, and a conflicting repeat is refused', async t => {
  const { send, row, events } = setup(t);
  const first = await send(record());
  const id = first.result.id, before = row(id), eventCount = events(id).length;
  const repeat = await send(record({ confirmed_at: before.source_checked_at }));
  assert.equal(repeat.result.outcome, 'unchanged');
  assert.deepEqual(row(id), before, 'a repeat writes nothing');
  assert.equal(events(id).length, eventCount);
  const second = await send(record({ revision: 2, title: 'Rent-free coffee van pitch at the Riverside charging hub' }));
  assert.equal(second.result.outcome, 'changed');
  assert.equal(row(id).title, 'Rent-free coffee van pitch at the Riverside charging hub');
  const late = await send(record({ revision: 1, title: 'An old title delivered late' }));
  assert.equal(late.result.outcome, 'older_ignored');
  assert.equal(row(id).title, 'Rent-free coffee van pitch at the Riverside charging hub');
  const conflict = await send(record({ revision: 2, title: 'Different content under the same revision' }));
  assert.equal(conflict.result.outcome, 'rejected:revision_conflict');
  assert.equal(row(id).title, 'Rent-free coffee van pitch at the Riverside charging hub');
  assert.equal(row(id).status, 'published', 'a refused update leaves the live listing as it was');
  // A record that cannot be read at all never touches the listing either.
  const malformed = await send({ schema: 'findpitches-direct-v1', submission_id: 'ds_fixture_1', revision: 3, country: 'XX', title: 'x' });
  assert.equal(malformed.result.outcome, 'rejected:unsupported_country');
  assert.equal(row(id).status, 'published');
});

test('availability decides: filled, withdrawn and unconfirmed leave the site even after an operator approval; a confirmation brings it back; staleness is only a backstop', async t => {
  const { send, row, call, env, siteRows, db } = setup(t);
  // Another listing, so withdrawing this one never empties the catalogue (which the rebuild refuses).
  await call('POST', '/ingest', INGEST, { records: [producer(1)] });
  const id = (await send(record())).result.id;
  await call('POST', '/review', OPERATOR, { id, review: 'approved', policy: { action: 'PUBLISH', evidence_ref: 'fixture' } });
  for (const [revision, availability] of [[2, 'filled'], [4, 'withdrawn'], [6, 'unconfirmed']]) {
    const gone = await send(record({ revision, availability }));
    assert.equal(gone.result.status, 'suppressed'); assert.equal(gone.result.reason, 'direct_' + availability);
    await rebuild(env, NOW());
    assert.ok(!(await siteRows()).some(r => r.id === id), availability + ' is not served');
    const back = await send(record({ revision: revision + 1 }));
    assert.equal(back.result.status, 'published');
    await rebuild(env, NOW());
    assert.ok((await siteRows()).some(r => r.id === id));
  }
  // Without a confirmation for 120 days the catalogue withdraws it anyway, whatever its kind.
  const confirmed = row(id).source_checked_at;
  await refreshStatuses(db, addDays(confirmed, 119));
  assert.equal(row(id).status, 'published');
  await refreshStatuses(db, addDays(confirmed, 121));
  assert.equal(row(id).status_reason, 'stale_unchecked');
  // A dated one-off listing is not held to the 60-day rule of discovered dated listings.
  const dated = (await send(record({ submission_id: 'ds_fixture_2', arrangement: 'one_off', title: 'Summer fete pitch', location: 'Village Green, Ruthin', locality: 'Ruthin', event_start: addDays(NOW(), 150).slice(0, 10) }))).result.id;
  await refreshStatuses(db, addDays(NOW(), 90));
  assert.equal(row(dated).status, 'published');
});

test('the enquiry contact reaches subscribers only: never the anonymous API, pages, embedded JSON, structured data or sitemap', async t => {
  const { send, env, store, siteRows } = setup(t);
  const id = (await send(record())).result.id; // no web page: contact only
  await rebuild(env, NOW());
  const row = (await siteRows()).find(r => r.id === id);
  assert.ok(row, 'a contact-only listing is served');
  assert.equal(row.notes, 'A rent-free pitch for one food truck.\n\nElectricity is available.');
  assert.equal(row.fee.text, 'Free');
  assert.equal(row.provenance, 'organiser');
  assert.deepEqual(row.details.facilities, { electricity: 'yes', water: 'no', toilets: 'arranged' });
  assert.ok(!('restricted' in row.details));
  const free = JSON.stringify(present(row)), pro = present(row, { tier: 'pro', scope: 'global' });
  for (const s of PRIVATE) assert.ok(!free.includes(s), 'free view leaks ' + s);
  assert.deepEqual(pro.access.contact, CONTACT);
  assert.equal(present(row).access.locked, true);
  // The whole customer site, anonymously.
  const customerDb = openLocalD1(':memory:', { migrationsDirectory: new URL('../../operations/findpitches-v3/customer-production-migrations/', import.meta.url) });
  t.after(() => customerDb.close());
  const site = {
    V3_CUSTOMER_DB: customerDb, V3_CUSTOMER_MODE: 'production_public', V3_STRIPE_MODE: 'live', V3_CHECKOUT_ENABLED: 'live', V3_PUBLIC_ENABLED: 'true', V3_ACCOUNT_RECOVERY_ENABLED: 'true',
    V3_PUBLIC_ORIGIN: 'https://findpitches.com', V3_SESSION_SECRET: 'fixture'.repeat(10), V3_PRODUCTION_OPERATOR_TOKEN: 'operator_fixture'.repeat(5), V3_STAGING_TOKEN: 'fixture',
    V3_READY_API: { fetch: async () => new Response('', { status: 500 }) }, CATALOGUE_SOURCE: 'snapshot', CATALOGUE_KV: { get: async () => JSON.parse(store.get(SNAPSHOT_KEY)) },
    ASSETS: { fetch: async u => { try { return new Response(fs.readFileSync(new URL('../../web/findpitches-v3-web/public/' + new URL(u).pathname.slice(1), import.meta.url))); } catch { return new Response('', { status: 404 }); } } },
  };
  const pages = ['/api/v3/opportunities?market=GB&page_size=100', '/api/v3/opportunities/' + id, '/uk/opportunity/' + id + '/', '/uk/', '/uk/wales/', '/', '/sitemap.xml', '/api/v3/home'];
  for (const path of pages) {
    const r = await customerWorker.fetch(new Request('https://findpitches.com' + path), site), text = await r.text();
    assert.equal(r.status, 200, path);
    for (const s of PRIVATE) assert.ok(!text.includes(s), path + ' leaks ' + s);
    // Every response is per-request: no shared cache can hand one visitor's view to another.
    assert.match(r.headers.get('cache-control') ?? '', /private/, path + ' must not be shared-cacheable');
    assert.match(r.headers.get('cache-control') ?? '', /no-store/, path);
  }
  const page = await (await customerWorker.fetch(new Request('https://findpitches.com/uk/opportunity/' + id + '/'), site)).text();
  assert.match(page, /<link rel="canonical" href="https:\/\/findpitches.com\/uk\/opportunity\/ent_[a-f0-9]{32}\/">/);
  assert.match(await (await customerWorker.fetch(new Request('https://findpitches.com/sitemap.xml'), site)).text(), new RegExp('/uk/opportunity/' + id + '/'));
});

test('taking over a discovered listing keeps its id and URL; the pipeline that found it can no longer change or withdraw it', async t => {
  const { send, row, byKey, call, events, items, env } = setup(t);
  // The PitchList-import case (the first direct submission was published this way).
  const mk1 = { id: 'DIRECT-2026-11-25-FIXTURE', jurisdiction: 'GB', event_name: 'Rent-Free Burger Van Pitch – Charging Station, Exampletown', organiser: 'Example Renewables',
    location: 'Example Industrial Estate, Exampletown, Wales, LL22 7AA', region: 'Wales', route_type: 'concession', vendor_categories: 'food', source_url: 'https://example-renewables.co.uk/contact/', application_url: 'https://example-renewables.co.uk/contact/', last_checked: NOW().slice(0, 10) };
  const imported = await call('POST', '/import', OPERATOR, { format: 'mk1_uk', records: [mk1] });
  assert.equal(imported.body.imported.inserted, 1);
  const target = byKey('GB|example-renewables.co.uk/contact|');
  await call('POST', '/review', OPERATOR, { id: target.id, review: 'approved', policy: { action: 'PUBLISH', evidence_ref: 'fixture' } });
  const claim = await send(record({ submission_id: 'ds_fixture_mk1', listing_id: target.id, title: mk1.event_name, organiser: 'Example Renewables', website: 'https://example-renewables.co.uk/contact/' }));
  assert.equal(claim.result.outcome, 'claimed');
  assert.equal(claim.result.id, target.id);
  const after = row(target.id);
  assert.equal(after.origin, 'direct'); assert.equal(after.origin_ref, 'ds_fixture_mk1');
  assert.equal(after.imported_from, 'mk1:DIRECT-2026-11-25-FIXTURE'); assert.equal(after.imported_title, target.title);
  assert.equal(after.url_key, target.url_key, 'identity keys are kept');
  assert.equal(after.review, 'approved');
  assert.ok(JSON.parse(after.details).description);
  assert.ok(events(target.id).some(e => e.kind === 'adopted' && e.detail.startsWith('mk1:DIRECT-2026-11-25-FIXTURE')));
  // Re-running the historical import changes nothing.
  const rerun = await call('POST', '/import', OPERATOR, { format: 'mk1_uk', records: [mk1] });
  assert.equal(rerun.body.imported.superseded, 1);
  assert.deepEqual(row(target.id), after);
  await rebuild(env, NOW());
  assert.equal(items().find(i => i.id === target.id).provenance, 'organiser');

  // The discovery-pipeline case.
  await call('POST', '/ingest', INGEST, { records: [producer(7, { event_name: 'Riverside Makers Market', source_url: 'https://riverside-makers.co.uk/apply' })] });
  const found = byKey('GB|riverside-makers.co.uk/apply|');
  const taken = await send(record({ submission_id: 'ds_fixture_prod', listing_id: found.id, title: 'Riverside Makers Market', organiser: 'Riverside Makers', website: 'https://riverside-makers.co.uk/apply' }));
  assert.equal(taken.result.outcome, 'claimed');
  const held = row(found.id);
  assert.equal(held.imported_from, 'producer:' + producer(7).opportunity_id);
  // Its record again, retitled and withdrawn: ignored.
  const again = await call('POST', '/ingest', INGEST, { records: [producer(7, { event_name: 'Something else entirely', source_url: 'https://riverside-makers.co.uk/apply', lifecycle_event: 'WITHDRAWN', channel: 'retired' })] });
  assert.equal(again.body.accepted.superseded, 1);
  // The same page under a new producer id: ignored too.
  const renamed = await call('POST', '/ingest', INGEST, { records: [producer(8, { event_name: 'Riverside Makers Market', source_url: 'https://riverside-makers.co.uk/apply' })] });
  assert.equal(renamed.body.accepted.superseded, 1);
  assert.deepEqual(row(found.id), held);
  assert.equal(held.status, 'published');
});

test('duplicates across pipelines are resolved explicitly and never merged silently', async t => {
  const { send, call, db } = setup(t);
  await call('POST', '/ingest', INGEST, { records: [producer(3, { event_name: 'Rent-free food truck pitch at the Riverside charging hub', organiser: 'Riverside Charging', location: 'Riverside Business Park, Abergele', source_url: 'https://www.riverside-charging.co.uk/food-pitch' })] });
  const discovered = db.sqlite.prepare("SELECT id FROM listings WHERE origin='producer'").get().id;
  // A strong match the administrator has not ruled on: nothing is published.
  const blocked = await send(record({ website: 'https://www.riverside-charging.co.uk/food-pitch' }));
  assert.equal(blocked.result.outcome, 'needs_review');
  assert.equal(blocked.result.candidates[0].id, discovered);
  assert.equal(blocked.result.candidates[0].level, 'strong');
  assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS n FROM listings WHERE origin='direct'").get().n, 0);
  // The same check is available before approval.
  const preview = await call('POST', '/direct/candidates', DIRECT, { records: [record({ website: 'https://www.riverside-charging.co.uk/food-pitch' })] });
  assert.equal(preview.body.candidates[0].id, discovered);
  // Confirmed as a different opportunity: published separately.
  const distinct = await send(record({ website: 'https://www.riverside-charging.co.uk/food-pitch', distinct_from: [discovered] }));
  assert.equal(distinct.result.outcome, 'inserted');
  // A newly discovered record of a direct opportunity is not listed a second time.
  const twin = await call('POST', '/ingest', INGEST, { records: [producer(4, { event_name: 'Rent-free food truck pitch at the Riverside charging hub', location: 'Riverside Business Park, Abergele', source_url: 'https://www.riverside-charging.co.uk/traders' })] });
  assert.equal(twin.body.accepted['rejected:duplicate_of_direct'], 1);
  const refusal = db.sqlite.prepare("SELECT reason FROM ingest_rejections WHERE origin='producer'").get();
  assert.equal(refusal.reason, 'duplicate_of_direct:' + distinct.result.id);
  // A possible match is listed, and flagged for the administrator.
  const maybe = await call('POST', '/ingest', INGEST, { records: [producer(5, { event_name: 'Abergele street food evenings', organiser: 'Riverside Charging Ltd', location: 'Riverside Business Park, Abergele', source_url: 'https://abergele-food.co.uk/evenings' })] });
  assert.equal(maybe.body.accepted.inserted, 1);
  const flags = (await call('GET', '/direct/flags', DIRECT)).body.flags;
  assert.equal(flags.length, 1); assert.equal(flags[0].direct_id, distinct.result.id); assert.equal(flags[0].level, 'possible');
  // An unrelated route in the same town is no duplicate at all.
  assert.equal(duplicateMatch({ country: 'GB', kind: 'evergreen', title: 'Rent-free food truck pitch at the charging hub', location: 'Tredegar, Wales', organiser: 'Example Renewables' },
    { country: 'GB', kind: 'evergreen', title: 'Street trading consent application', location: 'Tredegar, Wales', organiser: 'Blaenau Gwent County Borough Council', source_url: 'https://www.blaenau-gwent.gov.uk/street-trading' }), null);
});

test('each token reaches only its own routes, and a submission can write only its own listing or one it was told to take over', async t => {
  const { send, call, row } = setup(t);
  const id = (await send(record())).result.id;
  for (const [method, path, body] of [['POST', '/review', { id, review: 'rejected' }], ['POST', '/import', { format: 'mk1_uk', records: [] }], ['POST', '/snapshot', {}], ['GET', '/status']])
    assert.equal((await call(method, path, DIRECT, body)).status, 401, 'direct token on ' + path);
  assert.equal((await call('POST', '/imports', DIRECT, { records: [] })).status, 404);
  for (const token of [INGEST, OPERATOR, undefined]) assert.equal((await call('GET', '/direct/status?ids=' + id, token)).status, 401);
  // A discovery pipeline cannot write under the direct origin, whatever its payload says.
  await call('POST', '/ingest', INGEST, { records: [{ ...producer(9), origin: 'direct', schema: 'findpitches-direct-v1' }] });
  assert.equal(row(id).origin_ref, 'ds_fixture_1');
  assert.equal(row(id).origin, 'direct');
  const unknown = await send(record({ submission_id: 'ds_fixture_9', listing_id: 'ent_' + '0'.repeat(32) }));
  assert.equal(unknown.result.outcome, 'rejected:unknown_listing');
  const stolen = await send(record({ submission_id: 'ds_fixture_9', listing_id: id }));
  assert.equal(stolen.result.outcome, 'rejected:listing_held_by_another_submission');
  const mismatch = await send(record({ revision: 2, listing_id: 'ent_' + '1'.repeat(32) }));
  assert.equal(mismatch.result.outcome, 'rejected:direct_listing_mismatch');
  assert.equal(row(id).status, 'published');
  assert.throws(() => directRecord({ schema: 'something-else' }), /unknown_direct_schema/);
});

test('the delivery client retries safely, and a listing is live only when the site serves the expected revision', async t => {
  const { env, call, siteRows } = setup(t);
  const fetcher = (url, init) => worker.fetch(new Request('https://catalogue.internal/ingest', init), env);
  const id = await directListingId('ds_fixture_1');
  await call('POST', '/ingest', INGEST, { records: [producer(1)] });
  // A delivery that times out after the catalogue applied it is retried: applied once.
  let first = true;
  const flaky = async (url, init) => { const r = await fetcher(url, init); if (first) { first = false; throw Object.assign(new Error('late'), { name: 'TimeoutError' }); } return r; };
  // A retry resends the identical record (same revision, same content).
  const rec = record();
  assert.deepEqual(await deliver(rec, { fetcher: flaky, url: 'https://catalogue.internal/ingest', token: DIRECT }), { result: 'retry', detail: 'timeout' });
  const retried = await deliver(rec, { fetcher: flaky, url: 'https://catalogue.internal/ingest', token: DIRECT });
  assert.equal(retried.result, 'applied'); assert.equal(retried.detail, 'unchanged'); assert.equal(retried.listing.id, id);
  // Not live until the snapshot carries it, then live at that revision.
  assert.equal(verifyLive((await siteRows().catch(() => [])).find(r => r.id === id) ?? null, { id, revision: 1, expect: 'published' }), false);
  const status = (await call('GET', '/direct/status?ids=' + id, DIRECT)).body.listings[0];
  assert.equal(status.published_live, false);
  await rebuild(env, NOW());
  assert.equal((await call('GET', '/direct/status?ids=' + id, DIRECT)).body.listings[0].published_live, true);
  assert.equal(verifyLive((await siteRows()).find(r => r.id === id), { id, revision: 1, expect: 'published' }), true);
  assert.equal(verifyLive((await siteRows()).find(r => r.id === id), { id, revision: 2, expect: 'published' }), false, 'an older revision is not the expected one');
  // A withdrawal is live once the site no longer serves it.
  assert.equal((await deliver(record({ revision: 2, availability: 'filled' }), { fetcher, url: 'https://catalogue.internal/ingest', token: DIRECT })).result, 'applied');
  await rebuild(env, NOW());
  assert.equal(verifyLive((await siteRows()).find(r => r.id === id) ?? null, { id, revision: 2, expect: 'withdrawn' }), true);
  assert.equal((await call('GET', '/direct/status?ids=' + id, DIRECT)).body.listings[0].withdrawn_live, true);
  // Classification and back-off.
  assert.equal(classifyDelivery({ http: 401, body: {} }).result, 'failed');
  assert.equal(classifyDelivery({ http: 503, body: {} }).result, 'retry');
  assert.equal(classifyDelivery({ http: 200, body: { results: [{ outcome: 'needs_review', candidates: [{ id }] }] } }).result, 'needs_review');
  assert.equal(classifyDelivery({ http: 200, body: { results: [{ outcome: 'rejected:revision_conflict' }] } }).detail, 'rejected:revision_conflict');
  const t0 = '2026-12-01T12:00:00.000Z';
  let state = { state: 'pending', attempts: 0 };
  for (let i = 1; i <= FAILING_AFTER_ATTEMPTS; i++) state = deliveryStep(state, { result: 'retry', detail: 'http_503' }, t0);
  assert.equal(state.failing, true); assert.equal(state.next_attempt_at, nextAttemptAt(FAILING_AFTER_ATTEMPTS, t0));
  state = deliveryStep(state, { result: 'applied' }, t0);
  assert.equal(state.state, 'awaiting_verification');
  assert.equal(deliveryStep(state, { verified: false }, addDays(t0, 1)).detail, 'not_live_after_delivery');
  assert.equal(deliveryStep(state, { verified: true }, t0).state, 'live');
});

test('after a rollback to a catalogue that did not know direct listings, the next rebuild restores them and the next revision restores their content', async t => {
  const { send, row, env, db, call } = setup(t);
  await call('POST', '/ingest', INGEST, { records: [producer(1)] });
  const id = (await send(record())).result.id; // contact only
  // What the previous catalogue version does to such a row: no web page, so "missing route";
  // and a discovering pipeline overwriting the visible fields of a listing it no longer owns.
  db.sqlite.prepare("UPDATE listings SET status='suppressed', status_reason='missing_route', title='Overwritten by an earlier version' WHERE id=?").run(id);
  const rebuilt = await rebuild(env, NOW());
  assert.equal(rebuilt.refreshed.restored, 1);
  assert.equal(row(id).status, 'published');
  assert.equal(row(id).title, 'Overwritten by an earlier version', 'visible fields need the next delivery');
  const redelivered = await send(record({ revision: 2 }));
  assert.equal(redelivered.result.outcome, 'changed');
  assert.equal(row(id).title, 'Rent-free food truck pitch at the Riverside charging hub');
  // A listing withdrawn for its own reasons stays withdrawn.
  await send(record({ revision: 3, availability: 'filled' }));
  assert.equal((await rebuild(env, NOW())).refreshed.restored, undefined);
  assert.equal(row(id).status_reason, 'direct_filled');
});

test('a row an earlier catalogue version created for a taken-over page never takes the discovering record back', async t => {
  const { send, row, byKey, call, db } = setup(t);
  await call('POST', '/ingest', INGEST, { records: [producer(7, { event_name: 'Riverside Makers Market', source_url: 'https://riverside-makers.co.uk/apply' })] });
  const found = byKey('GB|riverside-makers.co.uk/apply|');
  await send(record({ submission_id: 'ds_fixture_prod', listing_id: found.id, title: 'Riverside Makers Market', website: 'https://riverside-makers.co.uk/apply' }));
  // What the earlier version did during a rollback: a second row under the producer's own id.
  db.sqlite.prepare("INSERT INTO listings (id,url_key,title_key,country,kind,title,application_state,source_url,application_url,sells,origin,origin_ref,review,status,status_reason,content_hash,first_seen_at,last_seen_at,last_changed_at,next_check_at) VALUES ('ent_" + 'e'.repeat(32) + "',?,'x','GB','evergreen','Riverside Makers Market','ROLLING','https://riverside-makers.co.uk/apply','https://riverside-makers.co.uk/apply','[]','producer',?,'auto','suppressed','not_open_to_traders','h',?,?,?,?)")
    .run(found.url_key, producer(7).opportunity_id, NOW(), NOW(), NOW(), NOW());
  const taken = row(found.id), stray = row('ent_' + 'e'.repeat(32));
  const again = await call('POST', '/ingest', INGEST, { records: [producer(7, { event_name: 'Riverside Makers Market', source_url: 'https://riverside-makers.co.uk/apply' })] });
  assert.equal(again.body.accepted.superseded, 1);
  assert.deepEqual(row(found.id), taken);
  assert.deepEqual(row('ent_' + 'e'.repeat(32)), stray, 'the stray row is not revived');
});

// D5 (25 Nov 2026), released to the live catalogue on 18 Dec 2026: a closed direct listing needs no route. Its closing
// record carries no enquiry contact (removed for data protection) and may have no web address; it must still be applied,
// or the listing would stay on the site.
test('D5: a listing whose only route is the enquiry contact can still be paused, filled or withdrawn; an open one still needs a route', async t => {
  const { send, row, call, env, siteRows } = setup(t);
  await call('POST', '/ingest', INGEST, { records: [producer(1)] });
  const ref = 'ds_fixture_d5', none = { name: null, email: null, phone: null };
  const id = (await send(record({ submission_id: ref }))).result.id;
  assert.equal(row(id).status, 'published');
  for (const [revision, availability] of [[2, 'unconfirmed'], [4, 'filled'], [6, 'withdrawn']]) {
    const closed = await send(record({ submission_id: ref, revision, availability, contact: none }));
    assert.equal(closed.result.status, 'suppressed', availability); assert.equal(closed.result.reason, 'direct_' + availability);
    await rebuild(env, NOW());
    assert.ok(!(await siteRows()).some(r => r.id === id), availability + ' is not served');
    if (revision < 6) assert.equal((await send(record({ submission_id: ref, revision: revision + 1 }))).result.status, 'published');
  }
  const open = await send(record({ submission_id: 'ds_fixture_d5_open', contact: none }));
  assert.match(JSON.stringify(open.result), /missing_route/);
});
