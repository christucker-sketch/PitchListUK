// Town-level locations for UK listings (geo-town.mjs): the matching rules, and the
// catalogue step that stores and caches them. No network: postcodes.io answers are
// fixtures in the shape it returns.
import test from 'node:test';
import assert from 'node:assert/strict';
import { openCatalogue } from '../../operations/findpitches-catalogue/local.mjs';
import { upsertListing } from '../../platform/findpitches-catalogue/store.mjs';
import { buildSnapshot } from '../../platform/findpitches-catalogue/snapshot.mjs';
import { readLocation, resolveListing, placement, assignTowns, key } from '../../platform/findpitches-catalogue/geo-town.mjs';

const NOW = '2026-11-26T17:00:00.000Z', LATER = '2026-11-26T17:30:00.000Z';
const P = (name_1, local_type, county_unitary, region, latitude, longitude, extra = {}) =>
  ({ code: 'osgb' + name_1.length + latitude, name_1, name_2: null, local_type, county_unitary, county_unitary_type: extra.type ?? 'County', district_borough: extra.district ?? null, region, country: extra.country ?? 'England', latitude, longitude });
const PLACES = {
  braintree: [P('Braintree', 'Town', 'Essex', 'Eastern', 51.878, 0.553)],
  brighton: [P('Brighton', 'City', 'The City of Brighton and Hove', 'South East', 50.829, -0.137, { type: 'UnitaryAuthority' })],
  'tunbridge wells': [P('Royal Tunbridge Wells', 'Town', 'Kent', 'South East', 51.132, 0.263)],
  guildford: [P('Guildford', 'Suburban Area', 'Cornwall', 'South West', 50.2, -5.4, { type: 'UnitaryAuthority' }), P('Guildford', 'Town', 'Surrey', 'South East', 51.236, -0.574)],
  lyndhurst: [P('Lyndhurst', 'Suburban Area', null, 'North East', 54.9, -1.6), P('Lyndhurst', 'Village', 'Hampshire', 'South East', 50.872, -1.575)],
  beckenham: [P('Beckenham', 'Other Settlement', 'Greater London', 'London', 51.408, -0.025, { type: 'GreaterLondonAuthority' })],
  acton: [P('Acton', 'Town', 'Suffolk', 'Eastern', 52.07, 0.76), P('Acton', 'Other Settlement', 'Greater London', 'London', 51.508, -0.271, { type: 'GreaterLondonAuthority' })],
  'high street': [P('High Street', 'Hamlet', 'Kent', 'South East', 51.1, 0.5)],
  'henley on thames': [P('Henley-on-Thames', 'Town', 'Oxfordshire', 'South East', 51.536, -0.902)],
  faversham: [P('Faversham', 'Town', 'Kent', 'South East', 51.315, 0.892)],
  maidstone: [P('Maidstone', 'Town', 'Kent', 'South East', 51.272, 0.522)],
};
const lookups = { places: n => PLACES[n] ?? [], postcode: pc => (pc === 'TN87NG' ? { latitude: 51.19, longitude: 0.13 } : null) };
const where = location => resolveListing({ location }, lookups);

test('reads the town from the listing\'s own location, with the county as evidence', () => {
  assert.deepEqual(readLocation({ location: 'Cressing Temple Barns, Braintree, Essex' }).counties, ['essex']);
  assert.equal(readLocation({ location: 'Cressing Temple Barns, Braintree, Essex' }).names[0], 'braintree');
  const town = where('Cressing Temple Barns, Braintree, Essex');
  assert.equal(town.outcome, 'town'); assert.equal(town.precision, 'town'); assert.equal(town.label, 'Braintree, Essex'); assert.equal(town.by, 'county');
  // A unitary council (Brighton and Hove) is checked by its region against the county given.
  assert.equal(where('Jubilee Square, Brighton, East Sussex').label, 'Brighton, The City of Brighton and Hove');
  // Ordnance Survey's official form of a shortened name.
  assert.equal(where('One Warwick Park Hotel, Tunbridge Wells, Kent').label, 'Royal Tunbridge Wells, Kent');
  // A London borough given its old county; a district narrowed by "London".
  assert.equal(where('Venue 28, Beckenham, Kent').label, 'Beckenham, Greater London');
  assert.equal(where('Acton, London').label, 'Acton, Greater London');
  // The name in front of a venue word.
  assert.equal(where('Henley-on-Thames Town Hall, Henley, England').label, 'Henley-on-Thames, Oxfordshire');
});

