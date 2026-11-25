# Direct submissions phase 2: implementation report (staging only)

25 November 2026. Branch `findpitches/direct-submissions`, worktree `C:\Users\ChrisT\PitchListUK-direct`: `9b3bf9d6` (code), `fb8bc7be` (staging config), `796bb64f` (technical debt). **Nothing from phase 2 is in production.** Production runs phase 1 only (catalogue `e3462897`, direct pipeline closed).

## What was built

| Area | Where | Notes |
|---|---|---|
| Submission form | `/advertise-a-pitch/submit/`; `advertise-submit.html`; `assets/js/pages/advertise-submit.js`; `POST /api/v3/direct/submissions` | Essentials only are mandatory. Every market, using the existing region registry. CSRF, signed form-load time (≥ 3 s, ≤ 24 h), Turnstile verified on the server, honeypot, rate limits (5 per IP per hour, 3 per email per day). |
| Email verification | `GET\|POST /advertise-a-pitch/verify/` | Single use, 24 hours. GET only shows a confirmation button; POST from this site confirms. |
| Moderation | `/ops/submissions` (list, detail, actions) | Magic-link session plus `V3_ADMIN_EMAILS` allowlist, checked server-side on every request. CSRF and Origin on every POST. See "Moderation" below. |
| Durable delivery | `direct-core.mjs` and the catalogue's direct pipeline | See "Delivery" below. |
| Availability lifecycle | `runLifecycle` in the 5-minute scheduled run | Confirmation after 60 days, reminder after 7, pause (withdrawn from the site) after 14 more, revival within 30 days, then archived. All four are configurable. At most two emails per cycle, sent 08:00–18:00 UTC. Dated listings close when they end. |
| Organiser links | `GET\|POST /advertise-a-pitch/manage/` | Still available, filled, withdraw. GET changes nothing. |
| Retention | `runLifecycle` | Unverified submissions deleted after 7 days. Contact details removed 90 days after rejection and 12 months after closing. The audit history holds no contact data. |
| Email | `direct-mail.mjs` | See "Email" below. |
| Rich listing pages | `opportunity.js`, `customer-ssr.mjs`, `shell.js` | See "Listing pages" below. |
| Supply-side SEO | 7 pages, below | Static, server-rendered, indexable, self-canonical, in the sitemap, visible FAQs with FAQPage, WebPage and BreadcrumbList data, hreflang en-GB/en-US. |
| Calls to action | Header ("Advertise your pitch – FREE"), footer, homepage hero and section, country/region band (server and client), listing pages | Click counts are anonymous. |
| Organisers page | `/organisers.html`, `/organisers/` | 301 to `/advertise-a-pitch/`; internal links updated. |
| Analytics | `supply_daily_counts` | See "Analytics" below. |
| Legal drafts | `PRIVACY-NOTICE-DRAFT.md`, `SUBMISSION-TERMS-DRAFT.md` | For review. Not published and not linked; the form states they will be published before launch. |
| Schema | `0003_direct_submissions.sql` (production dir) and `0004` (preview dir) | Additive: 5 new tables, nothing existing changed. |

### Moderation

- Lists: review, publishing, live, paused, closed and unverified, with the 30-day funnel.
- Detail page:
  - The original submission, kept unchanged.
  - An editable published version.
  - The private administrative contact, clearly labelled.
  - Contact-in-text warnings.
  - Duplicate candidates from the catalogue, each with "take over (keeps its URL)" and "different opportunity" choices.
  - Actions: approve, reject (optional email), withdraw, mark filled, retry delivery, resend verification.
  - Audit history and the email outbox.
- Site-wide actions: reconcile (check, or check and repair) and republish all.

### Delivery

- **Durable:** state lives in D1. The exact record is stored per revision and resent unchanged on retry.
- **Retries:** back-off of 1 min, 5 min, 15 min, 1 h, 3 h, then 6 h. After 3 failures the delivery shows as "failing"; refusals show as "failed".
- **Live means served:** "published" is set only when the site's own snapshot serves the revision. The organiser's "live" email is sent only then.
- **Statuses shown:** pending publication, published (verified live), failed, needs review, withdrawn.

### Email

- **Outside production:** outbox mode holds every message and sends none. A recipient allowlist applies to any send outside production.
- **Production:** SMTP2GO, with Reply-To `listings@findpitches.com`. Only metadata is kept.

### Listing pages

- Description, pitch terms (with a "Free pitch" tag), trading, facilities and who can trade, each shown only when present.
- A provenance ledger and the fraud notice ("does not collect pitch fees, deposits or other payments").
- The contact panel is for subscribers only; free visitors see the existing Pro prompt.

### Analytics

- Supply page views, with robots excluded.
- Allowlisted browser events (CTA clicks by placement, form started by market).
- A server-side funnel: completed, verified, approved, published, confirmed, paused, filled.
- No cookies, no visitor identifiers, no third parties.

## Supply-side SEO page inventory

