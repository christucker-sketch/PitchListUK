// One-way export of FindPitches' UK listings to PitchList UK (pitchlist.uk).
//
// Once an hour the customer site's scheduled run reads the catalogue exactly as findpitches.com serves it (same
// snapshot, same publication and date rules) and writes the UK listings into a KV namespace used for nothing else,
// findpitches-pitchlist-catalogue (binding PITCHLIST_CATALOGUE_KV, key findpitches:uk:catalogue). FindPitches has no
// access to PitchList's access tokens or other data. PitchList reads that value and merges it with its own listings
// (pitchlist functions/_lib/findpitches-catalogue.mjs). Nothing flows back: PitchList never writes to FindPitches.
//
// Safety: an unavailable or stale catalogue (readCatalogue refuses it), fewer than MIN_ROWS UK listings, or a drop
// to less than half of the last export is refused and logged, and the last good export stays in place. A run with
// nothing new writes nothing. The export keeps the listings that left since earlier runs (`retired`, 180 days), so
// PitchList can drop its own copy of a listing that FindPitches has withdrawn.
import { readCatalogue } from './customer-catalogue.mjs';
import { noteCustomerEvent } from './customer-security.mjs';

export const PITCHLIST_EXPORT_KEY = 'findpitches:uk:catalogue';
export const PITCHLIST_EXPORT_SCHEMA = 'findpitches-pitchlist-export-v1';
const MIN_ROWS = 100, MIN_SHARE = 0.5, RETIRED_DAYS = 180, MAX_RETIRED = 5000;

// A served UK listing -> the fields PitchList uses, including the links it shows to its own subscribers only.
export function exportRow(r) {
  return {
    id: r.id, title: r.title, type: r.type ?? null, kind: r.kind ?? null,
    organiser: { name: r.organiser?.name ?? null, type: r.organiser?.type ?? null },
    location: { label: r.location?.label ?? null, locality: r.location?.locality ?? null, region: r.location?.region ?? null, region_name: r.location?.region_name ?? null, lat: r.location?.lat ?? null, lng: r.location?.lng ?? null, precision: r.location?.precision ?? null },
    dates: { start: r.dates?.start ?? null, end: r.dates?.end ?? null, recurring: Boolean(r.dates?.recurring), application_deadline: r.dates?.application_deadline ?? null },
    application: { status: r.application?.status ?? null, deadline: r.application?.deadline ?? null },
    fee: { text: r.fee?.text ?? null }, sells: Array.isArray(r.sells) ? r.sells : [], notes: r.notes ?? null,
    checked: { last_checked: r.checked?.last_checked ?? null },
    application_url: r._restricted?.application_url ?? r.access?.application_url ?? null,
    source_url: r._restricted?.source_url ?? r.access?.source_url ?? null
  };
}

const stable = value => JSON.stringify(value);
async function sha256(text) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  return [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
}

// Decide what to write. Pure apart from hashing: previous export (or null), served UK rows, time, catalogue as_of.
export async function planExport(previous, served, now, catalogueAsOf) {
  const rows = served.filter(r => r.market === 'GB').map(exportRow).filter(r => r.id && r.title).sort((a, b) => a.id.localeCompare(b.id));
  if (rows.length < MIN_ROWS) return { refused: 'too_few_rows', count: rows.length };
  if (previous?.count && rows.length < previous.count * MIN_SHARE) return { refused: 'shrank_by_half', count: rows.length, previous: previous.count };
  const hashes = new Map(await Promise.all(rows.map(async r => [r.id, await sha256(stable(r))])));
  const before = new Map((previous?.rows ?? []).map(r => [r.id, r]));
  const beforeHashes = new Map(await Promise.all([...before.values()].map(async r => [r.id, await sha256(stable(r))])));
  const summary = { added: 0, updated: 0, unchanged: 0, retired: 0, total: rows.length };
  for (const r of rows) summary[!beforeHashes.has(r.id) ? 'added' : beforeHashes.get(r.id) === hashes.get(r.id) ? 'unchanged' : 'updated']++;
  const current = new Set(rows.map(r => r.id)), cutoff = Date.parse(now) - RETIRED_DAYS * 864e5;
  const leaving = [...before.values()].filter(r => !current.has(r.id)).map(r => ({ id: r.id, keys: [r.application_url, r.source_url].filter(Boolean), retired_at: now }));
  summary.retired = leaving.length;
  const retired = [...leaving, ...(previous?.retired ?? []).filter(r => !current.has(r.id) && !leaving.some(l => l.id === r.id) && Date.parse(r.retired_at) >= cutoff)].slice(0, MAX_RETIRED);
  const content_hash = await sha256(stable({ rows, retired: retired.map(r => r.id) }));
  if (previous?.content_hash === content_hash) return { unchanged: true, summary };
  return { payload: { schema: PITCHLIST_EXPORT_SCHEMA, built_at: now, catalogue_as_of: catalogueAsOf ?? null, count: rows.length, content_hash, summary, rows, retired }, summary };
}

// The scheduled run. Never throws; every outcome is logged as customer_operation_events kind 'pitchlist_export'.
export async function pitchListExportTick(env, now = new Date().toISOString()) {
  const kv = env.PITCHLIST_CATALOGUE_KV, db = env.V3_CUSTOMER_DB, note = outcome => db ? noteCustomerEvent(db, 'pitchlist_export', outcome, now).catch(() => {}) : null;
  if (!kv) return { outcome: 'disabled' };
  let catalogue;
  try { catalogue = await readCatalogue(env, now, { market: 'GB' }); } catch { await note('upstream_unavailable'); return { outcome: 'upstream_unavailable' }; }
  let previous = null;
  try { previous = await kv.get(PITCHLIST_EXPORT_KEY, { type: 'json' }); } catch { previous = null; }
  if (previous?.schema !== PITCHLIST_EXPORT_SCHEMA) previous = null;
  const plan = await planExport(previous, catalogue.rows ?? [], now, catalogue.as_of);
  if (plan.refused) { await note('refused_' + plan.refused); return { outcome: 'refused', ...plan }; }
  if (plan.unchanged) { await note('unchanged'); return { outcome: 'unchanged', summary: plan.summary }; }
  try { await kv.put(PITCHLIST_EXPORT_KEY, JSON.stringify(plan.payload)); } catch { await note('write_failed'); return { outcome: 'write_failed' }; }
  const s = plan.summary;
  await note(`exported:${s.total}:added=${s.added},updated=${s.updated},unchanged=${s.unchanged},retired=${s.retired}`);
  return { outcome: 'exported', summary: s };
}
