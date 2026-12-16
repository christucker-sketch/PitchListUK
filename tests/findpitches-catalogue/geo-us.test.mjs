// US locations for catalogue listings (geo-us.mjs, 16 Dec 2026): conservative, non-destructive, idempotent, resumable,
// auditable. Local Census data only; no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { openCatalogue } from '../../operations/findpitches-catalogue/local.mjs';
import { upsertListing } from '../../platform/findpitches-catalogue/store.mjs';
import { buildSnapshot } from '../../platform/findpitches-catalogue/snapshot.mjs';
import { assignUS, usPlacement } from '../../platform/findpitches-catalogue/geo-us.mjs';

const NOW = '2026-12-16T18:00:00.000Z', LATER = '2026-12-16T18:30:00.000Z', LATEST = '2026-12-16T19:00:00.000Z';
const listing = (n, extra = {}) => ({ country: 'US', title: `Spring vendor fair ${n} application`, organiser: 'Fair Association', organiser_type: 'organiser',
  application_state: 'ROLLING', source_url: `https://fair${n}.example.org/vendors`, origin: 'producer', origin_ref: `US-${n}`, source_checked_at: '2026-12-10T12:00:00.000Z', ...extra });
const setup = t => { const db = openCatalogue(); t.after(() => db.close()); return db; };
const row = (db, id) => ({ ...db.sqlite.prepare('SELECT lat, lng, coordinate_precision AS p, region, region_code FROM listings WHERE id=?').get(id) });
const events = (db, id) => db.sqlite.prepare("SELECT detail FROM listing_events WHERE listing_id=? AND kind='geo_us' ORDER BY id").all(id).map(e => JSON.parse(e.detail));
const queue = (db, id) => { const q = db.sqlite.prepare('SELECT reason, status FROM location_enrichment WHERE listing_id=?').get(id); return q ? { ...q } : null; };

test('ZIP and city placements, state filling, conflicts and gaps queued (not discarded), every read logged with what it replaced', async t => {
  const db = setup(t);
  const zip = await upsertListing(db, listing(1, { location: '1301 2nd Avenue South, Minneapolis, Minnesota 55404, United States', locality: 'Minneapolis' }), NOW);
  const city = await upsertListing(db, listing(2, { location: '80 Fort Adams Dr, Newport, Rhode Island', locality: 'Newport', region: 'Rhode Island', region_code: 'RI' }), NOW);
  const stateOnly = await upsertListing(db, listing(3, { location: 'Minnesota' }), NOW);
  const conflict = await upsertListing(db, listing(4, { location: 'Main St, Middletown, PA 30022, United States' }), NOW);
  const form = await upsertListing(db, listing(5, {}), NOW);
  const ambiguous = await upsertListing(db, listing(6, { locality: 'Springfield' }), NOW);
  const s = await assignUS(db, NOW);
  assert.deepEqual([s.read, s.placed_zip, s.placed_city, s.state_filled, s.queued.no_location, s.queued.no_point, s.queued.conflict], [6, 1, 1, 2, 2, 1, 1]);
  assert.deepEqual(row(db, zip.id), { lat: 44.962, lng: -93.261, p: 'postcode', region: 'Minnesota', region_code: 'MN' }, 'the ZIP fills the missing state');
  assert.deepEqual(row(db, city.id), { lat: 41.477, lng: -71.32, p: 'town', region: 'Rhode Island', region_code: 'RI' });
  assert.deepEqual(row(db, stateOnly.id), { lat: null, lng: null, p: null, region: 'Minnesota', region_code: 'MN' });
  assert.deepEqual(row(db, conflict.id), { lat: null, lng: null, p: null, region: null, region_code: null }, 'a Georgia ZIP in a Pennsylvania address is not used');
  assert.deepEqual(row(db, ambiguous.id).p, null, 'a city with no state is never guessed');
  assert.deepEqual(queue(db, form.id), { reason: 'no_location', status: 'open' }); assert.deepEqual(queue(db, ambiguous.id), { reason: 'no_location', status: 'open' });
  assert.deepEqual(queue(db, conflict.id), { reason: 'conflict', status: 'open' }); assert.deepEqual(queue(db, stateOnly.id), { reason: 'no_point', status: 'open' });
  assert.equal(queue(db, zip.id), null);
  assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS n FROM listings WHERE status='published' AND country='US'").get().n, 6, 'nothing suppressed or deleted');
  const e = events(db, zip.id)[0];
  assert.deepEqual([e.outcome, e.place, e.precision, e.source, e.state_filled], ['zip', 'ZIP 55404', 'postcode', 'us-census-2024', 'MN']);
  assert.deepEqual(e.was, [null, null, null]); assert.deepEqual(e.was_state, [null, null]);
  // The snapshot carries the approximate position and its precision to the site.
  const { snapshot } = await buildSnapshot(db, NOW), item = snapshot.items.find(i => i.id === city.id);
  assert.deepEqual([item.lat, item.lng, item.coordinate_precision, item.region_code], [41.477, -71.32, 'town', 'RI']);
});

