# FindPitches US location search — Phase 2 technical design

Status: **design for approval** (16 Dec 2026). Nothing here is built or deployed yet. Evidence:
`findpitches-private/us-growth-2026-12-16/phase2-design/` (dry run output, placements, data checksums, script).

## 1. The defect (confirmed 16 Dec)

- No US listing has coordinates (0 of 1,762). The US search geocoder is `none` (`RADIUS_MARKETS=['GB']`).
- A ZIP search is a text match on the listing's location: 17 of 20 representative ZIPs return nothing.
- City searches are text matches ("Los Angeles" 1, "Houston" 6, "Dallas" 7).
- A state name works; its abbreviation does not. US regions are coded `US-TX`, so "TX" never matches
  (`resolveLocation` compares the whole code).
- 524 of 1,762 US listings have no state.

## 2. What the UK implementation does, and what carries over

UK postcode search (live 26 Nov) has two halves, and the US version keeps the same shape:

| | UK (live) | US (proposed) |
|---|---|---|
| Listing location | catalogue step `geo-town.mjs` reads the listing's own location text: postcode → `postcode`, settlement → `town`. Ambiguous names are never guessed. Lookups are cached and logged with the previous value for rollback, behind `CATALOGUE_TOWNS_ENABLED`. | catalogue step `geo-us.mjs`, same rules, behind `CATALOGUE_US_GEO_ENABLED`. Lookups come from local tables, so the step makes no network calls. |
| Search point | `uk-postcode.mjs` resolves a postcode via postcodes.io | `us-geo.mjs` resolves ZIP / ZIP+4 / city / state from local tables |
| Distance | straight line to placed listings only (`PLACED`), miles | the same code: `RADIUS_MARKETS` gains `US` |
| Honesty | approximate positions are labelled; county and region centres are never used | ZIP and city centres are labelled approximate; a state centre is never used |

## 3. Data: free, public-domain, local (no recurring API cost)

| Table | Source (US Census Bureau, public domain) | Rows |
|---|---|---|
| ZIP → point | 2024 Gazetteer, ZCTAs (internal point) | 33,791 |
| ZIP → state | 2020 ZCTA-to-county relationship file (state of the largest land part) | 33,791 |
| City → point | 2024 Gazetteer, places (incorporated places and CDPs), with state | 32,333 |
| State names and codes | fixed list (50 states, DC, PR) | 52 |

- **Build:** a reproducible script (`operations/findpitches-geo/build-us-gazetteer.mjs`) turns the Census files into one generated module
  (`platform/findpitches-geo/us-gazetteer.mjs`), recording file checksums. It is parsed lazily on first use and imported by both the
  catalogue Worker and the site Worker.
- **Size (measured):** about 1.7 MB raw and 0.6 MB gzipped (3-decimal coordinates, about 100 m). The site Worker is 501 KB raw (136 KB gzip) today; the limit is 10 MB.
- **Refresh:** once a year, when the Census publishes the new Gazetteer.
- **Limits stated plainly:** ZCTAs approximate USPS ZIP areas. PO-box-only and single-building ZIPs have no ZCTA (USPS has roughly 41,000 ZIP codes against 33,791 ZCTAs). For those,
  search says "We couldn't place ZIP 12345; try a town" and never estimates a point.
- **Considered, not proposed:**
  - paid geocoders, which have a recurring cost;
  - GeoNames, which needs CC BY attribution on the site;
  - the Census Geocoder API, which is free and address-level. It is an option later for `address` precision, but adds an external dependency.

## 4. Placing US listings (catalogue pipeline)

The new step runs in the same scheduled catalogue tick as UK towns. Every new or changed US listing is therefore placed on its next run,
with no separate backfill job. It considers only the listing's own `location`, `locality` and `region_code`, never its title or notes.

1. **ZIP:** a five-digit ZIP (or ZIP+4) written after a state ("…, Minneapolis, Minnesota 55404, United States"). It must exist and
   lie in that state, and agree with the listing's state if it has one. Result: the ZCTA point, precision `postcode`.
2. **City:** the listing's city and state, or a "City, ST" written in the location. It must match exactly one place in that
   state, or exactly one active government where a city and a CDP share a name. Consolidated cities also match their city part
   (Nashville-Davidson → Nashville; Louisville/Jefferson County → Louisville). Result: the place's internal point, precision `town`.
3. **State only:** no point. The listing's missing `region_code` is filled.
4. **Conflict** (a ZIP in a different state from the text) or **nothing:** no point and no change. The listing is logged for review.

Rules:
- Source coordinates (`venue` and `address` precision) are never replaced.
- Each change is logged with the previous value.
- Write caps apply per run.
- Reusing the precision names `postcode` and `town` means the site's map, distance and "approximate" logic needs no new cases.
  US labels say "ZIP code" and "city".

**Dry run on today's catalogue** (1,762 US listings, read-only):

| Outcome | Listings |
|---|---|
| Placed by ZIP | 253 |
| Placed by city | 1,029 |
| **Placed: radius-searchable** | **1,282 (72.8%)** |
| State only (state filled, no point) | 105 |
| ZIP in another state (not placed, flagged) | 5 |
| No location, city or state | 370 |

The state is missing today for 524 listings. 154 are filled from the listing's own text (ZIP → state, or "City, ST").

## 5. Missing state (the remaining 370)

