// Benchmark the catalogue on the real opportunity data in this repository.
//
//   node operations/findpitches-catalogue/benchmark.mjs [--out report.json]
//
// Measures coverage, storage, 30 days of simulated re-delivery and rechecking,
// and customer read performance. Local only: no network, no Cloudflare.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { openCatalogue, realSources, loadRealSources } from './local.mjs';
import { upsertMany } from '../../platform/findpitches-catalogue/store.mjs';
import { runChecks } from '../../platform/findpitches-catalogue/freshness.mjs';
import { buildSnapshot } from '../../platform/findpitches-catalogue/snapshot.mjs';
import { addDays } from '../../platform/findpitches-catalogue/model.mjs';
import { readCatalogue, search, homepage } from '../../platform/findpitches-v3/customer-catalogue.mjs';

const out = process.argv.includes('--out') ? process.argv[process.argv.indexOf('--out') + 1] : null;
const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fp-catalogue-')), 'catalogue.sqlite');
const db = openCatalogue(file), all = sql => db.sqlite.prepare(sql).all();
// Skip per-statement disk syncs so the 30-day simulation runs in seconds; this
// does not change what is stored or how large the file is.
db.sqlite.exec('PRAGMA synchronous=OFF; PRAGMA journal_mode=MEMORY;');
const bytes = () => { const p = db.sqlite.prepare('PRAGMA page_count').get().page_count, s = db.sqlite.prepare('PRAGMA page_size').get().page_size; return p * s; };
const start = new Date().toISOString(), sources = realSources();

// 1. Import everything.
let t = performance.now();
const imported = await loadRealSources(db, start, sources);
const importMs = performance.now() - t;
const { snapshot } = await buildSnapshot(db, start);

const coverage = all(`SELECT country, COUNT(*) AS published, COUNT(DISTINCT source_host) AS source_sites, COUNT(DISTINCT organiser) AS named_organisers,
    SUM(kind='evergreen') AS evergreen, SUM(kind='recurring') AS recurring, SUM(kind='dated') AS dated, SUM(organiser_type='council') AS council
  FROM listings WHERE status='published' GROUP BY country ORDER BY published DESC`);
const suppressed = all("SELECT status_reason AS reason, COUNT(*) AS n FROM listings WHERE status='suppressed' GROUP BY 1 ORDER BY 2 DESC");
const concentration = all(`SELECT country, source_host, COUNT(*) AS n FROM listings WHERE status='published' AND country IN ('GB','US') GROUP BY 1,2 ORDER BY 3 DESC LIMIT 6`);
const storage0 = { rows: all('SELECT COUNT(*) AS n FROM listings')[0].n, bytes: bytes(), snapshot_bytes: JSON.stringify(snapshot).length };

// 2. Thirty days of operation: the producer re-delivers every record daily with
// a new check time (what filled the V3 database), and due sources are checked.
const okPage = async url => Object.defineProperty(new Response('<html><body>Apply for a pitch</body></html>', { status: 200, headers: { 'content-type': 'text/html' } }), 'url', { value: url });
const daily = [];
let writes = 0;
for (let d = 1; d <= 30; d++) {
  const now = addDays(start, d);
  const redelivery = sources.producer.candidates.map(c => ({ ...c, source_checked_at: now }));
  const summary = await upsertMany(db, redelivery, now);
  const checks = await runChecks(db, { now, limit: 1000, perHost: 1000, concurrency: 50, fetcher: okPage });
  await buildSnapshot(db, now);
  writes += (summary.refreshed ?? 0) + (summary.changed ?? 0) + checks.checked;
  daily.push({ day: d, redelivered: summary.total, refreshed: summary.refreshed ?? 0, unchanged: summary.unchanged ?? 0, checked: checks.checked, bytes: bytes() });
}
const storage30 = { rows: all('SELECT COUNT(*) AS n FROM listings')[0].n, events: all('SELECT COUNT(*) AS n FROM listing_events')[0].n, bytes: bytes() };

// 3. Customer read performance on the day-0 snapshot.
const body = JSON.stringify(snapshot);
const env = { CATALOGUE_SOURCE: 'snapshot', CATALOGUE_MAX_AGE_HOURS: '48', CATALOGUE_KV: { get: async () => JSON.parse(body) } };
t = performance.now(); const cold = await readCatalogue(env, start); const coldMs = performance.now() - t;
const timings = { read: [], search_uk: [], search_us: [], home: [] };
const time = async (key, fn) => { const s = performance.now(); await fn(); timings[key].push(performance.now() - s); };
for (let i = 0; i < 300; i++) {
  await time('read', () => readCatalogue(env, start));
  const { rows } = await readCatalogue(env, start);
  await time('search_uk', () => search(rows, { market: 'GB', page_size: '25', page: String(1 + i % 5) }, { tier: 'free' }, start));
  await time('search_us', () => search(rows, { market: 'US', q_text: 'market', page_size: '25' }, { tier: 'free' }, start));
  await time('home', () => homepage(rows, { tier: 'free' }, start));
}
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return Number(s[Math.min(s.length - 1, Math.floor(s.length * p))].toFixed(2)); };
const perf = Object.fromEntries(Object.entries(timings).map(([k, v]) => [k, { p50_ms: pct(v, 0.5), p95_ms: pct(v, 0.95) }]));

const report = {
  measured_at: start,
  inputs: Object.fromEntries(Object.entries(sources).map(([k, v]) => [k, v.rows.length])),
  import: { outcomes: imported, ms: Math.round(importMs) },
  coverage, suppressed, concentration,
  distinct_opportunities_published: snapshot.count, rows_served_today: cold.rows.length,
  storage: {
    day0: storage0, day30: storage30,
    growth_bytes_per_day: Math.round((storage30.bytes - storage0.bytes) / 30),
    in_place_updates_over_30_days: writes,
    v3_measured_growth_bytes_per_day: 149000000, v3_measured_size_bytes: 8088000000,
  },
  serving: { snapshot_bytes: storage0.snapshot_bytes, cold_parse_and_map_ms: Number(coldMs.toFixed(1)), database_queries_per_page_view: 0, kv_reads_per_page_view: '<=1 (edge cached 60 s)', ...perf, v3_measured_rows_read_per_page_view: 190000 },
  daily_sample: [daily[0], daily[14], daily[29]],
};
db.close();
if (out) fs.writeFileSync(out, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report, null, 2));