test('idempotent and resumable: a second run reads nothing; a write cap defers the rest to later runs', async t => {
  const db = setup(t);
  for (let i = 1; i <= 5; i++) await upsertListing(db, listing(i, { location: `Hall ${i}, Austin, TX 78701, United States` }), NOW);
  const first = await assignUS(db, NOW, { maxWrites: 2 });
  assert.deepEqual([first.read, first.deferred], [2, 3]);
  const second = await assignUS(db, LATER, { maxWrites: 2 });
  assert.deepEqual([second.read, second.deferred], [2, 1]);
  const third = await assignUS(db, LATEST, { maxWrites: 2 });
  assert.deepEqual([third.read, third.deferred], [1, 0]);
  // A ZIP filled the state, so each listing's text changed once: one confirming read each, then stable.
  await assignUS(db, LATEST, { maxWrites: 10 });
  const settled = await assignUS(db, LATEST, { maxWrites: 10 });
  assert.deepEqual([settled.waiting, settled.read], [0, 0]);
  assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS n FROM listings WHERE coordinate_precision='postcode'").get().n, 5);
});

test('non-destructive: venue and address positions and existing states are never changed; dry runs write nothing', async t => {
  const db = setup(t);
  const venue = await upsertListing(db, listing(1, { location: 'Fort Adams, Newport, RI 02840, United States', lat: 41.4787, lng: -71.3397, coordinate_precision: 'venue' }), NOW);
  const stated = await upsertListing(db, listing(2, { location: 'Hall, Austin, Texas', region: 'Texas', region_code: 'TX' }), NOW);
  const plan = await assignUS(db, NOW, { dryRun: true });
  assert.equal(plan.read, 1, 'the venue is not even read'); assert.equal(plan.placed_city, 1);
  assert.deepEqual(row(db, stated.id).p, null, 'a dry run writes nothing'); assert.equal(events(db, stated.id).length, 0);
  await assignUS(db, NOW);
  assert.deepEqual(row(db, venue.id), { lat: 41.4787, lng: -71.3397, p: 'venue', region: null, region_code: null });
  assert.deepEqual([row(db, stated.id).region, row(db, stated.id).region_code, row(db, stated.id).p], ['Texas', 'TX', 'town']);
  assert.deepEqual(usPlacement({ region_code: 'TX', region: 'Texas' }, { outcome: 'zip', lat: 1, lng: 2, precision: 'postcode', state: 'TX' }), { lat: 1, lng: 2, coordinate_precision: 'postcode' });
});

test('a changed location is read again: a point we set is cleared when the text no longer names a place, and the queue follows', async t => {
  const db = setup(t);
  const a = await upsertListing(db, listing(1, { location: 'Hall, Austin, TX 78701, United States' }), NOW);
  await assignUS(db, NOW); await assignUS(db, NOW);
  assert.equal(row(db, a.id).p, 'postcode');
  db.sqlite.prepare("UPDATE listings SET location='To be announced', region=NULL, region_code=NULL WHERE id=?").run(a.id);
  await assignUS(db, LATER);
  assert.deepEqual([row(db, a.id).lat, row(db, a.id).p], [null, null]);
  const last = events(db, a.id).at(-1); assert.equal(last.outcome, 'none'); assert.deepEqual(last.was.slice(2), ['postcode']);
  assert.deepEqual(queue(db, a.id), { reason: 'no_location', status: 'open' });
  db.sqlite.prepare("UPDATE listings SET location='Hall, Austin, TX 78701, United States' WHERE id=?").run(a.id);
  const back = await assignUS(db, LATEST);
  assert.equal(back.resolved, 1); assert.deepEqual(queue(db, a.id), { reason: 'no_location', status: 'resolved' }); assert.equal(row(db, a.id).p, 'postcode');
});

test('provenance: the producer evidence for a place is kept with the listing (outside the content hash)', async () => {
  const { producerRecord } = await import('../../platform/findpitches-catalogue/importers.mjs');
  const rec = { country_code: 'US', event_name: 'Fair', source_url: 'https://fair.example.org/', discovery_source: 'organiser_site', discovery_source_detail: 'usda_farmers_market', discovery_strategy: 'entity_seed_crawl', geography_basis: ['platform_place_line', 'postcode x2'], opportunity_id: 'op_1' };
  assert.equal(producerRecord(rec).discovery_detail, 'usda_farmers_market / entity_seed_crawl / geo: platform_place_line, postcode x2');
  assert.equal(producerRecord({ ...rec, geography_basis: [] }).discovery_detail, 'usda_farmers_market / entity_seed_crawl');
  const { CONTENT_FIELDS } = await import('../../platform/findpitches-catalogue/model.mjs');
  assert.ok(!CONTENT_FIELDS.includes('discovery_detail'));
});
