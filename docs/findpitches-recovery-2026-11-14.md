# FindPitches recovery: the catalogue (14 November 2026)

Branch `findpitches-recovery/catalogue` (from `findpitches-v3/greenfield`, with `findpitches-v3/seo-launch-fixes` merged in). **Nothing here is deployed.** No production database, Worker, DNS, Stripe setting or customer record was changed. The branch is local and has not been pushed.

## What this is

A replacement for V3's discovery-to-customer back end, small enough to read in one sitting:

- **One table.** One row per opportunity, updated in place. No revisions, facts, proofs, selections or job queue.
- **One Worker.** It takes the discovery producer's feed, checks a few source pages on a timer, and writes one snapshot.
- **One snapshot.** The existing customer site reads a single prebuilt file. A page view makes no database query.

The customer site, sign-in, billing, pricing, trial and frontend are the existing V3 code, unchanged apart from one hook that chooses where the catalogue comes from.

## What changed, was replaced, or becomes removable

| Area | Before (V3) | Now |
|---|---|---|
| What can be listed | Only a dated event with machine-readable event data, an organiser, a location and a proof renewed every 24 hours | Any usable route: council street-trading consents, standing market pitch applications, concessions, recurring markets, festivals, shows and dated events. Organiser, location and dates are optional |
| Who decides it is usable | A second verification pass by V3, per-site verifier modules | The discovery producer's own judgement is accepted; operator-reviewed PitchList rows are accepted; an operator can approve or reject any listing |
| When a listing is withdrawn | Proof expiry after 24 hours; any failed fetch | Event ended, deadline passed, source says closed, page confirmed gone twice, or nobody has seen the source working for 60 days (dated) or 120 days (standing) |
| Unreachable sources (403, 429, 5xx, Cloudflare 520, timeouts) | Counted as a negative result | Counted as "could not look". The listing stays up and is retried with back-off |
| Freshness cost | About 1,900 fetches and 2,200 stored revisions a day | Standing routes checked every 30 days, dated events every 7 days, every 2 days in the last fortnight. In this dataset that is roughly 300 checks a day |
| Storage | Append-only: 8.09 GB, growing 149 MB a day | In place: 2.9 MB, 16 KB a day in the 30-day simulation |
| Serving | Every page view rebuilds the catalogue from the 8 GB database (about 190,000 rows read) | One KV read, cached at the edge and in memory |
| Duplicate application forms | Each form listed as a separate opportunity | Forms for the same organiser, date and place are one opportunity carrying every route |

**New code** (about 820 lines including comments):

- `platform/findpitches-catalogue/model.mjs`: listing shape, identity, publish/suppress rules, recheck schedule.
- `platform/findpitches-catalogue/store.mjs`: in-place insert/update, check results, pruning, operator review.
- `platform/findpitches-catalogue/freshness.mjs`: the source check.
- `platform/findpitches-catalogue/importers.mjs`: adapters for the PitchList catalogues, the producer feed and V3 entities.
- `platform/findpitches-catalogue/snapshot.mjs`, `customer-read.mjs`, `worker.mjs`.
- `operations/findpitches-catalogue/`: schema, Worker config (placeholders), migration builder, benchmark, live source check, read-only V3 export query.

**One change to existing code:** `platform/findpitches-v3/customer-catalogue.mjs` reads the snapshot when `CATALOGUE_SOURCE=snapshot` is set and a KV binding is present. Without the variable it behaves exactly as before.

**Made redundant once cut over** (nothing has been removed; each retirement needs separate approval):

- The eight `findpitches-v3-*-shadow` pipeline Workers, their eight queues and the 8 GB shadow database.
- The per-site verifier modules, the renewal and proof machinery, and the Serper, pilot and paid-campaign tables.
- V2 Workers and databases, and the older acquisition Workers, as already noted in the assessment.

**Kept:** the discovery producer on the Pi (it is the discovery engine), the customer Worker and its database, Stripe configuration, PitchList UK V1.

## Measurements

"Before" figures are live production reads taken on 14 November. "After" figures come from running the new code on the real data held in this repository: the PitchList UK, US and Canada catalogues (997 rows, last checked July to September) and 1,903 producer records from the 9 October export. They are therefore a projection of the first load, not a live count.

### Coverage

| | Before (live V3) | After (first load, projected) |
|---|---|---|
| UK opportunities shown | 123 | 385 |
| UK distinct source sites | 3 | 218 |
| UK council-run routes | 0 | 108 |
| UK standing (undated) routes | 0 | 172 evergreen plus 93 recurring |
| US opportunities shown | 1,135 listings, about 798 events | 1,026 |
| US distinct source sites | 1 (Eventeny) | 154 |
| Australia / New Zealand / Canada | 11 / 4 / 2 | 165 / 35 / 25 |

Caveats that matter:

- 108 of the 385 UK listings are UKCraftFairs events from the 9 October producer file. They count only if the producer is still seeing them.
- The US "after" figure is lower than today's because the repository's producer file is five weeks old and many of its events have since passed. A current producer export would raise it.
- 284 further rows (mostly older US PitchList entries) are held back as `stale_unchecked` until their first source check.

### Decisions on real records

- All 290 PitchList UK rows were processed: 289 accepted, 1 rejected (its source was a Reddit thread).
- Nine real V3-blocked records read from production were replayed. The four useful ones publish (Nottingham Markets and Swadlincote trader application forms, HOOKED! National 2027, a UKCraftFairs fair). The five that should stay out do (a 2023 event, a page titled "Event Closed", two news articles, an ended event).
- Across the first load, 674 listings were withheld as ended, 289 for a passed deadline, 4 as not open to traders.

