# FindPitches production cutover: checklist, commands and rollback

Prepared 15 November 2026, reviewed and corrected 16 November (see "Corrections of 16 November" at the end). The full handover is `docs/FINDPITCHES-RECOVERY-HANDOVER.md`. **Nothing here has been run and nothing here is approved.** Every numbered step that writes to Cloudflare, the Pi or Stripe needs your explicit go-ahead at the time.

**16November13:44UTC update:** isolated customer-staging Stripe validation is complete/GO, including the approved renewal fix and actual hosted journeys; [evidence and cleanup](findpitches-recovery-stripe-audit-2026-11-16.md). This does not execute or approve any numbered production/Pi step below. [Fable handover assessment](findpitches-recovery-fable-assessment-2026-11-16.md) identifies the remaining launch gates; no Fable-only blocker is established.

Target: step 4 (the cutover) on **Thursday 19 November**, V3 writers stopped by **Sunday 22 November**, one day inside the 23 November capacity deadline.

All commands run in PowerShell from the repository root, `C:\Users\ChrisT\PitchListUK`, on the cutover branch. Private files go in `C:\Users\ChrisT\findpitches-private\cutover\`; none of them is committed.

```powershell
$P = "C:\Users\ChrisT\findpitches-private\cutover"; New-Item -ItemType Directory -Force $P | Out-Null
$SITE = "findpitches-v3-customer-production"
$LIVE = "a3803f31-fe3b-4482-816d-72bd05bd9987"   # the live customer-site version on 15 November; confirm in step 0
```

## Timetable

| Day | What | Who | Customer-visible |
|---|---|---|---|
| Mon 16 Nov | Linux validation (WSL). Review file decisions. Approve the staging proofs | You, with me | No |
| Tue 17 Nov | Staging: redeploy with the import fix, repeat-load proof, subscriber test, apply review decisions | Me, on approval | No |
| Wed 18 Nov | Steps 0 to 3: production catalogue created, loaded, reviewed | Me, on approval | No |
| Thu 19 Nov | **Step 4: cutover.** Step 5: source checks on | Me, with you present | **Yes** |
| Fri 20 Nov | Step 6: Pi delivers to the catalogue | You (Pi access), with me | No |
| Sat 21 to Sun 22 Nov | Step 7: stop V3's writers once step 6 has held for a day | Me, on approval | No |
| Mon 23 Nov | Spare day. Capacity deadline | | |

If step 4 has not happened by **Saturday 21 November**, decide that day between a weekend cutover and the archive fallback in the phase 4 report, section 8.

## GO conditions for step 4

| # | Condition | State on 15 November |
|---|---|---|
| 1 | Staging passes the performance, redaction and SEO marks | Met. The UK country page (119 to 165 ms) was accepted on 15 November as a baseline, not a blocker |
| 2 | Staging publishes at least what production shows | Met: UK 360 against 123, US 1,136 against 1,118 |
| 3 | A repeat of the historical load writes nothing | Met on staging, 15 November: second repeat 0 inserted, 0 changed, 0 refreshed |
| 4 | No paid URL or host in any anonymous response | Met on staging |
| 5 | Trial and paid subscribers get the application route; free accounts do not | Met in isolated GB/Stripe TEST staging on16November: hosted trial/paid renewal, portal, actual deliveries, redaction and cleanup. [Scope and production-path limits](findpitches-recovery-stripe-audit-2026-11-16.md) |
| 6 | Hand review signed off by you | Review file ready. Your decisions pending |
| 7 | Suites pass on Linux | Met on16November: Chris's WSL Ubuntu24.04 run, including420/420 catalogue checks and596/596 V3. [Evidence and permanent setup correction](findpitches-recovery-linux-acceptance-2026-11-16.md). Do not repeat completed validation. |
| 8 | Customer database backup and the live version id recorded | Step 0 |
| 9 | You are available for the hour after step 4 | To arrange |

NO-GO, whatever else holds: a paid field in an anonymous response; 5xx from the snapshot site under the concurrency test; sign-in, billing or plans behaving differently; an unexplained published count.

## Step 0. Record the starting point (read-only on production)

```powershell
npx wrangler@4 whoami
npx wrangler@4 deployments status --name $SITE
npx wrangler@4 versions view $LIVE --name $SITE --json | Out-File -Encoding utf8 "$P\live-version.json"
npx wrangler@4 d1 time-travel info findpitches-v3-customer-production | Tee-Object "$P\customer-db-bookmark.txt"
npx wrangler@4 d1 export findpitches-v3-customer-production --remote --output "$P\customer-db-before-cutover.sql"
Invoke-RestMethod https://findpitches.com/api/v3/stats | ConvertTo-Json -Depth 5 | Tee-Object "$P\stats-before.json"
Invoke-RestMethod https://findpitches.com/api/v3/billing/plans | ConvertTo-Json -Depth 6 | Out-File "$P\plans-before.json"
```

- **Effect:** none on what customers see. The export reads the 10.5 MB customer database; D1 can hold other queries for the few seconds it takes, so run it at a quiet time.
- **Check:** the deployment shows one version at 100% and it equals `$LIVE`. If it does not, stop: someone has deployed since 15 November, and `$LIVE` and `production/wrangler.site.jsonc` must be re-derived from the new version first.
- `d1 export` blocks other queries on the customer database while it runs (a few seconds at this size: sign-in and account pages wait). The Time Travel bookmark on the line before it does not block and is enough on its own; skip the export if the hour is busy.
- The cutover does not touch accounts, sessions, subscriptions, saved opportunities or alerts. It does write to two bookkeeping tables of the customer database (`preview_inventory_state`, `preview_inventory_changes`): see step 4.

## Step 1. Create the production catalogue's storage

```powershell
npx wrangler@4 d1 create findpitches-catalogue
npx wrangler@4 kv namespace create findpitches-catalogue
```

Put the two ids it prints into:

- `operations/findpitches-catalogue/wrangler.jsonc` (`database_id` and the KV `id`);
- `operations/findpitches-catalogue/production/wrangler.site.jsonc` (the KV `id` only).

```powershell
$KV = "<the new KV namespace id>"
npx wrangler@4 d1 migrations apply findpitches-catalogue --remote --config operations/findpitches-catalogue/wrangler.jsonc
```

- **Effect:** one new empty database with four tables, one new empty namespace. Nothing reads them yet.
- **Check:** `npx wrangler@4 d1 execute findpitches-catalogue --remote --command "SELECT COUNT(*) AS n FROM listings"` returns 0.
- **Rollback:** `npx wrangler@4 d1 delete findpitches-catalogue` and `npx wrangler@4 kv namespace delete --namespace-id $KV`.

## Step 2. Deploy the catalogue Worker, source checks off

```powershell
# Two new random tokens, written to a private file and piped in. Never printed.
node -e "const c=require('crypto'),f=process.argv[1];require('fs').writeFileSync(f,['CATALOGUE_INGEST_TOKEN','CATALOGUE_OPERATOR_TOKEN'].map(n=>n+'='+c.randomBytes(32).toString('base64url')).join('\n')+'\n')" "$P\catalogue-secrets.env"
$secret = { param($name) ((Get-Content "$P\catalogue-secrets.env") -match "^$name=") -replace '^[^=]+=', '' }

