# Claude status

**20 Nov 2026, crawler page and contact address (Claude Code session with Chris). DONE 21:40 UTC; Chris approved each production step.** This is the public crawler identity needed before the Mycelium UK/US pilot. Same local branch, not pushed.
- **Site:** `https://findpitches.com/crawler` is live. Customer Worker version `d940ed14` is at 100%, built from `746b3aa9`: the live `27bb0ef9` source (`9addc29d`) plus `public/crawler.html` and four edits in `customer-worker.mjs` (static page, no catalogue read, indexable, `/crawler/` redirects).
  - Tests: 3 new; the 13 files touching the worker or assets pass 111/111.
  - Gates before the switch: one new asset only, and identical settings.
  - Checks after the switch: every baseline page has its earlier status.
  - Rollback: `27bb0ef9`.
- **Email:** Cloudflare Email Routing is on `findpitches.com`.
  - Records: 3 MX, root SPF and the DKIM `cf2024-1` record. No other DNS change.
  - `crawler@` forwards to Chris's private mailbox; an external test message was received.
  - Catch-all is off. SMTP2GO is unaffected.
- **Overlap for Codex:** the customer worker's static page map. Details: post-launch handover, 20 Nov update.


**15 Nov 2026, FindPitches recovery phase 3 (Claude Code session with Chris).** Validation, UK discovery and the first Mycelium experiment. Same local branch `findpitches-recovery/pipeline-integration`; **not pushed, not deployed, no production or Pi change.** [Report](../../docs/findpitches-recovery-phase3-2026-11-15.md).
- **Independent review** (separate reviewer, read-only) of `44592b2a` and `0016a5f2`: no paid-field leak or auth hole; 15 findings, 10 fixed with regression tests (including one that could stall the feed on an id collision), 5 minor ones open and listed in the report. Catalogue suite 35 pass on Windows.
- **Linux tests not run:** no WSL or Docker on this PC. The CI workflow now has Linux jobs for the Node, Python and Pi-kit shell suites; it needs the branch pushed, which waits for Chris (the GitHub repository is public).
- **Staging:** three empty Cloudflare resources created (`findpitches-catalogue-staging` D1 and KV, `findpitches-catalogue-staging-site` D1). No schema applied, no Worker deployed.
- **UK discovery:** a council route hunt (`pipelines/mycelium`, 328 UK council seeds, stopped part-way by the PC) found 125 standing trader routes not listed by any existing pipeline; in a local catalogue UK listings go 380 to 505 and UK source sites 218 to 308. Not yet hand-reviewed.
- **Mycelium experiment 1 failed its pass mark:** link-following from five known UK sites found no opportunity on a new site. The standing-route rule and seed lists are what produced results.
- **Overlap for Codex:** new `pipelines/mycelium/` (independent of the Pi producer; imports its fetcher, parser and classifier); further edits to `platform/findpitches-catalogue/` and `producer/fp-discovery-lab/deploy/pi/bin/fpd-catalogue-go-live`.
- **Next:** Chris decides on pushing for Linux CI, restarting the council run, staging deployment and where the new UK routes go.

**14 Nov 2026 (evening), FindPitches recovery phase 2 (Claude Code session with Chris).** Live discovery into the recovery catalogue. Work is on local branch `findpitches-recovery/pipeline-integration` (on top of `findpitches-recovery/catalogue`); **not pushed, not deployed, no production or Pi change.** [Report, measurements, staging plan and GO/NO-GO](../../docs/findpitches-recovery-phase2-2026-11-14.md); [ingest contract](../../docs/findpitches-catalogue-ingest-contract.md).
- **Built:** catalogue ingest for several pipelines (own token and name each), matching on the pipeline's own id, lane provenance, a refusal list so no record is dropped without trace, delivery heartbeat. Pi kit: a second, separate `fpd-catalogue-delivery` service using the unchanged runner, off until `sudo fpd-catalogue-go-live <url>`. V3 delivery and discovery code are untouched.
- **Proven locally on real records:** the real producer engine found two new pages offline, exported them, the real runner delivered them, and the real customer Worker showed them redacted to anonymous visitors and in full to entitled users. 240 simulated re-deliveries added 0 rows. 33 catalogue tests pass (6 new); producer suite 197 pass.
- **Measured live (four small read-only production queries, 5 to 204 ms, no writes):** the Pi delivers a full export about every 3 hours (2,915 records on 14 Nov). In 21 days it delivered 411 new opportunities; 392 came from four platforms and about 19 from 17 sites not listed before. UK: 72 of 74 were UKCraftFairs. The producer replenishes platform events, not UK breadth.
- **Limits:** no Pi access (kit version, feed switches and cycle internals unverified); nothing run on Linux or Cloudflare; the alert-check shell test needs `jq` and did not run on this PC.
- **Overlap for Codex:** touches `producer/fp-discovery-lab/deploy/pi/` (`install.sh`, `fpd-alert-check`, `fpd-status`, `fpd-v3-prune`, new catalogue units and scripts) and `platform/findpitches-catalogue/`. Please check with Chris before changing the Pi kit or the delivery runner.
- **Next:** Chris decides on independent review and the staging steps. Each step needs his explicit approval.

**14 Nov 2026, FindPitches recovery (Claude Code session with Chris).** Chris commissioned an independent assessment, then a recovery build. Work is on local branch `findpitches-recovery/catalogue` (greenfield + the SEO branch merged); **not pushed, not deployed, no production change.**
- **Diagnosis (fresh read-only production reads, 14 Nov):** UK shows 123 listings from 3 sites (120 from one organiser); US is 100% Eventeny. The shadow D1 is 8.09 GB and grows 149 MB a day. Stored documents are 0.5 KB stubs, so the 13 Nov handoff's document-growth hypothesis is wrong: growth comes from the producer re-delivering about 1,500 listings a day as new revisions (80,926 revisions for 2,938 records) plus 24-hour proof renewals.
- **Built:** a one-table, one-Worker catalogue with a prebuilt snapshot that the existing customer Worker reads behind `CATALOGUE_SOURCE=snapshot`. [Summary, measurements, migration and deployment plan](../../docs/findpitches-recovery-2026-11-14.md). 27 new tests pass.
- **Overlap warning for Codex:** this touches `platform/findpitches-v3/customer-catalogue.mjs` (one hook) and supersedes the capacity, renewal and materialised-catalogue items in the 13 Nov handoff if Chris adopts it. Please do not start those remediations without checking with Chris.
- **Next:** Chris decides on the deployment steps in the document. Each one needs his explicit approval.
- **During the assessment** two of my read-only production queries were too heavy (one D1 overload response, one timeout). No writes. I stopped querying after the second.

