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

## Transfer and conditional scenarios

A supplementary campaign used the same chronology but omitted all team, player and venue priors. It fit three pooled seeds, three leave-one-format-out models and one neural and linear pair per country holdout. The fixed holdout countries were Australia, England and India. Training and calibration excluded every match involving any of the three. The match-weighted Brier deltas ranged from -0.13911 for Tests (69 test matches) to -0.02622 for T20Is (161 matches). The T20I confidence interval crossed zero. The raw pooled and format-transfer comparisons are shipped in the research bundle. These exploratory results do not change the deployment checkpoint or the main comparison threshold.

The dry chase comparison uses measured joint legality, scoring and wicket frequencies from 936,214 ODI and 255,059 T20I attempts. It samples fresh events within the selected allocation, updates balls and wickets, and stops at the target, at all out, or when no legal balls remain. The simulation is scenario-conditional. The calibrated outcome model continues to withhold estimates for rain timings outside its training support.

## Archived result correction and replay audit

Version 3 maps an explicitly awarded Super Over or bowl-out winner to the overall win class. The pinned dataset contains 56 eliminator results and two bowl-outs. The complete replay audit independently checked 10,088 matches, 21,717 innings and 4,843,592 delivery attempts. The audit compares runs, legal balls, wickets and terminal outcomes with the published source bytes. It can reproduce totals and the original order of recorded deliveries. Inferred Test-session boundaries are outside that evidence.

The corrected 66-fit campaign uses the same evaluation dates and model choices as v2. Tests still have the same outcome labels. The temporal model still trails the nonlinear state/form alternative in Tests and ODIs.

| Format | Model Brier | Linear state Brier | Nonlinear state/form Brier | Score-band coverage |
| --- | ---: | ---: | ---: | ---: |
| Test | 0.41819 | 0.56807 | 0.40042 | 78.67% |
| ODI | 0.41000 | 0.50365 | 0.40848 | 80.56% |
| T20I | 0.36164 | 0.42926 | 0.36466 | 77.99% |
