# CreaseCast

A local cricket scorebook and forecasting workbench for Tests, ODIs and T20Is. Record deliveries, correct the timeline, work through rain cuts and replay archived matches.

![CreaseCast rain ledger](docs/media/rain-ledger.png)

## Run locally

```sh
make bootstrap
make rules
make serve
```

Open [the local scorebook](http://127.0.0.1:8072). Node 24, Python 3.14, Make and Poppler are required. `make rules` acquires the pinned ICC references, authenticates the Standard Edition and prepares its local resource grid. The grid stays local. The browser can also import prepared grid JSON.

The portable web release includes the trained models, calibration report and three bundled replays. Run `make archive` before `make serve` in the checkout to browse all 10,088 pinned matches. To build those locally, use [reproducibility instructions](docs/REPRODUCIBILITY.md). Cricsheet and its contributors provide the historical match data under [ODC-BY 1.0](https://opendatacommons.org/licenses/by/1-0/).

## Verified example

Run `make dls-demo` to reproduce ICC example 4. Consecutive cuts produce targets of 218 and 209. At 154/6 after 30.2 overs, the stopped-game par is 159. The first batting side wins by five. [ICC methodology](https://images.icc-cricket.com/image/upload/prd/orlbya4cqyhqaceje3b2.pdf)

The research campaign covers 66 fits over 3.96 million source deliveries and three calendar windows. The original temporal candidate beat the frozen linear comparison across all three formats. A nonlinear state/form alternative did better in Tests and ODIs. [Measured results](docs/RESULTS.md)

## Project notes

- [Architecture and diagrams](docs/ARCHITECTURE.md)
- [Walkthroughs](docs/WALKTHROUGHS.md)
- [Experiment protocol](docs/EXPERIMENT_PLAN.md)
- [Build status](docs/BUILD_STATUS.md)

The preview implements standard men's and women's profiles from October 2026, that season's World Test Championship league and the 2026 men's T20 World Cup. [Supported playing conditions](docs/PLAYING_CONDITIONS.md) The research uses archived men's internationals and a proxy for the Test clock. Revised chase forecasts require reliable revision timing. Match officials' Professional Edition outputs can be entered with attribution.

### Audit match independence before learning

The corpus is split by match start date, not by the thousands of repeated
legal-prefix observations. After ingest, run
`python3 python/partition_integrity.py --corpus build/corpus` to inspect
per-partition match/window counts, shared identities, inconsistent start dates
and final labels, and the number of held-out windows affected by overlap.
Training runs this check before creating a campaign; the acceptance auditor
recomputes and compares its receipt. Exit 3 denotes a well-formed but
contaminated corpus; exit 2 denotes unreadable or malformed vectors.

A deterministic independent illustration with 36 synthetic matches and 24
windows per match assigned randomly to a 75/25 row split placed all 36 match
IDs in both partitions. A train-only match-label lookup achieved zero binary
Brier error on those leaked windows; a whole-match split gave zero overlapping
IDs and Brier 0.25 for an uninformed lookup fallback. These are synthetic
diagnostics of why the split unit matters, not Creasecast forecast results.
`make test-research` runs these group-integrity controls offline with NumPy.

The audit JSON also reports `log_loss_floor` for each selected candidate
and state-only baseline. It preserves the existing match-weighted log loss
with the protocol's 1e-12 numerical floor and separately shows the
number of realized probabilities below that floor and exactly zero,
plus the uncapped match-weighted loss when finite. Zero realized
probabilities make uncapped log loss undefined in the JSON report
(`null`, not a deceptively finite value).
