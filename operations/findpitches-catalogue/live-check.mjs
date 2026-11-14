// Run the real freshness check against a sample of genuine source pages.
//
//   node operations/findpitches-catalogue/live-check.mjs [--sample 60] [--out report.json]
//
// One polite GET per site (never two requests to the same host), generic
// user agent, read-only. Shows how the publish/suppress rules behave on real
// council, market, festival and platform pages as they are today.
import fs from 'node:fs';
import { openCatalogue, realSources } from './local.mjs';
import { upsertListing, applyCheck } from '../../platform/findpitches-catalogue/store.mjs';
import { checkSource } from '../../platform/findpitches-catalogue/freshness.mjs';

const arg = name => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : null);
const sample = Number(arg('--sample') ?? 60), out = arg('--out'), now = new Date().toISOString();
const sources = realSources(), db = openCatalogue();

// Spread the sample: mostly UK evergreen/council routes from the old PitchList
// catalogue, plus dated UK and overseas records from the discovery producer.
const pick = (candidates, n, seen) => {
  const chosen = [], step = Math.max(1, Math.floor(candidates.length / (n * 3)));
  for (let i = 0; i < candidates.length && chosen.length < n; i += step) {
    let host; try { host = new URL(candidates[i].source_url).hostname; } catch { continue; }
    if (seen.has(host)) continue;
    seen.add(host); chosen.push(candidates[i]);
  }
  return chosen;
};
const seen = new Set();
const producerUk = sources.producer.candidates.filter(c => c.country === 'GB'), producerOther = sources.producer.candidates.filter(c => c.country !== 'GB');
const chosen = [
  ...pick(sources.mk1_uk.candidates.filter(c => !c.event_start), Math.round(sample * 0.6), seen),
  ...pick(sources.mk1_uk.candidates.filter(c => c.event_start), Math.round(sample * 0.1), seen),
  ...pick(producerUk, Math.round(sample * 0.15), seen),
  ...pick(producerOther, Math.round(sample * 0.15), seen),
];

const results = [];
for (let i = 0; i < chosen.length; i += 6) {
  await Promise.all(chosen.slice(i, i + 6).map(async candidate => {
    const { id } = await upsertListing(db, candidate, now);
    if (!id) return;
    const listing = db.sqlite.prepare('SELECT * FROM listings WHERE id=?').get(id);
    const before = listing.status, outcome = await checkSource(listing, { timeoutMs: 15000 });
    const applied = await applyCheck(db, { ...listing, sells: JSON.parse(listing.sells) }, outcome, now);
    results.push({ country: listing.country, kind: listing.kind, origin: listing.origin, host: listing.source_host, title: listing.title.slice(0, 60), result: outcome.result, detail: outcome.detail, before, after: applied.status, reason: applied.reason });
  }));
}
db.close();

const tally = key => results.reduce((acc, r) => { const k = key(r); acc[k] = (acc[k] ?? 0) + 1; return acc; }, {});
const report = {
  measured_at: now, sampled: results.length,
  by_result: tally(r => r.result), by_detail: tally(r => r.result + ':' + r.detail),
  published_after_check: results.filter(r => r.after === 'published').length,
  withdrawn_by_this_single_check: results.filter(r => r.before === 'published' && r.after !== 'published').length,
  restored_by_this_check: results.filter(r => r.before !== 'published' && r.after === 'published').length,
  results,
};
if (out) fs.writeFileSync(out, JSON.stringify(report, null, 2) + '\n');
const { results: _rows, ...summary } = report;
console.log(JSON.stringify(summary, null, 2));
for (const r of results) console.log([r.country, r.kind.padEnd(9), r.result.padEnd(13), String(r.detail).padEnd(18), (r.before + '->' + r.after).padEnd(22), r.host].join('  '));
