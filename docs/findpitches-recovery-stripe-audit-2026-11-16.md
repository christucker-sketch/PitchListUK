# Recovery Stripe validation audit — 16 November 2026

## Final decision — 16 November 2026, 13:44 UTC

**Stripe staging validation: GO for the isolated GB/Stripe TEST acceptance scope. Production cutover: NOT authorised and not yet GO.** This final section supersedes earlier NO-GO/approval-pending/cleanup-pending checkpoints, which remain below as history.

Chris explicitly approved deployment of only the completed-Checkout reservation fix to the existing staging customer Worker. Deployment review confirmed the only application diff was `platform/findpitches-v3/customer-billing.mjs`; supporting changes were tests, operator validation tooling and evidence/hub documentation. No other runtime, frontend, pricing, migration or production configuration changed. Application version **`a015aee1-e888-4622-9f34-025c6930098a`** deployed successfully; existing assets were unchanged. [Before](findpitches-recovery-stripe-deployment-before-2026-11-16.json)/[after](findpitches-recovery-stripe-deployment-after-2026-11-16.json) binding comparison passed, preserving authentication secrets, staging D1 `5197ce4f-d575-40c0-901a-0c28d651ef31`, staging KV `38c425b4e661440c9f2b86f17a1d178f` and unrelated settings. TEST settings were then re-enabled using individually verified existing test-only resources.

### Actual completion evidence

| Required behaviour | Result |
|---|---|
|Previously failing renewal after genuine completed Checkout and provider lapse|**PASS:** Checkout succeeds immediately; no HTTP409. No D1 repair or test-account replacement used.|
|Unfinished Checkout idempotency|**PASS:** repeated renewal calls, including after cancellation return, use the same unfinished Checkout.|
|No second free trial|**PASS:** returning hosted page offers £4.99/month with no trial; completed renewal becomes Pro/active, provider trial_start and trial_end are null; completed test Checkout records499pence paid. This replaces the withdrawn earlier inference.|
|Hosted cancellation return|**PASS:** actual hosted merchant Back link returns to staging pricing with checkout=cancelled; account remains free. Same Checkout resumes successfully.|
|Hosted completion and ownership|**PASS:** Stripe test card payment returns to staging, owned confirm endpoint responds200, server grants Pro and rendered GB application link is visible.|
|Browser logout and revocation|**PASS:** actual account Sign out control signs out; replay of the prior cookie remains signed out. Anonymous API and browser both withhold the known application URL.|
|Earlier first-trial/portal/failure/fallback scenarios|Prior actual hosted trial, portal cancel/resume, GB/US isolation, browser/API lapse redaction, payment failure/recovery and webhook-disabled independent refresh remain valid; no need to restart the audit.|
|Real provider delivery|**PASS:**23real Stripe event IDs across Checkout completion, subscription update/deletion and invoice success/failure have processed staging D1 receipts and pending_webhooks0. One additional event intentionally suppressed for the fallback test is labelled separately. Final correlation measured13:36:54UTC, before teardown.|

[Renewal/browser continuation:19/19PASS](findpitches-recovery-stripe-renewal-2026-11-16.json) · [actual deliveries](findpitches-recovery-stripe-delivery-2026-11-16.json) · [final closeout](findpitches-recovery-stripe-closeout-2026-11-16.json).

Final five-file local suite: **63/63PASS**, zero failed/skipped. This includes the renewal regression (failed before the fix), unfinished Checkout reuse/history checks, production/native billing fixtures, snapshot redaction and seven operator-runner regressions. New default-portal cleanup regression also failed before its tooling fix. Only the originally approved application correction was deployed; subsequent corrections affected local operator tools only.

### Cleanup and final state

