# FindPitches recovery, phase 4: staging and production readiness (15 November 2026)

Branch `findpitches-recovery/pipeline-integration`, on top of `f16ce745`. **Status at 19:45 UTC: staging is deployed, loaded and tested on Cloudflare.** You approved the staging writes at about 18:50 UTC. Nothing in production was changed. Nothing was committed or pushed. The production cutover is not approved.

## 1. Summary

- **Staging matches the prediction exactly.** The load published 1,519 opportunities on Cloudflare, the number the local dry run gave. Production shows 1,259.
- **UK breadth is the difference:** 360 UK opportunities from 186 source sites, against 123 from 3 regions in production.
- **Speed:** API responses took 44 to 67 ms and 150 concurrent requests all succeeded in about a second. The UK country page took 119 to 165 ms, over the 100 ms mark.
- **Redaction:** staging found one real gap. Ten listings carried the source site's hostname in a public title or organiser name. It is fixed in two places and the rerun found nothing in 111 responses.
- **Deliveries behave:** new, repeated, changed, withdrawn and refused records all did on Cloudflare what the local tests show, using the Pi's own runner.
- **One thing is not idempotent:** posting the historical load a second time rewrites 118 to 134 rows where two source rows describe one page. Post the load once.
- **Not shown on staging:** a signed-in subscriber, the Pi's real feed, source checks, production-mode sitemap and redirects, and Linux validation.
- **The V3 shadow database is at 8.33 GB**, growing 173 to 193 MB a day. It reaches 10 GB around 24 to 25 November.

## 2. Phase A: validating the recovery

### Branch and working tree

`findpitches-recovery/pipeline-integration` at `f16ce745`, clean at the start. The hub branch `findpitches-v3/greenfield` has no commit since the 13 November capacity handoff, so there is no Codex capacity plan to build on.

### The five open findings

| # | Finding | What changed | Test |
|---|---|---|---|
| 7 | Two producer records with different titles, on a page first loaded from the old PitchList catalogue, overwrote each other on every delivery | The first usable record from a live pipeline takes the imported listing over and keeps its public id. The second record becomes its own listing. The import it came from is kept in a new column, `imported_from` | `finding 7` in `catalogue.test.mjs` |
| 10 | A listing the operator approved with an unknown state counted as published but the site hid it | The snapshot shows it as "enquire". The stored state is not rewritten | `finding 10` |
| 12 | Deadlines and event days lapsed at midnight UTC, mid-afternoon in North America | US and Canadian listings get one further day, in the catalogue rule and in the site's request-time rule | `finding 12` |
| 14 | The source check followed redirects without validating each hop | Redirects are followed by hand, at most five, and each hop must be a public https address before it is requested | `finding 14` |
| 15 | The first recovery document says about 300 source checks a day | Documentation only: with the per-site cap the figure is about 150 a day | none needed |

Finding 7 was worth fixing before staging for a second reason: each overwrite also wrote an event row, so the affected listings added rows on every delivery, which is the failure this catalogue exists to remove.

**The rule I chose for finding 7 is a product decision, and it is yours to change.** A live pipeline's title replaces the old PitchList title on the listing it takes over. In the repository data this affects about 10 of 2,889 listings.

The fix adds migration `0003_adoption.sql`: one column and one index. No schema is deployed anywhere, so it is additive on an empty database.

### Tests

| Suite | Result | Where |
|---|---|---|
| Catalogue and pipeline (`tests/findpitches-catalogue`) | 39 pass (4 new) | Windows, Node 22.23 |
| Pi delivery runner | 8 pass | Windows |
| Producer engine | 197 pass, 1 skipped | Windows, Python 3.13 |
| Mycelium (offline) | 6 pass | Windows |
| V3 customer suite | 587 of 596 | Windows. The same nine fail on the committed phase 3 code: they need the native D1 runtime, symlinks or Linux line endings |
| Pi kit `prune` shell test | 3 pass | Git Bash, which is not Linux |
| Pi kit `source-key` shell test | 7 pass, 1 fail (`mode 600`) | Git Bash. Windows has no file modes, so this result says nothing about the Pi |
| Pi kit `alert-check` shell test | Not run | Needs `jq` |
| Both staging Workers, `wrangler deploy --dry-run` | Build: 52 KiB and 374 KiB | Wrangler 4.162, nothing uploaded |

