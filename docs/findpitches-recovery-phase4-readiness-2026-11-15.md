# FindPitches recovery, phase 4: closing the four readiness items (15 November 2026, evening)

Follows `findpitches-recovery-phase4-2026-11-15.md`. The cutover steps, commands and rollback are in `findpitches-recovery-cutover-checklist.md`.

Nothing in this document was deployed. No Cloudflare, Stripe, Pi or DNS write was made. Production was read three times: the customer Worker's current version and bindings (names and non-secret values only), and five public pages.

## 1. Summary

| Item | State | Waiting on |
|---|---|---|
| Catalogue quality review | Review file built: 360 published UK listings ranked, 56 conflicts, 493 held-back entries | Your decisions in the file |
| Linux validation | One script runs every suite in WSL. WSL is not installed on this PC | Your approval to install WSL and restart |
| Subscriber validation | Staging-only Stripe test-mode config and end-to-end script written, guarded and syntax-checked. Not run | Your approval and a Stripe **test** key |
| Import idempotency | Fixed, and proven on staging on 15 November (section 8): the second repeat wrote nothing | Nothing |

Three things the review turned up that you should know before deciding:

- **148 of the 360 UK opportunities come from two organisers.** One craft-market organiser accounts for 120 dated listings and one Christmas-market site for 28. The other 212 come from 184 sites.
- **166 UK listings rest on checks from July and August.** 50 of them pass the 120-day limit by 23 November and 166 by 15 December. They stay listed only if source checks are switched on at cutover (checklist step 5).
- **Some published UK listings are not routes to trade.** Examples: "Visit Cornwall", "Markets", "Food Festival", "The history and heritage of Renfrewshire's places", "Register your food business", "Temporary Events Notice". Priority A of the file holds 41 listings, all from the old PitchList catalogue; 28 of them have no trading word in the title or in either link. I have not judged each one: that is the review.

## 2. Catalogue quality review

**File:** `C:\Users\ChrisT\findpitches-private\review-2026-11-15\uk-listing-review.csv` (909 rows; it holds source URLs, so it stays out of the repository). It opens in Excel. Fill the `decision` column with `reject` or `approve`, or leave it blank to keep the listing as it is.

It was built from a local reproduction of the staging load, which matches staging row for row (8,692 stored, 1,700 published listings, 1,519 opportunities). The 22 test records from the delivery check are not in it.

### What is in the file

| Section | Rows | What to do |
|---|---|---|
| Published UK, priority A | 41 | Read each. Most should be rejected or have a reason to stay |
| Published UK, priority B | 127 | Skim. One weak signal each |
| Published UK, priority C | 192 | No flag raised. Spot-check |
| Conflict: a V3 record closed an old-catalogue listing | 29 (11 UK) | Decide whether the old catalogue or V3 was right |
| Conflict: two V3 records disagree | 27 (3 UK) | None is published. For information |
| Held back, never or not recently checked | 493 UK | Not published. Listed so you can see what checks may bring in |

### How priority is set

Each published listing is scored on plain signals:

| Flag | Count among the 360 | Weight |
|---|---|---|
| No trading word in the title or either link, on a listing not verified open in the last 30 days | 28 | High |
| Old year in the title | 1 | High |
| Source is a site's home page | 10 | Medium |
| News, history or "about" page | 1 | Medium |
| Check expires within 30 days | 139 | Medium |
| Very short title | 21 | Low |
| Standing route with a year in its title | 7 | Low |
| Council route not on a government site | 4 | Low |

A further 124 listings, mostly the dated craft markets, also have no trading word in their titles, but V3 verified each one open within the last two days, so they score nothing for it.

### The 360 published UK listings

| Measure | Count |
|---|---|
| From the old PitchList catalogue only | 201 |
| From V3 | 152 |
| Old-catalogue listings V3 took over, still published | 7 |
| Standing routes / recurring markets / dated events | 170 / 38 / 152 |
| State: apply any time / open now / enquire | 208 / 124 / 28 |
| Council routes | 106 (10 in priority A, 56 in B, 40 in C) |
| Checked within 30 days | 152 |
| Checked 60 to 120 days ago | 207 |

