# Release plan: compliance first, then Phase 2

**Prepared 25 November 2026; each release needs Chris's explicit approval.**

**Status (26 November 2026):**

- **Release A: live.** Version `1e03920a-fe42-41ac-b710-cf514d81581d` has run at 100% since 13:36 UTC. It was built from an LF export of `a3ace5c7` (this branch), with migrations 0003–0006 applied. Evidence is in `findpitches-private/release-a-2026-11-26/`.
- **PitchList release: live.** Pages deployment `d704c995` has been production since about 14:57 UTC. It was built from an LF export of `6c7e31e3` (branch `pitchlist/release-2026-11-26`): the legal compliance release, with pages rebuilt from the published documents, plus the reader for the FindPitches catalogue sync. Rollback: Pages → pitchlistuk → Deployments → `7f359dff`. Evidence is in `findpitches-private/pitchlist-release-2026-11-26/`.
- **FindPitches → PitchList catalogue sync: live.** Customer site `b0143abb-56cb-46de-b8d0-136fef2419f0` has run since 15:01 UTC (`c8bbe3dd`, this branch). It is Release A plus the hourly UK export to the dedicated namespace `findpitches-pitchlist-catalogue`. Rollback: `1e03920a`. Evidence is in `findpitches-private/pitchlist-sync-2026-11-26/`.
- **Release B:** not run.

The code has one switch, `V3_DIRECT_SUBMISSIONS`. While it is absent, the site behaves as it does today:

- the original organisers page;
- no supply pages, form, organiser documents, call-to-action buttons or IndexNow.

The compliance fixes work either way. So the existing site's legal gaps can be fixed in **Release A**, without starting direct submissions. **Release B** is then a configuration change plus the catalogue update.

## Release A: compliance on the existing site (FindPitches)

**Brings:**

