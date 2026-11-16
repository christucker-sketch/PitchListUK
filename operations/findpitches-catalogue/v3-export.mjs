// Read-only export of V3 entities, one bounded page at a time, for
// migrate.mjs --v3. It runs v3-export.sql through `wrangler d1 execute` and
// only ever sends that one SELECT.
//
//   node operations/findpitches-catalogue/v3-export.mjs --out <private dir> [--pause-seconds 20] [--max-pages 30]
//
// Each page is a primary-key range of 500 rows with four indexed lookups per
// row (checked with EXPLAIN QUERY PLAN on 15 November 2026), so a page reads
// about 2,000 rows. It pauses between pages, stops at the first error, and
// resumes from the last page already saved. The output holds source and
// application URLs: keep the directory outside the repository.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const args = process.argv.slice(2), value = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const out = value('--out'), pause = Number(value('--pause-seconds', 20)), maxPages = Number(value('--max-pages', 30));
const DATABASE = 'findpitches-v3-shadow';
if (!out || !Number.isFinite(pause) || !Number.isInteger(maxPages)) { console.error('usage: v3-export.mjs --out <private dir> [--pause-seconds 20] [--max-pages 30]'); process.exit(2); }
const repo = path.resolve(new URL('../../', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
if (!path.relative(repo, path.resolve(out)).startsWith('..')) { console.error('refusing to write the export inside the repository'); process.exit(2); }
fs.mkdirSync(out, { recursive: true });

const query = fs.readFileSync(new URL('./v3-export.sql', import.meta.url), 'utf8').split('\n').filter(line => !line.trim().startsWith('--')).join(' ').replace(/\s+/g, ' ').replace(/;\s*$/, '').trim();
if (!/^SELECT /i.test(query) || /\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|REPLACE|PRAGMA|ATTACH)\b/i.test(query) || query.split('?1').length !== 2) { console.error('v3-export.sql is not the expected single SELECT'); process.exit(2); }

const pageFile = n => path.join(out, `v3-page-${String(n).padStart(3, '0')}.json`);
let page = 0, cursor = 0, total = 0;
// Resume: continue after the last page already on disk.
while (fs.existsSync(pageFile(page + 1))) { const rows = JSON.parse(fs.readFileSync(pageFile(++page), 'utf8')); total += rows.length; cursor = Math.max(cursor, ...rows.map(r => r.cursor)); }

while (page < maxPages) {
  const sql = query.replace('?1', String(Math.trunc(cursor)));
  // The query holds no double quotes, so it is passed as one double-quoted
  // argument (npx needs a shell on Windows, and a shell splits unquoted text).
  if (sql.includes('"')) { console.error('query must not contain double quotes'); process.exit(2); }
  const pinned=process.env.FP_WRANGLER_JS;
  const options={encoding:'utf8',maxBuffer:64*1024*1024,cwd:out,timeout:60000};
  const run = pinned ? spawnSync(process.execPath,[pinned,'d1','execute',DATABASE,'--remote','--json','--command',sql],options)
    : spawnSync(`npx --yes wrangler@4 d1 execute ${DATABASE} --remote --json --command "${sql}"`,{...options,shell:true});
  if (run.status !== 0) { console.error(`page ${page + 1} failed; nothing further was sent. Run again to resume.`, (run.stderr || run.stdout || '').slice(0, 400)); process.exit(1); }
  const parsed = JSON.parse(run.stdout.slice(run.stdout.indexOf('['))), rows = parsed[0]?.results ?? [], meta = parsed[0]?.meta ?? {};
  if((meta.rows_written??0)!==0||(meta.rows_read??0)>10000){console.error('export safety limit exceeded; no further page sent');process.exit(1);}
  if (!rows.length) break;
  fs.writeFileSync(pageFile(++page), JSON.stringify(rows));
  total += rows.length; cursor = Math.max(...rows.map(r => r.cursor));
  console.log(JSON.stringify({ page, rows: rows.length, rows_read: meta.rows_read ?? null, sql_ms: meta.duration ?? null, rows_written: meta.rows_written ?? null }));
  if (rows.length < 500) break;
  await new Promise(resolve => setTimeout(resolve, pause * 1000));
}
console.log(JSON.stringify({ done: true, pages: page, entities: total, directory: path.resolve(out) }));
