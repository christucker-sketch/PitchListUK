// Build the catalogue's initial load from existing data. Writes nothing to
// Cloudflare: it produces batch files for POST /import and a dry-run report.
//
//   node operations/findpitches-catalogue/migrate.mjs --out <dir> [--v3 page1.json page2.json ...] [--producer export.jsonl] [--no-fixture]
//
// Sources, in load order (later, fresher sightings of the same page win):
//   1. the PitchList UK / US / CA catalogues in functions/_data
//   2. V3 entities exported with v3-export.sql (keeps V3 ids, so saved
//      opportunities and already-indexed URLs carry over)
//   3. a discovery-producer export (JSONL), or the 9 Oct fixture if none given
import fs from 'node:fs';
import path from 'node:path';
import { openCatalogue, realSources, readDataModule } from './local.mjs';
import { upsertMany, setReview } from '../../platform/findpitches-catalogue/store.mjs';
import { buildSnapshot } from '../../platform/findpitches-catalogue/snapshot.mjs';
import { producerRecord, v3Entity } from '../../platform/findpitches-catalogue/importers.mjs';

const args = process.argv.slice(2), flag = name => args.includes(name);
const values = name => { const i = args.indexOf(name); if (i < 0) return []; const out = []; for (let j = i + 1; j < args.length && !args[j].startsWith('--'); j++) out.push(args[j]); return out; };
const outDir = values('--out')[0];
if (!outDir) { console.error('usage: migrate.mjs --out <dir> [--v3 files...] [--producer export.jsonl]'); process.exit(2); }
fs.mkdirSync(outDir, { recursive: true });

const sources = realSources(), now = new Date().toISOString();
const rowsOf = file => { const data = JSON.parse(fs.readFileSync(file, 'utf8')); return Array.isArray(data) ? (data[0]?.results ?? data) : data.results ?? data.rows ?? []; };
const v3Rows = values('--v3').flatMap(rowsOf);
const producerFile = values('--producer')[0];
const producerRows = producerFile ? fs.readFileSync(producerFile, 'utf8').split('\n').filter(l => l.trim()).map(l => JSON.parse(l)) : null;

// Each load step: the format name POST /import understands, the raw rows it
// sends, and the same rows mapped locally for the dry run.
const steps = [
  { format: 'mk1_uk', rows: sources.mk1_uk.rows, candidates: sources.mk1_uk.candidates },
  { format: 'mk1_uk', rows: sources.mk1_ca.rows, candidates: sources.mk1_ca.candidates },
  { format: 'mk1_international', rows: sources.mk1_us.rows, candidates: sources.mk1_us.candidates, exported_at: readDataModule('functions/_data/us-opportunities.mjs').exported_at },
  ...(v3Rows.length ? [{ format: 'v3', rows: v3Rows, candidates: v3Rows.map(v3Entity) }] : []),
  // --no-fixture: with a current V3 export the 9 October producer fixture is
  // older than what V3 holds and must not be laid over it.
  ...(producerRows ? [{ format: 'producer', rows: producerRows, candidates: producerRows.map(r => producerRecord(r)) }] : flag('--no-fixture') ? [] : [{ format: 'site', rows: sources.producer.rows, candidates: sources.producer.candidates }]),
];

const db = openCatalogue(), report = { built_at: now, steps: [] };
let batch = 0;
for (const step of steps) {
  const outcome = await upsertMany(db, step.candidates, now);
  for (let i = 0; i < step.rows.length; i += 100) {
    const body = { format: step.format, rows: step.rows.slice(i, i + 100), ...(step.exported_at ? { exported_at: step.exported_at } : {}) };
    fs.writeFileSync(path.join(outDir, `batch-${String(++batch).padStart(4, '0')}-${step.format}.json`), JSON.stringify(body));
  }
  report.steps.push({ format: step.format, rows: step.rows.length, outcome });
}
const holdFile=values('--launch-holds')[0];
if(holdFile){
  const holds=JSON.parse(fs.readFileSync(holdFile,'utf8'));
  if(!Array.isArray(holds.ids)||holds.promotions!==0||holds.ids.some(id=>!/^ent_[a-f0-9]{32}$/.test(id)))throw Error('invalid_conservative_launch_holds');
  report.launch_holds={requested:holds.ids.length,applied:0,already_absent:0,promotions:0};
  for(const id of new Set(holds.ids)){
    if(db.sqlite.prepare('SELECT id FROM listings WHERE id=?').get(id)){await setReview(db,id,'rejected',now);report.launch_holds.applied++;}
    else report.launch_holds.already_absent++;
  }
}
const policyFile=values('--launch-policy')[0];
if(policyFile){
  const policy=JSON.parse(fs.readFileSync(policyFile,'utf8'));report.launch_policy={applied:0,already_absent:0,temporary_holds:0,approvals:0};
  for(const entry of policy.decisions){
    if(!/^ent_[a-f0-9]{32}$/.test(entry.id)||!['approved','rejected'].includes(entry.review))throw Error('invalid_launch_policy');
    const existing=db.sqlite.prepare('SELECT country FROM listings WHERE id=?').get(entry.id);
    if(!existing){report.launch_policy.already_absent++;continue;}
    if(existing.country!==entry.country)throw Error('launch_policy_country_mismatch');
    await setReview(db,entry.id,entry.review,now,{action:entry.action,evidence_ref:policy.evidence_ref});report.launch_policy.applied++;
    if(['HOLD','EXCLUDE-UNTIL-REOPENS'].includes(entry.action))report.launch_policy.temporary_holds++;
    if(entry.review==='approved')report.launch_policy.approvals++;
  }
}
const { snapshot } = await buildSnapshot(db, now);
report.batches = batch;
report.expected_published = snapshot.count;
report.by_country = db.sqlite.prepare("SELECT country, status, COALESCE(status_reason,'') AS reason, COUNT(*) AS n FROM listings GROUP BY 1,2,3 ORDER BY 1,2,4 DESC").all();
db.close();
fs.writeFileSync(path.join(outDir, 'dry-run-report.json'), JSON.stringify(report, null, 2) + '\n');
if (!flag('--quiet')) console.log(JSON.stringify({ batches: report.batches, expected_published: report.expected_published, steps: report.steps }, null, 2));