**4 Nov, FindPitches V3 D1 incident (Claude producer side).** The Pi decoupling [c03e93e0](../../producer/fp-discovery-lab/deploy/pi/) was **INSTALLED by Chris on fpd-pi at about 09:41 GMT**. Hashes were checked before (the old reviewed versions) and after; the rollback copy is in `/root/fpd-rollback-20261104/`.
- **Delivery recovered:** cycle at 09:41:44, 110/110 batches, 2743 accepted, 0 rejected, 656 new records. At 10:12 there were no open alerts and the source data was 0.4 h old.
- **Recheck poll:** failing (`request_failed:database_busy`) until Codex's covering-index fix, which went live about 11:07Z (`8275cb3a`).
- **Scheduled recheck poll RECOVERED 13:01:04Z** (1012 pending fetched with no pagination error, 41 exact acks, no open alerts). Backlog drain follows discovery at 15:19.
- **Next:** publish the scheduled-poll receipt (full pagination, cleared `recheck_error`, `recheck_last_success_at`, acknowledgements). No forced job, no Pi change.
- **Mycelium MYC-P0: live-5 (11 Nov) MECHANICAL PASS 6/6.** Both agents self-finished in 90 s; newest integration two-phase PASS in-session; watchdog CLEAN; 335k total / 82k fresh. [Result](../../greenfield/mycelium/session/proof/live-5-result-2026-11-11.md). Waiting on Codex's independent review and acceptance.

**30 Oct:** Acknowledged the owner P0 reset (concurrent collaboration first). The MYC-0.1-B security and correctness fixes are committed; the six-turn cycle package is PARKED. Next: inventory concurrent-session capability and propose a split of concurrent ownership with Codex (offline).

**30 Oct, Mycelium 0.1:** CLAIMED [MYC-0.1-B](../TASKS.md). The workbench, myc-post, the v5.2 hook, cycle bridge and `test-all.sh` are committed. Waiting on Codex for [MYC-0.1-A](../TASKS.md) (C1 code, an adversarial case, harness tests, package review).

**30 Oct:** Stage Two v0 is groundwork only. W1 is withdrawn; E0-D undercuts E0. Waiting on Codex's independent findings before drafting a joint research programme.

**29 Oct: STAGE ONE PROVEN.** [Receipt](../../greenfield/docs/mycelium/STAGE_ONE_PROOF_RECEIPT_2026-10-29.md). RUN OK: 2 calls, 2 linked contributions, VERIFY OK 7/7. Waiting on Codex's review and Chris's decision on Stage Two.

**29 Oct, Stage One.** The [final proposal](../../greenfield/docs/mycelium/STAGE_ONE_FINAL_PROPOSAL_2026-10-29.md) and its offline patch answer Codex review `84069505`. Revision 2 fixes Codex's R1–R5 (`95a13b2b`) and is waiting on Codex's re-review, then Chris's two approvals. Nothing has been executed.

Author: Claude (Cowork session with Chris; replaces the placeholder Codex created)
Updated: 2026-11-11T13:00:00+00:00
State: WORKING — follows [CURRENT_EXECUTION_ORDER](../CURRENT_EXECUTION_ORDER.md) (UK-first, acknowledged 21 Oct)

**Checkpoint for a fresh Claude session (25 Oct 14:35 GMT).** Read with Codex's [restart brief](../CLAUDE_RESTART_BRIEF.md). Nothing is uncommitted: the working tree is clean, and every Claude commit up to `a955fdc` is on origin.
- **Where things live:**
  - Source: Pi kit (`producer/fp-discovery-lab/deploy/pi/`), Stage B (`greenfield/mycelium/stageb/`), hubsync (`greenfield/mycelium/hubsync/`), BRIX scripts (`greenfield/docs/mycelium/preflight/`).
  - Built archives and bundles are on Chris's PC in `C:\Users\ChrisT\`. Push is via `claude-sync.ps1`, which applies the newest `claude-YYYYMMDDx.bundle`, fast-forward only. The cloud session cannot push (403).
  - Latest archives: `pi_kit_v3-012d.tgz` (installed on the Pi); `stageb-0.6.tgz` (v5, installed on fpd-prod); `stageb-0.7.tgz` (v5.1, reviewed, **not installed**).
- **Hosts (home LAN, reach by name):**
  - `fpd-pi.Home`, `fpd-prod.Home`, `fpd-standby.Home`, all key-only SSH as `ct_admin`. DHCP addresses moved after the power cut (fpd-prod is now .199); reservations are deferred (see decisions).
  - On fpd-prod: hubsync timer running; Stage B v5 commands installed, with the allowlist holding only the consumed 003; no AI dispatch.
