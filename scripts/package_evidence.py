"""Package exact research records and attributed source snapshots separately."""

import argparse
import sys
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "python"))

from io_contract import BUILD, LOCAL, ROOT, budget, digest, read_json, write_json

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("evidence", type=Path)
parser.add_argument("--transfer", type=Path, default=BUILD / "transfer/pooled-holdouts-v1")
args = parser.parse_args()
evidence = args.evidence.resolve()
report = read_json(evidence / "ACCEPTANCE.json")
assert report["state"] == "diagnostic verified" and report["profile"] == "diagnostic"
release = BUILD / "release"
release.mkdir(parents=True, exist_ok=True)
budget(310_000_000)

notice = """CreaseCast research preview

Match data: Cricsheet and its contributors, https://cricsheet.org/.
License: Open Data Commons Attribution License 1.0,
https://opendatacommons.org/licenses/by/1-0/.
The original archives remain byte-identical in the separate snapshot bundle.
Keep the original notices and license files available with downstream use.

For verification, extract the research and snapshot bundles at the root of
the named Git checkout. Follow docs/REPRODUCIBILITY.md for dependencies.
The build/evidence directory contains the precise evidence and training ID.
The ICC resource table is excluded from these bundles.
"""


def pack(name, items):
    final = release / name
    pending = final.with_suffix(".pending.zip")
    with ZipFile(pending, "w", ZIP_DEFLATED, compresslevel=2) as archive:
        for source, target in items:
            archive.write(source, target)
        archive.writestr("DATA_ATTRIBUTION.txt", notice)
    with ZipFile(pending) as archive:
        assert archive.testzip() is None
        assert not any("standard.json" in p or "methodology.pdf" in p for p in archive.namelist())
    pending.replace(final)
    return {"file": final.name, "sha256": digest(final), "bytes":final.stat().st_size}


research_items = []
locations = report["artifact_locations"]
for directory in [evidence, (evidence / locations["campaign"]).resolve(), (evidence / locations["corpus"]).resolve(),
                  BUILD / "replays", args.transfer]:
    if not directory.exists():
        continue
    research_items.extend((f, str(f.relative_to(ROOT))) for f in sorted(directory.rglob("*")) if f.is_file())
campaign_id = Path(locations["campaign"]).name
research = pack(f"creasecast-research-{campaign_id.rsplit('-',1)[-1]}.zip", research_items)
manifest = read_json(ROOT / "references/sources.json")
archives = []
for name, identity in manifest["archives"].items():
    file = LOCAL / f"{name}.zip"
    assert digest(file) == identity["sha256"]
    archives.append((file, str(file.relative_to(ROOT))))
source = pack("creasecast-cricsheet-snapshot.zip", archives)
write_json(release / "research-manifest.json", {"runtime_commit":report["source"],
    "training_commit":report["training_source"], "evidence":evidence.name, "archives":[research,source]})
print(research, source)
