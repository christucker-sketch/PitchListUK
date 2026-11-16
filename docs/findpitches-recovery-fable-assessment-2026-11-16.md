# Fable handover assessment — 16 November 2026

Scope: the engineering handover, production cutover checklist, phase4 readiness, Linux validation script and production version-comparison guard. No production or Pi operation performed for this assessment. Target remains the controlled19November cutover.

**FABLE-NEEDED: no demonstrated launch blocker depends on Fable's continued access.** The architecture, resource names, private artifact paths, staged commands, known limitations and rollback are documented. The Stripe renewal defect is understood and handled by Codex. Fable's access expiring today does not itself require postponement or a broader rewrite.

Optional last-day knowledge capture; ask only if convenient:

1. “Do you have the exact source commit/build manifest for live customer version `a3803f31-fe3b-4482-816d-72bd05bd9987`? The handover says it is not recorded. If not, confirm that; the approved cutover must explicitly include the documented SEO/code delta.” This would simplify attribution/minimal-release preparation; the existing pinned-version rollback does not depend on recovering the commit.
2. “Are any uncommitted fixes, diagnostic logs, private artifacts or accepted exceptions needed for cutover missing from the handover's paths? In particular, do you have the exact nine Windows failure names/logs and the intermittent catalogue-test failure log?” Useful history, not a reason to wait: Codex can reproduce and compare against the named base.

Do not send credentials, customer exports or private paid URLs with either answer. No message has been sent to Fable by this agent.

| CODEX-CAN-HANDLE | Launch significance / next action |
|---|---|
| Linux catalogue, producer and Pi-script suites; classify existing V3 failures against `8189eaea` | Required acceptance evidence. WSL/restart or another approved Linux environment is the environment dependency, not Fable. Investigate the known flake; do not retry it away. |
| Staging catalogue alignment with16November source-check ordering and repeat-load proof | Separate staging catalogue deployment still needs owner approval; today's grant covers only the customer Worker. Verify exact existing D1/KV and zero-write replay. |
|52-listing review and applied decisions | Owner decision gate. Codex can validate the CSV and apply approved decisions; neither agent can invent Chris's choices. |
|External health monitoring | Configure an existing approved monitor before/on cutover: snapshot age>2hours, producer age>6hours after producer connection. Provider/account/notification authority must be established; do not start a new monitoring platform. |
|Fresh production preflight, backup/bookmark, version comparison and rollback rehearsal | Run only under separately approved production scope. Re-read active version/settings rather than trusting15November measurements. No heavy V3 queries. Version comparison proves settings preservation, not code equivalence. |
|Production billing compatibility | Staging preview establishes GB TEST journeys; global/live/native billing remains a separate code path. Preserve all live bindings/prices and use focused local production tests plus explicit cutover smoke/rollback criteria. Do not switch staging into production mode. |
|Production-only SEO and mixed-version behaviour | Document the complete code delta (now including the preview-only reservation correction), test redirects/robots/canonicals locally, preserve versioned assets and use the finite staged cutover. Uncertainty about scheduler ownership or runtime serialization can be settled from provider documentation/preflight, not Fable memory. |
|Pi kit rehearsal, feed timing and eventual V3 writer stop | Owner access/approval gates. Preserve V3 delivery until the new delivery has held for a day; stop writers only after the stated observation period. This ends fast rollback. No Pi work was authorised today. |
|Repository safety and backup | Commit safe local changes; no GitHub push. Earlier history contains paid-source fixture URLs, so a clean latest diff alone does not make the branch safe for public publication. Back up locally/private storage under owner direction. |

**Cutover decision:** Stripe staging acceptance alone is not production GO. Before19November, close Linux evidence, owner review decisions, source-check/replay alignment, monitoring and the exact production approval/preflight gates. Preserve the19November cutover/21–22November writer-stop sequence and rollback window; investigate any capacity slippage without unapproved production writes.

Sources: [handover](FINDPITCHES-RECOVERY-HANDOVER.md), [cutover checklist](findpitches-recovery-cutover-checklist.md), [Stripe evidence](findpitches-recovery-stripe-audit-2026-11-16.md).
