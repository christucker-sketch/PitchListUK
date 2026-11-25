# FindPitches and PitchList: legal documents and privacy compliance review

**25 November 2026. Prepared for Chris on branch `findpitches/direct-submissions` (dev/staging only). Not legal advice, and nothing here has been published.**

Basis: sole trader (to be confirmed). Facts were taken from the code and from read-only checks of the live configuration and databases (counts only; no personal values were read). Official guidance is listed in section 7.

## 1. The documents

All four are in `docs/legal/`. They are built into pages with `node operations/findpitches-v3/build-legal-pages.mjs` and are viewable on staging.

| Document | Staging page | What it covers |
|---|---|---|
| `PRIVACY-NOTICE.md` | `/privacy/` | Both sites. Accounts, payments, messages, security, statistics, publicly sourced listings, providers, transfers, retention, **cookies** (section "Cookies and similar technologies"), rights |
| `TERMS.md` | `/terms/` | Both sites. Use of the site and subscriptions: prices, trial, renewal, cancelling, the consumer 14-day right, refunds, fair use, reporting, liability (consumer and business), complaints, law |
| `ORGANISER-PRIVACY-NOTICE.md` | `/organiser-privacy/` | Organisers and enquiry contacts. Public, subscriber-only and private tiers; lawful bases; anti-abuse; retention as implemented |
| `SUBMISSION-TERMS.md` | `/submission-terms/` | Replaces the earlier draft. Free listing; intermediary role; authority and accuracy; content licence; moderation; payments and fraud; search engines; lifecycle; reports; liability |
| `ONLINE-SAFETY-ASSESSMENTS-DRAFT.md` | (internal record, not a page) | Children's access assessment and illegal content risk assessment |

How unfinished items are handled:

- **Facts only you can give** appear as `[[TO COMPLETE: …]]` and are highlighted on the page.
- **Statements that are true only once a proposed fix is made** carry a hidden `DISCREPANCY` note, which never reaches the page.
- **Every page shows** "Draft for review – not yet in force".
- **To list everything outstanding,** run `node operations/findpitches-v3/build-legal-pages.mjs --check`. There are 22 items today.

Version identifiers are `1.0-draft.1`. On approval they become `1.0`, with an effective date. The organiser form records the submission terms version accepted and the organiser privacy notice version shown. Both are generated from the documents, so the records cannot drift from the text.

## 2. Compliance assessment (from the actual implementation)

**FindPitches today (live, before Phase 2):**

- **No privacy notice or terms at all, although it takes payments** (`D1`). This is the most significant existing gap. It is independent of Phase 2.
- **Accounts:** sign-in is a magic link (15 minutes, single use), sessions last 7 days, and email is the only identifier. No passwords are held.
- **Stripe:** cards are entered on Stripe Checkout. FindPitches stores only Stripe references, status and dates. It has never held card data.
- **Where data is stored:**
  - the customer database is in **Western North America** (`running_in_region: WNAM`);
  - the catalogue is in Western Europe;
  - there is no jurisdiction lock.

  The notices say so, and claim no UK residency.
- **Cookies:** two essential cookies (`__Host-fp_v3_session`, `fp_csrf`) and preference storage (`fp:pref:*`, `fpdraft:ui:*`). The only third-party script is Turnstile, on the organiser form. There is no analytics cookie or advertising, and statistics are daily totals with no identifier.
  - **No consent banner is needed** under PECR: essential storage is exempt. The preference storage is low risk, is described in the notice, and is cleared by clearing site data.
- **Personal data in discovered listings:** none of the 3,059 live listings uses a `mailto:` or `tel:` route. The personal data is limited to organiser names where an organiser is an individual.
  - **Lawful basis:** legitimate interests.
  - **Notification:** individuals are not notified one by one (Article 14(5)(b), disproportionate effort), so the information must be published (it is now in the privacy notice). Removal and correction go through listings@.
  - **Recommended:** keep a short legitimate-interests note.
- **Security records:** rate limits store an **unsalted SHA-256 hash** of an IP address or email address, which is reversible by brute force, so it is personal data. There are 7,425 rows and they are never deleted (`D2`).
- **Sign-in links and inbox:** sign-in links (which contain email addresses) and expired sessions are never deleted. Waiting-list emails and listing reports in `customer_inbox` have no retention rule (`D3`).

**PitchList (live, V2, read-only here):**

- **Existing pages:** it has its own short privacy and terms pages. They give no business identity or address.
- **Statistics identifier:** it keeps one in browser storage (`pitchlist_analytics_session_v2`), with events held for 45 days.
  - **The exemption it can use:** under the Data (Use and Access) Act changes to PECR (in force 5 February 2026), first-party statistics need no consent, but only if users get clear information and a **simple, free way to object**.
  - **The gap:** PitchList has no way to object (`D10`).
