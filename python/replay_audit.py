"""Independently tally the complete pinned catalog and compare real replay output."""

import argparse
import json
import subprocess
from collections import Counter
from contextlib import nullcontext
from pathlib import Path
from zipfile import ZipFile

from archive_catalog import CATALOG_PATH, MAX_MEMBER_BYTES, MEMBER, archive_row, validated_archives
from io_contract import BUILD, ROOT, digest, git_head, read_json, write_json


def source_totals(raw):
    teams = raw["info"]["teams"]
    summary = []
    for inn in raw["innings"]:
        attempts = [ball for over in inn.get("overs", []) for ball in over["deliveries"]]
        runs = sum(inn.get("penalty_runs", {}).values())
        for attempt in attempts:
            runs += attempt["runs"]["total"]
        wickets = sum(w["kind"] != "retired hurt" for attempt in attempts for w in attempt.get("wickets", []))
        void = sum(bool(attempt.get("extras", {}).get("wides") or attempt.get("extras", {}).get("noballs")) for attempt in attempts)
        summary.append([teams.index(inn["team"]), runs, wickets, len(attempts) - void, len(attempts)])
    outcome = raw["info"]["outcome"]
    winner = next((outcome[key] for key in ("winner", "eliminator", "bowl_out") if key in outcome), None)
    terminal = teams.index(winner) if winner in teams else {"draw":2, "tie":3, "no result":4}.get(outcome.get("result"))
    return summary, terminal


def run(catalog_path=CATALOG_PATH, compare_replay=True):
    catalog = read_json(catalog_path)
    sources = list(validated_archives())
    by_format = Counter(row["format"] for row in catalog["matches"])
    if sum(by_format.values()) == 0:
        raise ValueError("No real matches in the catalog")
    if catalog["archives"] != {fmt: sha for fmt, _, sha in sources}:
        raise ValueError("Catalog source fingerprints differ from the independently checked archives")
    adjudications = Counter()
    totals = Counter()
    skipped = Counter()
    process = subprocess.Popen(["node", "scripts/replay-audit.mjs"], cwd=ROOT, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                               text=True, encoding="utf-8") if compare_replay else nullcontext()
    with process as node:
        try:
            for fmt, archive, _ in sources:
                pending = {row["id"]: row for row in catalog["matches"] if row["format"] == fmt}
                with ZipFile(archive) as source:
                    for member in source.infolist():
                        filename = MEMBER.fullmatch(member.filename)
                        if filename is None:
                            continue
                        if member.file_size > MAX_MEMBER_BYTES:
                            skipped[f"{fmt}/oversized"] += 1
                            continue
                        identity = int(filename.group(1))
                        raw = json.loads(source.read(member))
                        row = archive_row(identity, fmt, raw)
                        if row is None:
                            skipped[f"{fmt}/outside replay contract"] += 1
                            continue
                        if pending.pop(identity, None) != row:
                            raise ValueError(f"Catalog omits or alters eligible source match {identity}")
                        innings, terminal = source_totals(raw)
                        adjudications.update(key for key in ("eliminator", "bowl_out") if key in raw["info"]["outcome"])
                        totals["matches"] += 1
                        for _, runs, wickets, legal, attempts in innings:
                            totals.update({"innings":1, "runs":runs, "wickets":wickets, "legal_balls":legal, "attempts":attempts})
                        if node:
                            payload = json.dumps({"envelope":{"id":identity,"cricsheet":raw},"innings":innings,"terminal":terminal}, separators=(",", ":"))
                            node.stdin.write(payload + "\n")
                if pending:
                    raise ValueError(f"Catalog contains {len(pending)} file identities absent from the {fmt} snapshot")
            if dict(skipped) != catalog["skipped"]:
                raise ValueError("Catalog exclusions differ from the pinned archives")
        finally:
            if node:
                node.stdin.close()
        expected = {**totals, "by_format":dict(by_format)}
        if node:
            observed = json.loads(node.stdout.read())
            if node.wait() != 0 or observed != expected:
                raise ValueError(f"Replay counters differ from the independent source audit: {observed} and {expected}")
    return {"source":git_head(), "archives":catalog["archives"], "catalog_sha256":digest(catalog_path),
            "skipped":catalog["skipped"], "adjudications":dict(adjudications), **expected}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=BUILD / "local/replay-audit.json")
    args = parser.parse_args()
    report = run()
    write_json(args.output, report)
    print(json.dumps(report))


if __name__ == "__main__":
    main()
