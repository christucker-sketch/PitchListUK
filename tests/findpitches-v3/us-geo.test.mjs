// US places from local Census data (16 Dec 2026, Phase 2): ZIP Codes (leading zeros, ZIP+4), states (names and
// two-letter codes), cities ("City, ST"), ambiguity (never guessed; largest first), unknown places, and how a
// catalogue listing is placed from its own location text without inventing anything.
import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveUSQuery, zipPoint, placeIn, stateCode, locateListing, readLocationText, SOURCES } from '../../platform/findpitches-geo/us-geo.mjs';

const near = (a, lat, lng, tol = 0.2) => Math.abs(a.lat - lat) < tol && Math.abs(a.lng - lng) < tol;

test('ZIP Codes: five digits, ZIP+4 and leading zeros; unknown ZIPs are unknown, never estimated', () => {
  const la = resolveUSQuery('90012'); assert.equal(la.kind, 'point'); assert.equal(la.precision, 'postcode'); assert.equal(la.state, 'CA'); assert.ok(near(la, 34.06, -118.24));
  assert.deepEqual(resolveUSQuery('90012-1234'), la); assert.deepEqual(resolveUSQuery('900121234'), la);
  const amherst = resolveUSQuery('01002'); assert.equal(amherst.state, 'MA'); assert.equal(amherst.label, 'ZIP 01002'); assert.ok(near(amherst, 42.38, -72.47));
  assert.equal(zipPoint('1002'), null, 'four digits is not a ZIP Code');
  assert.equal(resolveUSQuery('00000').kind, 'unknown'); assert.equal(resolveUSQuery('99999').kind, 'unknown'); assert.equal(resolveUSQuery('1234').kind, 'unknown');
  for (const z of ['10001', '60601', '77002', '85004', '19103', '78205', '92101', '75201', '78701', '32801', '30303', '98101', '80202', '37203', '59101', '82001', '87501', '99501', '68508'])
    assert.equal(resolveUSQuery(z).kind, 'point', z);
});

test('states by name or two-letter code (any case); "Washington" is the state, "Washington, DC" the District', () => {
  for (const q of ['TX', 'tx', 'Texas', 'texas']) assert.deepEqual(resolveUSQuery(q), { kind: 'state', code: 'TX', name: 'Texas' }, q);
  assert.equal(resolveUSQuery('New York').kind, 'state');
  assert.equal(resolveUSQuery('Washington').code, 'WA');
  assert.equal(resolveUSQuery('Washington, DC').label, 'Washington, DC');
  assert.equal(stateCode('D.C.'), 'DC'); assert.equal(stateCode('ZZ'), null);
});

test('cities: "City, ST", "City ST", "City, State"; major centres and rural towns', () => {
  const austin = resolveUSQuery('Austin, TX'); assert.equal(austin.kind, 'point'); assert.equal(austin.precision, 'town'); assert.ok(near(austin, 30.3, -97.75, 0.3));
  assert.deepEqual(resolveUSQuery('Austin TX'), austin); assert.deepEqual(resolveUSQuery('austin, texas'), austin);
  assert.equal(resolveUSQuery('New York, NY').label, 'New York, NY');
  assert.equal(resolveUSQuery('Billings, MT').kind, 'point');
  assert.equal(resolveUSQuery('Tulsa').label, 'Tulsa, OK', 'only one Tulsa');
  assert.equal(resolveUSQuery('Boise').label, 'Boise, ID', 'the everyday name of Boise City');
  assert.equal(resolveUSQuery('Honolulu').label, 'Honolulu, HI', 'Urban Honolulu');
  assert.equal(resolveUSQuery('Cheyenne').options[0].label, 'Cheyenne, WY');
  assert.equal(resolveUSQuery('St. Louis, MO').label, 'St. Louis, MO'); assert.equal(resolveUSQuery('Saint Louis, MO').label, 'St. Louis, MO');
  assert.equal(resolveUSQuery('Nashville, TN').kind, 'point', 'a consolidated city by its city name');
  assert.equal(resolveUSQuery('Atlantis, TX').kind, 'unknown');
});