npx wrangler@4 deploy --config operations/findpitches-catalogue/wrangler.jsonc
& $secret CATALOGUE_INGEST_TOKEN   | npx wrangler@4 secret put CATALOGUE_INGEST_TOKEN   --config operations/findpitches-catalogue/wrangler.jsonc
& $secret CATALOGUE_OPERATOR_TOKEN | npx wrangler@4 secret put CATALOGUE_OPERATOR_TOKEN --config operations/findpitches-catalogue/wrangler.jsonc

$env:CATALOGUE_URL = "https://findpitches-catalogue.ctucker.workers.dev"
$env:CATALOGUE_OPERATOR_TOKEN = & $secret CATALOGUE_OPERATOR_TOKEN
$auth = @{ authorization = "Bearer $env:CATALOGUE_OPERATOR_TOKEN" }
```

- **Effect:** a new Worker `findpitches-catalogue` on its `workers.dev` address with a 30-minute timer. No DNS or route change. With `CATALOGUE_CHECKS_ENABLED=false` the timer only rebuilds the snapshot; it fetches no source page. Its only bindings are the two resources from step 1.
- **Check:** `Invoke-RestMethod $env:CATALOGUE_URL/health` answers `ok`; `Invoke-WebRequest $env:CATALOGUE_URL/status -SkipHttpErrorCheck` answers 401; `Invoke-RestMethod $env:CATALOGUE_URL/status -Headers $auth` answers with empty counts.
- **Rollback:** `npx wrangler@4 delete --config operations/findpitches-catalogue/wrangler.jsonc`.

## Step 3. Load, review, snapshot

```powershell
# 3a. Fresh read-only export from V3. About 17 SELECT pages of 500 rows, 20 seconds apart, about 2,000 rows read per page.
node operations/findpitches-catalogue/v3-export.mjs --out "$P\v3-pages"

