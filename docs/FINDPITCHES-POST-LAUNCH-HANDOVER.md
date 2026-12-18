# FindPitches: post-launch handover

Written 16 November 2026, about 21:00 UTC, by Claude (Fable 5.2), whose access ends today. It is for the next agent and for Chris, and assumes no memory of earlier sessions. It supersedes `FINDPITCHES-RECOVERY-HANDOVER.md` and the cutover checklist wherever they describe work still to do; both remain accurate as history.

**State in one paragraph.** `findpitches.com` has served the recovered catalogue to the UK and US at 100% of traffic since 20:25 UTC on 16 November. The site reads one KV snapshot; no page view queries a database. Source checks run every 30 minutes. A monitor samples every 5 minutes but **has no alert destination yet**. The old V3 pipeline still runs and is the rollback path. The Pi is **not** connected to the new catalogue.

## Update, 18 December 2026, about 13:40 UTC: Release B (the new organiser form) PREPARED, not live

Chris approved the preparation. Go-live waits for:
- his approval of the organiser documents and emails ([review doc](https://claude.ai/artifact/5DMKehKvDU2KnMtjZEU3LU));
- the Turnstile secret, saved to `findpitches-private/cutover/turnstile-secret.txt`.

**Prepared:**
- **Catalogue D5 rule:** branch `findpitches/catalogue-d5-2026-12-18` `798bfea2` (pushed; on top of the live `363d62f3`).
- **Staging** now runs today's code: catalogue `ac632589`, site `b53af9bf` (migrations 0005 and 0008 applied on staging).
- **Staging end-to-end:** 37/37, including a contact-only listing withdrawn through D5.
- **IndexNow** starts only with `V3_DIRECT_SUBMISSIONS=live`; nothing has been announced yet.

Go-live steps and checks: `findpitches-private/us-growth-2026-12-16/release-b-2026-12-18/PREP.md`.

## Update, 18 December 2026, about 11:25 UTC: organiser enquiries from the inbox become listings (LIVE: site `dfc20948`, catalogue `206ac85b`)

Approved by Chris.
- **How it works:** "Create listing" on an "Organiser enquiry (old form)" inbox case opens a draft in the existing submissions workflow (`/ops/submissions/<id>`), prefilled from the enquiry with nothing guessed.
  - The administrator checks it against the organiser's page, saves (full validation; a web address is always kept) and approves with an explicit tick.
  - Duplicate check, take-over, delivery with retries, verification on the site, withdraw and filled all work as for any submission.
  - The inbox case is resolved with the live link.
- **No organiser emails:** no verification, live, reminder, pause or rejection email, and no availability lifecycle (`next_confirmation_at` NULL). "Confirm still available" renews the catalogue's 120-day freshness. The enquiry email stays private.
- **Infrastructure:**
  - the direct channel is now connected: site `CATALOGUE` service binding and `CATALOGUE_DIRECT_TOKEN` on both Workers (the value is in `findpitches-private/cutover/catalogue-secrets.env`);
  - `V3_DIRECT_SUBMISSIONS` stays unset, so the public organiser form (`/advertise-a-pitch/`) and organiser emails stay OFF;
  - the site's scheduled job now delivers and verifies when the catalogue is connected, even with the switch off;
  - sync (DISABLED) and Mycelium delivery (DISABLED) are untouched.
- **Source:** `findpitches/inbox-listings-2026-12-18` `20796a65` (pushed, on top of `3233b95f`). This is the latest site source; build future site fixes on it.
- **Rollback:** site `81a01f1f`; catalogue `3d938f13`.
- **Checks:** suite 695/703 (the same 8 environmental failures); the new test also passes against the live catalogue code.
- **Before Release B (the public organiser form):** the live catalogue (`363d62f3`) lacks the site lineage's D5 rule (a closed direct listing needs no route), so the lifecycle pause would not remove a contact-only listing. Pre-existing; fix it in the catalogue first.
- **Record:** `findpitches-private/us-growth-2026-12-16/inbox-listings-2026-12-18/RECORD.md`.

## Update, 18 December 2026, about 10:50 UTC: inbox link fix LIVE (site `81a01f1f`)

- **The problem:** the link in administrator inbox emails (`/ops/inbox`, e.g. "Organiser enquiry (old form)") returned 403 in production for everyone. The production operator-token gate in `customer-worker.mjs` exempted `/ops/submissions` and `/ops/analytics` but not `/ops/inbox`, which has its own admin-allowlist sign-in and CSRF check.
- **The fix:** the gate now exempts exactly `/ops/inbox` and `/ops/inbox/<id>`. Every other `/ops/` path still needs the operator token. A production-mode test was added.
- **Release:**
  - site `81a01f1f` from `3233b95f`, branch `findpitches/ops-inbox-fix-2026-12-18` (pushed, built on `568bd7a5`);
  - controlled release 10% → 100%; rollback `bed67129`;
  - suite 694/702 (the same 8 environmental failures);
  - `/ops/inbox` now shows the sign-in page; other `/ops/` tools 403; public pages and US/UK search unchanged.
- **Waiting for Chris:** 6 organiser enquiries from the live `/organisers/` form (14–17 Dec).
- Catalogue, PitchList, sync (DISABLED) and Mycelium delivery (DISABLED) are untouched.
- **Latest site source:** `findpitches/ops-inbox-fix-2026-12-18` `3233b95f`. Build future site fixes on it.
- **Record:** `findpitches-private/us-growth-2026-12-16/inbox-fix-2026-12-18/RECORD.md`.

## Update, 17 December 2026, 00:20 UTC: Phase 2 US location search and Phase 3 US localisation LIVE; final status; other work deferred

**Final production status, checked at 00:15Z:**

| Component | Version | Built from | Rollback |
|---|---|---|---|
| Site | `bed67129` | `568bd7a5` | `8806ca56` (Phase 2), then `d04b8355` (Phase 1) |
| Catalogue | `3d938f13` | `363d62f3` | `cb0fc923`, then `revert-us-geo.mjs` |
| Monitor | `e27205c4` | | unchanged |
| PitchList | `ea31bfc1` | `7e08e25c` | |

- Health checks are 200 and the site mode is `production_public`.
- The FindPitches→PitchList sync stays DISABLED: no `PITCHLIST_CATALOGUE_KV` binding.
- Unattended Mycelium delivery stays DISABLED: no `CATALOGUE_MYCELIUM_TOKEN`.

**Phase 2 (approved):**
- **US backfill:** complete at 00:00Z. 1,317 of 1,795 US snapshot listings are placed at ZIP or city centre, labelled approximate. Missing states 651 → 367. 492 queued in `location_enrichment`; nothing deleted.
- **Site:** `8806ca56` live at 00:08Z.
- **Live verification:** 15 of 20 test ZIPs return listings within 25 miles (live before: 18 of 20 returned nothing); rural ZIPs offer the nearest. TX/Texas 138; ambiguous cities ask which one; UK unchanged (ME15 6AB 57, Kent 43).
- **Fix during the release** (`804c4388`): the US map caption no longer describes approximate pins as source coordinates.

**Phase 3, first part (approved subject to Phase 2):** live at 00:13Z.
- The visitor's country selects the market for people only (never robots, no redirects).
- US wording.
- Server-rendered hub search forms and homepage links.
- US food page.
- Checks: suite 693/701 (environmental failures only), local and production browser checks clean.

**Branches** (all pushed to origin on 16–17 Dec):
- `findpitches/us-growth-2026-12-16`
- `pitchlist/visit-statistics-2026-12-16`
- `findpitches/catalogue-us-geo-2026-12-16`
- `findpitches/us-geo-search-2026-12-16`
- `findpitches/us-localisation-2026-12-16`

The latest site source is `findpitches/us-localisation-2026-12-16` `568bd7a5`; build future site fixes on it.

**Records:** `findpitches-private/us-growth-2026-12-16/release-phase{1,2,3}/RECORD.md`. Progress report: https://claude.ai/artifact/EAcUwCruNMhBYHYVzYuQSL

**Deferred by Chris (17 Dec), so do not start without approval:**
- sitemap lastmod;
- further landing pages;
- grouping repeated listings;
- catalogue clean-up (V2-rejected, food tagging, non-vendor);
- enrichment of the 357 states;
- freshness batch size;
- alerts (Phase 4);
- discovery architecture.
## Update, 16 December 2026, evening: Phase 1 statistics LIVE on both sites; Phase 2 US location backfill LIVE in the catalogue; US site search ready; Phase 3 started

**Live versions, checked with `wrangler deployments` / Pages:**

| Component | Version | Built from | Rollback |
|---|---|---|---|
| Site | `d04b8355` | `32b34af1` | `62028347` |
| PitchList | `ea31bfc1` | `7e08e25c` | Pages `324e378d` |
| Catalogue | `3d938f13` | `363d62f3` | `cb0fc923`, then `revert-us-geo.mjs` |

The FindPitches→PitchList sync stays PAUSED: no `PITCHLIST_CATALOGUE_KV` binding, checked by the release script. Unattended Mycelium delivery stays PAUSED: no `CATALOGUE_MYCELIUM_TOKEN`, checked by the release script.

**Phase 1 (released 17:22–17:26Z, approved by Chris):**
- Privacy notice 1.2 / 1.3, effective 16 December 2026, published on both sites.
- Anonymous statistics on findpitches.com:
  - admin page `/ops/analytics`;
  - opt-out `?fp_analytics=off`;
  - search text kept only when recognised as a place.
- PitchList now counts visits without an identifier.
- Before release:
  - suite on the LF export: 672/680 (8 environmental failures);
  - local real-browser check;
  - live search totals identical.
- After release:
  - all pages had the same status codes;
  - production browser check clean;
  - admin page 401 anonymously.
- Record: `findpitches-private/us-growth-2026-12-16/release-phase1/RECORD.md`.

**Phase 2: US location search.**
- **Catalogue (released 19:18Z, approved by Chris):**
  - migration `0005_location_enrichment`;
  - `geo-us.mjs`: positions from the listing's own text with local US Census data; 200 listings a run; every read is a `geo_us` event that keeps `was`.
  - Dry run on today's data: 1,285 of 1,762 US listings radius-searchable (72.9%); states 524 → 367 missing; 477 queued for enrichment, none deleted.
- **Site** (`findpitches/us-geo-search-2026-12-16`, worktree `PitchListUK-usgeo`):
  - ZIP, ZIP+4, "City, ST", state names and codes;
  - 25 miles by default;
  - "Which Springfield?" for ambiguous names;
  - the nearest listings when nothing is within the radius.
  - Release follows when the backfill completes.
  - Suite 687/695 (8 environmental failures). Local browser check clean.
- **Before/after for the 20 test ZIPs:** 18 of 20 return nothing live today; 15 of 20 return listings after; 5 rural ZIPs show the nearest.
- Evidence: `release-phase2/`, `phase2-build/`.
- **Provenance:**
  - 357 of the 361 US listings with no location came from the retired V3 path. Their V2 discovery records hold a state for all 357, from the discovery search scope; that is not verified on the page.
  - 125 of those 357 were rejected by V2's own checks.
  - Producer records now keep their place evidence (`geography_basis`).

**Phase 3, first part** (`findpitches/us-localisation-2026-12-16`, worktree `PitchListUK-usloc`, NOT deployed):
- the visitor's country (Cloudflare) selects the market for people with no choice of their own: never robots, never a redirect, never saved;
- server-rendered search form on US and state hubs;
- US wording in the organiser band;
- the homepage links to both hubs, every landing page and the top US states.

**Still to do:**
- release the Phase 2 site;
- Phase 3: sitemap lastmod from real content changes (needs `changed_at` in the snapshot), US food truck landing page modelled on PitchList `/food-truck-pitches`, 2027 metadata, navigation wording;
- Phase 4 alerts: the delivery code does not exist yet; proposal needed.

**Status (see the report to Chris):**
- the producer delivers: US 239 and GB 22 new listings in 14 days;
- mk1 stopped on 25 Nov; V3 retired on 27 Nov; Mycelium delivery paused since 28 Nov;
- freshness checks run every 30 minutes but are behind: 34% of US and 51% of GB listings checked in the last 7 days;
- 22 US recurring listings with an ended season stay published: the expiry rule covers dated events only.

## Update, 16 December 2026: US acquisition — investigation findings; Phase 1 statistics built; Phase 2 US search designed (nothing deployed)

**Live state, unchanged by this work.**
- Site `62028347` (= `d678ab93` with the PitchList export binding removed, 10 Dec pause).
- PitchList `324e378d`.
- Catalogue `cb0fc923` (28 Nov: unattended Mycelium delivery paused on `71caf410`).
- Confirmed with `wrangler deployments` on 16 Dec.

**Investigation.** Claude Doc "FindPitches US acquisition and SEO investigation" (https://claude.ai/artifact/LyTRF2BVJ9BkJ16iZWVogm). Raw data and scripts: `findpitches-private/us-acquisition-investigation-2026-12-16/`.

Confirmed findings:
- **Funnel:** 2 US trials since launch, 1 paying. The other went `past_due` on 14 Dec.
- **Googlebot:** about 9,000 requests on 19–25 Nov, then 10–40 a day. It was never rate-limited.
- **US search:** 0 of 1,762 US listings have coordinates. ZIP searches return nothing for 17 of 20 ZIPs, and "TX" fails (regions are coded `US-TX`).
- **Default market:** GB for every new visitor.
- **Tracking:** none of the 26 defined events was sent.
- **Alerts:** email delivery is off (`alerts_delivery:false`).
- **Pro value:** weaker than free rivals.
- **Competitors:** TruckScout is gettruckscout.com, not truckscout.com (corrected): Florida only, 13 listings, free for vendors now, $19 founding / $25 planned.

**Chris's brief (16 Dec), approved in principle.**
- Four phases: analytics; US location search; US localisation and SEO; subscription value.
- Separate commits with test evidence. No pricing change, no paid services, discovery keeps running.
- No customer email delivery until tested and approved.

**Phase 1 built — branch `findpitches/us-growth-2026-12-16`, worktree `C:\Users\ChrisT\PitchListUK-growth`, from live source `536c71be`.**
- `16c0a005`: the live export pause is recorded in the branch config, so a release from this branch keeps the PitchList export off.
- `f61f4608`: anonymous first-party statistics.
  - Page views carry visit source, landing page and how the site's country was chosen (link / remembered / GB default).
  - Search results carry the count and how the place was understood. The place is reduced: UK postcode → district, ZIP+4 → ZIP, addresses dropped.
  - Existing funnel events are now sent. `account_created` is recorded by the server with the country only.
  - No cookie, storage, identifier, IP or browser string. Robots, own tools, cross-site posts and admins are excluded and counted.
  - Storage: D1 migration `0007_analytics` (staging `0008`), 90 days raw and 25 months daily totals.
  - New admin page `/ops/analytics` (sign-in + allowlist; it bypasses the operator-token gate like `/ops/submissions`).
  - Recording stays off until `V3_ANALYTICS_ENABLED=true`.
- `52e1de6a`: privacy notice 1.2 / 1.3, **draft for approval**. The live notice says "FindPitches: we do not run analytics". Test `legal-pages` deliberately fails while the notice is a draft, so the release cannot ship it unapproved.
- **Tests on an LF export of `52e1de6a`:** 668/677. Failures:
  - the 8 that also fail on the live source;
  - the draft-notice gate above.
  - The new suite `customer-analytics.test.mjs` passes 8/8.
  - The working tree has CRLF files, so run the suite on an LF export.

**PitchList statistics fix — branch `pitchlist/visit-statistics-2026-12-16`, worktree `C:\Users\ChrisT\PitchListUK-plstats`, from live `c25a64b6`, commit `e33ea9cd`.**
- The 26 Nov "visitor tracking loss" was not a bug. `f6a051eb` removed the visitor and session codes on purpose, and privacy notice 1.0 says so.
- There was a real bug as well: a direct visit sent an empty referrer, so the server used the beacon's own Referer (the page itself), and direct visits looked internal.
- Fixed:
  - the referrer is taken as sent;
  - visits are counted as entries, with no identifier;
  - Stripe returns continue the visit;
  - the dashboard shows visits, sources and landing pages.
- Stored 26 Nov–16 Dec events give 571 visits: Google 330, direct 188, Bing 22.
- Tests 515/517 (the 2 failures are pre-existing).

**Phase 2 design** (`9b6c5b08`, `docs/findpitches-us-geo-search-design.md`, for approval).
- Data: US Census public-domain ZCTA, place and ZIP–county data, compiled into a local module. No API and no recurring cost.
- A catalogue step mirrors `geo-town.mjs`: ZIP, then city, then state; ambiguous names are never guessed; previous values are logged.
- Site resolver for ZIP / ZIP+4 / city / state, with a radius in miles.
- Dry run on today's catalogue: 1,282 of 1,762 US listings placed (72.8%); the state is filled for 154 of 524. 15 of 20 test ZIPs go from none to results within 25 miles.
- 361 listings have no location at all, mostly bare forms; the importer drops the producer's `geography_basis`.
- Evidence: `findpitches-private/us-growth-2026-12-16/`.

**Stripe recovery, read-only.**
- The account is shared with PitchList: the webhook sees 46 checkout completions against FindPitches' few.
- `stripe_webhook_receipts` keeps event types only, so the retry schedule is not visible from here.
- FindPitches sends no payment-failure email of its own.
- The US `past_due` subscription has had no cancellation since 14 Dec, which is consistent with retries still running.
- Chris's checks: Stripe Dashboard → Settings → Billing → Revenue recovery (Retries; "If all retries fail"; failed-payment emails); the subscriber's invoice "Next payment attempt".

**Waiting on Chris.**
1. Approve the privacy notice wording (FindPitches statistics, 1.2 / 1.3).
2. Release approval for Phase 1:
   - site migration 0007, deploy from an LF export of the branch, then `V3_ANALYTICS_ENABLED=true`;
   - PitchList `e33ea9cd` together with the regenerated privacy page.
3. Search Console and Bing exports or access.
4. Phase 2 design decisions (§10 of the design).

**Observed, not changed:** in production every `/ops/` path except `/ops/submissions` (and now `/ops/analytics`) needs the operator token, so `/ops/inbox` cannot be opened in a browser.

## Update, 27 November 2026, evening: Mycelium connected to the catalogue; first five Mycelium listings live (approved by Chris)
- **Catalogue rule.**
  - The catalogue Worker `findpitches-catalogue` now runs **`d095fa7f-f7fc-4d75-8969-9521ee1cde83`**.
  - It was built from an LF export of `71caf410` on local branch `findpitches/catalogue-mycelium`: the live source
    `2dd77684` plus one rule. A record from the existing `mycelium` pipeline slot that matches a listing another source
    holds returns `known_elsewhere` and changes nothing; it never takes the listing over and never closes it.
  - Tests: `tests/findpitches-catalogue/mycelium.test.mjs`. The suite is 85/87; the same two tests fail on `2dd77684`.
- **Settings.**
  - The only binding change is the new secret `CATALOGUE_MYCELIUM_TOKEN` (compared by name with `7d3f882b`).
  - The token is kept on the PC outside every repository.
  - Health 200; unauthenticated `/ingest` 401.
- **Before.** D1 bookmark `00000c4c-00000000-00005130-d9544e54f6d1ff71d66e9d1db4215757`: 9,068 listings, 3,061 published.
- **First write.**
  - A dry run of the real `/ingest` route on a copy of production's listings predicted 5 inserts and 0 changes to other
    listings.
  - The live receipt matched: 5 accepted, 5 inserted. Production is now 9,073 listings, 3,066 published.
  - The five: Whitby, Helmsley and Pickering market pitches (North Yorkshire Council), Cheltenham Craft Market and
    Cheltenham Farmers Market (Cotswold Markets).
  - They reach the site at the next 30-minute snapshot and PitchList at the hourly sync.
- **Not enabled:** unattended Mycelium delivery (a separate approval). The Pi's producer delivery is unchanged.
- **Rollback.**
  - Code: `npx wrangler@4 versions deploy "7d3f882b-1049-4bf4-a381-f3b6df9a41a6@100%" --name findpitches-catalogue --yes`.
  - Listings: suppress the five `origin='mycelium'` rows by id.
- **Details:** `findpitches-private/mycelium-design/phase-2/OPERATION-CONTINUOUS-DISCOVERY-2026-11-27.md`.

## Update, 27 November 2026, 13:35 UTC: legacy V3 retired; Pi alert flapping fixed (both live)

**Done and verified.** It supersedes "Status: prepared" in the 12:30 entry below; the details are there.
- **Pi (Chris, about 12:30 UTC):**
  - `apply.sh --check` passed, then `sudo bash apply.sh`; 93/93 alert tests passed on the Pi both times;
  - `fpd-v3-delivery` and `fpd-v3-prune.timer` are disabled and inactive, with `/etc/fpd/retired/fpd-v3-delivery` written;
  - `fpd-catalogue-delivery` and `fpd-acquire.timer` are enabled and active;
  - the last catalogue delivery was at 12:29 (2,883 of 2,883 accepted, 0 failures); the new checker reports no problems;
  - rollback is kept in `/root/fpd-rollback-20261127`.
- **Cloudflare (Claude, 12:44–12:46 UTC):** the cron triggers were removed from the six V3 stage Workers (acquisition, watch, enrichment, eligibility, readiness, reconcile) with `wrangler triggers deploy`:
  - each config set `"crons": []` plus the Worker's own live `workers_dev: true` and `preview_urls: false` (checked before and after: workers.dev answers 401 from the Worker; preview gives 1042);
  - no Worker version changed, including ingest and API.

  Configs and log are in `findpitches-private\v3-retirement-2026-11-27\` (`cf-triggers-applied\`, `cf-triggers-restore\`, `cf-triggers.log`).
- **Verified at 13:31 UTC (read-only; `verify-after-2026-11-27T133118060Z.json` against the 11:00 baseline):**
  - **Production:**
    - discovery and production delivery continue: the Pi delivered to the catalogue at 13:00:24 (1 changed, 1 newly published);
    - snapshots rebuilt at 13:00 and 13:30;
    - the PitchList hourly sync ran at 13:00:43 (`exported:579`, 10 updated).
  - **V3:**
    - the Pi has not called V3 since about 12:30 (its hourly 13:24 contact did not come);
    - V3's 15-minute capacity samples stopped after the 12:45 slot, so its writers have stopped;
    - the database is unchanged at 9,703,186,432 bytes; its 24-hour counters will fall over the next day.
  - **Alerts:** legacy V3 no longer produces delivery emails. Alerting for real production failures, and the rule that a failed attempt never sends RESOLVED, are covered by the 93 tests, which ran on the Pi itself.
- **Kept:**
  - the V3 database, R2 bucket and queues;
  - the ingest, API and producer-download Workers and `V3_CAPACITY_GUARD_ENABLED`;
  - `/etc/fpd/v3-runner.json` and the Pi's V3 state.

  Keep them **until at least 25 December 2026**; deleting the database needs a separate decision. Until then it costs about $3.50 a month in D1 storage.
- **Reversal:**
  - **Pi:** `sudo bash ~/pi-update/undo.sh` (both), `undo.sh checker` or `undo.sh v3`.
  - **Cloudflare:** `npx -y wrangler@4.162.0 triggers deploy --config cf-triggers-restore\<stage>.jsonc` for each of the six, or re-add the crons in the dashboard (values in `CLOUDFLARE-SCHEDULES.md`).
  - Re-enabled V3 still pauses new source data while its safeguard is on.

## Update, 27 November 2026, 12:30 UTC: Pi alert flapping fixed and legacy V3 retirement prepared (Chris runs the Pi and dashboard steps)

Approved by Chris: "Option A and Option B1": fix the Pi alert checker and complete the planned V3 retirement. The constraints:
- keep the V3 database, API Worker, configuration and rollback for at least four weeks;
- the storage safeguard stays on;
- no change to the catalogue delivery, either website, Mycelium or Release B.

**Why (investigated 27 Nov, read-only):**
- **What paused V3:** V3's D1 `findpitches-v3-shadow` reached its storage safeguard (`platform/findpitches-v3/storage-capacity.mjs`: protective stop at 9.7 GB of a 10 GB cap) on **24 Nov 10:30 UTC**. Its ingest has answered 503 `source_storage_protective_pause` since then.
  - This was forecast in section 8 (V3 reaches 10 GB around 24 Nov); the retirement planned there had not been done.
  - The safeguard worked: the database grew 150–175 MB a day before the pause and under 2 MB in total since. It is 9,703 MB, with about 297 MB left.
- **Impact:**
  - the last complete V3 delivery was 24 Nov 07:22–07:31 (2,964 records accepted, the "2,964 accepted" in the daily summary), and the last accepted batch was at 10:24;
  - **production was not affected**: the Pi's catalogue delivery kept delivering about every 3 hours throughout, the site reads only the catalogue snapshot, and nothing queued on the Pi.
- **Why the emails flapped (`fpd-alert-check`):**
  - "stalled" was measured from the last attempt, with a 45-minute limit shorter than the runner's own 1-hour retry while failing, so every failed attempt "resolved" it;
  - failed attempts carry the last success's counts forward, so the daily summary repeated old figures;
  - a replay of 24 Nov with the old checker gives **22 emails in 11.5 hours** (PROBLEM and RESOLVED every hour); the new checker sends **1** (`replay-old.txt`, `replay-new.txt`).

**1. Alert checker (Pi kit, `producer/fp-discovery-lab/deploy/`, commit `89221c68` on this branch):**
- **Stalled:** no delivery attempt within the runner's own retry interval plus 30 min, which is 45 min healthy and 90 min while backing off.
- **Failing:** two failed attempts in a row. The email gives the last attempt, the last successful delivery, the failures in a row and the age of the delivered data.
- **Recovery:** only after two clear checks in a row. For a delivery problem it also needs a successful delivery after the problem started, so a failed attempt can never send RESOLVED.
- **Reminders:** at most once a day; the daily summary counts as the reminder. When the last attempt failed, the summary shows the last success's figures as that success's, with its time.
- **Catalogue (production) delivery:** the same checks, plus rejected records, a failing recheck poll, and the service enabled but not running (raised at once).
- **Retirement is explicit:** a delivery is retired only when all three hold:
  - it is marked in `/etc/fpd/retired/<unit>`;
  - the unit is disabled;
  - it is not running.

  Its open problems then close once with a RETIRED email (never "resolved"), and it is no longer checked. A unit stopped or failed without the marker is still reported; a marked unit still enabled or running raises `retirement_conflict`. The self-repair never starts a marked unit, and `install.sh` leaves `fpd-v3-prune.timer` off when the marker exists.
- **Unchanged:** immediate PROBLEM emails, quiet hours, the daily summary, the rate limit and the incident state (`/var/lib/fpd-alert/state.json`, survives restarts).
- **Tests:** `deploy/pi-tests/alert-check.test.sh`, 93 pass (55 existing, adjusted for the new rules, plus the 24 Nov replay, stall and recovery, flapping, catalogue parity, retirement, and restart).

**2. V3 retirement, prepared (`findpitches-private\v3-retirement-2026-11-27\`):**
- **Pi (`pi-update\`):**
  - `bash apply.sh --check` is a rehearsal: it checks the kit, the installed checker, the catalogue delivery and the timers, and runs the 93 tests on the Pi. It changes nothing.
  - `sudo bash apply.sh` then:
    1. installs the checker;
    2. writes `/etc/fpd/retired/fpd-v3-delivery`;
    3. runs `systemctl disable --now fpd-v3-delivery fpd-v3-prune.timer`;
    4. verifies, and runs one alert check, which sends one RETIRED email.

    It keeps the previous checker and the unit states in `/root/fpd-rollback-20261127`.
  - It never touches discovery, the catalogue delivery, backups or configuration. Rehearsed off the Pi with stubs: 14/14, including stops on an unknown checker version, a stopped production delivery, a damaged copy, a second run, and undo.
- **Cloudflare (dashboard, `CLOUDFLARE-SCHEDULES.md`):** delete only the cron triggers of the six V3 stage Workers:
  - `acquisition` (`*/15 * * * *`) and `watch` (`0 * * * *`);
  - `enrichment`, `eligibility`, `readiness` and `reconcile` (`* * * * *`).
- **Verified first:**
  - all nine V3 Workers bind only V3's D1, the R2 bucket `findpitches-v3-evidence` and V3 queues;
  - production's only link to V3 is the site's `V3_READY_API` binding to `findpitches-v3-api-shadow`, which has no schedule, is unused in snapshot mode, and stays deployed;
  - the catalogue and monitor have no V3 bindings.

  Done in the dashboard because `wrangler triggers deploy` also rewrites the workers.dev and preview settings of Workers the V3 tooling deployed (section 8: do not redeploy them).
- **Kept:**
  - the V3 database (no delete, truncate, migration or archive) and the R2 bucket;
  - the ingest, API and producer-download Workers;
  - the queues;
  - `/etc/fpd/v3-runner.json` and the Pi's V3 state;
  - `V3_CAPACITY_GUARD_ENABLED`.

  Keep them for at least four weeks.
- **Undo:**
  - **Pi:** `sudo bash undo.sh` restores both; `undo.sh checker` or `undo.sh v3` restores one.
  - **Cloudflare:** add the same cron triggers back (values in `CLOUDFLARE-SCHEDULES.md`).
  - Re-enabled V3 delivery fails again while its safeguard is on: expected.
- **Cost (estimate from published Workers Paid allowances; the invoice was not visible):**
  - V3's 9.7 GB of D1 storage is beyond the account's included 5 GB, about $3.50 a month. That continues until the database is deleted, which needs a separate decision after the four weeks.
  - Its other usage is inside the included allowances: about 4.2 billion rows read and 4.4 million written a month, about 177,000 cron runs a month, and 5.78 GB in R2 against 10 GB free. So stopping the schedules saves little or nothing directly.
  - No paid Serper searches since 13 Oct.
- **Status:** prepared and tested; **not yet applied**. Verification after Chris runs it: `verify-after.mjs <time applied>` (read-only). The baseline from before is in `verify-after-2026-11-27T110026503Z.json`.

## Update, 27 November 2026, 10:10 UTC: FindPitches customer fixes live (mobile homepage width, no Release B links while it is off, US wording)

Approved by Chris after OpenClaw's verification of the 26 November releases. He asked for these three defects only: no other development, and nothing on Mycelium, PitchList or Release B.

**Site (09:55 UTC):** version **`d678ab93-1e94-4b49-92bc-ccb657554c00`** at 100%, from an LF export of `536c71be`. That is branch `findpitches/customer-fixes-2026-11-27` = production source `c3bb115f` + commits `dbc4515c`, `c3c06f99`, `536c71be`.
- **NEW PRODUCTION SOURCE:** build future site fixes on `findpitches/customer-fixes-2026-11-27`.
- **Release:** no binding or setting changed (`compare-versions` clean). Five static files changed: `index.html`, `shell.js`, `pages/index.js`, `pages/opportunity.js`, `pages/seo.js`.
- **Rollback:** `npx wrangler@4 versions deploy "c794f34a-aeed-4cd4-84c1-09daa928e590@100%" --name findpitches-v3-customer-production --yes`.

**1. Mobile homepage overflow:**
- **The cause was not the reel.** `.col.up` is 2,308 px wide but is clipped by `.reel` (`overflow:hidden`).
  - The page was widened to 722 px by the "Coming up" country row `.tabs`: 8 buttons in one 706 px row. As a flex item of `.bhead`, it could not shrink below its content.
  - It now fits the screen and scrolls sideways within itself (`max-width:100%; overflow-x:auto`, buttons `flex:none; white-space:nowrap`). It is unchanged on wide screens.
- **A second, 1 px overflow at 320 px (with a scrollbar):** the open FAQ question's "+" marker was stretched to the height of a two-line question, and its 45° turn reached past the edge. It now stays one line tall (`align-self:flex-start`).
- Nothing is hidden page-wide; the reel and its animation are unchanged.
- **Real browser (headless Chrome), document width equals client width:**

  | Viewport | Client width | Document width | Before (document) |
  |---|---|---|---|
  | 320 | 305 | 305 | 722 |
  | 375 | 360 | 360 | 722 |
  | 390 | 375 | 375 | 722 |
  | 768 | 753 | 753 | 753 |
  | 1440 | 1425 | 1425 | 1425 |

  Phone emulation at 320 and 390 also fits. The last country is reachable by scrolling the row, and the reel animation runs at every width.

**2. Links to unreleased pages:**
- **Verified as Release B:**
  - the seven destinations are Release B's direct-submission pages (`SUPPLY_PAGES`) and organiser legal documents (`LEGAL_PAGES.on`);
  - the Worker returns 404 for them unless `V3_DIRECT_SUBMISSIONS` is on;
  - every link to them was already marked (`supply-only`, `data-track="advertise_cta"`, `advertise-band`) and hidden by CSS under `data-supply="off"`.

  Hidden links were still in the HTML and the rendered DOM, so link checkers and crawlers followed them.
- **Fix, using the same switch:**
  - while it is off, the Worker removes the address from any link to those pages in served HTML (`withoutSupplyLinks`);
  - the links the browser draws (nav, footer, listing and SEO page promos) get no address (`FP.supplyHref`);
  - each link keeps its place and stays hidden;
  - with the switch on, nothing is removed.
- **Verified in production:** 0 links to them on `/`, `/finder.html`, `/uk/`, `/us/`, a listing page, pricing, organisers, privacy and terms, and nothing visible without an address.
- **Verified locally with the switch on:** the pages return 200 and every link is back (the homepage links to all seven).
- Release B's prepared pages and code are untouched and still 404 in production.

**3. US country wording:** the homepage country list said "ZIP Code · miles · USD" for the US, which has no postcode or distance search.
- A live country without radius search now shows its search, "Place or state · USD". This is the same, already translated wording as the US search box.
- The UK is unchanged ("Postcode · miles · GBP"), and coming-soon countries are unchanged.
- Automatic switching is unchanged: a ZIP Code switches to the US and a UK postcode back, both checked in a real browser.

**Tested before release:**
- the exact Worker and static files run locally in Node (in-memory customer database, a copy of the live snapshot, no secrets), checked with the switch off and on;
- site suite 660/669, with the same 9 failures as the production source `c3bb115f` run the same morning;
  - the 9th, "deliveries survive failures" (Release B delivery retries), started failing on the unchanged production source between 26 and 27 November. It depends on the date or time, not on this change.

**Unchanged in production:**
- the 20 baseline paths, including Release B's 404s;
- Kent 49, ME15 6DA within 25 mi 62 (same IDs) and US "Texas" 145, identical before and after;
- the UK postcode search in the browser: 62 results, nearest first, 8 map pins;
- the Pro fix, privacy 1.0 and health `production_public`;
- the 10:00 hourly PitchList export ran on the new version (`unchanged`, as at 08:00 and 09:00).

**Evidence:** `findpitches-private\customer-fixes-2026-11-27\`:
- `deploy-site-fixes.sh` and its logs;
- `fix-check.mjs`, `local-site.mjs`, `measure*.mjs`;
- `browser\local-off*`, `local-on*`, `prod-d678ab93*`;
- the suites.

## Update, 27 November 2026, 08:45 UTC: PitchList search fixes live (failed searches say why; "1 mile")

Approved by Chris: "Approved to fix the two remaining PitchList postcode search defects only". Nothing else changed: the FindPitches site and the catalogue are untouched.

**PitchList (08:38 UTC):** Pages deployment **`07191138`** of `pitchlistuk`, from an LF export of `4f706520` (branch `pitchlist/uk-postcode-towns` = live `9d7a589d` + the two fixes). Same bindings. Only `database.js` (public and src copies), its cache version (`database.js?v=20261127-1`) and tests changed.
- **1. A failed search says why instead of staying on "Searching…".** Every search the page starts now catches its error: the form, "load more", "Sign out" and the page load. The page shows:
  - **Postcode not found:** "We could not find that postcode. Check it, or search by county or keyword." (the API's 400);
  - **Postcode search unavailable:** the API's 503 message when postcodes.io cannot be reached;
  - **Pitch finder unavailable:** "The pitch finder could not be reached just now. Please try again shortly." This covers no network and a non-JSON error page. The page-load path keeps its earlier wording for other errors.

  The previous search's district notice is cleared, and the next search works normally.
- **2. "1 mile":** distances read "About 1 mile", "1 mile from …" and so on; every other number keeps "miles".
- **Tested in a real browser** (headless Chrome, throwaway profile, desktop and 390 px):
  - first on the exact build served locally (`wrangler pages dev`, local bindings, no secrets, seeded with a copy of the live export), then in production;
  - **outages were simulated in the browser only:** DevTools answered the page's own search request with the API's 503, a 502 HTML page, or no network;
  - **all checks pass in production:** unknown postcode (form, page address, phone), lookup outage, finder unreachable, recovery afterwards, "About 1 mile" for CM1 1HE with plurals kept, ME15 6DA 62, Kent 52, shortlist, no page errors.
  - The first production run, about a minute after deploying, received the previous HTML once while the deployment spread across the edge; `/find-pitches` is not cached (`max-age=0`, `DYNAMIC`). The re-run was clean.
- **Unchanged:**
  - the 7 page statuses, the legal pages and 700 listings, before and after (listings that ended on the 26th have dropped off);
  - Kent results identical, and ME15 6DA within 25 mi identical (62, same IDs and distances);
  - previews locked, and the checkout choice and tick boxes present;
  - suite 513/515: the same 2 failures as the live release.
- **Not changed (outside the approval):** after an error, the summary tiles still show the previous search's counts.
- **Rollback:** Pages → pitchlistuk → Deployments → `73086fb3`, or redeploy an LF export of `9d7a589d`.
- **Evidence:** `findpitches-private\uk-postcode-geo-2026-11-26\deploy\` (`deploy-pitchlist-fix.sh`, `plfix-*`, `pitchlist-fix-check.mjs`, `browser\local-4f706520*`, `browser\prod-07191138*`).

## Update, 26 November 2026, 23:15 UTC: UK postcode search live on FindPitches and PitchList; town-level locations in the catalogue

Approved by Chris ("Approved for production deployment"). He approved:
- all 12 unsupported coordinate corrections, keeping the listings;
- the narrower region-wide rule: genuine venue and town points kept, generic region and county centres never used for distance or the map;
- the documented deploy order, with a verified restore point first;
- a browser check, and district fallbacks marked as approximate origins.

The approval also said: no other development, and nothing on Mycelium or Release B. This supersedes the customer-site version, the catalogue version and the PitchList deployment in the 16:00 update below.

**1. Catalogue (19:38 UTC):** Worker `findpitches-catalogue` runs **`7d3f882b-1049-4bf4-a381-f3b6df9a41a6`**, from an LF export of `2dd77684` (branch `findpitches/catalogue-towns` = live source `d58a4fb2` + the town step). The only new setting is `CATALOGUE_TOWNS_ENABLED=true`.
- **Before:**
  - D1 bookmark `00000b4a-00000000-0000512f-ec0bb382a73bd085031f779f97fa5763` (19:37 UTC; time travel confirmed active).
  - Every listing's coordinates and content hash were saved (`coordinates-before.json`, 9,062 rows), checksum-verified on D:.
- **What it does:** on the existing 30-minute schedule, it reads each published UK listing once:
  - a postcode in its text first;
  - otherwise an Ordnance Survey Open Names settlement through postcodes.io, confirmed by county or region, or unambiguous on its own (cities, towns, villages, suburbs).
  - It stores the town or postcode point in the listing's own coordinate fields, so it survives rebuilds and reaches PitchList through the hourly export.
  - Each answer is cached in `catalogue_meta` (`geo:place:` / `geo:postcode:`), so no name is looked up twice. There are at most 40 lookups and 100 listings a run.
  - Every change logs a `geo` listing event that keeps the previous coordinates (`was`).
- **Fill (20:00–22:30 UTC, six runs):** all 582 UK listings read, **0 differences from the dry run, listing by listing**.

  | Precision | Before | After |
  |---|---|---|
  | town | 0 | 302 |
  | postcode | 0 | 28 |
  | place | 40 | 20 |
  | area | 69 | 74 |
  | region | 1 | 1 |
  | none | 472 | 157 |

  - **Outcomes:** town 302, postcode 28, no location 91, county only 66, region-wide 75, ambiguous 10, unresolved 9, conflict 1.
  - **Corrections:** the 7 unsupported FindPitches points were cleared and generic region-centre points became `area`.
  - **No collateral change:** 343 coordinates changed, all on published UK listings and each with its log entry. No venue or address point changed, and no listing was added or removed.
- **Rollback:**
  - `npx wrangler@4 versions deploy "e3462897-a658-4cf1-bc40-52c03373b8ee@100%" --name findpitches-catalogue --yes`, or switch the step off with `CATALOGUE_TOWNS_ENABLED=false`. Points already written stay; older site and PitchList code ignore them.
  - To put the older coordinates back exactly, `findpitches-private\uk-postcode-geo-2026-11-26\restore-older-coordinates.mjs <LF export of 2dd77684>` writes the SQL from the change log. It was tested on real data and reproduces the saved coordinates and hashes exactly. Applying it is a production data change: bookmark first, Chris decides.

**2. FindPitches site (22:52 UTC):** version **`c794f34a-aeed-4cd4-84c1-09daa928e590`** at 100%, from an LF export of `c3bb115f` (branch `findpitches/uk-postcode-search` = production source `37aa9e40` + postcode search).
- **Release:** no binding or setting changed (`compare-versions` clean). Four static files changed: `finder.js`, `shell.js`, `finder.html`, `index.html`.
- **What it does:**
  - **UK postcode as the origin:** typed in the place box, it becomes the search origin. Any spacing or case is accepted; a partial postcode, or a full one postcodes.io doesn't know, uses its district centre.
  - **Results:** a radius filter, nearest first by default, with "about N mi" straight-line distances.
  - **Map:** the same placed listings, drawn as lighter approximate pins under a "Town or postcode (approximate)" legend, with the radius circle.
  - **District fallback:** it says "CM1 1HE wasn't found, so this searches from the centre of the CM1 postcode district, an approximate starting point".
  - **Errors:** an unknown postcode gives 400 `postcode_not_found`; an unreachable lookup gives 503 `postcode_lookup_unavailable`.
  - **Homepage:** the UK box reads "Postcode or town" with the distance selector.
- **Incident during release:** the first upload, `5fdbeaa3`, was at 100% from 22:36:25 to 22:40:37 UTC, when I rolled it back to `b0143abb`.
  - **What broke:** the finder always sends its distance (default 50 mi) for a market with radius search, so every UK search without a postcode (county, town, keyword, empty) was refused with "Search didn't work". The browser check found it.
  - **Fix:** `c9dc38d7`. Without a postcode, the UK ignores the distance and nearest-first, exactly as before; other markets still refuse them. A test that fails on `5fdbeaa3` and passes now was added.
  - **Second upload:** `bcc158ba`, the fixed code, was at 100% for about a minute (22:48:18–22:49:11) and rolled itself back. That was caused by a fault in my check script (`curl | grep -q` under `pipefail`), not the site; the script now downloads before checking.
  - **Third upload:** `c794f34a` passed every gate.
- **Rollback:** `npx wrangler@4 versions deploy "b0143abb-56cb-46de-b8d0-136fef2419f0@100%" --name findpitches-v3-customer-production --yes`. That is the export release without postcode search; the hourly export keeps running.

**3. PitchList (22:37 UTC):** Pages deployment **`73086fb3`** of `pitchlistuk`, from an LF export of `9d7a589d` (branch `pitchlist/uk-postcode-towns` = live release `6c7e31e3` + this change). Same bindings.
- **Distance points:** town and postcode points from FindPitches now count for distance search, recorded as `findpitches-town` and `findpitches-postcode`. Region-wide points never count within a radius.
- **Corrections:** 12 unsupported PitchList coordinates are removed (OPP-00702, 00533, 00532, 00560, 00739, 00740, 00510, 00635, 00714, 00657, 00193, 00251); the listings stay.
- **Wording:**
  - distances read "About N miles from searched postcode (straight line, town-level location)";
  - the district fallback gives the same approximate-origin notice as FindPitches;
  - an unknown postcode (400) and an unreachable lookup (503) are told apart.
- **Script:** `database.js?v=20261126-1`.
- **Rollback:** Pages → pitchlistuk → Deployments → `d704c995`, or redeploy an LF export of `6c7e31e3`. The deploy script does that automatically on a failed check.

**4. Verified live (23:07 UTC), anonymous only:**
- **Representative searches:** every one equals the dry-run forecast exactly on both sites. FindPitches answered `radius_unavailable` before.

  | Postcode | FindPitches 25 / 50 mi | PitchList before → after, 25 / 50 mi |
  |---|---|---|
  | ME15 6DA | 62 / 126 | 1 / 24 → 62 / 132 |
  | TN8 5JT | 41 / 143 | 22 / 26 → 46 / 151 |
  | CT1 2EH | 22 / 80 | 2 / 4 → 23 / 83 |
  | BN1 1EE | 19 / 88 | 2 / 23 → 20 / 94 |
  | RH12 1HR | 43 / 102 | 4 / 26 → 46 / 110 |
  | TN34 1QR | 29 / 76 | 0 / 5 → 29 / 79 |
  | CM1 1HE (not a real postcode; CM1 district) | 34 / 95 | 0 / 27 → 34 / 104 |
  | CO1 1JN | 26 / 65 | 0 / 10 → 26 / 69 |
  | SS1 1AA | 47 / 91 | 1 / 24 → 47 / 98 |

- **Coverage:**
  - FindPitches distance search and map: 0 → 350 of 582 UK listings.
  - PitchList distance search: 79 → **379** of 703, per an offline replay of the live export with PitchList's own rules.
- **Unchanged:**
  - **FindPitches:**
    - its 582 UK listing IDs are identical (hash `a885bb87…`);
    - 10 non-postcode searches (Kent 49, Essex 35, West Sussex 4, Brighton 9, London 20, Wales 13, "market" 314, festivals 8, food 133, all 582) give identical results, totals and filter counts, and now also show map pins;
    - those searches give the same results when the finder's distance is sent;
    - the 16 baseline paths return the same statuses, and anonymous pages show 0 paid fields.
  - **PitchList:**
    - it serves 703, and both its old and new code give identical IDs on the live export;
    - Kent 52, Essex 37, "market" 528, "food" 270 and category 33 are identical;
    - its 7 pages return the same statuses, and previews are locked.
  - **Accounts and billing:** sign-in-only routes (alerts, saved) still answer 401 to anonymous visitors, the plans endpoint and pricing answer, and the Pro fix is present. No subscriber data was read.
- **Browser check** (headless Chrome, throwaway profile, desktop and 390 px phone; screenshots in the evidence folder):
  - homepage "Postcode or town" with the distance selector;
  - ME15 6DA within 25 mi: 62 results, nearest first, "about 4 mi", "about 14 mi" and so on;
  - map: 8 approximate pins (4 numbered), radius circle and legend; a pin opens its listing;
  - CM1 1HE and "ME15 6" show the approximate district origin, and ZZ9 9ZZ shows "Postcode not found";
  - Kent, Maidstone and the empty finder behave as before;
  - no horizontal scroll at phone width, and no page errors.
  - PitchList: distance wording, the district notice and phone width all correct.
- **Hourly sync keeps running:** 20:00 `updated=14`, 21:00 `updated=114`, 22:00 `updated=140`, 23:00 `updated=75`. Together that is 343, exactly the catalogue's changes.
- **Tests:**
  - catalogue 83/85 and site 661/669: only the failures that already exist on the live code;
  - PitchList 513/515: the same 2 as the live release.

**Left to note:**
- **Pre-existing PitchList defect, not fixed (out of scope):** submitting an unknown postcode through the form leaves "Searching…" on screen, because `runSearch()` from the form submit has no `.catch`. The API message is right but never shown. Live did the same before this release. It is a one-line fix if wanted.
- **Cosmetic:** PitchList prints "About 1 miles" for one mile.
- **Not placed:** 232 FindPitches UK listings have no point:
  - 91 without a location;
  - 66 county-only and 75 region-wide, by design;
  - 10 ambiguous, 9 unresolved and 1 conflict.

  They are still found by county, keyword and Any distance.
- **Northern Ireland:** town names can't be matched (Open Names covers Great Britain); Northern Ireland postcodes in a listing's text are used.
- **Shared pins:** listings in one town share one numbered pin.
- **Evidence:** `findpitches-private\uk-postcode-geo-2026-11-26\deploy\` (captures, logs, browser screenshots, `compare-live.json`, `verify-catalogue-complete.json`). Backups: `D:\FindPitches-Backups\2026-11-26-uk-postcode-search\` (`uk-postcode-search-live.bundle`, restore point, evidence; checksums verified).

## Update, 26 November 2026, 16:00 UTC: FindPitches → PitchList UK catalogue sync live; PitchList legal release live

Approved by Chris: "Approved to deploy the FindPitches → PitchList UK catalogue synchronisation". The conditions were:
- a dedicated catalogue namespace;
- the postcode-radius rules unchanged, with no invented coordinates;
- county and Any distance search kept;
- no recency-based "high confidence";
- deployment in the documented order.

This supersedes the customer-site version and rollback in the 13:36 update.

**1. PitchList release (about 14:57 UTC):** Pages deployment **`d704c995`** of project `pitchlistuk`, from an LF export of `6c7e31e3`.
- That commit is branch `pitchlist/release-2026-11-26` (worktree `PitchListUK-plsync`), which is:
  - `pitchlist/catalogue-sync`, the reader;
  - plus `pitchlist/legal-compliance`, with the legal pages rebuilt from the published documents.
- `/privacy` and `/terms` are version 1.0, effective 26 November 2026, with the business identity and no draft banner.
- The checkout script loads with the business-or-consumer choice.
- Until the first export, search served PitchList's own 290 listings, unchanged.
- **Rollback:** Cloudflare dashboard → Pages → pitchlistuk → Deployments → `7f359dff`. This removes the legal release and the reader together.
- **Evidence:** `findpitches-private/pitchlist-release-2026-11-26/`.

**2. FindPitches export (15:01 UTC):** customer-site version **`b0143abb-56cb-46de-b8d0-136fef2419f0`** at 100%, from an LF export of `c8bbe3dd` on `findpitches/direct-submissions`.
- It is Release A plus `platform/findpitches-v3/pitchlist-export.mjs`.
- `compare-versions`: the live configuration plus exactly one binding, `PITCHLIST_CATALOGUE_KV`. That binding points to the new, dedicated namespace `findpitches-pitchlist-catalogue` (`abef86d0078c4b0cad1028e79c0e6c16`). FindPitches has no access to PitchList's access-token namespace.
- No static files changed. The 16 baseline paths are unchanged.
- **How it runs:**
  - The existing 5-minute cron runs the export once an hour, at hh:00–hh:04.
  - It reads the same GB snapshot findpitches.com serves, and writes `findpitches:uk:catalogue` (schema `findpitches-pitchlist-export-v1`) only when the content changed.
  - Each run logs one `pitchlist_export` row in `customer_operation_events`: `exported:…`, `unchanged`, `upstream_unavailable`, `refused_…` or `write_failed`.
  - A missing, stale or invalid snapshot, fewer than 100 rows, or a drop of half or more leaves the last good export untouched.
- **How PitchList uses it:**
  - PitchList reads the export (edge cache 5 minutes) and merges it with its own listings.
  - FindPitches listings that match a PitchList listing (same application or source link) keep the PitchList `OPP-…` ID and its rating.
  - Ended listings are dropped at request time.
  - If the export is missing, older than 7 days, under 100 rows or the wrong schema, PitchList serves its own listings exactly as before.
- **Coordinates:**
  - Only coordinates FindPitches proved at venue, address or place level are used.
  - Otherwise PitchList keeps its own location for a matched listing.
  - No coordinates are derived, and no county centroid is treated as a location.
- **Ratings:** FindPitches-only listings have no rating; none is derived from check dates.

**3. First sync (16:00:43 UTC), verified:**
- **The export:** 582 listings (`exported:582:added=582,…`), from the 16:00:02 snapshot.
- **pitchlist.uk serves 703 listings**, exactly the number an offline replay of that export against PitchList's listings gives. The 14:00 dry run predicted 702; the extra one is a listing FindPitches added since.
  - **581 from FindPitches.** 130 of them refresh a PitchList listing under its `OPP-…` ID; 451 are FindPitches-only and unrated.
  - **122 PitchList-only.**
  - **Not served:** 34 PitchList listings that have ended. Four undated PitchList IDs (`OPP-00311`, `OPP-00245`, `OPP-00503`, `OPP-00655`) are now served under the ID of the same listing (`ent_7c7c…`, `OPP-00475`, `OPP-00504`, `OPP-00654`).
  - All other 252 current PitchList IDs are unchanged. Saved shortlists live whole in the visitor's browser, so they are unaffected.
- **Search source:** "findpitches.com catalogue and PitchList listings", updated 16:00:02 UTC.
- **Previews:** application and source links are empty and locked on all 50 preview rows. No ended listings are served.
- **County:** "Kent" returns 52 listings, 200. PitchList's own listings had 7 that mention Kent.
- **Postcode** (ME15 6DA): Any distance returns 703, 200. Within 50 miles returns 24, all at exact, place or area precision.
- **Radius coverage:** 79 current listings can be found by postcode radius, the same as before.
  - One FindPitches-only listing has proved place coordinates.
  - The two folded-in IDs that had them (`OPP-00311`, `OPP-00245`) are still covered through the listing that replaced them.
- **Tests on the deployed commits:** FindPitches export 5/5, PitchList reader 5/5. These include: an unavailable, stale, empty, wrong-schema, shrunken or too-small upstream never replaces the last good export.
- **No other changes:** FindPitches health is `production_public` and the billing plans endpoint answers. PitchList's 7 pages return the same statuses as before.
- **Hourly runs:** the 17:00 run (17:00:43 UTC) logged `unchanged`: the catalogue had not changed, so nothing was written and the 16:00 export stays. That is two consecutive scheduled runs, and the repeat is idempotent.
- **Cloudflare sign-in:** the command-line sign-in failure (16:03 UTC) was temporary; it worked again from about 16:45.

**Rollback:**
- **FindPitches:** `npx wrangler@4 versions deploy "1e03920a-fe42-41ac-b710-cf514d81581d@100%" --name findpitches-v3-customer-production --yes`. That is Release A without the export.
  - The export then stops updating.
  - PitchList keeps serving the last export until it is 7 days old, still dropping ended listings, then serves its own listings.
- **PitchList:** Pages → Deployments → `7f359dff`, as above.
- At 16:03 UTC the command-line Cloudflare sign-in began failing with "Unable to authenticate request" (it worked at 16:02). Both rollback targets were confirmed earlier today from the deployment records. If the command-line rollback fails, run `npx wrangler login` first, or use the dashboard: Workers → findpitches-v3-customer-production → Deployments.

**Limitations:**
- Most FindPitches listings (484 of 703 served) have no proved coordinates. Postcode-radius search does not find them. County, keyword and Any distance search do.
- The 451 FindPitches-only listings show no rating.
- Organiser contact-only listings (Release B) are not in the FindPitches catalogue, so they do not sync.
- **Left to Chris** (browser checks):
  - PitchList "Start free trial": the choice and tick box are required, then it opens Stripe's page; stop there.
  - Browser storage holds no attribution or analytics-session keys.
  - A search and a checkout click still record anonymous events.
- **Evidence:** `findpitches-private/pitchlist-sync-2026-11-26/`:
  - `first-export.json`, `live-verify-result.json`, `live-radius-result.json`;
  - deployment logs, `compare.txt`, and `PLAN.md` (dry run).

## Update, 26 November 2026, 13:36 UTC: Release A live (published privacy notice and terms); homepage wording and static caching fixed

Approved by Chris: "lets get those 3 ticked off". He confirmed the privacy notice and terms are approved for publication with effective date 26 November 2026, and that the hello@findpitches.com inbound test arrived. This supersedes the customer-site version and rollback in the earlier 26 November updates.

**The production source has moved.** Release A was built from branch `findpitches/direct-submissions` (worktree `PitchListUK-direct`), commit `a3ace5c7`, not from this branch.
- Future customer-site fixes must be built on that branch.
- Production's static files are now LF, because Release A was uploaded from an LF export. Deploy from LF exports again.

- **13:18 UTC, two audit fixes:** version `c5db8ee6`, from `00d207e7` on this branch.
  - The homepage describes search as it works: "Place or county/state" and "Town or county/state". The "ME15 6" example, the postcode, distance and "near you" claims, and the FAQ's "postcode or ZIP Code" wording are gone. The ZIP country switch is unchanged.
  - Static files now carry one `Cache-Control` (`public, max-age=0, must-revalidate`, with an ETag), not "…, private, no-store". Pages and the API keep `private, no-store`.
  - Gates: 3 changed assets, a small Worker change, identical settings. Evidence: `findpitches-private/copy-cache-release-2026-11-26/`.
- **13:36 UTC, Release A:** version **`1e03920a-fe42-41ac-b710-cf514d81581d`** at 100%, from an LF export of `a3ace5c7`.
  - It contains everything above (Pro fix, rate limits, wording, caching) plus the compliance release in `docs/legal/RELEASE-PLAN.md`:
    - privacy notice and terms 1.0, effective 26 November 2026, at `/privacy/` and `/terms/`, linked from the footer;
    - the business-or-consumer choice and tick boxes before checkout;
    - contract confirmation emails;
    - the 14-day cancellation for consumers only;
    - the `/ops/inbox` reports inbox;
    - keyed rate limits and retention.
  - Phase 2 is off (`V3_DIRECT_SUBMISSIONS` absent). The organiser documents remain drafts (1.0-draft.2) and are not served.
  - Before it:
    - D1 bookmark `00003a3a-00000000-0000512f-01b1ccdd3110bcce099e574862fdb87c`;
    - migrations 0003–0006 applied to `findpitches-v3-customer-production` (all additive);
    - secrets `V3_RATE_LIMIT_SECRET` (new random value, held in `findpitches-private/release-a-2026-11-26/production-secrets.env`) and `V3_ADMIN_EMAILS` set on the version only.
  - `compare-versions`: exactly the five expected new bindings.
  - The first switch to 100% (13:34) rolled itself back because the script's own baseline comparison mixed CRLF and LF. The statuses were identical, and every other check passed. The same verified version was switched again at 13:36 with that comparison fixed.
  - Checks after the switch:
    - `/privacy/` and `/terms/` are 200, version 1.0, no draft banner, with identity and `hello@`;
    - `/organiser-privacy/`, `/submission-terms/` and `/advertise-a-pitch/` are 404;
    - the 15 baseline paths return the same status as before;
    - footer links, the Pro fix, the pricing choice, the homepage wording and static caching are all present;
    - new rate-limit counters are keyed (`k1:`).
- **Rollback:** `npx wrangler@4 versions deploy "c5db8ee6-7293-4c8b-8d48-54fb3506fbda@100%" --name findpitches-v3-customer-production --yes`. That returns to all four fixes, without the compliance release. The migrations stay: they are additive, and the older code ignores them.
- **Left to Chris:**
  - email the existing subscriber (template in `RELEASE-PLAN.md`);
  - check pricing ("Try Pro": summary, choice, tick boxes; stop at Stripe);
  - submit one test report and check `/ops/inbox` and the `listings@` email;
  - Stripe public details;
  - the ICO self-assessment.
- **Within the hour:** `customer_operation_events` should show `retention`.
- **Next releases, each needing approval:** PitchList (the same published documents on pitchlist.uk), then Release B.
- **Evidence:** `findpitches-private/release-a-2026-11-26/`.

## Update, 26 November 2026, 12:01 UTC: rate-limit fix live

Approved by Chris ("approve production deploy"). Customer site only. This supersedes the customer-site version and rollback in the 11:04 update below.

- **Problem** (OpenClaw audit): every non-asset request shared one 120-a-minute allowance per IP. Page views, crawling, a shared network or a page's own API calls could use it up. After that, pages and pricing were refused with raw JSON and no `Retry-After`.
- **Fix:** commit `a22371b8` on this branch, a cherry-pick of `50403baf` from `findpitches/fix-rate-limit`. Only `customer-worker.mjs` and `customer-security.mjs` changed, plus the test `tests/findpitches-v3/rate-limit.test.mjs`.
  - Allowances per IP:
    - page views (GET or HEAD outside `/api`, `/ops`, `/preview` and `/assets`, including the sitemap and robots.txt): 300 a minute;
    - the API and all writes: 120 a minute, as before, but no longer used up by page views;
    - `GET /api/v3/billing/plans`: its own 120 a minute.
  - Login, sign-in link, checkout and billing limits are unchanged. There is no user-agent exemption.
  - Every 429 carries `Retry-After`: a small noindex HTML page for a browser navigating, the existing JSON for scripts.
- **Customer site:** Worker `findpitches-v3-customer-production` now runs **`70ef207e-024b-49e1-b640-c66e087197b8`** at 100% (since 12:01:08Z). It was uploaded from this worktree at `a22371b8`.
- **Gates before the switch:**
  - no site files changed;
  - the Worker bundle went from 374.67 to 376.36 KiB, server code only;
  - all 21 bindings and the runtime settings are identical.
- **Checks after the switch:**
  - 15 baseline paths, including pricing and a listing, return the same status as before;
  - normal pages carry no `Retry-After`;
  - the Pro-fix files are unchanged.
  - The 429 responses themselves were verified on staging (real runtime) and in the tests; they were not triggered in production.
- **Rollback:** `npx wrangler@4 versions deploy "bdf5c55b-1ab0-4738-b9ce-c5440e9994f4@100%" --name findpitches-v3-customer-production --yes` (back to the Pro fix alone). There is no data change to undo.
- **Release A** already carries this fix (`ddcdb681`). Its rollback target is now `70ef207e` (`8e002e1b`).
- **Evidence:** `findpitches-private/rate-limit-release-2026-11-26/`.

## Update, 26 November 2026, 11:04 UTC: Pro availability fix live on listing pages

Approved by Chris ("deploy"). Customer site only. This supersedes the customer-site version and rollback in the 20 November update.

- **Problem** (OpenClaw production audit, 26 Nov): listing pages sometimes said "Pro isn't available in the UK yet".
  - The apply box was drawn before the plans had loaded, and was never redrawn.
  - A failed plans request (for example a 429) was treated as "no Pro".
- **Fix:** commit `b2340deb` on `findpitches/fix-pro-availability`, fast-forwarded into this branch.
  - `shell.js`: `state.proStatus` distinguishes loading, failed, yes and no.
  - `pages/opportunity.js`: redraws the apply box and the phone button when `FP.plansReady` settles.
  - `locales.js`: French and German for the two new lines.
  - Test: `tests/findpitches-v3/pro-availability.test.mjs` (7/7).
  - Unchanged: pricing, plans, checkout, Stripe, rate limiting and all Worker code.
- **Customer site:** Worker `findpitches-v3-customer-production` now runs **`bdf5c55b-1ab0-4738-b9ce-c5440e9994f4`** at 100% (since 11:03:41Z). It was uploaded from this worktree at `b2340deb`, and the version message names the commit.
- **Gates before the switch:**
  - exactly three changed assets;
  - the Worker bundle (374.67 KiB) is identical to `d940ed14`'s;
  - all 21 bindings and the runtime settings are identical.
- **Checks after the switch:**
  - the three files are served byte for byte as committed;
  - 14 baseline paths return the same status as before;
  - `/health` reports `production_public`.
- **Line endings:** this worktree's scripts are CRLF, and production has served them that way since October. Uploading from here kept the change to three files. An LF export would have rewritten the line endings of nearly every asset.
- **Rollback:** `npx wrangler@4 versions deploy "d940ed14-419f-4000-90f5-6fb70a0a0bca@100%" --name findpitches-v3-customer-production --yes` returns to the crawler-page version.
- **Release A now carries this fix** (approved by Chris, 26 Nov): commit `3baad65b` on `findpitches/direct-submissions`, cherry-picked from `b2340deb`.
  - The one `shell.js` conflict is resolved: the organiser-listing branch uses the same four states, and a test covers it.
  - Release A's rollback in `docs/legal/RELEASE-PLAN.md` is now `bdf5c55b`. Rolling back to `d940ed14` would remove the fix.
  - Release A itself is still not deployed.
- **Still open, not part of this fix:** rate limiting (120 non-asset requests a minute per IP) can still make the plans fail under heavy load. Visitors now see "We couldn't load the Pro details just now" with Try again.
- **Rate-limit fix (approved by Chris, built and tested, NOT in production):** commit `50403baf` on `findpitches/fix-rate-limit`, from `7ea4aaaa`.
  - Allowances per IP: page views (including the sitemap and robots.txt) 300 a minute; the API and all writes 120 a minute, as before but no longer used up by page views; pricing (`GET /api/v3/billing/plans`) 120 a minute.
  - Every 429 carries `Retry-After`: HTML for a browser navigating, JSON for scripts.
  - Release A carries it as `ddcdb681`. The limiter keeps its keyed-HMAC identifiers, and the secret is passed to all three allowances.
  - Staging runs Release A `ddcdb681` as `05a2d43a` (rollback `7d8c77e1`). Its 429 responses were checked on staging.
  - Production deploy still needs Chris's approval. Rollback would be `bdf5c55b`. Once it is deployed, Release A's rollback target becomes the new version.
- **Evidence:** `findpitches-private/pro-availability-hotfix-2026-11-26/`.

## Update, 25 November 2026, 13:05 UTC: direct submissions phase 1 LIVE in the catalogue (dormant)

Approved by Chris. Catalogue only.

- **What changed:**
  - Migration `0004_direct.sql` applied to D1 `findpitches-catalogue` (12:24Z). Two nullable columns, empty on all rows.
  - Worker `findpitches-catalogue` now runs **`e3462897-a658-4cf1-bc40-52c03373b8ee`**, built from an LF export of `d58a4fb2`.
- **Not changed:** the site (`d940ed14`), the monitor, the customer DB, billing and Mycelium. No production direct secret: the direct pipeline is closed, and every `/direct/*` route and direct delivery returns 401.
- **Verified:**
  - The 12:30 rebuild on the old Worker after the migration was normal.
  - The 13:00 rebuild on the new Worker was normal, and a live Pi delivery (12:59–13:01Z) was processed: 2 new US listings.
  - Counts change only as that delivery explains: site 2,885 → 2,888.
  - The Infinite Renewables URL is unchanged (200, `index,follow`, locked for anonymous visitors).
  - Search and sitemap are unchanged (2,856 URLs); there are no paid-field leaks.
  - The KV snapshot has no item with direct fields.
- **D1 restore point** (before migration): `000009d8-00000000-0000512e-04957d2cd2313a4724a1beddf1b260c1`.
- **Rollback (Worker only):** `npx wrangler@4 versions deploy "3a7c3847-7270-49b5-8d27-f7f320e6e3ac@100%" --name findpitches-catalogue --yes`. The columns stay.
- **Evidence:** `findpitches-private\direct-submissions-phase1-production-2026-11-25\RECORD.md` and its captures.
- Section 1's catalogue version, and the version in the 17 November update, are superseded by `e3462897`.

## Update, 25 November 2026, 12:00 UTC: direct submissions phase 1 built and verified on staging (nothing in production)

Chris approved the direct-submissions design and authorised phase 1 in development and staging only. **Production is unchanged:** catalogue `3a7c3847`, site `d940ed14`, no migration, no secret.

- **Code.**
  - Branch `findpitches/direct-submissions` (local only), worktree `C:\Users\ChrisT\PitchListUK-direct`. Commits `2d97dcf6`, `0fb7bf32` and `d58a4fb2`, based on `9fc47cd4`.
  - Backup: `D:\FindPitches-Backups\2026-11-25-direct-phase1\` (bundle verified; refresh it after further commits).
- **What it adds.**
  - **The `direct` pipeline:** a third catalogue pipeline, with its own token `CATALOGUE_DIRECT_TOKEN`, for organisers' own listings approved by an administrator. It is dormant until that token is set.
  - **Optional `details`:** description, terms, facilities, availability, and a subscriber-only enquiry contact.
  - **Revision-ordered, idempotent delivery:** per-record receipts, plus `/direct/status`, `/direct/candidates` and `/direct/flags`.
  - **Takeover of an existing listing:** keeps its id, URL and identity keys.
  - **Cross-pipeline duplicate guard:** a strong match needs a decision, and a discovered twin is not listed again.
  - **Protection from automated change:** direct listings are never source-checked and never re-judged by assess().
  - **Rollback self-repair at the next rebuild.**
- **Schema.** Migration `0004_direct.sql` adds two nullable columns (`details` and `origin_revision`). It is pending in production and applied on staging.
- **Regression.**
  - `operations/findpitches-catalogue/regression-fingerprint.mjs` on real data is identical to `9fc47cd4` on all 16 checkpoints: rows, snapshot bytes, free and paid site rows, and searches.
  - The suites show only the failures that already existed on `9fc47cd4`:
    - catalogue 76/78: two date-dependent UK count tests
    - V3 591/599: environment and date failures.
  - 11 new tests pass.
- **Staging.** Catalogue `findpitches-catalogue-staging` now runs `ed2b766d` (`d58a4fb2`) with a staging-only direct token.
  - The rollback baseline `e70ded55` is the production code.
  - 28 scenario checks pass: 18 forward, 4 rolled back, 6 restored.
  - Neither site version leaks anything to an anonymous visitor.
  - Staging holds three labelled test listings, and two staging listings (Heysham, Oxford) were taken over for the test.
  - Evidence and scripts: `findpitches-private\direct-submissions-phase1-staging-2026-11-25\` (start with `RECORD.md`).
- **Rollback facts, verified on staging.**
  - The previous catalogue version keeps every direct row and its details.
  - It never publishes details, so no contact data reaches the snapshot.
  - It hides contact-only listings (`missing_route`) and refuses direct deliveries (401).
  - It may create a stray row for a taken-over page.
  - Rolling forward restores the hidden listings at the next rebuild and ignores the stray row.
  - Re-delivering each direct listing with a new revision restores anything it overwrote.
  - Audit query: `SELECT s.id, s.status, d.id FROM listings d JOIN listings s ON s.origin||':'||s.origin_ref=d.imported_from WHERE d.origin='direct' AND s.id<>d.id`. Exclude any published row with `/review` `EXCLUDE-DUPLICATE`.
- **Proposed production change: awaiting approval, not done.**
  1. Record a D1 bookmark.
  2. `d1 migrations apply findpitches-catalogue --remote` (0004 only).
  3. Confirm a normal rebuild on `3a7c3847`.
  4. `wrangler deploy --config operations/findpitches-catalogue/wrangler.jsonc` from an LF `git archive` export of `d58a4fb2`.

  No secret and no site deploy in phase 1. Rollback: `npx wrangler@4 versions deploy "3a7c3847-7270-49b5-8d27-f7f320e6e3ac@100%" --name findpitches-catalogue --yes`.
- **Deploy from an LF export.** A fresh Windows checkout has CRLF assets, whose bytes differ from what production serves. Always deploy from an LF `git archive` export.
- **Search Console.** DNS for findpitches.com carries a `google-site-verification` TXT record, so a Search Console property has been verified since the 16 November note in section 10. Its indexing data is visible only in Chris's Google account.

## Update, 25 November 2026, 10:30 UTC: first directly submitted listing published

An operational data change, approved by Chris. No code, configuration, schema, migration or deployment changed, and no other listing was touched.

- **Listing:** `ent_ab7c39f4fe87d83a4c622406fba4432b`, "Rent-Free Food Truck & Burger Van Pitch – EV Charging Station, Tredegar" (Infinite Renewables). Live at https://findpitches.com/uk/opportunity/ent_ab7c39f4fe87d83a4c622406fba4432b/.
- **Where it came from:** an unsolicited submission sent directly by the landowner, Infinite Renewables, through PitchList. Chris confirmed it came from the company's own email domain.
- **How it was added:** two operator calls, both answered 200:
  - `POST /import` with format `mk1_uk` stored one row, published.
  - `POST /review` with `approved` and policy `PUBLISH` added the audit record `catalogue_meta` `review-policy:ent_ab7c…`, evidence reference `direct-submission-2026-11-25:infinite-renewables-tredegar`.
  - The scheduled rebuild at 10:30:02 UTC published it. No snapshot was forced.
- **Provenance:**
  - The catalogue has no "direct submission" origin. Chris chose `mk1`, the operator-reviewed PitchList import.
  - The listing's reference is `DIRECT-2026-11-25-INFINITE-RENEWABLES-TREDEGAR`.
  - `/status` arrivals count it as an `mk1` import, not as discovery.
  - The `producer`, `site` and `v3` formats were not used, because they would label it as another pipeline's record.
- **Record:**
  - GB, standing route (`evergreen`), type `concession`, state `ROLLING` ("Apply any time"), sells `food`.
  - Location "Tafarnaubach Industrial Estate, Tredegar, Wales, NP22 3AA", region Wales (`gb/wales`). No coordinates (none supplied, none derived).
  - The subscriber route is the company's own contact page, which publishes the same email and phone as the submission.
- **Not shown:** the catalogue has no description, fee, facility or contact fields. The free pitch rental appears only as "Rent-Free" in the title. Electricity, water, toilets, peak hours, the email and the phone appear nowhere on the site. The full submission is kept privately for when richer listings exist.
- **Verified live at 10:30 UTC:**
  - The page returns 200 with `index,follow`, its own canonical, and the link locked for anonymous visitors.
  - Site API search finds it by text (Tredegar, burger van, Infinite Renewables), place (Tredegar), region (Wales), type (concession) and food.
  - `/uk/wales/` links to it.
  - `sitemap.xml` includes it (UK listings 580 → 581).
- **Will it survive refreshes?**
  - Yes. It has no dates, so nothing lapses it and pruning never removes it.
  - The first source check is due 25 December, then every 30 days, on the contact page. Two 404s withdraw it (`source_gone`).
  - If Cloudflare cannot reach the page, it withdraws 120 days after the last good check (`stale_unchecked`).
  - Pi deliveries and re-applying the launch policy do not affect it.
  - It is lost by a D1 time-travel restore to before 10:28 UTC on 25 November, or by the full reload in section 5. Re-post the saved payload; re-posting is idempotent.
- **Must be withdrawn by hand:** the checker sees the contact page, not the pitch, so nothing withdraws the listing when the pitch is let. Ask Infinite Renewables by about 25 February 2027, or as soon as they report the pitch filled.
- **Withdraw or roll back:**
  1. With the section 9 variables set, run `Invoke-RestMethod -Method Post "$env:CATALOGUE_URL/review" -Headers $auth -ContentType application/json -Body '{"id":"ent_ab7c39f4fe87d83a4c622406fba4432b","review":"rejected","policy":{"action":"EXCLUDE-PERMANENT","evidence_ref":"direct-submission-2026-11-25:withdrawn"}}'`.
  2. Then force a snapshot. The page and sitemap entry go within about 2 minutes.
  - The row and its audit trail stay, and `"review":"approved"` restores it. Deleting the row is destructive and needs Chris.
- **Evidence:** `findpitches-private\direct-submission-2026-11-25\` holds:
  - the original submission and the payload
  - the route check
  - the before-state
  - the receipts, the stored row and the live verification
  - `operate.mjs` (status / publish / withdraw; reads the token without printing it).

## Update, 20 November 2026, 21:40 UTC: crawler page and crawler@ address live

This supersedes the customer-site version in section 1 and its rollback rows. Approved by Chris.

- **Customer site:** Worker `findpitches-v3-customer-production` now runs version **`d940ed14-419f-4000-90f5-6fb70a0a0bca`** at 100%, built from `746b3aa9` on this branch. It is `27bb0ef9` plus `https://findpitches.com/crawler`, the public identification page for the FindPitchesMycelium crawler.
- **Gates before the switch:** exactly one new asset (`/crawler.html`) and identical settings (every binding, variable value, secret name and runtime setting).
- **Checks after the switch:** `/crawler` 200 and indexable, `/crawler/` redirects, and every baseline page has its earlier status.
- **Rollback:** `npx wrangler@4 versions deploy "27bb0ef9-c6e5-4515-9fe5-e8b168caa67b@100%" --name findpitches-v3-customer-production --yes`. This removes only the crawler page. Rolling back to `a3803f31` would also undo the catalogue cutover.
- **Email:** Cloudflare Email Routing is enabled on `findpitches.com`.
  - It added 3 MX records (`route1-3.mx.cloudflare.net`), the root SPF `v=spf1 include:_spf.mx.cloudflare.net ~all` and DKIM `cf2024-1._domainkey`. No other record changed.
  - One rule: `crawler@findpitches.com` forwards to Chris's private mailbox. The address is kept in Cloudflare, not here.
  - Catch-all is disabled (drop), so other addresses, including `hello@`, are refused.
  - External delivery was tested on 20 Nov.
  - SMTP2GO sending is unaffected: it uses its own subdomain records.
  - Undo: `npx wrangler@4 email routing disable findpitches.com`.
- **Evidence:** `findpitches-private/crawler-identity-2026-11-20/` holds the DNS before and after, the HTTP baseline, the upload and deploy logs, and the version settings.

## Update, 17 November 2026, 19:00 UTC: Pi connected, automatic qualification live

This supersedes sections 6, 7 and the Pi rows of sections 11 and 12 below. Approved by Chris (Parts A and B).

- **What changed.** Catalogue code `b14fc30c` adds `assess()` (`platform/findpitches-catalogue/assess.mjs`), run inside `decide()` for every listing not approved by an operator: it rejects demonstrably invalid routes (discussion/search pages, directories and guides, named B2B fairs, non-application pages, old dated articles), holds ambiguous ones (organiser social posts, trade shows, a page domain in another country, past seasons; re-judged whenever the listing changes), and publishes the rest. No human approval step. Audited rejections and holds stand. The checker now withdraws Eventeny draft, sold-out and deadline-passed forms, refuses to publish a page carrying only another country's marks (`wrong_country`, reversible), and checks newly published never-checked listings first.
- **Live versions.** Catalogue `3a7c3847-7270-49b5-8d27-f7f320e6e3ac` (checks on). Monitor `e27205c4-37ed-41db-bd90-62b2cf7226fb` with `REQUIRE_PRODUCER=true`. Pi: `fpd-catalogue-delivery.service` enabled, every 15 minutes, to `https://findpitches-catalogue.ctucker.workers.dev`; V3 delivery unchanged and still running.
- **Counts.** 1,286 (containment) → 1,526 after the 326 containment holds were released through the rules (240 published, 86 refused or held) → **2,533 after the first Pi delivery (UK 558, US 1,677)**. First delivery 2,950 accepted, 0 rejected, 381 s; the repeat sent nothing. 0 of 244 audited rejections published; no paid field to anonymous visitors.
- **Audit list.** `findpitches-private\activation-2026-11-17\newly-published-and-qualification-2026-11-17.json`: every listing published since activation, every refusal or hold with its reason, and the 5 withdrawals. Re-run from the repository root: `node C:\Users\ChrisT\findpitches-private\activation-2026-11-17\audit-export.mjs <since ISO time> <out.json>`. Sample it weekly.
- **Backlog.** 1,181 never-checked V3 listings and about 905 due published listings; 20 checks per 30 minutes, 2 per site, so Eventeny gets about 96 a day.
- **Rollback, in order.** On the Pi `sudo fpd-catalogue-go-live stop` (scripts it replaced are in `/root/fpd-rollback-20261117`); `npx wrangler@4 versions deploy "f7cb34a7-f855-4461-ac73-525b729d9149@100%" --name findpitches-catalogue --yes` (old code, checks off); re-hold listings published that are not in `cutover\production-snapshot-private.json`; force a snapshot. Evidence before activation: `activation-2026-11-17\before-*`.
- **Expected error rate.** Measured on labelled real data: about 91 to 97% of what is published is genuine; no genuine labelled listing was refused.

## 1. What is live

| Part | Name | Version or id |
|---|---|---|
| Customer site | Worker `findpitches-v3-customer-production` | `27bb0ef9-c6e5-4515-9fe5-e8b168caa67b` at 100% |
| Rollback version | same Worker | `a3803f31-fe3b-4482-816d-72bd05bd9987` (16 October build, reads V3) |
| Catalogue | Worker `findpitches-catalogue`, `https://findpitches-catalogue.ctucker.workers.dev` | `dcfbf316-9960-4cbf-8532-65b80ce68234`; timer `*/30 * * * *`; `CATALOGUE_CHECKS_ENABLED=true` |
| Monitor | Worker `findpitches-catalogue-monitor`, `https://findpitches-catalogue-monitor.ctucker.workers.dev` | `fb0b14e7-b4a1-447d-aaeb-444bce2aba58`; timer `*/5 * * * *` |
| Catalogue database | D1 `findpitches-catalogue` | `8bb3828c-6793-4acd-8de6-1ca5b5ae15b8` (9 MB) |
| Snapshot store | KV `findpitches-catalogue`, key `catalogue:current` | `2f3e2a3406f8410c881743c5265de28f` |
| Customer database | D1 `findpitches-v3-customer-production` | `b2738da7-7b00-4e0e-9347-4153c8c2aa53`; Time Travel bookmark before cutover in `findpitches-private\cutover\customer-db-bookmark.txt` |
| Old pipeline | Workers `findpitches-v3-{acquisition,watch,enrichment,eligibility,readiness,reconcile}-shadow` with timers; `-ingest-` and `-api-` without | D1 `findpitches-v3-shadow`, 8.49 GB at 20:45 UTC |
| Staging | `findpitches-catalogue-staging`, `-staging-site`, `-staging-monitor` | Same code as production; gated and `noindex` |

- **Code:** branch `findpitches-recovery/pipeline-integration`, local only. The cutover commits run from `26b410e3` to the head. Confirm with `git log -8 --oneline`.
- **Configs:** `operations/findpitches-catalogue/wrangler.jsonc` (catalogue), `production/wrangler.site.jsonc` (site), `production/wrangler.monitor.jsonc` (monitor). They now hold the real ids.
- **Private files:** `C:\Users\ChrisT\findpitches-private\`. The cutover evidence and the production tokens are in `cutover\` (`catalogue-secrets.env`, `monitor-secrets.env`). Never commit or print them.

## 2. Catalogue

| Measure | At cutover |
|---|---|
| Opportunities on the site | 1,287 |
| UK | 282 published records, about 150 to 160 distinct application routes |
| US | 984 opportunities (1,156 published records), about 845 distinct events |
| Other markets | AU 12, CA 4, NZ 4, FR 1 (all `noindex`) |
| Audited decisions applied | 246 of 251; the other 5 listings are not in the production catalogue |
| Temporary holds | 109, each recorded in `catalogue_meta` under `review-policy:<listing id>` with its release condition |

- The decisions and their evidence are in `findpitches-private\launch-audit-2026-11-16\`. Start with `findpitches-launch-readiness-uk-us-2026-11-16.md`.
- Record counts are not opportunity counts. Two UK organisers hold 148 records behind 13 routes. Advertise "over 800 US events" and "about 160 UK routes", not the record totals.
- 31 UK and 35 US listings are marked `KEEP-FIX` in the audit CSVs (wrong place, scraped title, stale date). None is fixed yet.
- The catalogue shrinks by date rule until the Pi delivers: the US loses about 76 opportunities in 7 days and 323 in 30; the UK 34 in 30.

## 3. Billing

**Confirmed read-only on the live site, 16 November:**

| Item | Result | How |
|---|---|---|
| UK | £4.99 a month | `GET /api/v3/billing/plans` |
| US | $6.99 a month | `GET /api/v3/billing/plans?market=US` |
| EUR | €5.99 a month | `GET /api/v3/billing/plans?currency=EUR` |
| Trial | 7 days, card required | Same responses |
| Checkout | Enabled (`V3_CHECKOUT_ENABLED=live`, `V3_STRIPE_MODE=live`) | Live version's bindings |
| Price ids | Set for GBP, USD and EUR | `V3_LIVE_PRICE_IDS` binding |
| Billing portal | A configuration id is set | `STRIPE_PORTAL_CONFIGURATION_ID` binding |
| Settings preserved by the cutover | All 19 earlier bindings unchanged; the plans response is byte-identical to before | `compare-versions.mjs`, `cutover\plans-before.json` |

**Not confirmed, and why:**

- The amounts held in Stripe itself, and the portal's cancellation setting. The Stripe key exists only as a Worker secret and cannot be read. The code refuses to sell unless the Stripe price matches its own table (`platform/findpitches-v3/customer-live-billing.mjs`, `LIVE_PRICES`), which is the safeguard.
- Any signed-in journey on production: sign-in email, trial start, payment, cancellation. Staging proved these in Stripe test mode for GB only (`docs/findpitches-recovery-stripe-audit-2026-11-16.md`).

**Remaining real-user validation, for Chris:** sign in on `findpitches.com`; open a listing as a subscriber and confirm the application link shows; open "Manage billing" and confirm the portal offers cancellation. On 13 November there were 2 customers and no active subscription.

## 4. Monitoring

**What exists**

- `findpitches-catalogue-monitor` samples every 5 minutes and answers on `/health`: 200 when healthy, 503 when not or when its own sample is over 15 minutes old.
- It is unhealthy when any of these holds:

| Condition | Reason code |
|---|---|
| Catalogue `/health` unreachable or not ok | `catalogue_unreachable_or_invalid`, `catalogue_not_ok` |
| Snapshot over 2 hours old | `snapshot_missing_or_over_two_hours` |
| No source check for 3 hours | `source_checks_missing_or_over_three_hours` |
| `https://findpitches.com/api/v3/stats` fails | `site_stats_unreachable`, `site_stats_not_ok` |
| The site's snapshot is over 3 hours old | `site_snapshot_missing_or_over_three_hours` |
| UK below 180 or US below 600 | `site_count_below_floor_GB`, `_US` |
| Total over 15% below the last daily baseline | `site_count_dropped_over_15_percent` |

- Alert rules: two bad samples in a row alert; the alert repeats every 6 hours; recovery is announced; one "healthy" message a day after 08:00 UTC, so silence means the monitor itself has stopped.
- `/health` on the catalogue reports a snapshot only after it is stored in KV, and the Worker refuses to publish an empty snapshot over a populated one.

**What is missing: a destination. No alert reaches anyone today.**

- Tested: the detection works in production (the 20:50 UTC sample reported counts, snapshot age and check age correctly).
- Tested and failed: push through `ntfy.sh`. Cloudflare's shared addresses are rate-limited there (HTTP 429 and timeouts). Do not rely on it.
- Not tested: the webhook path, because no webhook address was available.

**To finish it, one of these (the first is better):**

1. **An uptime service.** Create one HTTP check on `https://findpitches-catalogue-monitor.ctucker.workers.dev/health`, expecting status 200, every 5 minutes, alerting by email. This also catches the monitor itself dying. Needs: an account at any uptime service and the address to notify.
2. **A webhook.** Give the monitor an incoming-webhook address (Slack, Discord, Teams):
   ```powershell
   "<webhook address>" | npx wrangler@4 secret put ALERT_WEBHOOK_URL --config operations/findpitches-catalogue/production/wrangler.monitor.jsonc
   $t = ([regex]::Match((Get-Content C:\Users\ChrisT\findpitches-private\cutover\monitor-secrets.env -Raw), 'MONITOR_TEST_TOKEN=(\S+)')).Groups[1].Value
   Invoke-RestMethod -Method Post https://findpitches-catalogue-monitor.ctucker.workers.dev/notify-test -Headers @{ authorization = "Bearer $t" }
   ```
   The reply must contain `webhook:sent`, and the test message must arrive.

Until then: open the monitor's `/health` address morning and evening. The site tolerates a snapshot up to 48 hours old, so twice a day is enough to act in time.

When the Pi delivers, set `REQUIRE_PRODUCER` to `"true"` in `production/wrangler.monitor.jsonc` and deploy the monitor.

## 5. Rollback and recovery

| Situation | Action |
|---|---|
| Site faulty after the cutover | `npx wrangler@4 versions deploy "a3803f31-fe3b-4482-816d-72bd05bd9987@100%" --name findpitches-v3-customer-production --yes`. Seconds. **Valid only while V3's writers run.** It also removes the SEO changes |
| Return to the new build | `npx wrangler@4 versions deploy "27bb0ef9-c6e5-4515-9fe5-e8b168caa67b@100%" --name findpitches-v3-customer-production --yes` |
| Snapshot stale, timer healthy | Force a rebuild: section 9. If it returns 500 with `empty_snapshot_refused`, the database has lost its listings: do not override; investigate |
| Catalogue database damaged | D1 Time Travel: `npx wrangler@4 d1 time-travel info findpitches-catalogue`, then `restore --timestamp=<before the damage>`. Or reload: empty the four tables, post `findpitches-private\launch-2026-11-16\audited-release-load` with `post-batches.mjs`, then run `apply-launch-policy.mjs` (section 9) |
| Customer database damaged | `npx wrangler@4 d1 time-travel restore findpitches-v3-customer-production --bookmark=<value in customer-db-bookmark.txt>`. This is destructive: Chris decides |
| Source checks misbehave | Set `CATALOGUE_CHECKS_ENABLED` to `"false"` in `operations/findpitches-catalogue/wrangler.jsonc` and deploy that config |
| This PC is lost | Backup at `D:\FindPitches-Backup-2026-11-16\`: a git bundle of every branch, a copy of the repository and a copy of the private folder. Cloudflare keeps the Worker secrets; the tokens in the backup can be replaced with `wrangler secret put` |

Never run a bare `wrangler deploy` from the repository root: `wrangler.toml` there belongs to a different project. Always pass `--config` or `--name`.

## 6. Source checks: what to look at tomorrow

First run, 20:30 UTC on 16 November: 20 pages checked, 17 fine, 3 temporary failures (one timeout, one 520, one 403). One Eventeny page was checked from Cloudflare and answered normally.

```powershell
$P = "C:\Users\ChrisT\findpitches-private\cutover"
$env:CATALOGUE_URL = "https://findpitches-catalogue.ctucker.workers.dev"
$env:CATALOGUE_OPERATOR_TOKEN = ([regex]::Match((Get-Content "$P\catalogue-secrets.env" -Raw), 'CATALOGUE_OPERATOR_TOKEN=(\S+)')).Groups[1].Value
$auth = @{ authorization = "Bearer $env:CATALOGUE_OPERATOR_TOKEN" }

# Results by site and outcome
npx wrangler@4 d1 execute findpitches-catalogue --remote --config operations/findpitches-catalogue/wrangler.jsonc --command "SELECT CASE WHEN source_host='eventeny.com' THEN 'eventeny' ELSE 'other' END AS site, COALESCE(last_check_result,'(none)') AS result, COUNT(*) AS n FROM listings WHERE last_check_at IS NOT NULL GROUP BY 1,2 ORDER BY 1,3 DESC"

# What was withdrawn since the cutover, and why
npx wrangler@4 d1 execute findpitches-catalogue --remote --config operations/findpitches-catalogue/wrangler.jsonc --command "SELECT detail, COUNT(*) AS n FROM listing_events WHERE kind='suppressed' AND at>'2026-11-16T20:10:00Z' GROUP BY 1 ORDER BY 2 DESC"

# Counts and backlog
(Invoke-RestMethod "$env:CATALOGUE_URL/status" -Headers $auth) | Select-Object checks_due
```

| What you see | Meaning | Action |
|---|---|---|
| About 480 or more checks after 12 hours, mostly `ok` | Normal. The first 389 due listings clear in about 10 hours | None |
| Eventeny rows mostly `transient:http_403` or `http_429` | Cloudflare's addresses are blocked there | No listing is withdrawn by this, but US listings then depend on the Pi. Bring the Pi rehearsal forward |
| `source_gone` withdrawals | Two 404s in a row on the same page | Expected in small numbers. Spot-check three |
| `stale_unchecked` withdrawals of UK council pages | Checks did not reach them in time | Should not happen: they are first in the queue. Investigate `dueListings` in `store.mjs` |
| `source_says_closed` | Closure wording found on a dated event's page | Expected |

Known limits of the checker, none fixed:

- It checks 2 pages per site per run, so Eventeny (about 990 opportunities) gets 96 a day and a full pass takes about 12 days.
- Listings already withdrawn are queued behind the 200 oldest due published rows and in practice are not re-examined (`store.mjs` `dueListings`, `freshness.mjs` `runChecks`).
- It does not recognise Eventeny's "draft mode", "sold out" or "deadline has passed" wording (`freshness.mjs`, `CLOSED`).

## 7. The Pi: not connected, and how to connect it safely

**Do not run `fpd-catalogue-go-live` against production until the rehearsal below is done.**

Why: the catalogue takes the producer's judgement at face value. V3's readiness gates, which were holding back about 930 of 1,057 UK pipeline entities on 13 November, do not exist here. On staging, 26 sample producer records produced 16 published opportunities, including an engineering expo. The first real delivery sends every record.

Rehearsal, in order:

1. Save the staging snapshot: read `catalogue:current` from KV `38c425b4e661440c9f2b86f17a1d178f`.
2. On the Pi, install the kit from a Linux checkout of this branch (`producer/fp-discovery-lab/deploy/pi/build-kit.sh`, then `sudo bash ./install.sh`). It does not alter the V3 delivery.
3. `sudo fpd-set-catalogue-token` with the **staging** `CATALOGUE_INGEST_TOKEN` (`findpitches-private\staging-2026-11-15\staging-secrets.env`), then `sudo fpd-catalogue-go-live https://findpitches-catalogue-staging.ctucker.workers.dev`.
4. Force a staging snapshot and compare it with the saved one: which opportunities are new, by country and source site.
5. Review the new ones the way the launch audit did (one look at each source page). Decide which producer lanes are fit to publish.
6. Only then repeat steps 3 and 4 with the production token and address, and re-apply the launch policy afterwards (section 9) to confirm no excluded listing returned.

A rejection is held on a listing, not on a page. The producer can list the same page again under a different title or, for a dated event, a different date. After the Pi is connected, read `/status` arrivals daily for a week.

Target: within 7 to 10 days of launch.

## 8. Retiring V3

- `findpitches-v3-shadow` was 8.49 GB at 20:45 UTC on 16 November and grows 173 to 193 MB a day. It reaches the 10 GB limit around **24 November**. When writes fail, V3's proofs expire and the rollback path stops working anyway.
- Stop the writers **after two stable days on the snapshot, by 21 to 22 November, with Chris's explicit approval**. It ends the quick rollback.

Procedure:

1. Record the current timers (they were, on 16 November: acquisition `*/15 * * * *`; watch `0 * * * *`; enrichment, eligibility, readiness and reconcile `* * * * *`; ingest and api none). Save them to `findpitches-private\cutover\v3-timers.txt`.
2. Remove those timers in the Cloudflare dashboard (each Worker, Settings, Trigger Events). These Workers were deployed by the V3 tooling, not from wrangler files; do not redeploy them.
3. On the Pi: `sudo systemctl disable --now fpd-v3-delivery`. If the Pi is not yet delivering to the new catalogue, this leaves it delivering nowhere, which is acceptable for a few days.
4. Check the database size is flat for 48 hours.
5. Leave `findpitches-v3-api-shadow` deployed (the site still has a binding to it) and keep the V3 database for at least four weeks.

To undo: re-create the recorded timers and `sudo systemctl enable --now fpd-v3-delivery`.

## 9. Routine commands

Set once, from the repository root:

```powershell
$P = "C:\Users\ChrisT\findpitches-private\cutover"
$env:CATALOGUE_URL = "https://findpitches-catalogue.ctucker.workers.dev"
$env:CATALOGUE_OPERATOR_TOKEN = ([regex]::Match((Get-Content "$P\catalogue-secrets.env" -Raw), 'CATALOGUE_OPERATOR_TOKEN=(\S+)')).Groups[1].Value
$auth = @{ authorization = "Bearer $env:CATALOGUE_OPERATOR_TOKEN" }
```

| Purpose | Command |
|---|---|
| Site counts and snapshot time | `Invoke-RestMethod https://findpitches.com/api/v3/stats` |
| Catalogue health | `Invoke-RestMethod $env:CATALOGUE_URL/health` |
| Monitor state | `Invoke-WebRequest https://findpitches-catalogue-monitor.ctucker.workers.dev/health -SkipHttpErrorCheck` |
| Counts, arrivals, refusals, hold records | `Invoke-RestMethod "$env:CATALOGUE_URL/status" -Headers $auth` |
| Force a snapshot | `Invoke-RestMethod -Method Post "$env:CATALOGUE_URL/snapshot" -Headers $auth` |
| Reject one listing | `Invoke-RestMethod -Method Post "$env:CATALOGUE_URL/review" -Headers $auth -ContentType application/json -Body '{"id":"ent_…","review":"rejected","policy":{"action":"EXCLUDE-PERMANENT","evidence_ref":"<why>"}}'` |
| Release a temporary hold | Same route with `"review":"auto"` and no `policy`. Only on fresh evidence that the right application is open |
| Re-apply the whole audited policy | `node operations/findpitches-catalogue/apply-launch-policy.mjs --policy C:\Users\ChrisT\findpitches-private\launch-2026-11-16\audited-launch-policy.json --out "$P\policy-reapplied.json"` (changes nothing if already applied; fails if an excluded listing is published) |
| What is serving | `npx wrangler@4 deployments status --name findpitches-v3-customer-production` |
| Site errors, live | `npx wrangler@4 tail findpitches-v3-customer-production --status error` |
| No paid field for a visitor (must print nothing) | `(Invoke-WebRequest "https://findpitches.com/api/v3/opportunities?market=US&page_size=50").Content \| Select-String -Pattern '"(source_url\|application_url)":"http'` |
| Deploy the catalogue Worker | `npx wrangler@4 deploy --config operations/findpitches-catalogue/wrangler.jsonc` |
| Deploy the monitor | `npx wrangler@4 deploy --config operations/findpitches-catalogue/production/wrangler.monitor.jsonc` |
| Deploy a site change | `versions upload --keep-vars --config operations/findpitches-catalogue/production/wrangler.site.jsonc`, then `versions deploy "<old>@90%" "<new>@10%"`, then 100%. Never `wrangler deploy` for the site |
| Tests | `node --test tests/findpitches-catalogue/*.test.mjs` (59 pass) |

## 10. Google Search Console

Nothing has been submitted. The sitemap address is public in `robots.txt`.

1. Confirm `https://findpitches.com/robots.txt` and `/sitemap.xml` load (1,369 addresses on 16 November).
2. Submit `https://findpitches.com/sitemap.xml`; confirm it is read without errors.
3. URL inspection, live test, on `/`, `/uk/`, `/us/` and one listing in each market: rendered HTML holds the listings; `index,follow`; the canonical is the page's own address.
4. Watch "Not found" for two weeks: V3 listings that are not in the new catalogue stopped resolving at the cutover.
5. Watch "Duplicate without user-selected canonical" and "Crawled, currently not indexed" on listing pages. 120 UK listing pages differ only by date (one organiser); if Google flags them, group them under 12 venue pages.

Every listing in a live market is `index,follow`; there is no per-listing switch. What Google sees is decided by what the catalogue publishes.

## 11. Unresolved risks

| Risk | Effect | Mitigation |
|---|---|---|
| No alert destination | A failure is found by customers | Section 4. Do it first |
| Live billing journeys untested since the cutover | A fault would show as failed sign-ups | Chris's checks in section 3 |
| Pi not connected | Catalogue shrinks by date rule; nothing new arrives | Section 7 within 7 to 10 days |
| First Pi delivery unaudited | Hundreds of unreviewed listings could publish | The staging rehearsal. Not optional |
| V3 database near its limit | Rollback path fails around 24 November | Section 8 by 21 to 22 November |
| Eventeny supplies 95% of US stock | One blocked source drains the US catalogue | Read tomorrow's check results; add a second US source later |
| Dead Eventeny forms undetected | A subscriber clicks through to a closed form | Re-run the launch audit's page check weekly until `CLOSED` is extended |
| Withdrawn listings not re-examined | Legitimate lapsed listings stay out | Known defect in the check queue; fix in `dueListings` |
| Temporary holds never release themselves | 109 listings stay hidden after they reopen | Review the `review-policy:` records monthly |
| SEO code first ran in production at cutover | Unknown indexing behaviour | Section 10 |
| 212 US listings have no state; 156 UK records have no region | Missing from state and region browsing | Data fix, first fortnight |
| Branch is local only and holds paid source links in a fixture | Pushing it publishes them | Do not push to the public repository. Use a private one or rewrite the fixture out first |
| Backup holds tokens in plain files | Anyone with the D: drive has them | Keep the drive under your control; the tokens can be replaced |

## 12. Next seven days

**Day 0 to 1 (17 November)**

1. Give the monitor a destination and see a test alert arrive (section 4).
2. Chris: sign in on the live site, view a listing as a subscriber, open the billing portal (section 3).
3. Read the source-check results (section 6).
4. Confirm the monitor's daily "healthy" message arrives once a destination exists.

**Day 2 to 3 (18 to 19 November)**

5. Check stats: total should fall only slowly (about 10 a day in the US). Investigate any drop over 10% in a day.
6. Submit the sitemap in Search Console (section 10).
7. Build the Pi kit and run the staging rehearsal (section 7).

**Day 4 to 6 (20 to 22 November)**

8. With Chris's approval, stop V3's writers (section 8). Not later than 22 November.
9. If the rehearsal's new listings are acceptable, connect the Pi to production and set `REQUIRE_PRODUCER` on the monitor.
10. Re-run the audited policy to confirm no excluded listing returned.

**Day 7 (23 November)**

11. Confirm the V3 database size is flat.
12. Start the `KEEP-FIX` corrections and the missing states and regions.

Rules that still hold: show exact resource names before any Cloudflare write; no production, DNS, Stripe, customer-data or Pi change without Chris's explicit approval; never publish or reject a listing on Chris's behalf without an audit record; never print or commit a secret; do not push this branch to the public repository; no new architecture and no Mycelium work.

## Update, 25 November 2026, ~14:30 UTC: direct submissions phase 2 in staging (in progress)

- Built on branch `findpitches/direct-submissions` (commits `9b3bf9d6`, `fb8bc7be` plus a technical-debt note), backed up to `D:\FindPitches-Backups\2026-11-25-direct-phase1\`.
- What it covers: the organiser form, email verification, moderation at `/ops/submissions`, durable delivery, the availability lifecycle, rich listing pages, the hub plus 5 supply pages and a US page, site-wide CTAs, the organisers 301, analytics, and legal DRAFTS in `docs/direct-submissions/`.
- Staging only. Staging site `findpitches-catalogue-staging-site` runs `6208a36a`, with outbox mail (nothing sent), the Turnstile TEST key and the staging catalogue binding. Its previous version `1579a243` is the rollback.
- Tests: 11/11 phase 2 tests pass, with no new failures against the baseline.
- Staging end to end: pages 12/12 pass, submit/verify/approve 9/9 pass. Delivered to the staging catalogue. Still to finish: the published-live check, organiser filled, withdrawal and reconcile (`e2e.mjs published`, then `manage-filled`, `withdrawn`, `reconcile`).
- Evidence is in `findpitches-private\direct-submissions-phase2-staging-2026-11-25\`.
- Production is unchanged apart from phase 1. Nothing from phase 2 is in production.

## Update, 25 November 2026, ~15:05 UTC: direct submissions phase 2 staging state

- Report: `docs/direct-submissions/PHASE-2-REPORT.md` on `findpitches/direct-submissions` (`00f5e507`), backed up to D:.
- Staging end to end so far, all passing: pages 12/12; submit, verify and approve 9/9; duplicate review 3/3.
  - The staging catalogue held the test listing as a possible duplicate of the phase 1 test listings in Abergavenny.
  - The administrator was shown both, with their reasons, marked them as different, and approved again.
- The re-approved listing is queued (at 15:04Z) for the staging site's next scheduled run.
- Still to run, one at a time after the scheduled cycles: `node e2e.mjs status` until delivered, `snapshot`, then `published`, `manage-filled`, `withdrawn` and `reconcile`. The script is in `findpitches-private\direct-submissions-phase2-staging-2026-11-25\`.
- Background polling was stopped by Claude Code for low PC memory; check with single foreground calls instead.

## Update, 25 November 2026, 15:27 UTC: listings@findpitches.com Email Routing rule (requested by Chris)

- Rule `17854a5c5dea45b3916062a2144f7903`, "Organiser listings", forwards `listings@findpitches.com` to Chris's private mailbox. It uses the same verified destination as `crawler@` (20 Nov), set up the same way with `wrangler email routing`.
- No DNS change: MX, SPF and DKIM are as on 20 Nov. Catch-all stays disabled (drop), and the `crawler@` rule is unchanged.
- This is the Reply-To for direct-submission emails.
- Undo: `npx wrangler@4 email routing rules delete findpitches.com 17854a5c5dea45b3916062a2144f7903`.
- Evidence: `findpitches-private\listings-email-routing-2026-11-25\`.

## Update, 25 November 2026: search engine status (reported by Chris)

- Google Search Console and Bing Webmaster Tools both have `https://findpitches.com/sitemap.xml`. No pages are indexed yet: both were set up only recently. This supersedes section 10's "Nothing has been submitted".
- Checked the same day: the sitemap is well-formed XML with 2,856 URLs, all https://findpitches.com, no duplicates. `robots.txt` names it. Sampled URLs (home, /uk/, /us/, four listings) all return 200 with `index,follow`.
- After the phase 2 release: in both tools, request indexing of `/advertise-a-pitch/` and its audience pages. They are already in the sitemap code.

## Update, 25 November 2026: listings@ forwarding confirmed; IndexNow prepared

- Chris confirmed that mail to `listings@findpitches.com` arrives (rule `17854a5c`).
- IndexNow (Bing, Yandex, Seznam, Naver) is built and tested on `findpitches/direct-submissions` (`49dff85c`). It ships with the next approved site release.
  - Key `910bdcd49f2ab62fa3c99a8277f7254b` is public; it will be served at `/<key>.txt`.
  - The first scheduled run announces every live page once; after that, only new listings and new static pages.
  - Not in production yet: it needs a customer site deploy.

## Update, 25 November 2026, ~16:30 UTC: phase 2 staging verification complete; IndexNow extended

- Staging end to end: 45 of 45 checks passed. They cover pages, submit and verify and approve, duplicate review, verified publication with no leaks, organiser filled, withdrawal reflected on the site, and reconcile. No email was sent.
- IndexNow (`2264943c`) now also announces meaningful updates and withdrawn or expired listings, after the live site reflects them, using the existing inventory change log. It never announces routine checks, internal changes or non-indexable pages, and never runs outside production. It ships with phase 2.
- Report: `docs/direct-submissions/PHASE-2-REPORT.md` on `findpitches/direct-submissions`. Phase 2 production still needs explicit approval, the legal details, and approval of the legal texts.

## Update, 25 November 2026, ~18:00 UTC: legal documents drafted and staged (not published)

- `docs/legal/` on `findpitches/direct-submissions` (`b08b2943`, `99469da4`) contains:
  - the privacy notice (with cookies), the terms (shared with PitchList), the organiser privacy notice and the submission terms (version `1.0-draft.1`);
  - `COMPLIANCE-REPORT.md`;
  - the draft Online Safety Act records.
- Built into pages with `operations/findpitches-v3/build-legal-pages.mjs`. `--check` lists 22 open items: owner facts plus wording that depends on proposed fixes.
- Staging site `c0907dea` (previous `6208a36a`): legal pages 28/28, Phase 2 pages 12/12.
- Retention fix: the stored delivery copy now loses the contact at redaction.
- The form separates accepting the terms from reading the privacy notice.
- Key findings:
  - FindPitches has no live privacy notice or terms (D1).
  - Rate-limit hashes are unsalted and never pruned (D2).
  - Sign-in links and the inbox are never pruned (D3).
  - The catalogue keeps closed direct contacts (D5).
  - Listing reports reach nobody (D15).
  - Checkout lacks the 14-day information (D9).
  - The DMCC subscription rules start 1 January 2027.
  - The ICO fee is likely payable (GBP 52, or 47 by direct debit).
- Production unchanged. Backup: `D:\FindPitches-Backups\2026-11-25-direct-phase1indpitches-direct-legal-99469da4.bundle`.

## Update, 25 November 2026, ~21:00 UTC: compliance pass 2 (dev and staging only; nothing in production)

- **Branches** (local, not pushed):
  - `findpitches/direct-submissions` `cd571a83` (code) and `2602e1fd` (documents);
  - `pitchlist/legal-compliance` `f6a051eb`, worktree `C:\Users\ChrisT\PitchListUK-pitchlist`, from PitchList production `325d65d`.
- **Business details** in `platform/findpitches-v3/business.mjs`.
- **hello@ email**: forwarding rule `b340c269`; inbound test by Chris still needed.
- **Fixes:**
  - D2 keyed rate limits (`V3_RATE_LIMIT_SECRET`);
  - D3 hourly retention;
  - D5 the catalogue keeps no contact on closed direct listings;
  - D9 checkout tick boxes (recorded), contract confirmation, one-request 14-day cancellation;
  - D10 anonymous PitchList statistics;
  - D11 PitchList legal pages;
  - D12 pricing FAQ;
  - D13 Workers Logs found off;
  - D15 `/ops/inbox` cases with retried digests.
- **Phase 2 switch** `V3_DIRECT_SUBMISSIONS`: off = today's site, so Release A (compliance) can go first.
- **Staging** site `9eb94d4e`:
  - migrations 0005_indexnow and 0006_compliance applied;
  - rollback `c0907dea`;
  - checks 26/27 (the one was a check-wording issue), digest confirmed.
- **IndexNow:** simulated on the production snapshot (2,577 addresses in one request; 0 on quiet re-runs; 1 per change).
- **Tests:** catalogue 76/78 and V3 629/637 (baseline failures only); PitchList analytics 18/18.
- **Read next:**
  - `docs/legal/COMPLIANCE-REPORT.md` (open items with labels);
  - `docs/legal/RELEASE-PLAN.md`.
- **Backup:** `D:\FindPitches-Backups\2026-11-25-direct-phase1\findpitches-compliance-2602e1fd.bundle` (verified). Holds all three branches.

## Update, 25 November 2026, ~22:35 UTC: scope cut, release-ready (dev and staging only; nothing in production)

- **Chris's direction:** finish and ship; then marketing and revenue. Only confirmed legal duties, real security/ops risks and launch essentials. Optional items are in the backlog at the end of `docs/legal/RELEASE-PLAN.md` (branch `findpitches/direct-submissions`).
- **Refunds (B2B):** checkout asks business or consumer.
  - **Consumers** keep the 14-day right (full refund; FindPitches online cancel).
  - **Business subscribers:** no refunds except billing errors.
  - Prices, trials and existing customers are unchanged.
- **Commits:**
  - FindPitches `55ada3e9` and `4f717caa`: migration `0006_customer_type` (production) / `0007` (staging), docs at draft.3;
  - PitchList `a8597015`: choice and tick boxes before Stripe, kept in Stripe metadata; contract confirmation in the existing welcome email.
- **Staging:**
  - catalogue `e875a14a` (D5; rollback `ed2b766d`), site `0d238fcd` (rollback `9eb94d4e`);
  - full Phase 2 journey re-run: 37/37, and checkout choice 4/4 (private folder `direct-submissions-phase2-staging-2026-11-25`; the first run's evidence is in `run1-before-compliance/`).
- **Tests:** V3 630/638 (the 8 baseline failures); PitchList checkout and email 39/39.
- **Stripe test mode:** not run. It needs an `sk_test_` key from Chris (`staging-subscription-check.mjs`). Production billing refuses test-mode objects by design.
- **Backups:** `D:\FindPitches-Backups\2026-11-25-direct-phase1\findpitches-release-ready-4f717caa.bundle` and `pitchlist-legal-compliance-a8597015.bundle` (both verified).
- **Snapshot copy:** the local production snapshot copy in the scratchpad was deleted (authorised).