- the privacy notice and terms (today's-site versions, `1.0`);
- footer, sign-in and pricing links, and the corrected pricing FAQ;
- pre-checkout disclosure, the business-or-consumer choice and the tick boxes (recorded);
- contract confirmation emails;
- the 14-day cancellation (consumers only);
- the reports and complaints inbox (`/ops/inbox`) with email notification;
- keyed rate limits;
- retention clean-up.

### Approval gates (Chris)

1. Approve the texts:
   - set `status: published`, `version: 1.0`, and `effective: <date>` in `PRIVACY-NOTICE.md` and `TERMS.md`;
   - approve all four documents together, then run `node operations/findpitches-v3/build-legal-pages.mjs --release`. It must succeed. Until Release B, the organiser documents are built but never served.
2. Confirm `hello@findpitches.com` receives mail (send one test email to it).
3. Explicit approval to deploy.

### Not gates, but do them close to the release

- Stripe public details and receipts (`STRIPE-SETTINGS.md`).
- The ICO self-assessment. This is a legal duty in its own right, not tied to the release. No registration number is needed on the site.

### Steps

1. **Backups:**
   - D1 restore point: `wrangler d1 time-travel info findpitches-v3-customer-production`, and record the bookmark;
   - a repository bundle on D: (verified).
2. **Database migrations** (additive only): `0003_direct_submissions`, `0004_indexnow`, `0005_compliance` and `0006_customer_type`.
   - Apply them with a config whose `migrations_dir` is `operations/findpitches-v3/customer-production-migrations`, as 0001 and 0002 were.
   - 0003 and 0004 only create empty tables. The live code ignores the new columns, so the migrations can go in before the code.
3. **Build:** from an LF export of the approved commit (`git -c core.autocrlf=false archive <commit>`). Production's scripts are currently served with CRLF line endings, so expect the upload to list most assets as changed; only their line endings differ, which is harmless.
4. **Upload:** `wrangler versions upload --keep-vars -c operations/findpitches-catalogue/production/wrangler.site.jsonc`. This adds `V3_DIRECT_MAIL=send`; `TURNSTILE_SITE_KEY` and `INDEXNOW_KEY` are inert while the switch is absent.
5. **Secrets on that version only** (`wrangler versions secret put`, never `secret put`):
   - `V3_RATE_LIMIT_SECRET`: a new random value, 32 or more characters, held in `findpitches-private`;
   - `V3_ADMIN_EMAILS`: your mailbox (in `production-config-notes.md`).
6. **Compare:** `compare-versions.mjs <live.json> <new.json> 2f3e2a3406f8410c881743c5265de28f --expect INDEXNOW_KEY,TURNSTILE_SITE_KEY,V3_ADMIN_EMAILS,V3_DIRECT_MAIL,V3_RATE_LIMIT_SECRET`. It must say OK.
7. **Deploy:** `wrangler versions deploy <new>@10%`, check, then `@100%`.

### Checks after deploying

- `/privacy/` and `/terms/` are 200 with version 1.0; `/organiser-privacy/` and `/advertise-a-pitch/` are 404; `/organisers.html` is 200.
- The footer links show on every page.
- **Pricing:** "Try Pro" shows the summary, the business-or-consumer choice and the tick boxes ("start now" appears only for consumers). Stop at Stripe's page; make no payment.
- **A report:** "Report a problem" on any listing, reason "something else", with a note "TEST". The case appears on `/ops/inbox` (sign in with your normal link) and an email reaches `listings@` within about 5 minutes. Resolve it with a note.
- Within the hour, `customer_operation_events` shows `retention`; rate-limit keys start `k1:`.
- Existing listings, sign-in and billing pages are unchanged. The Infinite Renewables listing is still live.

### Existing subscriber

Email the one existing subscriber (template below). Do not record an acceptance for them.

> Subject: FindPitches terms and privacy notice
>
> Hello, we have published FindPitches' terms of use and subscription terms (https://findpitches.com/terms/) and privacy notice (https://findpitches.com/privacy/). Your subscription continues as before. The new terms apply to it from your first renewal at least 30 days from today. You can cancel at any time from your account, or by replying to this email. If you have questions, reply to hello@findpitches.com. Christopher Tucker, FindPitches.

### Rollback

- **Code:** `wrangler versions deploy c5db8ee6-7293-4c8b-8d48-54fb3506fbda@100%`, the production version since 26 November 13:18 UTC (the Pro availability, rate-limit, homepage wording and static-file caching fixes). Do not roll back to anything older (`70ef207e`, `bdf5c55b`, `d940ed14`): that would also remove those fixes.
- **Data:** the new tables and columns stay, unused, so nothing needs to be undone. If needed, the D1 bookmark restores the database.

## PitchList release

**Brings:** the shared privacy notice and terms; business identity; anonymous statistics; the buy-page notice; at checkout, the business-or-consumer choice and tick boxes (kept in the subscription's Stripe metadata); and the contract confirmation added to the existing welcome email.

1. **Approval gates:** the same text approval as Release A; rebuild the PitchList pages with `--pitchlist`; explicit approval.
2. **Deploy:** from an LF export of branch `pitchlist/legal-compliance` (`f6a051eb` or later): `wrangler pages deploy public --project-name pitchlistuk --branch main`. This is the same direct upload as the current production (`325d65d`).
3. **Check:**
   - `/privacy` and `/terms` show the identity and version;
   - a pitch-finder search and a checkout click still record events, with no `visitor` or session field in new records;
   - "Start free trial" without the choice and the terms box shows a message and does not open Stripe; with them, it opens Stripe's page (stop there; make no payment);
   - browser storage holds no `pitchlist_attribution`, `pitchlist_first_touch_v1` or analytics session key after a visit.
4. **Rollback:** in the Cloudflare dashboard, Pages → pitchlistuk → Deployments, roll back to `7f359dff`. Or redeploy an export of `325d65d`.

## Release B: direct submissions and IndexNow (Phase 2)

After Release A, and with its own approval.

1. **Approval gates:**
   - approve the organiser privacy notice and the submission terms;
   - the live versions of the privacy notice and terms (`1.1`) appear automatically with the switch;
   - Online Safety Act records signed (recommended before launch; the legal deadline is 3 months).
2. **Catalogue:**
   - D1 bookmark;
   - deploy the catalogue from an LF export (the D5 change: closed direct records need no contact);
   - `wrangler secret put CATALOGUE_DIRECT_TOKEN` (new random).
   - Regression fingerprint: identical on 16 of 16 checkpoints (`cd571a83`).
3. **Customer site:**
   - **upload:** a new version with `V3_DIRECT_SUBMISSIONS=live`, the `CATALOGUE` service binding and `V3_DIRECT_REPLY_TO=listings@findpitches.com`;
   - **secrets:** `TURNSTILE_SECRET` and `CATALOGUE_DIRECT_TOKEN`;
   - **then:** compare, then 10% → 100%.
4. **Checks:**
   - the IndexNow key file, and the first IndexNow run of about 2,577 addresses (one request; simulated on the production snapshot on 25 November);
   - the supply pages and form;
   - one real end-to-end submission by you.
5. **Rollback:** deploy the version live before Release B (`b0143abb-56cb-46de-b8d0-136fef2419f0`: Release A plus the PitchList export). Then remove `CATALOGUE_DIRECT_TOKEN` from the catalogue to close the pipeline.

## Backlog (optional, not started)

None of these blocks a release.

- **Stripe test-mode run on staging:** needs a test key from Chris (`staging-subscription-check.mjs`). The production billing code refuses test-mode objects by design, so this exercises the staging billing path plus the new checkout steps.
- **UK subscription rules:** build the reminders in `SUBSCRIPTION-RULES-2027.md` once the regulations are made (expected 1 January 2027).
- **DMARC:** a monitoring-only record (`p=none`), free.
- **Professional review** of the liability clauses, when affordable.
- **Courtesy email to separate enquiry contacts:** assessed as not needed.
- **EU representatives:** only if Ireland or France launch.
- **Flaky test:** the intermittent `producer-runner` test (`TECHNICAL-DEBT-TEST-FAILURES.md`).
