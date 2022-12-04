"""Stage the built frontend and optionally its verified local artifacts."""

import argparse
import shutil
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "python"))
from io_contract import BUILD, ROOT, budget

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--campaign", type=Path)
parser.add_argument("--replays", type=Path, default=BUILD / "replays")
parser.add_argument("--without-table", action="store_true")
args = parser.parse_args()

budget(12_000_000)
site = BUILD / "site"
local = site / "local"
local.mkdir(parents=True, exist_ok=True)
for source, target in (("web/index.html","index.html"), ("web/style.css","web/style.css")):
    shutil.copyfile(ROOT / source, site / target)
optional = [(BUILD / "local/audit.json", "audit.json")]
if not args.without_table:
    optional.append((BUILD / "local/standard.json", "standard.json"))
elif (local / "standard.json").exists():
    (local / "standard.json").unlink()
for fmt in ("Test", "ODI", "T20I"):
    optional.append((BUILD / "local" / f"balls-{fmt}.json", f"balls-{fmt}.json"))
    optional.append((args.replays / f"{fmt}.json", f"replay-{fmt}.json"))
    if args.campaign:
        optional.append((args.campaign / f"{fmt}-temporal-19/model.json", f"model-{fmt}.json"))
for source, target in optional:
    destination = local / target
    if source.is_file():
        shutil.copyfile(source, destination)
    elif destination.is_file():
        destination.unlink()