- **Verified:** all three run-owned Stripe TEST customers deleted (the original integration customer had already been deleted; hosted/lifecycle customers were separately inventoried and verified). Their subscriptions ended; one remaining open run-owned Checkout expired. Synthetic staging D1 records remain labelled evidence; no customer-data deletion there.
- **Verified:** run-owned webhook deleted; test product and price archived. Stripe automatically made the first run-created sandbox portal configuration its default and refuses active=false. Its **five features and hosted login page were all disabled and read back**. This inert, test-only default configuration remains; it is explicitly **not** reported deleted/deactivated. No other/default/live configuration was replaced. [Customer cleanup receipt](findpitches-recovery-stripe-cleanup-2026-11-16.json), [independent final resource verification](findpitches-recovery-stripe-closeout-2026-11-16.json).
- **Verified:** final customer Worker **`34b74eb8-f26b-4d81-b41a-77bb66b21dc8`** has Checkout disabled, Stripe unconfigured, restricted preview/snapshot mode, the same isolated D1/KV and only the two original authentication secrets. All four introduced Stripe secret bindings are absent. Anonymous session request returns401/noindex. Catalogue remains `b9afaef6-8eea-4feb-86af-2c5fd79422d9`, source checks off. [Settings closure](findpitches-recovery-stripe-settings-disable-2026-11-16.json).
- **Verified:** after provider reconciliation and all remaining credential use ended, the exact owner-named temporary key file was deleted and absence confirmed at13:43:51UTC. No credential content was printed, exported or committed.

**Corrections to historical cleanup statements:** omission from Cloudflare settings PATCH preserves secrets; the earlier claim that four secrets were removed at13:01 was incorrect. Checkout was disabled then, but the secret bindings remained. This continuation explicitly deleted each introduced secret through its per-name endpoint and verified zero remain. An initial deletion request to the collection endpoint returned405 without deletion; corrected to the documented per-secret route. Stripe's default-portal refusal also stopped teardown visibly before price/product archiving; the runner now records safe neutralization of the run-owned default and proceeds, with regression coverage. No cleanup failure was silently treated as success.

### Remaining launch conditions and Fable handover

No unresolved blocking defect remains in the tested Stripe staging journey. Natural wall-clock/test-clock expiry was not separately exercised; local expiry boundaries and actual canonical cancellation/lapse were tested. Preview unlocks GB only and cannot prove the separate production global/live/native path. Inherited PitchListUK Stripe account branding was observed and left unchanged to protect shared settings.

For19November, Linux validation, owner52-listing decisions/application approval, staging catalogue code/replay alignment, health monitoring and separately authorised production preflight/backup/cutover remain open. Do not infer production, live billing, DNS, Pi or GitHub authority. **[Fable assessment](findpitches-recovery-fable-assessment-2026-11-16.md): no demonstrated Fable-only blocker; two optional final-day knowledge-capture questions and a concrete Codex/owner work split.** No message was sent to Fable.

No production Worker/database was queried or modified; no DNS, live Stripe, Pi or GitHub operation occurred. Safe changes are to be committed locally; final Git verification is recorded in the session completion/hub update.

## Safe staging checkpoint — 16 November 2026, 13:01 UTC

**NO-GO for completed billing acceptance: renewal409 is reproduced remotely and fixed/tested locally, not deployed.** Approval requested for staging-only application deployment/retest; no approval inferred. The original credential absence blocker is resolved.

Staging Checkout has been restored to `disabled`, Stripe to `unconfigured`, and all four newly introduced Stripe secret bindings removed by a settings-only change. Final settings version `3dcbff53-25ce-4d66-b62d-e0beaed3d34c`; original session/operator secrets and all unrelated bindings preserved. No application code uploaded, production resource queried/changed, DNS/Pi action or GitHub push.

Sanitized evidence:

- [31/31 integration assertions](findpitches-recovery-stripe-integration-2026-11-16.json).
- [Genuine hosted card Checkout, owned confirmation and trial](findpitches-recovery-stripe-hosted-2026-11-16.json).
- [Hosted portal cancellation and retained trial](findpitches-recovery-stripe-portal-2026-11-16.json); [resume, browser/API access and lapse, then renewal409](findpitches-recovery-stripe-final-tests-2026-11-16.json).
- [Independent refresh and payment failure/recovery](findpitches-recovery-stripe-lifecycle-2026-11-16.json), with invalid initial no-second-trial assertion explicitly withdrawn.
- [Actual event/receipt correlation](findpitches-recovery-stripe-delivery-2026-11-16.json), measured12:58:18UTC: **20processed real events**, all with pending_webhooks0, covering Checkout completion, subscription update/deletion, invoice success/failure. One additional cancellation-update event was intentionally suppressed while testing independent refresh; it is identified separately and not called delivered/processed. Cloudflare OAuth expired during the first expanded read; Wrangler refreshed it, then the bounded read succeeded.

