// UK postcode search on findpitches.com (approved 26 Nov 2026): a postcode is the origin; listings with a town,
// postcode or venue location are filtered by radius and sorted nearest first, with approximate straight-line
// distances; the map uses exactly the same locations; county, region-wide and unplaced listings are never "nearby".
// No network: postcodes.io answers are fixtures.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { postcodeCandidates, looksLikePostcode, resolvePostcode, distanceKm } from '../../platform/findpitches-v3/uk-postcode.mjs';
import { search, countSearch, markets } from '../../platform/findpitches-v3/customer-catalogue.mjs';
import worker from '../../platform/findpitches-v3/customer-worker.mjs';
import { openLocalD1 } from '../../operations/findpitches-v3/local-d1.mjs';

const NOW = '2026-11-26T18:00:00.000Z';
// postcodes.io as fixtures: ME15 6DA (Maidstone), TN8 5JT (Edenbridge), the ME15 district; anything else unknown.
const PC = { 'postcodes/ME156DA': [51.2646, 0.5276], 'postcodes/TN85JT': [51.1955, 0.0647], 'outcodes/ME15': [51.256, 0.54], 'postcodes/BT11AA': [54.597, -5.93] };
const postcodesIo = ({ down = false } = {}) => async url => {
  if (down) throw new TypeError('fetch failed');
  const hit = PC[new URL(url).pathname.slice(1)];
  return hit ? Response.json({ status: 200, result: { latitude: hit[0], longitude: hit[1] } }) : Response.json({ status: 404, error: 'Invalid postcode' }, { status: 404 });
};

test('postcodes: any spacing or case; a partial postcode is its district; a town name is not a postcode', async () => {
  for (const v of ['me15 6da', 'ME156DA', '  ME15   6DA ', 'Me15 6dA']) assert.deepEqual(postcodeCandidates(v), [{ type: 'postcodes', value: 'ME156DA' }, { type: 'outcodes', value: 'ME15' }]);
  assert.deepEqual(postcodeCandidates('ME15 6'), [{ type: 'outcodes', value: 'ME15' }]);
  // A district, with PitchList's fallback to the shorter district only if the first is unknown.
  assert.deepEqual(postcodeCandidates('me15'), [{ type: 'outcodes', value: 'ME15' }, { type: 'outcodes', value: 'ME1' }]);
  for (const v of ['Maidstone', 'Kent', 'Royal Tunbridge Wells', '', 'ME15 6DA Kent']) assert.equal(looksLikePostcode(v), false, v);
  const p = await resolvePostcode('me15 6da', postcodesIo());
  assert.deepEqual(p, { kind: 'point', label: 'ME15 6DA', query: 'me15 6da', lat: 51.2646, lng: 0.5276, precision: 'postcode' });
  // A postcode unknown to postcodes.io falls back to its district, as on PitchList.
  assert.deepEqual([(await resolvePostcode('ME15 9ZZ', postcodesIo())).label, (await resolvePostcode('ME15 9ZZ', postcodesIo())).precision], ['ME15', 'postcode_district']);
  // Northern Ireland postcodes work (postcodes.io covers them).
  assert.equal((await resolvePostcode('BT1 1AA', postcodesIo())).lat, 54.597);
  await assert.rejects(resolvePostcode('ZZ9 9ZZ', postcodesIo()), e => e.code === 'postcode_not_found' && e.status === 400);
  await assert.rejects(resolvePostcode('ME15 6DA', postcodesIo({ down: true })), e => e.code === 'postcode_lookup_unavailable' && e.status === 503);
  await assert.rejects(resolvePostcode('ME15 6DA', async () => new Response('busy', { status: 502 })), e => e.code === 'postcode_lookup_unavailable');
  assert.ok(Math.abs(distanceKm({ lat: 51.2646, lng: 0.5276 }, { lat: 51.315, lng: 0.892 }) - 25.9) < 0.3); // Maidstone -> Faversham
});

