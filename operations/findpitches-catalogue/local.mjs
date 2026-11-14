// Local catalogue database (real SQLite behind the D1 facade) and loaders for
// the real opportunity data held in this repository. Used by tests, the
// benchmark and the migration builder. Never touches Cloudflare.
import fs from 'node:fs';
import { openLocalD1 } from '../findpitches-v3/local-d1.mjs';
import { upsertMany } from '../../platform/findpitches-catalogue/store.mjs';
import { mk1Uk, mk1International, siteOpportunity } from '../../platform/findpitches-catalogue/importers.mjs';

const root = new URL('../../', import.meta.url);

export const openCatalogue = (file = ':memory:') => openLocalD1(file, { migrationsDirectory: new URL('./migrations/', import.meta.url) });

// The PitchList data modules are `export const x = {...}`; parse the literal
// as data rather than executing repository code.
export function readDataModule(relativePath) {
  const text = fs.readFileSync(new URL(relativePath, root), 'utf8');
  return JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
}

export function realSources() {
  const uk = readDataModule('functions/_data/opportunities.mjs');
  const us = readDataModule('functions/_data/us-opportunities.mjs');
  const ca = readDataModule('functions/_data/ca-opportunities.mjs');
  const producer = JSON.parse(fs.readFileSync(new URL('web/findpitches-v3-web/dev/fixtures/opportunities.json', root), 'utf8'));
  return {
    mk1_uk: { rows: uk.rows, candidates: uk.rows.map(mk1Uk) },
    mk1_us: { rows: us.rows, candidates: us.rows.map(r => mk1International(r, us.exported_at)) },
    mk1_ca: { rows: ca.rows, candidates: ca.rows.map(mk1Uk) },
    // 1,903 real records from the discovery producer (9 Oct 2026 export).
    producer: { rows: producer.opportunities, candidates: producer.opportunities.map(siteOpportunity) },
  };
}

export async function loadRealSources(db, now, sources = realSources()) {
  const summary = {};
  for (const [name, source] of Object.entries(sources)) summary[name] = await upsertMany(db, source.candidates, now);
  return summary;
}