- **Email and payments:** it uses SMTP2GO and Stripe, as FindPitches does.

**Phase 2 (staging):**

- **Data handling:** the design separates private, subscriber-only and public data. Retention is implemented in code: unverified 7 days, rejected 90 days, closed 365 days, with tokens and outbox records deleted.
- **Fixed in this pass:**
  - the stored delivery copy kept the enquiry contact after redaction (`D6`);
  - the form bundled terms and privacy into one tick box (`D7`);
  - acceptance records named a placeholder version (`D8`).
- **Still open:**
  - the catalogue keeps a closed listing's enquiry contact (`D5`);
  - listing reports reach nobody (`D15`).

**Online Safety Act:** Phase 2 probably makes FindPitches a user-to-user service, because organiser listings are seen by traders. The duties are proportionate and cost nothing:

- a risk assessment and a children's access assessment (drafted);
- terms explaining protection from illegal content (now in the terms);
- reporting and complaints routes (in place, except `D15`).

## 3. Mandatory requirements still outstanding

**Already required today, whether or not Phase 2 launches:**

1. **Publish a privacy notice and terms on FindPitches** (`D1`). The drafts are ready once your details are in. This is required by UK GDPR Articles 13 and 14 and by the Consumer Contracts Regulations 2013 (pre-contract information).
2. **Business identity on the websites:** your full name, a **geographic address** and an email address.
   - **Required by:** Electronic Commerce Regulations 2002, regulation 6, and the Consumer Contracts Regulations, Schedule 2.
   - **Phone number:** only "where available".
   - **Gap:** this cannot be completed without your name and address.
3. **Invoices and receipts:** your name and a UK address for service must appear (Companies Act 2006 s.1202, because you trade under a business name). Set these in Stripe → Settings → Public details, and turn on receipt emails if they are off.
4. **ICO data protection fee:** complete the self-assessment. The fee is very likely payable. See section 9.
5. **Consumer cancellation rights at checkout** (`D9`):
   - **What's missing:** before buying, consumers must be told about the 14-day right to cancel. They must expressly ask for the service to start straight away to owe anything for that period. They must then receive confirmation on a durable medium, such as an email, with the key terms.
   - **Why it matters:** without this, a consumer's cancellation period runs for up to 12 months, and they owe nothing for service used during it.
   - **Status:** the terms now set out the right. The checkout step and the confirmation email are code changes I am proposing, not making (section 6).
6. **UK subscription rules from 1 January 2027** (Digital Markets, Competition and Consumers Act 2024).
   - **Status:** the draft regulations were laid on 19 October 2026 and are due to apply to consumer subscriptions entered into from 1 January 2027, subject to approval.
   - **What they require:** pre-contract key information, a contract confirmation notice, a reminder before a free trial ends, reminders every 6 months for monthly plans, a renewal cooling-off right with its own notice, and easy online exit (FindPitches already has this).
   - **What's needed:** new emails and checkout text. This is a near-term deadline for the subscription business, not something Phase 2 depends on.
   - **Interim option:** at the current scale (one live subscription), reminders could be sent by hand while the notices are built. Stripe's built-in customer emails, such as the trial-ending reminder, may cover part of this; check them against the guidance.
7. **PitchList statistics opt-out** (`D10`): add a simple "don't count my visits" control, or stop storing the identifier. This needs approval to change PitchList.

**Required before Phase 2 public submissions go live:**

8. **The organiser documents published** (submission terms and organiser notice), with your details completed. Approval is yours.
9. **Make the wording true for `D2`, `D3` and `D5`:** either approve the small fixes in section 6 or accept the alternative wording given in the hidden notes.
10. **Listing reports must reach you** (`D15`). The terms promise that reports are reviewed, and the Online Safety Act requires a working reporting route.
11. **Online Safety Act:** confirm scope with Ofcom's Regulation Checker, then sign the two records. Legally this is within 3 months of the change; recommended before launch.

## 4. Optional recommendations