# 3b. Build the load locally and read the dry-run report before sending anything.
node operations/findpitches-catalogue/migrate.mjs --out "$P\load" --no-fixture --v3 (Get-ChildItem "$P\v3-pages\*.json").FullName
Get-Content "$P\load\dry-run-report.json" | ConvertFrom-Json | Select-Object batches, expected_published

# 3c. Post it. About 94 requests, about 16 minutes.
node operations/findpitches-catalogue/post-batches.mjs --dir "$P\load" | Tee-Object "$P\load-post.log"

# 3d. Apply your review decisions (report first, then apply), then build the snapshot.
node operations/findpitches-catalogue/apply-review.mjs --file "<your reviewed file>.csv"
node operations/findpitches-catalogue/apply-review.mjs --file "<your reviewed file>.csv" --apply --out "$P\review-applied.json"
Invoke-RestMethod -Method Post "$env:CATALOGUE_URL/snapshot" -Headers $auth | Tee-Object "$P\snapshot-first.json"

# 3e. Prove the repeat: post the same load again. Every batch must report no inserted, changed or refreshed rows.
node operations/findpitches-catalogue/post-batches.mjs --dir "$P\load" | Tee-Object "$P\load-repost.log"
Select-String -Path "$P\load-repost.log" -Pattern '"(inserted|changed|refreshed)"'    # must print nothing
```

- **Effect on production V3:** 3a only reads. Nothing else touches V3.
- **Check:** the snapshot count equals `expected_published` minus the listings you rejected; UK and US counts are at or above the same day's production figures; `/status` shows the refusals with reasons; 3e prints nothing.
- **Rollback:** `npx wrangler@4 d1 execute findpitches-catalogue --remote --command "DELETE FROM listings; DELETE FROM listing_events; DELETE FROM ingest_rejections; DELETE FROM catalogue_meta"` and load again.

Steps 1 to 3 can run a day ahead. If more than a day passes before step 4, repeat 3a to 3c with a fresh export: the repeat is now safe and brings in what V3 learned meanwhile.

## Step 4. The cutover

This is the only customer-facing step. It uploads a new version of the live customer Worker, proves its settings before any traffic moves, then moves traffic in two stages.

**What the new version changes. Read this before approving.**

1. **Settings:** one binding (`CATALOGUE_KV`) and one variable (`CATALOGUE_SOURCE=snapshot`). `compare-versions.mjs` proves this in 4b.
2. **Code:** the version is built from this branch, so it also carries every change to the customer site made since the live version was deployed on 16 October. That is the SEO launch work of 13 November (commit `eba33da9`), which has never run in production: server-rendered page content, Open Graph tags, a sitemap limited to live markets, `robots.txt` allowing the public read endpoints, and permanent redirects from `/opportunity.html?id=` and `/seo.html?path=` to the canonical addresses. List the files with `git diff --stat dae1b6f0 HEAD -- platform/findpitches-v3/customer-*.mjs web/findpitches-v3-web` (11 files, 181 lines added). `compare-versions.mjs` compares settings, not code. The evidence for the code is the test suites (`tests/findpitches-catalogue/customer-site.test.mjs` runs the site in production mode on the snapshot) and the staging site, which runs this same code in preview mode. The production-only branches (redirects, `robots.txt`, `index,follow`) are covered by tests only.
3. **Customer database:** once the new version has most of the traffic, the site's existing 5-minute timer records the changed inventory in `preview_inventory_state` and `preview_inventory_changes`: about 2,800 rows changed, at most 100 listings per run, so it settles in two to three hours. Signed-in customers see these in the changes feed (`/api/v3/opportunities/changes`). No email is sent from it. A rollback writes the reverse changes in the same way.

Shipping the settings change without item 2 would need a branch holding only the catalogue read path on top of the exact code of 16 October. That has not been built, because the exact commit behind the live version is not recorded.

```powershell
# 4a. Upload. No traffic moves. Routes, the 5-minute timer, secrets and every existing variable are kept.
# The KV id in production/wrangler.site.jsonc must be the real one from step 1, not the placeholder.
npx wrangler@4 versions upload --keep-vars --config operations/findpitches-catalogue/production/wrangler.site.jsonc --message "Read the catalogue snapshot" | Tee-Object "$P\upload.log"
$NEW = (Select-String -Path "$P\upload.log" -Pattern 'Worker Version ID:\s*([a-f0-9-]{36})').Matches[0].Groups[1].Value

# 4b. Prove the difference is exactly CATALOGUE_KV plus CATALOGUE_SOURCE. Stop if this does not print OK.
npx wrangler@4 versions view $NEW --name $SITE --json | Out-File -Encoding utf8 "$P\new-version.json"
node operations/findpitches-catalogue/production/compare-versions.mjs "$P\live-version.json" "$P\new-version.json" $KV

