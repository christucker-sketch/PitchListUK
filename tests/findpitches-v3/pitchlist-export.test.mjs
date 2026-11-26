// One-way export of FindPitches' UK listings to PitchList UK: what is written, idempotency, and every refusal that
// leaves PitchList's last good copy in place.
import assert from 'node:assert/strict';
import test from 'node:test';
import { pitchListExportTick, PITCHLIST_EXPORT_KEY, PITCHLIST_EXPORT_SCHEMA } from '../../platform/findpitches-v3/pitchlist-export.mjs';

const NOW = '2026-11-26T14:02:00.000Z';
const hex = n => n.toString(16).padStart(32, '0');
const item = (n, over = {}) => ({
  id: 'ent_' + hex(n), country: 'GB', kind: 'dated', type: 'market', title: `Test Market ${n}`, organiser: 'Test Council', organiser_type: 'council',
  location: `Town Hall, Maidstone, Kent`, locality: 'Maidstone', region: 'Kent', region_code: null, lat: null, lng: null, coordinate_precision: null,
  event_start: '2026-12-12', event_end: '2026-12-12', application_deadline: null, application_state: 'OPEN_NOW', sells: ['food'],
  source_url: `https://organiser.example.org/events/${n}`, application_url: `https://organiser.example.org/apply/${n}`, checked_at: '2026-11-20', ...over
});
const snapshot = (items, builtAt = '2026-11-26T14:00:00.000Z') => ({ schema: 'findpitches-catalogue-snapshot-v1', built_at: builtAt, items });
const ukAndUs = n => [...Array.from({ length: n }, (_, i) => item(i + 1)), item(9001, { country: 'US', region: 'Texas', location: 'Austin, Texas' })];

function env(snap, stored = null) {
  const kv = new Map(stored ? [[PITCHLIST_EXPORT_KEY, JSON.stringify(stored)]] : []), puts = [];
  return {
    puts, kv,
    CATALOGUE_SOURCE: 'snapshot', CATALOGUE_KV: { get: async () => (typeof snap === 'function' ? snap() : snap) },
    PITCHLIST_CATALOGUE_KV: { get: async (k, o) => { const v = kv.get(k); return v == null ? null : o?.type === 'json' ? JSON.parse(v) : v; }, put: async (k, v) => { puts.push(k); kv.set(k, v); } }
  };
}
const written = e => JSON.parse(e.kv.get(PITCHLIST_EXPORT_KEY));

test('exports the UK listings findpitches.com serves, with the subscriber links PitchList needs', async () => {
  const e = env(snapshot(ukAndUs(120)));
  const r = await pitchListExportTick(e, NOW);
  assert.equal(r.outcome, 'exported');
  const p = written(e);
  assert.equal(p.schema, PITCHLIST_EXPORT_SCHEMA); assert.equal(p.count, 120); assert.equal(p.catalogue_as_of, '2026-11-26T14:00:00.000Z');
  assert.ok(p.rows.every(row => row.id.startsWith('ent_') && row.title), 'FindPitches ids and titles');
  assert.ok(!p.rows.some(row => row.title === 'Test Market 9001'), 'UK only');
  const first = p.rows.find(row => row.title === 'Test Market 1');
  assert.equal(first.application_url, 'https://organiser.example.org/apply/1');
  assert.equal(first.source_url, 'https://organiser.example.org/events/1');
  assert.equal(first.location.region_name, 'Kent'); assert.equal(first.dates.start, '2026-12-12');
  assert.deepEqual(r.summary, { added: 120, updated: 0, unchanged: 0, retired: 0, total: 120 });
});

test('idempotent: the same catalogue again writes nothing', async () => {
  const e = env(snapshot(ukAndUs(120)));
  await pitchListExportTick(e, NOW);
  const again = await pitchListExportTick(e, '2026-11-26T15:02:00.000Z');
  assert.equal(again.outcome, 'unchanged'); assert.equal(e.puts.length, 1, 'one write only');
});

