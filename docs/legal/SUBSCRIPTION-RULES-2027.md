# UK subscription rules (DMCC Act 2024, Part 4 Chapter 2): status and plan

**Checked 25 November 2026.**

## Status: not yet law

- **Laid:** the draft [Consumer Subscription Contracts (Cancellation and Information) Regulations 2026](https://www.legislation.gov.uk/ukdsi/2026/9780348287912), and a consequential amendments instrument, were laid before Parliament on 19 October 2026.
- **Procedure:** they are affirmative instruments, so both Houses must approve them before they are made.
- **Commencement:** the draft says they come into force on **1 January 2027**.
- **Who they apply to:** consumer subscription contracts entered into on or after that date. Existing subscriptions that renew after that date are not covered.
- **Not yet made:** we found no evidence that they had been approved or made. The CMA's guidance is still a draft (government [draft guidance](https://assets.publishing.service.gov.uk/media/6acf97da2de3184ccf8b814e/subscription-contracts-rules-guidance.pdf)).
- **Before building anything:** check legislation.gov.uk for the made version.

## What would apply to us

Monthly consumer subscriptions with a 7-day free trial, on both FindPitches and PitchList. The rules cover consumers only. We cannot reliably tell consumers from business users, so the plan treats everyone the same.

| Requirement (draft) | Where we are | Gap |
|---|---|---|
| Key information before the contract, shown prominently | FindPitches: the pre-checkout summary (price, trial, first payment date, renewal, cancelling, 14-day right) and two tick boxes. PitchList: a notice on the buy page. | Check against the final key-information list. PitchList may need its own tick box. |
| Contract confirmation notice (durable) | FindPitches sends it for new subscriptions (`contract_confirmation`) | PitchList: none (Stripe's receipt only) |
| **Reminder before a free trial ends**, a reasonable time before the first payment | none | **Build:** about 3 days before `trial_end` |
| **Renewal reminders**: for monthly plans, about every 6 months | none | **Build:** one per 6-month period, before the renewal payment |
| **Renewal cooling-off**: when a free trial turns into a paid contract, a new 14-day cancellation period | FindPitches: 14 days from sign-up | **Build:** extend the window to 14 days after the trial ends, and send a separate cooling-off notice |
| Easy exit, online and in one step | FindPitches: "Cancel renewal". PitchList: Stripe portal. | none |
| End-of-contract notice | Stripe's emails; the site's acknowledgement for 14-day cancellations | Check whether a site email is needed for ordinary cancellations |

## Smallest practical plan

Build it once the regulations are made, with about 1 to 2 days' work.

- **New table:** `billing_reminders(subscription_id, kind, period_key, status, attempts, next_at, sent_at)`, an additive migration.
  - One row per reminder.
  - The key `(subscription_id, kind, period_key)` means no duplicates.
- **Scheduling:** `billingNoticeTick` (already running every 5 minutes) adds:
  - **trial reminder:** when `status='trialing'` and `trial_end` is within 3 days;
  - **renewal reminder:** once per 6-month period of the subscription, about 7 days before `period_end`;
  - **cooling-off notice:** when a trial converts (`status` moves from `trialing` to `active`).
- **Skips:** no reminders when `cancel_at_period_end` is set or the subscription has ended.
- **Mail:** the same mail path and monthly cap as other email. Dates and currency come from the subscription row. Failures are retried.
- **Cooling-off window:** `coolingOff()` uses the later of sign-up + 14 days and trial end + 14 days.
- **PitchList:** the same notices, from its own Stripe events. That would be a PitchList change needing approval. Consider whether PitchList should take new subscriptions at all after 1 January.

## Stripe's own emails

Stripe can send trial-ending and upcoming-renewal emails. They are free, but their content is Stripe's.

- **Trial reminder:** with a 7-day trial, the "7 days before" setting fires at sign-up.
- **Renewal emails:** these are aimed at longer billing periods.

They are unlikely to meet the reminder content rules on their own, so the plan uses the site's mail path. Stripe receipts stay on.

## Not represented as in force

The legal documents describe only today's rights (the 14-day right under the Consumer Contracts Regulations 2013, plus our full-refund policy). They do not mention the new regime until it is law and implemented.
