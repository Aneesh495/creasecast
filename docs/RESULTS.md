# Findings

## Interruption arithmetic

The local import contains 301 six-ball rows for up to 50 overs. Every whole-over row matches across the two ICC downloads. For example 4, 13.2 percentage points are deducted first, then 3.6, then 19.4 when play ends. Team 2 had 63.8% of nominal full-innings resources at cessation. The first-innings 250 yields a floor of 159, a stopped loss of five at 154.

Example 5's printed subtraction shows “100 – 8.1 = 93.1%”. The table and preceding line give 6.9 percentage points. The published R1 of 93.1% follows from 100 minus 6.9. Example 6 uses that same R1. No numerical substitutions were made for the official table. [ICC methodology and examples](https://images.icc-cricket.com/image/upload/prd/orlbya4cqyhqaceje3b2.pdf)

## Archived performance

Campaign `cc-chronology-v2` evaluated 66 fits. The cohort contains 3,960,334 recorded delivery attempts, including wides and no-balls. Eligible test groups include chronological holdouts starting in 2024. Brier is the match-weighted sum of the squared errors across outcome channels. Coverage is the fraction of eligible observed score totals within the fitted central 80% band.

| Format | Held-out matches | Model Brier | Linear state Brier | Nonlinear state/form Brier | Score-band coverage |
| --- | ---: | ---: | ---: | ---: | ---: |
| Test | 120 | 0.41819 | 0.56807 | 0.40042 | 78.67% |
| ODI | 317 | 0.41937 | 0.51338 | 0.41742 | 80.47% |
| T20I | 1,691 | 0.37027 | 0.44205 | 0.37302 | 77.95% |

The seed-19 temporal fit passed the frozen comparison against linear state features across all formats. The nonlinear state/form fit did better in Tests and ODIs. T20I's improvement against that alternative is smaller than the declared practical threshold. The current evidence does not establish general accuracy gains from player priors.

The Test model receives played balls as its time proxy. Weather, delayed scoring, pitch condition, true remaining sessions and actual toss-time XIs are absent. The validation bands describe archived outcomes under the documented cohort. The absence of forecasts on revised chases reflects missing revision timestamps. [Data schema](https://cricsheet.org/format/json/)