| Path | Title | Intent targeted (not volume claims) |
|---|---|---|
| `/advertise-a-pitch/` | Advertise Your Street Food Pitch for Free \| FindPitches | Advertise a food truck or catering pitch for free; advertise market stalls; find street food traders; every trader type |
| `/advertise-a-pitch/car-parks-retail-and-business-parks/` | Rent Space to a Food Truck or Market Trader \| FindPitches | Rent my land to a food truck; find a burger van for my site; mobile caterers for a car park; industrial estates and business parks |
| `/advertise-a-pitch/ev-charging-stations/` | Food Trucks and Coffee Vans at EV Charging Stations \| FindPitches | Food trucks at EV charging stations; coffee van at a charging hub |
| `/advertise-a-pitch/pubs-and-hospitality/` | Food Trucks and Pop-Ups at Pubs, Cafés and Venues \| FindPitches | Food truck for my pub; rent space to a coffee van |
| `/advertise-a-pitch/markets-and-events/` | Advertise Market Stalls and Trader Spaces for Free \| FindPitches | Find vendors for a festival; street food traders for an event; advertise market stalls; craft fairs |
| `/advertise-a-pitch/hosting-traders-on-your-site/` | Hosting a Food Truck or Market Stall on Your Site: A Checklist \| FindPitches | Guidance for landowners (permission, street trading, planning, insurance, gas and electrics, terms), hedged and not legal advice |
| `/us/advertise-vendor-space/` | List Vendor Space for Food Trucks and Vendors – Free \| FindPitches | US vocabulary; city and county permits, health department, commissary, certificate of insurance |
| `/advertise-a-pitch/submit/` | Advertise your pitch for free \| FindPitches | The form: noindex, follow, not in the sitemap |

Each content page has 549 to 838 words, distinct guidance and 4 to 7 visible FAQs. There are no statistics, testimonials or success stories, and no customer is named. Content lives in `operations/findpitches-v3/build-supply-pages.mjs`: edit it there and re-run.

## Security assessment

- **Untrusted input everywhere:**
  - Server-side validation with length caps.
  - URLs only through `publicUrl`.
  - Plain text only; every value is escaped where it is rendered, and admin pages run no script.
  - The catalogue re-validates (`cleanDetails`).
- **Authorisation:**
  - Admin routes check session plus allowlist on every request.
  - CSRF uses a signed cookie and form value, plus an Origin check.
  - Organiser links are hashed, single-purpose and expiring.
  - The verify token is single use.
  - Every state change is a POST.
- **Spam:** Turnstile verified on the server (it fails closed without a secret), a signed form time, a honeypot, and IP and email rate limits.
- **Contact details in free text:**
  - The browser warns the organiser while typing.
  - The server flags email addresses, phone numbers, web addresses, social handles and "call or WhatsApp me" phrasing in every public field.
  - The administrator sees a warning.
  - **Approval is blocked** until the text is edited or explicitly accepted, and the acceptance is recorded in the audit history.
- **Private and subscriber-only data:** the administrative contact never leaves the customer DB. The enquiry contact appears only in the catalogue's restricted field and the subscriber view. Tests assert both are absent from:
  - anonymous HTML
  - embedded SEO JSON
  - structured data
  - public APIs
  - the sitemap and logs.

  Every response is `private, no-store`, so no shared cache can serve one visitor's view to another.
- **Email:** never sent outside production. In production, only metadata is stored.
- **Secrets:** none in Git (staged diffs scanned). Staging tokens live only in `findpitches-private`.

## Tests

- **New:**
  - `tests/findpitches-v3/direct-submissions.test.mjs`: 13 of 13 pass. These include the email cap, and an allowlisted free account reaching the admin pages with no subscription or Stripe record.
  - `tests/findpitches-v3/indexnow.test.mjs`: 5 of 5 pass.
- **Updated:** three existing tests that expected the old organisers page.
- **Regression:** catalogue 76/78 and V3 609/617, with exactly the failures already present on production code (see `TECHNICAL-DEBT-TEST-FAILURES.md`). Billing, authentication and subscription tests all pass.

## Staging verification: complete, 45 of 45 checks passed

Run against the real staging site (`6208a36a`) and the staging catalogue on 25 November. Test data was fictional. Every email was held in the outbox and none was sent; nothing was sent to Infinite Renewables or any real organiser.