### Conflicts

- **V3 closed 29 old-catalogue listings** (11 UK). In 14 the V3 record has no application state at all, so the listing is held as "not open to traders". The UK ones are named in the private review file. In 14 of the others V3 holds a deadline or event date that has passed; one has gone unchecked too long.
- These 14 are probably still good routes: V3 simply never classified the page. They are **not** published, and I have not changed that. Marking one `approve` lets it publish once a source check confirms the page.
- **27 listings have two V3 records that disagree** (14 US, 7 NZ, 3 UK, 2 AU, 1 CA), for example one says open and the other closed. None is published under either reading.

### Nothing was published or withdrawn by this review

No listing changed state. Decisions take effect only when you return the file and approve `apply-review.mjs --apply`, first on staging. Listing ids are the same on staging and production, so the same file is applied again after the production load (checklist step 3d).

An `approve` never publishes an unchecked listing: the rule that a source must have been seen working still applies.

## 3. Linux validation

**State of this PC:** WSL is not installed. Virtualisation is on. 21 GB free on `C:`. The session is not elevated.

### Procedure

1. **Install** (you, in an Administrator PowerShell): `wsl --install -d Ubuntu-24.04`
   - Downloads about 1.5 GB and enables two Windows features.
   - **It needs a restart. I will not restart the PC; do it when it suits you.**
   - After the restart Ubuntu opens once and asks for a Linux username and password. These are local to WSL.
2. **Run** (in the Ubuntu window):
   `tr -d '\r' < /mnt/c/Users/ChrisT/PitchListUK/operations/findpitches-catalogue/linux-validation.sh | bash -s -- /mnt/c/Users/ChrisT/PitchListUK`
   - It asks for the Linux password once, to install Node 22, Python tooling, `jq` and `rsync` inside Ubuntu.
   - It copies the working tree, with uncommitted changes, to `~/fp-validate` and runs everything there. The Windows copy is not modified. Nothing is deployed and no FindPitches service is contacted.
   - About 15 to 25 minutes, mostly the V3 suite and the ten catalogue runs.
3. **Result:** `~/fp-validate-report.txt`, one line per suite run.

### What it settles

| Question left open on Windows | How the run answers it |
|---|---|
| The intermittent "three-hourly re-deliveries" failure (2 of about 15 runs) | Ten catalogue runs on Linux. Ten passes supports the Windows file-lock explanation; a failure prints the receipt's error |
| `source-key` test fails on `mode 600` | Runs on a Linux filesystem, where file modes are real |
| `alert-check` never ran (needs `jq`) | Runs |
| 9 Windows-only failures in the V3 suite | Should pass on Linux; any that remain are real |

### Pass mark

Every line `PASS`. If the catalogue suite fails even once in ten, the cutover waits until the cause is known.

### To remove WSL afterwards

`wsl --unregister Ubuntu-24.04`. Optional.

## 4. Subscriber validation in Stripe test mode

Not run. It needs your approval, because it deploys to the staging site Worker and creates Stripe test-mode objects, and it needs a test key only you can supply.

### Why it cannot touch live billing

- The site code already has a separate test-mode path. It refuses any key that does not start `sk_test_`, and rejects any Stripe object or webhook event marked live.
- The script refuses any address that is not the staging site on `workers.dev`, and any key that is not `sk_test_`. Both refusals were exercised.
- Stripe test mode and live mode are separate sets of objects. A test key cannot read or change a live product, price, subscription or customer.
- Sign-in uses the operator-only test route, which accepts only `@example.com` addresses. No real account or email is involved.
- Production is not in the path: the staging site has its own database and no binding to production.

### What you need

