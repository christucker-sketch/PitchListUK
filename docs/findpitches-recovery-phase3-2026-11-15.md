# FindPitches recovery, phase 3: validation, UK discovery and the first Mycelium experiment (15 November 2026)

Branch `findpitches-recovery/pipeline-integration`. **Nothing is deployed and nothing is pushed.** The only change outside this PC is three empty Cloudflare staging resources (section 3). No production resource, Pi service, customer record, Stripe setting or DNS record was touched.

## Summary

- **Independent review:** no paid-field leak and no authentication hole. One defect that could stall the feed and several that could wrongly hide or keep listings. Ten of fifteen findings are fixed with regression tests; five minor ones are open and listed.
- **Linux testing: not done.** This PC has no WSL or Docker. The CI workflow is ready to run everything on Linux, but that needs the branch pushed, and the GitHub repository is public. That is your decision (section 6).
- **UK discovery: it works.** A route hunt over UK council sites, stopped part-way by the PC, found 125 standing trader routes that no existing pipeline lists. Loaded into a local catalogue they take UK listings from 380 to 505 and UK source sites from 218 to 308.
- **Mycelium link-following: it did not pay.** Experiment 1 missed its pass mark. From five known UK sites it ran out of links after 152 requests and found no opportunity on a site that was new.
- What worked is not the graph. It is recognising a standing route and starting from a list of bodies that must have one.

## 1. Independent review

A separate reviewer with no part in writing the code reviewed `44592b2a` and `0016a5f2`, read-only, and reproduced each finding with a script.

### Fixed in this phase (each has a regression test)

| # | Finding | Effect before the fix |
|---|---|---|
| 1 | A listing keeps its id when its page changes, so a later record on the old page could collide on the id | The request failed, the Pi runner retried that batch for ever, and nothing behind it arrived |
| 2 | A record the producer moved to `held` was withdrawn for one cycle, then republished | A suspended lane or geography conflict came back after 3 hours |
| 2b | A later version of a record that the catalogue refused left the old listing up | Stale listing stayed published |
| 3 | When the producer re-identified a page, the retired id could close the listing the live id kept open | Listing hidden for up to 45 days |
| 4 | A deadline removed by the owning record was kept | Listing hidden as "deadline passed" |
| 5 | A withdrawal older than our own last check of the page was ignored | Withdrawn listing stayed published |
| 6 | Up to 1,000 database queries in one request or one scheduled run | Imports of 250 rows, and a day when hundreds of listings lapse, could exceed D1's limit of 1,000 queries per invocation |
| 8 | One record with an oddly typed field failed the whole request | Same stall as finding 1, mainly a risk for a second pipeline |
| 9 | Two timeouts followed by one 404 counted as "gone twice" | Listing withdrawn on a single 404 |
| 11 | `fpd-catalogue-go-live` exited silently on a failed check and left the new target in the config | A service enabled earlier could start against an unverified target |
| 13 | A refusal was not cleared when the record was later accepted by matching a listing | Stale entry in `/status` |

For finding 6: requests are now capped at 100 records, the migration writes batches of 100, status changes are written in batches, and a failure while checking sources can no longer cost that run's snapshot.

### Open

| # | Finding | Why it is open |
|---|---|---|
| 7 | Two producer records with different titles on a page that was first imported from PitchList overwrite each other each delivery | Needs a rule for what a non-owner may change. One of the two opportunities is not listed meanwhile |
| 10 | An operator approval of a listing whose state is unknown shows as published but the site does not display it | Small; affects manual review only |
| 12 | Deadlines lapse at midnight UTC, which is 16:00 Pacific on deadline day | Needs a day's grace west of UTC |
| 14 | The source check follows redirects without re-validating each hop | Not exploitable on Workers; matters only when the same check runs from a PC |
| 15 | The first recovery document's check volume (about 300 a day) is high; the per-site cap gives about 150 | Documentation |

### Corrections to the phase 2 report

- "The planned feed does not carry held records" was wrong for records that had been current. They arrive, and are now withdrawn correctly.
- The contract said 250 records per request. It is now 100.

### Not verified by the reviewer

Anything on Cloudflare (limits in force, account plan, latency), anything on the Pi or Linux, and how often the live feed produces the cases in findings 1 to 5.

## 2. Tests

