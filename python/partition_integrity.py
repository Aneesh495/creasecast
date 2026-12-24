"""Audit independent match units before fitting or evaluating a corpus.

Repeated legal-prefix windows from the same match share one final label and
one start date. Unique rows do not imply unique matches across partitions.
"""
import argparse
import datetime as dt
import json
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np

from io_contract import BUILD, ROOT, read_json

FORMATS = ("Test", "ODI", "T20I")
SPLITS = ("train", "calibration", "test")


def audit_partitions(partitions, train_before, calibration_before):
    """Return deterministic overlap/chronology and per-match metadata evidence."""
    first, second = (dt.date.fromisoformat(v).toordinal()
                     for v in (train_before, calibration_before))
    if first >= second:
        raise ValueError("Partition date cutoffs must increase")
    membership, dates, outcomes = defaultdict(set), defaultdict(set), defaultdict(set)
    counts, test_rows = {}, Counter()
    wrong_dates = 0
    for (fmt, split), data in sorted(partitions.items()):
        if fmt not in FORMATS or split not in SPLITS:
            raise ValueError("Unknown match partition")
        groups, when, labels = (np.asarray(data[name]) for name in ("group", "date", "y"))
        if (groups.ndim != 1 or when.shape != groups.shape or labels.shape != groups.shape
                or not all(a.dtype.kind in "iu" for a in (groups, when, labels))
                or np.any(groups <= 0) or np.any(when < 1)
                or np.any(when > dt.date.max.toordinal()) or np.any((labels < 0) | (labels > 4))):
            raise ValueError(f"Invalid group/date/outcome vectors: {fmt}/{split}")
        if split == "train":
            wrong_dates += int(np.count_nonzero(when >= first))
        elif split == "calibration":
            wrong_dates += int(np.count_nonzero((when < first) | (when >= second)))
        else:
            wrong_dates += int(np.count_nonzero(when < second))
        seen = set()
        for group, day, y in zip(groups.tolist(), when.tolist(), labels.tolist(), strict=True):
            membership[group].add((fmt, split))
            dates[group].add(day)
            outcomes[group].add(y)
            seen.add(group)
            if split == "test":
                test_rows[group] += 1
        counts[f"{fmt}/{split}"] = {"windows": len(groups), "matches": len(seen)}
    overlap = sorted(group for group, locations in membership.items() if len(locations) > 1)
    wrong_days = sorted(group for group, days in dates.items() if len(days) > 1)
    wrong_outcomes = sorted(group for group, labels in outcomes.items() if len(labels) > 1)
    return {"format": "creasecast-match-partition-audit-v1",
            "passed": not (overlap or wrong_days or wrong_outcomes or wrong_dates),
            "partitions": counts, "distinct_matches": len(membership),
            "overlap_groups": overlap, "wrong_date_rows": wrong_dates,
            "inconsistent_dates": wrong_days, "inconsistent_outcomes": wrong_outcomes,
            "affected_test_rows": sum(test_rows[group] for group in overlap)}


def audit_corpus(corpus, protocol):
    """Load only ID/date/outcome arrays, avoiding the bulk feature matrix."""
    partitions = {}
    for fmt in FORMATS:
        for split in SPLITS:
            path = Path(corpus) / f"{fmt}-{split}.npz"
            with np.load(path, allow_pickle=False) as source:
                partitions[fmt, split] = {key: source[key] for key in ("group", "date", "y")}
    return audit_partitions(partitions, protocol["train_before"], protocol["calibration_before"])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--corpus", type=Path, default=BUILD / "corpus")
    args = parser.parse_args()
    try:
        report = audit_corpus(args.corpus, read_json(ROOT / "references/protocol.json"))
    except (OSError, ValueError, KeyError) as exc:
        parser.exit(2, f"partition audit: {exc}\n")
    print(json.dumps(report, sort_keys=True, indent=2))
    return 0 if report["passed"] else 3


if __name__ == "__main__":
    raise SystemExit(main())
