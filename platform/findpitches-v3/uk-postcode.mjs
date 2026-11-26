// The customer's search origin from a UK postcode: postcodes.io, the lookup PitchList
// UK already uses, with the same fallbacks (a full postcode, then its district; a
// partial one such as "ME15 6" is its district). Any spacing or case is accepted.
// Answers are cached at the edge, so a postcode is looked up rarely, not per search.
// Distances are straight lines; to a town centre they are approximate.
import {customerError} from './customer-security.mjs';

const FULL = /^[A-Z]{1,2}\d[A-Z\d]?\d[A-Z]{2}$/, OUTCODE = /^(?:GIR|[A-Z]{1,2}\d[A-Z\d]?)$/, PARTIAL = /^[A-Z]{1,2}\d[A-Z\d]?\d$/;
export const normalisePostcode = value => String(value ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
export function postcodeCandidates(value) {
  const pc = normalisePostcode(value);
  if (!pc || pc.length > 8) return [];
  if (FULL.test(pc)) return [{ type: 'postcodes', value: pc }, { type: 'outcodes', value: pc === 'GIR0AA' ? 'GIR' : pc.slice(0, -3) }];
  if (!OUTCODE.test(pc) && !PARTIAL.test(pc)) return [];
  const out = OUTCODE.test(pc) ? [{ type: 'outcodes', value: pc }] : [];
  if (PARTIAL.test(pc) && OUTCODE.test(pc.slice(0, -1))) out.push({ type: 'outcodes', value: pc.slice(0, -1) });
  return out;
}
export const looksLikePostcode = value => postcodeCandidates(value).length > 0;
const display = c => c.type === 'postcodes' ? c.value.slice(0, -3) + ' ' + c.value.slice(-3) : c.value;
const CACHE = { cacheEverything: true, cacheTtlByStatus: { '200-299': 2592000, 404: 86400, '500-599': 0 } };

// -> { kind: 'point', label, query, lat, lng, precision } or a customer error:
// postcode_not_found (400) for a postcode that does not exist, postcode_lookup_unavailable
// (503) when postcodes.io cannot be reached, so one is never mistaken for the other.
export async function resolvePostcode(value, fetcher = fetch) {
  const candidates = postcodeCandidates(value);
  if (!candidates.length) throw customerError('postcode_not_found', 400);
  let unavailable = false;
  for (const c of candidates) {
    let res;
    try { res = await fetcher(`https://api.postcodes.io/${c.type}/${encodeURIComponent(c.value)}`, { headers: { accept: 'application/json' }, cf: CACHE }); }
    catch { unavailable = true; continue; }
    if (res.status === 404) continue;
    if (!res.ok) { unavailable = true; continue; }
    const r = (await res.json().catch(() => ({})))?.result;
    if (r && Number.isFinite(r.latitude) && Number.isFinite(r.longitude))
      return { kind: 'point', label: display(c), query: String(value).trim().slice(0, 20), lat: r.latitude, lng: r.longitude, precision: c.type === 'postcodes' ? 'postcode' : 'postcode_district' };
  }
  throw unavailable ? customerError('postcode_lookup_unavailable', 503) : customerError('postcode_not_found', 400);
}

export function distanceKm(a, b) {
  const rad = d => d * Math.PI / 180, dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 6371.0088 * 2 * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s));
}