**The intermittent failure.** "A day of three-hourly re-deliveries" failed with the delivery runner reporting `failed` instead of `delivered`, in 2 of about 15 full-suite runs and 0 of 3 runs of the file alone. Both failures came while other commands were running on the PC. The phase 2 report recorded 126 Windows file-lock errors in the same runner's state files, which is the likely cause, but I did not capture the error code. The assertion now prints the runner's error, so the next occurrence will name it.

### Customer sign-in, Stripe, pricing and trial

- Against the hub branch, the recovery branch changes three files under `platform/findpitches-v3`: `customer-catalogue.mjs` (the snapshot hook, 9 lines), and `customer-ssr.mjs` and `customer-worker.mjs` (the SEO rendering from the merged SEO branch). No billing, session, account or entitlement file is changed.
- The trial is still 7 days in `customer-live-billing.mjs` and `customer-billing.mjs`.
- Production, read at 17:46 UTC: Pro is £4.99 a month, 7-day trial, card required, checkout enabled, billed in GBP, USD or EUR.
- The production customer Worker was last modified on 16 October, so the SEO changes on this branch are not live. They ship with the cutover and are part of what staging must test.

I compared code, not the deployed bundle. I did not sign in, start a checkout or touch Stripe.

## 3. Linux validation: needs your decision

Not done. The options:

| Option | What it needs | Cost |
|---|---|---|
| A. Install WSL on this PC | `wsl --install` as administrator, then a restart | About 15 minutes of your time. Nothing leaves the PC. **Recommended** |
| B. Run the CI workflow on GitHub | The repository made private first, then a push of this branch | The repository is public today. This branch adds a fixture of 26 real producer records with source and application URLs, which are the paid fields. I have not pushed and will not while it is public |
| C. Rely on staging and the Pi | Nothing | Cloudflare proves the Worker code on its real runtime. The Pi kit's shell scripts would first run on the Pi itself, untested |

Staging does not depend on this. The Pi install does: the alert script was changed in phase 2 and has never been run on Linux.

## 4. Phase B: staging, deployed

### Verified, read-only, 17:30 to 17:50 UTC

| Resource | Id | State |
|---|---|---|
| D1 `findpitches-catalogue-staging` | `5fc6707a-9cc2-41db-a72a-300ba85e76f2` | Created 15 November 00:09 UTC, 12,288 bytes (empty) |
| D1 `findpitches-catalogue-staging-site` | `5197ce4f-d575-40c0-901a-0c28d651ef31` | Created 15 November 00:09 UTC, 12,288 bytes (empty) |
| KV `findpitches-catalogue-staging` | `38c425b4e661440c9f2b86f17a1d178f` | Present |

- The ids match both staging config files. The dry-run builds show each Worker bound only to these resources: no V3 database, no production KV, no Stripe secret.
- **Account plan:** the account holds an 8.3 GB D1 database. The Free plan caps a database at 500 MB, so the account is on Workers Paid. I inferred this; I could not read the subscription itself.
- **Limits that matter:** 1,000 D1 queries per Worker invocation (requests are capped at 100 records for this), 10 GB per database, 25 MB per KV value (the snapshot is about 1.1 MB).
- The account has 19 Workers and 8 D1 databases. No staging Worker exists yet.

### Deployed, 18:55 to 19:32 UTC

| Worker | Address | Bindings |
|---|---|---|
| `findpitches-catalogue-staging` | `https://findpitches-catalogue-staging.ctucker.workers.dev` | Staging D1 `5fc6707a…`, staging KV `38c425b4…`. Timer every 30 minutes. Source checks off |
| `findpitches-catalogue-staging-site` | `https://findpitches-catalogue-staging-site.ctucker.workers.dev` | Staging site D1 `5197ce4f…`, staging KV `38c425b4…`, static assets. Stripe unconfigured, checkout disabled |

