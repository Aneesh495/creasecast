SHELL := /bin/sh
PYTHON ?= python3
PORT ?= 8072
HOST ?= 127.0.0.1
CORPUS ?= build/corpus
CAMPAIGN ?= build/training/cc-chronology-v3
REPLAYS ?= build/replays
TRAIN_SOURCE ?= $(shell git rev-parse HEAD)
RUN_ID ?= local-matrix-v3
PROFILE ?= diagnostic
EVIDENCE ?=
THREADS = OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 VECLIB_MAXIMUM_THREADS=1

.PHONY: bootstrap doctor build test test-research rules data archive ingest train replay dls-demo calibrate replay-audit demo serve bench stress browser browser-rules docs acceptance verify release
bootstrap:
	npm ci --no-audit --no-fund

doctor:
	$(PYTHON) scripts/doctor.py

build:
	npm run build
	$(PYTHON) scripts/prepare.py --campaign "$(CAMPAIGN)" --replays "$(REPLAYS)"

rules:
	$(PYTHON) python/acquire.py rules
	$(PYTHON) python/import_standard.py .agent-local/methodology.pdf .agent-local/standard-sheet.pdf build/local/standard.json

test: build
	npm test

test-research:
	$(PYTHON) -m unittest discover -s tests -p test_partition_integrity.py

data:
	$(PYTHON) python/acquire.py archives

archive: data
	$(PYTHON) python/archive_catalog.py

ingest: data
	$(THREADS) $(PYTHON) python/ingest.py --out "$(CORPUS)"

train:
	$(THREADS) $(PYTHON) python/train.py --campaign "$(RUN_ID)"

calibrate:
	$(THREADS) $(PYTHON) python/audit.py "$(CAMPAIGN)" "$(CORPUS)" --source "$(TRAIN_SOURCE)"

dls-demo: rules build
	node tests/official-cases.mjs > build/local/official-cases.json
	$(PYTHON) python/rules_oracle.py build/local/official-cases.json
	node -e 'let r=require("./build/local/official-cases.json"); for(let x of r.walkthrough) console.log(x.runs+"/"+x.wickets, "target",x.target.win,"stopped par",x.stoppedPar?.par ?? "pending")'

replay-audit: archive build
	$(PYTHON) python/replay_audit.py

replay: build
	node scripts/replay.mjs "$(REPLAYS)"

demo: dls-demo replay

serve: build
	$(PYTHON) python/serve.py --port "$(PORT)" --host "$(HOST)"

browser: build
	node tests/browser.mjs

browser-rules: build
	node tests/browser.mjs --rules-only

bench: build
	node scripts/load.mjs bench

stress: build
	node scripts/load.mjs stress

docs:
	$(PYTHON) scripts/check_docs.py

acceptance:
	$(THREADS) $(PYTHON) python/acceptance.py run --profile "$(PROFILE)" --id "$(RUN_ID)" --campaign "$(CAMPAIGN)" --corpus "$(CORPUS)" --replays "$(REPLAYS)" --training-source "$(TRAIN_SOURCE)"

verify:
	$(THREADS) $(PYTHON) python/acceptance.py verify "$(EVIDENCE)" --training-source "$(TRAIN_SOURCE)"

release: test docs
	$(PYTHON) scripts/package_release.py
