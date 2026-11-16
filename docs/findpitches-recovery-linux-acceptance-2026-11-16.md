# Linux acceptance — 16 November 2026

**PASS, owner-reported evidence.** Chris personally ran the suites in WSL Ubuntu24.04 today and supplied these results directly. Codex has not repeated them or claimed independent observation of the Linux logs.

| Suite | Actual result reported by Chris |
|---|---|
|Catalogue, ten runs|420/420 passed|
|Discovery producer|197 passed,1 skipped|
|Pi delivery, three runs|24/24 passed|
|Pi supporting scripts|All passed|
|Mycelium|6 passed|
|V3 customer and pipeline|596/596 passed|

The initial failures were missing test dependencies and CRLF in two SQL migrations. Chris corrected both in the isolated Linux copy. The permanent script now installs both root and `operations/findpitches-v3` dependencies, verifies the pinned native-test modules resolve, normalizes SQL in the isolated copy and fails on setup errors. SQL checkout line endings are now covered by `.gitattributes`. Source files are not normalized or rewritten by running the script; only its guarded Linux copy is changed.

No WSL diagnostics or full Linux suite was repeated after Chris's correction. This acceptance closes the Linux launch gate; it is not a production deployment grant. The separately dated Stripe correction has its own63-test local regression evidence.
