"""Source-anchored spot checks for forecast inference and archived chronology."""

import argparse
import hashlib
import json
import math
import shutil
import subprocess
import sys
from pathlib import Path
from zipfile import ZipFile

from audit import FORMATS, load_raw
from io_contract import LOCAL, ROOT, digest, read_json, write_json
from rules_oracle import verify_rules

ARCHIVES = {"Test": "tests", "ODI": "odis", "T20I": "t20s"}


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def scalar_inference(parameters, vector, runs):
    first, layer_bias, final, bias = parameters["weights"]
    normalized = [max(-7.0, min(7.0, (float(x) - p) / q)) for x, p, q in zip(vector, parameters["center"], parameters["scale"], strict=True)]
    units = [max(0.0, math.fsum([start] + [value * row[index] for value, row in zip(normalized, first, strict=True)]))
             for index, start in enumerate(layer_bias)]
    output = [math.fsum([start] + [value * row[index] for value, row in zip(units, final, strict=True)])
              for index, start in enumerate(bias)]
    peak = max(output[:5])
    masses = [math.exp((value - peak) / float(parameters["temperature"])) for value in output[:5]]
    probability = [entry / math.fsum(masses) for entry in masses]
    return probability, [max(runs, round(runs + 100 * output[5] + offset)) for offset in parameters["bands"]]


def match_truth(source):
    innings = [record for record in source["innings"] if not record.get("super_over", False)]
    truth = []
    for inning in innings:
        penalties = inning.get("penalty_runs", {})
        all_balls = [delivery for over in inning.get("overs", []) for delivery in over["deliveries"]]
        totals = [delivery["runs"]["batter"] + delivery["runs"]["extras"] for delivery in all_balls]
        extras = [delivery.get("extras", {}) for delivery in all_balls]
        legal = sum(1 for info in extras if "wides" not in info and "noballs" not in info)
        wickets = sum(wicket["kind"] != "retired hurt" for delivery in all_balls for wicket in delivery.get("wickets", []))
        truth.append([source["info"]["teams"].index(inning["team"]),
                      sum(totals) + penalties.get("pre", 0) + penalties.get("post", 0), wickets, legal, len(all_balls)])
    return truth


def choose_indexes(raw, identity):
    order = sorted(range(len(raw["group"])),
                   key=lambda index: hashlib.sha256(f"cc-probe-v1/{identity}/{int(raw['group'][index])}/{index}".encode()).digest())
    zero = [i for i in order if raw["ball"][i] == 0][:2]
    nonzero = [i for i in order if raw["ball"][i] != 0][:4]
    return zero + nonzero


def create(out, campaign, corpus, rule_file):
    out.mkdir(parents=True, exist_ok=False)
    shutil.copyfile(rule_file, out / "rules.json")
    match_info = {record[0]: record for record in read_json(corpus / "matches.json")}
    transcripts, points = {}, {}
    for format in FORMATS:
        run = campaign / f"{format}-temporal-19"
        raw = load_raw(run / "raw.npz")
        model = read_json(run / "model.json")
        shutil.copyfile(run / "model.json", out / f"model-{format}.json")
        selections = []
        transcripts[format] = {}
        with ZipFile(LOCAL / f"{ARCHIVES[format]}.zip") as archive:
            for i in choose_indexes(raw, model["identity"]):
                key = str(raw["group"][i])
                full = match_info[key][6]
                selections.append({"x": raw["x"][i].tolist(), "q": raw["q"][i].tolist(), "p":raw["p"][i].tolist(),
                                   "ball": int(raw["ball"][i]), "inning":int(raw["innings"][i]), "runs": int(raw["runs"][i]),
                                   "score": int(raw["score"][i]), "group":key, "expected_outcome": int(raw["y"][i])})
                if key not in transcripts[format]:
                    name = f"{key}.json"
                    payload = archive.read(name)
                    (out / name).write_bytes(payload)
                    transcripts[format][key] = {"scorecard": full, "sha256": hashlib.sha256(payload).hexdigest()}
        points[format] = selections
    write_json(out / "forecasts.json", {"training_source": model["source"]["source"], "points": points, "matches": transcripts})
    remanifest(out)


def remanifest(path):
    write_json(path / "MANIFEST.json", {item.name: digest(item) for item in sorted(path.iterdir()) if item.name != "MANIFEST.json" and item.is_file()})


