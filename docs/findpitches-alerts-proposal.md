# FindPitches Pro alerts — Phase 4 review and proposal (16 Dec 2026)

Status: **proposal for approval**. Nothing is built, and no customer email will be sent without Chris's approval.

## Why delivery is "disabled"

There is no delivery to switch on. The site stores saved searches in the `customer_alerts` table:
- name;
- query (market, place, distance, what is sold, timing);
- frequency (instant, daily or weekly);
- paused flag.

These saved searches can be created, edited and deleted in the account. Nothing ever reads them to send email: `capabilities.alerts_delivery` is hard-coded `false`, and pricing says "Email alerts: Coming later".

Production today: 0 saved alerts and 1 saved listing (16 Dec).

## What already exists and can be reused

| Need | Already there |
|---|---|
| What is new | `preview_inventory_changes`: a sequence of listings appearing, changing and disappearing, written every catalogue refresh (site cron) |
| What matches | `search()` with the saved query: the same results the customer sees, including US ZIP and city distance (Phase 2) |
| Sending | SMTP2GO, already used for sign-in links and contract confirmations; monthly cap logic in `customer-compliance.mjs` |
| Scheduling | the site's existing hourly cron (compliance tick) |
| Who may receive | `customerAccess` tier: Pro or trial only |

## Proposed design

1. **Digest, not per-listing mail.**
   - Daily or weekly, at a fixed local morning hour.
   - "Instant" is offered as daily until volume is known.
   - One email per customer per run, covering all of that customer's alerts.
2. **New since last time.**
   - Each alert remembers the last change sequence it covered.
   - A listing is included once (`alert_deliveries(alert_id, entity_id)` is unique), so there are no duplicates.
   - Deadline reminders are a separate weekly section: saved listings whose application deadline falls within 7 days.
3. **Reliability.**
   - Stored outbox with retries and back-off; a failed send is retried, never lost and never sent twice.
   - Delivery state is visible in the account ("last sent").
4. **Unsubscribe and preferences.**
   - Every email has a one-click unsubscribe link and a `List-Unsubscribe` / `List-Unsubscribe-Post` header (signed token; pauses that alert).
   - It also links to the alert settings.
   - Alerts pause automatically when Pro ends.
5. **Compliance.**
   - These are service emails the subscriber asks for, not marketing.
   - The privacy notice needs a short addition: what is sent, how often, how to stop it, and retention of delivery records (proposed 12 months).
   - That needs Chris's approval of the wording, as in Phase 1.
6. **Controlled testing, before any customer email:**
   - staging with the outbox (no sending);
   - then production with a delivery allowlist (Chris's own address only, `V3_ALERTS_ALLOWLIST`);
   - then general release, only with approval.

## Costs and limits

- SMTP2GO's current allowance is 1,000 emails a month, shared with sign-in links and organiser mail (organiser mail is capped at 700).
- Weekly digests for 100 subscribers are about 430 emails a month. Daily digests for 100 subscribers are about 3,000, which needs a paid SMTP2GO tier: a new recurring cost, **for approval**, price to be confirmed.
- **Recommendation:** start weekly-only (plus deadline reminders inside the weekly email), measure, then decide on daily.

## Quality before volume

Alerts multiply whatever is in the catalogue. Before alerts go to customers:
- group repeated per-date listings from one organiser at one place into one item;
- leave out listings that are not vendor opportunities (grants, memberships, signage);
- check "accepting vendors" signals.

The same grouping also helps search results (see the quality section of the report).

## Decisions for Chris

1. Approve the digest design and weekly-first frequency.
2. Approve the privacy notice addition (wording to follow).
3. A paid SMTP2GO tier only if daily digests are wanted.
4. Approve controlled testing on Chris's address first.