361 of the 370 have no location text, city or state at all. Most are bare application forms (Jotform 48, Google Forms 19) plus a long
tail of single sites. The form itself carries no place; the place is known only from where the form was found.

- **Fix at ingestion:** the 10 Dec assessment found that the importer (`producerRecord`) drops the producer's `geography_basis`.
  Keeping it, and mapping it to a state when it names one, places new listings. A one-off re-import does the same for existing ones.
- **Until then:** these listings cannot appear in any location search and are a quality risk on state pages. Proposed: keep them in
  the catalogue but out of US browse and search until a state is known. *Decision for Chris.*

## 6. Search on the site

The query is understood in this order:
1. **ZIP or ZIP+4** (`^\d{5}(-?\d{4})?$`) → that ZIP's point.
2. **State name or two-letter code** → the state (region) filter. Fixes "TX" (compare the part after `US-`).
3. **"City, ST" / "City ST" / "City, State"** → that city's point.
4. **City alone** → its point if only one US place has that name. If several do, "Which Springfield?" offers the
   matches (state links). Never guessed.
5. Anything else → today's text match, labelled as such.

How results behave:
- **Radius:** in miles: 10 / 25 / 50 / 100 / any, defaulting to 25. "Nearest first" is available for point searches.
- **Labels:**
  - "Searching from the centre of ZIP 90012 (approximate)" or "…of Los Angeles, CA (approximate)".
  - Listing distances read "about 12 mi". Listings placed by city say "city centre".
- **No result within the radius:** show the nearest few with their distance ("Nearest: 32 mi, Cheyenne, WY") and offer to widen
  the search. This matters for rural ZIPs.
- **Saved searches and alerts:** use the same resolver, so a saved ZIP search means the same thing later.

## 7. Before and after (dry run, 20 representative ZIPs)

"Before" is the live site on 16 Dec. "After" counts listings placed by the dry run within 25 and 50 miles of each ZIP's point.

| ZIP | Place | Before | After 25 mi | After 50 mi | Nearest |
|---|---|---|---|---|---|
| 10001 | New York NY | 0 | 21 | 48 | 4 mi |
| 90012 | Los Angeles CA | 0 | 11 | 16 | 6 mi |
| 60601 | Chicago IL | 0 | 8 | 14 | 5 mi |
| 77002 | Houston TX | 1 | 18 | 22 | 0 mi |
| 85004 | Phoenix AZ | 0 | 23 | 24 | 4 mi |
| 19103 | Philadelphia PA | 0 | 5 | 7 | 4 mi |
| 78205 | San Antonio TX | 2 | 10 | 11 | 0 mi |
| 92101 | San Diego CA | 0 | 5 | 10 | 7 mi |
| 75201 | Dallas TX | 0 | 19 | 28 | 1 mi |
| 78701 | Austin TX | 2 | 10 | 22 | 0 mi |
| 32801 | Orlando FL | 0 | 48 | 68 | 4 mi |
| 30303 | Atlanta GA | 0 | 49 | 92 | 1 mi |
| 98101 | Seattle WA | 0 | 5 | 12 | 1 mi |
| 80202 | Denver CO | 0 | 13 | 15 | 6 mi |
| 37203 | Nashville TN | 0 | 17 | 20 | 2 mi |
| 59101 | Billings MT | 0 | 0 | 0 | 131 mi |
| 82001 | Cheyenne WY | 0 | 0 | 7 | 32 mi |
| 87501 | Santa Fe NM | 0 | 0 | 0 | 54 mi |
| 99501 | Anchorage AK | 0 | 0 | 1 | 36 mi |
| 68508 | Lincoln NE | 0 | 0 | 1 | 46 mi |

Before, 17 of 20 ZIPs return nothing. After, 15 of 20 return listings within 25 miles. The other 5 are inventory gaps, not search
faults, and the nearest-listing fallback shows them honestly. The same table is re-run against the built code and the live site.

## 8. No UK regression

- GB keeps its own path: `pointFor` for GB, `uk-postcode.mjs`, town text search and county filters are unchanged.
- Tests:
  - the existing UK suite;
  - explicit cases (full postcode, outward code, town, county, empty search with the form's default distance; the 26 Nov incident);
  - a browser check of the UK finder as in the 27 Nov releases.
- PitchList is untouched: the export is UK-only and paused.

## 9. Rollout (separate commits, each with test evidence)

1. **Gazetteer build script and generated module, plus tests.** Fixtures cover ZIP+4, a conflicting ZIP, consolidated cities, a
   city/CDP clash, "Springfield".
2. **Catalogue step `geo-us.mjs`:**
   - a dry run on a copy of production data, which must equal this design's numbers;
   - then apply with the flag on (approval);
   - the log keeps previous values (rollback).
3. **Site:**
   - the US resolver, the "TX" fix, `RADIUS_MARKETS` + US;
   - ambiguity and nearest fallbacks;
   - finder copy for US ZIPs and cities.
   - Then staging, then the browser check.
4. **Measure with Phase 1 statistics:**
   - US searches by outcome;
   - zero-result rate before and after;
   - landing to search to listing-open rates.

## 10. Decisions for Chris

1. Approve the free Census-only data approach (no paid geocoder, no external API).
2. Listings with no state: hide them from US browse and search until the importer carries the producer's geography (recommended), or keep them visible.
3. Default US radius 25 miles.
4. Ambiguous city names: offer the choice (recommended) rather than picking one.
5. Later, optional: the Census Geocoder (free) for address-level points on listings with a street address.
