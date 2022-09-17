"""Compare pooling and missing-country transfer using frozen outcome labels."""

import argparse
import json
import sys
from pathlib import Path
from zipfile import ZipFile

import numpy as np

from audit import FORMATS, bootstrap, independent_metrics, load_raw
from io_contract import BUILD, LOCAL, ROOT, budget, digest, git_head, read_json, write_json
from model import Design, calibrate, fit, inference, predicted_bands, softmax

KEYS = {"Test": "tests", "ODI": "odis", "T20I": "t20s"}
STAGES = ("train", "calibration", "test")


def selected_matches(corpus, countries):
    first = read_json(ROOT / "references/sources.json")["archives"]
    match_rows = read_json(corpus / "matches.json")
    result = {}
    for fmt, name in KEYS.items():
        path = LOCAL / f"{name}.zip"
        if digest(path) != first[name]["sha256"]:
            raise ValueError("Untrusted archive snapshot")
        groups = [item[0] for item in match_rows if item[1] == fmt]
        country_keys = []
        with ZipFile(path) as archive:
            for group in groups:
                with archive.open(f"{group}.json") as member:
                    teams = json.load(member)["info"]["teams"]
                if any(team in countries for team in teams):
                    country_keys.append(int(group))
        result[fmt] = country_keys
    return result


def join(parts):
    return {key: np.concatenate([part[key] for part in parts]) for key in parts[0]}


def subsets(original, groups, keep):
    selector = np.isin(original["group"], groups)
    return {key: value[selector if keep else ~selector] for key, value in original.items()}


def tagged(part, fmt):
    domain = np.zeros((len(part["x"]), len(FORMATS)), dtype=np.float64)
    domain[:, FORMATS.index(fmt)] = 1
    return {**part, "x": np.column_stack((part["x"][:, :14], domain))}


def model_eval(train, calibrate_on, evaluate, architecture, seed, epochs):
    choice = Design(architecture, "temporal" if architecture != "linear" else "linear",
                    tuple(range(train["x"].shape[1])), seed, 32 if architecture != "linear" else 0)
    state = fit(train["x"], train["y"], (train["score"] - train["runs"]) / 100, train["score_mask"], train["group"],
                choice, epochs, 256)
    cal_values = inference(calibrate_on["x"], state)
    temperature = calibrate(cal_values[:, :5], calibrate_on["y"], calibrate_on["group"])
    active = calibrate_on["score_mask"].astype(bool)
    errors = calibrate_on["score"] - calibrate_on["runs"] - cal_values[:,5] * 100
    bands = np.quantile(errors[active], [0.1,0.5,0.9])
    details = {}
    for label, data in evaluate.items():
        values = inference(data["x"], state)
        raw = {**data, "p": softmax(values[:, :5] / temperature),
               "q": predicted_bands(values[:,5], data["runs"], bands)}
        summary, brier = independent_metrics(raw)
        details[label] = (summary, brier, raw)
    center, scale, weights, diagnostics = state
    return details, {"center":center.tolist(), "scale":scale.tolist(),
                    "weights":[value.tolist() for value in weights], "temperature":temperature,
                    "bands":bands.tolist(), "optimizer":diagnostics}


def persist(root, name, output):
    result, model = output
    path = root / name
    path.mkdir()
    write_json(path / "model.json", model)
    for label, (metrics, _, raw) in result.items():
        np.savez_compressed(path / f"{label}.npz", **raw)
        write_json(path / f"{label}-metrics.json", metrics)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--id", default="pooled-holdouts-v1")
    args = parser.parse_args()
    if not args.id or len(args.id) > 80 or not all(c.isalnum() or c in "-_" for c in args.id):
        raise ValueError("Invalid transfer run ID")
    root = BUILD / "transfer" / args.id
    root.mkdir(parents=True)
    budget(90_000_000)
    corpus = BUILD / "corpus"
    protocol = read_json(ROOT / "references/transfer.json")
    groups = selected_matches(corpus, protocol["held_out_countries"])
    matrix = {fmt: {stage:tagged(load_raw(corpus / f"{fmt}-{stage}.npz"), fmt) for stage in STAGES} for fmt in FORMATS}
    all_train = join([part["train"] for part in matrix.values()])
    all_cal = join([part["calibration"] for part in matrix.values()])
    all_test = {fmt: part["test"] for fmt, part in matrix.items()}
    report = {"source":git_head(), "corpus_sha256":digest(corpus / "manifest.json"),
              "protocol":protocol, "pooled":{}, "countries":{}, "format_transfer":{}}
    write_json(root / "INPUTS.json", report)
    for seed in protocol["seeds"]:
        data = persist(root, f"pooled-{seed}", model_eval(all_train, all_cal, all_test, "pooled", seed, protocol["epochs"]))
        report["pooled"][str(seed)] = {fmt: result[0] for fmt, result in data.items()}
    for fmt in FORMATS:
        pieces = matrix[fmt]
        clean_train = subsets(pieces["train"], groups[fmt], False)
        clean_cal = subsets(pieces["calibration"], groups[fmt], False)
        held = subsets(pieces["test"], groups[fmt], True)
        for data in [clean_train, clean_cal]:
            if set(data["group"]) & set(groups[fmt]):
                raise ValueError("Country holdout leaked across windows")
        baseline, ref, _ = persist(root, f"{fmt}-country-linear", model_eval(
            clean_train, clean_cal, {fmt: held}, "linear", 19, protocol["epochs"]))[fmt]
        learned, exact, _ = persist(root, f"{fmt}-country-neural", model_eval(
            clean_train, clean_cal, {fmt: held}, "country-transfer", 19, protocol["epochs"]))[fmt]
        delta, lo, hi = bootstrap(exact, ref, protocol["bootstrap"])
        report["countries"][fmt] = {"candidate":learned, "baseline":baseline, "paired_brier":[delta,lo,hi],
                                    "training_groups":len(np.unique(clean_train["group"])), "heldout_groups":len(np.unique(held["group"]))}
        others = [part for kind, part in matrix.items() if kind != fmt]
        data = persist(root, f"{fmt}-format-transfer", model_eval(join([p["train"] for p in others]),
            join([p["calibration"] for p in others]), {fmt:pieces["test"]}, "format-transfer",19,protocol["epochs"]))
        report["format_transfer"][fmt] = data[fmt][0]
        print(f"{fmt}: country holdout {len(exact)} matches, paired Brier {delta:+.5f} [{lo:+.5f}, {hi:+.5f}]", flush=True)
    write_json(root / "SUMMARY.json", report)
    print(root)
    return 0


if __name__ == "__main__":
    sys.exit(main())