All three test subscriptions were canceled during testing. Run-owned test objects and private state are retained for the requested fix/retest; provider teardown is **pending**, not claimed complete. The source credential file is also retained because the proposed validation retest still needs it. Exact closure after retest (or if Chris chooses no deployment): keep staging disabled, expire run-owned open Checkouts, delete/verify only the run-owned test customers, deactivate run-owned portal/archive product+price/delete endpoint through the teardown runner, confirm no credential use remains, then delete only the named temporary key file and verify absence. No synthetic D1 evidence rows are scheduled for deletion.

Other outstanding acceptance limits: returning hosted Checkout/no-second-trial and cancellation return, final hosted browser logout after the409 stopped the sequence, natural clock-driven expiry, and the production-global/live billing path that preview staging cannot establish. Earlier integration logout/replay and local expiry assertions remain valid within their own scopes. Recovery cutover also retains the handover's Linux test and owner listing-review/explicit cutover gates; no production GO follows from these tests.

## Actual Stripe TEST execution — 16 November 2026, 12:56 UTC checkpoint

The privately supplied credential passed `sk_test_` validation and authenticated to Stripe. No credential was displayed. Both active staging Workers and full binding lists were reverified before test setup. Run-owned product/GBP499 monthly price/portal/webhook were individually read back with `livemode:false`; webhook URL matches only the isolated staging origin.

**Remote passes:** strengthened integration runner **31/31**; real Chrome hosted Checkout with the 4242 test card → staging return → HTTP200 owned confirmation → trial; exact provider trial timestamps differ by604800seconds, completed Checkout amount0. Real hosted portal cancellation at period end preserves trial access; hosted portal resume clears cancellation. Browser rendered application links and API GB access unlock for trial, US stays redacted, and both rendered/API GB links redact after provider cancellation. Separate synthetic account proves webhook-disabled >65second independent refresh, real payment failure to past_due/free, and successful recovery to Pro. Original five real provider events matched processed staging D1 receipts with pending_webhooks0; expanded Checkout/failure event correlation is being completed after Cloudflare authentication refresh. No raw event payload is copied here.

**Confirmed defect / NO-GO:** immediately after a genuinely completed hosted Checkout subscription lapses, another Checkout POST returns HTTP409 `subscription_exists`. Canonical subscription state is canceled/free, but the completed Checkout retains its23hour reservation and blocks renewal. A local fix allows only a completed reservation to rotate after the existing canonical subscription guards; unfinished attempts retain idempotency and old attempt history remains. Regression reproduced `subscription_exists` before the fix; the focused five-file suite passes **62/62** after it. Files: `platform/findpitches-v3/customer-billing.mjs`, `tests/findpitches-v3/customer.test.mjs`. **Fix is local only; deployment requires Chris's approval.** No schema, pricing or trial-duration change is proposed.

Other observations: hosted pages inherit PitchListUK account branding/return label, despite run-owned FindPitches product/portal headline. No shared account branding changed. Hosted cancellation-return control initially timed out in automation; returning Checkout's no-second-trial browser assertion and final browser logout checks are blocked by the confirmed409 and must not be marked passed. Natural clock-driven expiry remains untested. The supplemental lifecycle runner's initial `returning_customer_gets_no_second_trial` log is **withdrawn**: Checkout Session retrieval does not expose subscription_data trial creation parameters, so absence cannot prove this. The script has been corrected; no acceptance count includes that assertion.

Staging billing was enabled through the settings-only API, with no application upload; version `3c27c086-9eac-4b8f-9248-06f38fcc8b82`, unrelated bindings verified unchanged. Initial settings requests were rejected atomically because this API requires literal `latest` inheritance; corrected with an active-equals-latest guard. No production/DNS/Pi/GitHub operation occurred. Cleanup, credential deletion and final disabled-billing checkpoint are still pending; this is an in-progress checkpoint, not completed cleanup.

## Continuation checkpoint — 16 November 2026, 12:11 UTC

Chris reports `STRIPE_TEST_KEY` supplied and reiterates approval for hosted Checkout, portal, actual webhook delivery and subscription entitlement testing on staging only. No GitHub push or application deployment is authorised by this continuation.

Credential-presence checks returned **absent** in the child process, Windows User and Machine environment storage, and an approved unsandboxed child process. Only presence/prefix booleans were printed; no credential was displayed. Test prefix and provider mode therefore remain **unverified**, not failed credential validation. A private key-file path or environment injection into this agent is required; a variable in another terminal is insufficient.

