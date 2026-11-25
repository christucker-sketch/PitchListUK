# Stripe: business and customer-facing details (for Chris to change)

Nothing here has been changed. The integration does not alter Stripe's account settings. Prices, products, currencies, trials and billing behaviour stay as they are.

## Private: what Stripe uses to verify you (not shown to customers)

**Settings → Business → Business details / Account details**

- **Legal entity type:** Individual / sole trader.
- **Legal name:** Christopher Charles Tucker.
- **Home address, date of birth, bank account:** as Stripe asks. These are for Stripe's own checks and payouts, and are not shown to customers.
- **VAT number:** leave blank. You are not VAT-registered.

## Public: what customers see on receipts, invoices, Checkout and the billing portal

**Settings → Business → Public details**

- **Public business name:** `FindPitches` (PitchList uses the same Stripe account; FindPitches is the wider brand).
- **Support email:** `hello@findpitches.com`. Wait until you have confirmed that mail to this address reaches you; see the action list.
- **Support address:** 80 Cedar Drive, Edenbridge, Kent, TN8 5JT, United Kingdom.
  - This puts a UK address on receipts and invoices, which is required because you trade under a business name (Companies Act 2006 s.1202).
- **Support phone:** leave blank, unless Stripe insists. No law requires you to publish one.
- **Statement descriptor:** e.g. `FINDPITCHES` (what appears on card statements). Change it only if the current one is unclear.
- **Support website:** `https://findpitches.com`.
- **Privacy policy URL:** `https://findpitches.com/privacy/` — only after the document is published.
- **Terms of service URL:** `https://findpitches.com/terms/` — only after the document is published.

## Receipts and invoices

**Settings → Business → Customer emails**

- Turn **on** "Successful payments" (receipts) and "Refunds".
  - The contract confirmation email from the site does not replace receipts.
- **Invoice template** (Settings → Billing → Invoices): add the footer "Not VAT registered. FindPitches and PitchList are trading names of Christopher Charles Tucker."

## Billing portal

PitchList's "Manage billing" uses it.

**Settings → Billing → Customer portal:** keep "Cancel subscriptions" **on**. "Cancel at end of billing period" matches our terms.

## Refunds

- **Business subscribers:** no refunds, except a charge made in error (refund just that charge).
- **Consumers, within 14 days:** as below. Each subscription's choice is recorded: FindPitches keeps it with the account; PitchList keeps it in the subscription's Stripe metadata (`customer_type`).
- **A PitchList consumer cancelling within 14 days** emails hello@pitchlist.uk: refund every payment in full and cancel the subscription immediately.

### FindPitches 14-day cancellations

When an urgent "14-day cancellation (refund due)" case arrives on `/ops/inbox`:

1. Open the customer in Stripe.
2. Refund **every payment in full**. A trial with no payment needs no refund.
3. Cancel the subscription **immediately**.
4. Resolve the case with a note. Do this within 14 days of the request; the case shows the date.

## Reminder emails Stripe can send (not needed now)

Settings → Billing → Subscriptions and emails has "Send reminders before free trials end" and "Send emails about upcoming renewals".

- **Trial reminder:** with a 7-day trial, a reminder set to "7 days before" would arrive at sign-up, so it is no use now.
- **New UK rules:** see `SUBSCRIPTION-RULES-2027.md` before relying on Stripe's reminders. Their wording may not meet the new rules.

## What the integration could set (not done)

Stripe Checkout can show links to your terms and privacy notice and a "consent to terms" box (`consent_collection`, `custom_text`). The site now records agreement before Checkout opens, so this is optional. It would change Checkout parameters and needs your approval.