test('never guesses: ambiguous names, roads, counties, regions and missing locations get no point', () => {
  // Without a county: the one town among smaller places of that name, but not a choice between villages.
  assert.equal(where('Guildford Guildhall, Guildford, England').label, 'Guildford, Surrey');
  assert.equal(where('Lyndhurst Community Centre, Lyndhurst, England').outcome, 'ambiguous');
  // A road is not matched to a hamlet of the same name.
  assert.equal(where('High Street, Kent').outcome, 'unresolved');
  // The county disagrees with every place of that name.
  assert.equal(where('Braintree, Kent').outcome, 'conflict');
  assert.equal(where('Hampshire / South East England').outcome, 'county_only');
  assert.equal(where('London, England').outcome, 'region_wide');
  assert.equal(where('Scotland').outcome, 'region_wide');
  assert.equal(where('Location not given').outcome, 'no_location');
  assert.equal(where('').outcome, 'no_location');
});

test('a full postcode in the location is used first; an invalid one falls back to the town', () => {
  const pc = where('Hever Castle, Edenbridge TN8 7NG, Kent');
  assert.deepEqual([pc.outcome, pc.precision, pc.lat, pc.lng], ['postcode', 'postcode', 51.19, 0.13]);
  assert.equal(where('Faversham ME13 0ZZ, Kent').label, 'Faversham, Kent');
  // Not looked up yet: the caller is asked to fetch it.
  assert.deepEqual(resolveListing({ location: 'Maidstone, Kent' }, { places: () => undefined, postcode: () => undefined }), { outcome: 'pending', need: { place: 'maidstone' } });
});

test('older points: unsupported ones are removed, region-wide ones leave radius search, the rest stay', () => {
  const row = (id, extra) => ({ id, lat: 51.5, lng: -0.1, coordinate_precision: 'place', ...extra });
  assert.deepEqual(placement(row('ent_0d2ce4aafb86dcbcefce4d4c51de8f6f'), { outcome: 'region_wide' }), { lat: null, lng: null, coordinate_precision: null });
  // Region-wide only at a generic region centre (central London); a venue point from the title (Borough Market) stays.
  assert.deepEqual(placement(row('ent_x', { lat: 51.5072, lng: -0.1276 }), { outcome: 'region_wide' }), { lat: 51.5072, lng: -0.1276, coordinate_precision: 'area' });
  assert.equal(placement(row('ent_x', { lat: 51.5055, lng: -0.0910 }), { outcome: 'region_wide' }), null);
  assert.equal(placement(row('ent_x'), { outcome: 'county_only' }), null);
  assert.deepEqual(placement(row('ent_x'), { outcome: 'town', lat: 51.3, lng: 0.9, precision: 'town' }), { lat: 51.3, lng: 0.9, coordinate_precision: 'town' });
  // A county centre is never replaced by anything but a real town.
  assert.equal(placement({ id: 'ent_y', lat: 51.27, lng: 0.52, coordinate_precision: 'area' }, { outcome: 'county_only' }), null);
  // A point we placed, whose location text changed and no longer names a place, is removed.
  assert.deepEqual(placement({ id: 'ent_z', lat: 51.3, lng: 0.9, coordinate_precision: 'town' }, { outcome: 'unresolved' }), { lat: null, lng: null, coordinate_precision: null });
});

// The catalogue step against a real (local) catalogue database.
const listing = (n, location, extra = {}) => ({
  country: 'GB', title: `Christmas market ${n} trader application`, organiser: 'Town Council', organiser_type: 'council', location,
  application_state: 'ROLLING', source_url: `https://council${n}.example.gov.uk/market`, origin: 'mk1', origin_ref: `OPP-T${n}`, source_checked_at: '2026-11-20T12:00:00.000Z', ...extra,
});
function fakeFetch(calls, { down = false } = {}) {
  return async url => {
    calls.push(url);
    if (down) return new Response('busy', { status: 503 });
    const u = new URL(url);
    if (u.pathname === '/places') { const name = key(u.searchParams.get('q')); return Response.json({ status: 200, result: PLACES[name] ?? null }); }
    const pc = decodeURIComponent(u.pathname.split('/').pop());
    return pc === 'TN87NG' ? Response.json({ status: 200, result: { latitude: 51.19, longitude: 0.13, country: 'England' } }) : Response.json({ status: 404, error: 'Invalid postcode' }, { status: 404 });
  };
}
const setup = t => { const db = openCatalogue(); t.after(() => db.close()); return db; };
const coords = (db, id) => ({ ...db.sqlite.prepare('SELECT lat, lng, coordinate_precision AS p FROM listings WHERE id=?').get(id) });

