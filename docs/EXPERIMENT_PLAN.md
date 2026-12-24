# Chronological evaluation, version 1

The primary endpoint is the difference in match-weighted multiclass Brier score between the temporal model and the fitted state-only model. Lower is better. Each observed prefix has equal weight within its match and each match has equal weight within a format. Practical improvement requires a reduction of at least 0.005 and a negative upper 95% paired match-cluster bootstrap bound. Report seed variance and every candidate, including poorer fits. Use mean log loss and empirical interval coverage as secondary outcomes. This is a diagnostic comparison, with the same test window evaluated across configurations.

Freeze the raw archive identity and date cutoffs in `references/`. Split whole matches by first recorded match date. End dates play no role in a prefix. A history contribution becomes eligible ten days after the last recorded date. Matches on the same day never update each other. Evaluation starts in 2024. Temperature calibration and score residual bands use 2022 and 2023. Neither stage may learn from a later match. A minimum of 80 evaluation groups per format and 500,000 reconstructed eligible deliveries across formats is required for the corpus-size claims.

Include six-ball international men's Tests, ODIs and T20Is with observed first innings and usable outcomes. Exclude an adjusted chase from the training prefix if the revision timestamp is unavailable. Retain skipped causes and observed result categories. Archived participant lists do not establish the pre-toss or starting XI. Use player names observed in deliveries and frozen, shrunk historical priors. No actual remaining-session timestamps are present in these archives. A Test horizon derived from balls played is a proxy and cannot validate clock-aware probabilities.

Use fixed legal-ball strides instead of selecting percentages of eventual innings length. Record the zero-ball prefix and avoid observed terminal events. Compare rating, state-only regression, hierarchical phase hazard, generative score outcome and original temporal features, then pass explicit feature families into the sensitivity matrix. Use seed 19 as the declared deployment candidate. Seeds 71 and 127 assess stability. The full acceptance design still requires competition/country holdouts, a more complete Test horizon, and the independent verifier obligations.

Use a single local worker with BLAS bounded to one thread. Ingest ZIP members directly and save compressed numeric partitions, a raw eligibility ledger and a feature/prior manifest. Write each run and checkpoint atomically. The execution script samples disk use before growth and keeps per-model raw predictions bounded. A diagnostic uses separate evidence identity. See the protocol for exact resource and workload limits.

## Version 2 correction

The first campaign used the archive for non-official internationals after misreading the Cricsheet match-type enum. Its T20I stage stopped before training because the calibration partition was missing. The first campaign stays available locally with its stopped log and preceding formats' metrics. Version 2 uses the official T20 international download, whose source encodes these as `T20` alongside `team_type: international`. The dates, comparison, stopping rules and practical improvement threshold are unchanged. Version 2 also exports all role counts used in feature estimation so archive and browser agree even when a historical player has only one observed ball.

## Version 3 outcome correction

The replay catalog exposed a label mismatch. Cricsheet records some regulation ties with a separate `eliminator` or `bowl_out` winner. Version 3 uses the recorded overall winner for the result and both outcome and rating labels. True ties retain their original class. The source archives, time windows, candidate designs, seeds and practical threshold stay fixed. The original v2 release retains its full evidence. The v3 rerun corrects labels on the same evaluation window and supplies no new out-of-time accuracy claim.

### Held-out calibration resolution

The independent audit includes classwise calibration on nested 5, 10, 20
and 40-bin score grids for the temporal-19 comparison. Both observation
weighting and equal total weight per match are reported, with occupied
bin counts and minimum observed support. A synthetic pair of score groups
at 0.21 and 0.29 with rates 0.50 and 0.00 has ECE zero at ten bins and
0.29 at twenty. Refinement exposes cancellation but amplifies sample noise;
the reported diagnostics do not replace match-level uncertainty or the
frozen acceptance criteria.