| Suite | Where run | Result |
|---|---|---|
| Catalogue and pipeline (`tests/findpitches-catalogue`) | Windows, Node 22 | 35 pass (2 new regression tests) |
| Pi delivery runner | Windows | 8 pass |
| Mycelium (offline) | Windows, Python 3.13 | 6 pass |
| Producer engine | Windows, 14 November | 197 pass, 1 skipped; code unchanged since |
| Pi kit shell tests (`alert-check`, `source-key`) | **Not run** | Need Linux and `jq` |
| Everything on Linux | **Not run** | See section 6 |

`.github/workflows/findpitches-catalogue-ci.yml` now has three Linux jobs: the Node suites and migration dry run; the producer and Mycelium Python suites; and the Pi kit (syntax, checksums, all three shell tests). It runs on a push to `findpitches-recovery/**` or by hand.

## 3. Staging readiness

Created on 15 November, all empty, all separate from production:

| Resource | Name | Id |
|---|---|---|
| D1 database | `findpitches-catalogue-staging` | `5fc6707a-9cc2-41db-a72a-300ba85e76f2` |
| D1 database | `findpitches-catalogue-staging-site` | `5197ce4f-d575-40c0-901a-0c28d651ef31` |
| KV namespace | `findpitches-catalogue-staging` | `38c425b4e661440c9f2b86f17a1d178f` |

The ids are in `operations/findpitches-catalogue/staging/*.jsonc`. No schema has been applied, no Worker is deployed and no secret is set. To remove them: delete the two databases and the namespace in the Cloudflare dashboard.

Still to do, each needing your go-ahead, with commands in the phase 2 report (skip the three "create" commands there):

1. Confirm the account is on Workers Paid. One 25-record delivery needs about 100 database queries; the Free plan allows 50 per request.
2. Apply the migrations and deploy the two staging Workers; set their secrets.
3. Initial import, then the Pi's second delivery.

## 4. UK discovery

### Why it stopped

- **The old PitchList method** finds new sites with paid search (Serper) and then polls an approved list of first-party routes. It is where the 218 UK sites came from. Paid acquisition is disabled, so it cannot find new sites today.
- **The producer's council lane** seeded 336 UK councils once, fetched 1,685 of their pages and produced 8 usable records. Two causes:
  - Its link rules look for "trader", "stall" and "pitch". A council's "Street trading licence" link matches none of them, so the page is rarely reached.
  - Its classifier is built for dated events. An undated "apply for a market pitch" page is held back as uncertain for having no current date. In the 5 October data, 17 of 68 UK council pages with "market" or "street-trad" in the address were held that way and 43 rejected.
- The producer's held "route candidates" are not a hidden reserve: about 10 UK records.

### What was built

One small rule set, `pipelines/mycelium/myc/routes.py`, that answers "is this page, today, a way to apply to trade?": the heading must be about trading, the page must say how to act and give a link, form or address, and it must not be news, minutes, a consultation or closed. It runs inside the Mycelium pipeline (section 5) in a route-hunt mode: for each seed site, read the home page and sitemap and open only pages that look like a trader route.

Seed list: `pipelines/mycelium/seeds/uk-councils.txt`, 328 UK local authority home pages.

### Result of the first run (live, 15 November)

The run was stopped by the PC for low memory after about 1,640 of roughly 2,600 queued pages. I did not restart it. It is resumable.

| | Count |
|---|---|
| Council sites reached | 250 of 328 |
| Pages fetched | 1,366 (79 blocked by robots.txt, 196 failed: 403, 404, timeouts) |
| Pages recognised as a standing route | 246, on 128 sites |
| After keeping one per site and kind, and removing known false positives | 125 new records |
| Of those, on sites no existing pipeline lists | 90, on 83 sites |
| Of those, new pages on sites already known | 35 |
| Street trading / market / dated event | 96 / 26 / 3 |

Loaded into a local copy of the recovery catalogue through the real ingest route:

| | Before | After |
|---|---|---|
| UK listings published | 380 | 505 |
| UK source sites | 218 | 308 |
| Council routes from this run | | 124 |
| Refused or merged | | 0 |
| Sent a second time | | 0 new, 0 changed |

"Known" means listed by the recovery catalogue's load or by the producer's export as rebuilt from its 5 October data. I could not compare against the Pi's current export.

### Quality

