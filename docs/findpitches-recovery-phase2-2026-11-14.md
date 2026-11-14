# FindPitches recovery, phase 2: live discovery into the catalogue (14 November 2026)

Branch `findpitches-recovery/pipeline-integration`, on top of `findpitches-recovery/catalogue` (`44592b2a`). **Nothing is deployed.** No production Worker, database, DNS, Stripe setting, customer record or Pi service was changed. The branch is local and has not been pushed.

## Summary

- The Pi producer can feed the catalogue through its existing delivery runner, unchanged, as a second delivery alongside V3. The catalogue side is built and tested; the Pi side is a new service in the kit that stays off until you install and start it.
- Proven end to end on real records, locally: a page newly found by the real producer engine is exported, delivered, listed, published in the snapshot, shown redacted to anonymous visitors and in full to entitled users.
- Re-delivery is cheap. Thirty simulated days of the producer's real cadence (240 full exports, 210,480 records) added 0 rows and 12 KB to an 877-listing catalogue.
- **The producer replenishes platform listings but finds almost no new sites.** In the last 21 days it delivered 411 new opportunities to V3. 392 of them (95%) came from four platforms. About 17 came from sites it had not listed before, under one a day. In the UK, 72 of 74 new opportunities were UKCraftFairs. The catalogue fixes publication; it does not fix that.
- Recommendation: **GO for controlled staging**, with the conditions in the last section.

## 1. The Pi discovery system

### What I could and could not verify

| Source | What it shows | Limit |
|---|---|---|
| Repository code under `producer/fp-discovery-lab/` | What the producer is built to do | The Pi may run a different kit version. The hub records the last install as 4 November |
| V3 production delivery log, read-only, 14 November | What the Pi actually sent, hour by hour, since 8 October | Shows deliveries, not what happened inside a cycle |
| V3 production entity table, read-only | New opportunities per day by country and source site | Only records the producer marked ready reach V3 |
| The producer's own database copy from 5 October (PC era) | Lane-by-lane yield and frontier state on that date | Five weeks old |

**I had no access to the Pi.** I did not read its logs, timers, configuration switches or database. Everything below marked "live" comes from what the Pi delivered to V3, not from the Pi itself. Four production queries were run, each index-bounded (5,000 to 57,000 small rows, 5 to 204 ms). None wrote anything.

### Pipelines in the repository

One engine (`fpd`), run by `fpd-cycle` every 3 hours, with these lanes:

| Lane | How it finds things | In the cycle |
|---|---|---|
| Eventeny, Marketspread, LocalStalls, ClueMart, MarketsIreland | Reads the platform's sitemap, fetches new and changed listings | Yes, 35 minutes shared |
| UKCraftFairs | Reads the per-day calendar for a year ahead, plus an id window | Yes |
| Directories and associations (curated list) | Reads hub pages and follows outbound links to organiser sites | Seeds added each cycle; hub pages re-read weekly |
| Wikidata entities and councils (GB, AU, NZ) | Seeded once; crawls each organiser's own site | Crawled in the shared and UK slots; not re-seeded |
| USDA farmers' markets (US) | 150 markets per cycle from the USDA list | Yes |
| France (DATAtourisme) | API, then organiser sites | Off by default since 21 October |
| Search (Brave), OpenStreetMap | API seeds | Not in the cycle |

Each cycle also re-queues pages V3 asked to recheck, re-fetches stale pages behind current records (150 a cycle, UK first), gives UK pages a 12-minute slot, then writes a full export and the lifecycle feed.

### Link following

It exists and is specific rather than open-ended:

- A **hub or directory page** fans out: every outbound link becomes a candidate organiser site.
- An **organiser site** is explored within a budget of 8 pages: up to 4 trader-looking links from the home page, then only links that clearly lead to a trader page, plus the sitemap once.
- **Application forms** on known platforms are followed from organiser pages.
- An organiser site does not lead to other organiser sites. New sites enter only through hubs, seeds and platform listings.

