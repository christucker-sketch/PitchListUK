# FindPitches recovery: engineering handover

Written 16 November 2026 by Claude (Fable), whose access ends today. It is for the next agent (Codex or another Claude model) and for Chris. It assumes no memory of earlier sessions.

**Codex continuation,16November13:44UTC:** [isolated Stripe staging validation completed/GO](findpitches-recovery-stripe-audit-2026-11-16.md), with approved renewal correction, actual hosted journeys, final disabled staging and verified credential deletion. Historical "not run" Stripe statements below are superseded by that evidence. Linux validation, owner listing review and separately approved production/Pi steps remain open. [Fable-needed/Codex-can-handle assessment](findpitches-recovery-fable-assessment-2026-11-16.md): no demonstrated Fable-only launch blocker. Original handover history is retained.

**State in one paragraph.** The recovered catalogue (one D1 table, one KV snapshot, one Worker) runs on isolated Cloudflare staging and is proven there. Nothing has been deployed to production and the production cutover is **not approved**. Three checks are still owed before it can be: the Linux test run, the Stripe test-mode run on staging, and Chris's decisions on 52 listings. The target is a cutover on **Thursday 19 November 2026**, because the old V3 database reaches its 10 GB limit around 24 to 25 November.

## 1. Repository, branch, commit

| Item | Value |
|---|---|
| Local repository | `C:\Users\ChrisT\PitchListUK` (Windows 11, PowerShell; Git Bash available) |
| Branch | `findpitches-recovery/pipeline-integration` |
| Handover commit | The branch head, titled "FindPitches recovery: final review fixes and handover". Confirm with `git log -1 --oneline` |
| Commits beneath it | `c9c9aa45` (phase 4), `f16ce745` (phase 3), `0016a5f2` (phase 2), `44592b2a` (phase 1), on merge `8189eaea` |
| Remote | `christucker-sketch/PitchListUK` on GitHub. **Public. This branch has never been pushed and must not be as it stands** (section 13) |
| Private files | `C:\Users\ChrisT\findpitches-private\` (section 15). Not in the repository, not backed up by Git |

Standing rules are in `CLAUDE.md`, `AGENTS.md` and `team/README.md`. The shared log is `team/agents/CLAUDE.md`; add a dated entry when you act.

## 2. Architecture

### Live today (unchanged by any of this work)

| Part | Name | Notes |
|---|---|---|
| Customer site | Worker `findpitches-v3-customer-production`, serving `findpitches.com` | Version `a3803f31-fe3b-4482-816d-72bd05bd9987`, deployed 16 October 2026, at 100%. Checkout live, Stripe live. 5-minute timer |
| Customer database | D1 `findpitches-v3-customer-production` (`b2738da7-7b00-4e0e-9347-4153c8c2aa53`) | Accounts, sessions, subscriptions, saved items. About 10.5 MB |
| Listings read path | Service binding `V3_READY_API` to Worker `findpitches-v3-api-shadow` | Every page view queries V3 |
| V3 back end | Eight Workers `findpitches-v3-{ingest,acquisition,watch,enrichment,eligibility,readiness,reconcile,api}-shadow` on D1 `findpitches-v3-shadow` | 8.332 GB on 15 November at 19:39 UTC, growing 173 to 193 MB a day. Treat as fragile: no heavy queries |
| Producer | Raspberry Pi, service `fpd-v3-delivery`, delivering to V3 | Not touched |

### Staging (deployed, isolated, proven)

| Worker | Address | Bound to |
|---|---|---|
| `findpitches-catalogue-staging` | `https://findpitches-catalogue-staging.ctucker.workers.dev` | D1 `findpitches-catalogue-staging` (`5fc6707a-9cc2-41db-a72a-300ba85e76f2`), KV `38c425b4e661440c9f2b86f17a1d178f`. Source checks off. 30-minute timer |
| `findpitches-catalogue-staging-site` | `https://findpitches-catalogue-staging-site.ctucker.workers.dev` | Its own customer D1 (`5197ce4f…`) and the same KV. Preview mode, access-gated (401 without the operator token or preview cookie), `noindex`, checkout disabled |

Configs: `operations/findpitches-catalogue/staging/wrangler.catalogue.jsonc`, `wrangler.site.jsonc`, `wrangler.site.stripe-test.jsonc`. Tokens: `C:\Users\ChrisT\findpitches-private\staging-2026-11-15\staging-secrets.env`.