A Stripe **test** secret key: Stripe dashboard, switch to test mode (or a sandbox), Developers, API keys. It starts `sk_test_`. Do not paste it into this conversation; step 1 below reads it without showing it.

### Commands for approval

From the repository root, in PowerShell:

```powershell
$S = "C:\Users\ChrisT\findpitches-private\stripe-test"
$C = "operations/findpitches-catalogue/staging/wrangler.site.stripe-test.jsonc"
$env:SITE_URL = "https://findpitches-catalogue-staging-site.ctucker.workers.dev"
$env:STRIPE_TEST_KEY = Read-Host "Stripe TEST secret key" -MaskInput
$env:SITE_OPERATOR_TOKEN = ((Get-Content C:\Users\ChrisT\findpitches-private\staging-2026-11-15\staging-secrets.env) -match '^V3_PREVIEW_OPERATOR_TOKEN=') -replace '^[^=]+=', ''
```

| # | Command | Effect |
|---|---|---|
| 1 | `node operations/findpitches-catalogue/staging-subscription-check.mjs --setup --state $S` | Stripe **test mode**: creates one product, one price (£4.99 a month), one billing-portal configuration and one webhook endpoint pointing at the staging site. Writes their ids and the webhook secret to the private folder |
| 2 | `npx wrangler@4 deploy --config $C` | Redeploys the **staging site** Worker with `V3_STRIPE_MODE=test` and `V3_CHECKOUT_ENABLED=test`. Same database, same KV, same access gate |
| 3 | `$env:STRIPE_TEST_KEY \| npx wrangler@4 secret put STRIPE_SECRET_KEY --config $C` | Test key on the staging site Worker |
| 4 | `$j = Get-Content "$S\stripe-test-private.json" \| ConvertFrom-Json`, then `$j.price_id \| npx wrangler@4 secret put STRIPE_PRICE_ID --config $C`, `$j.portal_id \| npx wrangler@4 secret put STRIPE_PORTAL_CONFIGURATION_ID --config $C`, `Get-Content "$S\webhook-secret.txt" \| npx wrangler@4 secret put STRIPE_WEBHOOK_SECRET --config $C` | The three test-mode values |
| 5 | `node operations/findpitches-catalogue/staging-subscription-check.mjs --run --state $S --out "$S\subscription-report.json"` | The journey below. Creates two `@example.com` accounts in the staging site database and two test-mode Stripe customers, which it deletes at the end |
| 6 | Afterwards: `node … --teardown --state $S`, then `npx wrangler@4 deploy --config operations/findpitches-catalogue/staging/wrangler.site.jsonc` | Removes the test webhook endpoint, archives the test price and product, and returns the staging site to checkout disabled |

### What step 5 checks

| Stage | Check |
|---|---|
| Configuration | The site reports Stripe test mode and a £4.99 monthly GBP price |
| Free account | UK listings served; no source or application link in the list or on a listing page |
| Checkout | The site creates a Stripe Checkout page; asking twice gives the same page |
| Trial | A 7-day trial subscription is recognised as `trial`; list and listing page show the application link |
| Isolation | At the same moment the free account still sees nothing |
| Paid | Trial ended with the test card; recognised as `pro` |
| Cancellation | Cancelled at period end; access continues, marked as ending |
| Webhooks | A forged signature is refused; a signed event is accepted; a replay is recognised |
| Lapse | Subscription ended; tier returns to `free`; details are redacted again |
| Sign-out | Session ends |

### Limits of this test

- **The Checkout page itself is not driven.** The script creates the subscription through Stripe's API with the test card, as the existing preview journey does. To see the page, open the checkout link in a browser and pay with `4242 4242 4242 4242`. I can add that as a manual step.
- **Test-mode subscriptions unlock UK only; live ones are global.** That is how the test path is written. The live path is not exercised on staging and is unchanged by the cutover.
- **The billing-portal step may fail at setup** if Stripe requires fields I have not supplied. The script records that and carries on; every other check still runs.
- The script has been syntax-checked and its refusals tested. It has not run against Stripe, so expect one or two corrections on the first run.

