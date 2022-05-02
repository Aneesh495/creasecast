"""Read the pinned local ICC PDFs and emit a local-only resource grid."""

import argparse
import hashlib
import json
import re
import subprocess
from pathlib import Path

METHODOLOGY = "f0ba6e3077d15a100f37c6cc84969a6ee7c5e8fa5cf4f5e546c6b6bb04bf032e"
SHEET = "8acd7e2d51d914cf3136a181db9fca378549b1e2ec6f36b009b32d2708494d4b"
ROW = re.compile(r"\s*(\d{1,2}(?:\.[1-5])?)\s+((?:(?:\d{1,3}\.\d|0)\s+){10})(\d{1,2}(?:\.[1-5])?)\s*")


def digest(path: Path) -> str:
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def extract(path: Path, pin: str) -> dict[int, list[int]]:
    if digest(path) != pin:
        raise ValueError(f"Unexpected ICC source SHA-256 for {path}")
    source = subprocess.run(["pdftotext", "-layout", str(path), "-"], check=True, capture_output=True, text=True)
    rows = {}
    for line in source.stdout.splitlines():
        match = ROW.fullmatch(line)
        if not match:
            continue
        left, values, right = match.groups()
        if left != right:
            raise ValueError(f"Table labels disagree at {left}")
        whole, _, fraction = left.partition(".")
        index = 6 * int(whole) + int(fraction or "0")
        row = [int(value.replace(".", "")) for value in values.split()]
        if rows.setdefault(index, row) != row:
            raise ValueError(f"Repeated table rows disagree for ball {index}")
    return rows


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("methodology", type=Path)
    parser.add_argument("sheet", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    rows = extract(args.methodology, METHODOLOGY)
    whole = extract(args.sheet, SHEET)
    if set(rows) != set(range(301)) or set(whole) != set(range(0, 301, 6)):
        raise ValueError(f"Expected 301 delivery rows and 51 over rows, got {len(rows)} and {len(whole)}")
    if any(rows[ball] != row for ball, row in whole.items()):
        raise ValueError("ICC whole-over publications disagree")
    canonical = json.dumps([rows[ball] for ball in range(301)], separators=(",", ":"))
    checksum = hashlib.sha256(canonical.encode()).hexdigest()
    output = {"edition": "icc-standard-2002", "sourceSha256": METHODOLOGY, "rowsSha256": checksum, "rows": json.loads(canonical)}
    args.output.parent.mkdir(parents=True, exist_ok=True)
    pending = args.output.with_suffix(".tmp")
    pending.write_text(json.dumps(output, separators=(",", ":")) + "\n")
    pending.replace(args.output)
    print(checksum)


if __name__ == "__main__":
    main()
