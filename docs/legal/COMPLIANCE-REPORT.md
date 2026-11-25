# FindPitches and PitchList: compliance status

**Updated 25 November 2026 (second pass, after Chris's decisions; refund rule narrowed to consumers the same evening).** Business subscribers have no 14-day right and no refunds except billing errors; consumers keep the statutory 14-day right (refunded in full). Development and staging only: nothing is published or deployed to production. This is not legal advice.

**Basis:**

- **Business:** Christopher Charles Tucker, sole trader, trading as FindPitches and PitchList; 80 Cedar Drive, Edenbridge, Kent, TN8 5JT; not VAT-registered; England and Wales law.
- **Contacts:** `hello@findpitches.com` (general, complaints, data protection), `listings@findpitches.com` (organisers), `hello@pitchlist.uk` (PitchList).
- **Where the details live:** all of these are in `platform/findpitches-v3/business.mjs`, which the documents, PitchList pages and emails read.

**Labels used below:**

| Label | Meaning |
|---|---|
| L | mandatory legal requirement |
| E | engineering |
| P | production approval |
| A | administrative action for Chris |
| O | optional |
| F | future, not yet applicable |

## 1. What was done

| Item | Result | Evidence |
|---|---|---|
| **Business details in one place** | `business.mjs` holds them. The legal build substitutes them, so a change of address is one edit plus a rebuild. | `legal-pages.test` |
| **`hello@` email** | Cloudflare Email Routing rule `b340c269` forwards to the same verified Google Workspace mailbox as `listings@`. Free; no new mailbox. Outbound mail already sends as `hello@` through SMTP2GO (sender domain verified with DKIM and return path, both aligned). **Inbound still needs your test email.** | private log `hello-email-routing-2026-11-25` |
| **D2 rate limits** | Keyed HMAC identifiers with a dedicated `V3_RATE_LIMIT_SECRET`. If the secret is missing, the old hash is used, so limiting never stops. `seen_at`, and deletion after 30 days unused. Old counters carry their count into the new key within the same window (no abuse gap) and expire 2 days after the migration. | compliance tests 1–4; staging shows `k1:` keys |
| **D3 retention** | Hourly, bounded (500 a batch), repeatable clean-up, with outcomes recorded:<br>• sign-in links: 1 day after expiry<br>• sessions: 30 days after expiry or sign-out<br>• counters: 30 days unused<br>• resolved cases: 2 years<br>• launch requests: 24 months, or 30 days after fulfilment<br>• non-organiser email records: 2 years<br>Active sessions, open cases and acceptance records are kept. | compliance tests 5–6 |
| **D5 closed listings** | The catalogue accepts closed direct records without a contact, and withdrawal records carry none. Reactivation restores it, the listing id never changes, and discovered listings are unaffected (fingerprint 16/16 identical). | direct-submissions test 7 |
| **D9 checkout** | **Before checkout:** a summary (price and currency, trial and first payment date, monthly renewal, how to cancel, 14-day full refund) a required business-or-consumer choice, and required tick boxes (terms; start now, for consumers only). They are recorded with document versions and time before Stripe is called, and Stripe is unchanged.<br>**Confirmation:** a durable, retried email for new subscriptions only.<br>**14-day cancellation:** one request stops renewal through the existing cancel, opens an urgent refund case and acknowledges it. | compliance tests 7–10; staging |
| **D10 PitchList statistics** | Anonymous. Nothing is stored in the browser (old values removed), and the server keeps no visitor hash (from IP and browser) or session identifier. Page views, searches, checkout clicks, conversions, campaign landings and referrers are kept, for 45 days. No banner needed. Lost: unique-visitor and session counts, and linking a campaign to a later conversion. | PitchList analytics tests 18/18 |
| **D11 PitchList legal pages** | `privacy.html` and `terms.html` are generated from the shared documents (today's state), with identity, address, contacts, cancellation and refund terms. The buy page states the trial, renewal, 14-day refund and links. | branch `pitchlist/legal-compliance` `f6a051eb` |
| **D12 pricing FAQ** | Trial, renewal, cancelling, 14-day full refund, no part refunds, access after cancelling | staging |
| **D13 Workers Logs** | **Off** for the customer site, catalogue and staging (no observability setting, no Logpush, no tail consumers). The code has no `console` logging. Nothing is stored, at no cost. Recommendation: keep it off. | API check, 25 November |
| **D15 reports and complaints** | Cases with status, urgent flag (scam or fraud, unlawful), repeat protection, form-only fields, and an audit history. A digest goes to `listings@` (listings) or `hello@` (everything else), retried until sent, capped at 12 a day. `/ops/inbox` in the existing admin, sign-in plus allowlist, lets you investigate, resolve with a note, and record complaints. Urgent takedown routes are shown. It works with Phase 2 on or off. | direct-submissions test 14; staging digest at 20:15:44 |
| **Phase 2 switch** | `V3_DIRECT_SUBMISSIONS` off = today's site (organisers page; supply pages, form, organiser documents, call-to-action buttons and IndexNow off). That makes an early compliance release possible. | compliance test 13; localisation and SEO tests restored |
| **Legal documents** | Placeholders 0, review notes 0, unknown tokens 0. Two site states with separate versions: privacy and terms `1.0-draft.2` today, `1.1-draft.2` with Phase 2; organiser documents `1.0-draft.2`. `--release` refuses drafts, and effective dates are set only on publication. | `legal-pages.test` |
| **IndexNow** | Simulated on the real production snapshot, with nothing sent:<br>• one request of 2,577 unique addresses (2,567 UK and US listings plus 10 static pages), all findpitches.com, nothing private or from staging;<br>• Infinite Renewables included once;<br>• quiet re-runs send 0;<br>• one title change sends 1.<br>Off until Phase 2. | IndexNow tests 6/6 |
| **Data protection requests** | `data-request.mjs` (find, export, delete, organiser) plus `DATA-PROTECTION-REQUESTS.md` | compliance test 13 |
| **Assessments** | Legitimate interests assessment for public-source listings and third-party enquiry contacts; Online Safety Act records (scope, children's access, illegal content) | `docs/legal/` |

## 2. Findings that shaped the documents

- **Database location:** the customer database is in the United States (D1 `WNAM`); the catalogue is in Western Europe. The privacy notice says so and claims no UK residency.
- **Transfer safeguards:**
  - Cloudflare and Stripe: the UK Extension to the Data Privacy Framework, plus the IDTA/Addendum in their data processing terms;
  - Google: the UK Addendum in its Cloud Data Processing Addendum;
  - SMTP2GO: its data processing agreement. Its exact transfer clause could not be checked publicly (it is in the dashboard).
- **Provider roles:** Stripe is a processor and also an independent controller; Cloudflare is a processor, and a controller for some Turnstile signals; SMTP2GO and Google are processors.
- **Reasons each provider can see data:** the documents say providers and the administrator can access data where needed, rather than claiming nobody can.

## 3. Outstanding items

| # | Item | Label | Notes |
|---|---|---|---|
| 1 | Approve the four documents (wording, then `status: published`, version and effective date) | P | Release A needs the privacy notice and terms; Release B needs the organiser documents |
| 2 | Send a test email to `hello@findpitches.com` and confirm it arrives | A | Before anything is published that names it |
| 3 | ICO data protection fee self-assessment, then registration and payment if required (very likely; £52, or £47 by direct debit) | L + A | A legal duty already, independent of any release. **The registration number does not have to appear in the privacy notice.** Once you have one, set `ico_registration` in `business.mjs` and it appears automatically. |
| 4 | Stripe public details, receipts and invoice footer (`STRIPE-SETTINGS.md`) | L + A | Name and UK address on receipts (Companies Act s.1202) |
| 5 | Accept the SMTP2GO DPA in its dashboard (note its transfer terms); check the Google Workspace DPA is accepted (Admin console → Account → Legal and compliance) | L + A | Confirms the safeguards described |
| 6 | Release A (compliance) to production | P | `RELEASE-PLAN.md` |
| 7 | PitchList release | P | `RELEASE-PLAN.md` |
| 8 | Email the existing subscriber about the terms (template in the plan) | A | Do not record acceptance |
| 9 | Online Safety Act: run the Regulation Checker, then sign the records | L (if in scope) + A | Before Phase 2 launch (recommended) or within 3 months after |
| 10 | UK subscription rules from 1 January 2027 (trial and renewal reminders, renewal cooling-off) | F (then L) + E | Draft regulations, not yet made; plan in `SUBSCRIPTION-RULES-2027.md`, about 1–2 days once made |
| 11 | ~~PitchList express "start now" tick box and contract confirmation~~ | done | 25 Nov: business-or-consumer choice and tick boxes before Stripe (kept in Stripe metadata); contract confirmation added to the existing welcome email |
| 12 | Release B (Phase 2 + IndexNow) | P | After 1, 6 and 9 |
| 13 | DMARC record for findpitches.com (`v=DMARC1; p=none`), free | O | Mail authentication already aligns through DKIM and the return path; this adds reporting |
| 14 | Courtesy email to separate enquiry contacts | O | Assessed as not needed now (legitimate interests assessment B) |
| 15 | Professional review of liability clauses and the 2027 notices | O | When affordable |
| 16 | ~~Delete the local copy of the production snapshot~~ | done | Deleted 25 Nov, as authorised |

## 4. International position

- **Live markets:** the UK and the US. UK law applies fully.
- **US:**
  - **ROSCA:** clear terms before billing, express consent, and simple cancellation are now in place.
  - **State auto-renewal laws:** covered by the confirmation email and online cancellation.
  - **State privacy laws:** their thresholds are not met.
  - **Launch announcements:** an email sent to a US address is commercial (CAN-SPAM), so it needs an unsubscribe line and the postal address. Send them by hand with both.
- **Not live:**
  - **Public "coming soon" market pages and waiting lists** (CA, AU, IE, NZ, SG, HK, FR): these collect email addresses only.
  - **Ireland's EUR price** is the main sign of targeting the EU.
  - **Decision gate before launching Ireland or France:**
    - EU GDPR would probably apply, needing an Article 27 EU representative (a recurring paid service);
    - an EU Digital Services Act legal representative, if organiser listings are offered there.
  - **Other markets** need their own short review before launch.
- **Nothing was changed** in what is available where.

## 5. Unavoidable costs

| Cost | Status |
|---|---|
| ICO fee: £52 a year, or £47 by direct debit | Very likely mandatory |
| Anything else | None for the UK and US as they are today |
| EU representatives | Only at an EU launch decision |

No expenditure has been made or committed.

## 6. Tests

| Suite | Result |
|---|---|
| Catalogue | 76/78, the 2 baseline failures (date drift) |
| V3 | 629/637 on the final run: exactly the 8 baseline failures, nothing new. An intermittent producer-runner test failed once in an earlier run; it passes on its own and is recorded in `TECHNICAL-DEBT-TEST-FAILURES.md`. |
| New and updated | `compliance.test` 13, `legal-pages.test` 5, `indexnow.test` 6, `direct-submissions.test` 14 |
| PitchList analytics | 18/18 |
| Staging | legal and compliance 26/27 (the one "failure" was the check's own wording: anonymous checkout correctly asks for sign-in first), the digest was confirmed, and Phase 2 pages 12/12 |
| Not tested against real Stripe test mode | Production billing is live-mode only and the staging site has no Stripe. Billing behaviour is covered by tests with Stripe stubbed. Safe live check: Release A step "Pricing", stopping at Stripe's page. |