def verify(path, trusted_source):
    checksum = read_json(path / "MANIFEST.json")
    require(checksum and all(Path(raw).name == raw and (path / raw).is_file() and digest(path / raw) == identity
                            for raw, identity in checksum.items()), "Missing file or invalid ordinary SHA-256")
    verify_rules(read_json(path / "rules.json"))
    report = read_json(path / "forecasts.json")
    require(report["training_source"] == trusted_source, "Untrusted training source")
    for format in FORMATS:
        archive_name = ARCHIVES[format]
        expected = read_json(ROOT / "references/sources.json")["archives"][archive_name]
        archive_file = LOCAL / f"{archive_name}.zip"
        require(digest(archive_file) == expected["sha256"], "Untrusted historical input bytes")
        with ZipFile(archive_file) as archive:
            for key, files in report["matches"][format].items():
                found = digest(path / f"{key}.json")
                original = hashlib.sha256(archive.read(f"{key}.json")).hexdigest()
                require(found == files["sha256"] == original, "Wrong match source")
                source = read_json(path / f"{key}.json")
                require(match_truth(source) == files["scorecard"], "False final score or wickets")
        model = read_json(path / f"model-{format}.json")
        require(model["identity"] == f"{format}-temporal-19" and model["source"]["source"] == trusted_source,
                "Wrong model checkpoint")
        rows = report["points"][format]
        require(len(rows) == 6 and sum(p["ball"] == 0 for p in rows) == 2, "Forecast probe count altered")
        for point in rows:
            facts = report["matches"][format][point["group"]]["scorecard"][point["inning"] - 1]
            require(point["score"] == facts[1] and point["ball"] < facts[3], "False final score or terminal row")
            if point["ball"] == 0:
                require(point["x"][18] == point["x"][15] == point["x"][16] == 0,
                        "Future lineup role leaked into zero-ball prefix")
            p, q = scalar_inference(model, point["x"], point["runs"])
            require(all(abs(a - b) < 1e-9 for a, b in zip(p, point["p"], strict=True)) and q == point["q"],
                    "Wrong model checkpoint or forecast replay")


def launch_probe(directory, source):
    argv = [sys.executable, "python/probes.py", "verify", str(directory.relative_to(ROOT)), "--source", source]
    result = subprocess.run(argv, cwd=ROOT, capture_output=True, text=True, timeout=40)
    return [Path(argv[0]).name, *argv[1:]], result


def check_negative_controls(directory, source):
    expected = {"swapped-target":"par or target", "invented-table":"lookup differs", "future-lineup":"Future lineup",
                "false-final":"False final score", "wrong-model":"Wrong model", "wrong-source":"Untrusted training",
                "missing":"ordinary SHA-256", "corrupt":"ordinary SHA-256"}
    entries = read_json(directory / "results.json")
    require(set(expected) == {row["name"] for row in entries}, "Negative controls are missing or incomplete")
    for row in entries:
        _, result = launch_probe((directory / row["name"]).resolve(), source)
        require(result.returncode == row["status"] != 0 and expected[row["name"]] in result.stderr,
                f"Negative control no longer rejects: {row['name']}")


def negative_controls(path, trusted_source, output):
    output.mkdir(exist_ok=True)
    results = []
    modes = {
        "swapped-target": ("rules.json", lambda value: value["examples"][0].update(par=185, target=184), "par or target"),
        "invented-table": ("rules.json", lambda value: value["rows"].update({"17/8": 70}), "lookup differs"),
        "future-lineup": ("forecasts.json", lambda value: value["points"]["Test"][0]["x"].__setitem__(18, 1), "Future lineup"),
        "false-final": ("forecasts.json", lambda value: value["points"]["Test"][0].update(score=999), "False final score"),
        "wrong-model": ("model-ODI.json", lambda value: value["weights"][3].__setitem__(0, 0.06), "Wrong model"),
        "wrong-source": ("forecasts.json", lambda value: value.update(training_source="7" * 40), "Untrusted training"),
    }
    for name, (file, change, want) in modes.items():
        target = output / name
        shutil.copytree(path, target)
        artifact = read_json(target / file)
        change(artifact)
        write_json(target / file, artifact)
        remanifest(target)
        argv, result = launch_probe(target, trusted_source)
        require(result.returncode != 0 and want in result.stderr, f"Semantic negative control escaped: {name}")
        results.append({"name": name, "argv": argv, "status": result.returncode, "reason": result.stderr.strip().splitlines()[-1]})
    for name, action in [
        ("missing", lambda path: (path / "rules.json").unlink()),
        ("corrupt", lambda path: (path / "rules.json").write_bytes(b"{bad JSON")),
    ]:
        target = output / name
        shutil.copytree(path, target)
        action(target)
        argv, result = launch_probe(target, trusted_source)
        require(result.returncode != 0 and "ordinary SHA-256" in result.stderr, f"Missing/corrupt negative escaped: {name}")
        results.append({"name": name, "argv": argv, "status": result.returncode, "reason": result.stderr.strip().splitlines()[-1]})
    write_json(output / "results.json", results)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["verify"])
    parser.add_argument("directory", type=Path)
    parser.add_argument("--source", required=True)
    args = parser.parse_args()
    verify(args.directory, args.source)
    print("Arithmetic, archive observations, temporal inputs and model forward replay verified.")
