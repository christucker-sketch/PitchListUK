// US location search through the real customer Worker (16 Dec 2026, Phase 2): ZIP Codes with a radius in miles, cities,
// states and their abbreviations, ambiguous names, searches crossing a state line, rural searches with nothing
// nearby (the nearest listings are offered), listings with incomplete locations (never in a location-constrained
// search), approximate positions labelled as such, and the UK postcode search unchanged.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import worker from '../../platform/findpitches-v3/customer-worker.mjs';
import { openLocalD1 } from '../../operations/findpitches-v3/local-d1.mjs';

const MI = 1.609344, now = new Date().toISOString(), day = now.slice(0, 10), next = new Date(Date.now() + 40 * 864e5).toISOString().slice(0, 10);
let n = 0;
const item = o => ({ id: 'ent_' + String(++n).padStart(32, '0'), country: 'US', kind: 'dated', type: 'market', title: o.title, organiser: 'Organiser ' + n, organiser_type: null,
  location: o.location ?? null, locality: o.locality ?? null, region: o.region ?? null, region_code: o.region_code ?? null, lat: o.lat ?? null, lng: o.lng ?? null,
  coordinate_precision: o.precision ?? null, event_start: next, event_end: next, application_deadline: null, application_state: 'OPEN_NOW', sells: ['food'],
  source_url: 'https://example.org/' + n, application_url: 'https://example.org/apply/' + n, checked_at: now });
const ITEMS = [
  item({ title: 'Downtown LA Night Market', location: 'Los Angeles, CA 90012', locality: 'Los Angeles', region: 'California', region_code: 'CA', lat: 34.065, lng: -118.239, precision: 'postcode' }),
  item({ title: 'Pasadena Spring Fair', locality: 'Pasadena', region: 'California', region_code: 'CA', lat: 34.15, lng: -118.137, precision: 'town' }),
  item({ title: 'Austin Food Truck Rally', locality: 'Austin', region: 'Texas', region_code: 'TX', lat: 30.305, lng: -97.754, precision: 'town' }),
  item({ title: 'Texas Statewide Fair (no point)', region: 'Texas', region_code: 'TX' }),
  item({ title: 'Kansas City Kansas Makers Market', locality: 'Kansas City', region: 'Kansas', region_code: 'KS', lat: 39.124, lng: -94.742, precision: 'town' }),
  item({ title: 'Cheyenne Frontier Vendor Row', locality: 'Cheyenne', region: 'Wyoming', region_code: 'WY', lat: 41.141, lng: -104.802, precision: 'town' }),
  item({ title: 'Application form, no location' }),
  item({ title: 'Fort Adams Venue Fair', locality: 'Newport', region: 'Rhode Island', region_code: 'RI', lat: 41.4787, lng: -71.3397, precision: 'venue' }),
];
const GB = { ...item({ title: 'Maidstone Farmers Market', locality: 'Maidstone', region: 'Kent', region_code: 'KEN', lat: 51.272, lng: 0.529, precision: 'town' }), country: 'GB' };
const SNAPSHOT = { schema: 'findpitches-catalogue-snapshot-v1', built_at: now, day, count: ITEMS.length + 1, listings: ITEMS.length + 1, items: [...ITEMS, GB] };

function env(t) {
  const db = openLocalD1(':memory:', { migrationsDirectory: new URL('../../operations/findpitches-v3/customer-production-migrations/', import.meta.url) });
  t.after(() => db.close());
  return { V3_CUSTOMER_DB: db, V3_CUSTOMER_MODE: 'production_public', V3_STRIPE_MODE: 'live', V3_PUBLIC_ENABLED: 'true', V3_PUBLIC_ORIGIN: 'https://findpitches.com', V3_SESSION_SECRET: 'fixture'.repeat(10),
    V3_RATE_LIMIT_SECRET: 'r'.repeat(40), V3_READY_API: { fetch: async () => new Response('', { status: 500 }) }, CATALOGUE_SOURCE: 'snapshot', CATALOGUE_MAX_AGE_HOURS: '48',
    CATALOGUE_KV: { get: async () => JSON.parse(JSON.stringify(SNAPSHOT)) },
    ASSETS: { fetch: async u => { try { return new Response(fs.readFileSync(new URL('../../web/findpitches-v3-web/public/' + new URL(u).pathname.slice(1), import.meta.url))); } catch { return new Response('', { status: 404 }); } } } };
}
const api = async (e, qs) => { const r = await worker.fetch(new Request('https://findpitches.com/api/v3/opportunities?' + qs, { headers: { 'user-agent': 'test' } }), e); return { status: r.status, body: await r.json() }; };
const titles = b => b.results.map(o => o.title).sort();
const miles = m => (m * MI).toFixed(1);

test('ZIP Code + radius in miles: within the radius only, nearest first, with approximate distances', async t => {
  const e = env(t);
  const r = await api(e, `market=US&q=90012&radius_km=${miles(25)}`);
  assert.equal(r.status, 200); assert.equal(r.body.location.kind, 'point'); assert.equal(r.body.location.label, 'ZIP 90012'); assert.equal(r.body.location.precision, 'postcode');
  assert.deepEqual(r.body.results.map(o => o.title), ['Downtown LA Night Market', 'Pasadena Spring Fair'], 'nearest first');
  assert.equal(r.body.sort, 'nearest'); assert.ok(r.body.results.every(o => o.distance_km <= 25 * MI));
  assert.equal(r.body.results[1].location.precision, 'town', 'a city-centre position is labelled as such, not as a venue');
  assert.equal((await api(e, `market=US&q=90012-1234&radius_km=${miles(25)}`)).body.total, 2, 'ZIP+4');
  assert.equal((await api(e, `market=US&q=90012&radius_km=${miles(10)}`)).body.total, 2);
  assert.equal((await api(e, `market=US&q=Los%20Angeles%2C%20CA&radius_km=${miles(25)}`)).body.total, 2, 'a city as the starting point');
});