On 5 October the directory, entity and council lanes had **no pages left to fetch**: they had run their seed sets to the end (about 25,000 pages attempted, 6,200 sites seen, 248 sites with a usable opportunity). Since then the only renewals are the weekly hub re-read and any directories added to the curated list.

Live, the directory lane is still producing: 19 new opportunities in 21 days. So link following is operating, at a low yield. I could not confirm from the Pi whether the UK slot, hub re-read and USDA steps run as configured.

### Classification and export

- Each page gets a label and an application state with quoted evidence. A readiness gate then puts each record in one channel: `current` (usable now), `watch` (not open, closed or unknown), `held` (a named problem, such as unverified country or an unusable title) or `retired`.
- Every cycle writes `full/current.jsonl` and `v3/feed.jsonl`. The feed is `current` plus the latest record of anything that left `current` in the last 45 days, so closures are stated rather than implied by absence.
- V3 is sent `current.jsonl` unless the feed switch has been turned on. I could not check which.

### Cadence and what V3 receives (live)

- A full export about every 3 hours: 4 to 11 delivered cycles a day, 8 to 10 on a normal day. The latest delivery I saw was in the hour from 16:00 UTC on 14 November, carrying source checks made at 16:14.
- Each cycle sends the **whole** file: 2,915 records in 117 requests on 14 November.
- V3 rejected 0 records in every cycle since 9 October.

### New discovery or revisits

Mostly revisits, by design and in effect:

| Per day, 7 to 13 November | Count |
|---|---|
| Records delivered | about 22,900 |
| Of those, stored by V3 as a new revision | about 2,300 (10%) |
| Genuinely new opportunities | about 15 (0.06%) |

The file hash changes every cycle because check times move, so the runner re-sends everything. That is harmless for the catalogue (see section 3) and is what filled the V3 database.

### Export failures and repeats

- A failed export leaves the previous export in place and the cycle exits; delivery carries on with the old file. Nothing is re-sent because of it.
- A failed delivery resumes from its checkpoint at the batch that failed. After 2 failures the runner backs off, up to an hour.
- An unchanged file is not sent again.
- One real cost: the runner counts any rejected record as a failed delivery and alerts every cycle. Section 2 explains how the catalogue's receipt avoids a permanent alert for a record it will never list.

## 2. What was built

### Catalogue (`platform/findpitches-catalogue/`)

| Change | Why |
|---|---|
| A pipeline's own id is the first way to match a record | A changed URL or date updates the listing instead of adding a second one. The public id is kept |
| Each listing keeps the lane that found it (`discovery_source`, `discovery_detail`) | Source-specific provenance. `origin` remains the pipeline |
| Refusal list (`ingest_rejections`), one row per refused record, updated in place | No record is dropped without trace. Repeats add no rows. Cleared if the record is later accepted, or after 90 days |
| Receipt separates "refused with a reason" from "not a record" | The first is custody taken, so the Pi runner does not report a failed delivery every cycle. The reasons are in the receipt and in `/status` |
| One token per pipeline; the pipeline name comes from the token | Several independent sources, none able to write as another |
| A withdrawn duplicate from the same pipeline cannot close a live listing | The producer sometimes re-identifies a page: old id withdrawn, new id open |
| `/status` shows new listings per day by pipeline, lane and country; `/health` shows last delivery times | To see replenishment and a stalled feed without querying the database |
| Migration `0002_pipeline_ingest.sql` | Two columns, one index, one small table. No new database, queue or service |

The database schema is not deployed anywhere, so `0002` is additive on an empty target.

### Pi kit (`producer/fp-discovery-lab/deploy/pi/`), not installed

- `fpd-catalogue-delivery.service`: a second copy of the same runner with its own config, token file and state directory. It reads `v3/feed.jsonl`, so it gets closures. It cannot read the V3 delivery's state.
- `fpd-set-catalogue-token`: stores the catalogue token. It refuses the V3 token.
- `fpd-catalogue-go-live <url>`: sets the target, runs one delivery, runs a second to confirm an unchanged export sends nothing, then enables the service. `fpd-catalogue-go-live stop` turns it off.
- Alerts and `fpd-status` report the catalogue delivery once it is live. Its export copies are pruned daily.
- **V3 delivery is untouched**: same unit, same config, same token, same file. No discovery code changed.

