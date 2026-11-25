# FindPitches: Online Safety Act records (draft for Chris to review and sign)

**Prepared 25 November 2026. Not legal advice, and not signed.** These are internal records, not published.

## 1. Is FindPitches in scope?

**Today's site (direct submissions off): not a user-to-user service, in our view.**

- Users can save listings privately, and send a report or an enquiry that only we see.
- Nothing a user writes can be seen by another user.

**With direct submissions live: probably in scope, but not certain.**

- **The test:** a "user-to-user service" is one where content generated or uploaded by a user "may be encountered by another user" (Online Safety Act 2023, s.3(1)). Organisers upload listings through the form, and traders then see them.
- **The argument against:** every listing is checked, and can be edited, by us before publication, so it could be argued to be our own ("provider") content. We found no Ofcom guidance that settles whether pre-moderated, provider-published listings fall outside the definition. The cautious reading is that they remain user-generated, because the organiser wrote and uploaded them.
- **No exemption fits:**
  - the "limited functionality" exemption covers only comments or reviews on our own content;
  - FindPitches is not an email or SMS service, an internal business tool, or a public body.
- **Size doesn't matter:** there is no small-business exemption. The service has links to the UK (UK users and a UK target market).
- **Action for Chris:** answer Ofcom's free [Regulation Checker](https://www.ofcom.org.uk/os-toolkit/regulation-checker/regulation-checker) for the Phase 2 service, and keep its result with this record. The answers are:
  - users can upload content that other users see: yes, organiser listings;
  - users can communicate privately with each other on the service: no;
  - UK users: yes;
  - not a search engine of the web: correct.
- **If in scope, the timing:** Ofcom says a service that changes so the Act applies must complete its illegal content risk assessment **within three months** of the change. We recommend completing it before launch; this draft is ready.

## 2. Children's access assessment

- **Could children reach it?** Yes, technically: the pages are public and there is no age check.
- **Is the child user condition met?** No, for these reasons:
  - **who it is for:** a business service for market traders and organisers of markets, events and trading sites;
  - **what it offers:** commercial listings and a paid subscription for traders;
  - **what it doesn't have:** games, chat, messaging, social features, images uploaded by users, or content aimed at young people;
  - **no sign of child use:** no evidence (support contact, reports or statistics) suggests a significant number of child users.
- **Conclusion:** not likely to be accessed by children. No children's risk assessment and **no age verification** are needed.
- **Reassess:** if the service changes (for example images, messaging, public profiles), if evidence of child use appears, or every year.

## 3. Illegal content risk assessment (direct submissions)

### The service as implemented

- **What users can do:**
  - organisers submit text listings through one form: title, description, place, dates, fees, facilities and an enquiry route;
  - traders read listings, and subscribers see the enquiry details.
- **What users cannot do:** no images or files, no comments, no messages between users, no public profiles.
- **Scale:** expected to be small, tens to hundreds of listings at first.

### Controls in place (implemented and tested)

| Control | Where |
|---|---|
| A person checks every listing before it is published, and can edit or decline it | `/ops/submissions` |
| Email verification before review | form flow |
| Cloudflare Turnstile, a form-timing check, a hidden honeypot field, keyed rate limits | submission form |
| Contact details in public text are flagged, and approval is blocked until edited out or accepted | review page |
| Likely duplicates of existing listings are held for the administrator | review page |
| Organisers must confirm availability every 60 days, or the listing is paused and then closed | scheduled job |
| Traders are told FindPitches takes no pitch fees or deposits, and to check the organiser before paying | listing pages |
| Anyone can report a listing ("Report a problem", with "scam or fraud" and "unlawful or harmful" flagged urgent), or email `listings@` | listing pages |
| Reports are stored durably and shown on `/ops/inbox`; the administrator is emailed, retried until sent | `/ops/inbox` |
| Urgent takedown: organiser listings are withdrawn at once from the submission page; discovered listings are rejected in the catalogue (the command is on the case page) | admin pages |
| Complaints, including about our decisions, are recorded as cases with an audit history; we acknowledge them within 5 working days and aim to resolve them within 14 | `/ops/inbox` |
| The terms explain how users are protected, and how to report and complain | terms §10 and §15; submission terms §10 |

### Assessment by kind of illegal harm

| Harm | Likelihood | Impact | Risk | Reasoning |
|---|---|---|---|---|
| Fraud: fake pitches, advance-fee or deposit scams | Possible | Medium | **Low to medium** | The main realistic risk. It is reduced by human review, verification, availability checks, fraud warnings and urgent reports. Watch for requests to pay unknown accounts. |
| Hate, harassment or threats in listing text | Unlikely | Low | **Low** | Short commercial text, checked before publication |
| Child sexual abuse material, grooming | Negligible | Very high | **Negligible** | No images, no messaging, no contact between users on the service, no child users expected |
| Terrorism, extreme pornography, drugs, weapons, other priority offences | Negligible | High | **Negligible** | No relevant functionality; text checked before publication |
| Intellectual property infringement (not a priority offence) | Unlikely | Low | **Low** | Covered by the submission terms; removed on report |

The ratings rest on the functionality above. They are not supported by any incident data yet, because the service has not launched.

### Planned, not yet in place

None required. Optional: a short monthly look at report numbers, to spot patterns of fraud.

## 4. Accountable person, records and review

- **Accountable for online safety, reports and complaints:** Christopher Charles Tucker.
- **Records:** the cases on `/ops/inbox` (reports, complaints, actions and resolutions) are the log. Keep this signed record and the Regulation Checker result in `findpitches-private`.
- **Reassess before:**
  - adding images, file uploads, comments, messaging or public profiles;
  - a large increase in volume;
  - a pattern of fraud reports;
  - any change that lets users contact each other on the service.
- **Otherwise:** once a year.

**Signed:** ______________________ **Date:** ______________