Read-only Cloudflare checks reconfirmed both active deployments at 100%: site `95fe3db6-f4b5-4ae7-abfb-3ee280dd5572`, catalogue `b9afaef6-8eea-4feb-86af-2c5fd79422d9`. Both complete binding lists match the isolated D1/KV UUIDs in the table below; neither has a production service/database binding. Site remains `restricted_shadow_preview`, Stripe `unconfigured`, Checkout `disabled`; catalogue checks remain false. Local test configuration targets the same staging resources with no custom-domain routes.

**NO-GO remains:** hosted Checkout/confirmation, actual portal management, real provider deliveries, lifecycle/payment-failure/expiry and independent refresh have not run. No Stripe API request/object, remote write, application deployment, production request, DNS/Pi operation or GitHub push occurred in this continuation. No new application defect established. Existing local regression evidence and runner limitations below remain unchanged. Exact next action: load the privately supplied key without output, verify `sk_test_` and Stripe test objects, then execute the already-approved isolated test phase; obtain separate approval before any application code deployment.

## Execution checkpoint — 16 November 2026, 11:40 UTC

**Decision: NO-GO for completed subscription/entitlement acceptance.** Isolated validation is authorised; acceptance is blocked by the absent Stripe test credential and outstanding hosted/provider checks. This is not a demonstrated billing failure. Production cutover remains unauthorised. The original audit and proposed commands below are retained as history; this checkpoint supersedes their pending-approval statements.

Chris approved isolated Stripe TEST/staging writes, synthetic accounts, hosted Checkout/portal and cleanup, with separate approval before deploying changed application code. No changed application code has been deployed. No production endpoints/resources were queried or changed during this phase.

### Verified deployed resources before staging writes

| Resource | Actual deployed evidence |
|---|---|
| Site URL | `https://findpitches-catalogue-staging-site.ctucker.workers.dev`, responding; version `95fe3db6-f4b5-4ae7-abfb-3ee280dd5572` at 100% |
| Site D1 | `V3_CUSTOMER_DB` → `5197ce4f-d575-40c0-901a-0c28d651ef31` (`findpitches-catalogue-staging-site`); subscription schema has expected 11 preview columns; PRAGMA read wrote zero rows |
| Site KV | `CATALOGUE_KV` → `38c425b4e661440c9f2b86f17a1d178f` |
| Catalogue URL | `https://findpitches-catalogue-staging.ctucker.workers.dev`; `/health` HTTP 200; version `b9afaef6-8eea-4feb-86af-2c5fd79422d9` at 100% |
| Catalogue D1 | `CATALOGUE_DB` → `5fc6707a-9cc2-41db-a72a-300ba85e76f2` (`findpitches-catalogue-staging`) |
| Catalogue KV | Same isolated staging namespace `38c425b4e661440c9f2b86f17a1d178f`; source checks false |
| Actual billing mode | Site version bindings and authenticated `/preview/status` agree: `restricted_shadow_preview`, Stripe `unconfigured`, Checkout `disabled`, snapshot source |
| Secret baseline | Only `V3_SESSION_SECRET` and `V3_PREVIEW_OPERATOR_TOKEN` configured on the Worker; secret values not printed |

Both deployed versions' binding lists were read through Wrangler 4.127.1 from the existing local cache. No production D1, KV or service binding appears in these lists. Cloudflare's D1 response labels its serving infrastructure `v3-prod`; this is provider infrastructure metadata, not a binding to the FindPitches production database. Database identity was checked by the explicit staging UUID.

### Actual evidence collected

- [Sanitized staging preflight receipt](findpitches-recovery-stripe-preflight-2026-11-16.json), measured **2026-11-16T11:39:30.208Z**: **11/11 PASS**. Unauthenticated catalogue gated/noindex; invalid operator refused; valid preview grant; secure HttpOnly host cookie; signed-out/free session; current snapshot available; GB list/detail source/application/action URLs withheld; checkout without CSRF rejected; deployed billing still disabled/unconfigured.
- This check read the existing operator token privately and created one preview-access record plus ordinary request/event bookkeeping in the isolated customer D1. It did not create a customer account or any Stripe object. The preview token/cookie was held only in process memory and expires in 24 hours. No credential, cookie, email or one-use link is in the receipt.
- New runner regression suite: **6/6 PASS**, Node 22.23.4. Command: `node --test tests/findpitches-catalogue/staging-subscription-check.test.mjs`. HTTP is replaced with fixtures before the runner loads; no provider traffic. Initial test harness used a Windows path with `--import` and failed before executing runner code; corrected to a file URL, then all six passed.
- The earlier focused customer/snapshot suite remains **56/56 PASS** from the initial audit; it was not rerun or presented as new remote evidence.