The deployed staging catalogue Worker is version `b9afaef6`, built from `c9c9aa45`. It does not yet carry today's change to the order of source checks (section 3). That change only acts when checks are on, and they are off on staging.

### Target after cutover

```
Pi producer ──POST /imports──▶ Worker findpitches-catalogue ──▶ D1 findpitches-catalogue (table listings)
                                  │  timer every 30 min: check ≤20 source pages, apply date rules, prune
                                  └──▶ KV key catalogue:current (one JSON snapshot of every published listing)
                                                   ▲
findpitches.com (same customer Worker, new version, CATALOGUE_SOURCE=snapshot) reads only this key
```

- A page view costs one cached KV read and no database query.
- The site refuses to serve a snapshot older than 48 hours (`CATALOGUE_MAX_AGE_HOURS`), and then answers 503 on listing pages.
- Removing `CATALOGUE_SOURCE`, or rolling the version back, returns the site to the V3 read path while V3 still runs.

### Code map

| Path | What it is |
|---|---|
| `platform/findpitches-catalogue/model.mjs` | Rules: normalise a record, publish or withhold (`decide`), recheck intervals |
| `platform/findpitches-catalogue/store.mjs` | All database writes: `upsertListing`, `applyCheck`, `refreshStatuses`, `prune`, `setReview`, `dueListings` |
| `platform/findpitches-catalogue/worker.mjs` | Routes `/imports`, `/ingest`, `/import`, `/review`, `/snapshot`, `/status`, `/health`, and the timer |
| `platform/findpitches-catalogue/freshness.mjs` | Source checks |
| `platform/findpitches-catalogue/snapshot.mjs`, `customer-read.mjs` | Build the snapshot; read it on the site |
| `platform/findpitches-catalogue/importers.mjs` | Old catalogue (mk1), V3 and producer record formats |
| `platform/findpitches-v3/customer-catalogue.mjs` (lines 98 to 106) | The only change to the customer site: the snapshot switch |
| `operations/findpitches-catalogue/migrations/0001` to `0003` | Schema |
| `operations/findpitches-catalogue/` | Export, load, review, checks and configs (named in the sections below) |
| `producer/fp-discovery-lab/deploy/pi/` | Pi kit, including the second delivery to the catalogue |
| `tests/findpitches-catalogue/` | Four test files, 42 tests |
| `docs/findpitches-catalogue-ingest-contract.md` | Delivery contract for any pipeline |

Earlier reports, in order: `docs/findpitches-recovery-2026-11-14.md`, `-phase2-2026-11-14.md`, `-phase3-2026-11-15.md`, `-phase4-2026-11-15.md`, `-phase4-readiness-2026-11-15.md`.

## 3. What is done, and the evidence

| Item | Evidence |
|---|---|
| Catalogue, snapshot serving, site switch | Catalogue suite 42 of 42 on Windows (`node --test tests/findpitches-catalogue/*.test.mjs`). `customer-site.test.mjs` runs the site in production mode on the snapshot |
| Staging load | 8,703 listings stored, 1,721 published (GB 367, US 1,326, AU 16, CA 6, NZ 4, FR 2), 1,540 opportunities after grouping. Production showed 1,259 (UK 123, US 1,118) on the same day |
| Repeat load writes nothing | Staging, 15 November: second repeat of 94 batches and 9,182 rows gave 0 inserted, 0 changed, 0 refreshed. Logs: `findpitches-private\staging-2026-11-16\repost-2.log` |
| Paid fields withheld | Staging site checks: `findpitches-private\staging-2026-11-15\site-check-3.json`. No source or application link in any anonymous response |
| Performance baseline | API medians 44 to 67 ms. UK country page 119 to 165 ms, accepted by Chris as a baseline, not a blocker |
| Pi delivery runner | 8 of 8 on Windows (`producer/fp-discovery-lab/deploy/pi/delivery/producer-delivery.test.mjs`). Delivery to staging proven with test records: `staging-delivery-check.mjs` |
| Customer-site tests in the V3 suite | `customer.test.mjs`, `customer-production.test.mjs`, `customer-public-launch.test.mjs`, `customer-seo-launch.test.mjs`: 55 of 55 |