const row = (id, precision, lat, lng, extra = {}) => ({ id, market: 'GB', title: 'Market ' + id, type: 'market',
  location: { region_id: 'gb/kent', label: id + ', Kent', precision, lat, lng }, organiser: { name: 'Council', type: 'council' },
  dates: { start: extra.start ?? '2026-12-05', end: extra.start ?? '2026-12-05' }, checked: { last_checked: NOW }, sells: [], _restricted: { source_domain: 'example.org' } });
const ROWS = [
  row('faversham', 'town', 51.315, 0.892),          // 26 km from ME15 6DA
  row('maidstone', 'town', 51.272, 0.522),          // 1 km
  row('edenbridge', 'postcode', 51.19, 0.13, { start: '2026-12-01' }), // 29 km
  row('sheffield', 'place', 53.381, -1.47),         // an older town point, far away
  row('kent-wide', 'area', 51.2787, 0.5217),        // a county centre: never a distance
  row('scotland', 'area', 55.95, -3.19),            // region-wide: never a distance
  row('nowhere', 'unknown', null, null, { start: '2026-11-30' }),
];
const ME15 = { kind: 'point', label: 'ME15 6DA', lat: 51.2646, lng: 0.5276, precision: 'postcode' };

test('radius search: only placed listings within the radius, nearest first, approximate distances; the map matches', () => {
  const r = search(ROWS, { market: 'GB', q: 'ME15 6DA', radius_km: '40' }, null, NOW, ME15);
  assert.equal(r.location.kind, 'point');
  assert.equal(r.sort, 'nearest');
  assert.deepEqual(r.results.map(o => o.id), ['maidstone', 'faversham', 'edenbridge']);
  assert.deepEqual(r.results.map(o => Math.round(o.distance_km)), [1, 26, 29]);
  // The map shows the same placed listings, each marked approximate (town or postcode), none for counties or regions.
  assert.deepEqual(r.map_points.map(p => [p.id, p.approximate]), [['maidstone', true], ['faversham', true], ['edenbridge', true]]);
  assert.equal(countSearch(ROWS, { market: 'GB', q: 'ME15 6DA', radius_km: '40' }, NOW, ME15), 3);
  // A smaller radius narrows; soonest first is still available.
  assert.deepEqual(search(ROWS, { market: 'GB', q: 'ME15 6DA', radius_km: '16.1' }, null, NOW, ME15).results.map(o => o.id), ['maidstone']);
  assert.deepEqual(search(ROWS, { market: 'GB', q: 'ME15 6DA', radius_km: '40', sort: 'soonest' }, null, NOW, ME15).results.map(o => o.id), ['edenbridge', 'faversham', 'maidstone']);
});

test('any distance from a postcode: every listing, placed ones nearest first, the rest after without a distance', () => {
  const r = search(ROWS, { market: 'GB', q: 'ME15 6DA', radius_km: 'any' }, null, NOW, ME15);
  assert.equal(r.total, ROWS.length);
  assert.deepEqual(r.results.slice(0, 4).map(o => o.id), ['maidstone', 'faversham', 'edenbridge', 'sheffield']);
  assert.deepEqual(r.results.slice(4).map(o => o.distance_km), [null, null, null]);
  assert.deepEqual(r.map_points.map(p => p.id).sort(), ['edenbridge', 'faversham', 'maidstone', 'sheffield']);
});

