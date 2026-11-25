# Handling data protection requests

For Chris. It covers FindPitches and PitchList, with no database knowledge needed. The FindPitches steps use one tool:

```
node operations/findpitches-v3/data-request.mjs find|export|delete|organiser <email> [--apply]
```

Run it from `C:\Users\ChrisT\PitchListUK-direct` (or a later checkout of the same branch). It reads the production database through wrangler. It changes nothing unless you add `--apply`, and it prints what it would do first.

## 1. When a request arrives

1. **Log it:** record it on `/ops/inbox` → "Record a complaint or case" (type: Complaint or Enquiry, summary "Data protection request: access / deletion / …"). This starts the audit trail and the clock.
2. **Deadline:** **one month** from receipt. It can be extended by two further months for complex requests; tell the person within the first month if you need to.
3. **No fee,** unless a request is clearly unfounded or excessive.
4. **Check identity, proportionately:**
   - **From the account's email address:** treat it as verified.
   - **From anywhere else:** reply to the account's email address and ask the person to confirm from there.
   - **Don't** ask for ID documents unless there is a real doubt.

## 2. What to do for each right

| Request | What to do |
|---|---|
| **Access** (a copy of their data) | `export <email>`. It writes a JSON file to `findpitches-private\data-requests\`. Send it with a short covering note: what it is, the purposes, who receives the data (see the privacy notice), how long it is kept and their rights. Check the mailbox for related emails too. |
| **Portability** | The same export is the portable copy. It applies to data they gave us, used under contract or consent. |
| **Correction** | Account email: ask them to sign in with the new address, or edit it with the tool's output as a guide. Listings: edit on `/ops/submissions/<id>` (organiser listings) or correct the catalogue (discovered listings). |
| **Deletion** | `delete <email>`, then `delete <email> --apply`. The account is deleted, or anonymised if payment or agreement records must be kept. Then delete or anonymise the customer in the **Stripe dashboard** if they ask (Stripe keeps records it must). Resolve any cases about them on `/ops/inbox`. |
| **Organiser contact details** | Withdraw the listing on `/ops/submissions/<id>` first, then `organiser <email> --apply` removes the contact details at once (the 12-month job would otherwise do it later). |
| **Objection** (for example to the listing of their name) | Usually agree. For a discovered listing, reject it in the catalogue (the case page on `/ops/inbox` shows the command). For an organiser's own listing, withdraw it. |
| **Restriction** | Pause rather than delete: withdraw the listing, or ask them what to stop. Note it in the case. |
| **Withdraw consent** (vendor profile visibility on PitchList, launch announcements) | Turn the profile off, or resolve their launch request on `/ops/inbox` (it is then deleted after 30 days). |

## 3. Records we keep even after a deletion request

| Record | Kept for |
|---|---|
| Payment and subscription records | At least 5 years after the 31 January deadline for the tax year |
| What was agreed at checkout | Up to 6 years after the subscription ends |
| An unresolved complaint, claim or fraud investigation | Until it is closed |
| Audit history without contact details | So we can show what happened |
| Database restore points | 30 days (they expire on their own) |

Say which of these apply in your reply.

## 4. PitchList

PitchList keeps its records in Cloudflare KV (`pitchlistuk` project). Requests to `hello@pitchlist.uk` are handled by hand:

- **Find:** in the Cloudflare dashboard, open Workers & Pages → KV, and search the `PITCHLIST_ACCESS_KV` and `PITCHLIST_VENDOR_KV` namespaces for the email address.
- **Export:** copy the values into a JSON file in `findpitches-private\data-requests\`.
- **Delete:** delete the matching keys. Cancel or delete the Stripe customer if asked.
- **Statistics:** they are anonymous since the 25 November change. Older records are deleted automatically after 45 days.

## 5. Close the case

Resolve the case on `/ops/inbox` with a one-line note of what was done and when you replied.