## 5. Import idempotency

### What was wrong

A repeat of the historical load rewrote 118 rows and re-inserted 55, every time. I reproduced exactly those numbers locally from the staging inputs. Three causes:

| Cause | Listings | What happened on every repeat |
|---|---|---|
| The old catalogue and V3 both describe the page | 41 | The old-catalogue row wrote its version back, then the V3 row overwrote it again |
| Two V3 records describe one listing (same source record under two V3 ids, or two records for one page) | 18 | Each overwrote the other in turn |
| Events that ended more than 180 days ago | 55 | Inserted, deleted at the next snapshot, inserted again |

The published result was the same each time; the writes were waste, and the second cause made the stored content depend on arrival order.

### The fix (`platform/findpitches-catalogue/store.mjs`)

1. **An older source never rewrites a listing a newer source holds.** Order: old catalogue, then V3, then the live pipelines.
2. **V3 takes over an old-catalogue listing it matches,** the same way a live pipeline takes over an imported one. The earlier title and reference are kept in `imported_title` and `imported_from`. A deadline V3 does not carry is not erased.
3. **Of two records in one import for the same listing, the one with the later source check holds it;** without a check on either, the first one does.
4. **A record with no source check never rewrites what a checked record said.**
5. **A new record for an event that ended more than 180 days ago is not stored.** It is counted as `expired` in the receipt.

### Legitimate updates and provenance

- A listing's own record, matched by its reference, still updates it. Tested: the same V3 record arriving with a later check and a new deadline changes the listing.
- A live pipeline still takes over an imported listing on a confident title match, keeping the previous title. Tested, including the import being repeated afterwards.
- Every takeover is recorded: origin, previous origin and reference, previous title, and an `adopted` event.

### Measured, locally, on the real load (8,185 V3 entities plus the old catalogues)

| | Before | After |
|---|---|---|
| First load: stored / published listings / opportunities | 8,692 / 1,700 / 1,519 | 8,692 / 1,700 / 1,519 |
| Second, third and fourth load: rows inserted, changed or refreshed | 173 each time | **0 each time** |
| Listings whose publication status differs | | 0 |
| Listings whose stored content differs | | 27, all unpublished (the "two V3 records disagree" conflicts; now decided by rule 3, not by arrival order) |

- A new regression test loads overlapping records twice forwards and once in reverse order and requires that nothing is written.
- Catalogue suite: 41 of 41, three runs. Pi delivery runner: 8 of 8.
- The first load itself is about 55 inserts smaller.

### Not yet shown on Cloudflare

Staging still runs the old code. To prove the fix there I need your approval for:

| # | Command | Effect |
|---|---|---|
| 1 | `npx wrangler@4 deploy --config operations/findpitches-catalogue/staging/wrangler.catalogue.jsonc` | Redeploys the **staging** catalogue Worker with the fix. Same bindings, checks still off |
| 2 | `post-batches.mjs --dir …\staging-2026-11-15\load`, twice | About 190 `POST /import` requests to staging. The first pass settles the listings the old code left in arrival order (expect up to about 120 changes, once). **The second pass must report 0 inserted, changed and refreshed** |
| 3 | `POST /snapshot` and `GET /status` on staging | Confirms the published count is unchanged |

## 6. Other changes made for the cutover

| File | Purpose |
|---|---|
| `operations/findpitches-catalogue/production/wrangler.site.jsonc` | The live customer Worker's configuration as it runs today, plus the catalogue binding and `CATALOGUE_SOURCE=snapshot`. Used only for a version upload that keeps all existing variables |
| `operations/findpitches-catalogue/production/compare-versions.mjs` | Before traffic moves, proves the uploaded version differs from the live one by exactly those two additions. Tested against the live version's real settings, with a correct and a deliberately broken copy |
| `operations/findpitches-catalogue/apply-review.mjs` | Applies the review file's decisions. Reports only, unless `--apply` |
| `operations/findpitches-catalogue/wrangler.jsonc` | The production catalogue Worker now has a `workers.dev` address, so the cutover needs no DNS or route change |

