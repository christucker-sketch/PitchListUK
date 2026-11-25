# Technical debt: tests that already fail on production code

Recorded 25 November 2026 during direct-submissions phases 1 and 2. **Not fixed, as instructed.**

All of these fail identically on unchanged production code (`9fc47cd4`, run on this Windows PC on 25 November 2026). The direct-submissions work adds no failure: after every phase, the failing list was compared name by name against this baseline.

## Catalogue suite (`node --test tests/findpitches-catalogue/*.test.mjs`): 2

| Test | Observed | Likely cause |
|---|---|---|
| UK search serves a broad catalogue… | `UK total 285` (expects ≥ 300) | Fixture data ages. Dated listings lapse with today's date, so the count drifts below the threshold. |
| initial load through /import matches the local dry run… | `UK listings in snapshot: 285` | Same date drift. |

Intermittent: "a day of three-hourly re-deliveries … writes nothing but one freshness stamp" sometimes fails with `producer_delivery_cycle_failed / EPERM`. This is a Windows file lock on the delivery client's state files; the test passes when run alone.

## V3 suite (`node --test tests/findpitches-v3/*.test.mjs`): 8

| Test | Observed | Likely cause |
|---|---|---|
| existing verified domain configures mail without creating senders or sending messages | Assertion (expects 384) | Environment-specific: a file mode or path assumption on Windows (not investigated) |
| fresh LIVE setup creates only owned global configuration; replay performs zero additional writes | Assertion (expects 0) | Environment-specific (not investigated) |
| gated deploy config isolates LIVE schema… | `credential_file_permissions_must_be_0600` | POSIX file permissions are not available on Windows |
| native D1 commits the reviewed official proof… | `MODULE_NOT_FOUND` | Needs the workerd/Miniflare runtime, which is not installed |
| real workerd D1 executes all migrations… | `MODULE_NOT_FOUND` | Same |
| native D1 accepts the bounded central reservation SQL… | `MODULE_NOT_FOUND` | Same |
| source symlink is refused and the default release path remains opt-in | Missing expected exception | Symlink behaviour differs on Windows |
| replayed delivery preserves a current failed source receipt, its expiry and WATCH… | Expects `watch` | Probably date-dependent (not investigated) |

## Also noted

A fresh Windows checkout (`core.autocrlf=true`) gives CRLF copies of assets such as `crawler.html`. `customer-crawler-page.test.mjs` then fails, and the files' bytes differ from what production serves. Deploy only from an LF `git -c core.autocrlf=false archive` export, and run that test against an LF copy.

## Intermittent (seen 25 November 2026)

- `producer-runner.test.mjs` › "continuous delivery picks up changed exports, retries fresh acknowledgments, and never redelivers a completed unchanged file" failed once in a full parallel run (`expected 1, actual 0`). It then passed 3 times out of 3 on its own and in other full runs. It is timing-sensitive under load and does not involve the customer site or compliance code. Not fixed: unrelated to this work.