### Requirements

| Requirement | Met by |
|---|---|
| Existing pipelines keep running | No change to discovery or to V3 delivery |
| Accepts new opportunities, evergreen and dated | Tests 1 and the real-engine run below |
| Provenance preserved | Pipeline, pipeline id, lane, lane detail, first seen |
| Repeats are idempotent; unchanged records add no storage | Test 2; 30-day run |
| Material changes update in place | Test 3 |
| Failed deliveries retry safely | Test 5 |
| Nothing silently discarded | Listing, refusal list or `rejected`; test 5 checks the sum |
| V3 ingestion unchanged until cutover | Second delivery is separate and off by default |

## 3. End-to-end proof

### Tests (`tests/findpitches-catalogue/pipeline.test.mjs`)

Six new tests, all passing, 33 in the catalogue suite. They run the Pi's real delivery runner against the catalogue Worker and the real customer Worker. They use 26 records copied from the producer's 5 October export (council, directory, entity-seed and platform lanes; current, watch and held channels), unaltered except that the contact email addresses quoted in them are masked. Tests move a future event's dates forward together so the suite does not expire.

| Test | Shows |
|---|---|
| 1 | A new dated event and two new standing routes arrive in the next export, are listed with kind and provenance, appear in the snapshot, are locked for anonymous visitors on five pages with no source or application host present, and give the application route to an entitled user |
| 2 | An unchanged file sends nothing. Eight 3-hourly re-deliveries write no rows and no content; the freshness stamp moves once in the day |
| 3 | Deadline, date and URL change together: same listing, same id, new values in the snapshot and on the site |
| 4 | A stated closure withdraws the listing and the page becomes a 404. A record that merely stops arriving stays. A withdrawn duplicate does not close a live listing, in either arrival order. A reopened record returns |
| 5 | The catalogue fails on batch 2: the cycle is reported failed, the restarted runner sends only the unfinished batch, no duplicates. Every record is a listing or a recorded refusal. A 503 and a timeout on our own source check withdraw nothing, and the producer's next sighting clears them |
| 6 | A second pipeline is refused until its secret is set, delivers under its own name, does not duplicate or take over a page the producer already listed, and cannot claim the producer's name in the payload |

`tests/findpitches-catalogue/fixtures/producer-export-sample.jsonl` is new: 26 real producer records (104 KB) of public event and application pages. The repository already holds real producer records as fixtures, but please confirm you are content for this sample to be committed.

### Real producer engine run (`reports/pipeline-proof-2026-11-14.json`)

Run on a scratch copy of the producer's 5 October database, with the real engine and today's date:

1. `fpd export full` and `fpd v3-feed` produced today's export from that data: 875 current records.
2. Three saved real pages went through the engine's own crawl loop with the network off. It found two opportunities it did not have: a Dundee Christmas market (GB, organiser site) and a Castledermot market (IE, MarketsIreland). The third page was already known.
3. The next export carried exactly those 2 as `NEW`.
4. The real runner delivered both exports to a local catalogue.

| Step | Result |
|---|---|
| First delivery | 875 sent, 875 accepted, 0 refused; 874 published, 1 not shown (event ended) |
| Runner run again, same file | 0 requests sent |
| Second delivery | 877 sent; 2 new listings, 875 unchanged |
| Snapshot | 874 to 876 opportunities |
| The 2 new records | Published; in the snapshot; anonymous detail, page and search return 200 with no paid host; entitled user gets the producer's application URL |
| A standing route (South Downs Food Festival, GB, directory lane) and a dated event (US, Eventeny) | Same checks, same result |
| 240 further deliveries (30 days at 8 a day) | 0 rows added, 0 event rows, database 979 KB to 991 KB, 29,818 small in-place updates (about one per listing per day) |
| Watch and held channels delivered as well (1,465 more records) | 1,450 stored as listings, 14 refused (`unsupported_country`), 1 same page as an existing listing |