- **Dedicated address:** add a free Cloudflare Email Routing alias such as `support@findpitches.com` for traders and privacy requests, instead of reusing `listings@`.
- **Self-service deletion:** add account deletion to the account page. Until then, deletion is done on request.
- **Courtesy email to separate enquiry contacts** when a listing is published, if the enquiry contact differs from the submitter. This strengthens Article 14 compliance, at the cost of email quota.
- **Legitimate-interests note:** write a short one (one page) covering publicly sourced listings and anti-abuse processing.
- **Professional review** of the liability clauses (terms §14, submission terms §11) and of the DMCC subscription notices, when the business can justify the cost.
- **Workers Logs:** check whether it is enabled for `findpitches-v3-customer-production`. If it is, record its retention; if it isn't needed, leave it off.
- **Keep the database location in mind:** the customer database stays in Western North America. Moving it to an EU jurisdiction would mean creating a new database and migrating, which is not needed now.

## 5. Information and decisions needed from you

1. **Legal status:** confirm you trade as a sole trader, and your **full legal name** as it should appear.
2. **Geographic address to publish:**
   - **Home address:** free.
   - **Business address or mail-forwarding service:** a cost. Whether a mail-forwarding address satisfies regulation 6 is debated, so that would be a point for professional review.
3. **Phone number:** whether to publish one. Optional, as it is required only "where available".
4. **VAT:** are you VAT-registered? This determines the price statement in the terms.
5. **ICO:** the self-assessment outcome, and the registration number once paid.
6. **Refunds within 14 days:**
   - **Recommended:** full refund of any payment. It is simple, and the first payment is only £4.99, $6.99 or €5.99.
   - **Alternative:** the statutory proportionate deduction.
7. **Refunds outside 14 days:** confirm "no refunds for part-used periods except where the law requires", which matches the current behaviour.
8. **Standard positions I have proposed:**
   - 30 days' notice of price changes and of material changes to terms;
   - complaint response times (acknowledge within 5 working days, resolve within 14 days);
   - a £100 liability cap for free organiser listings;
   - for business subscribers, a cap of fees paid in 12 months or £100, whichever is greater;
   - retention of 24 months for launch requests and 2 years for correspondence.
9. **Mailbox provider** that `listings@` forwards to (for example Google or Microsoft), to name it in the notices.
10. **Contact address:** `listings@findpitches.com` for everything, or a new free `support@` alias.
11. **PitchList:** should the shared documents replace its current pages, and should it gain the statistics opt-out? Both need approval to change PitchList.
12. **Fixes:** approve, or decline, each fix in section 6.

## 6. Discrepancies between the wording and the implementation

| # | Finding | Status / smallest fix |
|---|---|---|
| D1 | FindPitches has no privacy notice or terms | Drafts ready; publish with approval |
| D2 | Rate-limit counters: unsalted hash of IP or email, never deleted (7,425 rows) | **Proposed:** keyed hash (HMAC with an existing secret) and deletion after 30 days. Needs an additive `seen_at` column. Touches live sign-in code, so not done. |
| D3 | Sign-in links (with email addresses) and expired sessions never deleted; waiting-list and report messages have no retention | **Proposed:** a nightly clean-up in the existing 5-minute job. Delete sign-in links after 1 day, sessions 30 days after expiry, and inbox items by the stated periods. |
| D4 | No self-service account deletion | Handled on request; the notice says so. Optional improvement. |
| D5 | When a direct listing closes, the catalogue keeps its enquiry contact, because the catalogue requires a route on every record | **Proposed:** a one-line change to `model.mjs`, so closed records need no route, plus withdrawal records that send no contact. Needs a catalogue release; could ship with Phase 2. |
| D6 | The stored delivery copy kept the enquiry contact after the 12-month or 90-day redaction | **Fixed** on the dev branch, with a test |
| D7 | The form had one tick box for "terms and privacy notice" | **Fixed:** the terms are accepted; the privacy notice is linked, not consented to |
| D8 | Acceptance records said `draft-2026-11-25`, not a document version | **Fixed:** versions are generated from the documents |
| D9 | Checkout: no 14-day information, no express request to start immediately, no confirmation email with the key terms (unless Stripe receipts are on) | **Proposed:** one line of text and a tick box before checkout, and a confirmation email at subscription start. Checkout and billing are unchanged as instructed. |
| D10 | PitchList statistics identifier with no way to object | **Proposed:** an opt-out link in the PitchList footer. Needs approval to change PitchList. |
| D11 | PitchList's own pages give no business identity | Link them to the shared documents, or add the identity details. Needs PitchList approval. |
| D12 | The pricing FAQ doesn't mention the consumer 14-day right | Text update after decision 6 |
| D13 | Workers Logs status unknown | Check in the dashboard (optional item) |
| D14 | Production email records | Verified: the address, subject and body are **not** stored in production, only a hash, the template and the status. The notice now says exactly this. |
| D15 | "Report a problem" stores reports where no one sees them (0 so far) | **Proposed:** show reports on the existing admin page, or email them to `listings@`. Required before Phase 2 launch. |