| Stage | Result |
|---|---|
| Pages, CTAs, redirect, Turnstile CSP | 12/12 |
| Submit (CSRF, signed form time, Turnstile checked server-side with Cloudflare's test secret), verify (GET changes nothing, POST confirms), approve | 9/9 |
| Duplicate review | 3/3 (see below) |
| Publication | 8/8: "published" only once the site served it; "live" email sent once; rich details public; no private or enquiry value in the page or API; link locked for anonymous visitors |
| Organiser marks filled | 2/2 |
| Withdrawal | 2/2: reflected on the site; listing page 404 |
| Reconcile | 1/1: no mismatches |
| Phase 1 catalogue scenarios on staging (earlier) | 8/8 |

**Duplicate review on real staging data:** the staging catalogue held the test submission as a possible duplicate of the phase 1 test listings in the same town. The administrator saw both matches with their reasons (one strong: title, place and organiser; one possible: title and organiser). Both were marked as different and the listing was approved again. It then went through the normal flow.

Evidence and scripts: `findpitches-private\direct-submissions-phase2-staging-2026-11-25\` (`e2e.mjs`, `e2e-*.json`).

## Production deployment plan (needs your approval; not done)

1. **Prerequisites:**
   - Legal texts approved and published as pages. **Drafted 25 November** in `docs/legal/` and staged as draft pages (`b08b2943`, staging site `c0907dea`, 28/28 checks; previous staging version `6208a36a`). Before launch, `docs/legal/COMPLIANCE-REPORT.md` section 11 needs:
     - Chris's identity details and approval of the texts;
     - the ICO self-assessment;
     - decisions on D2, D3 and D5;
     - listing reports reaching the administrator (D15);
     - recommended: the Online Safety Act records.
   - Turnstile widget created: **done.** Site key `0x4AAAAAAGSosCiw90LqsJ2N` is in `production/wrangler.site.jsonc` (`5fe0a4af`). The secret is held back until deployment and then set with `versions secret put` on the uploaded version, never `secret put`, which would deploy at once.
   - `listings@findpitches.com` routing rule: **done** on 25 November, rule `17854a5c…`, forwarding to Chris's mailbox.
   - SMTP2GO limit checked: **1,000 emails a month** (Chris, 25 November), shared with subscribers' sign-in links. The direct workflow stops at `V3_DIRECT_MAIL_MONTHLY_CAP` (default 700) so sign-in always has room. Capped lifecycle emails are retried, never counted as sent (`8aa3205d`, `12e5754a`). Expected use: about 4 emails per submission, plus about 6 a year per live listing.
   - Administrator email confirmed: **done** (Chris, 25 November). It is kept out of Git and set as the secret `V3_ADMIN_EMAILS` on the uploaded version at deployment; the value is in `findpitches-private\direct-submissions-phase2-staging-2026-11-25\production-config-notes.md`. Access uses the normal magic-link sign-in; no subscription or Stripe record is needed (tested, `b682a032`).
2. **Backups:** D1 restore points for the customer DB and the catalogue; repository bundle.
3. **Catalogue:** `wrangler secret put CATALOGUE_DIRECT_TOKEN` (new random value). This opens the direct pipeline to that token only.
4. **Customer DB:** apply `0003_direct_submissions.sql` with a config whose `migrations_dir` is `operations/findpitches-v3/customer-production-migrations` (0001 and 0002 were applied this way).
5. **Customer site:**
   - Add the `CATALOGUE` service binding and vars: `V3_DIRECT_SUBMISSIONS=live`, `V3_DIRECT_MAIL=send`, `V3_DIRECT_REPLY_TO`, `TURNSTILE_SITE_KEY`, `V3_ADMIN_EMAILS`.
   - Add secrets `TURNSTILE_SECRET` and `CATALOGUE_DIRECT_TOKEN`.
   - `versions upload --keep-vars` from an LF export, then `compare-versions`, then 10% → 100%.
6. **IndexNow (Bing, Yandex, Seznam, Naver; not Google):** ships with the same release (`49dff85c`, extended in `2264943c`).
   - Key `910bdcd49f2ab62fa3c99a8277f7254b` is public and already in the production config. Migration `0004_indexnow.sql` adds one table.
   - After release, check that `https://findpitches.com/910bdcd49f2ab62fa3c99a8277f7254b.txt` returns the key.
   - **What is announced:**
     - First, every indexable page once (about 2,900).
     - Then, from the site's existing inventory change log:
       - new listings
       - meaningful public changes, judged by a content fingerprint (title, place, dates, deadline, state, fee, description, facilities)
       - withdrawn and expired listings, at their last URL, once the live site no longer serves them
       - static pages whenever a release changes their list.
   - **Never announced:**
     - routine source checks, check and freshness dates, days-left and "closing soon"
     - paid-only fields or internal changes
     - non-indexable pages (markets that have not launched, the form)
     - anything outside production.
   - **Sending:** one deduplicated request per run. Nothing is recorded as announced until the engines accept it; refusals back off and are retried.
   - Outcomes appear in `customer_operation_events` (kind `indexnow`).
7. **Search engines:** Google Search Console and Bing already have `sitemap.xml` (Chris, 25 November; nothing indexed yet). After release, request indexing of the hub and audience pages in both.
8. **Verify:**
   - Pages, sitemap and canonicals.
   - Existing listings and billing unchanged.
   - One real end-to-end submission by you.
   - Leak checks.

**Rollback:** `versions deploy d940ed14…@100%` for the site. The new tables sit unused, and removing the catalogue's direct secret closes the pipeline.

## Update, 25 November 2026 (evening): compliance work and release split

Phase 2 now sits behind the `V3_DIRECT_SUBMISSIONS` switch. With it off, the site is today's site. The compliance fixes can therefore ship first (Release A), and Phase 2 with IndexNow follows (Release B).

- **Status, tests and open items:** `docs/legal/COMPLIANCE-REPORT.md`.
- **Steps and rollback:** `docs/legal/RELEASE-PLAN.md`.
- **Staging:** site `9eb94d4e` (migrations 0005 and 0006 applied); previous version `c0907dea`.
