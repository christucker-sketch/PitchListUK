// Delivery checks against a deployed STAGING catalogue Worker, using the Pi's
// own delivery runner (unchanged code) and the 26 real producer records in
// tests/findpitches-catalogue/fixtures. It writes test listings to the
// catalogue it is pointed at, so it refuses any address without "staging".
//
//   CATALOGUE_URL=https://<staging origin> CATALOGUE_INGEST_TOKEN=... CATALOGUE_OPERATOR_TOKEN=... \
//     node operations/findpitches-catalogue/staging-delivery-check.mjs --state <private dir> [--out report.json]
//
// Tokens are read from the environment and written only to the runner's token
// file inside <private dir>.
import fs from 'node:fs';
import path from 'node:path';
import { deliveryCycle } from '../../producer/fp-discovery-lab/deploy/pi/delivery/producer-runner.mjs';

const args = process.argv.slice(2), value = name => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
const origin = process.env.CATALOGUE_URL?.replace(/\/$/, ''), ingest = process.env.CATALOGUE_INGEST_TOKEN, operator = process.env.CATALOGUE_OPERATOR_TOKEN, dir = value('--state'), outFile = value('--out');
if (!origin || !ingest || !operator || !dir) { console.error('usage: CATALOGUE_URL=... CATALOGUE_INGEST_TOKEN=... CATALOGUE_OPERATOR_TOKEN=... staging-delivery-check.mjs --state <private dir>'); process.exit(2); }
if (!/staging/.test(new URL(origin).hostname)) { console.error('refusing: this check writes test records and only runs against a staging address'); process.exit(2); }
fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });

const DAY = 86400000, FIXTURE_DAY = '2026-10-05';
const SAMPLE = fs.readFileSync(new URL('../../tests/findpitches-catalogue/fixtures/producer-export-sample.jsonl', import.meta.url), 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line));
const iso = ms => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z'), dayOf = ms => new Date(ms).toISOString().slice(0, 10);
const shift = (date, days) => (date ? dayOf(Date.parse(date + 'T12:00:00Z') + days * DAY) : date);
// As in the test suite: stamp the record as checked recently and move a future
// event's dates forward together, so the sample has not expired.
function delivered(record, checkedHoursAgo) {
  const anchor = record.event_start ?? record.application_deadline;
  const days = anchor && anchor >= FIXTURE_DAY ? Math.round((Date.now() + (record.event_start ? 60 : 30) * DAY - Date.parse(anchor + 'T12:00:00Z')) / DAY) : 0;
  const checked = iso(Date.now() - checkedHoursAgo * 3600000);
  return { ...record, last_checked: checked, last_seen: checked, event_start: shift(record.event_start, days), event_end: shift(record.event_end, days), application_deadline: shift(record.application_deadline, days) };
}

const calls = [];
const fetcher = async (url, options = {}) => {
  const started = performance.now(), response = await fetch(url, options);
  calls.push({ route: (options.method ?? 'GET') + ' ' + new URL(url).pathname, status: response.status, ms: Math.round(performance.now() - started) });
  return response;
};
fs.writeFileSync(path.join(dir, 'token.env'), 'V3_INGEST_TOKEN=' + ingest + '\n');
const exportFile = path.join(dir, 'export.jsonl');
const config = { input_file: exportFile, ingest_url: origin, token_file: path.join(dir, 'token.env'), state_dir: path.join(dir, 'state'), environment: 'shadow', interval_seconds: 900 };
const pick = r => ({ status: r.status, records: r.records, accepted: r.accepted, rejected: r.rejected, inserted: r.inserted, duplicates: r.duplicates, unchanged_export: r.unchanged_export, error: r.error ?? null, error_detail: r.error_detail ?? null });
async function deliver(records) {
  fs.writeFileSync(exportFile, records.map(r => JSON.stringify(r)).join('\n') + '\n');
  const before = calls.length, receipt = await deliveryCycle(config, { fetcher }), mine = calls.slice(before).filter(c => c.route === 'POST /imports');
  return { ...pick(receipt), import_requests: mine.length, import_ms: mine.map(c => c.ms) };
}
const operatorGet = async route => (await fetch(origin + route, { headers: { authorization: 'Bearer ' + operator } })).json();
const totals = async () => { const s = await operatorGet('/status'), out = { listings: 0, published: 0 }; for (const c of s.counts) { out.listings += c.n; if (c.status === 'published') out.published += c.n; } out.rejections = s.rejections; return out; };
const direct = async (records, token = ingest) => { const r = await fetch(origin + '/imports', { method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: JSON.stringify({ records }) }); return { status: r.status, body: await r.json().catch(() => null) }; };