### Live source check (57 real sites, one request each, from this PC)

| Outcome | Sites | Effect |
|---|---|---|
| Page fine | 47 | Stays or becomes published |
| Could not reach (403, 502, connection failed) | 7 | Stays as it was; retried later |
| 404 | 2 | Flagged; withdrawn only if a second check agrees |
| Says applications closed | 1 | Withdrawn (American Royal, correctly) |

No listing was withdrawn by a single failed request. UKCraftFairs was unreachable from this PC as well.

### Storage and renewal

| | Before | After |
|---|---|---|
| Database size | 8.09 GB | 2.9 MB for 2,889 rows |
| Growth | 149 MB a day | 16 KB a day |
| Days to the 10 GB limit | About 13 | Not a practical concern |
| 30 days of daily producer re-delivery | About 66,000 new revisions and 750,000 fact rows (at the rates measured on 14 November) | 0 new rows; 63,011 in-place updates |

### Customer-facing performance (local, on the real snapshot)

- Snapshot size: 1.1 MB for 1,638 opportunities.
- First read in a fresh instance: 72 ms to parse and prepare. Subsequent reads: 0.02 ms.
- UK search: 0.4 ms median. US text search: 1.2 ms. Home page data: 6 ms.
- 150 concurrent page views from 50 visitors: all succeeded, no database reads.

These are Node timings on this PC, not Cloudflare measurements. Expect the same shape, not the same numbers.

### Subscription security

- Every source and application URL in the snapshot (over 1,500) was searched for in 25 anonymous responses: search pages for five countries, home, country pages, listing pages, listing JSON and the sitemap. None appeared.
- For a grouped event, anonymous visitors see only how many application forms exist. Subscribers and trial users receive every route.
- The catalogue Worker's write routes need a token; the producer token cannot perform operator actions.

### Google crawlability

- Country and listing pages are server-rendered with real titles, counts and canonical links (from the merged SEO branch), and standing council routes appear in the sitemap.
- A listing that is not in the catalogue returns a real 404.
- German and French pages remain `noindex`, as before.

## Tests

- 27 new tests in `tests/findpitches-catalogue/`, all passing. They run the real customer Worker against the real data, not only unit fixtures.
- Existing V3 suite: 587 of 596 pass on this branch. The 9 failures also fail on the untouched base on this Windows PC: 3 need the native D1 runtime, 6 are environment-specific (line endings, symlinks, deploy-config checks). I have not run the suite on Linux.

## Migration (preserves existing data)

Nothing is moved or deleted. The catalogue is loaded alongside V3.

1. Export V3 entities with `operations/findpitches-catalogue/v3-export.sql`: 17 read-only pages of 500 rows, run off-peak with pauses.
2. Run `node operations/findpitches-catalogue/migrate.mjs --out <dir> --v3 <pages> --producer <current export>`. It writes batch files and a dry-run report with the expected published count.
3. Review the dry-run report, then post the batches to the catalogue Worker.

V3 entity ids are kept, so saved opportunities and already-indexed listing URLs continue to work. Customer accounts, sessions, subscriptions and billing records are in a separate database that this work does not touch.

**Not yet done:** step 1 has not been run, so the 8,175 V3 entities are not in the measurements above.

## Deployment plan and rollback

Every step below changes production or creates resources, so each needs your go-ahead.

| Step | Action | Rollback |
|---|---|---|
| 1 | Create a new D1 database and KV namespace; apply the one migration | Delete the two new resources |
| 2 | Deploy the `findpitches-catalogue` Worker with source checks off; set its two tokens | Delete the Worker |
| 3 | Load the catalogue (migration above); build the snapshot; compare counts with the dry run | Empty the new database |
| 4 | Point the customer **preview** Worker at the snapshot; review listings by hand | Unset `CATALOGUE_SOURCE` on preview |
| 5 | Turn source checks on; watch one day of results | Set `CATALOGUE_CHECKS_ENABLED=false` |
| 6 | Deploy the customer production Worker with the KV binding and `CATALOGUE_SOURCE=snapshot` (this also ships the SEO fixes) | Unset the variable or roll back to the previous Worker version; the old read path is still in the code |
| 7 | Point the producer's delivery at the catalogue. The existing delivery client works unchanged | Point it back |
| 8 | After two to four stable weeks, pause the V3 pipeline schedules, then retire V3 resources | Re-enable the schedules; keep the database until you are satisfied |

Step 6 removes the customer site's dependence on the 8 GB database, which is what protects the site from the capacity deadline around 27 November. The V3 database itself keeps growing until step 8.

## Commercial and indexing readiness

**Ready now:** the catalogue model, rules, storage, serving path, security and crawlable pages are built and tested on real data.

**Not ready until done:**

1. Steps 1 to 6 above. Nothing is live.
2. A hand review of the first load. I expect a few dozen weak rows from the old catalogue (general licensing guidance, pages that have moved). The operator review route exists for this.
3. Honest copy: remove the "coverage building" claims for countries with no listings and the sports promotion while there are none.
4. Small frontend work: show all application routes on a grouped listing (the data is already delivered to subscribers) and label standing routes as such.
5. Google Search Console: submit the sitemap after step 6.

**What this does not solve.** It publishes what has been discovered; it does not discover more. New UK breadth beyond the old PitchList set and the producer's current sources still depends on the producer's council and organiser crawling, or on operator imports. The old PitchList search pipeline in `operations/opportunity-pipeline` could feed the same import route, but I have not wired or tested that.
