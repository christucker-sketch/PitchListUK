// Before any traffic moves: prove that the uploaded customer-site version
// differs from the live one by exactly the catalogue binding and the
// CATALOGUE_SOURCE variable. Reads two files saved from
//   wrangler versions view <id> --name findpitches-v3-customer-production --json
// and prints no variable values. Exit code 0 only when the difference is exact.
//
//   node operations/findpitches-catalogue/production/compare-versions.mjs <live.json> <new.json> <expected KV namespace id>
import fs from 'node:fs';

// Later releases name the bindings they add: --expect NAME,NAME,… replaces the
// original cutover's CATALOGUE_KV,CATALOGUE_SOURCE (whose checks then still apply if
// those names are listed). Example, compliance release (25 November 2026):
//   --expect INDEXNOW_KEY,TURNSTILE_SITE_KEY,V3_ADMIN_EMAILS,V3_DIRECT_MAIL,V3_RATE_LIMIT_SECRET
const args = process.argv.slice(2), ei = args.indexOf('--expect'), expected = (ei >= 0 ? args.splice(ei, 2)[1] : 'CATALOGUE_KV,CATALOGUE_SOURCE').split(',').map(s => s.trim()).filter(Boolean).sort();
const [liveFile, nextFile, namespace] = args;
if (!liveFile || !nextFile || !/^[a-f0-9]{32}$/.test(namespace ?? '')) { console.error('usage: compare-versions.mjs <live.json> <new.json> <KV namespace id>'); process.exit(2); }
const read = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''));
const live = read(liveFile), next = read(nextFile);
// Everything that identifies a binding. A secret's value is never returned by Cloudflare; only that it exists.
const shape = b => JSON.stringify(Object.fromEntries(Object.entries(b).filter(([k]) => !['text'].includes(k)).sort()));
const index = version => new Map((version.resources?.bindings ?? []).map(b => [b.name, b]));
const a = index(live), b = index(next), problems = [];

for (const [name, binding] of a) {
  const other = b.get(name);
  if (!other) { problems.push('missing in new version: ' + name + ' (' + binding.type + ')'); continue; }
  if (shape(other) !== shape(binding)) problems.push('changed: ' + name);
  if (binding.type === 'plain_text' && other.text !== binding.text) problems.push('value changed: ' + name);
}
const added = [...b.keys()].filter(name => !a.has(name)).sort();
if (added.join(',') !== expected.join(',')) problems.push('added bindings are [' + added.join(', ') + '], expected [' + expected.join(', ') + ']');
const kv = b.get('CATALOGUE_KV'), source = b.get('CATALOGUE_SOURCE');
if (kv && (kv.type !== 'kv_namespace' || (kv.namespace_id ?? kv.id) !== namespace)) problems.push('CATALOGUE_KV does not point at ' + namespace);
if (source && (source.type !== 'plain_text' || source.text !== 'snapshot')) problems.push('CATALOGUE_SOURCE is not "snapshot"');
for (const name of ['V3_CUSTOMER_DB', 'V3_READY_API', 'ASSETS', 'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'V3_SESSION_SECRET', 'V3_EMAIL_API_KEY', 'V3_PRODUCTION_OPERATOR_TOKEN'])
  if (!b.has(name)) problems.push('required binding absent: ' + name);
for (const [name, want] of [['V3_CUSTOMER_MODE', 'production_public'], ['V3_STRIPE_MODE', 'live'], ['V3_PUBLIC_ORIGIN', 'https://findpitches.com']])
  if (b.get(name)?.text !== want) problems.push(name + ' is not ' + want);
const runtime = v => JSON.stringify([v.resources?.script_runtime?.compatibility_date, v.resources?.script_runtime?.compatibility_flags ?? [], v.resources?.script_runtime?.limits ?? null, v.resources?.script_runtime?.assets ?? null]);
// Both values are printed: wrangler may describe the same assets handling with different field names from the tool that made the live version, and a person then has to judge.
if (runtime(live) !== runtime(next)) problems.push('runtime settings differ (compatibility date or flags, limits, assets handling): live ' + runtime(live) + ' / new ' + runtime(next));

console.log(JSON.stringify({ live_version: live.id, new_version: next.id, bindings_live: a.size, bindings_new: b.size, added, problems }, null, 2));
if (problems.length) { console.error('DO NOT DEPLOY: the new version is not the live configuration plus exactly the expected additions.'); process.exit(1); }
console.log('OK: the new version is the live configuration plus exactly: ' + expected.join(', ') + '.');
