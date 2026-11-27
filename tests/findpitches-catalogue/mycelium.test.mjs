// Mycelium as a catalogue pipeline (Chris, 27 Nov 2026): its records add listings of their own and keep them up to
// date; a record matching a listing another source holds never changes, takes over or closes that listing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { openCatalogue } from '../../operations/findpitches-catalogue/local.mjs';
import { upsertListing } from '../../platform/findpitches-catalogue/store.mjs';
import { producerRecord } from '../../platform/findpitches-catalogue/importers.mjs';

const NOW = '2026-11-28T12:00:00.000Z';
const setup = t => { const db = openCatalogue(); t.after(() => db.close()); return db; };
const row = (db, id) => db.sqlite.prepare('SELECT * FROM listings WHERE id=?').get(id);

// A Mycelium export record (findpitches-discovery-export-v1), shaped like pilot UKUS-2's Whitby record.
const myc = (extra = {}) => producerRecord({
  schema_version: 'findpitches-discovery-export-v1', opportunity_id: 'myc1_0123456789abcdef0123', channel: 'current',
  lifecycle_event: 'NEW', export_readiness: 'READY', event_name: 'Apply for a pitch at Whitby market (North Yorkshire Council)',
  organiser: 'North Yorkshire Council', country_code: 'GB', region: 'North Yorkshire', location: 'North Yorkshire, England',
  application_state: 'ROLLING', source_url: 'https://www.northyorks.gov.uk/markets/apply-pitch-whitby-market',
  application_url: 'https://www.northyorks.gov.uk/sites/default/files/2026-08/Whitby%20market%20traders%20application%20form%202025.docx',
  last_checked: '2026-11-22T17:59:45.542Z', discovery_source: 'other', discovery_strategy: 'entity_seed_crawl', ...extra,
}, 'mycelium');

test('a Mycelium record of an opportunity the catalogue does not hold becomes a listing of its own', async t => {
  const db = setup(t);
  const r = await upsertListing(db, myc(), NOW);
  assert.equal(r.outcome, 'inserted');
  const l = row(db, r.id);
  assert.deepEqual([l.origin, l.origin_ref, l.country, l.application_state], ['mycelium', 'myc1_0123456789abcdef0123', 'GB', 'ROLLING']);
  // the same record again writes nothing; a fresher check of its own record updates its own listing
  assert.equal((await upsertListing(db, myc(), NOW)).outcome, 'unchanged');
  const later = await upsertListing(db, myc({ last_checked: '2026-11-28T09:00:00.000Z', application_state: 'OPEN_NOW' }), NOW);
  assert.equal(later.id, r.id);
  assert.equal(row(db, r.id).application_state, 'OPEN_NOW');
});

test("a Mycelium record never changes, takes over or closes another source's listing", async t => {
  const db = setup(t);
  const base = { country: 'GB', title: 'Apply for a pitch at Whitby market (North Yorkshire Council)', organiser: 'North Yorkshire Council',
    application_state: 'ROLLING', source_url: 'https://www.northyorks.gov.uk/markets/apply-pitch-whitby-market', source_checked_at: '2026-11-20T12:00:00.000Z' };
  for (const [origin, ref] of [['producer', 'fdx1_whitby'], ['v3', 'ent_v3whitby'], ['mk1', 'OPP-9']]) {
    const own = await upsertListing(db, { ...base, origin, origin_ref: ref + origin }, NOW);
    const before = row(db, own.id);
    for (const change of [{}, { last_checked: '2026-11-28T09:00:00.000Z', application_state: 'CLOSED_CURRENT_CYCLE' },
      { last_checked: '2026-11-28T09:00:00.000Z', organiser: 'Someone else', application_state: 'OPEN_NOW' }]) {
      const r = await upsertListing(db, myc(change), NOW);
      assert.equal(r.outcome, 'known_elsewhere', origin);
      assert.equal(r.id, own.id);
      assert.deepEqual(row(db, own.id), before, `${origin}: the listing is untouched`);
    }
    db.sqlite.prepare('DELETE FROM listings WHERE id=?').run(own.id);
  }
});