- I read 28 of the records by title and address. About three quarters were clearly a route (for example "Apply for a market pitch", Canterbury; "Street trading consents", Slough). About one in ten was wrong (a news item, a public notice, "Sports pitch bookings"). The rest were real routes with weak titles (a fees page, a breadcrumb as heading).
- The export now drops those wrong patterns and names generic titles with the council ("Street trading - Barnsley Council"). **It has not been audited page by page.** A hand review of the first load is still needed before customers see it.
- These are application pages for consents and pitches, not vacancies. They are the same kind of record as the 108 council routes already in the old catalogue.

### To resume

```bash
cd pipelines/mycelium
MYC_DB=<private folder>/uk-councils.sqlite python -m myc run --max-requests 1500 --max-hops 1 --site-budget 8
MYC_DB=<private folder>/uk-councils.sqlite python -m myc export --out uk-councils-export.jsonl --new-only
```

Next seed lists, in order of likely yield: town and parish councils (many run the local market), market operators named on council pages, Business Improvement Districts.

## 5. Mycelium experiment 1

### What exists

`pipelines/mycelium/`, about 700 lines of Python. It imports the producer's fetcher (robots.txt, 2 seconds between requests to a site), parser, URL helpers and event classifier. It has its own SQLite file and never opens the producer's database, export or services.

- **Graph:** every site-to-site link it sees is stored with its relation (`trader_route`, `topical`, `mentions`, `redirects_to`) and the page and anchor that said so. Each opportunity records the chain of sites that led to it.
- **Novelty:** each site and page is marked known or new against a baseline of what existing pipelines list.
- **Resumable:** the frontier is in the database. Stopping and restarting fetches nothing twice (tested, and observed in the run below).
- **Export:** records in the catalogue's ingest format, accepted by the real route under the `mycelium` name.

### The experiment

Set in advance (14 November): five UK seeds of different kinds, two hops, 300 requests, 20 pages per site, robots obeyed. Pass mark: at least 10 trader-relevant sites not in the baseline and at least 5 usable opportunities from them.

| | Result | Pass mark |
|---|---|---|
| Requests used | 152 (ran out of links) | 300 allowed |
| Stop at 150 and resume | Finished the remaining 2; 0 pages fetched twice | |
| Sites seen / fetched | 11 / 8 | |
| Links recorded | 99 (70 off-topic, 26 topical, 2 trader routes, 1 redirect) | |
| Trader-relevant sites not in the baseline | 1 | 10 |
| Opportunities on sites not in the baseline | 0 | 5 |
| Opportunities found in total | 6, of which 4 were pages not already listed | |

**Failed.** The cause is the one predicted in the earlier assessment: a trader application page links to forms and to its own site, not to other organisers. The council run says the same at larger scale: one hop out from 250 councils reached 97 other sites, of which 4 were relevant.

Two defects found and fixed during the run: Welsh councils were grouped as one site (`gov.wales`), and several pages of one council guide were counted as separate routes.

### What this means for Mycelium

- Following links outward from organiser pages is not a source of new UK sites. I would not spend more on it.
- The parts worth keeping are the standing-route rule, the novelty baseline and the resumable store. Fed with lists of bodies that must have a route, they produced more new UK sources in one partial run than the producer delivered in three weeks.
- It remains an experiment: no schedule, no alerting, nothing on the Pi.

## 6. Decisions that need you

1. **Linux testing.** Either approve pushing `findpitches-recovery/pipeline-integration` so the CI workflow runs, or install WSL on this PC. Note that the GitHub repository answers to anyone without signing in, so it is public. It already holds earlier branches, including fixtures that contain source and application URLs, which are the product's paid fields. You may want to make it private regardless.
2. **Restart the council run** to finish the remaining pages, and say whether to extend it to town and parish councils.
3. **Where the new UK routes go.** They can be loaded into the staging catalogue once it is deployed, as the `mycelium` pipeline. They need the hand review first.
4. **Staging deployment** (section 3), including the plan check.
5. **Finding 7** needs a product rule: when the producer and the old catalogue describe the same page differently, whose title wins.

The run data (two databases, exports with URLs, reports) is outside the repository at `C:\Users\ChrisT\findpitches-private\mycelium-2026-11-15\`. The reports in `pipelines/mycelium/reports/` hold counts only.