# 4c. One request in ten, for 15 minutes.
npx wrangler@4 versions deploy "$LIVE@90%" "$NEW@10%" --name $SITE --message "Catalogue snapshot: 10%" --yes

# 4d. Everyone.
npx wrangler@4 versions deploy "$NEW@100%" --name $SITE --message "Catalogue snapshot: 100%" --yes
```

**During 4c**, watch `npx wrangler@4 tail $SITE --status error` for 15 minutes. Go to 4d only if no 5xx appears that was not there before.

- If 4b fails only with "runtime settings differ", it prints both values. The live version was uploaded by the V3 release tool and this one by wrangler, so the same assets handling can be described differently. Compare the two printed values by eye: `compatibility_date` 2026-10-01, `cpu_ms` 30000, `html_handling` none, `not_found_handling` none and worker-first routing must all match. Anything else: do not deploy.
- During the split a visitor can get a page from one version and its scripts from the other. The script changes since 16 October are small, but keep 4c to 15 minutes and do not leave the split in place.
- The 5-minute timer is expected to run on the version with the larger share, so the customer database bookkeeping in item 3 above starts at 4d, not at 4c. This is my reading of Cloudflare's gradual deployment rules, not something tested here.
- These commands are run from the repository root, which holds `wrangler.toml` for a different project (`pitchlistuk`). `--name $SITE` overrides it; never drop `--name` from a `versions` or `tail` command.

**Checks straight after 4d** (all read-only):

```powershell
Invoke-RestMethod https://findpitches.com/api/v3/stats | ConvertTo-Json -Depth 5 | Tee-Object "$P\stats-after.json"
foreach ($u in "/", "/uk/", "/sitemap.xml", "/robots.txt", "/pricing.html", "/api/v3/billing/plans", "/api/v3/opportunities?market=GB&page_size=5") {
  $r = Invoke-WebRequest "https://findpitches.com$u" -SkipHttpErrorCheck; "{0}  {1}  {2} bytes" -f $r.StatusCode, $u, $r.Content.Length }
