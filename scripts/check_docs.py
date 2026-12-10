from pathlib import Path
from subprocess import run
from xml.etree import ElementTree
import re

ROOT = Path(__file__).resolve().parents[1]
diagrams = list((ROOT / "docs" / "diagrams").glob("*.dot"))
if len(diagrams) < 12:
    raise SystemExit(f"Expected at least 12 diagrams, found {len(diagrams)}")
for source in diagrams:
    target = source.with_suffix(".svg")
    xml = ElementTree.parse(target).getroot()
    if not (xml.tag.endswith("svg") and len(list(xml.iter())) > 6):
        raise SystemExit(f"Invalid or empty SVG: {target}")
    generated = run(["dot", "-Tsvg", str(source)], check=True, capture_output=True).stdout
    def content(tree):
        return sorted((node.tag, "".join(node.itertext())) for node in tree.iter()
                      if node.tag.endswith(("}title", "}text")))
    if content(ElementTree.fromstring(generated)) != content(xml):
        raise SystemExit(f"Render differs from editable source: {source}")
paths = [ROOT / "README.md", *sorted((ROOT / "docs").rglob("*.md"))]
for path in paths:
    for index, line in enumerate(path.read_text().splitlines(), start=1):
        if chr(0x2014) in line:
            raise SystemExit(f"Em dash at {path}:{index}")
        for link in re.findall(r"\]\(([^)]+)\)", line):
            if "://" not in link and not link.startswith("#"):
                if not (path.parent / link.split("#")[0]).exists():
                    raise SystemExit(f"Broken local link in {path}:{index}: {link}")
print(f"Checked {len(diagrams)} rendered diagrams and {len(paths)} documents.")