test('updates and withdrawals: changed listings are updated, a removed one is kept as retired for PitchList', async () => {
  // Each catalogue rebuild has a new built_at (the site's reader keeps a snapshot until that changes).
  let items = ukAndUs(120), built = '2026-11-26T14:00:00.000Z';
  const e = env(() => snapshot(items, built));
  await pitchListExportTick(e, NOW);
  items = [{ ...items[0], title: 'Test Market 1 (new date)', event_start: '2026-12-19', event_end: '2026-12-19' }, ...items.slice(2)];
  built = '2026-11-26T14:30:00.000Z';
  const r = await pitchListExportTick(e, '2026-11-26T15:02:00.000Z');
  assert.equal(r.outcome, 'exported');
  assert.deepEqual(r.summary, { added: 0, updated: 1, unchanged: 118, retired: 1, total: 119 });
  const p = written(e);
  assert.deepEqual(p.retired.map(x => x.id), ['ent_' + hex(2)]);
  assert.deepEqual(p.retired[0].keys, ['https://organiser.example.org/apply/2', 'https://organiser.example.org/events/2']);
});

test('an unavailable, stale, empty or incomplete upstream never replaces the last good export', async () => {
  const good = env(snapshot(ukAndUs(120)));
  await pitchListExportTick(good, NOW);
  const last = written(good);
  const cases = [
    ['unavailable', null, 'upstream_unavailable'],
    ['wrong schema', { schema: 'something-else', built_at: NOW, items: [] }, 'upstream_unavailable'],
    ['stale (older than the site accepts)', snapshot(ukAndUs(120), '2026-11-20T00:00:00.000Z'), 'upstream_unavailable'],
    ['empty', snapshot([]), 'refused'],
    ['incomplete: under half of the last export', snapshot(ukAndUs(110).slice(0, 59)), 'refused'],
    ['too few to be a catalogue', snapshot(ukAndUs(40)), 'refused']
  ];
  for (const [name, snap, outcome] of cases) {
    const e = env(snap, last);
    const r = await pitchListExportTick(e, NOW);
    assert.equal(r.outcome, outcome, name);
    assert.equal(e.puts.length, 0, name + ': nothing written');
    assert.deepEqual(written(e), last, name + ': the last good export stays');
  }
});

test('the scheduled run: production only, with the binding, once an hour', async () => {
  const worker = (await import('../../platform/findpitches-v3/customer-worker.mjs')).default;
  const runs = [];
  const ctx = { waitUntil: p => runs.push(p) };
  const base = { V3_CUSTOMER_MODE: 'production_public', CATALOGUE_SOURCE: 'snapshot', CATALOGUE_KV: { get: async () => snapshot(ukAndUs(120)) } };
  const kv = env(snapshot(ukAndUs(120))).PITCHLIST_CATALOGUE_KV;
  const at = async (iso, e) => { const real = Date; global.Date = class extends real { constructor(...a) { super(...(a.length ? a : [iso])); } static now() { return real.parse(iso); } }; try { await worker.scheduled({}, e, ctx); } finally { global.Date = real; } await Promise.allSettled(runs.splice(0)); };  // the site's other jobs need a database this test does not give
  const puts = [];
  const spy = { get: kv.get, put: async (k, v) => { puts.push(k); return kv.put(k, v); } };
  await at('2026-11-26T15:10:00.000Z', { ...base, PITCHLIST_CATALOGUE_KV: spy });
  assert.equal(puts.length, 0, 'not at :10');
  await at('2026-11-26T16:01:00.000Z', { ...base, V3_CUSTOMER_MODE: 'restricted_shadow_preview', PITCHLIST_CATALOGUE_KV: spy });
  assert.equal(puts.length, 0, 'not on staging');
  await at('2026-11-26T16:01:00.000Z', base);
  assert.equal(puts.length, 0, 'not without the binding');
  await at('2026-11-26T16:01:00.000Z', { ...base, PITCHLIST_CATALOGUE_KV: spy });
  assert.deepEqual(puts, [PITCHLIST_EXPORT_KEY], 'on the hour in production');
});
