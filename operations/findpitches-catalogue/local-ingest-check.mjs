// Deliver a pipeline's export file to a LOCAL catalogue through the real
// Worker route (POST /imports), on top of the recovery catalogue's initial
// load, and report what the catalogue did with it. No network, no Cloudflare.
//
//   node operations/findpitches-catalogue/local-ingest-check.mjs --pipeline mycelium --file export.jsonl [--out report.json]
//
// Answers: does the export satisfy the ingest contract, and how many of its
// records are listings the catalogue did not already have?
import fs from 'node:fs';
import catalogue from '../../platform/findpitches-catalogue/worker.mjs';
import { SNAPSHOT_KEY } from '../../platform/findpitches-catalogue/snapshot.mjs';
import { openCatalogue, loadRealSources } from './local.mjs';

const arg = name => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : null);
const pipeline = arg('--pipeline') ?? 'mycelium', file = arg('--file'), out = arg('--out');
if (!file || !['producer', 'mycelium'].includes(pipeline)) { console.error('usage: local-ingest-check.mjs --pipeline producer|mycelium --file export.jsonl [--out report.json]'); process.exit(2); }
const records = fs.readFileSync(file, 'utf8').split('\n').filter(l => l.trim()).map(l => JSON.parse(l));

const db = openCatalogue(), kv = new Map(), TOKEN = 'local-check-token-0123456789abcdef';
const env = { CATALOGUE_DB: db, CATALOGUE_KV: { put: async (k, v) => { kv.set(k, v); }, get: async k => kv.get(k) ?? null },
  CATALOGUE_OPERATOR_TOKEN: 'local-check-operator-0123456789abcdef', [pipeline === 'producer' ? 'CATALOGUE_INGEST_TOKEN' : 'CATALOGUE_MYCELIUM_TOKEN']: TOKEN };
const one = (sql, ...v) => db.sqlite.prepare(sql).get(...v), all = (sql, ...v) => db.sqlite.prepare(sql).all(...v);
const publish = async () => { const pending = []; await catalogue.scheduled({}, env, { waitUntil: p => pending.push(p) }); await Promise.all(pending); return JSON.parse(kv.get(SNAPSHOT_KEY)); };

await loadRealSources(db, new Date().toISOString());
const before = { listings: one('SELECT COUNT(*) AS n FROM listings').n, snapshot: (await publish()).count, uk_published: one("SELECT COUNT(*) AS n FROM listings WHERE status='published' AND country='GB'").n,
  uk_source_sites: one("SELECT COUNT(DISTINCT source_host) AS n FROM listings WHERE status='published' AND country='GB'").n };

const totals = { accepted: 0, rejected: 0, new_listings: 0, changed_listings: 0, not_listed: {} };
for (let i = 0; i < records.length; i += 25) {
  const response = await catalogue.fetch(new Request('https://catalogue.internal/imports', { method: 'POST', headers: { authorization: 'Bearer ' + TOKEN, 'content-type': 'application/json' }, body: JSON.stringify({ records: records.slice(i, i + 25) }) }), env);
  if (!response.ok) throw new Error('imports HTTP ' + response.status);
  const r = await response.json();
  for (const k of ['accepted', 'rejected', 'new_listings', 'changed_listings']) totals[k] += r[k];
  for (const [k, v] of Object.entries(r.not_listed ?? {})) totals.not_listed[k] = (totals.not_listed[k] ?? 0) + v;
}
// Send it all again: the contract says a repeat changes nothing.
let repeatNew = 0, repeatChanged = 0;
for (let i = 0; i < records.length; i += 25) {
  const r = await (await catalogue.fetch(new Request('https://catalogue.internal/imports', { method: 'POST', headers: { authorization: 'Bearer ' + TOKEN, 'content-type': 'application/json' }, body: JSON.stringify({ records: records.slice(i, i + 25) }) }), env)).json();
  repeatNew += r.new_listings; repeatChanged += r.changed_listings;
}
const snapshot = await publish();
const mine = all('SELECT status, COALESCE(status_reason,\'\') AS reason, kind, COUNT(*) AS n FROM listings WHERE origin=? GROUP BY 1,2,3', pipeline);
const report = {
  pipeline, records: records.length, receipt: totals, repeat_delivery: { new_listings: repeatNew, changed_listings: repeatChanged },
  catalogue_before: before,
  catalogue_after: { listings: one('SELECT COUNT(*) AS n FROM listings').n, snapshot: snapshot.count, uk_published: one("SELECT COUNT(*) AS n FROM listings WHERE status='published' AND country='GB'").n,
    uk_source_sites: one("SELECT COUNT(DISTINCT source_host) AS n FROM listings WHERE status='published' AND country='GB'").n },
  listings_owned_by_pipeline: mine,
  merged_into_existing_listings: records.length - totals.new_listings - Object.values(totals.not_listed).reduce((a, b) => a + b, 0) - totals.rejected,
  published_and_in_snapshot: all("SELECT id FROM listings WHERE origin=? AND status='published'", pipeline).filter(l => snapshot.items.some(i => i.id === l.id || (i.alias_ids ?? []).includes(l.id))).length,
  council_routes_published: one("SELECT COUNT(*) AS n FROM listings WHERE origin=? AND status='published' AND organiser_type='council'", pipeline).n,
};
db.close();
const text = JSON.stringify(report, null, 1);
if (out) fs.writeFileSync(out, text + '\n');
console.log(text);
