// US places from local, public-domain US Census data (us-gazetteer-data.mjs): no network, no API, no cost.
// Used by the site (what a customer searched for) and the catalogue (where a listing is), with the same rules:
//   - a ZIP (or ZIP+4) is the ZIP's internal point: precision 'postcode' (approximate, a ZIP area's centre);
//   - a city or town in a known state is the place's internal point: precision 'town' (approximate, a city centre);
//   - a state is a state, never a point;
//   - a name that could be several places is never guessed: the caller is told it is ambiguous, with the choices.
// Neither precision is a venue. Nothing here invents a location: unknown input returns null or 'unknown'.
import { ZIPS, PLACES, SOURCES } from './us-gazetteer-data.mjs';
export { SOURCES };

export const STATES = Object.freeze({ AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', DC: 'District of Columbia',
  FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland',
  MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey',
  NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina',
  SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming', PR: 'Puerto Rico' });
const STATE_BY_NAME = new Map(Object.entries(STATES).map(([c, n]) => [n.toLowerCase(), c]));
// "Washington" alone is the state; "Washington, DC" and "D.C." are the District.
export function stateCode(text) {
  const t = String(text ?? '').trim().replace(/\.$/, '');
  if (/^[A-Za-z]{2}$/.test(t) && STATES[t.toUpperCase()]) return t.toUpperCase();
  if (/^d\.?\s?c\.?$/i.test(t)) return 'DC';
  return STATE_BY_NAME.get(t.toLowerCase()) ?? null;
}

// Place names compare after folding case, accents, "Saint"/"St.", "Fort"/"Ft.", "Mount"/"Mt." and punctuation.
export const placeKey = s => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\bsaint\b/g, 'st').replace(/\bst\.\s*/g, 'st ')
  .replace(/\bft\.?\s/g, 'fort ').replace(/\bmt\.?\s/g, 'mount ').replace(/['’.]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

let zipMap = null, placeMap = null;
function zipsIndex() {
  if (!zipMap) { zipMap = new Map(); for (const row of ZIPS.split(';')) { const [z, rest] = row.split(':'), [lat, lng, st] = rest.split(','); zipMap.set(z, { lat: Number(lat) / 1000, lng: Number(lng) / 1000, state: st }); } }
  return zipMap;
}
function placesIndex() {
  if (!placeMap) { placeMap = new Map(); for (const row of PLACES.split(';')) { const [name, st, lat, lng, flag, pop] = row.split('|'), k = placeKey(name);
    (placeMap.get(k) ?? placeMap.set(k, []).get(k)).push({ name, state: st, lat: Number(lat) / 1000, lng: Number(lng) / 1000, government: flag === 'g', population: pop ? Number(pop) * 1000 : null }); } }
  return placeMap;
}
// A five-digit ZIP or ZIP+4 (12345, 12345-6789, 123456789). Leading zeros matter: 01002 is Amherst, MA.
export const ZIP_RX = /^(\d{5})(?:[- ]?\d{4})?$/;
export function zipPoint(text) {
  const m = String(text ?? '').trim().match(ZIP_RX); if (!m) return null;
  const z = zipsIndex().get(m[1]); return z ? { zip: m[1], ...z } : null;
}
// Every place with this name (in this state, if given). One entry per distinct place.
export function placesNamed(name, state = null) {
  const all = placesIndex().get(placeKey(name)) ?? [], seen = new Set();
  return all.filter(p => (!state || p.state === state) && !seen.has(p.state + p.lat + p.lng) && seen.add(p.state + p.lat + p.lng));
}
// The one place a name means in a state: the only match, or the only active government where a city and a
// census-designated place share the name. Otherwise null (never guessed).
export function placeIn(name, state) {
  if (!state) return null;
  const c = placesNamed(name, state); if (c.length === 1) return c[0];
  const gov = c.filter(p => p.government); return gov.length === 1 ? gov[0] : null;
}

// What a customer typed into the US search box. Returns
//   { kind:'point', lat, lng, label, precision:'postcode'|'town', state, approximate:true }   ZIP, or a city
//   { kind:'state', code, name }                                                          a state (name or two letters)
//   { kind:'ambiguous', query, options:[{ label, state, query }] }                          a city name in several states
//   { kind:'unknown', query }                                                              looks like a ZIP or a city, not found
//   null                                                                                   not a place query at all
export function resolveUSQuery(input) {
  const q = String(input ?? '').trim().replace(/\s+/g, ' ');
  if (!q || q.length > 80) return null;
  if (/^\d/.test(q)) {
    if (!ZIP_RX.test(q)) return { kind: 'unknown', query: q };
    const z = zipPoint(q); if (!z) return { kind: 'unknown', query: q };
    return { kind: 'point', lat: z.lat, lng: z.lng, label: `ZIP ${z.zip}`, precision: 'postcode', state: z.state, approximate: true, zip: z.zip };
  }
  const st = stateCode(q); if (st && !/^[a-z]{2}$/.test(q)) return { kind: 'state', code: st, name: STATES[st] };
  if (st && /^[a-z]{2}$/.test(q) && !placesNamed(q).length) return { kind: 'state', code: st, name: STATES[st] };
  // "City, ST", "City ST", "City, State", "City State"
  const m = q.match(/^(.+?)[,\s]+([A-Za-z]{2}|[A-Za-z][A-Za-z .]+)$/);
  if (m) { const s2 = stateCode(m[2]); if (s2) { const p = placeIn(m[1], s2);
    if (p) return { kind: 'point', lat: p.lat, lng: p.lng, label: `${p.name}, ${s2}`, precision: 'town', state: s2, approximate: true };
    if (placesNamed(m[1], s2).length > 1) return ambiguous(q, placesNamed(m[1], s2));
    if (placesNamed(q).length === 0) return { kind: 'unknown', query: q }; } }
  const all = placesNamed(q);
  if (all.length === 0) return st ? { kind: 'state', code: st, name: STATES[st] } : null;
  const states = [...new Set(all.map(p => p.state))];
  if (states.length === 1) { const p = placeIn(q, states[0]); if (p) return { kind: 'point', lat: p.lat, lng: p.lng, label: `${p.name}, ${p.state}`, precision: 'town', state: p.state, approximate: true }; }
  return ambiguous(q, all);
}
// The choices for an ambiguous name, one per state, the largest place first (Census population estimate), then by state.
function ambiguous(q, places) {
  const byState = new Map(); for (const p of places) { const cur = byState.get(p.state); if (!cur || (p.population ?? -1) > (cur.population ?? -1) || (!cur.government && p.government)) byState.set(p.state, p); }
  const options = [...byState.values()].sort((a, b) => (b.population ?? -1) - (a.population ?? -1) || a.state.localeCompare(b.state))
    .map(p => ({ label: `${p.name}, ${p.state}`, state: p.state, query: `${p.name}, ${p.state}`, population: p.population }));
  return { kind: 'ambiguous', query: q, options };
}

// Where a catalogue listing is, from its own location text, city and state only (never its title or notes).
//   { outcome:'zip', lat, lng, precision:'postcode', label, state }   a ZIP written after a state, in that state
//   { outcome:'city', lat, lng, precision:'town', label, state }      the listing's city in its state (one place only)
//   { outcome:'state_only', state }                                   a state and nothing more precise
//   { outcome:'conflict', note }                                      the text contradicts itself (a ZIP in another state)
//   { outcome:'none' }
const STATE_WORDS = [...Object.keys(STATES), ...Object.values(STATES)].sort((a, b) => b.length - a.length).map(s => s.replace(/ /g, '\\s+')).join('|');
const STATE_RX = new RegExp(`(?:^|,)\\s*([^,]{2,60}?),\\s*(${STATE_WORDS})\\.?(?:\\s+(\\d{5})(?:-\\d{4})?)?\\s*(?=,|$)`, 'gi');
export function readLocationText(text) {
  const out = []; let m; const s = String(text ?? ''); STATE_RX.lastIndex = 0;
  // Segments overlap: in "Venue, Washington, DC" both "Venue, Washington" and "Washington, DC" are read.
  while ((m = STATE_RX.exec(s))) { out.push({ city: m[1].trim(), state: stateCode(m[2].replace(/\s+/g, ' ')), zip: m[3] ?? null }); STATE_RX.lastIndex = m.index + m[0].indexOf(m[1]) + m[1].length; }
  return out;
}
const STREET = /\b(?:st|street|ave|avenue|blvd|boulevard|rd|road|dr|drive|hwy|highway|pkwy|parkway|ln|lane|way|ct|court|pl|place|sq|square)\.?\s+([A-Za-z][A-Za-z .'-]{2,40})$/i;
export function locateListing({ location, locality, region_code } = {}) {
  // The listing's own state; a location that is nothing but a state name ("Minnesota") counts as that state.
  const known = (typeof region_code === 'string' ? stateCode(region_code.replace(/^US-/, '')) : null) ?? (typeof location === 'string' ? stateCode(location) : null), reads = readLocationText(location);
  for (const r of reads) if (r.zip) {
    const z = zipPoint(r.zip); if (!z) continue;
    if (z.state !== r.state) return { outcome: 'conflict', note: `ZIP ${r.zip} is in ${z.state}; the text says ${r.state}` };
    if (known && known !== z.state) return { outcome: 'conflict', note: `ZIP ${r.zip} is in ${z.state}; the listing says ${known}` };
    return { outcome: 'zip', lat: z.lat, lng: z.lng, precision: 'postcode', label: `ZIP ${z.zip}`, state: z.state };
  }
  const tries = [[locality, known], ...reads.map(r => [r.city, r.state])].flatMap(([c, s]) => [[c, s], [String(c ?? '').match(STREET)?.[1], s]]).filter(([c, s]) => c && s && !/^\d/.test(c));
  for (const [c, s] of tries) { if (known && s !== known) continue; const p = placeIn(c, s); if (p) return { outcome: 'city', lat: p.lat, lng: p.lng, precision: 'town', label: `${p.name}, ${s}`, state: s }; }
  // A state only from the listing's own state, or one state written in its address. Two different states in the text
  // ("Venue, Washington, DC") prove neither, so nothing is filled.
  const written = [...new Set(reads.map(r => r.state).filter(Boolean))];
  if (!known && written.length > 1) return { outcome: 'conflict', note: `several states in the text: ${written.join(', ')}` };
  const st = known ?? written[0] ?? null;
  return st ? { outcome: 'state_only', state: st } : { outcome: 'none' };
}