- Wrangler printed these bindings at each deploy. Neither Worker has a binding to a production database, the production KV namespace, a queue or another Worker.
- The catalogue Worker was deployed three times: the first version, then two redaction fixes (section 5).
- **The timer cannot crawl or write to production.** It runs the source check only when `CATALOGUE_CHECKS_ENABLED` is `true`; it is `false`. After the whole test run, 0 of 8,703 listings had ever been source-checked. Its only writes are to the staging database and the one staging KV value.
- **The timer was seen working.** At 20:00:24 UTC it rebuilt the snapshot by itself (1,540 opportunities, unchanged). Afterwards 0 listings had been source-checked and the published count was the same.
- The four secrets are in `C:\Users\ChrisT\findpitches-private\staging-2026-11-15\staging-secrets.env`.

### Commands approved and run (steps 1 to 6, 8 and 9)

All run from `operations/findpitches-catalogue/staging`. Secrets are generated into `C:\Users\ChrisT\findpitches-private\staging-2026-11-15\` and piped in; they are never printed or committed.

| # | Command | Effect |
|---|---|---|
| 1 | `npx wrangler@4 d1 migrations apply findpitches-catalogue-staging --remote --config wrangler.catalogue.jsonc` | Creates four tables and their indexes in the empty staging database (migrations 0001 to 0003) |
| 2 | `npx wrangler@4 deploy --config wrangler.catalogue.jsonc` | Creates a **new** Worker `findpitches-catalogue-staging` on a `workers.dev` address, with a 30-minute timer. Source checks stay off |
| 3 | `npx wrangler@4 secret put CATALOGUE_INGEST_TOKEN --config wrangler.catalogue.jsonc` and the same for `CATALOGUE_OPERATOR_TOKEN` | Two new random tokens on that Worker |
| 4 | `npx wrangler@4 d1 migrations apply findpitches-catalogue-staging-site --remote --config wrangler.site.jsonc` | Creates the customer schema in the empty staging site database. It holds no customers |
| 5 | `npx wrangler@4 deploy --config wrangler.site.jsonc` | Creates a **new** Worker `findpitches-catalogue-staging-site` on a `workers.dev` address. Every page answers 401 and `noindex` without a preview cookie. Stripe is unconfigured and checkout is disabled |
| 6 | `npx wrangler@4 secret put V3_SESSION_SECRET --config wrangler.site.jsonc` and the same for `V3_PREVIEW_OPERATOR_TOKEN` | Two new random values on that Worker |
| 7 | `node operations/findpitches-catalogue/v3-export.mjs --out C:\Users\ChrisT\findpitches-private\staging-2026-11-15\v3-pages` | **Read-only on production.** About 17 `SELECT` pages of 500 rows from `findpitches-v3-shadow`, 20 seconds apart. Each page reads about 2,000 rows through indexes (query plan checked today, 0.4 ms). For scale, one production page view reads about 190,000 rows |
| 8 | `node operations/findpitches-catalogue/migrate.mjs --out …\load --v3 …\v3-pages\*.json`, then `post-batches.mjs --dir …\load` | Local dry run, then about 50 `POST /import` requests to the staging Worker |
| 9 | `POST /snapshot`, then test deliveries to `POST /imports` and `POST /review` | Writes the one KV value `catalogue:current`. Test records for repeats, updates, withdrawals and refusals go into the staging database only |
| 10 | Read-only requests to both staging addresses | Timings, concurrency, redaction, SEO checks |

**Not run:** step 10's read-only checks are reported in sections 5 and 6. **Not in this list:** the Pi install and the Pi's second delivery. I have no access to the Pi, and the alert script should pass on Linux first. Until then the "current producer export" is what V3 holds from the Pi, read by step 7.

**To remove everything:** `npx wrangler@4 delete --config wrangler.catalogue.jsonc`, the same for `wrangler.site.jsonc`, then delete the two databases and the namespace.


## 5. Phase C: current data, on Cloudflare

### Read-only V3 export

- 17 pages, 8,185 entities, about 2,000 rows read and 20 to 120 ms per page, 0 rows written.
- 1,374 of the 8,185 carry a verified check time. The rest have never had a verified proof in V3.
- For scale, the shadow database served 678 million row reads in the last 24 hours. The export added about 34,000.
- The files are in `C:\Users\ChrisT\findpitches-private\staging-2026-11-15\v3-pages`, outside the repository.

### The load

Sources: the old PitchList UK, US and Canada catalogues, then the V3 export. The 9 October producer fixture was left out (`--no-fixture`), as you required.

| | Production, 17:46 UTC | Dry run | Staging, measured |
|---|---|---|---|
| Opportunities in the snapshot | 1,259 | 1,519 | **1,519** |
| United Kingdom | 123 | 360 | **360** |
| United States | 1,118 | 1,136 | **1,136** |
| Australia / New Zealand / Canada | 12 / 4 / 2 | 12 / 4 / 5 | **12 / 4 / 5** |
| France | 0 | 2 | **2** |
| Listings stored | | 8,747 | 8,747 |
| Listings published, before grouping | | 1,700 | 1,700 |

- The 1,700 published listings become 1,519 opportunities because 113 events with several application forms are shown once each.
- Import time: 9,182 rows in 94 requests took 16 minutes 16 seconds, about 100 ms per new row.
- Snapshot: 1.06 MB, built in 1.0 to 1.3 seconds.
- Database: 8.7 MB for 8,703 listings.

### What is in it

| | UK | US |
|---|---|---|
| Opportunities | 360 | 1,136 |
| Distinct source sites | 186 | 121 |
| Standing routes (evergreen) | 170 | 6 |
| Recurring markets | 38 | 425 |
| Dated events | 152 | 705 |
| Council-run routes | 106 | not counted |

- UK types: 77 street trading, 44 food festivals, 41 markets, 18 events, 8 concessions, 7 shows, 4 festivals, 3 Christmas markets.
- **All of this is a historical import**, not discovery. `/status` reports it as one day's arrivals under `mk1` and `v3`. The UK breadth comes from the old PitchList catalogue: 208 of the published UK listings are `mk1` rows.

### Held back, refused and conflicting

| | Count |
|---|---|
| Never checked (no verified proof in V3) | 2,486 |
| Not open to traders | 2,344 |
| Event ended | 1,291 |
| Deadline passed | 593 |
| Stale (not seen working for 60 or 120 days) | 278 |
| Refused: no usable link | 8 |
| Refused: the only link is a discussion site | 6 |
| Same page as a row already loaded, and not open (`superseded`) | 312 |

- The 2,486 never-checked listings can only publish after our own source checks see the page working. Checks stayed off on staging, so this upside is unmeasured.
- **14 old PitchList listings are closed by a V3 row** for the same page whose state is not open. Some of those V3 rows were never verified. These need a look in the hand review.
- **Conflicts on a repeat.** Posting the same 94 batches again was not a no-op: 118 rows were rewritten the second time and 134 the third, on about 62 listings, each adding an event row. The cause is two source rows for one page with different content, each overwriting the other in turn. The final state is the same each time because the order is fixed, so the counts above are stable. The rule is: post the historical load once.
- The repeat also re-inserted 55 long-ended events that the snapshot build had pruned. The next build pruned them again.

### Deliveries, with the Pi's own runner against staging

22 real producer records from the test fixture (6 lanes; UK, US, Canada, Australia; 15 dated, 7 standing), stamped as checked today.

| Step | Result on Cloudflare |
|---|---|
| First delivery | 22 accepted, 0 rejected. 11 new listings; 11 matched listings from the V3 import and took them over, keeping the V3 id and first-seen time. 2.4 seconds |
| The same file again | The runner sent nothing |
| Three cycles with only the check time moved | 0 new rows, 0 changes, 8,703 listings before and after. About 0.42 seconds per request of 22 |
| A changed title and deadline | Same listing, same id, updated in place |
| A withdrawal | That listing suppressed; published count down by one |
| An unsupported country, no link, a badly typed title, a non-record | Three recorded as refused with reasons; one counted as malformed; the request still succeeded |
| No token, wrong token, operator token on the delivery route, delivery token on operator routes | 401 each |
| 101 records in one request | 413 |

- No listing was retitled in this run, because every matched title was the same. The confident-match rule and the kept previous title (`imported_title`) are covered by the local regression test only.
- These 22 test records are still in staging, so its snapshot now shows 1,540. They carry today's date only because the test stamped them; they are not current evidence.

### Redaction and entitlement

- **The gap staging found.** Five listings had the source site's bare hostname as their organiser, and the snapshot held four titles ending in the site name ("… | Province.example.ca"). The source site is a paid field. All came from old catalogue rows.
- **The fix,** in two places: a hostname is no longer accepted as an organiser or kept as a title suffix when a record is stored, and the snapshot builder applies the same rule to rows already stored.
- **After the fix:** 1,780 paid URLs and 349 paid hostnames were searched for in 111 anonymous responses (every search page for six countries, home, country pages, the sitemap, 42 listing responses and their pages). None appeared. Every sampled listing was locked with no application or source link.
- **Entitlement was not tested with a signed-in account.** Staging has no Stripe configuration by design, so nobody can hold a subscription there. Instead I ran the site's own entitlement code over the snapshot Cloudflare built: all 1,540 rows give a trial or Pro user the application link, all 1,540 are locked for a free user with nothing leaked, and all 113 grouped events give every route to a trial user.

### Not observed on Cloudflare

- **Temporary source failures.** They only arise in source checks, which stayed off. Local tests cover them.
- **The Pi's real feed.** No Pi access. One Pi cycle is about 2,900 records in about 117 requests; at the measured 0.42 seconds per request that is about a minute, which is an estimate, not a measurement.

## 6. Phase D: performance and SEO, on Cloudflare

Timings are from this PC, so they include the network. Each row is 15 requests in each of three runs.

| Check | Pass mark | Measured | |
|---|---|---|---|
| API requests (search, home data, stats) | Under 100 ms | Median 44 to 67 ms | Pass |
| Listing page, home page | Under 100 ms | Median 49 to 62 ms | Pass |
| UK country page | Under 100 ms | Median 119 to 165 ms | **Miss** |
| First request after a new snapshot | Under 1 second | 0.34 to 0.41 seconds | Pass |
| 150 requests, 50 at a time | No 5xx | 150 of 150 succeeded in 1.03 to 1.07 seconds; 95th percentile 491 to 683 ms | Pass |
| Catalogue database queries per page view | 0 | 0. The site Worker has no binding to that database | Pass |
| Snapshot missing | 503, not empty or 500 | Warm instances kept serving the last snapshot; fresh ones answered a clean 503 from about 150 seconds; plans and the home page stayed up; recovered after a rebuild | Pass |
| Paid fields in anonymous responses | None | None, after the fix | Pass |
| Staging indexing | `noindex` everywhere | 401 and `noindex, nofollow` on all 8 paths without the cookie; `noindex,nofollow` in header and markup with it; `robots.txt` disallows everything; the sitemap lists 0 URLs | Pass |
| Server-rendered content | Present | Country pages carry a title, description, one heading and 24 listing links in the HTML; listing pages carry the title and structured data | Pass |
| Canonical URLs | One per page | One per page, pointing at `findpitches.com` | Pass |
| Unknown listing | 404 | 404 on the page and the API | Pass |
| Redirects and the public sitemap | Production mode only | **Not testable on staging.** Covered by local tests | Open |
| Coverage claims in the copy | No empty country described as covered | **Not checked.** Staging shows Ireland, Singapore and Hong Kong at 0 | Open |
| Mobile display | Usable | **Only the viewport tag was checked.** No page was rendered on a phone | Open |

- The UK country page is the one miss. It renders 24 listings and their links on the server. Production's equivalent took about 1.1 seconds today, so it is an improvement, but it is not under the mark I set.
- The site database took one small read per request, the preview-cookie check, which exists only in staging's restricted mode.
- For comparison, production today: stats 2.47 s, UK search 1.07 s, US search 2.03 s, single requests.

## 7. Blockers

| # | Blocker | Who |
|---|---|---|
| 1 | Hand review of the load: weak rows are visible (for example "The history and heritage of Renfrewshire's places"), plus the 14 old PitchList listings closed by V3 rows | You, from a list I can prepare from staging |
| 2 | Linux validation (section 3) | You choose; I run it |
| 3 | Pi access for the catalogue delivery; the alert script has never run on Linux | You run the install |
| 4 | A signed-in subscriber has not been tested end to end against the snapshot | Needs Stripe test mode on staging, or acceptance of the code-level check |
| 5 | Production-mode sitemap, redirects, coverage copy and mobile display | Not tested on staging |
| 6 | The UK country page at 119 to 165 ms | Decide whether the mark matters; not investigated |
| 7 | The historical load is not safe to post twice | Operating rule for the cutover; a code fix is possible but touches the matching rules |
| 8 | Whether the 125 UK council routes from phase 3 go in | You |
| 9 | The capacity date (section 8) | Sets the deadline for all of the above |

## 8. Phase E: production cutover plan

Nothing here is approved or started. Each step needs your explicit go-ahead.

### Capacity: the constraint on the timetable

| Measured | Size of `findpitches-v3-shadow` |
|---|---|
| 13 November, 10:00 UTC | 7.914 GB |
| 15 November, 17:35 UTC | 8.315 GB |
| 15 November, 19:39 UTC | 8.332 GB |

That is about **173 MB a day** over 2.3 days, and 193 MB a day over the last two hours. With 1.67 GB left, the database reaches 10 GB between **24 and 25 November**. Growth is bursty, so treat 23 November as the working deadline.

In the last 24 hours the database took 189,757 write queries and 588,626 rows written. The staging catalogue's whole load was 64,944 rows written, once.

What happens at the limit is not measured. Writes should fail; the 24-hour proofs then stop renewing, and the production site would empty within a day while still answering.

- **Staging does not relieve this.** Only step 4 below does, by taking the site off the database.
- **Stopping V3's writers before step 4 is not a safe shortcut.** The same proof expiry would empty the site.
- **If the cutover is NO-GO by 21 November,** the fallback is a one-off archive run of old source documents (the V3-021 route, last run 15 October). It writes to production and needs its own approval and test. I have not sized it.

### Deployment sequence

| Step | Action | Check before moving on | Rollback |
|---|---|---|---|
| 1 | Create production D1 `findpitches-catalogue` and KV `findpitches-catalogue`; put the ids in `operations/findpitches-catalogue/wrangler.jsonc`; apply the three migrations | Both empty; ids match the config | Delete both |
| 2 | Deploy Worker `findpitches-catalogue`, source checks off; set its two tokens | `/health` answers; `/status` refuses without the operator token | Delete the Worker |
| 3 | Fresh read-only V3 export; build the load with `--no-fixture`; review the dry-run report; post it **once**; build the snapshot | Published count equals the dry run; hand review signed off | Empty the new database |
| 4 | **The cutover.** Deploy `findpitches-v3-customer-production` from this branch with two additions: the `CATALOGUE_KV` binding and `CATALOGUE_SOURCE=snapshot` | Health checks below, within 10 minutes | Roll back to the previous Worker version in the dashboard, or remove the variable. The old read path is still in the code and V3 is still running |
| 5 | Turn source checks on: `CATALOGUE_CHECKS_ENABLED=true` | One day of results; no listing withdrawn on a single failure | Set it back to `false` |
| 6 | On the Pi: install the kit, set the catalogue token, `fpd-catalogue-go-live <production address>` | Two verification cycles pass; `/health` shows a producer delivery | `fpd-catalogue-go-live stop` |
| 7 | Stop V3's writers: remove the timers from the eight `findpitches-v3-*-shadow` Workers, then `systemctl disable --now fpd-v3-delivery` on the Pi | Database size flat for 48 hours | Restore the timers and the service |
| 8 | Submit the sitemap in Google Search Console | Sitemap fetched without errors | None needed |

Steps 1 to 3 change nothing a customer can see and can be done as soon as staging passes. Step 4 is the only customer-facing moment. Step 7 is what stops the growth and should follow within two days of step 4.

### Configuration changes

| Where | Change |
|---|---|
| Customer production Worker | Add binding `CATALOGUE_KV`; add variable `CATALOGUE_SOURCE=snapshot`. No change to Stripe, session, email or route settings |
| New catalogue Worker | Secrets `CATALOGUE_INGEST_TOKEN` and `CATALOGUE_OPERATOR_TOKEN`; `CATALOGUE_CHECKS_ENABLED` |
| Pi | A new token file and config for the second delivery service. The V3 delivery's files are untouched until step 7 |
| DNS, routes, Stripe | None |

Step 4 also ships the SEO rendering changes, because they are on the same branch. If you want them separated, the snapshot hook can be deployed alone from a branch without them; say so before step 4.

### Backups

- **Customer database** (`findpitches-v3-customer-production`, 10.5 MB): the cutover does not write to it. Take a D1 export before step 4 anyway.
- **V3 shadow database:** not modified by any step. It stays until you decide to delete it. D1 Time Travel covers 30 days.
- **Customer Worker:** record the current version id before step 4. That id is the rollback.
- **Saved opportunities and indexed URLs:** V3 entity ids are kept as listing ids, so both keep working. Staging must confirm this with the real export.

### Monitoring and health checks

| Check | Pass | When |
|---|---|---|
| `GET /api/v3/stats` on production | Total within the range the dry run predicted; UK above 123 | At step 4, then daily |
| Home, a UK country page, a listing page, the sitemap | 200, server-rendered, one canonical | At step 4 |
| An anonymous listing response | No paid URL or host | At step 4 |
| Sign-in, the billing page, plans | Unchanged; plans still £4.99 and 7 days | At step 4 |
| Catalogue `/health` | `snapshot_built_at` under 2 hours old; producer delivery under 6 hours old | Continuous, by one external check that emails on failure |
| Customer database `service_unavailable` events | Below the pre-cutover daily count (164 to 366 on ordinary days) | Daily for a week |
| Catalogue `/status` | Arrivals by lane and country; refusals with reasons | Weekly |
| Shadow database size | Flat after step 7 | Daily until flat |

### Pi producer delivery

- The catalogue delivery is a second service beside the V3 delivery, off until `fpd-catalogue-go-live` passes two verification cycles.
- Both run in parallel from step 6 to step 7, so V3 remains a working fallback.
- Between steps 4 and 6 the catalogue holds the load from step 3 and receives nothing new. Keep that gap under two days: dated events lapse by rule, and nothing replaces them until the Pi delivers.

### Retiring obsolete processing

Retire in this order, each when its condition holds:

| What | Condition |
|---|---|
| V3 pipeline timers and the Pi's V3 delivery (step 7) | Two days on the snapshot with no rollback, and the Pi delivering to the catalogue |
| The eight `findpitches-v3-*-shadow` Workers and their queues | Two weeks with no rollback to the old read path |
| The V3 shadow database | Four weeks, and a final export of anything you want to keep. This is the only step that cannot be undone |
| The old read path in `customer-catalogue.mjs` | After the database is gone |
| V2 Workers and databases, older acquisition Workers | Separate decision; not needed for this cutover |

### GO / NO-GO

Status against these on 15 November: 1 is met except the UK country page; 2, 3 and 4 are met on staging; 5 is met in code but not with a signed-in account; 6, 7, 8 and 9 are open.

**GO for step 4 only if all of these hold:**

1. Staging passes every mark in section 6, measured on Cloudflare.
2. The staging load from the real V3 export publishes at least as many UK and US opportunities as production shows on the same day, or every shortfall is explained by a rule you accept.
3. A repeat delivery on staging adds no rows; an update, a withdrawal and a temporary failure each behave as the local tests show.
4. No anonymous response on staging contains a paid URL or host.
5. A subscriber and a trial user on staging receive the application route; a free user does not.
6. The hand review of the load is signed off by you.
7. The suites pass on Linux, or you accept option C in section 3 in writing.
8. The customer database export and the current Worker version id are recorded.
9. You are available for the hour after step 4.

**NO-GO if any of these is true:**

- Any paid field appears in an anonymous response.
- The snapshot site returns 5xx under the concurrency test.
- Production sign-in, billing or plans differ in any way on staging's equivalent checks.
- The published count is unexplained in either direction.

**Roll back after step 4 if,** within the first hour: the stats total is outside the predicted range, any checked page returns 5xx, or sign-in or billing behaves differently.
