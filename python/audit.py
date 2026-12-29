"""Independently recalculate held-out metrics and paired bootstrap estimates."""

import argparse
import math
from collections import defaultdict
from pathlib import Path

import numpy as np

from io_contract import BUILD, ROOT, digest, read_json, write_json
from partition_integrity import audit_corpus

FORMATS = ("Test", "ODI", "T20I")


def load_raw(path):
    with np.load(path, allow_pickle=False) as handle:
        return dict(handle)


def check(ok, message):
    if not ok:
        raise ValueError(message)


def close(value, expected, name, tolerance=1e-9):
    check(math.isfinite(value) and abs(value - expected) <= tolerance, f"{name} mismatch")


def independent_metrics(raw):
    by_match = defaultdict(lambda: [0.0, 0.0, 0])
    scores = []
    for i, (probs, y, match) in enumerate(zip(raw["p"], raw["y"], raw["group"], strict=True)):
        check(len(probs) == 5 and np.isfinite(probs).all() and 0 <= min(probs) <= max(probs) <= 1, "Invalid forecast probabilities")
        close(float(sum(probs)), 1.0, "probability mass")
        check(y in range(5), "Unknown actual outcome")
        group = by_match[int(match)]
        group[0] += sum((float(p) - (k == y)) ** 2 for k, p in enumerate(probs))
        group[1] -= math.log(max(1e-12, float(probs[y])))
        group[2] += 1
        bands = raw["q"][i]
        check(len(bands) == 3 and bands[0] <= bands[1] <= bands[2] and bands[0] >= raw["runs"][i], "Invalid score band")
        if raw["score_mask"][i]:
            score = int(raw["score"][i])
            check(raw["runs"][i] <= score, "Final score precedes a greater prefix score")
            width = int(bands[2] - bands[0])
            scores.append((bands[0] <= score <= bands[2], width,
                           width + 10 * max(0, int(bands[0]) - score, score - int(bands[2])), abs(int(bands[1]) - score)))
    check(by_match and scores, "No eligible evaluation rows")
    n = len(by_match)
    brier = {match: b / count for match, (b, _, count) in by_match.items()}
    summary = {
        "observations": len(raw["y"]), "matches": n,
        "brier": sum(brier.values()) / n,
        "log_loss": sum(log / count for _, log, count in by_match.values()) / n,
        "coverage80": sum(int(point[0]) for point in scores) / len(scores),
        "mean_interval80_width": sum(point[1] for point in scores) / len(scores),
        "interval80_score": sum(point[2] for point in scores) / len(scores),
        "median_mae": sum(point[3] for point in scores) / len(scores),
    }
    return summary, brier


def log_floor_diagnostic(raw):
    """Expose flooring separately from the protocol's original clipped loss."""
    by_match = defaultdict(list)
    floored = zeros = 0
    for p, y, match in zip(raw["p"], raw["y"], raw["group"], strict=True):
        check(len(p) == 5 and np.isfinite(p).all() and 0 <= min(p) <= max(p) <= 1,
              "Invalid forecast probabilities")
        close(float(sum(p)),1.0,"probability mass")
        check(y in range(5),"Unknown actual outcome")
        value = float(p[y])
        floored += int(value < 1e-12)
        zeros += int(value == 0)
        by_match[int(match)].append(value)
    check(by_match,"No eligible evaluation rows")
    clipped = math.fsum(math.fsum(-math.log(max(1e-12,p)) for p in group)/len(group)
                        for group in by_match.values())/len(by_match)
    uncapped = None if zeros else math.fsum(
        math.fsum(-math.log(p) for p in group)/len(group) for group in by_match.values())/len(by_match)
    return {"floor":1e-12,"floored_observations":floored,"zero_probability_observations":zeros,
            "observations":sum(map(len,by_match.values())), "clipped_match_log_loss":clipped,
            "unclipped_match_log_loss":uncapped}


