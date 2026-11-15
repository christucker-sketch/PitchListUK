-- A listing first loaded from a historical import (the old PitchList catalogue
-- or the V3 export) is taken over by the first live pipeline record for the
-- same page. The import it came from is kept here as "<origin>:<origin_ref>",
-- so provenance survives and an import day is never counted as discovery.
ALTER TABLE listings ADD COLUMN imported_from TEXT;
-- The title the import gave the listing, kept when the live pipeline's title replaces it.
ALTER TABLE listings ADD COLUMN imported_title TEXT;
CREATE INDEX listings_imported_from ON listings(imported_from);
