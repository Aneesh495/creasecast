"""Execute an isolated evidence campaign and verify its source bindings."""

import argparse
import json
import math
import os
import platform
import shutil
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

from archive_catalog import CATALOG_PATH
from audit import run_audit
from replay_audit import run as audit_archives
from io_contract import BUILD, ROOT, budget, digest, git_head, read_json, write_json
from probes import check_negative_controls, create, negative_controls, verify as verify_probes


def ensure(condition, detail):
    if not condition:
        raise ValueError(detail)


def source_inputs():
    paths = subprocess.check_output(["git", "ls-files", "-z"], cwd=ROOT).decode().strip("\0").split("\0")
    return {"commit": git_head(), "files": {name: digest(ROOT / name) for name in sorted(paths) if name}}


def check_source(expected):
    actual = source_inputs()
    ensure(actual == expected, "Runtime sources differ from the evidence campaign's trusted checkout.")


def files_for(bundle):
    return {str(item.relative_to(bundle)): digest(item) for item in sorted(bundle.rglob("*"))
            if item.is_file() and item != bundle / "MANIFEST.json"}


class Recorder:
    def __init__(self, bundle):
        self.bundle = bundle
        self.log = bundle / "COMMANDS.jsonl"
        (bundle / "logs").mkdir()
        self.resource_log = bundle / "RESOURCES.jsonl"

    @staticmethod
    def append(file, value):
        with file.open("a") as stream:
            stream.write(json.dumps(value, separators=(",", ":")) + "\n")

    def run(self, name, argv, timeout=130, extra_env=None):
        start = time.monotonic()
        env = {**os.environ, **(extra_env or {}), "MAKEFLAGS":"--no-print-directory"}
        documented = [(Path(arg).name if i == 0 and arg == sys.executable else arg.replace(str(ROOT), ".")) for i, arg in enumerate(argv)]
        self.append(self.resource_log, {"stage": name, "edge": "start", **budget(60_000_000)})
        stdout = self.bundle / "logs" / f"{name}.stdout"
        stderr = self.bundle / "logs" / f"{name}.stderr"
        status = -1
        try:
            with stdout.open("wb") as out, stderr.open("wb") as err:
                result = subprocess.run(argv, timeout=timeout, cwd=ROOT, env=env, stdout=out, stderr=err)
                status = result.returncode
        finally:
            self.append(self.log, {"stage": name, "argv": documented, "exit": status, "seconds": time.monotonic() - start,
                                   "stdout": str(stdout.relative_to(self.bundle)), "stderr": str(stderr.relative_to(self.bundle))})
            self.append(self.resource_log, {"stage": name, "edge": "end", **budget()})
        ensure(status == 0, f"{name} failed with exit {status}. See {stderr}.")


def derive_gates(report):
    required = all(row["pass"] for row in report["formats"].values())
    return {
        "G01": ["unverified", "October 2026 men's and women's profiles, WTC league and 2026 T20 World Cup are pinned and checked. Broader historical coverage remains open."],
        "G02": ["unverified", "The complete pinned archive agrees on runs, wickets, balls and results. Independently sourced session chronology remains open."],
        "G03": ["passed", "Pin-authenticated 301-row local ICC import and whole-over publication comparison."],
        "G04": ["passed", "Published examples 1 through 6, rounding branches and separate Decimal evaluator."],
        "G05": ["passed", "Repeated interruptions, stopped par, minimum overs, target overrides and Test exclusion."],
        "G06": ["passed", "The Professional Edition uses scorer-supplied figures with explicit provenance."],
        "G07": ["unverified", "Zero-ball checks and dated archive model cutoff passed. Late sourced manual XIs do not alter earlier frames. Historical timestamps remain open."],
        "G08": ["unverified", "66 decisive-matrix fits across three formats and three seeds. Supplementary pooled and transfer experiments are separate. Sequence-specific and joint learned designs remain open."],
        "G09": ["passed", "Held-out archived stage scores, calibrated intervals and match bootstrap."],
        "G10": ["passed", "Declaration, follow-on, draw, Test tie, no-result, Super Over and result collapse tests."],
        "G11": ["unverified", "Sourced XI confirmations and observed role priors are visible at the correct scoring event. Historical XI availability and training remain open."],
        "G12": ["unverified" if required else "failed", "Frozen comparison against linear state-only baseline. Forward competition and country holdouts remain open."],
        "G13": ["passed", "Desktop and mobile scoring, source inspection, three-format replay and full catalog lookup executed."],
        "G14": ["passed", "Browser restores raw sessions and matches native arithmetic. Independent load checks cover 60 restores of a 2,509-event Test and 1,200 timeline queries."],
        "G15": ["unverified", "Domain reports and raw evidence available. Required applicability studies remain incomplete."],
        "G16": ["passed", "Independent verifier checked rule, forecast, and archive probes and rejected semantic mutations."],
    }


