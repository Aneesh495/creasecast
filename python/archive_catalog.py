"""Index pinned Cricsheet matches without unpacking the source archives."""

import json
import re
from collections import Counter
from datetime import date
from zipfile import ZipFile

from io_contract import BUILD, LOCAL, ROOT, budget, digest, read_json, write_json

CATALOG_PATH = BUILD / "local/archive-catalog.json"
SCHEMA = "creasecast-archive/1"
ARCHIVES = {"Test": ("tests", "Test"), "ODI": ("odis", "ODI"), "T20I": ("t20s", "T20")}
MEMBER = re.compile(r"([1-9][0-9]{0,7})\.json")
MAX_MEMBER_BYTES = 2_000_000
MAX_MATCHES = 16_000


def validated_archives():
    sources = read_json(ROOT / "references/sources.json")["archives"]
    for fmt, (name, _) in ARCHIVES.items():
        identity = sources[name]
        path = LOCAL / f"{name}.zip"
        if digest(path) != identity["sha256"]:
            raise ValueError(f"{name} differs from the pinned Cricsheet release")
        yield fmt, path, identity["sha256"]


def archive_row(match_id, fmt, doc):
    info = doc.get("info", {})
    meta = doc.get("meta", {})
    if (info.get("match_type") != ARCHIVES[fmt][1] or info.get("team_type") != "international"
            or info.get("balls_per_over") != 6 or info.get("gender") not in ("male", "female")):
        return None
    if not doc.get("innings") or not re.fullmatch(r"1\.[0-3]\.\d+", meta.get("data_version", "")):
        return None
    played = info.get("dates", [])
    teams = info.get("teams", [])
    if not played or len(teams) != 2:
        return None
    return {"id": int(match_id), "format": fmt, "category": "women" if info["gender"] == "female" else "men",
            "date": date.fromisoformat(played[0]).isoformat(), "teams": teams, "venue": info.get("venue"),
            "series": info.get("event", {}).get("name")}


def index_catalog():
    budget(12_000_000)
    rows = {}
    skipped = Counter()
    bytes_by_format = {}
    for fmt, archive, identity in validated_archives():
        bytes_by_format[fmt] = identity
        with ZipFile(archive) as source:
            for item in source.infolist():
                found = MEMBER.fullmatch(item.filename)
                if not found:
                    continue
                if item.file_size > MAX_MEMBER_BYTES:
                    skipped[f"{fmt}/oversized"] += 1
                    continue
                row = archive_row(found.group(1), fmt, json.loads(source.read(item)))
                if row is None:
                    skipped[f"{fmt}/outside replay contract"] += 1
                    continue
                if row["id"] in rows or len(rows) >= MAX_MATCHES:
                    raise ValueError("Duplicate match ID or exceeded the live catalog cap")
                rows[row["id"]] = row
    catalog = {"schema": SCHEMA, "license": "ODC-BY 1.0", "archives": bytes_by_format, "skipped": dict(skipped),
               "matches": sorted(rows.values(), key=lambda row: (row["date"], row["id"]), reverse=True)}
    write_json(CATALOG_PATH, catalog)
    print(json.dumps({"indexed": len(rows), "by_category": dict(Counter(row["category"] for row in rows.values())),
                      "by_format": dict(Counter(row["format"] for row in rows.values())), "skipped": dict(skipped)}))


if __name__ == "__main__":
    index_catalog()
