// Town-level locations for UK listings, from the listing's own location text only
// (never its title, notes or links). Two sources, both postcodes.io, the lookup
// PitchList already uses:
//   - a full postcode written in the location -> /postcodes/{pc}  precision 'postcode'
//   - a settlement named in the location      -> /places?q=      precision 'town'
//     (Ordnance Survey Open Names: Great Britain only, so Northern Ireland
//     listings are placed only by a postcode they give).
// A county, region or country is never a location. A name that could be more
// than one place is not guessed: it is matched only when the listing's county
// (or, for a town without one, the whole of Great Britain) leaves exactly one.

import { contentHash, detailsOf } from './model.mjs';

export const SETTLEMENTS = ['City', 'Town', 'Village', 'Hamlet', 'Suburban Area', 'Other Settlement'];
// Without a county, only places big enough to be named on their own count.
const WITHOUT_COUNTY = ['City', 'Town', 'Village', 'Suburban Area'];
const RANK = { City: 0, Town: 1, 'Suburban Area': 2, Village: 3, 'Other Settlement': 4, Hamlet: 5 };

export const key = s => String(s ?? '').toLowerCase().replace(/&/g, ' and ').replace(/\bst\.?\s/g, 'st ').replace(/\bsaint\s/g, 'st ')
  .replace(/['’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

// Ceremonial and historic counties (England), with the region Ordnance Survey
// gives their places. A unitary council (Medway, Brighton and Hove, Southend…)
// reports itself, not its county, so the region is the check for those.
const ENGLAND = {
  'North East': ['northumberland', 'tyne and wear', 'county durham', 'durham'],
  'North West': ['cumbria', 'cumberland', 'westmorland', 'lancashire', 'merseyside', 'greater manchester', 'cheshire'],
  'Yorkshire and the Humber': ['north yorkshire', 'west yorkshire', 'south yorkshire', 'east riding of yorkshire', 'east yorkshire', 'yorkshire'],
  'East Midlands': ['derbyshire', 'nottinghamshire', 'leicestershire', 'rutland', 'lincolnshire', 'northamptonshire'],
  'West Midlands': ['west midlands', 'staffordshire', 'shropshire', 'herefordshire', 'worcestershire', 'warwickshire'],
  'Eastern': ['norfolk', 'suffolk', 'essex', 'cambridgeshire', 'hertfordshire', 'bedfordshire'],
  'London': ['greater london', 'middlesex'],
  'South East': ['kent', 'surrey', 'east sussex', 'west sussex', 'sussex', 'hampshire', 'isle of wight', 'berkshire', 'buckinghamshire', 'oxfordshire'],
  'South West': ['cornwall', 'devon', 'dorset', 'somerset', 'wiltshire', 'gloucestershire', 'avon'],
};
const COUNTY_REGION = new Map(Object.entries(ENGLAND).flatMap(([region, counties]) => counties.map(c => [c, region])));
const OTHER_COUNTIES = ['anglesey', 'isle of anglesey', 'gwynedd', 'conwy', 'denbighshire', 'flintshire', 'powys', 'ceredigion', 'pembrokeshire', 'carmarthenshire',
  'neath port talbot', 'vale of glamorgan', 'glamorgan', 'rhondda cynon taf', 'monmouthshire', 'gwent', 'dyfed', 'clwyd', 'blaenau gwent', 'torfaen',
  'aberdeenshire', 'angus', 'argyll and bute', 'argyll', 'clackmannanshire', 'dumfries and galloway', 'east ayrshire', 'north ayrshire', 'south ayrshire', 'ayrshire',
  'east lothian', 'west lothian', 'midlothian', 'lothian', 'fife', 'highland', 'highlands', 'moray', 'orkney', 'shetland', 'perth and kinross', 'scottish borders', 'borders',
  'lanarkshire', 'north lanarkshire', 'south lanarkshire', 'renfrewshire', 'east renfrewshire', 'inverclyde', 'dunbartonshire', 'east dunbartonshire', 'west dunbartonshire',
  'western isles', 'caithness', 'sutherland', 'stirlingshire',
  'county antrim', 'county down', 'county armagh', 'county fermanagh', 'county tyrone', 'county londonderry', 'fermanagh', 'tyrone'];
// The whole of a region or country: a listing placed only here is region-wide.
const REGION_WIDE = new Set(['london', 'greater london', 'england', 'scotland', 'wales', 'northern ireland', 'uk', 'united kingdom', 'great britain', 'britain', 'gb',
  'north east', 'north west', 'yorkshire and the humber', 'yorkshire and humber', 'east midlands', 'west midlands', 'midlands', 'east of england', 'eastern', 'east anglia',
  'south east', 'south west', 'north east england', 'north west england', 'south east england', 'south west england', 'home counties', 'nationwide', 'various']);
const COUNTRY = { scotland: 'Scotland', wales: 'Wales', england: 'England', 'northern ireland': 'Northern Ireland' };
const NOT_A_PLACE = new Set(['location not given', 'online', 'tbc', 'tba', 'virtual', 'multiple locations', 'various locations', 'uk wide', 'nationwide']);

const isCounty = k => COUNTY_REGION.has(k) || OTHER_COUNTIES.includes(k) || /shire$/.test(k);
const VENUE = /\b(street|road|lane|avenue|hall|centre|center|church|cathedral|school|college|market|castle|farm|house|hotel|inn|racecourse|showground|barns?|rooms|court|club|stadium|arena|museum|gallery|theatre|pavilion|gardens?|park|square|quay|pier|venue|estate|manor|abbey|priory|monument|library|chapel|ground|field|fields|common|recreation)\b/;
export const POSTCODE = /\b([A-Z]{1,2}\d[A-Z\d]?)\s*(\d[A-Z]{2})\b/i;
export const locationKey = l => [key(l.location), key(l.locality), key(l.region)].join('|');

// The listing's own words, split into place names and county/region evidence.
export function readLocation(listing) {
  const text = String(listing.location ?? '');
  const pc = text.match(POSTCODE), postcode = pc ? (pc[1] + pc[2]).toUpperCase() : null;
  const parts = text.replace(POSTCODE, ' ').split(/,|;|\||\/|\s[-–]\s|\(|\)/).map(key).filter(Boolean);
  const counties = [], regions = [], names = [];
  for (const k of [...parts, key(listing.region)].filter(Boolean)) {
    if (NOT_A_PLACE.has(k)) continue;
    if (REGION_WIDE.has(k)) regions.push(k);
    else if (isCounty(k)) counties.push(k);
  }
  const locality = key(listing.locality);
  if (locality && !REGION_WIDE.has(locality) && !isCounty(locality)) names.push(locality);
  // The town is usually the last plain part before the county. Earlier parts are
  // usually the venue, so one that reads like a venue or a road is not tried.
  const plain = parts.filter(k => !NOT_A_PLACE.has(k) && !REGION_WIDE.has(k) && !isCounty(k)).reverse();
  plain.forEach((k, i) => { if (!names.includes(k) && (i === 0 || !VENUE.test(k))) names.push(k); });
  // Last, the words in front of a venue: "Henley-on-Thames Town Hall", "Northallerton market".
  for (const k of plain) { const words = k.split(' '), at = words.findIndex(w => VENUE.test(w) || VENUE_LEAD.has(w)); const head = at > 0 ? words.slice(0, at).join(' ') : '';
    if (head && !names.includes(head) && !REGION_WIDE.has(head) && !isCounty(head)) names.push(head); }
  return { postcode, names, counties: [...new Set(counties)], regions: [...new Set(regions)] };
}
const VENUE_LEAD = new Set(['the', 'town', 'village', 'parish', 'community', 'local', 'corn', 'assembly', 'masonic', 'memorial', 'methodist', 'guildhall', 'exchange', 'sports', 'social', 'civic', 'leisure', 'council', 'markets']);

const fits = (place, county) => [place.county_unitary, place.district_borough].some(v => { const k = key(v); return k && (k === county || k.endsWith(' ' + county) || k.startsWith(county + ' ')); });
// London boroughs are still often given their old county ("Beckenham, Kent").
const LONDON_HISTORIC = ['kent', 'essex', 'surrey', 'middlesex', 'hertfordshire'];
const inRegion = (place, county) => COUNTY_REGION.get(county) === place.region || (place.region === 'London' && LONDON_HISTORIC.includes(county));
const country = regions => regions.map(r => COUNTRY[r]).find(Boolean) ?? null;
const REGION_NAME = { london: 'London', 'greater london': 'London', 'north east': 'North East', 'north west': 'North West', 'east midlands': 'East Midlands', 'west midlands': 'West Midlands',
  'east of england': 'Eastern', eastern: 'Eastern', 'south east': 'South East', 'south west': 'South West', 'yorkshire and the humber': 'Yorkshire and the Humber', 'yorkshire and humber': 'Yorkshire and the Humber' };
const regionOf = regions => regions.map(r => REGION_NAME[r]).find(Boolean) ?? null;
const best = list => { const top = Math.min(...list.map(p => RANK[p.local_type])), at = list.filter(p => RANK[p.local_type] === top); return at.length === 1 ? at[0] : null; };
// The one city or town among smaller places of the same name ("Oxford" the city, not a suburb elsewhere).
const largest = list => { const big = list.filter(p => p.local_type === 'City' || p.local_type === 'Town'); return big.length === 1 ? big[0] : null; };
// Ordnance Survey's official form of a name people shorten: "Royal Tunbridge Wells", "Lechlade-on-Thames".
const sameName = (p, name) => [p.name_1, p.name_2].some(v => { const k = key(v); return k && (k === name || k === 'royal ' + name || [' on ', ' upon ', ' under '].some(j => k.startsWith(name + j))); });

// One place name against the Ordnance Survey results for it.
export function choosePlace(name, results, { counties, regions }) {
  // A name with a road or venue word ("High Street", "Market Harborough") must be a real town, not a hamlet.
  const types = VENUE.test(name) ? WITHOUT_COUNTY : SETTLEMENTS;
  const same = (results ?? []).filter(p => types.includes(p.local_type) && sameName(p, name));
  if (!same.length) return { outcome: 'not_found' };
  const nation = country(regions), region = regionOf(regions);
  const inArea = same.filter(p => (!nation || p.country === nation) && (!region || p.region === region));
  if ((nation || region) && !inArea.length) return { outcome: 'conflict' };
  if (counties.length) {
    const direct = inArea.filter(p => counties.some(c => fits(p, c)));
    const unitary = direct.length ? [] : inArea.filter(p => counties.some(c => inRegion(p, c)) && p.county_unitary_type !== 'County');
    const found = direct.length ? direct : unitary;
    if (!found.length) return { outcome: 'conflict' };
    const pick = found.length === 1 ? found[0] : best(found);
    return pick ? { outcome: 'matched', place: pick, by: direct.length ? 'county' : 'region' } : { outcome: 'ambiguous' };
  }
  // No county: a region narrows enough for any settlement; otherwise only places named on their own.
  const named = region ? inArea : inArea.filter(p => WITHOUT_COUNTY.includes(p.local_type));
  const pick = named.length === 1 ? named[0] : largest(named);
  return pick ? { outcome: 'matched', place: pick, by: region ? 'region' : nation ? 'country' : 'unique' } : { outcome: named.length ? 'ambiguous' : 'not_found' };
}

const placeLabel = p => [p.name_1, p.county_unitary || p.district_borough || p.region].filter(Boolean).join(', ');

// The decision for one listing. `places(name)` and `postcode(pc)` return cached
// lookups (undefined = not looked up yet; the caller fetches and asks again).
export function resolveListing(listing, { places, postcode }) {
  const read = readLocation(listing);
  if (read.postcode) {
    const hit = postcode(read.postcode);
    if (hit === undefined) return { outcome: 'pending', need: { postcode: read.postcode } };
    if (hit && Number.isFinite(hit.latitude) && Number.isFinite(hit.longitude))
      return { outcome: 'postcode', lat: hit.latitude, lng: hit.longitude, precision: 'postcode', label: read.postcode, source: 'postcodes.io' };
  }
  let seen = 'not_found';
  for (const name of read.names) {
    const results = places(name);
    if (results === undefined) return { outcome: 'pending', need: { place: name } };
    const choice = choosePlace(name, results, read);
    if (choice.outcome === 'matched') {
      const p = choice.place;
      return { outcome: 'town', lat: p.latitude, lng: p.longitude, precision: 'town', label: placeLabel(p), local_type: p.local_type, by: choice.by, ref: p.code ?? null, source: 'os-open-names' };
    }
    if (choice.outcome !== 'not_found') seen = choice.outcome;
  }
  if (read.names.length) return { outcome: seen === 'not_found' ? 'unresolved' : seen };
  if (read.counties.length) return { outcome: 'county_only' };
  if (read.regions.length) return { outcome: 'region_wide' };
  return { outcome: 'no_location' };
}

// Only what a decision needs is kept from a place search.
export const trimPlaces = results => (results ?? []).filter(p => SETTLEMENTS.includes(p.local_type))
  .map(p => ({ code: p.code, name_1: p.name_1, name_2: p.name_2, local_type: p.local_type, county_unitary: p.county_unitary, county_unitary_type: p.county_unitary_type, district_borough: p.district_borough, region: p.region, country: p.country, latitude: p.latitude, longitude: p.longitude }));

// postcodes.io calls. A missing place or postcode is an answer (cached); a
// network failure or server error is not (retried on a later run).
export async function fetchPlaces(name, fetcher = fetch) {
  const res = await fetcher(`https://api.postcodes.io/places?q=${encodeURIComponent(name)}&limit=100`, { headers: { accept: 'application/json' } });
  if (res.status === 404) return [];
  if (!res.ok) throw new Error('places_' + res.status);
  return trimPlaces((await res.json()).result);
}
export async function fetchPostcode(pc, fetcher = fetch) {
  const res = await fetcher(`https://api.postcodes.io/postcodes/${encodeURIComponent(pc)}`, { headers: { accept: 'application/json' } });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('postcode_' + res.status);
  const r = (await res.json()).result;
  return r ? { latitude: r.latitude, longitude: r.longitude, country: r.country } : null;
}

// ---------------------------------------------------------------------------
// The catalogue step (each 30-minute run, before the snapshot is rebuilt).
//
// Every UK listing without a venue or address location is read once, and again
// only when its location text changes (a 'geo' listing event records what was
// read). Lookups are cached in catalogue_meta ('geo:place:<name>',
// 'geo:postcode:<pc>'), so a place or postcode is asked for once, ever, however
// many listings or rebuilds use it. Results go in the listing's own lat, lng and
// coordinate_precision, which the snapshot, the site's search and map and the
// hourly PitchList export already carry; re-imports without coordinates keep them.

// Older town points (imported from PitchList) reviewed on 26 Nov 2026 and found
// unsupported: placed only from notes or links, contradicting the listing's own
// county, or a county/borough centre. The listings stay; the points go.
export const UNSUPPORTED_POINTS = new Set([
  'ent_0d2ce4aafb86dcbcefce4d4c51de8f6f', 'ent_3a6dc605bb101e6fb345ea2810fa3a4c', 'ent_6611bd0cdfeffd3c9b0aa3c2a6e0c799', 'ent_8f0981d32b2b5158ae1de6296fe5691d',
  'ent_304b8d5d1a89b3d48192d3bc138a3b6d', 'ent_df8218a4be8646f249956ceae0325f0b', 'ent_eb2f2e6bc7c863814d8352de581f1601',
]);

// What a listing's coordinates become. null = leave them as they are.
export function placement(row, r) {
  const current = row.coordinate_precision ?? null;
  if (r.outcome === 'postcode' || r.outcome === 'town') return { lat: r.lat, lng: r.lng, coordinate_precision: r.precision };
  // Placed by us from text that has since changed and no longer names a place.
  if (current === 'town' || current === 'postcode') return { lat: null, lng: null, coordinate_precision: null };
  if (current === 'place' && UNSUPPORTED_POINTS.has(row.id)) return { lat: null, lng: null, coordinate_precision: null };
  // An older point for a listing that names only a region or country, at that region's generic centre
  // (central London for "London"): region-wide. An older point at a real venue or town (Borough Market,
  // Durham Market) came from the listing's own title and stays.
  if (current === 'place' && r.outcome === 'region_wide' && REGION_POINTS.some(([a, b]) => Math.abs(a - row.lat) < 0.002 && Math.abs(b - row.lng) < 0.002))
    return { lat: row.lat, lng: row.lng, coordinate_precision: 'area' };
  return null;
}
// PitchList's generic region centres (geo-radius.js): London, Scotland, Wales, Northern Ireland, North East,
// North West, South East, South West, the Midlands.
const REGION_POINTS = [[51.5072, -0.1276], [56.4907, -4.2026], [52.1307, -3.7837], [54.5973, -5.9301], [54.9783, -1.6178], [53.4808, -2.2426], [51.2787, 0.5217], [51.4545, -2.5879], [52.4862, -1.8904]];

const META = 'INSERT INTO catalogue_meta(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value';
export async function assignTowns(db, now, { fetcher = fetch, maxLookups = 40, maxWrites = 100 } = {}) {
  const rows = (await db.prepare("SELECT * FROM listings WHERE status='published' AND country='GB' AND (coordinate_precision IS NULL OR coordinate_precision NOT IN ('venue','address'))").all()).results;
  const read = new Map();
  for (const e of (await db.prepare("SELECT listing_id, detail FROM listing_events WHERE kind='geo' ORDER BY id").all()).results) { try { read.set(e.listing_id, JSON.parse(e.detail).key); } catch { /* not ours */ } }
  const places = new Map(), postcodes = new Map();
  for (const m of (await db.prepare("SELECT key, value FROM catalogue_meta WHERE key LIKE 'geo:%'").all()).results) {
    if (m.key.startsWith('geo:place:')) places.set(m.key.slice(10), JSON.parse(m.value));
    else if (m.key.startsWith('geo:postcode:')) postcodes.set(m.key.slice(13), JSON.parse(m.value));
  }
  const summary = { waiting: 0, read: 0, placed: 0, cleared: 0, region_wide: 0, lookups: 0, deferred: 0 };
  let offline = false, writes = 0;
  for (const row of rows) {
    const k = locationKey(row);
    if (read.get(row.id) === k) continue;
    summary.waiting++;
    if (writes >= maxWrites) { summary.deferred++; continue; }
    let r;
    for (;;) {
      r = resolveListing(row, { places: n => places.get(n), postcode: p => postcodes.get(p) });
      if (r.outcome !== 'pending') break;
      if (offline || summary.lookups >= maxLookups) break;
      summary.lookups++;
      try {
        if (r.need.place) { const v = await fetchPlaces(r.need.place, fetcher); places.set(r.need.place, v); await db.prepare(META).bind('geo:place:' + r.need.place, JSON.stringify(v)).run(); }
        else { const v = await fetchPostcode(r.need.postcode, fetcher); postcodes.set(r.need.postcode, v); await db.prepare(META).bind('geo:postcode:' + r.need.postcode, JSON.stringify(v)).run(); }
      } catch { offline = true; } // postcodes.io unavailable: carry on from the cache, retry the rest next run
    }
    if (r.outcome === 'pending') { summary.deferred++; continue; }
    const next = placement(row, r);
    const moved = next && (next.lat !== row.lat || next.lng !== row.lng || next.coordinate_precision !== (row.coordinate_precision ?? null));
    if (moved) {
      const listing = { ...row, sells: JSON.parse(row.sells ?? '[]'), ...(typeof row.details === 'string' ? { details: detailsOf(row) } : {}), ...next };
      await db.prepare('UPDATE listings SET lat=?,lng=?,coordinate_precision=?,content_hash=?,last_changed_at=? WHERE id=?')
        .bind(next.lat, next.lng, next.coordinate_precision, await contentHash(listing), now, row.id).run();
      if (next.coordinate_precision === 'area') summary.region_wide++; else if (next.lat === null) summary.cleared++; else summary.placed++;
    }
    const detail = { key: k, outcome: r.outcome, ...(r.label ? { place: r.label, source: r.source, by: r.by ?? null } : {}), ...(moved ? { precision: next.coordinate_precision, was: [row.lat ?? null, row.lng ?? null, row.coordinate_precision ?? null] } : {}) };
    await db.prepare('INSERT INTO listing_events(listing_id,kind,detail,at) VALUES (?,?,?,?)').bind(row.id, 'geo', JSON.stringify(detail), now).run();
    summary.read++; writes++;
  }
  return summary;
}