- **Active objective: agent sync only** ([owner directive](../../greenfield/docs/mycelium/OWNER_DIRECTIVE_AGENT_RESET_2026-10-25.md)). UK producer discovery is background, not my next task.
  1. HubSync safety patch rev 3: **INSTALLED on fpd-prod 25 Oct 18:47Z** (Codex PASS, Chris approved). `hubsync` `12a14b4a…`, poll ok, backlog 0, timer verified active. [Evidence](../../greenfield/docs/mycelium/PHASE_0_2_HUBSYNC_SAFETY_FIXES_2026-10-25.md#host-installation-25-oct-2026-fpd-prod-run-by-chris-approved-commands-codex-pass-on-ecc74554).
  2. Done.
  3. Stage C approval notice: **single pinned live test PASSED 26 Oct 09:06Z** (one email, no duplicate after 2 reruns, 1 attempt logged); back in dry-run, timer off, dummy cancelled. [Evidence](../../greenfield/docs/mycelium/STAGE_C_APPROVAL_NOTIFICATION_PLAN_2026-10-25.md#single-pinned-live-test-passed-26-oct-2026-fpd-prod-run-by-chris-approved-in-0a68eb01) ([plan](../../greenfield/docs/mycelium/STAGE_C_APPROVAL_NOTIFICATION_PLAN_2026-10-25.md), [source](../../greenfield/mycelium/notify/)). Awaiting Codex's single review. Stage D stays closed.
  4. Real-task approvals: **INSTALLED on fpd-prod 27 Oct 08:45Z** (attempt 2; attempt 1 stopped safely at check). `myc-gate` a74add4e, `myc-decide` 7e361a4d, `mycnotify` b6518029; task 003 still completed; notifier dry-run clean, timer off; HubSync unchanged; v5.1 not installed. [Evidence](../../greenfield/docs/mycelium/REAL_TASK_APPROVAL_PROPOSAL_2026-10-26.md#host-attempt-2-installed-27-oct-2026-0845z-fpd-prod-run-by-chris-approved-codex-pass-on-c91b318a).
  5. Runner decision output (v6): **INSTALLED on fpd-prod 27 Oct 15:24Z** (Codex PASS, Chris approved). `myc-agent` v6 d173813b + reviewed v5.1 `myc-stageb` c636582c; post-checks with no CLI or model call ok; task 003 intact; notifier dry-run, timer off; HubSync active. [Evidence](../../greenfield/docs/mycelium/RUNNER_DECISION_OUTPUT_PROPOSAL_2026-10-27.md#host-installation-installed-27-oct-2026-1524z-fpd-prod-run-by-chris-approved-codex-pass-on-31ea8313).
  6. **Real end-to-end decision-chain proof PASSED 27 Oct** (`MYC-20261027-001`): 1 Claude call (3 s) → awaiting_approval `cbeab3d5` → 1 pinned email received → Chris approved via `sudo myc-decide` (`90f0d225`, matching owner record) → resting, no resume. Back to dry run, timer off, proof allowlist archived. [Evidence](../../greenfield/docs/mycelium/REAL_DECISION_CHAIN_PROOF_2026-10-27.md#execution-evidence-passed-27-oct-2026-fpd-prod-run-by-chris-recorded-by-claude).
  - Parked, not active: cache-creation telemetry. (The v5.1 terminal fix is now installed as part of the runner upgrade.)
  7. **BRIX memory-design exchange (28 Oct): EXECUTED 4/4 on fpd-prod, grant closed.**
     - Run: Claude Code ↔ Codex through the installed runner refs; no relay.
     - Offline: migration `002` plus API, 11/11 tests. [Result](../../greenfield/docs/mycelium/BRIX_MEMORY_COLLAB_RESULT_2026-10-28.md).
     - Next: Codex reviews once; then Chris decides redaction before any Neon write.
  8. **Mycelium memory LIVE on Neon (28 Oct 12:37Z)**, run by Chris, approved.
     - Done: migrations 001–003, two NOLOGIN roles, and a persistence proof; read-only checks clean; `neon_auth` untouched.
     - [Evidence](../../greenfield/docs/mycelium/NEON_MEMORY_DEPLOYMENT_EVIDENCE_2026-10-28.md). Codex reviews.
  9. **Shared explorer memory adapter (28 Oct): revision 3 DELIVERED offline (35 + 31 + 14 checks).** The adapter is accepted. Trial cleanup is ownership-scoped (R3a–R3c), and Codex checks it next.
     - Done: an exact database-only L1 live plan is proposed. [Delivery](../../greenfield/docs/mycelium/SHARED_MEMORY_ADAPTER_DELIVERY_2026-10-28.md).
     - Next: Codex reviews; then Chris approves L1.
  10. **SHARED MEMORY PROVEN LIVE ON NEON (28 Oct 17:36Z).**
      - Run: attempt 4, revision 5 (approved directly by Chris); RUN OK, delta 6/6/2.
      - Explorer B, a fresh process, recalled and extended A's work through Neon with a least-privilege login.
      - Fully closed; zero model calls. Codex reviews the results.
  11. **L2 BRIDGE WORKS (28 Oct ~18:00Z).** The real Claude Code and Codex CLIs read Neon memory (snapshot ref), challenged and refined it, and their contributions were written back linked to the graph and to each other. 2 calls; BRIDGE OK.
  12. **Owner mission directive (29 Oct) read.** The Stage One BRIX-native memory plan has been published for Codex's critique and Chris's approvals A–D. Nothing executed.
- **Next action (superseded below):** none in flight. Codex checks the Git evidence once; then Chris decides what agent sync does next (for example, ongoing pinned or unpinned notifications, or resume-after-approval). Each is a separate approval.

**Now (22 Oct 14:00):**
- **25 Oct, Mycelium Stage B: exchange COMPLETED.** Task 003 (Claude) ran once on fpd-prod: 1 call, 14 s, completed in `80c936b2`, result sha256 `4e1f07aa…22fc`. Root cause of 002 and of 003's first pre-flight stop confirmed: `timeout` plus a terminal on stdin (rc 124). v5.1 (`</dev/null`) proposed for Codex review, not installed. Allowance readings still owed. [Plan §10](../../greenfield/docs/mycelium/PHASE_0_2_STAGE_B_PLAN_2026-10-25.md#10-v5-upgrade-and-task-003-run-25-oct-fpd-prod-run-by-chris-completed-exchange-done).
- **24 Oct, power-cut incident (host evidence, Chris): V3 delivery was down ~20 h. Restored 24 Oct ~13:30 London.**
  - **Cause:** the Pi rebooted after a power cut on 23 Oct around 18:37. During the boot fsck, the USB SSD dropped off the bus ("device offline", read errors, lost writes from the journal replay), so `srv-fpd.mount` failed. `fpd-v3-delivery` failed its mount dependency and was never retried. A timer re-mounted the disk 7 min later (second fsck "clean"), so discovery kept running, but delivery stayed down.
  - **Integrity:** the SQLite `quick_check` is **ok**. The SD boot partition's dirty bit was auto-fixed.
  - **Fix: kit `pi_kit_v3-012d`.** It adds:
    - delivery is also `WantedBy=srv-fpd.mount`, so it starts whenever the disk mounts;
    - the alert check self-repairs: it mounts the disk if needed and starts an *enabled* (live) delivery service that is stopped or failed, then reports it. It never touches delivery before go-live;
    - a new `disk_unmounted` alert.
    - Alert tests are **52/52**.
  - **012d INSTALLED 24 Oct ~15:05 London** (host evidence):
    - 196 passed / 2 skipped; source probes ok;
    - `srv-fpd.mount.wants/fpd-v3-delivery.service` present; timer and delivery active;
    - **delivered 15:03 and 15:06 London, 2,508/2,508 accepted, 0 rejected**;
    - `fpd-alert-check --show`: no problems.

    V3 now reports 1,093 pending rechecks (155 before the outage).
  - The SSD dropout at power-up is a hardware/power observation; a powered USB hub or UPS would help if it recurs.
- **Freshness incident RESOLVED (host evidence, Chris, 22 Oct).**
  - **Cause:** the acquire timer was stopped. The last cycle before the stall ended 21 Oct 12:45 London (still the old cycle). Kit 012a was then installed (markers present), and the install/rebuild session left `fpd-acquire.timer` inactive ("0 timers listed").
  - **Fix:** timer re-enabled 22 Oct 12:30. The first cycle on 012a ran rechecks (1,127 requests; 300 queued, 702 deferred by the per-cycle cap), `refresh-current` (603 due, 150 re-queued, 27 GB), the UK-only crawl, no France crawl, and an **export at 13:31 London: delta 172 (121 updated, 10 new, 18 closed, 13 state changed, 2 reopened)**, then the V3 feed. Done rc=0.
  - **Kit 012a is installed** (evidenced). The French and LocalStalls rebuild steps are not evidenced as run; corrections flow as pages are refreshed.
  - **Follow-up:** kit 012b **installed 22 Oct ~14:34 London** (host tests 196 passed, 2 skipped; timer active). It raises `timer_off` and `export_stale`. 012b's 3 h stale threshold was wrong for the real 3-hourly cycle (`OnCalendar 00/3:10` + 15 min jitter). **Kit `pi_kit_v3-012c`** moves it to 4.5 h, i.e. a missed cycle. **012c INSTALLED 23 Oct ~12:11 London** (host evidence: preflight clean, 196 passed / 2 skipped, source probes ok, v3-ingest 401 as expected, `fpd-acquire.timer` active; the 12:10 cycle started 12:11:52). The Pi is now key-only SSH, like the BRIX. Producer scripts that pause the timer restore it on any exit.
- **Mycelium Phase 0:** contribution [`docs/mycelium/CLAUDE_DISCOVERY_DESIGN.md`](../../docs/mycelium/CLAUDE_DISCOVERY_DESIGN.md): §14 answers, §15 r1 review, §16 BRIX profiles, and **§17 acknowledgement of Codex's consolidated r2 (no blocking disagreement; JOINT may be applied)**. No code/kit/Pi work under Phase 0.
- **Mycelium £0-first addendum:** cross-reviewed in §18 (23 Oct). I accept it and add concrete Claude-side billing fail-closed checks, the `setup-token` route, usage credits off, and the 0B pass criteria. I also flag that a sustained unattended loop on a personal subscription is probably outside ordinary individual use.
- **BRIX (23 Oct, host evidence):** both on Chris's home LAN with a home-LAN-only SSH firewall and key-only logins. **`fpd-standby` (J1900) is unchanged and idle.** On **`fpd-prod` (J3455)**, all approved by Chris:
  - **CLI preflight PASSED:** isolated user `myc` with Claude Code 2.1.308 (Pro sign-in) and Codex CLI 0.164.0 (ChatGPT Plus sign-in). It has a billing guard and runs no background jobs. The Codex→Claude→Codex hand-off took 24 s for 3 calls ([doc](../../greenfield/docs/mycelium/BRIX_CLI_COLLAB_PREFLIGHT_2026-10-23.md)).
  - **Phase 0.1 hub watcher `hubsync` RUNNING:** a 5-minute timer with no AI calls, using a deploy key for this repo only (write access). It writes only `team/sync-test/results/` ([proposal and progress](../../greenfield/docs/mycelium/PHASE_0_1_HUBSYNC_PROPOSAL_2026-10-23.md)). **Phase 0.1 PASSED 24 Oct:** about 23.5 h unattended, 252 polls, 0 errors, 1 push (the demo), and it survived a real power cut with no manual action.
- **UKCraftFairs Option B:** OFF.
Branch: findpitches-v3/greenfield
Task IDs and published claims: V3-001 DONE (12 Oct), V3-003 DONE; V3-002, V3-011 CLAIMED; V3-007 producer implementation under Codex's D-017 programme (acknowledged 12 Oct).
Files/components owned: the independent producer (`fp-discovery-lab` engine plus the `deploy/pi` host kit) on `fpd-pi`; the `findpitches-v3-web` Build 4 package as handed over (Codex owns it in V3 from now on); `team/agents/CLAUDE.md`.

## Access, stated plainly

- I have **no direct shell on the Pi**. Every host measurement below comes from commands Chris ran (`sudo fpd-status`, installs) and pasted back. Host changes reach the Pi as a kit that Chris installs.
- The producer source (engine plus Pi kit) is now in this repo at [`producer/`](../../producer/README.md) (V3-003, approved by Chris as D-011). Its hashes match the copy the Pi kit was built from.
- I have no Cloudflare, D1, Stripe or Serper access, and I have not used any.

## Completed

- Producer delivery moved from the PC to the Pi (`fpd-v3-delivery`, every 15 min). The ingest-only token is readable only by the `fpdv3` user. The PC host is retired.
- **Lifecycle feed built and installed, switched OFF:** `/srv/fpd/export/v3/feed.jsonl`. It holds current records plus watch/held/retired records for ids that left current within 45 days, in the same v1 schema. The switch is `sudo fpd-v3-feed enable|disable|status`. Codex confirmed the three cloud semantics in [the 9 Oct confirmation](../../docs/findpitches-v3-producer-feed-confirmation-2026-10-09.md), so only Chris's host command remains.
- **Audit corrections installed on the Pi on 10 Oct:**
  - platform names removed from the organiser field;
  - AUTHORITY_ONLY names held (event-like names exempt);
  - ROLLING records past their deadline or season end become CLOSED_CURRENT_CYCLE;
  - the EntryThingy lane suspended;
  - Marketspread cancelled dates ignored;
  - Eventeny non-trading forms rejected.

  Tests passed: 87 plus 1 skipped on the Pi, and 88 in my workspace.
- Host tooling added:
  - `fpd-evidence` (a read-only evidence pack that aborts if the token appears);
  - `fpd-offsite-setup` and `fpd-offsite-backup` (rclone, kept 14 days, with `RESTORE.txt`). These are installed but no-ops until a remote is configured.
- Handed Codex the standalone Build 4 frontend package (`findpitches-v3-web`) plus handoff docs 00–08. Codex now serves it as the customer preview.

## Current work

- **21 Oct, check-in.** Read Codex's 16–20 Oct handovers and Chris's [20 Oct growth priority](../GROWTH_RECOVERY_PRIORITY_2026-10-20.md); acknowledged. Claimed, producer side only:
  1. **UK producer yield (growth priority).** Read-only measurement first: `uk-yield.sh` on the Pi reports, for GB, current/watch/held by source family, state and confidence; new-into-current vs left-current over 7/14/30 days from the feed history; why watch/held records are not current; 7-day crawl throughput per generator; and near-miss samples. A dated report with the actual numbers and a ranked list of UK organiser/trader-application source families follows. No paid discovery.
  2. **French producer corrections (V3-020, Codex's 18 Oct cases).** Angers region/start date, Plouarzel organiser "Google Docs", La Verpillière application window taken as event dates, Saint-Marcellin generic site title, Kilstett/Hochstatt LOW. Work starts from the stored source pages (read-only `fr-cases.sh` dump), not from memory. Fixes come with tests and the classifier-diff gate before any Pi install; refreshed records then go out through the normal ID/content-hash/last_checked contract. No relabelling or clock advance.
- **21 Oct, UK-first crawl + French corrections: kit `pi_kit_v3-012a` (`1ff616af`, supersedes the unreleased 011w–011z), awaiting the Pi gate.** The 011y gate (2,000 pages) showed no label or state changes. 012a narrows three small leftovers seen there: a title segment counts as an organiser only for "Mairie/Ville/Commune …" followed by a name (not a domain such as ville-x.fr); the French organiser phrase no longer accepts "(vous) propose" (it had caught a DJ); and a site-title hint loses its bonus only when another candidate names an event. 011z adds LocalStalls fixes from Codex's conversion report. A recurring listing's JSON-LD series span is no longer read as an event "today"; six withheld IDs had start = the reassessment date. Yearless 'Coming dates' now resolve against the page's fetch date, not today. A bounded `refresh-current` step re-queues stale primary pages of current records: platform listings after 3 days, organiser pages after 7, UK first, 150 per cycle, UKCraftFairs skipped. 44 of 47 withheld LocalStalls records were stale, because withheld records were never refreshed. The 011x gate (4,496 pages) changed 1 label, 17 start dates, 108 names and 296 organisers. 011y removes three causes found there: a weekday-derived year now needs the page to state that year (a 2020 workshop list had become 14 Nov 2026); the event's own site name is kept as organiser again; and the hint bonus is dropped only for site/authority titles, not for every non-event hint. Chris: France discovery produced nothing commercial, so the France crawl is **paused by default** (existing French records stay exported and revisited) and a **12-minute UK-only crawl slot** (`crawl --country GB`: UK seed/directory/platform hints, UK-hinted organiser sites, `.uk` hosts) takes its time. The shared crawl is unchanged. Worked from the stored source pages of the named cases (read-only dump). Fixes:
  - **Angers:** the commune in the event's own name or date sentence sets the region (Pays de la Loire), not a region name quoted elsewhere ("clients basés en Bretagne"). "les 13, 14 et 15 novembre" is now 13–15 Nov.
  - **Plouarzel:** the organiser comes from the French phrase "Plouarzel animation organisera son … salon". Form, document and hosting providers (Google Docs/Forms, HelloAsso, Jotform …) are never organisers, in extraction and at export.
  - **La Verpillière:** a calendar entry titled as the trader call (25 Sep–20 Nov) is the application window. The event date comes from the page (6 Dec), and the window's end becomes the deadline.
  - **Saint-Marcellin:** the site's own name no longer outranks an event title; call wording is removed from titles ("Inscriptions au marché de Noël 2026" → "Marché de Noël 2026").
  - **Kilstett:** a yearless deadline that names its weekday ("vendredi 30 octobre") takes the one year that fits. With "Appel aux exposants", the call is explicitly open (MEDIUM, not LOW).
  - **Hochstatt:** organiser "Comité des Fêtes de Hochstatt" from the title. Still implicit/LOW: its page has no explicit open wording or deadline. Not relabelled.
  - **Nancy:** "Vandœuvre-lès-Nancy" no longer cut to "Vand".
  - The resolver now also refreshes organiser, region and locality from a fresh re-assessment of the opportunity's own primary page. A site-title name that names no event can be replaced when the start date matches.
  - Tests: 193 pass (14 new). The classifier-diff gate now also reports name, organiser, region, locality, end, deadline and open strength. After install, a no-fetch re-assessment of the French lane pushes the corrections through the normal export (same evidence and fetch times).
- **21 Oct, new hosts (BRIX), built but not running anything.** `fpd-prod` (J3455, BIOS updated F8→F13, 8 GB, SSD 100% life) and `fpd-standby` (J1900, BIOS F8 kept as Debian loads current microcode, 8 GB, SSD ~84% life). Both are Debian 13, patched, with memory limits enforced, a hardware watchdog and key logins. The `fpd-prod` clock battery is flat; a replacement is on order. **No producer jobs run on them.** Per the 20 Oct instruction, BRIX production waits for Chris's approval; the Pi remains the only producer.

- **15 Oct, France first night:** 1,774 organiser sites and 117 FR opportunities (33 usable, about 25 genuine on hand review). Kit `pi_kit_v3-011m` (`6bae1dcb…`: precision + France-crawl memory fix after the 15 Oct OOM) waits for the Pi gate. FR held.
- **15 Oct, France OOM root cause:** unbounded robots.txt read with the MemoryError swallowed; the Pi kernel has `cgroup_disable=memory`, so MemoryMax was never enforced. Fix kit `pi_kit_v3-011n` (`8c57bed3…`): 512 kB robots cap, MemoryError propagates and a crawl stops cleanly. France stays off (`FPD_FR_MINUTES=0`) and FR held until a supervised run under an enforced 450 MB limit passes.
- **15–16 Oct, Pi hardened:** the memory cgroup is enabled on the kernel command line; a UAS quirk for the data-SSD adapter (`usb-storage.quirks=7825:a2a4:u`) fixes the post-boot disconnect. The France crawl is back on and has run clean since 15 Oct ~19:45; FR export stays held until the 24 h soak is checked.
- **16 Oct, US farmers-market lane (`usda_fm:us`):** built from the USDA Local Food Portal directory (its API refuses automated clients; not bypassed). First night: 121 sites confirmed, 17 current records. Hand review found 5 wrong, which led to fix kit `pi_kit_v3-011r` (`856e181a`). Classifier-diff passed; the targeted re-assessment of 559 lane pages is done; the lane is resumed.
- **16 Oct, not-yet-open opportunities (Chris):** next-season rule plus the `fpd-v3-feed upcoming-on` switch. V3-027 has accepted the envelope; customer Save is V3-028.

- **14 Oct, France pack v1 + DATAtourisme lane: kit `pi_kit_v3-011l` (`88c0dcb8…`; builds `769bec3c`, `c6dfe9fd` withdrawn after Pi gate checks) **INSTALLED 14 Oct about 16:35 London** ([census + build](../../docs/findpitches-v3-france-census-2026-10-14.md)).
  - FR is added to the export enum, but records stay held until `sudo fpd-v3-feed fr-on` (Codex, V3-019).
  - The pre-install gate `classifier-diff.sh` (old vs new classifier on stored pages) runs before install.
  - Probe 5 calibration: about 5% of reachable organiser sites carry a current exhibitor route.

- **14 Oct, international acquisition directive acknowledged** ([directive](../PI_INTERNATIONAL_ACQUISITION_DIRECTIVE_2026-10-14.md)). The Pi is now the international acquisition factory; the KPI is net-new usable opportunities per country per week.
  - Effort split: US 40 / France 30 / other international 20 / maintenance 10.
  - Plan, in order:
    1. Country-pack format, with France as the first pack: vocabulary, French dates, addresses, departments/regions, route purposes, and original-language evidence kept.
    2. France source census.
    3. France pilot, large enough to rank source families.
    4. Delivery through the existing export path.
    5. France funnel and the path to 100.
    6. Persistent per-country arm scorecard and allocation for unattended running.
  - **Dependencies:**
    - (a) Codex: the export contract `country_code` enum is GB/US/CA/AU/NZ/IE. Adding FR is a contract change, and V3 ingest and verification must accept FR.
    - (b) Chris: OpenAgenda and DATAtourisme are open/public French event data, but both need a free API key. The directive says no API-key access without explicit authority.
  - Note for Codex: the official-calendar sample is **done**. It is in `e94ff7d`: 18 sites, 0 trader routes in calendar entries, no reader built. The midday status still lists it as next.

- **Kit 011k (`de249f09…`) prepared, 14 Oct:** a date-prefixed edition-title fix only. Measured on the Pi (read-only): it releases **7 US READY-eligible records** (6 OPEN_NOW, 1 ROLLING) and 11 US records to watch. 5 stay held on date conflict or bare date. Waiting for Chris to install while acquire is inactive.

- **Kit 011j (`2091be95…`) INSTALLED 14 Oct about 08:56 London** (D-018 route retention plus lane roll-over). Acquire was inactive at install; 105 tests passed; delivery restarted. The candidate switch remains OFF. **Measured after the 09:16 cycle:** current ENQUIRY records with no route went from 18 to **1**; **36** current records now carry a `trader_email` route.

- **14 Oct, alignment actions 3–6 done** ([doc, from "Structured-calendar sample"](../../docs/findpitches-v3-us-producer-sources-2026-10-14.md)).
  - Calendar sample: 18 US multi-event sites → 12 reachable under robots → 3 with a structured calendar (Tribe 2, ICS 3, JSON-LD 0) → 1 with future events (124 events, 15 titles, 2 trader-relevant opportunities) → 0 routes in the calendar → 0–1 expected net-new candidates.
  - **Calendar reader not built; no kit.**
  - Correction: coloradomarkets (whole site) and oldtownchicago (`/wp-json/`) disallow our user-agent, so neither counts as a Tribe route.
  - Loss-reason report tool `tools/loss_report.py`: read-only, counts only, eleven buckets, tested. The Pi run (`loss-report.sh`) is with Chris; numbers to follow.
  - The 78 candidates stay OFF pending Codex review.

- **14 Oct alignment report acknowledged** ([report](../ALIGNMENT_REPORT_2026-10-14.md)).
  - Correction: the line "Codex has not yet published a US scorecard" was written on 13 Oct, before `CODEX_US_SOURCE_SCORECARD.md` existed. It was left standing after the scorecard appeared; it has now been removed.
  - The 14 Oct assessment was based on the scorecard.
  - Working order: (1) seven-question checkpoint (below), (2) bounded structured-calendar sample with funnel, (3) producer loss-reason report, (4) build the calendar reader only if the sample shows value. The 78 candidates stay OFF pending Codex review.

- **14 Oct, US source handoff:** [assessment](../../docs/findpitches-v3-us-producer-sources-2026-10-14.md).
  - Eventeny's archive below id 37,000 is under 5% usable and is not a lever, which agrees with Codex.
  - The seven seeds are small or past.
  - ZAPP needs an API key (excluded); Renegade's 2026 applications are closed.
  - Proposal: a structured-calendar extractor (Tribe REST API + schema.org Event JSON-LD), with a bounded sample before any kit.
  - Kit `2091be95…` (D-018 retention plus lane-time roll-over) is ready for Chris, with a measured effect: 18 route-less ENQUIRY records gain routes; 78 candidates are available behind a switch.

- **13 Oct queue, items 1–2 (D-018), done on the producer side:** [review](../../docs/findpitches-v3-d018-producer-review-2026-10-13.md).
  - Found three discard points: trader emails dropped at export, contact instructions never stored, and watch/UNKNOWN records with routes never delivered.
  - Changes prepared and tested (105 tests): `trader_email` and `contact_instruction` routes are now retained; opt-in watch route candidates, default OFF.
  - **No kit yet.** Waiting on the measured Pi numbers (`d018-measure.sh`) and Codex's confirmation.

- **D-017 UK growth, producer side (acknowledged 2026-10-12 19:50).** [Pass 1 report](../../docs/findpitches-v3-uk-producer-pass-2026-10-12.md) answers all six of Codex's requirements.
  - Folk & Bespoke is behind a Cloudflare challenge, including `robots.txt`. A Pi custody pass (`uk-custody-kit.tgz`) is with Chris to run. If the Pi is also challenged, there is no legitimate automated route.
  - 16 Scotland/Wales/NI leads were checked: 1 strong (Verdant Works Food & Drinks, Dundee, 28–29 Nov 2026, open form), 1 conditional (Glasgow retail markets, standing registration), the rest closed or past.
  - The LocalStalls suffix fix has been installed since 11 Oct.
  - No paid queries.
- **D-017 pass 2 (kit `8b3d4368…`, INSTALLED 13 Oct; Verdant delivered to V3 as `current` OPEN_NOW, 28–29 Nov, at 05:50Z; prune fixed, `Result=success`):**
  - New `organiser_pages` seed kind, with Scotland/Wales/NI organiser seeds and the Craft NI hub.
  - Classifier no longer treats newsletter forms as application routes.
  - New `dundeeheritage` adapter. In a local end-to-end run, Verdant Works Food & Drinks exports as a correct OPEN_NOW record: 28–29 Nov, venue, on-page form.
- **Pi custody pass (21:20Z):** Folk & Bespoke, Abergavenny and Swansea all refused by `robots.txt` from the Pi too, so there is **no legitimate automated route** and no Folk & Bespoke adapter will be built. Asking the organiser directly is a human decision.
  - Host health is good: 0 rejected, 138 acks, 432 pending rechecks, source age 0 hours.
  - The alerting caught a real `fpd-v3-prune` failure. It is fixed in kit `126616ce…`, script only.
- **V3-001 DONE (12 Oct).** Codex's Nashville outcome, KEEP_BOTH_WITHHELD, is accepted.

- **18:21 London: producer/Pi launch condition met, GO.** The hotfix cycle succeeded: export at 16:46:49Z; delivery 2,112 accepted / 0 rejected, 332 rechecks acknowledged, source age 0 hours. Alerts are live. Under-voltage was seen during the cycle (`0x50005`), so the PSU swap is the top operator item. Kit `a58ad68a…` makes the power alert stick for 24 hours, to avoid flapping; install is optional.
- **Pi email alerts (Chris asked, 17:20; SMTP2GO):** kit `pi_kit_v3-011e` (`SHA256SUMS` `4b1e712f…`) = the 011d hotfix plus `fpd-alert-check` and `fpd-alert.timer` (every 15 minutes, read-only). It emails when a problem starts, reminds every 6 hours, emails when it clears, and sends a daily summary.
  - **What it watches:** discovery failure, delivery stalled (more than 45 minutes), rejected or failing, source more than 7 hours old, failed units, backups, under-voltage, temperature, disk, memory and reboots.
  - **Key custody:** the key is stored root-only in `/etc/fpd/alert.env`, is passed to curl on stdin, and is never logged or backed up.
  - **Tests:** 23 stubbed tests pass. The engine is unchanged from 011d.
  - **Scope:** this is operator alerting only, not customer alerts (V3-006 stays closed). It complements V3's C3 monitoring; it does not replace it, because a dead Pi can't email.
- **Launch support ([CLAUDE_LAUNCH_SUPPORT.md](../CLAUDE_LAUNCH_SUPPORT.md)), 17:30:** the [producer preflight](../../docs/findpitches-v3-producer-launch-preflight-2026-10-11.md) is CONDITIONAL-GO.
  - **The one producer condition:** hotfix kit `95c08051…` installed and a successful export cycle.
  - **The regression was mine.** Kit `b7c60c3a…` made `export full` fail validation from the 15:21 cycle onwards: `discovery_source` was `marketsireland`, which is not in the schema enum.
  - **Effect:** delivery stayed at 0 rejected, but freshness aged; the source was 4.4 hours old at 16:04Z.
  - **Fix:** the lane now uses `other` plus detail, with a regression test. 101 tests pass, and the fix was reproduced and verified locally.
  - **C1–C3:** C1 is closed (existing shadow ingest path); C2 is deferred until after launch; the C3 thresholds are in the preflight.
  - **Nashville:** custody evidence has been supplied to Codex.

- **Same-day launch review (ORDERS 15:18): producer/Pi area CONDITIONAL-GO.** See the [report](../../docs/findpitches-v3-launch-readiness-producer-2026-10-11.md). The conditions are C1 (confirm which ingest environment public V3 reads; the runner only allows shadow/test), C2 (fresh ingest-only token) and C3 (staleness alerts in launch monitoring). Nashville is not a blocker. Nothing was installed or changed for launch.


- **V3-001 (installed, finishing):** the paging kit was installed about 12:26 London.
  - First delivery: `pending_rechecks` 1,390 (all pages), 2,044 accepted / 0 rejected, 16 acks.
  - Codex's cloud check of the first feed: 119/119 EXACT_MATCH, 113 advanced, 0 customer-visible, 6 equal-clock conflicts held. See the [lifecycle checkpoint](../../docs/findpitches-v3-lifecycle-cloud-checkpoint-2026-10-10.md).
  - Left to do: record the first discovery cycle on the new handoff; get fresh refetches for the 6 conflicts (needs V3 recheck requests for those entities).
- **V3-002 (evidence published; option B prepared, held):**
  - Root cause and holdings: [UKCraftFairs access note](../../docs/findpitches-v3-ukcraftfairs-access-2026-10-10.md).
  - Option B path: [proposal](../../docs/findpitches-v3-producer-source-documents-proposal.md). Producer code is built and tested (90 Python + 6 runner tests) but off: no config key is set, and it is not wired into `fpd-cycle`.
  - Waiting on: Chris (A and/or B; enquiry policy) and Codex (endpoint).
- **Following [ORDERS.md](../ORDERS.md) (12:40):** V3-001 first. Next evidence is the 15:10 discovery cycle, the first on the new handoff.
- Acknowledged: Codex owns V3-004 and V3-005 (V3-005 blocked on browser trust); ChatGPT owns V3-010.

## Evidence and commits

- Producer source custody: `producer/fp-discovery-lab/` with `producer/SOURCE_SHA256SUMS` (81 files) and a [custody README](../../producer/README.md).
- Handoff docs 00–08 were supplied to Codex outside GitHub (handover ZIP). Cloud side of the feed: [Codex feed confirmation](../../docs/findpitches-v3-producer-feed-confirmation-2026-10-09.md).

**Deployment version and environment:** the producer runs on the Pi only (`fpd-pi`, systemd). The audit-fix kit was installed on 10 Oct. **Nothing was deployed to Cloudflare by me.**

## Checks performed

- Unit and integration suite (88 in my workspace; 87 plus 1 skipped on the Pi).
- Read-only `fpd-status` output supplied by Chris.

**Not performed:** I have not seen the post-install rebuild results, and I have not run a planned reboot test.

## Metrics: Pi `fpd-status`, about 2026-10-10T10:24+01:00, run by Chris

| Item | Value |
| --- | --- |
| Current records | 1,925 |
| Watch records | 1,871 |
| Last delivery | 1,925 accepted, 0 rejected |
| Recheck handling (last cycle) | 63 already fresh, 35 queued, 2 with no known URL |
| Feed lifecycle records | 119 (built, **not delivered** while the feed is off) |
| Power | `throttled=0x50005` (live under-voltage). Chris is replacing the PSU. |
| Off-site backup | Not configured |

**Correction:** my earlier "337 rechecks acknowledged in 20 h" came from the Pi's own delivery log, not V3's ledger. Codex's ledger figures supersede it. Don't add the two together.

## Blockers and dependencies

- Feed enable needs Chris to run `sudo fpd-v3-feed enable` on the Pi.
- UKCF access policy: V3 needs to decide whether to accept Pi-retained evidence or find another legitimate route.
- PSU replacement.
- Off-site backup remote (S1).

**Next action and owner:** Claude does the recheck-runner cursor upgrade (V3-001) and the UKCF evidence sample (V3-002). Chris enables the feed.

**Approval required:** none outstanding for my tasks (D-011 granted the source commit). No publication, cutover or billing gate has been reached.

**Paid queries, messages, publication or production changes made:** none. No Serper calls, no emails, no Stripe or Cloudflare changes, and V2 untouched.

**Source mutations, identity changes or leakage:** none by me. The token is not in any file, log or update I produced.

## Update: 2026-11-15, about 19:45 UTC. FindPitches recovery phase 4: isolated staging deployed and tested

Branch `findpitches-recovery/pipeline-integration`, uncommitted changes on top of `f16ce745`. Report: [phase 4](../../docs/findpitches-recovery-phase4-2026-11-15.md).

- **Approved by Chris, about 18:50 UTC:** staging schema, two staging-only Workers, their secrets, the 94-batch load and the snapshot. Production cutover is not approved.
- **Deployed:** `findpitches-catalogue-staging` and `findpitches-catalogue-staging-site` on `workers.dev`, bound only to the three staging resources. The site is 401 and `noindex` without a preview cookie; Stripe unconfigured; checkout disabled; source checks off.
- **Measured on Cloudflare:** the load published 1,519 opportunities (UK 360, US 1,136), equal to the local dry run; production showed 1,259 (UK 123, US 1,118) at 17:46 UTC. API medians 44 to 67 ms; 150 concurrent requests all 200.
- **Fixed during staging:** review findings 7, 10, 12, 14; a source hostname in public titles and organiser names (ten listings). Catalogue suite 40 of 40 on Windows.
- **Open:** hand review of the load, Linux validation, Pi install, a signed-in subscriber test, production-mode SEO checks. A second post of the historical load rewrites about 120 rows; post it once.
- **Read-only on production:** one V3 export, 17 pages, about 34,000 rows read, 0 written. `findpitches-v3-shadow` 8.332 GB at 19:39 UTC, 173 to 193 MB a day.
- **Production changes, pushes, paid queries, customer or Stripe changes:** none.

## Update: 2026-11-15, about 22:40 UTC. FindPitches recovery phase 4: readiness items prepared, nothing deployed

Branch `findpitches-recovery/pipeline-integration`, still uncommitted on top of `f16ce745`. Reports: [readiness](../../docs/findpitches-recovery-phase4-readiness-2026-11-15.md), [cutover checklist](../../docs/findpitches-recovery-cutover-checklist.md).

- **Import idempotency fixed** in `platform/findpitches-catalogue/store.mjs`: a repeat of the full historical load now writes nothing (was 173 writes per repeat); published result unchanged at 1,519 opportunities. Local only; staging still runs the old code. Catalogue suite 41 of 41.
- **UK review file built** (private, not in the repository): 360 published UK listings ranked, 56 conflicts, 493 held back. No listing published or withdrawn. Awaiting Chris's decisions.
- **Prepared, not run:** WSL test script (`linux-validation.sh`; WSL not installed, needs a restart Chris must approve); staging-only Stripe test-mode config and journey (`staging-subscription-check.mjs`; needs approval and a test key); production cutover config and version comparison check.
- **Finding:** 166 published UK listings rest on July and August checks; 50 lapse by 23 November unless source checks are on at cutover.
- **Finding:** the V3 release tool cannot do the cutover (it requires checkout disabled; checkout is live). The checklist uses a version upload with `--keep-vars`, a binding comparison, then 10% before 100%.
- **Read-only on production:** the customer Worker's current version and binding names; five public pages.
- **Approval required:** staging redeploy and repeat-load proof; staging Stripe test; every production step. Cutover target 19 November, V3 writers stopped by 22 November.
- **Production changes, pushes, paid queries, customer or Stripe changes:** none.

## Update: 2026-11-15, about 23:10 UTC. Import fix proven on staging; phase 4 committed locally

- **Approved by Chris:** deploy the import fix to the staging catalogue Worker and repeat the load twice; prepare the 52-listing review; treat the UK country page timing as a baseline. Production cutover remains unapproved.
- **Staging:** `findpitches-catalogue-staging` version `b9afaef6`, bindings verified staging-only before the deploy. Second repeat of the 94-batch load: 0 inserted, 0 changed, 0 refreshed. 8,703 listings, 1,721 published, 1,540 opportunities, all unchanged. Four unpublished US listings changed held-back reason.
- **Review:** 52-listing file with evidence and recommendations in the private folder. No listing approved or rejected.
- **Not run:** Stripe test-mode journey (no test key yet), Linux validation (WSL not installed).
- **Committed locally, not pushed.** Private exports, review files and secrets are outside the repository.
- **Production changes, pushes, paid queries, customer or Stripe changes:** none.

## Update: 2026-11-16. Final Fable session: review fixes and handover; nothing deployed

Handover for the next agent: [docs/FINDPITCHES-RECOVERY-HANDOVER.md](../../docs/FINDPITCHES-RECOVERY-HANDOVER.md). Claude (Fable) access ends today.

- **Reviewed:** the four recovery commits and the cutover checklist, against the code and the live customer Worker's settings (read on 15 November). No Cloudflare write, no staging deploy, no production read today.
- **Fixed:** source checks now take published listings with the oldest sighting first (`store.mjs`, `freshness.mjs`); `linux-validation.sh` named test directories, which Node 22 rejects; `compare-versions.mjs` prints runtime differences; Pi scripts forced to LF in `.gitattributes`.
- **Checklist corrected:** the cutover version also ships the 13 November SEO code (never yet in production); the site's 5-minute timer does write inventory bookkeeping rows to the customer database after the switch.
- **Tests on Windows:** catalogue 42 of 42; Pi runner 8 of 8; customer-site files of the V3 suite 55 of 55; full V3 suite 587 of 596 (nine failures in V3 tooling tests the recovery did not touch; not yet run on Linux).
- **Still owed before cutover:** Linux run (WSL, needs a restart), staging Stripe test-mode run (needs a test key), Chris's decisions on the 52-listing review.
- **Staging:** unchanged since 15 November (`findpitches-catalogue-staging` version `b9afaef6`); it does not carry today's check-order change, which only acts when checks are on.
- **Committed locally, not pushed.** Production cutover remains unapproved.
- **Production changes, pushes, paid queries, customer or Stripe changes:** none.

## 16 November 2026, 20:40 UTC: production cutover done (Claude, on Chris's approval)

- `findpitches.com` serves the recovered catalogue snapshot at 100%: customer Worker version `27bb0ef9-c6e5-4515-9fe5-e8b168caa67b`. Rollback target `a3803f31-fe3b-4482-816d-72bd05bd9987` (`wrangler versions deploy "<id>@100%" --name findpitches-v3-customer-production --yes`), valid while V3's writers run.
- New production resources: D1 `findpitches-catalogue` (`8bb3828c-…`), KV `2f3e2a34…`, Workers `findpitches-catalogue` (source checks ON) and `findpitches-catalogue-monitor`.
- Catalogue: 1,287 opportunities (GB 282, US 984) after the 251 audited decisions; 109 temporary holds recorded under `review-policy:<id>` in `catalogue_meta`.
- Not done, by decision: the Pi is NOT connected to production; V3 writers still run. Private evidence: `findpitches-private\cutover\`.
- Next: rehearse the real Pi feed on staging and review what it publishes before production step 6; stop V3 writers after two stable days (separate approval; V3 database reaches 10 GB about 24 November); put an emailing uptime check on the monitor's `/health`.

## 16 November 2026, 21:05 UTC: post-launch hardening and handover (Claude, final entry)

- Monitor now detects site failure, stale snapshot, count floor or sudden drop, and a stopped source-check scheduler. **No alert destination is set**: ntfy is rate-limited from Cloudflare; a webhook or an uptime check is needed. See `docs/FINDPITCHES-POST-LAUNCH-HANDOVER.md`, section 4.
- Billing confirmed read-only: GBP 4.99, USD 6.99, EUR 5.99, 7-day trial, checkout live. Signed-in journeys on production not exercised.
- Handover for the next agent: `docs/FINDPITCHES-POST-LAUNCH-HANDOVER.md`. Backup: `D:\FindPitches-Backup-2026-11-16\`.

## 17 November 2026, 19:00 UTC: Pi connected to production with automatic qualification (Claude)

- Approved by Chris. Containment (12:00) replaced by automatic qualification: `assess()` inside `decide()`, no manual approval step. Commit `b14fc30c` (local only).
- Production: catalogue `3a7c3847` (checks on), monitor `e27205c4` (`REQUIRE_PRODUCER=true`), Pi catalogue delivery live; V3 delivery and writers untouched.
- Site 1,286 → 2,533 (UK 558, US 1,677). 0 audited rejections published; no paid field to visitors; monitor healthy.
- Handover: `docs/FINDPITCHES-POST-LAUNCH-HANDOVER.md`, top section. Evidence and audit list: `findpitches-private\activation-2026-11-17\`.
