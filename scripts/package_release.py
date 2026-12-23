"""Package a local preview without redistributing the ICC resource grid."""

import json
import sys
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "python"))

from io_contract import BUILD, ROOT, budget, digest, git_head, write_json

site = BUILD / "site"
release = BUILD / "release"
release.mkdir(exist_ok=True)
destination = release / "creasecast-web-preview.zip"
budget(40_000_000)
inputs = [path for path in sorted(site.rglob("*")) if path.is_file() and path.relative_to(site).as_posix() != "local/standard.json"]
reserved = {"README.txt", "BUILD.json"}
collisions = reserved.intersection(path.relative_to(site).as_posix() for path in inputs)
if collisions:
    sys.exit("Cannot package preview: reserved metadata filename in build/site: " +
             ", ".join(sorted(collisions)))
for required in ("index.html", "web/style.css", "web/app.js"):
    path = site / required
    if not path.is_file():
        sys.exit(f"Cannot package preview: build/site/{required} is missing")
    if path.stat().st_size == 0:
        sys.exit(f"Cannot package preview: build/site/{required} is empty")
compiled = [path for path in inputs if path.suffix == ".js" and path.stat().st_size > 0]
if len(compiled) < 8:
    sys.exit("Cannot package preview: expected at least eight built JavaScript assets")

readme = """CreaseCast local preview

Unzip this bundle. Run:
  python3 -m http.server 8072 --bind 127.0.0.1
Open http://127.0.0.1:8072 in a modern browser.

Use New match to record play. Use Archive to open the historical examples.
The ICC Standard Edition table is imported separately. The repository's make
rules task prepares the authenticated local table. In the browser use
Import ICC table to select build/local/standard.json from that checkout.

Match data by Cricsheet and its contributors, https://cricsheet.org/.
Source dataset license: Open Data Commons Attribution License 1.0,
https://opendatacommons.org/licenses/by/1-0/. Original notices accompany
the separate archive bundle.
"""
manifest = {"source":git_head(), "files":{str(path.relative_to(site)):digest(path) for path in inputs}}
pending = destination.with_suffix(".pending.zip")
with ZipFile(pending, "w", compression=ZIP_DEFLATED, compresslevel=6) as package:
    for path in inputs:
        name = str(path.relative_to(site))
        package.write(path, name)
    package.writestr("README.txt", readme)
    package.writestr("BUILD.json", json.dumps(manifest, indent=2))
with ZipFile(pending) as check:
    names = check.namelist()
    if (check.testzip() is not None or len(names) != len(set(names))
            or "local/standard.json" in names):
        sys.exit("Cannot publish preview: archive failed integrity or inclusion checks")
pending.replace(destination)
write_json(release / "web-manifest.json", {"file":destination.name, "sha256":digest(destination), **manifest})
print(destination)
