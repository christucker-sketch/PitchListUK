// Post the batch files written by migrate.mjs to a catalogue Worker's
// operator import route, one at a time, in order. Stops at the first failure;
// run it again with --from <n> to continue. Re-posting a batch, or the whole
// load, writes nothing (covered by a regression test).
//
//   CATALOGUE_URL=https://<worker origin> CATALOGUE_OPERATOR_TOKEN=... \
//     node operations/findpitches-catalogue/post-batches.mjs --dir <migrate output dir> [--from 1]
//
// The token is read from the environment only and is never printed.
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2), value = name => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
const dir = value('--dir'), from = Number(value('--from') ?? 1), origin = process.env.CATALOGUE_URL, token = process.env.CATALOGUE_OPERATOR_TOKEN;
if (!dir || !origin || !token) { console.error('usage: CATALOGUE_URL=... CATALOGUE_OPERATOR_TOKEN=... post-batches.mjs --dir <dir> [--from n]'); process.exit(2); }
const url = new URL(origin);
if (url.protocol !== 'https:' || url.pathname !== '/') { console.error('CATALOGUE_URL must be an https origin with no path'); process.exit(2); }

const files = fs.readdirSync(dir).filter(f => /^batch-\d{4}-.*\.json$/.test(f)).sort();
const totals = {};
for (const file of files) {
  const n = Number(file.slice(6, 10));
  if (n < from) continue;
  const response = await fetch(url.origin + '/import', { method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: fs.readFileSync(path.join(dir, file)), signal: AbortSignal.timeout(120000) });
  if (!response.ok) { console.error(`${file}: HTTP ${response.status}. Fix the cause, then continue with --from ${n}`); process.exit(1); }
  const { imported } = await response.json();
  for (const [k, v] of Object.entries(imported)) totals[k] = (totals[k] ?? 0) + v;
  console.log(file, JSON.stringify(imported));
}
console.log('done', JSON.stringify(totals));