def stage_calibration(raw):
    """Observation-weighted classwise binned ECE, pooled and by innings stage.

    The gap measures cancellation across stages within identical score bins.
    Small stages are noisy: counts are evidence, not confidence intervals.
    Missing stages are omitted rather than presented as calibrated.
    """
    p, y, stage = (np.asarray(raw[k]) for k in ("p", "y", "stage"))
    check(p.ndim == 2 and p.shape[1] == 5 and y.shape == stage.shape == (len(p),)
          and len(p) > 0, "Invalid calibration rows")
    check(np.isfinite(p).all() and ((p >= 0) & (p <= 1)).all()
          and np.allclose(p.sum(axis=1), 1, rtol=0, atol=1e-9)
          and np.isin(y, range(5)).all() and np.isin(stage, range(3)).all(),
          "Invalid calibration values")
    # Form bin indices and residuals in binary64, so a stored float32
    # probability just below a bin edge cannot round into the next bin.
    p = p.astype(np.float64, copy=False)
    out = []
    for label in range(5):
        bucket = np.minimum(9, (10 * p[:, label]).astype(int))
        residual = (y == label) - p[:, label]
        def error(mask):
            return float(np.abs(np.bincount(bucket[mask], weights=residual[mask],
                                           minlength=10)).sum())
        pooled = error(np.ones(len(p), dtype=bool)) / len(p)
        entries = []
        total = 0.0
        for value in np.unique(stage):
            selected = stage == value
            count = int(selected.sum())
            magnitude = error(selected)
            entries.append({"stage": int(value), "count": count, "ece": magnitude / count})
            total += magnitude
        stratified = total / len(p)
        out.append({"label": label, "pooled_ece": pooled, "stage_weighted_ece": stratified,
                    "cancellation_gap": max(0.0, stratified - pooled), "stages": entries})
    return out



def match_rank_discrimination(raw):
    """Compare observation-weighted and equal-match-weighted one-v-rest AUC.

    Each match contributes total weight one across its legal prefixes.
    Repeating every row from one match leaves its class pair weights unchanged;
    this is a descriptive ranking diagnostic, not an independence or CI claim.
    """
    p, y, group = (np.asarray(raw[k]) for k in ("p", "y", "group"))
    check(p.ndim == 2 and p.shape[1] == 5 and y.shape == group.shape == (len(p),)
          and len(p) > 0 and group.dtype.kind in "iu", "Invalid ranking rows")
    check(np.isfinite(p).all() and ((p >= 0) & (p <= 1)).all()
          and np.allclose(p.sum(axis=1), 1, rtol=0, atol=1e-9)
          and np.isin(y, range(5)).all(), "Invalid ranking values")
    matches, inverse, counts = np.unique(group, return_inverse=True, return_counts=True)
    low = np.full(len(matches), 5, dtype=int)
    high = np.full(len(matches), -1, dtype=int)
    np.minimum.at(low, inverse, y.astype(int))
    np.maximum.at(high, inverse, y.astype(int))
    check(np.array_equal(low, high), "Ranking match outcomes differ within a match")
    weights = 1.0 / counts[inverse]

    def auc(scores, positive, row_weights):
        if not positive.any() or positive.all():
            return None
        neg = scores[~positive]
        order = np.argsort(neg, kind="stable")
        neg = neg[order]
        prefix = np.r_[0., np.cumsum(row_weights[~positive][order])]
        pos = scores[positive]
        left = np.searchsorted(neg, pos, side="left")
        right = np.searchsorted(neg, pos, side="right")
        wins = np.sum(row_weights[positive] * (prefix[left] + prefix[right]) / 2)
        value = float(wins / (row_weights[positive].sum() * prefix[-1]))
        check(-1e-9 <= value <= 1+1e-9, "Invalid weighted rank mass")
        return min(1., max(0., value))

    classes = []
    for label in range(5):
        positive = y == label
        classes.append(dict(label=label, positive_observations=int(positive.sum()),
                            negative_observations=int((~positive).sum()),
                            positive_matches=int((low == label).sum()),
                            negative_matches=int((low != label).sum()),
                            observation_auc=auc(p[:, label], positive, np.ones(len(p))),
                            match_weighted_auc=auc(p[:, label], positive, weights)))
    return dict(observations=len(p), matches=len(matches), classes=classes)