test('a search can cross a state line: Kansas City, MO finds the Kansas City, KS listing', async t => {
  const r = await api(env(t), `market=US&q=64106&radius_km=${miles(25)}`);
  assert.equal(r.body.location.label, 'ZIP 64106'); assert.deepEqual(titles(r.body), ['Kansas City Kansas Makers Market']);
});

test('states by name and abbreviation include listings known only to the state; incomplete listings never appear in a location search', async t => {
  const e = env(t);
  for (const q of ['TX', 'tx', 'Texas']) assert.deepEqual(titles((await api(e, `market=US&q=${q}&radius_km=${miles(25)}`)).body), ['Austin Food Truck Rally', 'Texas Statewide Fair (no point)'], q);
  const all = await api(e, 'market=US'); assert.ok(titles(all.body).includes('Application form, no location'), 'kept in the catalogue and in an unconstrained search');
  for (const q of ['90012', '78701', '82001', 'CA', 'Texas']) assert.ok(!titles((await api(e, `market=US&q=${q}&radius_km=${miles(100)}`)).body).includes('Application form, no location'), q);
  assert.ok(!titles((await api(e, `market=US&q=78701&radius_km=${miles(100)}`)).body).includes('Texas Statewide Fair (no point)'), 'no point: never "near" a ZIP');
});

test('ambiguous city names are not guessed: the choices come back and nothing is listed', async t => {
  const r = await api(env(t), `market=US&q=Springfield&radius_km=${miles(25)}`);
  assert.equal(r.status, 200); assert.equal(r.body.location.kind, 'ambiguous'); assert.equal(r.body.total, 0);
  assert.equal(r.body.location.options[0].label, 'Springfield, MO'); assert.ok(r.body.location.options.length >= 10);
});

test('rural search with nothing within the radius: the nearest listings are offered with their distance', async t => {
  const e = env(t);
  const r = await api(e, `market=US&q=59101&radius_km=${miles(25)}`);
  assert.equal(r.body.total, 0); assert.equal(r.body.nearest[0].title, 'Cheyenne Frontier Vendor Row'); assert.ok(r.body.nearest[0].distance_km > 300);
  assert.equal(r.body.nearest.length, 3);
  assert.equal((await api(e, `market=US&q=59101`)).body.nearest, undefined, 'any distance: no fallback needed');
});

test('a ZIP Code or "City, ST" that does not exist says so; plain words keep the text search', async t => {
  const e = env(t);
  const z = await api(e, 'market=US&q=99999'); assert.equal(z.status, 400); assert.equal(z.body.error, 'place_not_found'); assert.match(z.body.message, /ZIP Code or city/);
  assert.equal((await api(e, 'market=US&q=Atlantis%2C%20TX')).body.error, 'place_not_found');
  const words = await api(e, 'market=US&q=Night%20Market'); assert.equal(words.status, 200); assert.equal(words.body.location.kind, 'unresolved');
});

test('UK unchanged: postcode with a radius (postcodes.io), county, and a search without a postcode ignores the distance', async t => {
  const e = env(t);
  t.mock.method(globalThis, 'fetch', async url => String(url).includes('api.postcodes.io/postcodes/ME156AB') ? Response.json({ result: { latitude: 51.27, longitude: 0.52 } }) : new Response('', { status: 404 }));
  const pc = await api(e, `market=GB&q=ME15%206AB&radius_km=${miles(25)}`);
  assert.equal(pc.body.location.kind, 'point'); assert.equal(pc.body.location.precision, 'postcode'); assert.deepEqual(titles(pc.body), ['Maidstone Farmers Market']);
  const kent = await api(e, `market=GB&q=Kent&radius_km=${miles(50)}`); assert.equal(kent.status, 200); assert.equal(kent.body.location.kind, 'region');
  const empty = await api(e, `market=GB&radius_km=${miles(50)}`); assert.equal(empty.status, 200); assert.equal(empty.body.total, 1);
});

test('market configuration: US searches by distance from ZIP Codes and cities, 25 miles by default', async t => {
  const r = await worker.fetch(new Request('https://findpitches.com/api/v3/markets', { headers: { 'user-agent': 'test' } }), env(t)), us = (await r.json()).markets.find(m => m.code === 'US');
  assert.deepEqual(us.search, { radius: true, region: true, geocoder: 'zip' }); assert.equal(us.default_radius, 25); assert.deepEqual(us.radius_options, [10, 25, 50, 100]);
  assert.equal(us.postal.search_label, 'ZIP Code, city or state');
});

test('statistics record a city name that asks "which one?" as ambiguous, keeping the place name', async () => {
  const { normalise } = await import('../../platform/findpitches-v3/customer-analytics.mjs');
  const r = new Request('https://findpitches.com/api/v3/events', { method: 'POST', headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/131.0 Safari/537.36' } });
  const p = JSON.parse(normalise(r, { event: 'search_results', props: { market: 'US', trigger: 'search', total: 0, location_kind: 'ambiguous', q: 'Springfield' } }, now).props);
  assert.deepEqual(p, { trigger: 'search', total: 0, location_kind: 'ambiguous', q: 'springfield' });
});

test('the US map never describes ZIP or city-centre pins as source coordinates or street addresses', () => {
  const finder = fs.readFileSync(new URL('../../web/findpitches-v3-web/public/assets/js/pages/finder.js', import.meta.url), 'utf8');
  assert.ok(finder.includes('pts.some(p=>p.approximate)?translateUI("Pins mark the centre of each listing’s city or ZIP Code area: approximate, not the venue.'));
});