Both production configurations were bundled locally with `--dry-run`. Nothing was uploaded.

**A point I had wrong in the earlier plan:** the existing V3 release tool cannot be used for step 4. It insists that checkout is disabled, and checkout is live. The checklist therefore uses a plain version upload with `--keep-vars`, the comparison check, then a 10% stage before 100%.

## 7. Still open

- The UK country page: accepted by Chris on 15 November as a staging baseline (119 to 165 ms median), not a launch blocker. Compare production against it after the cutover.
- Whether the 125 phase 3 UK council routes go in. They need the same hand review and are not in the load.
- Coverage copy for countries with no listings, and a real mobile check. Neither blocks the cutover.
- Step 7's exact timer list for the eight V3 Workers. I will read it at the time.
- The Pi: kit install, alert script on Linux, real feed timing.
- Nothing is committed. The repository is public, and the branch still carries a fixture with real application links, so it should not be pushed there as it stands.

## 8. Follow-up, 15 November, late evening (approved by Chris)

### Focused review: 52 listings

**File:** `C:\Users\ChrisT\findpitches-private\review-2026-11-15\uk-priority-review-52.csv`. One row per listing with the source link, the reason for concern, what the source page showed when read once on 15 November, my recommendation and an empty `your_decision` column. Nothing was approved or rejected.

| Group | Recommendation | Count |
|---|---|---|
| 41 published, weak | Reject | 17 |
| | Keep | 14 |
| | Check by hand | 10 |
| 11 where V3 overruled the old catalogue | Approve | 7 |
| | Leave closed or no action | 3 |
| | Check by hand | 1 |

- **Reject (17):** source pages that are gone, tourism and students' union home pages, visitor information, guidance on registering a food business, a policy consultation, a licence type and a software product.
- **Keep (14):** the page is live and is plainly about applying to trade; the flag was a weak title or an old check.
- **Check by hand (11):** the site did not answer, refused an automated visit, or the wording is ambiguous.
- **Approve (7):** the page is live and invites trader applications; V3 had simply never classified it. Approving publishes the listing at once, on the old catalogue's summer check plus this look.
- The page reads were one request per public page from this PC. No crawler, Worker or Pi was involved.

`apply-review.mjs` reads this file directly (`your_decision`: `reject` or `approve`; `keep`, `leave closed` and blank change nothing).

### UK country page

Recorded as a baseline, not a blocker: 119 to 165 ms median on staging, 15 November.

### Import fix proven on staging

Bindings were checked first, in the config and on the deployed version: the staging catalogue Worker is bound only to D1 `findpitches-catalogue-staging` and KV `findpitches-catalogue-staging`, with source checks off.

| Step | Result |
|---|---|
| Deploy to `findpitches-catalogue-staging` | Version `b9afaef6`. Same bindings and timer |
| First repeat of the 94-batch load (9,182 rows) | 0 inserted, 93 changed, 6 refreshed. This is the one-off settling of listings the old code had left in arrival order |
| **Second repeat** | **0 inserted, 0 changed, 0 refreshed** in all 94 batches |
| Stored listings, before and after | 8,703 and 8,703. No staging record was removed |
| Published listings and opportunities, before and after | 1,721 and 1,540, both unchanged. Snapshot size identical (1,075,388 bytes) |
| The 22 delivery-test records | Untouched: the repeated import did not take back listings the test pipeline had taken over |

**The only difference:** four unpublished US listings changed their reason for being held (two from "not open to traders" and two from "deadline passed", all four to "event ended"). They are among the listings where two V3 records disagree; the rule now picks one consistently. Nothing published changed.

Repeat runs are also quick: unchanged rows cost reads only.