def calibration_resolution(raw):
    """Classwise nested-grid ECE using observations or equally weighted matches.

    A finer grid reveals within-bin cancellation but amplifies sample noise.
    No confidence interval or population calibration guarantee is implied.
    """
    p, y, group = (np.asarray(raw[k]) for k in ("p", "y", "group"))
    check(p.ndim == 2 and p.shape[1] == 5 and y.shape == group.shape == (len(p),)
          and len(p) > 0 and group.dtype.kind in "iu", "Invalid calibration rows")
    check(np.isfinite(p).all() and ((p >= 0) & (p <= 1)).all()
          and np.allclose(p.sum(axis=1), 1, rtol=0, atol=1e-9)
          and np.isin(y, range(5)).all(), "Invalid calibration values")
    # Derive every nested grid from the represented probability in binary64.
    # Multiplying float32 scores before widening can merge adjacent bins.
    p = p.astype(np.float64, copy=False)
    matches, inverse, counts = np.unique(group, return_inverse=True, return_counts=True)
    weights = 1.0 / (len(matches) * counts[inverse])
    classes = []
    for label in range(5):
        finest = np.minimum(39, (40 * p[:, label]).astype(int))
        residual = (y == label) - p[:, label]
        levels = []
        for bins in (5, 10, 20, 40):
            bucket = finest // (40 // bins)
            support = np.bincount(bucket, minlength=bins)
            absolute = np.abs(np.bincount(bucket, weights=residual, minlength=bins)).sum()
            weighted = np.abs(np.bincount(bucket, weights=residual * weights,
                                         minlength=bins)).sum()
            occupied = support[support > 0]
            levels.append({"bins": bins, "occupied_bins": int(len(occupied)),
                           "minimum_occupied_support": int(occupied.min()),
                           "observation_ece": float(absolute / len(p)),
                           "match_weighted_ece": float(weighted)})
        classes.append({"label": label, "levels": levels})
    return {"observations": len(p), "matches": len(matches), "classes": classes}


def prior_sensitivity(candidate, baseline, outcomes, groups):
    """Hypothetical class mix under the original match-balanced row weights.

    Within-class candidate-minus-baseline loss and the relative mix of the
    other observed classes are held fixed. This is not a label-shift
    estimator, confidence interval, or alternative acceptance gate.
    """
    a, b, y, g = map(np.asarray, (candidate, baseline, outcomes, groups))
    check(y.ndim == 1 and y.size and g.shape == y.shape and y.dtype.kind in "iu"
          and np.all((0 <= y) & (y < 5)) and a.shape == b.shape == (len(y), 5),
          "Invalid prior sensitivity shape or outcome")
    for p in (a, b):
        check(np.isfinite(p).all() and np.all((0 <= p) & (p <= 1))
              and np.allclose(p.sum(axis=1), 1, atol=1e-9, rtol=0), "Invalid prior sensitivity probabilities")
    _, inverse, counts = np.unique(g, return_inverse=True, return_counts=True)
    w = 1 / counts[inverse]
    w /= w.sum()
    truth = np.eye(5)[y]
    delta = np.column_stack((((a-truth)**2-(b-truth)**2).sum(axis=1),
                             -np.log(np.maximum(a[np.arange(len(y)), y], 1e-12))
                             +np.log(np.maximum(b[np.arange(len(y)), y], 1e-12))))
    observed = (delta*w[:, None]).sum(axis=0)
    classes = []
    for label in range(5):
        select = y == label
        prior = float(w[select].sum())
        scenarios = []
        if select.any() and (~select).any():
            own = (delta[select]*w[select, None]).sum(axis=0)/prior
            rest = (delta[~select]*w[~select, None]).sum(axis=0)/float(w[~select].sum())
            for rate in (.1, .5, .9):
                change = rate*own + (1-rate)*rest
                scenarios.append(dict(prevalence=rate, brier_delta=float(change[0]),
                                      log_loss_delta=float(change[1])))
        classes.append(dict(label=label, support=int(select.sum()), observed_weight=prior,
                            scenarios=scenarios))
    return dict(matches=len(counts), observed_brier_delta=float(observed[0]),
                observed_log_loss_delta=float(observed[1]), classes=classes)