# No paid field for an anonymous visitor: this must print nothing.
(Invoke-WebRequest "https://findpitches.com/api/v3/opportunities?market=GB&page_size=50").Content | Select-String -Pattern '"(source_url|application_url)":"http'
Compare-Object (Get-Content "$P\plans-before.json") (Invoke-RestMethod https://findpitches.com/api/v3/billing/plans | ConvertTo-Json -Depth 6).Split("`n")   # must print nothing
```

| Check | Pass |
|---|---|
| Stats total | Within 5% of the step 3 snapshot count. UK above 300 |
| The seven addresses | All 200 |
| Paid fields | Nothing printed |
| Plans | Identical to before: £4.99 a month, 7-day trial, checkout enabled |
| Sign in with your own account; open a listing | Works; application link shown to a subscriber |
| One listing address that Google already has | 200, or a redirect to the same listing |
| `/sitemap.xml` | Lists listing pages; no staging address |
| `/robots.txt` | Still disallows `/api/`, now with `Allow:` lines for the public read endpoints, and names the sitemap |
| `https://findpitches.com/opportunity.html?id=<a listed id>` | 301 to the listing's canonical address |
| View source of `/uk/` | Listing titles are present in the HTML; `index,follow` |

### Rollback for step 4

Use it if, within the first hour: any checked address returns 5xx; the stats total is outside the range; sign-in, plans or billing differ; or a paid field appears.

```powershell
npx wrangler@4 versions deploy "$LIVE@100%" --name $SITE --message "Rollback to V3 read path" --yes
```

- Takes effect in seconds. It restores the exact code, bindings and variables of 16 October.
- V3 is still running and still holds current proofs, so the old read path serves as it did before.
- Nothing needs undoing by hand in the customer database. Accounts, sessions, subscriptions and saved opportunities are untouched in either direction. The inventory bookkeeping rows written after 4d are rewritten by the old version's timer over the following hours.
- The rollback also takes back the SEO code of item 2, because a version carries its code, assets and settings together.
- The catalogue Worker and its data can stay in place while the cause is found.
- This rollback stays available until step 7. After step 7 V3's proofs expire within a day, and going back also means restoring V3's timers first.

## Step 5. Turn source checks on

In `operations/findpitches-catalogue/wrangler.jsonc` set `"CATALOGUE_CHECKS_ENABLED": "true"`, then:

```powershell
npx wrangler@4 deploy --config operations/findpitches-catalogue/wrangler.jsonc
```

- **Why the same day:** 50 UK listings pass their 120-day check limit by 23 November and 166 by 15 December. They were last checked in July and August by the old catalogue. Without checks they drop out by rule.
- **Effect:** every 30 minutes the Worker fetches up to 20 due source pages, at most two per site, public pages only, one request each: up to 960 a day while the backlog from the load clears (most listings are due at once after a load), about 150 a day afterwards. Published listings whose last sighting is oldest are checked first. One failure never withdraws a listing.
- **Check after a day:** `/status` shows checks recorded; no listing withdrawn as `source_gone` after a single failure.
- **Rollback:** set it back to `false` and deploy.

## Step 6. Pi delivers to the catalogue

On the Pi, after the kit from this branch is installed (`deploy/pi/build-kit.sh`, then `sudo bash ./install.sh`):

```bash
sudo fpd-set-catalogue-token          # paste CATALOGUE_INGEST_TOKEN from catalogue-secrets.env
sudo fpd-catalogue-go-live https://findpitches-catalogue.ctucker.workers.dev
sudo fpd-catalogue-go-live status
```

- **Effect:** a second delivery service beside the V3 delivery. The V3 delivery is not changed, read or restarted.
- **Check:** two verification cycles pass; `Invoke-RestMethod $env:CATALOGUE_URL/health` shows a `producer` delivery time; `/status` shows arrivals under `producer`.
- **Rollback:** `sudo fpd-catalogue-go-live stop`.
- Not yet proven: the alert script on Linux (part of the WSL run), and the real feed's size and timing. Keep the gap between step 4 and step 6 under two days.

## Step 7. Stop V3's writers

Condition: two days on the snapshot with no rollback, and step 6 delivering. This is what stops the database growing, and it ends the quick rollback of step 4, so it has its own approval.

1. For each of the eight Workers `findpitches-v3-ingest-shadow`, `-acquisition-shadow`, `-watch-shadow`, `-enrichment-shadow`, `-eligibility-shadow`, `-readiness-shadow`, `-reconcile-shadow` and `-api-shadow`: record the timer expressions shown under Settings, Trigger Events in the Cloudflare dashboard into `$P\v3-timers.txt`, then delete them there.
2. On the Pi: `sudo systemctl disable --now fpd-v3-delivery`.

- I have not scripted item 1. These Workers were deployed by the V3 tooling, not from wrangler files, and I will read their current timers and give you the exact list at the time rather than guess it now.
- **Check:** `findpitches-v3-shadow` size flat for 48 hours.
- **Rollback:** re-create the recorded timers; `sudo systemctl enable --now fpd-v3-delivery`.

## Step 8. Search Console

Submit `https://findpitches.com/sitemap.xml`. Check it is fetched without errors. No rollback needed.

## Monitoring after the cutover

| Check | Pass | How often |
|---|---|---|
| Catalogue `/health` | `snapshot_built_at` under 2 hours old; `producer` delivery under 6 hours old after step 6 | Continuously, by one external check that emails on failure |
| `https://findpitches.com/api/v3/stats` | Total moves by less than 10% a day unless explained | Daily for two weeks |
| Customer database `service_unavailable` events | Below the pre-cutover daily count (164 to 366) | Daily for a week |
| Catalogue `/status` | Arrivals by lane and country; refusals with reasons; checks recorded | Daily for a week, then weekly |
| `findpitches-v3-shadow` size | Flat after step 7 | Daily until flat |

## What is not changed by any step

DNS records, Worker routes, the Pages project, Stripe products, prices, subscriptions and webhooks, the customer database's contents, email settings, session secrets, and the V3 database (until you decide to delete it, at least four weeks after step 7).

## Corrections of 16 November

Found by reading the procedure against the code and the live version's settings. No step was run.

| What the checklist said | What is true | Changed |
|---|---|---|
| The new customer-site version differs from the live one by one binding and one variable | True of settings only. It also ships the customer-site code changes since 16 October (the SEO launch work) | Step 4 now says so, and adds three checks for that code |
| The cutover does not write to the customer database | The site's 5-minute timer rewrites the inventory bookkeeping tables after the switch. Accounts and billing are untouched | Steps 0 and 4 and the rollback notes |
| Source checks: "about 150 a day" | Up to 960 a day until the load's backlog clears. The order was arbitrary; it is now oldest sighting first among published listings (`store.mjs`, `dueListings`) | Step 5 |
| `linux-validation.sh` runs the suites | It passed directories to `node --test`, which Node 22 rejects, so the catalogue and V3 lines would have reported FAIL | Script fixed |
| A failed runtime comparison in 4b | Printed no detail | `compare-versions.mjs` now prints both values, with a note in step 4 on how to judge them |
