// UK postcode search with FindPitches' town-level locations (approved 26 Nov 2026): town and postcode points from the
// hourly export count as place level, with their provenance; PitchList's own curated points stay; region-wide points
// (London, Scotland, Wales...) are never within a radius; an unknown postcode and an unreachable lookup are told apart.
// No network: postcodes.io answers are fixtures.
import assert from 'node:assert/strict';
import test from 'node:test';
import { EXPORT_KEY, EXPORT_SCHEMA, mergeCatalogue, toPitchListRow } from '../functions/_lib/findpitches-catalogue.mjs';
import { onRequestGet as search } from '../functions/api/customer-opportunities/search.js';

const TODAY = '2026-11-26';
const hex = n => n.toString(16).padStart(32, '0');
const fp = (n, location = {}, over = {}) => ({
  id: 'ent_' + hex(n), title: `Christmas Market ${n}`, type: 'market', kind: 'dated', organiser: { name: 'Town Council', type: 'council' },
  location: { label: 'Guildhall, Faversham, Kent', locality: null, region: 'Kent', region_name: 'Kent', lat: null, lng: null, precision: null, ...location },
  dates: { start: '2027-12-12', end: '2027-12-12', recurring: false, application_deadline: null }, application: { status: 'open_now', deadline: null }, fee: { text: null },
  sells: ['food'], notes: null, checked: { last_checked: '2026-11-20' }, application_url: `https://organiser.example.org/apply/${n}`, source_url: `https://organiser.example.org/events/${n}`, ...over });
const legacyRow = (id, over = {}) => ({ id, event_name: `PitchList listing ${id}`, organiser: 'Organiser', location: 'Somewhere', county: 'Kent', region: 'Kent', event_start: '', event_end: '',
  application_url: `https://legacy.example.org/${id}`, source_url: `https://legacy.example.org/${id}`, confidence: 'high', ...over });
const payload = (rows, over = {}) => ({ schema: EXPORT_SCHEMA, built_at: new Date(Date.now() - 3600000).toISOString(), catalogue_as_of: '2026-11-26T17:00:00.000Z', count: rows.length, rows, retired: [], ...over });
const filler = n => Array.from({ length: n }, (_, i) => fp(1000 + i));

test('town and postcode points are place level, with where they came from; county and region centres are not', () => {
  const town = toPitchListRow(fp(1, { lat: 51.315, lng: 0.892, precision: 'town' }), TODAY);
  assert.deepEqual([town.coordinate_precision, town.coordinate_source, town.latitude, town.area_confidence], ['place', 'findpitches-town', 51.315, 'inferred']);
  const pc = toPitchListRow(fp(2, { lat: 51.19, lng: 0.13, precision: 'postcode' }), TODAY);
  assert.deepEqual([pc.coordinate_precision, pc.coordinate_source], ['place', 'findpitches-postcode']);
  for (const precision of ['area', 'region', null]) {
    const r = toPitchListRow(fp(3, { lat: 51.27, lng: 0.52, precision }), TODAY);
    assert.deepEqual([r.coordinate_precision, r.latitude, r.longitude], ['', undefined, undefined], String(precision));
  }
});

test('PitchList keeps its own points and labels; a town from the listing itself replaces a looser older point', () => {
  const link = n => ({ application_url: `https://legacy.example.org/OPP-${n}`, source_url: `https://legacy.example.org/OPP-${n}` });
  const legacy = [
    // A curated venue point for a listing whose location field only says "London".
    legacyRow('OPP-1', { location: 'London', county: 'London', latitude: 51.5055, longitude: -0.091, coordinate_precision: 'place', coordinate_source: 'export-place-override', coordinate_label: 'Borough Market' }),
    // An older town point taken from the event name.
    legacyRow('OPP-2', { location: 'Kent', latitude: 51.359, longitude: 1.4394, coordinate_precision: 'place', coordinate_source: 'place-centroid', coordinate_label: 'Broadstairs' }),
    legacyRow('OPP-3', { location: 'Guildhall, Faversham, Kent', latitude: 51.2787, longitude: 0.5217, coordinate_precision: 'area', coordinate_source: 'area-centroid', coordinate_label: 'Kent' }),
  ];
  const rows = [
    fp(1, { label: 'London', region: 'London', region_name: 'London', lat: 51.5055, lng: -0.091, precision: 'place' }, link(1)),
    fp(2, { label: 'Kent', lat: 51.359, lng: 1.4394, precision: 'place' }, link(2)),
    fp(3, { lat: 51.315, lng: 0.892, precision: 'town' }, link(3)),
  ];
  const merged = new Map(mergeCatalogue(payload([...rows, ...filler(120)]), legacy, TODAY).rows.map(r => [r.id, r]));
  assert.deepEqual([merged.get('OPP-1').coordinate_label, merged.get('OPP-1').coordinate_source], ['Borough Market', 'export-place-override']);
  assert.deepEqual([merged.get('OPP-2').coordinate_label, merged.get('OPP-2').coordinate_source], ['Broadstairs', 'place-centroid']);
  // FindPitches' Faversham town centre replaces PitchList's Kent county centre.
  assert.deepEqual([merged.get('OPP-3').coordinate_precision, merged.get('OPP-3').coordinate_source, merged.get('OPP-3').latitude], ['place', 'findpitches-town', 51.315]);
});