const report = { catalogue: origin, started_at: new Date().toISOString(), steps: {} };
const current = SAMPLE.filter(r => r.channel === 'current'), base = current.map(r => delivered(r, 30));
report.sample = { records: base.length, lanes: [...new Set(base.map(r => r.discovery_source))], countries: [...new Set(base.map(r => r.country_code))], dated: base.filter(r => r.event_start).length, standing: base.filter(r => !r.event_start).length, origin_refs: base.map(r => r.opportunity_id) };
report.before = await totals();

// 1. First delivery of real producer records.
report.steps.first_delivery = await deliver(base);
report.after_first = await totals();
// 2. The same export again: the runner sends nothing.
report.steps.same_file_again = await deliver(base);
// 3. Three later cycles in which only the producer's check time moves by 3 hours.
report.steps.check_time_only = [];
for (let cycle = 1; cycle <= 3; cycle++) report.steps.check_time_only.push(await deliver(base.map(r => ({ ...r, last_checked: iso(Date.parse(r.last_checked) + cycle * 3 * 3600000) }))));
report.after_repeats = await totals();
// 4. A material change to one dated record: deadline and title.
const target = base.find(r => r.event_start && r.application_deadline) ?? base.find(r => r.event_start), changedTitle = target.event_name + ' (updated)';
const updated = base.map(r => (r === target ? { ...r, event_name: changedTitle, application_deadline: shift(r.application_deadline ?? r.event_start, -3), last_checked: iso(Date.now() - 3600000) } : r));
report.steps.material_change = { origin_ref: target.opportunity_id, ...(await deliver(updated)) };
// 5. The producer withdraws a different record.
const gone = base.find(r => r !== target && !r.event_start) ?? base.find(r => r !== target);
const withdrawn = updated.map(r => (r === gone ? { ...r, channel: 'retired', export_readiness: 'RETIRED', lifecycle_event: 'WITHDRAWN', last_checked: iso(Date.now() - 1800000) } : r));
report.steps.withdrawal = { origin_ref: gone.opportunity_id, ...(await deliver(withdrawn)) };
report.after_changes = await totals();
// 6. Records that cannot be listed, and input that is not a record.
report.steps.unlistable = await direct([{ ...base[0], opportunity_id: 'fdx1_stagingcheck_country', country_code: 'ZZ' }, { ...base[0], opportunity_id: 'fdx1_stagingcheck_noroute', source_url: null, application_url: null, application_routes: [] }, 'not a record', { ...base[0], opportunity_id: 'fdx1_stagingcheck_types', event_name: { nested: true } }]);
// 7. Authentication: no token, a wrong token, the operator token on the pipeline route, the pipeline token on an operator route.
report.steps.auth = {
  no_token: (await fetch(origin + '/imports', { method: 'POST', body: '{"records":[]}' })).status,
  wrong_token: (await direct([], 'x'.repeat(43))).status,
  operator_token_on_imports: (await direct([], operator)).status,
  pipeline_token_on_status: (await fetch(origin + '/status', { headers: { authorization: 'Bearer ' + ingest } })).status,
  pipeline_token_on_review: (await fetch(origin + '/review', { method: 'POST', headers: { authorization: 'Bearer ' + ingest, 'content-type': 'application/json' }, body: '{}' })).status,
  too_many_records: (await direct(Array.from({ length: 101 }, () => base[0]))).status,
};
report.after = await totals();
report.health = await (await fetch(origin + '/health')).json();
report.finished_at = new Date().toISOString();
if (outFile) fs.writeFileSync(outFile, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report, null, 2));