### Local fixes completed

Only the operator validation runner and its regression tests changed; no customer application, pricing, trial or entitlement implementation changed. Runner now pins the exact staging origin, rejects mixed operations/incomplete setup, makes portal failures fatal, asserts provider seven-day trial duration, blocks a second trial on an existing subscriber, asserts US redaction, and checks replay HTTP status. Customer deletion requires confirmation; failures preserve IDs, fail the report and permit retry. Teardown checkpoints progress, deactivates its recorded portal and prevents reusing archived setup state.

Remaining runner limitations: it still bypasses hosted Checkout/confirmation; synthetic signed events do not prove real delivery or fallback; it does not test natural clock expiry/payment failure; account creation or Checkout failure before Stripe customer discovery can leave an undiscovered test customer. Inventory such objects by the unique synthetic account email before cleanup. Do not claim its `passed` result completes the acceptance matrix.

### Blocker and exact next action

There is no `STRIPE_TEST_KEY` in this agent's process environment. A secure local key source has been requested; no Stripe request has been attempted. A variable set in a different terminal will not update this running process. Chris should save the test key in a private file outside Git and provide **only its path**, or use a supported secure environment injection. Do not paste the key into chat. Load it silently into child-process environment, validate `sk_test_`, and never include it in command-line arguments, reports or tool output.

When supplied: recheck deployed staging version/bindings and actual test-key mode; set up only run-owned test objects; configure staging billing; run strengthened integration checks and the separate fresh-account hosted journey described below; collect actual Stripe delivery evidence; test cancellation/lapse/duplicate trial/payment failure; clean up run-owned objects and return Checkout to disabled. Existing configuration must not be deleted. Any necessary application-code fix needs local regression evidence and separate deployment approval.

**Comparison limitation reported to Chris before proceeding:** staging executes GB-only preview billing, production executes separate global live billing. Shared auth, snapshot presentation/redaction and high-level lifecycle behaviour can be meaningfully compared; staging cannot validate production global/currency/branding/native management or live credential behaviour end to end. Do not enable the production runtime on this staging Worker to work around that difference. Those production-specific claims remain local fixture evidence only.

---

## Initial read-only audit

Codex local audit of `f254e38496aef345a26f052f8637457c0fce37e8` on `findpitches-recovery/pipeline-integration`. Initial working tree clean. No remote requests, deployments, provider writes or credential reads performed. Runtime/pricing unchanged.

## Evidence and coverage

Read recovery handover, cutover checklist, phase-4 readiness, staging runner/configs and customer auth/security/billing/worker/catalogue implementation. Focused Node 22.23.4 run: **56 tests passed, zero failed/skipped**:

```powershell
node --test tests/findpitches-v3/customer.test.mjs tests/findpitches-v3/customer-production.test.mjs tests/findpitches-v3/customer-native-billing.test.mjs tests/findpitches-catalogue/customer-site.test.mjs
```

These use local SQLite and provider fixtures, not Stripe or deployed D1.

| Area | Local evidence | Staging evidence still needed |
|---|---|---|
| Authentication | Single-use 15-minute challenges; hashed tokens; secure HttpOnly host cookies; seven-day sessions; logout/revocation; safe redirects; signed same-origin CSRF and rate caps | Real browser preview/session cookie handling and logout. Runner uses operator test login: real email delivery is not validated |
| Checkout | Reservation/provider idempotency; ownership confirmation rejection; returning subscriber gets no second trial; live currency/price/product/mode checks | Real test Checkout session, hosted card form, cancellation return, success return and `/api/v3/billing/confirm`; exact £4.99 monthly / seven-day card-required trial |
| Subscription | Trial/pro/free boundaries, past-due states, expiry, paid-through cancellation; canonical owner/metadata/price checks; stale sync fails closed | Actual test subscription transitions, trial billing, cancellation, lapse, payment failure and independent refresh without webhook |
| Webhook | Raw-body HMAC, timestamp window, mode rejection, durable receipt replay; live out-of-order/failure retry fixtures | Actual Stripe delivery to ungated webhook, retries, canonical reconciliation and durable deployed-D1 receipts |
| Entitlements | Market/mode/freshness checks; anonymous JSON/HTML redaction; paid snapshot routes/grouped routes; native global access fixtures | Free/trial/pro/lapsed access on actual snapshot, account isolation, GB unlock and US lock, browser/HTML and API consistency |
| Billing management | Portal ownership/config fixtures; live native cancel/resume/payment ownership and CSRF fixtures | Test portal creation AND actual hosted management. Native production management routes are unavailable in preview |

