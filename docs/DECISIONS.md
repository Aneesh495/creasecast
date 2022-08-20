# Architecture decisions

## 1. One rules implementation across runtimes

A separate client scoreboard would permit display drift around wides, rain cuts and ties. The browser imports the exact compiled module used in Node. This keeps manual calculations local and makes the CLI and browser observable at the same event.

## 2. Legal balls stored as integers

Decimal over notation reuses a decimal separator for a base-six suffix. The internal unit is the legal delivery. The formatter is one-way presentation and the parser validates that one over cannot have a seventh legal ball.

## 3. Historical archive and manual evaluation have different adapters

Pushing every historical delivery through an October 2026 profile would turn missing chronology and rule changes into invented events. The archive adapter reconstructs recorded deliveries independently of manual restrictions. It marks unknown target timing instead of supplying the match's eventual revised target.

## 4. No redistribution of the Standard Edition PDF or grid

Bundling the resource sheet would simplify setup but would assume rights that have not been established. A local import authenticates both ICC publications and normalizes the full set of ball rows. Browser import authenticates the normalized grid again.

## 5. Tenths of a percentage point as the arithmetic unit

A floating-point ratio can land below an exact integer before flooring. An integer numerator and denominator preserve visible intermediate values. Scores and table entries have checked bounds so JavaScript's exact integer multiplication suffices.

## 6. A revision log with transactional suffix replay

Mutating displayed scores loses evidence and can leave the next innings invalid. The engine validates a replacement against all following events before committing. The price is suffix replay cost, measured on ordinary rule examples.

## 7. Separate revised target and stopped par

The finite overs allocation uses a target threshold. If play stops after the minimum, the active resource left is removed and the stopped par is recomputed. Both values can be valid in one terminal state and answer different questions.

## 8. Reserve professional decisions for an attributed observation

The current ICC calculator has a separate edition and no verified authorized interface in this build. A scorer can enter a published target or stopped-game par with a source. The record never calls the Standard Edition the Professional Edition.

## 9. Split calendar groups before fitting

Checkpoints from the same match have correlated outcomes. Ball-wise splitting would leak target, players and match flow. Training, calibration and evaluation split entire matches by first date and match bootstrap resamples whole groups.

## 10. Shrink sparse player and venue priors

Per-player estimates based on a handful of deliveries fluctuate widely. Player and venue rates shrink toward format means with role-specific prior weight. Missing participants use explicit fallback. The archive participant list provides no proof of who was known before the toss.

## 11. Separate held-out temperature and score intervals

In-sample calibration hides overconfidence. Fit the class temperature and score residual quantiles on a later window. Retain score-band coverage and width so wide intervals cannot pass on coverage alone.

## 12. Use raw probabilities as the verification surface

A summary number or a digest cannot establish valid empirical evaluation. Store complete held-out predictions and rebuild match-weighted metrics in a separate evaluator. Scalar forward passes check the designated model against frozen rows and the verifier rejects rehashed semantic mutations.
