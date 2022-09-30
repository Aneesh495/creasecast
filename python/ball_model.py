"""Estimate joint legal, run and wicket outcomes for dry limited-overs scenarios."""

import json
from pathlib import Path
from zipfile import ZipFile

from io_contract import BUILD, LOCAL, ROOT, budget, digest, git_head, read_json, write_json

FORMATS = {"ODI": "odis", "T20I": "t20s"}


def bucket_counts(archive, keys):
    table = [[[0 for _ in range(32)] for _ in range(3)] for _ in range(3)]
    matches = 0
    for key in keys:
        source = json.loads(archive.read(f"{key}.json"))
        if source["info"]["outcome"].get("method"):
            continue
        limit = 6 * source["info"]["overs"]
        matches += 1
        for innings in source["innings"]:
            if innings.get("super_over") or innings.get("target", {}).get("overs", limit / 6) != limit / 6:
                continue
            legal = wickets = 0
            for over in innings.get("overs", []):
                for ball in over["deliveries"]:
                    extra = ball.get("extras", {})
                    counted = not (extra.get("wides") or extra.get("noballs"))
                    lost = any(w["kind"] != "retired hurt" for w in ball.get("wickets", []))
                    runs = min(7, ball["runs"]["total"])
                    cell = (2 * counted + lost) * 8 + runs
                    table[min(2, 3 * legal // limit)][min(2, wickets // 4)][cell] += 1
                    legal += counted
                    wickets += lost
    return table, matches


def main():
    budget(10_000_000)
    corpus = BUILD / "corpus"
    matches = read_json(corpus / "matches.json")
    manifest = read_json(ROOT / "references/sources.json")["archives"]
    for fmt, name in FORMATS.items():
        path = LOCAL / f"{name}.zip"
        if digest(path) != manifest[name]["sha256"]:
            raise ValueError(f"Unexpected archive identity for {fmt}")
        keys = [row[0] for row in matches if row[1] == fmt and row[-1] == "train" and not row[5]]
        with ZipFile(path) as archive:
            buckets, observed = bucket_counts(archive, keys)
        counts = [sum(phase[depth][code] for phase in buckets for depth in range(3)) for code in range(32)]
        total = sum(counts)
        if observed < 100 or total < 50_000:
            raise ValueError("Insufficient dry-chase training observations")
        support = [c / total for c in counts]
        strength = 180
        distributions = []
        for phase in buckets:
            values = []
            for cell in phase:
                n = sum(cell)
                mass = [(x + strength * prior) / (n + strength) for x, prior in zip(cell, support, strict=True)]
                values.append(mass)
            distributions.append(values)
        artifact = {"schema":"creasecast-ball-scenarios/1", "format":fmt, "source":git_head(), "archive":manifest[name]["sha256"],
                    "corpus":digest(corpus / "manifest.json"), "fits":observed, "attempts":total, "table":distributions}
        write_json(BUILD / "local" / f"balls-{fmt}.json", artifact)
        print(f"{fmt}: {observed} training matches and {total} recorded attempts")


if __name__ == "__main__":
    main()
