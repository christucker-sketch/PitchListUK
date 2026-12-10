// PitchList UK's catalogue: FindPitches' UK export merged with PitchList's own listings. Fallback, merge rules,
// coordinates, idempotency and the search endpoint.
import assert from 'node:assert/strict';
import test from 'node:test';
import { EXPORT_KEY, EXPORT_SCHEMA, loadCatalogue, mergeCatalogue, toPitchListRow, urlKey } from '../functions/_lib/findpitches-catalogue.mjs';
import { onRequestGet as search } from '../functions/api/customer-opportunities/search.js';

const TODAY = '2026-11-26', NOW = new Date('2026-11-26T15:00:00Z');
const hex = n => n.toString(16).padStart(32, '0');
const fp = (n, over = {}) => ({
  id: 'ent_' + hex(n), title: `FindPitches Market ${n}`, type: 'market', kind: 'dated',
  organiser: { name: 'Test Council', type: 'council' },
  location: { label: 'Town Hall, Kent', locality: null, region: 'Kent', region_name: 'Kent', lat: null, lng: null, precision: null },
  dates: { start: '2026-12-12', end: '2026-12-12', recurring: false, application_deadline: null },
  application: { status: 'open_now', deadline: null }, fee: { text: null }, sells: ['food'], notes: null,
  checked: { last_checked: '2026-11-20' },
  application_url: `https://organiser.example.org/apply/${n}`, source_url: `https://organiser.example.org/events/${n}`, ...over
});
const legacyRow = (id, over = {}) => ({ id, event_name: `PitchList listing ${id}`, organiser: 'Old Organiser', location: 'Somewhere', county: 'Kent', region: 'Kent', event_start: '', event_end: '', application_url: `https://legacy.example.org/${id}`, source_url: `https://legacy.example.org/${id}`, latitude: 51.27, longitude: 0.52, coordinate_precision: 'area', ...over });
const payload = (rows, over = {}) => ({ schema: EXPORT_SCHEMA, built_at: '2026-11-26T14:02:00.000Z', catalogue_as_of: '2026-11-26T14:00:00.000Z', count: rows.length, rows, retired: [], ...over });
const filler = n => Array.from({ length: n }, (_, i) => fp(1000 + i));
const legacySnapshot = rows => ({ exported_at: '2026-09-19T08:55:59Z', source: 'operator-reviewed:test', total: rows.length, rows });
const kvWith = value => ({ PITCHLIST_CATALOGUE_KV: { get: async (key, options) => (key === EXPORT_KEY ? (options?.type === 'json' ? value : JSON.stringify(value)) : null) } });

test('no usable export: PitchList serves its own listings, leaving out events that have ended', async () => {
  const legacy = legacySnapshot([legacyRow('OPP-00001'), legacyRow('OPP-00002', { event_start: '2020-01-01', event_end: '2020-01-01' })]);
  const cases = [
    ['no binding', {}],
    ['nothing stored', kvWith(null)],
    ['wrong schema', kvWith(payload(filler(150), { schema: 'other' }))],
    ['too few rows (incomplete or empty upstream)', kvWith(payload(filler(20)))],
    ['empty', kvWith(payload([]))],
    ['more than 7 days old', kvWith(payload(filler(150), { built_at: '2026-11-18T00:00:00.000Z' }))],
    ['unreadable', { PITCHLIST_CATALOGUE_KV: { get: async () => { throw new Error('KV down'); } } }],
    ['only the access-token namespace bound (never read for the catalogue)', { PITCHLIST_ACCESS_KV: kvWith(payload(filler(150))).PITCHLIST_CATALOGUE_KV }]
  ];
  for (const [name, env] of cases) {
    const c = await loadCatalogue(env, NOW, legacy);
    assert.equal(c.synced, false, name);
    assert.deepEqual(c.rows.map(r => r.id), ['OPP-00001'], name + ': its own rows, without the event that ended in 2020');
    assert.equal(c.total, 1, name); assert.equal(c.updated, legacy.exported_at, name);
  }
});

test('merge: FindPitches refreshes matching PitchList listings under their PitchList id; PitchList-only listings stay unless ended or withdrawn', () => {
  const legacy = [
    legacyRow('OPP-00001', { application_url: 'https://organiser.example.org/apply/1', source_url: '', confidence: 'high', latitude: 51.4, longitude: 0.3, coordinate_source: 'place-centroid', coordinate_precision: 'place', coordinate_label: 'Gravesend', area_confidence: 'exact' }),   // FindPitches has it
    legacyRow('OPP-00002', { event_start: '2026-10-01', event_end: '2026-10-01' }),                         // ended
    legacyRow('OPP-00003'),                                                                               // PitchList only, undated
    legacyRow('OPP-00004', { event_start: '2027-03-01', event_end: '2027-03-01' }),                         // PitchList only, future
    legacyRow('OPP-00005', { application_url: 'https://www.withdrawn.example.org/page/9/' }),              // FindPitches withdrew this page
    legacyRow('OPP-00006', { application_url: 'https://organiser.example.org/apply/1' })                    // a second PitchList copy of #1
  ];
  const rows = [fp(1), fp(2, { dates: { start: '2026-11-01', end: '2026-11-01' } }), fp(3), fp(4, { title: 'FindPitches Market 3', location: fp(3).location, application_url: fp(3).application_url }), fp(5, { application_url: null, source_url: null })];
  const { rows: out, summary } = mergeCatalogue(payload(rows, { retired: [{ id: 'ent_' + hex(99), keys: ['https://withdrawn.example.org/page/9'] }] }), legacy, TODAY);
  assert.deepEqual(summary, { synced: 2, rejected: 1, expired: 1, duplicates: 1, pitchlist_updated: 1, pitchlist_duplicates: 1, pitchlist_only: 2, pitchlist_expired: 1, pitchlist_withdrawn: 1 });
  const refreshed = out.find(r => r.id === 'OPP-00001');
  assert.equal(refreshed.event_name, 'FindPitches Market 1', 'FindPitches copy, PitchList id (saved shortlists keep working)');
  assert.equal(refreshed.findpitches_id, 'ent_' + hex(1));
  assert.deepEqual([refreshed.confidence, refreshed.latitude, refreshed.longitude, refreshed.coordinate_precision, refreshed.coordinate_label], ['high', 51.4, 0.3, 'place', 'Gravesend'], 'PitchList\'s own rating and location stay');
  assert.equal(out.find(r => r.id === 'ent_' + hex(3)).confidence, '', 'a FindPitches-only listing is unrated');
  assert.deepEqual(out.map(r => r.id).sort(), ['OPP-00001', 'OPP-00003', 'OPP-00004', 'ent_' + hex(3)].sort());
});

