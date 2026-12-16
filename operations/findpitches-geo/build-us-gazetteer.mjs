// Builds platform/findpitches-geo/us-gazetteer-data.mjs from US Census Bureau files (public domain, no API, no cost):
//   2024_Gaz_zcta_national.txt        ZIP Code Tabulation Areas with an internal point
//   2024_Gaz_place_national.txt       incorporated places and census-designated places, with state and internal point
//   tab20_zcta520_county20_natl.txt   2020 ZCTA-to-county relationship (a ZIP's state = the state of its largest land part)
// Download (once a year, when the Census publishes a new Gazetteer):
//   https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2024_Gazetteer/2024_Gaz_zcta_national.zip
//   https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2024_Gazetteer/2024_Gaz_place_national.zip
//   https://www2.census.gov/geo/docs/maps-data/data/rel2020/zcta520/tab20_zcta520_county20_natl.txt
// Usage: node operations/findpitches-geo/build-us-gazetteer.mjs <dir with the three unzipped .txt files>
// The output is deterministic (sorted); the file checksums are recorded in it.
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto';
const dir = process.argv[2];
if (!dir) { console.error('usage: node build-us-gazetteer.mjs <census dir>'); process.exit(1); }
// Also sub-est2023.csv (Census city and town population estimates, public domain), used only to list the largest
// place first when a city name is ambiguous:
//   https://www2.census.gov/programs-surveys/popest/datasets/2020-2023/cities/totals/sub-est2023.csv
const FILES = { zcta: '2024_Gaz_zcta_national.txt', place: '2024_Gaz_place_national.txt', rel: 'tab20_zcta520_county20_natl.txt', pop: 'sub-est2023.csv' };
const raw = Object.fromEntries(Object.entries(FILES).map(([k, f]) => [k, fs.readFileSync(path.join(dir, f))]));
const sha = Object.fromEntries(Object.entries(raw).map(([k, b]) => [FILES[k], crypto.createHash('sha256').update(b).digest('hex')]));
const lines = b => b.toString('utf8').replace(/^﻿/, '').split(/\r?\n/).filter(Boolean);
const tsv = b => { const [h, ...r] = lines(b); const k = h.split('\t').map(s => s.trim()); return r.map(l => Object.fromEntries(l.split('\t').map((v, i) => [k[i], v.trim()]))); };
const e3 = x => Math.round(Number(x) * 1000);

const places = tsv(raw.place), FIPS = {};
for (const p of places) FIPS[p.GEOID.slice(0, 2)] = p.USPS;
// ZIP -> state: the state of the county holding the largest land part of the ZCTA.
const best = new Map(); { const [h, ...rows] = lines(raw.rel); const k = h.split('|');
  const iz = k.indexOf('GEOID_ZCTA5_20'), ic = k.indexOf('GEOID_COUNTY_20'), ia = k.indexOf('AREALAND_PART');
  for (const l of rows) { const c = l.split('|'); if (!c[iz]) continue; const a = Number(c[ia]), st = FIPS[c[ic].slice(0, 2)]; if (st && (!best.has(c[iz]) || best.get(c[iz]).a < a)) best.set(c[iz], { a, st }); } }
const zips = tsv(raw.zcta).filter(z => best.has(z.GEOID)).map(z => `${z.GEOID}:${e3(z.INTPTLAT)},${e3(z.INTPTLONG)},${best.get(z.GEOID).st}`).sort();

// Places: the name without its legal suffix ("Abanda CDP" -> Abanda; "Los Angeles city" -> Los Angeles).
// Flags: g = an active government (incorporated place or consolidated city); c = a census-designated place or other.
// Consolidated cities are also listed under their city part (Nashville-Davidson -> Nashville; Louisville/Jefferson County -> Louisville).
const SUFFIX = / (city and borough|city|town|village|borough|cdp|comunidad|zona urbana|township|municipality|corporation|plantation)$/i;
// Population (thousands, 2023 estimate) of incorporated places (162) and consolidated cities (170), by GEOID.
const POP = new Map(); { const [h, ...rows] = lines(raw.pop); const k = h.split(',');
  const iL = k.indexOf('SUMLEV'), iS = k.indexOf('STATE'), iP = k.indexOf('PLACE'), iE = k.indexOf('POPESTIMATE2023');
  for (const l of rows) { const c = l.split(','); if (c[iL] === '162' || c[iL] === '170') POP.set(c[iS] + c[iP], Math.round(Number(c[iE]) / 1000)); } }
const out = new Set();
for (const p of places) {
  const consolidated = /\(balance\)|government|urban county/i.test(p.NAME);
  const name = p.NAME.replace(/ \(balance\)$/, '').replace(/ (metro|metropolitan|unified|consolidated) government$/i, '').replace(/ urban county$/i, '').replace(SUFFIX, '').trim();
  const flag = p.FUNCSTAT === 'A' || consolidated ? 'g' : 'c', lat = e3(p.INTPTLAT), lng = e3(p.INTPTLONG);
  if (/[|;]/.test(name)) continue;
  const pop = POP.get(p.GEOID) ?? '';
  out.add(`${name}|${p.USPS}|${lat}|${lng}|${flag}|${pop}`);
  if (consolidated && /[-\/]/.test(name)) out.add(`${name.split(/[-\/]/)[0].trim()}|${p.USPS}|${lat}|${lng}|g|${pop}`);
  // The everyday name where the official one differs: "San Buenaventura (Ventura)" is also Ventura; a few by hand.
  const paren = name.match(/^(.+?) \((.+)\)$/);
  if (paren) { out.add(`${paren[1]}|${p.USPS}|${lat}|${lng}|${flag}|${pop}`); out.add(`${paren[2]}|${p.USPS}|${lat}|${lng}|${flag}|${pop}`); }
  const everyday = { 'Boise City|ID': 'Boise', 'Urban Honolulu|HI': 'Honolulu' }[`${name}|${p.USPS}`];
  if (everyday) out.add(`${everyday}|${p.USPS}|${lat}|${lng}|g|${pop}`);
}
const placeRows = [...out].sort();
const target = new URL('../../platform/findpitches-geo/us-gazetteer-data.mjs', import.meta.url);
fs.mkdirSync(new URL('.', target), { recursive: true });
fs.writeFileSync(target, `// Generated by operations/findpitches-geo/build-us-gazetteer.mjs from US Census Bureau public-domain data. Do not edit.
// ZIPS: "zip:lat*1000,lng*1000,state" (ZCTA internal points; a ZIP's state from the 2020 ZCTA-county relationship).
// PLACES: "name|state|lat*1000|lng*1000|flag|population" (flag g = active government or consolidated city, c = census-designated
// place; population in thousands, 2023 estimate, incorporated places only: used only to list the largest place first).
export const SOURCES = ${JSON.stringify({ publisher: 'US Census Bureau (public domain)', gazetteer: 2024, relationship: 2020, population: 2023, sha256: sha })};
export const ZIPS = ${JSON.stringify(zips.join(';'))};
export const PLACES = ${JSON.stringify(placeRows.join(';'))};
`);
console.log(`wrote ${path.basename(target.pathname)}: ${zips.length} ZIPs, ${placeRows.length} place names, ${(fs.statSync(target).size / 1024).toFixed(0)} KB`);