## 7. Sources consulted (this session)

**Official:**

- **ICO:**
  - [Data protection fee](https://ico.org.uk/for-organisations/data-protection-fee/) and the [self-assessment](https://ico.org.uk/for-organisations/data-protection-fee/self-assessment/);
  - the [fee guide](https://ico.org.uk/fee-guide);
  - [Data protection fee: what you need to do](https://ico.org.uk/for-organisations/advice-for-small-organisations/whats-new/blogs/data-protection-fee-what-you-need-to-do/);
  - [Fixed penalties for failing to pay](https://ico.org.uk/about-the-ico/our-information/fixed-penalties-for-failure-to-pay-the-data-protection-charge/);
  - [The Data (Use and Access) Act 2025: what it means for organisations](https://ico.org.uk/about-the-ico/what-we-do/legislation-we-cover/data-use-and-access-act-2025/the-data-use-and-access-act-2025-what-does-it-mean-for-organisations);
  - [PECR: what's new](https://ico.org.uk/for-organisations/direct-marketing-and-privacy-and-electronic-communications/guide-to-pecr/whats-new/).
- **Legislation and government:**
  - [Data Protection (Charges and Information) (Amendment) Regulations 2025](https://www.legislation.gov.uk/uksi/2025/63/made);
  - [Pay the data protection fee (GOV.UK)](https://www.gov.uk/data-protection-register-notify-ico-personal-data);
  - [DUAA factsheet: PEC Regulations](https://www.gov.uk/government/publications/data-use-and-access-act-2025-factsheets/data-use-and-access-act-factsheet-pec-regulations) and [DUAA commencement plans](https://www.gov.uk/guidance/data-use-and-access-act-2025-plans-for-commencement);
  - [Draft Consumer Subscription Contracts (Cancellation and Information) Regulations 2026](https://www.legislation.gov.uk/ukdsi/2026/9780348287912) and the [draft guidance on consumer subscription contracts](https://assets.publishing.service.gov.uk/media/6acf97da2de3184ccf8b814e/subscription-contracts-rules-guidance.pdf).
- **Ofcom:**
  - [Regulation Checker](https://www.ofcom.org.uk/os-toolkit/regulation-checker/regulation-checker);
  - [Check how to comply with the illegal content rules](https://www.ofcom.org.uk/online-safety/illegal-and-harmful-content/check-how-to-comply-with-the-illegal-content-rules);
  - [Risk assessment guidance and risk profiles (v2.0, June 2026)](https://www.ofcom.org.uk/siteassets/resources/documents/online-safety/information-for-industry/illegal-harms/updates/risk-assessment-guidance-and-risk-profiles.pdf);
  - [Children's access assessments and risk assessments](https://ofcom.org.uk/online-safety/illegal-and-harmful-content/quick-guide-to-childrens-risk-assessments).

**Providers:**

- **Cloudflare:**
  - [Data Processing Addendum](https://www.cloudflare.com/cloudflare-customer-dpa/);
  - [GDPR trust hub (DPF and UK Extension)](https://www.cloudflare.com/trust-hub/gdpr/);
  - [Turnstile privacy addendum](https://www.cloudflare.com/turnstile-privacy-policy/);
  - [D1 data location](https://developers.cloudflare.com/d1/configuration/data-location/) and [D1 Time Travel (30 days on Workers Paid)](https://developers.cloudflare.com/d1/reference/time-travel/);
  - [Email Routing](https://www.cloudflare.com/developer-platform/products/email-routing/).
- **SMTP2GO:**
  - [vendor information and data centres](https://support.smtp2go.com/hc/en-gb/articles/14855846048665-Vendor-Information);
  - [security and privacy](https://www.smtp2go.com/blog/security-and-privacy-at-smtp2go/): message bodies are not stored, and activity is kept 35 days by default. The DPA is accepted in the dashboard.
- **Stripe:**
  - [privacy policy (controller and processor roles)](https://stripe.com/privacy);
  - [DPA FAQs](https://stripe.com/legal/dpa/faqs);
  - [Data Transfers Addendum (DPF, UK IDTA)](https://stripe.com/legal/dta).

**Commentary, used only to confirm dates:**

- [HSF Kramer on the 1 January 2027 subscriptions start](https://www.hsfkramer.com/notes/crt/2026-11/new-uk-subscription-contracts-regime-ready-to-go-on-1-january-2027);
- [Freshfields](https://www.freshfields.com/en/our-thinking/blogs/risk-and-compliance/less-than-two-months-to-go-before-tough-new-uk-subscription-rules-bite-102o78a);
- [Greenberg Traurig on the FTC click-to-cancel rule being vacated](https://www.gtlaw.com/en/insights/2025/7/eighth-circuit-vacates-ftcs-click-to-cancel-rule).

**Legislation relied on but not fetched this session (please check the current text):**

- Electronic Commerce (EC Directive) Regulations 2002, regulation 6;
- Consumer Contracts (Information, Cancellation and Additional Charges) Regulations 2013, regulations 13, 16, 29–36 and Schedule 2;
- Consumer Rights Act 2015 (sections 49, 57 and 62–65);
- Unfair Contract Terms Act 1977;
- Companies Act 2006, sections 1200–1206;
- UK GDPR, Articles 6, 13, 14 and 27;
- PECR, regulation 6;
- Online Safety Act 2023;
- HMRC record-keeping for the self-employed (5 years after the 31 January deadline).

## 8. Unavoidable costs

| Cost | Status |
|---|---|
| **ICO data protection fee:** £52 a year (tier 1), or **£47 by direct debit** | Very likely mandatory, subject to your self-assessment. Not paying risks a fixed penalty of up to £4,000. One fee covers you as a sole trader for both trading names. |
| Address service | Only if you don't want to publish your home address. Your choice. |
| EU representative (GDPR Article 27) and, if listings are offered in the EU, a Digital Services Act legal representative | **Only if you launch Ireland or France**, which already have EUR pricing. Expect a recurring cost. This is a blocker for those launches, not for Phase 2. |
| Professional legal review | Optional; not commissioned |

Nothing else needs to be bought. No new infrastructure is required.

## 9. ICO self-assessment: what you'll be asked

- **Link:** [ico.org.uk/for-organisations/data-protection-fee/self-assessment/](https://ico.org.uk/for-organisations/data-protection-fee/self-assessment/)
- **Do you process personal information electronically?** Yes.
- **Is it only for exempt purposes?** The exempt purposes are staff administration, advertising or marketing your own business, accounts and records, not-for-profit work, and a few others. **Our view: no.** Running customer accounts and subscriptions, publishing organiser information and handling submissions all go beyond "accounts and records". Being small does not exempt you.
- **Tier:** tier 1 (turnover up to £632,000, or no more than 10 staff).
- **Registration:** register once, as yourself, and list both trading names. Do not register a company.

## 10. Website integration (staged, not published)

**Done on the dev branch and staging:**

- **Pages:** `/privacy/`, `/terms/`, `/organiser-privacy/` and `/submission-terms/`, in the site's design, each with its version and the draft notice. "Cookies" in the footer is `/privacy/#cookies-and-similar-technologies`.
- **Links added:**
  - the footer, on every page;
  - the sign-in dialog ("See our privacy notice and terms");
  - the pricing page (terms and privacy);
  - the organiser form: accept the **submission terms** (tick box), and read the **organiser privacy notice** (a link, not consent);
  - the organiser's manage page.
- **Not changed:** Stripe Checkout, billing, sign-in behaviour, the catalogue, Mycelium, PitchList.

**Publication steps, after your approval:**

1. Complete the `TO COMPLETE` items.
2. Resolve each `DISCREPANCY`, by fix or by the alternative wording.
3. Set `version: 1.0` and `status: published`, with an effective date.
4. Run the build. `--check` must report "No blockers found".
5. Release with Phase 2 (one release, as planned).

**Existing users (two accounts, one subscription):**

- **Why this is low-risk:** FindPitches had no written terms before. The new terms describe the existing service and add no new obligations on users.
- **Proposed approach:** email the one subscriber a short notice with links, saying the terms apply from their next renewal at least 30 days later and that they can cancel at any time.
- **What we won't do:** no one is asked to tick anything again.

## 11. Readiness

- **Phase 2 is technically ready on staging (45 of 45 checks), but not legally ready.** These must be cleared before public submissions:
  - your identity details;
  - your approval of the documents;
  - the ICO self-assessment;
  - decisions on `D2`, `D3` and `D5`;
  - `D15` (reports must reach you);
  - and, recommended, the Online Safety Act records.
- **Separately, and more urgently:** the live FindPitches site already needs the privacy notice and terms (`D1`), the checkout information (`D9`), and the subscription notices required from 1 January 2027.
- **Not blocking:**
  - **The US:** state privacy laws' thresholds are not met. Federal rules (ROSCA) are largely met by the clear pricing and in-app cancellation. The `D9` confirmation email would also cover California-style auto-renewal acknowledgements.
  - **Markets not yet live:** they need their own review before launch.