def bootstrap(candidate, baseline, count):
    check(set(candidate) == set(baseline), "Paired evaluation group identities changed")
    delta = np.array([candidate[key] - baseline[key] for key in sorted(candidate)])
    chooser = np.random.default_rng(1163)
    # Preserve the exact seeded sequence and per-replicate reduction order.
    # Small match cohorts benefit from amortizing NumPy call overhead; large
    # cohorts retain the scalar path to avoid excessive temporary allocations.
    if 0 < len(delta) <= 1024 and count >= 2:
        estimates = np.empty(count)
        block = min(256, 262144 // len(delta))
        for start in range(0, count, block):
            rows = min(count - start, block)
            indices = chooser.integers(0, len(delta), (rows, len(delta)))
            estimates[start:start + rows] = delta[indices].mean(axis=1)
    else:
        estimates = np.array([delta[chooser.integers(0, len(delta), len(delta))].mean() for _ in range(count)])
    return float(delta.mean()), float(np.percentile(estimates, 2.5)), float(np.percentile(estimates, 97.5))


def paired_match_influence(candidate, baseline, margin):
    """Stress the fixed paired mean Brier delta by deleting one match.

    The result is descriptive sensitivity, not an independent confidence
    interval, nor a replacement for the protocol's paired bootstrap gate.
    The practical-margin field describes the point estimate only.
    """
    check(bool(candidate) and set(candidate) == set(baseline),
          "Paired evaluation group identities changed")
    check(math.isfinite(margin) and margin >= 0, "Invalid practical margin")
    keys = sorted(candidate)
    check(all(math.isfinite(v) and 0 <= v <= 2
              for source in (candidate, baseline) for v in source.values()),
          "Invalid per-match Brier score")
    deltas = [float(candidate[key] - baseline[key]) for key in keys]
    total = math.fsum(deltas)
    observed = total / len(keys)
    rows = []
    if len(keys) > 1:
        for key, delta in zip(keys, deltas, strict=True):
            value = math.fsum((total, -delta)) / (len(keys) - 1)
            rows.append({"match": int(key), "delta": value,
                         "meets_practical_margin": value <= -margin})
    return {
        "observed_delta": observed, "practical_margin": margin,
        "without_match": rows,
        "min_delta": min((row["delta"] for row in rows), default=None),
        "max_delta": max((row["delta"] for row in rows), default=None),
        "direction_changes": (any((row["delta"] > 0) != (observed > 0)
                                  or (row["delta"] < 0) != (observed < 0)
                                  for row in rows) if rows else None),
        "all_deletions_meet_margin": (all(row["meets_practical_margin"]
                                          for row in rows) if rows else None),
    }


def run_audit(campaign, corpus, expected_source):
    declared = read_json(campaign / "matrix.json")
    identity = declared["inputs"]
    protocol = read_json(ROOT / "references/protocol.json")
    check(identity["source"] == expected_source and not identity["diagnostic"], "Training source does not match trusted revision")
    check(identity["corpus_sha256"] == digest(corpus / "manifest.json"), "Corpus manifest mismatch")
    partition_receipt = audit_corpus(corpus, protocol)
    check(partition_receipt["passed"], "Match partition integrity failed during audit")
    check(identity.get("partition_integrity") == partition_receipt, "Training partition evidence mismatch")
    check(declared["completed"] >= 60 and sum(map(len, declared["runs"].values())) == declared["completed"], "Required matrix is incomplete")
    independently = {}
    aggregate = {}
    for fmt in FORMATS:
        partition_path = corpus / f"{fmt}-test.npz"
        check(declared["corpus"]["partition_sha256"][partition_path.name] == digest(partition_path), "Held-out partition changed")
        truth = load_raw(partition_path)
        match_records = {}
        calibration = None
        stratified_calibration = None
        score_grid_calibration = None
        rank_by_run = {}
        log_floor_by_run = {}
        prior_inputs = {}
        fmt_runs = declared["runs"][fmt]
        for run_id, entry in fmt_runs.items():
            run = campaign / run_id
            check(digest(run / "raw.npz") == entry["raw_sha256"], f"Prediction digest mismatch: {run_id}")
            check(digest(run / "model.json") == entry["model_sha256"], f"Model digest mismatch: {run_id}")
            artifact = read_json(run / "model.json")
            check(artifact["source"] == identity and artifact["identity"] == run_id and artifact["format"] == fmt, "Mismatched model identity")
            raw = load_raw(run / "raw.npz")
            for field in ("y", "group", "score", "score_mask", "stage", "ball", "innings", "runs", "x"):
                check(np.array_equal(truth[field], raw[field]), f"Held-out truth field changed: {field}")
            np.testing.assert_allclose(raw["x"][raw["ball"] == 0, 18], 0, rtol=0, atol=0,
                                       err_msg="A zero-ball prefix contains future batter or bowler identities")
            summary, groups = independent_metrics(raw)
            for key, value in summary.items():
                close(float(value), entry["summary"][key], f"{fmt}/{run_id}/{key}")
            match_records[run_id] = (summary, groups)
            log_floor_by_run[run_id] = log_floor_diagnostic(raw)
            if run_id in (f"{fmt}-temporal-19", f"{fmt}-state-only-19"):
                prior_inputs[run_id] = (raw["p"], raw["y"], raw["group"])
                rank_by_run[run_id] = match_rank_discrimination(raw)
            if run_id == f"{fmt}-temporal-19":
                stratified_calibration = stage_calibration(raw)
                score_grid_calibration = calibration_resolution(raw)
                calibration = []
                for j in range(5):
                    rows = []
                    for bin_number in range(10):
                        selected = (np.minimum(9, (raw["p"][:, j] * 10).astype(int)) == bin_number)
                        count = int(np.sum(selected))
                        if count:
                            rows.append({"bin":bin_number, "count":count,
                                         "mean_probability":float(sum(raw["p"][selected, j]) / count),
                                         "actual_rate":float(sum(raw["y"][selected] == j) / count)})
                    calibration.append(rows)

        strong_id = f"{fmt}-state-only-19"
        exact_id = f"{fmt}-temporal-19"
        candidate, candidate_groups = match_records[exact_id]
        baseline, baseline_groups = match_records[strong_id]
        delta, lower, upper = bootstrap(candidate_groups, baseline_groups, protocol["bootstrap"])
        cp, cy, cg = prior_inputs[exact_id]
        bp, by, bg = prior_inputs[strong_id]
        check(np.array_equal(cy, by) and np.array_equal(cg, bg), "Prior sensitivity truth differs")
        prior_report = prior_sensitivity(cp, bp, cy, cg)
        close(prior_report["observed_brier_delta"], delta, "prior sensitivity Brier delta")
        aggregate[fmt] = {
            "candidate": candidate, "baseline": baseline, "improvement": delta, "lower": lower, "upper": upper,
            "pass": delta <= -protocol["practical_improvement"] and upper < 0,
            "seed_brier": {str(seed): match_records[f"{fmt}-temporal-{seed}"][0]["brier"] for seed in protocol["seeds"]},
            "reliability": calibration, "stage_calibration": stratified_calibration,
            "score_grid_calibration": score_grid_calibration, "prior_sensitivity": prior_report,
            "rank_discrimination": {"candidate": rank_by_run[exact_id], "baseline": rank_by_run[strong_id]},
            "paired_match_influence": paired_match_influence(
                candidate_groups, baseline_groups, protocol["practical_improvement"]),
            "log_loss_floor": {"candidate":log_floor_by_run[exact_id],"baseline":log_floor_by_run[strong_id]},
            "model": read_json(campaign / exact_id / "model.json")["identity"],
        }
        independently[fmt] = {run_id: summary for run_id, (summary, _) in match_records.items()}
    return {"campaign": campaign.name, "source": expected_source, "completed": declared["completed"],
            "formats": aggregate, "comparison": independently, "deliveries": declared["corpus"]["deliveries"]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("campaign", type=Path)
    parser.add_argument("corpus", type=Path)
    parser.add_argument("--source", required=True)
    parser.add_argument("--output", type=Path, default=BUILD / "local/audit.json")
    args = parser.parse_args()
    report = run_audit(args.campaign, args.corpus, args.source)
    write_json(args.output, report)
    for fmt, row in report["formats"].items():
        print(f"{fmt:4s} groups={row['candidate']['matches']:3d} brier={row['candidate']['brier']:.6f} "
              f"state={row['baseline']['brier']:.6f} delta={row['improvement']:+.6f} "
              f"95%=[{row['lower']:+.6f},{row['upper']:+.6f}] gate={'pass' if row['pass'] else 'fail'}")


if __name__ == "__main__":
    main()
