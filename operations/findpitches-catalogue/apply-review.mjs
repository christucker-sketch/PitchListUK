// Apply hand-review decisions from the review spreadsheet to a catalogue.
//
// The spreadsheet (CSV) needs the columns `id` and `decision` (or `your_decision`). Decisions:
//   reject    the listing is withdrawn and stays withdrawn, whatever is delivered later
//   approve   a listing the rules could not classify as open is treated as open.
//             It is still only published once its source has been checked:
//             approval never publishes an unchecked listing.
//   (blank), keep, leave closed, no action   no change
//
// Without --apply it only reports what it would do. Listing ids are the same on
// staging and production (V3 ids are kept; the others derive from the page and
// title), so one reviewed file can be applied to both.
//
//   CATALOGUE_URL=https://<catalogue origin> CATALOGUE_OPERATOR_TOKEN=... \
//     node operations/findpitches-catalogue/apply-review.mjs --file <review.csv> [--apply] [--out report.json]
import fs from 'node:fs';

const args = process.argv.slice(2), value = name => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
const file = value('--file'), apply = args.includes('--apply'), outFile = value('--out'), origin = process.env.CATALOGUE_URL?.replace(/\/$/, ''), token = process.env.CATALOGUE_OPERATOR_TOKEN;
if (!file || (apply && (!origin || !token))) { console.error('usage: [CATALOGUE_URL=... CATALOGUE_OPERATOR_TOKEN=...] apply-review.mjs --file <review.csv> [--apply]'); process.exit(2); }

// Minimal CSV reader: quoted fields, doubled quotes, commas and line breaks inside quotes.
function parse(text) {
  const rows = []; let row = [], field = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c === '"' && text[i + 1] === '"') { field += '"'; i++; } else if (c === '"') quoted = false; else field += c; }
    else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(field); field = ''; if (row.some(v => v !== '')) rows.push(row); row = []; }
    else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}
const [head, ...lines] = parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''));
const idAt = head.indexOf('id'), decisionAt = Math.max(head.indexOf('decision'), head.indexOf('your_decision'));
if (idAt < 0 || decisionAt < 0) { console.error('the file needs an "id" column and a "decision" (or "your_decision") column'); process.exit(2); }
// Words that mean "leave it as it is".
const NO_CHANGE = ['keep', 'no action', 'leave closed', 'leave', 'none', 'skip'];
const REVIEW = { reject: 'rejected', rejected: 'rejected', approve: 'approved', approved: 'approved' };
const decisions = new Map(), unknown = [];
for (const line of lines) {
  const id = line[idAt]?.trim(), decision = line[decisionAt]?.trim().toLowerCase();
  if (!decision || NO_CHANGE.includes(decision)) continue;
  if (!/^ent_[a-f0-9]{32}$/.test(id) || !REVIEW[decision]) { unknown.push({ id, decision }); continue; }
  if (decisions.has(id) && decisions.get(id) !== REVIEW[decision]) { unknown.push({ id, decision: 'conflicting decisions for one listing' }); decisions.delete(id); continue; }
  decisions.set(id, REVIEW[decision]);
}
const report = { file, catalogue: origin ?? null, applied: apply, decisions: decisions.size, reject: [...decisions.values()].filter(v => v === 'rejected').length, approve: [...decisions.values()].filter(v => v === 'approved').length, not_understood: unknown, results: {}, failures: [] };
if (apply) {
  for (const [id, review] of decisions) {
    const response = await fetch(origin + '/review', { method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: JSON.stringify({ id, review }), signal: AbortSignal.timeout(30000) });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) { report.failures.push({ id, review, status: response.status, error: body.error ?? null }); continue; }
    const outcome = review + ' -> ' + body.status + (body.reason ? ' (' + body.reason + ')' : '');
    report.results[outcome] = (report.results[outcome] ?? 0) + 1;
  }
}
if (outFile) fs.writeFileSync(outFile, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report, null, 2));
if (unknown.length || report.failures.length) process.exitCode = 1;
