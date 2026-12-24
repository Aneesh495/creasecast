"""Fit the frozen multi-format matrix and retain held-out rows."""

import argparse
import json
import os
import platform
import time
from collections import defaultdict
from dataclasses import asdict
from pathlib import Path

import numpy as np

from ingest import FEATURES, LIMITS
from io_contract import BUILD, ROOT, budget, digest, git_head, read_json, write_json
from model import calibrate, designs, fit, inference, match_weights, predicted_bands, prior_logits, softmax, transform
from partition_integrity import audit_corpus


def partition(corpus, key):
    with np.load(corpus / f"{key}.npz", allow_pickle=False) as value:
        return dict(value)


def metrics(p, y, groups, q, score, mask):
    residual = np.sum((p - np.eye(5)[y]) ** 2, axis=1)
    weights = match_weights(groups)
    coverage = (q[:, 0] <= score) & (score <= q[:, -1])
    interval = q[:, -1] - q[:, 0] + 10 * (np.maximum(0, q[:, 0] - score) + np.maximum(0, score - q[:, -1]))
    return {
        "observations": len(y), "matches": len(np.unique(groups)),
        "brier": float(np.average(residual, weights=weights)),
        "log_loss": float(np.average(-np.log(np.maximum(p[np.arange(len(y)), y], 1e-12)), weights=weights)),
        "coverage80": float(np.mean(coverage[mask])) if np.any(mask) else None,
        "mean_interval80_width": float(np.mean(q[mask, -1] - q[mask, 0])) if np.any(mask) else None,
        "interval80_score": float(np.mean(interval[mask])) if np.any(mask) else None,
        "median_mae": float(np.mean(np.abs(q[mask, 1] - score[mask]))) if np.any(mask) else None,
    }


def reliability(predictions, observed):
    return [
        [
            {"count": int(np.sum(mask)), "sum_probability": float(predictions[mask, label].sum()),
             "observed": int(np.sum(observed[mask] == label))}
            for bucket in range(10)
            for mask in [(np.minimum(9, np.floor(predictions[:, label] * 10)) == bucket)]
        ]
        for label in range(5)
    ]