Published after the first delivery: 545 dated, 327 recurring, 2 evergreen. By country: US 651, GB 115, AU 87, CA 13, NZ 6, IE 2.

**Not proven here:** a brand-new *standing* route through the engine's crawl step (the saved pages were dated events; standing routes are covered by test 1 and by the 329 standing records in the export). Anything on Cloudflare. Anything on the Pi. This PC also produced 126 Windows file-lock errors in the runner's state files during the run; each cycle was simply run again and succeeded, as the service does.

## 4. Discovery effectiveness

### Live, 25 October to 14 November (21 days)

| | Total | Per day |
|---|---|---|
| New opportunities reaching V3 | 411 | 19.6 |
| United States | 302 | 14.4 |
| United Kingdom | 74 | 3.5 |
| Australia, Canada, Ireland, New Zealand | 35 | 1.7 |
| From sites not listed before | about 19, on 17 sites | under 1 site a day |

| Source of the 411 | Count |
|---|---|
| Eventeny | 296 |
| UKCraftFairs | 72 |
| LocalStalls | 17 |
| MarketsIreland | 7 |
| Directory lane (link following) | 18 |
| Organiser site | 1 |
| Council lane | 0 |

- **UK:** 72 of 74 were UKCraftFairs, and 71 of the 74 arrived on two days (30 October and 2 November). Two came from other sites. No new UK council route in 21 days.
- **US:** 295 of 302 were Eventeny.
- The export grew from 2,087 records on 10 October to 2,915 on 14 November, about 24 a day net.

These are counts of new V3 entities, which is the best available stand-in for "new to the producer". An opportunity the producer re-identified would be counted twice; the readiness gate means watch and held records are not counted at all.

### Acceptance by the catalogue

Measured on the real engine export above, not on the Pi's current file, which I could not read:

| Records | Listed and shown | Stored, not shown | Refused |
|---|---|---|---|
| `current` channel, 877 | 876 (99.9%) | 1: event ended | 0 |
| All channels, 2,342 | 928 (39.6%) | 1,399: deadline passed 842, not open to traders 452, event ended 105 | 14: country unknown or unsupported; 1 was the same page as another listing |

The catalogue shows 52 records the producer keeps out of `current`: 23 not-yet-open events and 29 that the producer holds for its own quality reasons. The planned feed does not carry held records, so those 29 would not arrive.

### What this means

- **Replenishment of dated platform events: yes.** About 20 a day arrive without intervention and would publish.
- **Replenishment of UK breadth: no.** The 218 UK source sites in the recovery load come almost entirely from the old PitchList catalogue. The producer is adding about one UK site a fortnight. Without a new source of UK sites the catalogue's UK breadth will hold only as long as those old pages keep passing their checks.
- **Exploring or revisiting:** revisiting. The lanes that could find new sites finished their seed lists in early October.

Cheapest levers, none built here: wire the old PitchList search pipeline (`operations/opportunity-pipeline`) to `/import`; re-seed the council lane; add directories to the curated list; the two-hop link experiment from the Mycelium assessment.

## 5. Mycelium

Not built, as instructed. What exists is the contract: [findpitches-catalogue-ingest-contract.md](findpitches-catalogue-ingest-contract.md).

- Same route and record format as the producer, its own token (`CATALOGUE_MYCELIUM_TOKEN`), its own name on every listing it finds.
- It sees no catalogue tables and shares nothing with the Pi services.
- Until that secret is set, the route refuses it. Test 6 covers the behaviour.

## 6. Staging deployment

Every step creates or changes Cloudflare or Pi resources, so each needs your go-ahead. Nothing here touches production resources, V3 delivery, DNS, Stripe or customer data. Wrangler is not installed in this repository, so these commands were not dry-run here; `npx wrangler@4` fetches it.

### Step 1: independent review