test('the catalogue step stores towns once, caches every lookup, and survives re-imports', async t => {
  const db = setup(t);
  const a = await upsertListing(db, listing(1, 'Cressing Temple Barns, Braintree, Essex'), NOW);
  const b = await upsertListing(db, listing(2, 'Corn Exchange, Braintree, Essex'), NOW);
  const c = await upsertListing(db, listing(3, 'Hever Castle, Edenbridge TN8 7NG, Kent'), NOW);
  const d = await upsertListing(db, listing(4, 'Kent'), NOW);
  const e = await upsertListing(db, listing(5, 'Location not given'), NOW);
  const calls = [];
  const first = await assignTowns(db, NOW, { fetcher: fakeFetch(calls) });
  assert.deepEqual([first.read, first.placed, first.cleared], [5, 3, 0]);
  assert.deepEqual(coords(db, a.id), { lat: 51.878, lng: 0.553, p: 'town' });
  assert.deepEqual(coords(db, b.id), { lat: 51.878, lng: 0.553, p: 'town' });
  assert.deepEqual(coords(db, c.id), { lat: 51.19, lng: 0.13, p: 'postcode' });
  assert.deepEqual(coords(db, d.id), { lat: null, lng: null, p: null }); // county only: no point
  assert.deepEqual(coords(db, e.id), { lat: null, lng: null, p: null });
  // Braintree was asked for once for both listings, and the postcode once.
  assert.equal(calls.filter(u => u.includes('places?q=braintree')).length, 1);
  assert.equal(calls.filter(u => u.includes('/postcodes/')).length, 1);
  const event = JSON.parse(db.sqlite.prepare("SELECT detail FROM listing_events WHERE listing_id=? AND kind='geo'").get(a.id).detail);
  assert.deepEqual([event.outcome, event.place, event.source, event.precision], ['town', 'Braintree, Essex', 'os-open-names', 'town']);
  // The previous coordinates are kept, so a rollback can restore each listing exactly.
  assert.deepEqual(event.was, [null, null, null]);

  // The next run (and every rebuild after it) asks nothing and writes nothing.
  const again = [];
  assert.deepEqual(await assignTowns(db, LATER, { fetcher: fakeFetch(again) }), { waiting: 0, read: 0, placed: 0, cleared: 0, region_wide: 0, lookups: 0, deferred: 0 });
  assert.equal(again.length, 0);

  // A re-import without coordinates keeps them, and does not count as a change (the content hash is consistent).
  const redelivered = await upsertListing(db, listing(1, 'Cressing Temple Barns, Braintree, Essex'), LATER);
  assert.equal(redelivered.outcome, 'unchanged');
  assert.deepEqual(coords(db, a.id), { lat: 51.878, lng: 0.553, p: 'town' });

  // The snapshot (and so the site, its map and the PitchList export) carries the town point.
  const { snapshot } = await buildSnapshot(db, LATER);
  const item = snapshot.items.find(i => i.id === a.id);
  assert.deepEqual([item.lat, item.lng, item.coordinate_precision], [51.878, 0.553, 'town']);

  // A changed location is read again: a new town, or no point at all.
  await upsertListing(db, listing(1, 'Guildhall, Faversham, Kent'), LATER);
  await upsertListing(db, listing(2, 'Somewhere in Kent'), LATER);
  const third = await assignTowns(db, LATER, { fetcher: fakeFetch([]) });
  assert.deepEqual([third.read, third.placed, third.cleared], [2, 1, 1]);
  assert.deepEqual(coords(db, a.id), { lat: 51.315, lng: 0.892, p: 'town' });
  assert.deepEqual(coords(db, b.id), { lat: null, lng: null, p: null });
});

test('postcodes.io unavailable: nothing is cached or recorded, the run carries on, the next run catches up', async t => {
  const db = setup(t);
  const a = await upsertListing(db, listing(1, 'Braintree, Essex'), NOW);
  const down = await assignTowns(db, NOW, { fetcher: fakeFetch([], { down: true }) });
  assert.deepEqual([down.read, down.deferred, down.lookups], [0, 1, 1]);
  assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS n FROM catalogue_meta WHERE key LIKE 'geo:%'").get().n, 0);
  assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS n FROM listing_events WHERE kind='geo'").get().n, 0);
  const up = await assignTowns(db, LATER, { fetcher: fakeFetch([]) });
  assert.equal(up.placed, 1);
  assert.equal(coords(db, a.id).p, 'town');
});

test('limits: lookups and writes per run are capped; the rest wait for the next run', async t => {
  const db = setup(t);
  for (const [i, town] of [['1', 'Braintree'], ['2', 'Faversham'], ['3', 'Maidstone']]) await upsertListing(db, listing(i, `Hall, ${town}, Kent`), NOW);
  const capped = await assignTowns(db, NOW, { fetcher: fakeFetch([]), maxLookups: 1 });
  assert.equal(capped.lookups, 1); assert.equal(capped.deferred, 2);
  const rest = await assignTowns(db, LATER, { fetcher: fakeFetch([]) });
  // Braintree is not in Kent (conflict, no point); Faversham and Maidstone are.
  assert.equal(rest.read, 2);
  assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS n FROM listings WHERE coordinate_precision='town'").get().n, 2);
  const writesCapped = await openCatalogue();
  t.after(() => writesCapped.close());
  for (const i of ['1', '2', '3']) await upsertListing(writesCapped, listing(i, 'Hall, Maidstone, Kent'), NOW);
  assert.equal((await assignTowns(writesCapped, NOW, { fetcher: fakeFetch([]), maxWrites: 2 })).deferred, 1);
});