### Changes made on 16 November (final review)

| Change | File | Why |
|---|---|---|
| Source checks take published listings first, oldest sighting first, and look at a wider window per run | `store.mjs` (`dueListings`), `freshness.mjs` (`runChecks`) | After a load most listings are due at once and the order was arbitrary. 50 UK listings pass the 120-day limit by 23 November; they are now checked first. New test in `catalogue.test.mjs` |
| Linux script names test files by pattern | `operations/findpitches-catalogue/linux-validation.sh` | It passed directories to `node --test`. Node 22 rejects that, so 11 lines would have reported FAIL for no real reason |
| Comparison script prints both runtime values when they differ | `operations/findpitches-catalogue/production/compare-versions.mjs` | So a person can judge a naming difference on the day |
| Pi shell scripts and units always check out with Linux line endings | `.gitattributes` | A kit built from a Windows checkout would otherwise carry CRLF and fail on the Pi |
| Cutover checklist corrected | `docs/findpitches-recovery-cutover-checklist.md`, last section | Two statements were wrong (section 8 below) |

### Not passing, and why it is not a blocker yet

The full V3 suite on Windows (`node --test tests/findpitches-v3/*.test.mjs`): 587 of 596. The nine failures are in V3 back-end and release tooling tests (migration generation, mail and live setup tooling, native D1 under workerd, a symlink test). None of those files was touched by the recovery, and none is a customer-site runtime test. I did not establish whether they fail only on Windows. The Linux run in section 5 settles it; if they fail there too, compare against `8189eaea` before blaming the recovery.

## 4. Decisions still needed from Chris