test('without a postcode, a UK search is exactly as before: the form distance and nearest first are ignored, not refused', () => {
  const county = search(ROWS, { market: 'GB', region: 'gb/kent' }, null, NOW);
  assert.equal(county.total, ROWS.length);
  assert.equal(county.results[0].distance_km, undefined);
  assert.equal(search(ROWS, { market: 'GB', q_text: 'faversham' }, null, NOW).total, 1);
  // The finder always sends its distance (default 50 mi) and may send nearest first: for a county, town, keyword or
  // empty search they change nothing.
  const plain = search(ROWS, { market: 'GB', region: 'gb/kent' }, null, NOW), ids = r => r.results.map(o => o.id);
  for (const extra of [{ radius_km: '80.5' }, { sort: 'nearest' }, { radius_km: '40', sort: 'nearest' }]) {
    const r = search(ROWS, { market: 'GB', region: 'gb/kent', ...extra }, null, NOW);
    assert.deepEqual([r.total, r.sort, ids(r), r.results[0].distance_km], [plain.total, plain.sort, ids(plain), undefined]);
  }
  assert.equal(search(ROWS, { market: 'GB', radius_km: '80.5' }, null, NOW).total, search(ROWS, { market: 'GB' }, null, NOW).total);
  assert.equal(countSearch(ROWS, { market: 'GB', q_text: 'faversham', radius_km: '40' }, NOW), 1);
  // Markets without postcode search still refuse a distance, as before.
  // The US has distance search too (16 Dec 2026): without a place it ignores the distance, like the UK. Canada has none.
  assert.equal(search(ROWS, { market: 'US', radius_km: '40' }, null, NOW).location.kind, 'none');
  assert.throws(() => search(ROWS, { market: 'CA', radius_km: '40' }, null, NOW), e => e.code === 'radius_unavailable');
  assert.throws(() => search(ROWS, { market: 'CA', sort: 'nearest' }, null, NOW), e => e.code === 'radius_unavailable');
  assert.throws(() => search(ROWS, { market: 'GB', q: 'ME15 6DA', radius_km: '-5' }, null, NOW, ME15), e => e.code === 'validation');
  // Only the UK has postcode search.
  assert.deepEqual(markets([]).filter(m => m.launch_status === 'live').map(m => [m.code, m.search.radius, m.search.geocoder]), [['GB', true, 'postcode'], ['US', true, 'zip']]);
});

// End to end through the site Worker: snapshot -> search API, with postcodes.io stubbed.
const item = (id, location, lat, lng, coordinate_precision, extra = {}) => ({ id, country: 'GB', kind: 'evergreen', type: 'market', title: 'Christmas market ' + id, organiser: 'Council', organiser_type: 'council',
  location, locality: null, region: 'Kent', region_code: null, lat, lng, coordinate_precision, event_start: null, event_end: null, application_deadline: null, application_state: 'ROLLING', sells: ['food'],
  source_url: `https://example.org/${id}`, application_url: `https://example.org/${id}/apply`, checked_at: '2026-11-20T12:00:00.000Z', ...extra });
const SNAPSHOT = { schema: 'findpitches-catalogue-snapshot-v1', built_at: '2026-11-26T17:30:00.000Z', day: '2026-11-26', count: 3, listings: 3, items: [
  item('ent_' + 'a'.repeat(32), 'Guildhall, Faversham, Kent', 51.315, 0.892, 'town'),
  item('ent_' + 'b'.repeat(32), 'Hever Castle, Edenbridge TN8 7NG, Kent', 51.19, 0.13, 'postcode'),
  item('ent_' + 'c'.repeat(32), 'Kent', 51.2787, 0.5217, 'area'),
] };
function env(t) {
  const db = openLocalD1(':memory:', { migrationsDirectory: new URL('../../operations/findpitches-v3/customer-production-migrations/', import.meta.url) });
  t.after(() => db.close());
  return { V3_CUSTOMER_DB: db, V3_CUSTOMER_MODE: 'production_public', V3_STRIPE_MODE: 'live', V3_PUBLIC_ENABLED: 'true', V3_PUBLIC_ORIGIN: 'https://findpitches.com', V3_SESSION_SECRET: 'fixture'.repeat(10),
    V3_READY_API: { fetch: async () => new Response('', { status: 500 }) }, CATALOGUE_SOURCE: 'snapshot', CATALOGUE_MAX_AGE_HOURS: '100000', CATALOGUE_KV: { get: async () => SNAPSHOT } };
}
async function api(t, path, fetcher = postcodesIo()) {
  const real = globalThis.fetch; globalThis.fetch = fetcher; t.after(() => { globalThis.fetch = real; });
  const res = await worker.fetch(new Request('https://findpitches.com/api/v3' + path, { headers: { 'user-agent': 'test' } }), env(t), { waitUntil() {} });
  return { status: res.status, body: await res.json() };
}