test('ambiguous names are never guessed: the choices come back, largest place first, across state lines', () => {
  const s = resolveUSQuery('Springfield'); assert.equal(s.kind, 'ambiguous'); assert.ok(s.options.length > 10);
  assert.deepEqual(s.options.slice(0, 3).map(o => o.state), ['MO', 'MA', 'IL']);
  assert.equal(resolveUSQuery('Houston').options[0].label, 'Houston, TX');
  assert.deepEqual(resolveUSQuery('Kansas City').options.map(o => o.state).sort(), ['KS', 'MO'], 'a city on a state line is two places');
  assert.equal(resolveUSQuery('Portland').options[0].label, 'Portland, OR');
  assert.equal(resolveUSQuery('Springfield, IL').kind, 'point');
});

test('not a place: no answer, so the site keeps its text search', () => {
  assert.equal(resolveUSQuery('John Smith'), null); assert.equal(resolveUSQuery(''), null); assert.equal(resolveUSQuery('x'.repeat(81)), null);
});

test('listings are placed from their own text: ZIP in its state, else the one city in the state; conflicts and gaps are not placed', () => {
  const zip = locateListing({ location: '1301 2nd Avenue South, Minneapolis, Minnesota 55404, United States', locality: 'Minneapolis', region_code: 'MN' });
  assert.equal(zip.outcome, 'zip'); assert.equal(zip.precision, 'postcode'); assert.equal(zip.state, 'MN');
  assert.equal(locateListing({ location: '701 Henley St, Knoxville, TN 37902-2914, United States' }).label, 'ZIP 37902');
  const city = locateListing({ location: '80 Fort Adams Dr, Newport, Rhode Island', locality: 'Newport', region_code: 'RI' });
  assert.equal(city.outcome, 'city'); assert.equal(city.precision, 'town'); assert.equal(city.label, 'Newport, RI');
  assert.equal(locateListing({ location: 'Pompano Beach Cultural Center, Atlantic Blvd. Pompano Beach, Florida' }).label, 'Pompano Beach, FL');
  assert.equal(locateListing({ location: '300 Wedgewood Ave, Nashville, Tennessee', locality: 'Nashville', region_code: 'TN' }).outcome, 'city');
  assert.equal(locateListing({ location: 'Main St, Middletown, PA 30022, United States' }).outcome, 'conflict', 'a Georgia ZIP in a Pennsylvania address');
  assert.equal(locateListing({ location: 'Somewhere, Minnesota 55404', region_code: 'WI' }).outcome, 'conflict', 'the ZIP disagrees with the listing state');
  assert.deepEqual(locateListing({ location: 'Minnesota', region_code: 'MN' }), { outcome: 'state_only', state: 'MN' });
  assert.deepEqual(locateListing({ locality: 'Springfield' }), { outcome: 'none' }, 'a city with no state is never guessed');
  assert.deepEqual(locateListing({}), { outcome: 'none' });
  assert.equal(locateListing({ locality: 'Springfield', region_code: 'US-IL' }).label, 'Springfield, IL');
  assert.deepEqual(readLocationText('Conn Brown Harborpoint Park, Aransas Pass, TX 78336, United States, Aransas Pass, Texas'), [{ city: 'Aransas Pass', state: 'TX', zip: '78336' }, { city: 'Aransas Pass', state: 'TX', zip: null }]);
  assert.equal(SOURCES.publisher, 'US Census Bureau (public domain)');
});

test('a state is never inferred from a city that shares its name; two states in the text fill nothing', () => {
  assert.equal(locateListing({ location: 'Some Venue, Washington, DC' }).label, 'Washington, DC');
  assert.deepEqual(locateListing({ location: 'Hall, Nowhereville, Washington' }), { outcome: 'state_only', state: 'WA' }, 'a state written after a town');
  assert.deepEqual(locateListing({ location: 'Minnesota' }), { outcome: 'state_only', state: 'MN' }, 'a location that is only a state');
  assert.equal(locateListing({ location: 'Fairground, Texarkana, Texas, Texarkana, Arkansas' }).outcome, 'city', 'the first place that exists in its own state');
  assert.equal(locateListing({ location: 'Unknown Hall, Nowhere Town, Texas, Other Hall, Elsewhere, Arkansas' }).outcome, 'conflict');
});
