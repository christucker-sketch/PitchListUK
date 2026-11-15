# Mycelium (experiment 1)

A small discovery pipeline that follows links between sites, remembers what it has seen, and measures how much of what it finds is new. It is independent of the Pi producer: it has its own database and writes nothing the producer reads. It imports the producer's fetcher, HTML parser, URL helpers and event classifier rather than copying them.

This is an experiment, not a service. Nothing runs on a schedule and nothing is deployed.

## What it does

1. Starts from seed pages.
2. Fetches a page politely (robots.txt obeyed, one request per site every 2 seconds, size caps).
3. Decides whether the page is a **standing trader route** (`myc/routes.py`) or a dated event the producer's classifier accepts.
4. Follows links:
   - inside the site, only links that look like a trader route, or a Markets, Licensing or Business section;
   - to other sites, only links about markets, events or trading, and only from a seed or a page that was itself relevant.
5. Records every site-to-site link as an edge with its relation (`trader_route`, `topical`, `mentions`, `redirects_to`).
6. Marks each site as known or not, using a baseline of what existing pipelines already list.

Everything is in one SQLite file, so a run can be stopped at any point and continued.

## Commands

Run from this directory with `MYC_DB` set to the experiment's own database file.

```bash
python -m myc baseline --urls known-urls.txt --source existing-pipelines
python -m myc seed --file seeds/uk-experiment-1.txt
python -m myc run --max-requests 300 --max-hops 2 --site-budget 20
python -m myc status
python -m myc report --out report.json
python -m myc export --out mycelium-export.jsonl --new-only
```

The export is in the catalogue's record format (`docs/findpitches-catalogue-ingest-contract.md`). To see what a catalogue would do with it, without any network:

```bash
node operations/findpitches-catalogue/local-ingest-check.mjs --pipeline mycelium --file mycelium-export.jsonl
```

## Seeds

- `seeds/uk-experiment-1.txt`: five UK sites of different kinds, for the link-following experiment.
- `seeds/uk-councils.txt`: 328 UK local authority home pages, for the council route hunt.

## Limits of this version

- UK only: a page must be on a UK domain or carry a UK postcode.
- The standing-route rules are deliberately narrow and have been checked by hand on a sample, not audited at scale.
- It does not re-check what it found. The catalogue's own source checks do that once a record is delivered.
- No scheduling, alerting or deployment.

## Tests

```bash
python -m pytest -q pipelines/mycelium/tests     # from the repository root; offline
```