test('the API: a postcode finds nearby listings with distances and map points; errors say what went wrong', async t => {
  const r = await api(t, '/opportunities?market=GB&q=me15%206da&radius_km=40');
  assert.equal(r.status, 200);
  assert.deepEqual([r.body.location.kind, r.body.location.label, r.body.sort, r.body.total], ['point', 'ME15 6DA', 'nearest', 2]);
  assert.deepEqual(r.body.results.map(o => [o.location.precision, Math.round(o.distance_km)]), [['town', 26], ['postcode', 29]]);
  assert.deepEqual(r.body.map_points.map(p => [p.precision, p.approximate]), [['town', true], ['postcode', true]]);
  // Previews stay locked: no subscriber links.
  assert.ok(r.body.results.every(o => o.access.locked && o.access.application_url === null));
  assert.equal((await api(t, '/opportunities/count?market=GB&q=ME15%206DA&radius_km=40')).body.total, 2);
  assert.deepEqual((await api(t, '/geo/resolve?market=GB&q=ME15%206DA')).body.location.kind, 'point');
  const bad = await api(t, '/opportunities?market=GB&q=ZZ9%209ZZ&radius_km=40');
  assert.deepEqual([bad.status, bad.body.error], [400, 'postcode_not_found']);
  assert.match(bad.body.message, /could not find that postcode/);
  const down = await api(t, '/opportunities?market=GB&q=ME15%206DA&radius_km=40', postcodesIo({ down: true }));
  assert.deepEqual([down.status, down.body.error], [503, 'postcode_lookup_unavailable']);
  // A county or town name searches as before (no lookup at all).
  const kent = await api(t, '/opportunities?market=GB&q=Kent', async () => { throw new Error('no lookup expected'); });
  assert.deepEqual([kent.status, kent.body.location.kind, kent.body.total], [200, 'region', 3]);
  // ...also with the distance the finder always sends (the live regression of 26 November, 22:36-22:40 UTC, release 5fdbeaa3, rolled back).
  for (const path of ['/opportunities?market=GB&q=Kent&radius_km=80.5', '/opportunities?market=GB&radius_km=80.5&sort=nearest', '/opportunities?market=GB&q=Faversham&radius_km=40.2']) {
    const r = await api(t, path, async () => { throw new Error('no lookup expected'); });
    assert.equal(r.status, 200, path);
  }
  assert.equal((await api(t, '/opportunities?market=GB&q=Kent&radius_km=80.5')).body.total, 3);
  assert.equal((await api(t, '/opportunities/count?market=GB&q=Kent&radius_km=80.5')).body.total, 3);
});

test('a postcode that falls back to its district is shown as an approximate origin', async t => {
  const r = await api(t, '/opportunities?market=GB&q=ME15%209ZZ&radius_km=40');
  assert.equal(r.status, 200);
  assert.deepEqual([r.body.location.label, r.body.location.precision, r.body.location.query], ['ME15', 'postcode_district', 'ME15 9ZZ']);
  const finder = fs.readFileSync(new URL('../../web/findpitches-v3-web/public/assets/js/pages/finder.js', import.meta.url), 'utf8');
  assert.match(finder, /loc.precision==='postcode_district'/);
  assert.match(finder, /wasn’t found, so this searches from/);
  assert.match(finder, /postcode district, an approximate starting point/);
});