`customer-worker.mjs` chooses preview billing for this staging config and separate live billing for production. Passing staging therefore does not prove the production live implementation. Existing live prices remain GBP 499 / USD 699 / EUR 599 monthly; first subscription gets seven trial days. Test path is GBP 499 monthly, GB entitlement only.

## Findings and risks before execution

1. **Runner is a partial integration check.** It creates Checkout but separately creates a subscription through the Stripe API, bypassing hosted Checkout and confirmation. Do not complete that same open Checkout afterwards: it may create a second subscription. Use a distinct fresh account for the browser journey.
2. **Portal is not a pass gate.** Setup failures are tolerated; the request status is only a note. A runner result of `passed` cannot establish portal acceptance.
3. Signed synthetic events trigger refresh during every transition. They do not establish Stripe delivery or the independent one-minute refresh fallback. Inspect real delivery evidence and test fallback separately.
4. Trial duration is requested as seven days but not asserted against provider timestamps. US locking is only a note. Failed payments, natural expiry and returning-user checkout are not covered by actual staging assertions.
5. Runner permits any HTTPS staging-named workers.dev host, rather than this exact host. Pin SITE_URL below and inspect both config resource IDs before any deployment.
6. Cleanup deletes Stripe customers, archives product/price and deletes endpoint, but leaves the portal configuration, open Checkout lifecycle, Worker secrets and staging D1 test accounts/session/receipt rows. Deletion failures are swallowed and customer IDs removed anyway. Capture/verify cleanup inventory privately; do not call this full cleanup. Teardown leaves archived price/product IDs in state, so use a fresh state directory for another setup.
7. Runner does not print/persist the Checkout URL for its suggested manual step. Private state contains webhook secret and synthetic emails. Keep it outside Git; Windows file mode 0600 is not an ACL guarantee.
8. Documentation says two Stripe customers are created; code creates two site accounts but only the subscriber enters Checkout and creates a Stripe customer.
9. Credentials, current deployed version, migration state, network/Stripe permissions and actual staging health are **unverified**. No secret has been requested in chat or inspected. The local config targets staging D1 `5197ce4f-d575-40c0-901a-0c28d651ef31` and KV `38c425b4e661440c9f2b86f17a1d178f` with no production binding.

## Exact proposed execution, requiring approval

Needs Cloudflare access to only Worker `findpitches-catalogue-staging-site` (deployment/settings/secrets plus staging D1 read for evidence), existing staging operator/session secrets, and a Stripe `sk_test_` secret in the intended test account/sandbox. Stripe permissions: products/prices, customers/payment methods/subscriptions, Checkout sessions, portal configurations/sessions, webhook endpoints and event/delivery inspection. No live key, production resource or real customer required. Supply keys locally via masked prompt, never chat.

First capture the current staging version/settings/secret **names**, confirm isolation and migration schema. Read-only proposals:

```powershell
npx wrangler@4 deployments status --name findpitches-catalogue-staging-site
npx wrangler@4 secret list --config operations/findpitches-catalogue/staging/wrangler.site.jsonc
npx wrangler@4 d1 execute findpitches-catalogue-staging-site --remote --config operations/findpitches-catalogue/staging/wrangler.site.jsonc --command "PRAGMA table_info(stripe_subscriptions)"
```

After approval only, run in PowerShell 7; stop on every nonzero native exit code (PowerShell does not do this automatically):

