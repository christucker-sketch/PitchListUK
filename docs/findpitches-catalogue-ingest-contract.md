# FindPitches catalogue: ingest contract for discovery pipelines

This is the whole interface between a discovery pipeline and the catalogue. The Pi producer uses it today. Any later pipeline (Mycelium is the first candidate) uses the same one. A pipeline never sees the catalogue's tables, and the catalogue never sees a pipeline's internals.

## Delivering

`POST /imports` on the catalogue Worker, with `Authorization: Bearer <that pipeline's token>` and a JSON body:

```json
{ "records": [ { ...record... }, ... ] }
```

- At most 100 records and 4 MB per request. The Pi runner sends 25.
- Each pipeline has its own token. The catalogue takes the pipeline's name from the token, not from the payload, so one pipeline cannot write under another's name.
- Pipelines are listed in one place: `PIPELINES` in `platform/findpitches-catalogue/worker.mjs`. Today that is `producer` (`CATALOGUE_INGEST_TOKEN`) and `mycelium` (`CATALOGUE_MYCELIUM_TOKEN`). A pipeline whose secret is not set gets 401. Adding a pipeline is one line and one secret.
- `GET /rechecks` and `POST /rechecks/ack` exist so the Pi runner works unchanged. They always answer "nothing to recheck": the catalogue schedules its own source checks.

## The record

The format is the producer's existing export record (`findpitches-discovery-export-v1`, described in `producer/fp-discovery-lab/integration_export/README.md`). The catalogue reads these fields and ignores the rest:

| Field | Needed | Meaning |
|---|---|---|
| `opportunity_id` | Yes | The pipeline's own stable id for this opportunity. Keep it the same for as long as it is the same opportunity |
| `country_code` | Yes | GB, US, CA, AU, NZ, IE, FR, SG or HK |
| `event_name` | Yes | Title, at least 3 characters |
| `source_url` or `application_url` | One of them | Public http(s) page a trader can use. A social or discussion page alone is refused |
| `application_state` | Yes | `OPEN_NOW`, `ROLLING`, `ENQUIRY_AVAILABLE` or `UPCOMING_NOT_OPEN` can be shown. Anything else is stored and not shown |
| `last_checked` | Yes | When the pipeline last saw the source working (ISO time). Without it the listing is not shown until the catalogue's own check has seen the page working |
| `event_start`, `event_end`, `application_deadline` | No | `YYYY-MM-DD`. No dates means a standing route |
| `recurring` | No | `true` for a recurring market |
| `organiser`, `location`, `venue`, `locality`, `region`, `region_code` | No | |
| `opportunity_type`, `event_types`, `vendor_categories` | No | Used for the site's type and "sells" filters |
| `application_routes[].url` | No | Used when `application_url` is empty |
| `channel`, `export_readiness`, `lifecycle_event` | No | Channel `retired` or `held`, readiness `RETIRED` or `NOT_READY`, or event `WITHDRAWN` or `CLOSED` withdraw the listing |
| `discovery_source`, `discovery_source_detail`, `discovery_strategy` | No | Which part of the pipeline found it. Stored for reporting |

## What the catalogue promises

- **Idempotent.** Sending the same record again changes nothing. Send whole exports as often as you like.
- **Updates in place.** A record is matched by pipeline name and `opportunity_id` first, then by page and date. A changed URL, date, deadline or state updates the same listing and keeps its public id.
- **No growth from repeats.** A repeat writes nothing. A newer `last_checked` moves the listing's freshness stamp at most about once a day.
- **Retries are safe.** A request either stores all its records or can be sent again.
- **Nothing is dropped without trace.** Every record ends as a listing (shown, or not shown with a reason) or on the refusal list with a reason. The receipt says which.
- **One listing per page.** If two pipelines report the same page, there is one listing. The first pipeline keeps the credit; either can refresh it. A pipeline's own withdrawn duplicate cannot close a listing that another of its records keeps open.
- **Provenance.** Each listing keeps the pipeline name, the pipeline's id, the lane and when it was first seen.

## The receipt

```json
{ "accepted": 25, "rejected": 0, "inserted": 3, "duplicates": 22, "record_ids": [], "errors": [],
  "new_listings": 2, "changed_listings": 1, "not_listed": { "unsupported_country": 1 } }
```

- `accepted`: records the catalogue has taken custody of, including any in `not_listed`.
- `rejected`: input that was not a record at all.
- `inserted`: new plus changed listings. `duplicates`: everything else.
- `not_listed`: records placed on the refusal list, by reason (`unsupported_country`, `missing_title`, `missing_route`, `discussion_site_is_not_a_route`, `record_error`). If a refused record replaces a version that was listed, that listing is withdrawn.

## Seeing what happened

- `GET /status` (operator token): listings by country and reason, new listings per day by pipeline, lane and country for the last 14 days, and the refusal list by reason.
- `GET /health` (public): when the snapshot was last built and when each pipeline last delivered and last delivered something new. Times only.

## What a new pipeline must not do

- Run on, or share state with, the Pi producer's services.
- Read or write the catalogue database directly.
- Reuse another pipeline's token or id space.