- Review the phase 2 commit on `findpitches-recovery/pipeline-integration` and the base commit `44592b2a`.
- Run on Linux: `node --test tests/findpitches-catalogue/*.test.mjs`, `python -m pytest -q producer/fp-discovery-lab/tests`, `bash producer/fp-discovery-lab/deploy/pi-tests/alert-check.test.sh` (needs `jq`), `bash producer/fp-discovery-lab/deploy/pi-tests/prune.test.sh`.

### Step 2: staging resources (all new, all separate)

```bash
cd operations/findpitches-catalogue/staging
npx wrangler@4 d1 create findpitches-catalogue-staging
npx wrangler@4 d1 create findpitches-catalogue-staging-site
npx wrangler@4 kv namespace create findpitches-catalogue-staging
# put the three ids into wrangler.catalogue.jsonc and wrangler.site.jsonc
npx wrangler@4 d1 migrations apply findpitches-catalogue-staging --remote --config wrangler.catalogue.jsonc
npx wrangler@4 deploy --config wrangler.catalogue.jsonc
npx wrangler@4 secret put CATALOGUE_INGEST_TOKEN --config wrangler.catalogue.jsonc
npx wrangler@4 secret put CATALOGUE_OPERATOR_TOKEN --config wrangler.catalogue.jsonc
```

Generate each secret with `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`. Do not commit the filled-in ids if you would rather keep them out of the repository.

Rollback: `npx wrangler@4 delete --config wrangler.catalogue.jsonc`, then delete the two databases and the namespace.

### Step 3: initial import

```bash
# optional, read-only, off-peak: export V3 entities with operations/findpitches-catalogue/v3-export.sql (17 pages)
node operations/findpitches-catalogue/migrate.mjs --out ./catalogue-load [--v3 page1.json ...]
# review ./catalogue-load/dry-run-report.json
CATALOGUE_URL=https://findpitches-catalogue-staging.<account>.workers.dev CATALOGUE_OPERATOR_TOKEN=... \
  node operations/findpitches-catalogue/post-batches.mjs --dir ./catalogue-load
curl -s -X POST -H "Authorization: Bearer $CATALOGUE_OPERATOR_TOKEN" $CATALOGUE_URL/snapshot
curl -s -H "Authorization: Bearer $CATALOGUE_OPERATOR_TOKEN" $CATALOGUE_URL/status
```

Check: published count equals `expected_published` in the dry-run report. Keep `./catalogue-load` out of Git. Rollback: delete and recreate the staging database.

### Step 4: producer integration (the only Pi change)

On the PC, build the kit and copy it as usual (`deploy/pi/build-kit.sh`, then `scp -r`). On the Pi:

```bash
cd ~/pi && sha256sum -c --quiet SHA256SUMS && echo kit-ok
sudo bash ./install.sh                       # no --import; restarts fpd-v3-delivery only to load the same runner code
sudo fpd-set-catalogue-token                 # paste the staging CATALOGUE_INGEST_TOKEN
sudo fpd-catalogue-go-live https://findpitches-catalogue-staging.<account>.workers.dev
sudo fpd-status
```

`fpd-catalogue-go-live` prints both verification cycles and what the catalogue did with the records, and enables the service only if both pass. Rollback: `sudo fpd-catalogue-go-live stop`.

The install step replaces `fpd-alert-check`, `fpd-status`, `fpd-v3-prune` and `install.sh` with versions that also know about the catalogue delivery. Their behaviour for V3 is unchanged, but the alert test could not be run on this PC, so run it in step 1.

### Step 5: snapshot freshness and completeness

- `curl -s $CATALOGUE_URL/health`: `snapshot_built_at` within 30 minutes; `deliveries.producer.last_at` within 3.5 hours.
- `/status` after two producer cycles: `arrivals` shows producer rows by lane; `rejections` lists any refusals with reasons. Compare the producer's record count (from `fpd-status`) with listings whose origin is `producer` plus refusals.
- After 24 hours: listing rows grew only by genuinely new records.

### Step 6: performance in Cloudflare