```powershell
$S = 'C:\Users\ChrisT\findpitches-private\stripe-test-2026-11-16-a'
$C = 'operations/findpitches-catalogue/staging/wrangler.site.stripe-test.jsonc'
$env:SITE_URL = 'https://findpitches-catalogue-staging-site.ctucker.workers.dev'
$env:STRIPE_TEST_KEY = Read-Host 'Stripe TEST secret key' -MaskInput
$env:SITE_OPERATOR_TOKEN = ((Get-Content 'C:\Users\ChrisT\findpitches-private\staging-2026-11-15\staging-secrets.env') -match '^V3_PREVIEW_OPERATOR_TOKEN=') -replace '^[^=]+=', ''
node operations/findpitches-catalogue/staging-subscription-check.mjs --setup --state $S
$j = Get-Content "$S\stripe-test-private.json" | ConvertFrom-Json
if (-not $j.portal_id) { throw 'Portal configuration missing: stop and report' }
npx wrangler@4 deploy --config $C
$env:STRIPE_TEST_KEY | npx wrangler@4 secret put STRIPE_SECRET_KEY --config $C
$j.price_id | npx wrangler@4 secret put STRIPE_PRICE_ID --config $C
$j.portal_id | npx wrangler@4 secret put STRIPE_PORTAL_CONFIGURATION_ID --config $C
Get-Content "$S\webhook-secret.txt" | npx wrangler@4 secret put STRIPE_WEBHOOK_SECRET --config $C
node operations/findpitches-catalogue/staging-subscription-check.mjs --run --state $S --out "$S\subscription-report.json"
```

This creates test provider objects and synthetic staging D1 records; all are remote writes. Setup/registering the endpoint can cause deliveries before secrets are installed; inspect/retry those deliveries after configuration. Stop on failure and report sanitized evidence; do not retry blindly.

Complete acceptance needs additional staging operations beyond that runner:

- In a private browser, grant preview with operator bearer via `POST /preview/access`; get CSRF cookie from `GET /api/v3/session`. Create a **new** synthetic account via operator `POST /preview/test-login` with `{"email":"fp-staging-browser-20261116@example.com"}`, then follow its one-use local dev_link. Keep bearer, cookies, dev_link and Checkout URL out of reports.
- Use the normal Subscribe flow (`POST /api/v3/billing/checkout`, same-origin CSRF, body `{"market":"GB","plan_id":"pro_monthly"}`). First cancel and verify return without entitlement; resume the existing Checkout and complete using Stripe test card 4242 4242 4242 4242, future expiry and test CVC. Confirm £4.99/month, seven days, required card and no immediate subscription charge. Observe the return and successful owned `/api/v3/billing/confirm`; verify trial start/end differ by 604800 seconds.
- Assert GB list/detail application/source access, US lock, other/free/anonymous accounts redacted across JSON and rendered HTML. Sign out and verify redaction/session revocation.
- Open the test portal through `/api/v3/billing/portal`; assert 200 and billing.stripe.com URL. Actually cancel at period end in portal, verify retained access and ending flag; resume if supported/configured. Provider API cancellation alone is not portal proof.
- Inspect Stripe's genuine endpoint deliveries for checkout.session.completed and subscription/invoice events; require successful delivery and reconciled state. Retry a failed event once after its cause is understood; verify replay causes no duplicate effect.
- On this separate test customer only, end trial through Stripe test dashboard, verify test invoice paid and pro. Exercise a documented Stripe test payment failure and require canonical past_due/unpaid to remove access, then recovery. End subscription and verify redaction. For refresh fallback, temporarily disable only this test endpoint, change this subscription, wait over 60 seconds and request session; verify transition without synthetic webhook, then re-enable endpoint. These test-mode writes must be included in approval. Natural clock-based expiry remains separate unless specifically exercised with a Stripe test clock.
- Returning account: request Checkout after lapse and verify no new trial. Do not complete a second paid subscription unless needed for a stated acceptance check.

After evidence collection, disable staging Checkout first, then teardown:

```powershell
npx wrangler@4 deploy --config operations/findpitches-catalogue/staging/wrangler.site.jsonc
node operations/findpitches-catalogue/staging-subscription-check.mjs --teardown --state $S
Remove-Item Env:STRIPE_TEST_KEY, Env:SITE_OPERATOR_TOKEN
```

Separately delete the browser customer's test subscription/customer and expire its open test Checkout if necessary, deactivate the created portal configuration, verify all runner-owned customers deleted, and remove the four staging Stripe secret values only if baseline proves they were newly introduced. Preserve existing session/operator secrets. Keep synthetic D1 rows as labelled evidence unless an exact cleanup is approved. Verify staging is gated and Checkout disabled. Sanitized final report must distinguish automated assertions, browser observations, actual Stripe delivery evidence and outstanding scenarios.

**Next action:** obtain explicit approval for the named staging deployment/secrets and Stripe test-object/browser/cleanup operations, plus locally supplied test credentials. No remote validation has been performed and acceptance remains pending.
