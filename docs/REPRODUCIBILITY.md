# Reproducibility

Use Node 24, Python 3.14, NumPy from `requirements.txt`, Poppler, Make and Graphviz. Install a Chromium executable for browser checks. On macOS the browser harness detects Google Chrome at its standard path. On Linux install Chromium with `npx playwright-core install chromium` or point `CHROME_BIN` at Chrome.

```sh
make bootstrap
python3 -m pip install -r requirements.txt
make doctor
make rules
make ingest
make train RUN_ID=cc-chronology-v3
make calibrate TRAIN_SOURCE="$(git rev-parse HEAD)"
python3 python/ball_model.py
make demo
make archive
make replay-audit
make browser
```

Original archive fingerprints live in [the source manifest](../references/sources.json). A changed upstream file stops acquisition and leaves its bytes for inspection. Use the exact acquisition bundle associated with the release when upstream archives have advanced. Keep Cricsheet notices with the original ZIPs. The tables are imported from ICC locally.

For the corrected v3 results, the training source is `2f72d2906f0455e0385ee2da03b7d8b5aa9f4233`. The original v2 release used `212863e386fa86f8a5c2e6cb43e400231eccebc6`. Later versions of the application can load those weights. A fresh fit has the current source identity and needs a new campaign name if a directory with an existing result is present.

Artifacts include corpus manifests, match totals, feature partitions, per-fit model JSON, compressed raw predictions, an optimizer snapshot and separate summary JSON. The prediction archive retains positions, labels and group IDs. Resume of an interrupted matrix uses the same source and skips completed fits. An interrupted individual fit starts over at its declared seed. Intermediate optimizer snapshots remain for audit.

The default `acceptance` profile checks a bounded diagnostic against an existing matrix. The full invocation runs ingestion and training again, then checks available paths and exits nonzero while full requirements remain open. Use separate IDs for separate runs. Keep command logs and rejected mutations.

```sh
make acceptance PROFILE=diagnostic RUN_ID=local-check TRAIN_SOURCE=<training-sha>
make verify EVIDENCE=build/evidence/local-check TRAIN_SOURCE=<training-sha>
```

## Evidence names

| File | Contents |
| --- | --- |
| SOURCE_INPUTS.json | Runtime commit and exact source file fingerprints |
| DATASETS.json | Source URLs and input fingerprints |
| ENVIRONMENT.json | Tool identities and thread caps |
| COMMANDS.jsonl | Invoked commands, exit codes, times and log paths |
| MATRIX.json | Experiment design and per-fit artifacts |
| AUDIT.json | Raw-derived summary and match-cluster uncertainty |
| MANIFEST.json | Evidence file digests |
| ACCEPTANCE.json | Scope, completed checks and pending gates |
| ARCHIVE_CATALOG.json | Match identities checked against every pinned Cricsheet member |
| ARCHIVE_REPLAY.json | Independent score and result totals compared with the native replay |
| LOAD_BENCH.json and LOAD_STRESS.json | Raw timing samples, memory and declared limits |

## Preview archives

The web archive runs on a local static server and contains the chosen deployment models plus three sourced replays. The research archive holds the diagnostic evidence, corpus partitions, original fit matrix and the supplementary transfer results. The Cricsheet snapshot archive retains the original input ZIPs and their embedded notices.

Extract the research and Cricsheet bundles into the exact runtime commit to reverify the diagnostic. Extract the web bundle into a separate local directory. Open it through a local HTTP server and import a prepared ICC grid from `make rules` if you want Standard Edition calculations.

## Replay load workload

`make bench` repeats a 374-event example prefix 30 times. `make stress` restores a deterministic four-innings Test with 2,509 events, including 2,400 legal balls and 100 wides. Each of its 60 restores checks 20 timeline positions. The measured duration includes reconstruction and position lookup. The stress limit is 1.5 seconds at p95 with peak RSS at most 512 MiB. These limits apply to the recorded runtime workload.