test('mapping: PitchList fields, links for subscribers, and only proved coordinates at place level or better', () => {
  const exact = toPitchListRow(fp(1, { location: { label: 'Showground, Kent', region_name: 'Kent', lat: 51.2, lng: 0.6, precision: 'venue' } }), TODAY);
  assert.deepEqual([exact.latitude, exact.longitude, exact.coordinate_source, exact.coordinate_precision, exact.area_confidence], [51.2, 0.6, 'findpitches', 'exact', 'exact']);
  const place = toPitchListRow(fp(6, { location: { label: 'Market Square, Abergavenny', region_name: 'Monmouthshire', lat: 51.82, lng: -3.02, precision: 'place' } }), TODAY);
  assert.deepEqual([place.coordinate_source, place.coordinate_precision, place.area_confidence], ['findpitches', 'place', 'inferred']);
  // Nothing derived: a town named in the text, or a county-level point, gives no coordinates.
  const town = toPitchListRow(fp(2, { location: { label: 'Market Square, Abergavenny', region_name: 'Monmouthshire', lat: null, lng: null } }), TODAY);
  const countyPoint = toPitchListRow(fp(7, { location: { label: 'Kent', region_name: 'Kent', lat: 51.27, lng: 0.52, precision: 'area' } }), TODAY);
  const county = toPitchListRow(fp(3), TODAY);
  for (const [name, r] of [['town in the text', town], ['county-level point', countyPoint], ['county only', county]]) {
    assert.deepEqual([r.latitude, r.longitude, r.coordinate_source, r.coordinate_precision, r.area_confidence], [undefined, undefined, '', '', 'region'], name);
  }
  assert.equal(county.event_name, 'FindPitches Market 3'); assert.equal(county.county, 'Kent'); assert.equal(county.route_type, 'market');
  assert.equal(county.organiser_type, 'local_council'); assert.equal(county.vendor_categories, 'food vendors');
  assert.equal(county.freshness_status, 'fresh'); assert.equal(county.confidence, '', 'recency is not a confidence rating'); assert.equal(county.quality_status, 'customer_ready');
  assert.equal(county.application_url, 'https://organiser.example.org/apply/3');
  assert.equal(toPitchListRow(fp(5, { id: 'not-an-id' }), TODAY), null);
  assert.equal(urlKey('https://www.example.org/'), '', 'site roots never match');
  assert.equal(urlKey('https://www.Example.org/Events/1/'), 'example.org/events/1');
});

test('idempotent: the same export and listings give the same catalogue every time', async () => {
  const legacy = legacySnapshot([legacyRow('OPP-00001', { application_url: fp(1).application_url }), legacyRow('OPP-00003')]);
  const env = kvWith(payload([fp(1), ...filler(120)]));
  const a = await loadCatalogue(env, NOW, legacy), b = await loadCatalogue(env, new Date('2026-11-26T15:30:00Z'), legacy);
  assert.equal(a.synced, true); assert.equal(a.total, 122);
  assert.deepEqual(b.rows, a.rows);
  const fresh = mergeCatalogue(payload([fp(1), ...filler(120)]), legacy.rows, TODAY);
  assert.deepEqual(fresh.rows.map(r => r.id), a.rows.map(r => r.id));
});

test('search endpoint: serves the merged catalogue; previews still hide the links', async () => {
  const env = kvWith(payload([fp(1), ...filler(120)], { built_at: new Date(Date.now() - 3600000).toISOString() }));
  const r = await search({ request: new Request('https://pitchlist.uk/api/customer-opportunities/search?limit=5'), env });
  const body = await r.json();
  assert.equal(r.status, 200);
  assert.equal(body.access, 'preview');
  assert.equal(body.source, 'findpitches.com catalogue and PitchList listings');
  assert.equal(body.updated, '2026-11-26T14:00:00.000Z');
  assert.ok(body.total > 120, 'FindPitches listings plus PitchList\'s own');
  assert.ok(body.rows.length > 0 && body.rows.every(row => row.application_url === '' && row.source_url === '' && row.locked), 'links locked for previews');
});