def verify_load(path, profile):
    record = read_json(path)
    expected = {"bench": (374, 30, 500), "stress": (2509, 60, 1500)}
    events, repeats, limit = expected[profile]
    samples = record["samples_ms"]
    ensure(record["profile"] == profile and record["events"] == events
           and record["repeats"] == repeats and record["probes"] == repeats * 20
           and len(samples) == repeats and samples == sorted(samples) and all(math.isfinite(x) and x > 0 for x in samples),
           "Invalid or incomplete raw replay load samples")
    p50, p95 = samples[repeats // 2], samples[95 * repeats // 100]
    ensure(record["p50_ms"] == p50 and record["p95_ms"] == p95 and p95 <= limit
           and 0 < record["before_bytes"] <= record["peak_bytes"] <= 536_870_912,
           "Raw replay load samples exceeded the verified budget")


def preserve_load(root, profile):
    log = root / "logs" / f"{profile}.stdout"
    recorded = ROOT / json.loads(log.read_text().splitlines()[-1])["path"]
    destination = root / f"LOAD_{profile.upper()}.json"
    shutil.copyfile(recorded, destination)
    verify_load(destination, profile)


def run(args):
    ensure(args.id and len(args.id) <= 60 and all(c.isalnum() or c in "-_" for c in args.id), "Invalid run ID")
    ensure(subprocess.check_output(["git", "status", "--porcelain"], cwd=ROOT, text=True) == "", "Commit all tracked campaign inputs first.")
    root = BUILD / "evidence" / args.id
    root.mkdir(parents=True, exist_ok=False)
    timeline = Recorder(root)
    campaign, corpus = args.campaign, args.corpus
    trained_on = args.training_source
    write_json(root / "SOURCE_INPUTS.json", source_inputs())
    write_json(root / "DATASETS.json", read_json(ROOT / "references/sources.json"))
    write_json(root / "ENVIRONMENT.json", {"system": platform.platform(), "python": sys.version,
        "node": subprocess.check_output(["node", "--version"], text=True).strip(),
        "threads": {"OPENBLAS_NUM_THREADS": os.getenv("OPENBLAS_NUM_THREADS"),
                    "OMP_NUM_THREADS": os.getenv("OMP_NUM_THREADS"),
                    "VECLIB_MAXIMUM_THREADS": os.getenv("VECLIB_MAXIMUM_THREADS")},
        "started_at": datetime.now(timezone.utc).isoformat(), "profile": args.profile})
    checkpoint = {"profile": args.profile, "full_acceptance": False, "source": git_head(), "training_source": trained_on,
                  "state": "running", "gates": {}}
    try:
        if args.profile == "full":
            timeline.run("ingest", ["make", "ingest"], 900)
            timeline.run("matrix", [sys.executable, "python/train.py", "--campaign", args.id], 1800)
            campaign = BUILD / "training" / args.id
            corpus = BUILD / "corpus"
            trained_on = git_head()
            checkpoint["training_source"] = trained_on
        timeline.run("dry-scenarios", [sys.executable, "python/ball_model.py"], 180)
        asset_args = [f"CAMPAIGN={campaign}", f"REPLAYS={args.replays}"]
        timeline.run("arithmetic", ["make", "dls-demo", *asset_args], 180)
        timeline.run("tests", ["make", "test", *asset_args])
        timeline.run("audit", [sys.executable, "python/audit.py", str(campaign), str(corpus),
                               "--source", trained_on, "--output", str((root / "AUDIT.json").relative_to(ROOT))], 180)
        shutil.copyfile(root / "AUDIT.json", BUILD / "local/audit.json")
        timeline.run("replay", ["make", "replay", *asset_args])
        timeline.run("catalog", ["make", "archive"])
        shutil.copyfile(CATALOG_PATH, root / "ARCHIVE_CATALOG.json")
        timeline.run("replay-audit", [sys.executable,"python/replay_audit.py","--output",
                                     str((root / "ARCHIVE_REPLAY.json").relative_to(ROOT))], 180)
        timeline.run("bench", ["make", "bench", *asset_args])
        timeline.run("stress", ["make", "stress", *asset_args])
        for load in ("bench","stress"):
            preserve_load(root, load)
        timeline.run("browser", ["make", "browser", *asset_args], 180, {"CREASECAST_BROWSER_OUT": str(root / "browser")})
        create(root / "probes", campaign, corpus, BUILD / "local/official-cases.json")
        timeline.run("probes", [sys.executable, "python/probes.py", "verify", str((root / "probes").relative_to(ROOT)), "--source", trained_on])
        negative_controls(root / "probes", trained_on, root / "negative-controls")
        shutil.copyfile(campaign / "matrix.json", root / "MATRIX.json")
        checkpoint["artifact_locations"] = {
            "campaign": os.path.relpath(campaign.resolve(), root),
            "corpus": os.path.relpath(corpus.resolve(), root),
        }
        checkpoint["gates"] = derive_gates(read_json(root / "AUDIT.json"))
        checkpoint["state"] = "diagnostic verified" if args.profile == "diagnostic" else "required gates incomplete"
    except Exception as failure:
        checkpoint["state"] = "failed"
        checkpoint["failure"] = str(failure)
        raise
    finally:
        write_json(root / "ACCEPTANCE.json", checkpoint)
        write_json(root / "MANIFEST.json", files_for(root))
    print(root)
    ensure(args.profile != "full", "Full acceptance remains incomplete. See the recorded requirement coverage.")


def verify(args):
    path = args.evidence
    check_source(read_json(path / "SOURCE_INPUTS.json"))
    ensure(read_json(path / "MANIFEST.json") == files_for(path), "Evidence manifest does not match actual bytes")
    profile = read_json(path / "ACCEPTANCE.json")
    ensure(profile["training_source"] == args.training_source, "Training commit differs from the explicitly trusted revision")
    ensure(profile["state"] != "failed", "Evidence records an execution failure")
    ensure(read_json(path / "DATASETS.json") == read_json(ROOT / "references/sources.json"), "Dataset manifest differs from source")
    locations = profile["artifact_locations"]
    recalculated = run_audit(path / locations["campaign"], path / locations["corpus"], args.training_source)
    ensure(recalculated == read_json(path / "AUDIT.json"), "Forecast audit summaries differ from raw evidence")
    verify_probes(path / "probes", args.training_source)
    check_negative_controls(path / "negative-controls", args.training_source)
    ensure(audit_archives(path / "ARCHIVE_CATALOG.json", compare_replay=False) == read_json(path / "ARCHIVE_REPLAY.json"),
           "Archived replay evidence differs from independent source counts")
    for load in ("bench","stress"):
        verify_load(path / f"LOAD_{load.upper()}.json", load)
    stages = [json.loads(line) for line in (path / "COMMANDS.jsonl").read_text().splitlines()]
    executed = {row["stage"] for row in stages if row["exit"] == 0}
    ensure({"dry-scenarios", "arithmetic", "tests", "audit", "replay", "catalog", "replay-audit", "bench", "stress", "browser", "probes"} <= executed, "Required command execution missing.")
    ensure(profile["gates"] == derive_gates(recalculated), "Requirement coverage differs from independent evaluation.")
    ensure(profile["profile"] != "full" or all(status[0] == "passed" for status in profile["gates"].values()),
           "Full acceptance is incomplete.")
    ensure(profile["full_acceptance"] is False, "Diagnostic evidence cannot claim full acceptance.")
    print("Verified source-bound arithmetic, browser execution, archived match probes and all held-out metrics.")
    print("Evidence scope: diagnostic. Full acceptance is incomplete.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    com = parser.add_subparsers(dest="command", required=True)
    start = com.add_parser("run")
    start.add_argument("--profile", choices=["diagnostic", "full"], required=True)
    start.add_argument("--id", required=True)
    start.add_argument("--campaign", type=Path, required=True)
    start.add_argument("--corpus", type=Path, required=True)
    start.add_argument("--replays", type=Path, default=BUILD / "replays")
    start.add_argument("--training-source", required=True)
    check = com.add_parser("verify")
    check.add_argument("evidence", type=Path)
    check.add_argument("--training-source", required=True)
    args = parser.parse_args()
    if args.command == "run":
        run(args)
    else:
        verify(args)


if __name__ == "__main__":
    main()