```bash
npx wrangler@4 d1 migrations apply findpitches-catalogue-staging-site --remote --config wrangler.site.jsonc
npx wrangler@4 deploy --config wrangler.site.jsonc
npx wrangler@4 secret put V3_SESSION_SECRET --config wrangler.site.jsonc
npx wrangler@4 secret put V3_PREVIEW_OPERATOR_TOKEN --config wrangler.site.jsonc
curl -s -c cookies.txt -X POST -H "Authorization: Bearer $V3_PREVIEW_OPERATOR_TOKEN" https://findpitches-catalogue-staging-site.<account>.workers.dev/preview/access
curl -s -b cookies.txt -o /dev/null -w "%{http_code} %{time_total}\n" "https://findpitches-catalogue-staging-site.<account>.workers.dev/api/v3/opportunities?market=GB&page_size=100"
```

Without the cookie every page answers 401 and `noindex` (checked locally). Measure: first request in a cold instance, repeat requests, UK and US search, a listing page, the home page, and 150 concurrent page views. Pass marks: no 5xx, repeat requests under 100 ms at the edge, D1 queries per page view on the catalogue database 0. Then hand-review UK listings.

### Step 7: customer cutover (production, separate approval)

As steps 1 to 6 of the first recovery document, with the production catalogue created the same way as staging. The single switch is `CATALOGUE_SOURCE=snapshot` plus the KV binding on the customer production Worker. Rollback: unset the variable or roll back the Worker version.

### Step 8: monitoring and rollback

- Pi: existing email alerts now include "no catalogue delivery for 45 minutes" and "catalogue delivery failing".
- Catalogue: `/health` times. Add one external check that alerts if `snapshot_built_at` is over 2 hours old or `deliveries.producer.last_at` over 6 hours.
- Weekly: `/status` arrivals by lane and country (replenishment) and the refusal list.

### Step 9: retiring V3 processing (production, separate approval)

After two to four stable weeks on the catalogue: pause the V3 pipeline schedules; point nothing new at V3; then `sudo systemctl disable --now fpd-v3-delivery` on the Pi; keep the V3 database until you are satisfied. Each is reversible until the database is deleted.

## 7. Risks and open items

1. **Discovery breadth.** Section 4. This is the main commercial risk and nothing in this phase reduces it.
2. **No Pi access.** The feed switches, the kit version and the cycle's internal behaviour are unverified. Step 4 is the first real contact.
3. **Not run on Linux or Cloudflare.** Tests ran on Windows with Node 22. The alert-check test needs `jq` and did not run here (20 of 55 assertions pass with or without my change, for that reason).
4. **Request cost on D1.** Each record costs one or two indexed reads, and a write about once a day. At 2,915 records, 8 times a day, that is roughly 50,000 reads and 3,000 writes a day. Small, but unmeasured on D1.
5. **Capacity deadline.** The V3 database was at 8.13 GB of 10 GB on 14 November. Staging does not relieve it; only the customer cutover (step 7) takes the site off it.
6. **Two producer ids for one page.** If the producer splits one page into two live records with the same title, they share a listing. Seen once in 2,342 records.
7. **Cross-pipeline disagreement.** If two pipelines report different details for one page, the fresher sighting wins. Acceptable for now; revisit when a second pipeline exists.
8. **First-load review** and the frontend and copy items from the first recovery document remain open.
9. **`SHA256SUMS`** in the Pi kit is regenerated by `build-kit.sh`; I updated it from the committed file contents for the files I changed, and the engine archive line is as before.

## 8. Recommendation

**GO for controlled staging (steps 1 to 6), subject to:**

1. An independent review and a Linux test run first (step 1).
2. You approving the creation of the staging resources and the Pi install.
3. Treating staging as a test of delivery, storage and serving. It will not improve discovery breadth.

**NO-GO for production cutover yet.** That decision should follow a week of staging figures: deliveries without intervention, row growth matching genuine discoveries, and Cloudflare timings.

Separately, and not blocked by any of this: decide how UK source sites will be replenished. The measurements say the existing pipelines will keep the platform events flowing and will not rebuild UK breadth on their own.
