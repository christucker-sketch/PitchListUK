-- Directly submitted opportunities: organisers advertising through FindPitches,
-- verified and approved by an administrator, delivered by the customer site as
-- the "direct" pipeline. Additive only: both columns are NULL for every listing
-- delivered by any other pipeline, and no existing value changes.

-- Optional richer information as JSON (description, terms, facilities,
-- availability, and the subscriber-only enquiry contact). See model.cleanDetails.
ALTER TABLE listings ADD COLUMN details TEXT;

-- The direct pipeline's revision of the record: a repeated delivery of the same
-- revision writes nothing and an older one is ignored (store.upsertDirect).
ALTER TABLE listings ADD COLUMN origin_revision INTEGER;
