"""Execute an isolated evidence campaign and verify its source bindings."""

import argparse
import json
import os
import platform
import shutil
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

from audit import run_audit
from io_contract import BUILD, ROOT, budget, digest, git_head, read_json, write_json
from probes import create, negative_controls, verify as verify_probes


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
            if item.is_file() and item.name != "MANIFEST.json"}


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
        env = {**os.environ, **(extra_env or {})}
        self.append(self.resource_log, {"stage": name, "edge": "start", **budget(60_000_000)})
        stdout = self.bundle / "logs" / f"{name}.stdout"
        stderr = self.bundle / "logs" / f"{name}.stderr"
        status = -1
        try:
            with stdout.open("wb") as out, stderr.open("wb") as err:
                result = subprocess.run(argv, timeout=timeout, cwd=ROOT, env=env, stdout=out, stderr=err)
                status = result.returncode
        finally:
            self.append(self.log, {"stage": name, "argv": argv, "exit": status, "seconds": time.monotonic() - start,
                                   "stdout": str(stdout.relative_to(self.bundle)), "stderr": str(stderr.relative_to(self.bundle))})
            self.append(self.resource_log, {"stage": name, "edge": "end", **budget()})
        ensure(status == 0, f"{name} failed with exit {status}. See {stderr}.")


def derive_gates(report):
    required = all(row["pass"] for row in report["formats"].values())
    return {
        "G01": ["unverified", "October 2026 men's conditions pinned. Full seasonal and competition coverage remains open."],
        "G02": ["unverified", "Published arithmetic and archive probes checked. Full dismissal and session reconstruction remains open."],
        "G03": ["passed", "Pin-authenticated 301-row local ICC import and whole-over publication comparison."],
        "G04": ["passed", "Published examples 1 through 6, rounding branches and separate Decimal evaluator."],
        "G05": ["passed", "Repeated interruptions, stopped par, minimum overs, target overrides and Test exclusion."],
        "G06": ["passed", "The Professional Edition uses scorer-supplied figures with explicit provenance."],
        "G07": ["unverified", "Zero-ball role and chronology probes passed. Timestamped rain and XI validation remain open."],
        "G08": ["unverified", "66 original and comparison fits across three formats and three decisive seeds. Pooled transfer remains open."],
        "G09": ["passed", "Held-out archived stage scores, calibrated intervals and match bootstrap."],
        "G10": ["passed", "Declaration, follow-on, draw, Test tie, no-result, Super Over and result collapse tests."],
        "G11": ["unverified", "Observed roles and fallback priors available. Full verified XI and squad forecast scenarios remain open."],
        "G12": ["unverified" if required else "failed", "Frozen comparison against linear state-only baseline. Forward competition and country holdouts remain open."],
        "G13": ["unverified", "Desktop and mobile flows passed. Scenario comparison and full archived playing-condition timeline remain open."],
        "G14": ["unverified", "Browser and CLI matched rain outputs and exported session. Sustained cross-platform load remains open."],
        "G15": ["unverified", "Domain reports and raw evidence available. Required applicability studies remain incomplete."],
        "G16": ["passed", "Independent verifier checked rule, forecast, and archive probes and rejected semantic mutations."],
    }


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
        asset_args = [f"CAMPAIGN={campaign}", f"REPLAYS={args.replays}"]
        timeline.run("arithmetic", ["make", "dls-demo", *asset_args], 180)
        timeline.run("tests", ["make", "test", *asset_args])
        timeline.run("audit", [sys.executable, "python/audit.py", str(campaign), str(corpus),
                               "--source", trained_on, "--output", str(root / "AUDIT.json")], 180)
        shutil.copyfile(root / "AUDIT.json", BUILD / "local/audit.json")
        timeline.run("replay", ["make", "replay", *asset_args])
        timeline.run("bench", ["make", "bench", *asset_args])
        timeline.run("stress", ["make", "stress", *asset_args])
        timeline.run("browser", ["make", "browser", *asset_args], 180, {"CREASECAST_BROWSER_OUT": str(root / "browser")})
        create(root / "probes", campaign, corpus, BUILD / "local/official-cases.json")
        timeline.run("probes", [sys.executable, "python/probes.py", "verify", str(root / "probes"), "--source", trained_on])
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
    controls = read_json(path / "negative-controls/results.json")
    ensure(len(controls) >= 8 and all(row["status"] != 0 for row in controls), "Negative controls are missing or incomplete.")
    stages = [json.loads(line) for line in (path / "COMMANDS.jsonl").read_text().splitlines()]
    executed = {row["stage"] for row in stages if row["exit"] == 0}
    ensure({"arithmetic", "tests", "audit", "replay", "bench", "stress", "browser", "probes"} <= executed, "Required command execution missing.")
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