| # | Decision | Needed by |
|---|---|---|
| 1 | Restart Windows to finish installing WSL (section 5) | 17 November |
| 2 | Supply a Stripe **test** key and approve the staging test (section 6) | 17 November |
| 3 | Fill in `your_decision` for the 52 listings (section 7) | 17 November |
| 4 | Approve applying those decisions to staging, then to production after its load | 17 and 18 November |
| 5 | Approve cutover steps 0 to 3 (create and load the production catalogue; customers see nothing) | 18 November |
| 6 | Approve step 4, knowing it also ships the 13 November SEO code (section 8), and be present for the hour after | 19 November |
| 7 | Approve step 5 (source checks on) the same day | 19 November |
| 8 | Give Pi access for step 6 | 20 November |
| 9 | Approve step 7 (stop V3's writers). This ends the quick rollback | 21 to 22 November |
| 10 | Whether the 125 UK council routes found in phase 3 are loaded (they need hand review first; not in the load) | After cutover |
| 11 | Whether and how this branch reaches GitHub (section 13) | Any time |

## 5. Finish the Linux testing

WSL is not installed. The PC has the hypervisor and 21 GB free.

1. Administrator PowerShell: `wsl --install -d Ubuntu-24.04`
2. Restart Windows (Chris's decision). Ubuntu opens once and asks for a Linux username and password.
3. In the Ubuntu window:
   ```bash
   tr -d '\r' < /mnt/c/Users/ChrisT/PitchListUK/operations/findpitches-catalogue/linux-validation.sh | bash -s -- /mnt/c/Users/ChrisT/PitchListUK
   cat ~/fp-validate-report.txt
   ```
4. To remove it afterwards: `wsl --unregister Ubuntu-24.04`

The script installs Node 22, a Python virtual environment, `jq` and `rsync` inside Ubuntu only, copies the tree to `~/fp-validate`, and runs: the catalogue suite ten times, the Pi runner three times, three Pi shell tests (`producer/fp-discovery-lab/deploy/pi-tests/`), the producer's pytest, Mycelium's pytest and the V3 suite. It takes 15 to 25 minutes and changes nothing on the Windows side.

**Pass mark:** every catalogue, Pi and producer line `PASS`. For the V3 line, see the nine known Windows failures above.

Known flake: one catalogue test ("a day of three-hourly re-deliveries") failed about 2 runs in 15 on Windows in earlier sessions; that is why the suite runs ten times. If it fails on Linux, read its log (`~/fp-validate-catalogue*.log`) before anything else: it must be understood, not retried away.

The script has never been run. Expect to correct a package name or path on the first run.

## 6. Staging Stripe test-mode validation

Not run. Needs a Stripe **test** secret key (`sk_test_…`; dashboard in test mode, Developers, API keys) and Chris's approval. The key must not be pasted into a chat.

From the repository root, in one PowerShell session:

```powershell
$S = "C:\Users\ChrisT\findpitches-private\stripe-test"
$C = "operations/findpitches-catalogue/staging/wrangler.site.stripe-test.jsonc"
$env:SITE_URL = "https://findpitches-catalogue-staging-site.ctucker.workers.dev"
$env:STRIPE_TEST_KEY = Read-Host "Stripe TEST secret key" -MaskInput
$env:SITE_OPERATOR_TOKEN = ((Get-Content C:\Users\ChrisT\findpitches-private\staging-2026-11-15\staging-secrets.env) -match '^V3_PREVIEW_OPERATOR_TOKEN=') -replace '^[^=]+=', ''

node operations/findpitches-catalogue/staging-subscription-check.mjs --setup --state $S
npx wrangler@4 deploy --config $C
$env:STRIPE_TEST_KEY | npx wrangler@4 secret put STRIPE_SECRET_KEY --config $C
$j = Get-Content "$S\stripe-test-private.json" | ConvertFrom-Json
$j.price_id  | npx wrangler@4 secret put STRIPE_PRICE_ID --config $C
$j.portal_id | npx wrangler@4 secret put STRIPE_PORTAL_CONFIGURATION_ID --config $C
Get-Content "$S\webhook-secret.txt" | npx wrangler@4 secret put STRIPE_WEBHOOK_SECRET --config $C
node operations/findpitches-catalogue/staging-subscription-check.mjs --run --state $S --out "$S\subscription-report.json"

# Afterwards
node operations/findpitches-catalogue/staging-subscription-check.mjs --teardown --state $S
npx wrangler@4 deploy --config operations/findpitches-catalogue/staging/wrangler.site.jsonc
```

- Before the deploy, confirm that `$C` names Worker `findpitches-catalogue-staging-site` and only the staging D1 and KV ids from section 2.
- The script refuses any key not starting `sk_test_` and any address other than the staging site. Both refusals were tested.
- It checks, in order: free account sees no links; checkout page created once; trial sees links; paid; cancel at period end; forged, signed and replayed webhooks; lapse back to free; sign-out. The table is in `docs/findpitches-recovery-phase4-readiness-2026-11-15.md`, section 4.
- **Limits:** the script has never run against Stripe, so expect one or two corrections. It does not drive the hosted Checkout page (open the link and pay with `4242 4242 4242 4242` to see it). The billing-portal setup may fail and is tolerated. Test-mode subscriptions unlock UK only; the live path is not exercised on staging.

## 7. Catalogue quality review

Files (private): `C:\Users\ChrisT\findpitches-private\review-2026-11-15\`

| File | Content |
|---|---|
| `uk-priority-review-52.csv` | The 52 that matter first. Columns include `source_url`, `reason_for_concern`, `source_page_on_15_nov`, `recommendation`, `why`, `your_decision`, `id` |
| `uk-listing-review.csv` | All 909 rows: 360 published UK listings ranked A, B, C; 29 old-catalogue listings that V3 closed; 27 duplicate-record conflicts; 493 UK listings held back |

My recommendations, which are **not** decisions: of 41 weak published listings, reject 17, keep 14, check 10 by hand; of 11 that V3 overruled, approve 7, leave 3, check 1 by hand.

How to finish:

1. Chris opens the 52-row file and types `reject`, `approve` or `keep` in `your_decision`. Blank means no change.
2. Report what would happen (writes nothing):
   ```powershell
   node operations/findpitches-catalogue/apply-review.mjs --file "C:\Users\ChrisT\findpitches-private\review-2026-11-15\uk-priority-review-52.csv"
   ```
3. With approval, apply to staging:
   ```powershell
   $env:CATALOGUE_URL = "https://findpitches-catalogue-staging.ctucker.workers.dev"
   $env:CATALOGUE_OPERATOR_TOKEN = ((Get-Content C:\Users\ChrisT\findpitches-private\staging-2026-11-15\staging-secrets.env) -match '^CATALOGUE_OPERATOR_TOKEN=') -replace '^[^=]+=', ''
   node operations/findpitches-catalogue/apply-review.mjs --file "<same file>" --apply --out "C:\Users\ChrisT\findpitches-private\review-2026-11-15\applied-staging.json"
   ```
4. Apply the same file to production in cutover step 3d. Listing ids are the same on both.

Rules to keep: never approve or reject on Chris's behalf. A rejection is permanent against later deliveries. An approval publishes only if the source has been seen working within the limit; the seven recommended approvals would publish at once.

Things the review found that are not in the 52: 148 of the 360 UK listings come from two organisers; 166 rest on July and August checks.

## 8. Production preparation and cutover

The procedure, with every command, check and rollback, is **`docs/findpitches-recovery-cutover-checklist.md`**. Follow it step by step; do not improvise. Each step that writes needs Chris's go-ahead at the time, with the exact resource names shown first.

| Step | What | Customer-visible | Planned |
|---|---|---|---|
| 0 | Record live version, bookmark the customer database, save stats and plans | No | 18 Nov |
| 1 | Create D1 `findpitches-catalogue` and a KV namespace; put the ids in `operations/findpitches-catalogue/wrangler.jsonc` and `production/wrangler.site.jsonc`; apply migrations | No | 18 Nov |
| 2 | Deploy Worker `findpitches-catalogue` (checks off) with two new tokens | No | 18 Nov |
| 3 | Fresh V3 export (`v3-export.mjs`), build the load (`migrate.mjs --no-fixture`), post it (`post-batches.mjs`), apply review, snapshot, post again to prove zero writes | No | 18 Nov |
| 4 | Upload a new customer-site version, compare, 10% for 15 minutes, 100% | **Yes** | 19 Nov |
| 5 | Source checks on | No | 19 Nov |
| 6 | Pi delivers to the catalogue | No | 20 Nov |
| 7 | Stop V3's writers | No | 21 to 22 Nov |
| 8 | Search Console | No | After 4 |

### What I verified on 16 November

- `wrangler` 4.162.0: `versions upload` accepts `--keep-vars`, `--message`, `--dry-run`. Both production configs bundle with `--dry-run`.
- The live version's bindings, read on 15 November (`findpitches-private\cutover-2026-11-15\live-version.json`): assets, the customer D1, service `V3_READY_API`, six secrets, ten plain variables. `production/wrangler.site.jsonc` repeats the bindings; `--keep-vars` keeps the variables; Cloudflare keeps the secrets.
- `compare-versions.mjs` passes on a correct pair and fails on a broken one. It requires: exactly `CATALOGUE_KV` and `CATALOGUE_SOURCE` added; every existing binding unchanged; production mode, Stripe live and the public origin still set; the same runtime settings.
- The site's only read of V3 is `readCatalogue` in `customer-catalogue.mjs`. With the snapshot on, no page needs V3.
- The Pi's feed file (`/srv/fpd/export/v3/feed.jsonl`) is written by every discovery cycle from the producer's own database. It does not depend on the V3 delivery service, so stopping that service in step 7 does not starve the catalogue.

### What I corrected (it was wrong in the 15 November checklist)

1. **The new site version is not "one binding and one variable".** That is true of its settings. Its code is built from this branch, so it also ships the customer-site changes made since 16 October: the SEO launch work of 13 November (`eba33da9`), never yet run in production. Files: `git diff --stat dae1b6f0 HEAD -- platform/findpitches-v3/customer-*.mjs web/findpitches-v3-web`. The production-only parts (redirects, `robots.txt`, `index,follow`) are covered by tests, not by staging, which runs in preview mode. Chris must approve step 4 knowing this. The rollback takes the code back too.
2. **The cutover does write to the customer database**, though not to accounts or billing. The site's 5-minute timer records inventory changes (`recordInventoryChanges` in `customer-catalogue.mjs`): about 2,800 rows over two to three hours after the switch. No email is sent from it.

### What remains unverified until the day

- `wrangler versions upload` against the real Worker. The live version was made by the V3 release tool through the API; this will be the first wrangler upload to it. The comparison in 4b is the guard. If it reports only a runtime difference, the checklist says how to judge it.
- That the timer follows the larger share during the 10% stage. This is my reading of Cloudflare's rules.
- `d1 time-travel info` and `d1 export` by database name without a config file.

## 9. Verification and rollback commands

Set once (PowerShell, repository root):

```powershell
$SITE = "findpitches-v3-customer-production"
$LIVE = "a3803f31-fe3b-4482-816d-72bd05bd9987"     # confirm in step 0 before trusting it
```

| Purpose | Command |
|---|---|
| What is serving now | `npx wrangler@4 deployments status --name $SITE` |
| **Roll the site back** | `npx wrangler@4 versions deploy "$LIVE@100%" --name $SITE --message "Rollback to V3 read path" --yes` |
| Site errors, live | `npx wrangler@4 tail $SITE --status error` |
| Public counts | `Invoke-RestMethod https://findpitches.com/api/v3/stats` |
| No paid field for a visitor (must print nothing) | `(Invoke-WebRequest "https://findpitches.com/api/v3/opportunities?market=GB&page_size=50").Content \| Select-String -Pattern '"(source_url\|application_url)":"http'` |
| Catalogue alive, snapshot age, last delivery | `Invoke-RestMethod https://findpitches-catalogue.ctucker.workers.dev/health` |
| Catalogue counts, arrivals, refusals | `Invoke-RestMethod "$env:CATALOGUE_URL/status" -Headers @{ authorization = "Bearer $env:CATALOGUE_OPERATOR_TOKEN" }` |
| Force a snapshot | `Invoke-RestMethod -Method Post "$env:CATALOGUE_URL/snapshot" -Headers $auth` |
| Source checks off | Set `CATALOGUE_CHECKS_ENABLED` to `"false"` in `operations/findpitches-catalogue/wrangler.jsonc`, then `npx wrangler@4 deploy --config operations/findpitches-catalogue/wrangler.jsonc` |
| Pi delivery to the catalogue off | `sudo fpd-catalogue-go-live stop` |
| Empty the production catalogue before a reload (before step 4 only) | Checklist, step 3 rollback |

Roll back step 4 if, in the first hour, any checked address returns 5xx, the total is more than 5% from the step 3 snapshot count, sign-in or plans differ, or a paid field appears. The rollback works in seconds and stays available until step 7.

The repository root holds `wrangler.toml` for a different project (`pitchlistuk`, the old Pages site). Every command here names its Worker with `--name` or `--config`. Never run a bare `wrangler deploy` from the root.

## 10. Connecting the live Pi producer

Nothing on the Pi has been changed. It needs Chris's access and approval.

1. On a Linux checkout of this branch (the Pi itself, or WSL), build the kit: `producer/fp-discovery-lab/deploy/pi/build-kit.sh`. Do not build it from the Windows working tree without a fresh checkout: today's `.gitattributes` rule only fixes line endings on files checked out after it.
2. On the Pi: `sudo bash ./install.sh`. It adds `fpd-catalogue-delivery.service`, `fpd-catalogue-prune.timer`, `fpd-set-catalogue-token`, `fpd-catalogue-go-live` and `/etc/fpd/catalogue-runner.json`. It does not alter the V3 delivery.
3. `sudo fpd-set-catalogue-token` and paste `CATALOGUE_INGEST_TOKEN` from the production `catalogue-secrets.env` made in cutover step 2. The script refuses the V3 token and operator tokens.
4. `sudo fpd-catalogue-go-live https://findpitches-catalogue.ctucker.workers.dev`. It runs two delivery cycles and enables the service only if the first delivers and the second sends nothing.
5. `sudo fpd-catalogue-go-live status`. From the PC, `/health` then shows a `producer` delivery time and `/status` shows arrivals under `producer`.

Stop it with `sudo fpd-catalogue-go-live stop`. A rehearsal against staging is possible first with the staging address and the staging ingest token.

Not proven: the kit install on the real Pi, the alert script on Linux (`fpd-alert-check`, part of the WSL run), and the size and timing of the first real delivery (it sends every record, 25 per request).

## 11. How the catalogue stays current after cutover

| Mechanism | How | Limit |
|---|---|---|
| New and changed listings | Pi delivers its feed every 15 minutes to `/imports`. Unchanged records write nothing | Stops if the Pi or its token fails. `/health` shows the last delivery time |
| Closures from the producer | The feed carries withdrawals; the owning record's closure withholds the listing | |
| Source checks | Every 30 minutes, up to 20 pages, two per site. Evergreen and recurring every 30 days, dated every 7, near events every 2. A page gone twice running (404 or 410) withholds the listing; a timeout or 403 never does | Only when `CATALOGUE_CHECKS_ENABLED=true` |
| Date rules | Each timer run withholds ended events and passed deadlines. The site also applies them at request time | |
| Staleness | Not seen working for 120 days (60 for dated): withheld | Without checks or deliveries the catalogue empties by rule. 50 UK listings by 23 November, 166 by 15 December |
| Snapshot | Rebuilt every 30 minutes whatever else fails | If the timer stops for 48 hours the site answers 503 on listing pages |
| Pruning | Event log over 90 days and events ended over 180 days are deleted | |

Nothing alerts anyone yet. See risks.

## 12. Stopping the obsolete V3 processing

**When:** at least two days on the snapshot with no rollback, and the Pi delivering to the catalogue (step 6) for a day. Planned 21 to 22 November; the capacity limit arrives around 24 to 25 November. It needs its own approval because it ends the quick rollback: V3's proofs expire within about a day of its timers stopping.

**How** (checklist step 7; not scripted):

1. For each of the eight `findpitches-v3-*-shadow` Workers named in section 2, read the timer expressions in the Cloudflare dashboard (Settings, Trigger Events), save them to `findpitches-private\cutover\v3-timers.txt`, then remove them. These Workers were deployed by the V3 tooling, not from wrangler files in a known state, so read the timers at the time rather than trusting any list.
2. On the Pi: `sudo systemctl disable --now fpd-v3-delivery`.
3. Check: `findpitches-v3-shadow` size flat for 48 hours.

Leave `findpitches-v3-api-shadow` deployed: the site keeps a binding to it. Do not delete the V3 database for at least four weeks. Rollback: re-create the saved timers and `sudo systemctl enable --now fpd-v3-delivery`.

**If the cutover slips past Saturday 21 November,** decide that day between a weekend cutover and the archive fallback in `docs/findpitches-recovery-phase4-2026-11-15.md`, section 8.

## 13. The public repository

- The branch is local only. An earlier commit on it carries `tests/findpitches-catalogue/fixtures/producer-export-sample.jsonl` with real source and application links, which are the paid product. Pushing the branch publishes them, and deleting the file in a later commit does not remove it from history.
- The documents also name the staging `workers.dev` addresses and some public listing titles. No secret, token, Stripe id or email address is committed (checked for `c9c9aa45` and for today's commit).
- Options for Chris: keep it local and back the folder up; push to a new **private** repository; or rewrite the fixture out of history before any public push. Do not force-push.
- Until then, the only copy of this work is this PC. **Back up `C:\Users\ChrisT\PitchListUK` and `C:\Users\ChrisT\findpitches-private`.**

## 14. SEO and Google Search Console

Staging stays `noindex`, gated and out of every sitemap. Do not change that.

After cutover step 4:

1. Check `https://findpitches.com/robots.txt` and `/sitemap.xml` (checklist step 4 table).
2. Search Console: submit `https://findpitches.com/sitemap.xml`; confirm it is read without errors.
3. URL inspection, live test, on `/`, `/uk/` and two listing pages: the rendered HTML holds listing content, and the page is `index,follow` with a canonical link.
4. Listing addresses: V3 listings keep their ids, so those addresses survive. Listings that come from the old catalogue have new ids and new addresses. V3 listings absent from the catalogue stop resolving. Find out what such an address returns (I did not test it in production mode) and watch the "Not found" report for two weeks.
5. Watch the Pages report for "Crawled, currently not indexed" and "Duplicate without user-selected canonical" on listing pages.
6. Compare the UK country page's response time with the staging baseline (119 to 165 ms).

Not done, not blocking: coverage copy for countries with no listings; a real mobile check; German and French pages remain out of the sitemap unless `V3_LOCALISATION_INDEXABLE=true`.

## 15. Where everything is

| What | Where |
|---|---|
| Code, tests, configs, documents | `C:\Users\ChrisT\PitchListUK`, branch `findpitches-recovery/pipeline-integration`, committed, working tree clean |
| This handover | `docs/FINDPITCHES-RECOVERY-HANDOVER.md` |
| Cutover procedure | `docs/findpitches-recovery-cutover-checklist.md` |
| Staging tokens | `C:\Users\ChrisT\findpitches-private\staging-2026-11-15\staging-secrets.env` |
| V3 export and the 94 load batches used on staging | `…\staging-2026-11-15\v3-pages\`, `…\staging-2026-11-15\load\` |
| Staging reports and repeat-load logs | `…\staging-2026-11-15\*.json`, `…\staging-2026-11-16\` |
| Review files | `…\review-2026-11-15\` |
| Live site version settings | `…\cutover-2026-11-15\live-version.json` (the checklist writes new files to `…\cutover\`) |
| Mycelium experiment data (parked) | `…\mycelium-2026-11-15\` |
| Shared log | `team/agents/CLAUDE.md` |

Full path prefix for `…`: `C:\Users\ChrisT\findpitches-private`.

## 16. Known risks and limitations

| Risk | Effect | What to do |
|---|---|---|
| No monitoring exists | A stalled timer means 503 on listing pages after 48 hours; a stalled Pi means slow decay. Nobody is told | Set up one external check of `/health` that emails when `snapshot_built_at` is over 2 hours old or the `producer` delivery is over 6 hours old. Do it before or on cutover day |
| No guard against a shrunken snapshot | If the catalogue database were emptied or badly loaded, the next timer run would publish that to the site | Before step 4, and after any reload, compare the snapshot count with the expected count. A count guard in `rebuild` (`worker.mjs`) is a reasonable small addition; I did not add it on the last day without a staging run |
| Cutover ships the SEO code too | Two changes at once; a fault is harder to attribute | Section 8. One rollback takes both back |
| Mixed versions during the 10% stage | A page from one version with scripts from the other | Keep it to 15 minutes |
| 50 UK listings lapse by 23 November | UK count falls | Step 5 on cutover day |
| Two organisers hold 148 of 360 UK listings | Breadth is thinner than the count suggests | Review file; the 125 council routes |
| Source checks from Cloudflare can be blocked (403) | Those listings are never confirmed by us and go stale unless the producer sees them | Watch `transient:http_403` in `last_check_result` after a week |
| Closure wording check is shallow | A dated event that says "applications closed" in unusual words stays listed until its date | Accepted |
| Stripe test script and Linux script never run | First runs need corrections | Sections 5 and 6 |
| Pi kit never installed on the real Pi | Unknown faults | Rehearse against staging first |
| V3 database near 10 GB | Writes fail around 24 to 25 November; the live site degrades if still reading V3 | Hold the dates. No heavy queries on it |
| Single copy of the work | Disk loss loses everything since 13 November | Section 13 |
| One intermittent catalogue test on Windows | Unknown cause | Section 5 |
| Nine V3 suite failures on Windows | Unknown whether Windows-only | Section 3 |

Not to be started: new architecture, more Mycelium development (`pipelines/mycelium/` is parked; its token slot in `worker.mjs` is unused), or changes to V3.

## 17. First tasks for the next agent

1. Read `CLAUDE.md`, `AGENTS.md`, `team/README.md`, this file, then the cutover checklist. Run `git status` and `git log -3 --oneline`; the tree must be clean on the handover commit.
2. Run `node --test tests/findpitches-catalogue/*.test.mjs`. Expect 42 passes.
3. Add a dated entry to `team/agents/CLAUDE.md` saying you have taken over.
4. Ask Chris for the three things in section 4, rows 1 to 3, if not yet given.
5. When WSL is ready: section 5. Fix whatever the first run shows; report every line.
6. When the test key is ready: section 6, after showing Chris the Worker name and bindings in the config.
7. When the review file is filled in: section 7, report first, apply to staging on approval.
8. With approval, redeploy the staging catalogue Worker from the handover commit so staging runs the code that will go to production: `npx wrangler@4 deploy --config operations/findpitches-catalogue/staging/wrangler.catalogue.jsonc`. Check its bindings first. Then post the load once more and confirm zero writes.
9. Arrange the `/health` monitor (section 16).
10. 18 November onward: the checklist, one approved step at a time. Stop at the first failed check and report it; do not work around a check.

Rules that have held throughout and still hold: show exact resource names and commands before any Cloudflare write; staging resources only until a production step is approved; no production, DNS, Stripe, customer-data or Pi change without explicit approval; no heavy query on `findpitches-v3-shadow`; never publish or reject a listing on Chris's behalf; never print or commit a secret; do not push this branch to the public repository.
