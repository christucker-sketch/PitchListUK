# FindPitches: Online Safety Act records (draft)

**Draft for Chris's review, 25 November 2026. Not legal advice.**

The Online Safety Act 2023 requires two written records, kept by us and not published. They are drafted here so they can be checked, completed and signed before organiser submissions go live.

**Why the Act is likely to apply.** From Phase 2, organisers submit listings that other users (traders) see. That probably makes FindPitches a "user-to-user service" with links to the UK, even though a person checks every listing before it is published.

- **Confirm the answer** with Ofcom's free [Regulation Checker](https://www.ofcom.org.uk/os-toolkit/regulation-checker/regulation-checker).
- **Deadline:** Ofcom requires a new or changed service that becomes in scope to complete its risk assessment within three months of the change. We recommend completing it before launch.

## 1. Children's access assessment

- **Can children access the service?** Yes, technically. Pages are public and there is no age check.
- **Is the "child user condition" met?** No, for these reasons:
  - **Who it is for:** a business service for market traders and the organisers of markets, events and trading sites.
  - **What it offers:** listings of commercial trading opportunities and paid professional subscriptions. There are no games, chat, messaging, social features or content aimed at young people.
  - **No sign of child use:** we have no evidence, such as analytics, support contact or reports, of a significant number of child users, and no reason to expect it.
- **Conclusion:** the service is not likely to be accessed by children.
- **When to look again:** review it annually, or if the service changes, for example by adding messaging, images or user profiles.

## 2. Illegal content risk assessment

### The service

- **The user-to-user part:** organisers submit text listings (title, description, place, dates, terms, facilities and enquiry contact) through a form.
- **What users cannot do:** there are no images, no file uploads, no comments, no direct messages between users and no user profiles visible to others.
- **Scale:** expected to be small, with tens to hundreds of listings at first.

### Measures already in place

- **Before publication:**
  - a person checks every submission before it is published;
  - email verification is required;
  - Cloudflare Turnstile, form-timing checks, a honeypot field and rate limits reduce automated abuse;
  - contact details in public text are flagged automatically, and approval is blocked until they are edited out or accepted;
  - duplicates of existing listings are detected and held for review.
- **While listings are live:**
  - every 60 days organisers must confirm that a listing is still available, or it is paused and then closed;
  - traders see a clear warning that FindPitches does not collect pitch fees or deposits, and that they should check the organiser before paying;
  - anyone can report a listing ("Report a problem", or listings@findpitches.com);
  - the administrator can edit, suspend or withdraw a listing at once, and every action is recorded.

### Assessment by kind of illegal harm

| Harm | Likelihood on this service | Impact | Risk | Notes |
|---|---|---|---|---|
| Fraud (fake pitches, advance-fee and deposit scams) | Possible | Medium (financial loss to traders) | **Low to medium** | The main risk. Mitigated by human review, email verification, availability checks, fraud warnings to traders and reporting. Watch for listings asking for payment to unknown accounts. |
| Hate, harassment or threats in listing text | Unlikely | Low | **Low** | Short commercial text, reviewed before publication. |
| Child sexual abuse material, grooming | Negligible | Very high | **Negligible** | No images, no messaging, no contact between users on the service, no child users expected. |
| Terrorism, extreme pornography, drugs, weapons, other priority offences | Negligible | High | **Negligible** | No relevant functionality; text is reviewed before publication. |
| Intellectual property infringement (not a priority offence) | Unlikely | Low | **Low** | Covered by the submission terms; removed on report. |

### Decisions and follow-up

1. **Reports must reach a person.** Today, "Report a problem" stores reports without notifying anyone. See discrepancy D15 in `COMPLIANCE-REPORT.md`. This must be fixed, or the form changed to email listings@findpitches.com, before launch.
2. **Accountable person:** [[TO COMPLETE: your full legal name]], who reviews reports and complaints.
3. **Review triggers:** review this assessment annually, and before any significant change, such as images, messaging, user profiles, a large increase in volume, or a pattern of fraud reports.
4. **Records:** keep a simple log of reports, the actions taken and complaints.

**Signed:** ______________________ **Date:** ______________