// The search endpoint, with the export in KV and postcodes.io stubbed.
const PC = { 'postcodes/ME156DA': [51.2646, 0.5276], 'outcodes/ME15': [51.256, 0.54], 'postcodes/SE19SG': [51.5045, -0.0865] };
function stubFetch(t, { down = false } = {}) {
  const real = globalThis.fetch;
  globalThis.fetch = async url => { if (down) throw new TypeError('fetch failed'); const hit = PC[new URL(url).pathname.slice(1)];
    return hit ? Response.json({ status: 200, result: { latitude: hit[0], longitude: hit[1] } }) : Response.json({ status: 404, error: 'Invalid postcode' }, { status: 404 }); };
  t.after(() => { globalThis.fetch = real; });
}
const kv = value => ({ PITCHLIST_CATALOGUE_KV: { get: async (key, options) => (key === EXPORT_KEY ? (options?.type === 'json' ? value : JSON.stringify(value)) : null) } });
const ask = async (env, q) => { const r = await search({ request: new Request('https://pitchlist.uk/api/customer-opportunities/search?' + q), env }); return { status: r.status, body: await r.json() }; };

test('a postcode search finds FindPitches towns by approximate distance; region-wide points never count as nearby', async t => {
  stubFetch(t);
  const env = kv(payload([fp(1, { lat: 51.315, lng: 0.892, precision: 'town' }), fp(2, { label: 'Hall, Maidstone, Kent', lat: 51.272, lng: 0.522, precision: 'town' }), ...filler(120)]));
  const near = await ask(env, 'postcode=me15%206da&radius_miles=25&limit=200');
  assert.equal(near.status, 200);
  const ids = near.body.rows.map(r => r.id);
  assert.ok(ids.includes('ent_' + hex(1)) && ids.includes('ent_' + hex(2)), 'both towns within 25 miles');
  assert.ok(ids.indexOf('ent_' + hex(2)) < ids.indexOf('ent_' + hex(1)), 'nearest first: Maidstone before Faversham');
  assert.ok(near.body.rows.every(r => r.distance_miles !== null && r.distance_miles <= 25 && ['exact', 'place'].includes(r.coordinate_precision)), 'only placed rows within the radius');
  // Central London: listings placed only at London's generic centre are region-wide and never "within" a radius.
  const london = await ask(env, 'postcode=SE1%209SG&radius_miles=5&limit=200');
  assert.equal(london.status, 200);
  assert.ok(london.body.rows.every(r => r.coordinate_precision !== 'area' && r.coordinate_label !== 'London'), 'no region-wide rows in a radius search');
  // Any distance still lists everything, region-wide listings included.
  const any = await ask(env, 'postcode=ME15%206DA&limit=1');
  assert.ok(any.body.count > near.body.count);
});

test('an unknown postcode and an unreachable lookup get different, plain answers', async t => {
  stubFetch(t);
  const env = kv(payload(filler(120)));
  const bad = await ask(env, 'postcode=ZZ9%209ZZ&radius_miles=25');
  assert.deepEqual([bad.status, bad.body.error], [400, 'postcode_not_found']);
  assert.match(bad.body.message, /could not find that postcode/);
});

test('postcodes.io down: 503 with a message to search by county or keyword', async t => {
  stubFetch(t, { down: true });
  const down = await ask(kv(payload(filler(120))), 'postcode=ME15%206DA&radius_miles=25');
  assert.deepEqual([down.status, down.body.error], [503, 'postcode_lookup_unavailable']);
  assert.match(down.body.message, /unavailable just now/);
});