def secure_run_name(name):
    if not name or len(name) > 80 or not all(c.isalnum() or c in "-_" for c in name):
        raise ValueError("Use up to 80 alphanumeric, underscore or hyphen characters for a run ID.")
    return name


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--campaign", default="local-matrix-v1")
    parser.add_argument("--resume", action="store_true")
    parser.add_argument("--diagnostic", action="store_true")
    args = parser.parse_args()
    campaign = BUILD / "training" / secure_run_name(args.campaign)
    if campaign.exists() and not args.resume:
        raise ValueError("Run already exists. Use a new ID or pass --resume.")
    protocol = read_json(ROOT / "references/protocol.json")
    corpus = BUILD / "corpus"
    manifest = read_json(corpus / "manifest.json")
    partition_receipt = audit_corpus(corpus, protocol)
    if not partition_receipt["passed"]:
        raise ValueError("Match partition integrity failed: " + json.dumps(partition_receipt, sort_keys=True))
    campaign.mkdir(parents=True, exist_ok=True)
    transitions = read_json(corpus / "transitions.json")
    prior = read_json(corpus / "priors.json")
    start = budget(600_000_000)
    identity = {
        "source": git_head(), "source_files": {path.name: digest(path) for path in sorted((ROOT / "python").glob("*.py"))},
        "partition_integrity": partition_receipt,
        "corpus_sha256": digest(corpus / "manifest.json"), "protocol_sha256": digest(ROOT / "references/protocol.json"),
        "diagnostic": args.diagnostic, "environment": {"python": platform.python_version(), "numpy": np.__version__, "system": platform.platform()},
    }
    identity_path = campaign / "inputs.json"
    if identity_path.exists() and read_json(identity_path) != identity:
        raise ValueError("Inputs changed. Use a new run ID.")
    write_json(identity_path, identity)
    report = defaultdict(dict)
    for fmt in LIMITS:
        splits = {split: partition(corpus, f"{fmt}-{split}") for split in ("train", "calibration", "test")}
        if args.diagnostic:
            for split in splits.values():
                for key, val in split.items():
                    split[key] = val[:2000]
        training, calibration, test = [splits[key] for key in ("train", "calibration", "test")]
        if len(np.unique(test["group"])) < protocol["minimum_test_groups"] and not args.diagnostic:
            raise ValueError(f"Format {fmt} does not have enough held-out match groups.")
        freq = np.bincount(training["y"], weights=match_weights(training["group"]), minlength=5) + 0.1
        freq /= freq.sum()
        allowed = list(designs(protocol["seeds"]))
        if args.diagnostic:
            allowed = [d for d in allowed if d.name in ("elo-prior", "state-only", "temporal") and d.seed in (0, 19)]
        for design in allowed:
            opened = time.monotonic()
            run_id = f"{fmt}-{design.name}-{design.seed}"
            run = campaign / run_id
            summary = run / "metrics.json"
            if summary.exists() and args.resume:
                report[fmt][run_id] = read_json(summary)
                continue
            run.mkdir(exist_ok=True)
            output = {}
            if design.architecture == "prior":
                raw_cal = prior_logits(calibration["x"], freq)
                raw_test = prior_logits(test["x"], freq)
                diagnostics = {"steps": 1, "frequency": freq.tolist()}
            else:
                count = np.array(transitions[fmt])
                train = transform(fmt, training["x"], design, count)

                def checkpoint(epoch, random_state, step, weights, momentum, variance):
                    state = {"epoch": epoch, "step": step, "rng": random_state, "weights": [w.tolist() for w in weights],
                             "momentum": [v.tolist() for v in momentum], "variance": [v.tolist() for v in variance]}
                    write_json(run / "optimizer.json", state)

                state = fit(train, training["y"], (training["score"] - training["runs"]) / 100,
                            training["score_mask"], training["group"], design,
                            3 if args.diagnostic else protocol["epochs"], protocol["batch_size"], checkpoint)
                raw_cal = inference(transform(fmt, calibration["x"], design, count), state)
                raw_test = inference(transform(fmt, test["x"], design, count), state)
                center, scale, weights, diagnostics = state
                output = {"center": center.tolist(), "scale": scale.tolist(), "weights": [weight.tolist() for weight in weights]}
            temperature = calibrate(raw_cal[:, :5], calibration["y"], calibration["group"])
            observed_score = calibration["score_mask"].astype(bool)
            residual = calibration["score"] - calibration["runs"] - raw_cal[:, 5] * 100
            bands = np.quantile(residual[observed_score], [0.1, 0.5, 0.9]).tolist()
            probabilities = softmax(raw_test[:, :5] / temperature)
            bounds = predicted_bands(raw_test[:, 5], test["runs"], bands)
            mask = test["score_mask"].astype(bool)

            values = metrics(probabilities, test["y"], test["group"], bounds, test["score"], mask)
            stages = {}
            for stage in range(3):
                x = test["stage"] == stage
                if np.any(x):
                    stages[str(stage)] = metrics(probabilities[x], test["y"][x], test["group"][x], bounds[x], test["score"][x], mask[x])
            artifact = {"schema": "creasecast-model/1", "format": fmt, "identity": run_id, "campaign": args.campaign,
                        "dates": {"trainingBefore": protocol["train_before"], "calibrationBefore": protocol["calibration_before"]},
                        "source": identity, "design": asdict(design), "temperature": temperature, "bands": bands,
                        "prior": prior[fmt] if design.name == "temporal" and design.seed == 19 else {},
                        "features": FEATURES, "diagnostics": diagnostics, **output}
            write_json(run / "model.json", artifact)
            pend = run / "raw.pending.npz"
            np.savez_compressed(pend, p=probabilities, q=bounds, y=test["y"], score=test["score"], group=test["group"],
                                stage=test["stage"], score_mask=test["score_mask"], x=test["x"], runs=test["runs"],
                                ball=test["ball"], innings=test["innings"], raw=raw_test)
            pend.replace(run / "raw.npz")
            record = {"summary": values, "stages": stages, "reliability": reliability(probabilities, test["y"]),
                      "diagnostics": diagnostics, "seconds": round(time.monotonic() - opened, 3), "design": asdict(design),
                      "model_sha256": digest(run / "model.json"), "raw_sha256": digest(run / "raw.npz")}
            write_json(summary, record)
            report[fmt][run_id] = record
            print(f"{run_id:32} brier={values['brier']:.6f} coverage={values['coverage80']:.4f} s={record['seconds']:.1f}", flush=True)
        budget(500_000_000)
    write_json(campaign / "matrix.json", {"inputs": identity, "corpus": manifest,
        "completed": sum(map(len, report.values())), "runs": dict(report), "storage_before": start, "storage_after": budget()})
    print(f"Completed {sum(map(len, report.values()))} fits and evaluations", flush=True)


if __name__ == "__main__":
    main()
