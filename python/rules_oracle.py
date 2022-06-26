"""Independent Decimal arithmetic and published Standard Edition checks."""

import argparse
from decimal import Decimal, ROUND_FLOOR
from pathlib import Path

from io_contract import read_json

EXAMPLES = [
    (180, "87.5", "89.3", 245, 0, 185),
    (212, "95.0", "82.7", 245, 0, 185),
    (250, "100.0", "86.8", 245, 0, 218),
    (250, "100.0", "63.8", 245, 0, 160),
    (226, "93.1", "79.8", 245, 0, 194),
    (226, "93.1", "64.7", 245, 0, 158),
]


def arithmetic(score, available_first, available_second, g50, penalty):
    first, second = map(Decimal, (available_first, available_second))
    if first > second:
        parity = Decimal(score) / first * second
        branch = "ratio"
    elif second > first:
        parity = Decimal(score) + (second - first) / 100 * g50
        branch = "g50"
    else:
        parity = Decimal(score)
        branch = "equal"
    return int(parity.to_integral_value(rounding=ROUND_FLOOR)) + penalty, branch


def require(ok, message):
    if not ok:
        raise ValueError(message)


def verify_record(calculation, expected):
    score, first, second, g50, penalty, published = expected
    parity, branch = arithmetic(score, first, second, g50, penalty)
    require(parity + 1 == published, "Independent source arithmetic differs from the reference target.")
    desired = [score, int(Decimal(first) * 10), int(Decimal(second) * 10), g50, penalty, parity, parity + 1, branch]
    found = [calculation[key] for key in ("score", "r1", "r2", "g50", "penalty", "par", "target", "branch")]
    require(found == desired, "Standard Edition resource, par or target arithmetic mismatch")
    require(calculation["numerator"] // calculation["denominator"] + penalty == parity,
            "Displayed intermediate arithmetic does not yield the par.")


def verify_rules(report):
    require(report["rows"] == {"17/8": 69, "46/6": 194, "300/0": 1000, "13/10": 0},
            "Exact ball / wickets lookup differs from ICC table")
    for calculation, expected in zip(report["examples"], EXAMPLES, strict=True):
        verify_record(calculation, expected)
    verify_record(report["equal"], (160, "70", "70", 245, 0, 161))
    verify_record(report["lowerClass"], (180, "87.5", "89.3", 200, 5, 189))
    expected_steps = [(40, 1, 72, 251, 1000), (40, 1, 72, 218, 868), (98, 3, 132, 209, 832), (154, 6, 182, 209, 638)]
    for item, expected in zip(report["walkthrough"], expected_steps, strict=True):
        found = (item["runs"], item["wickets"], item["balls"], item["target"]["win"], item["resources"]["available"])
        require(found == expected, "Reconstructed interruption checkpoint differs from the published example")
    last = report["walkthrough"][-1]
    require(last["stoppedPar"]["par"] == 159 and last["outcome"] ==
            {"kind": "win", "winner": 0, "margin": 5, "unit": "runs", "via": "rain"}, "Incorrect stopped-game outcome")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("report", type=Path)
    args = parser.parse_args()
    verify_rules(read_json(args.report))
    print("Verified six ICC examples, equal resources, both G50 classes, and four interruption checkpoints.")


if __name__ == "__main__":
    main()
