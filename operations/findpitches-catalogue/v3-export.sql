-- Read-only export of V3 entities for migration into the catalogue.
--
-- Run against findpitches-v3-shadow one page at a time, starting with ?1 = 0
-- and then passing the largest `cursor` returned, until no rows come back.
-- Each page is an indexed primary-key range of 500 small rows (about 8,200
-- entities in total, so 17 pages). Run it off-peak and pause between pages;
-- it reads nothing but the two head tables and their entities.
--
-- Save each page's rows as JSON and pass the files to migrate.mjs --v3.
SELECT s.rowid AS cursor,
       s.entity_id AS id,
       e.market AS market,
       s.fields_json AS fields,
       (SELECT v.checked_at
          FROM customer_proof_heads h
          JOIN source_verifications v ON v.sequence = h.verification_sequence
         WHERE h.entity_id = s.entity_id AND v.status = 'verified') AS checked_at
  FROM customer_selection_heads s
  JOIN entities e ON e.id = s.entity_id
 WHERE s.rowid > ?1
 ORDER BY s.rowid
 LIMIT 500;
