from pathlib import Path
from subprocess import run
from xml.etree import ElementTree
import re

ROOT = Path(__file__).resolve().parents[1]
diagrams = list((ROOT / "docs" / "diagrams").glob("*.dot"))
assert len(diagrams) >= 12
for source in diagrams:
    target = source.with_suffix(".svg")
    xml = ElementTree.parse(target).getroot()
    assert xml.tag.endswith("svg") and len(list(xml.iter())) > 6, str(target)
    generated = run(["dot", "-Tsvg", str(source)], check=True, capture_output=True).stdout
    def content(tree):
        return sorted((node.tag, "".join(node.itertext())) for node in tree.iter()
                      if node.tag.endswith(("}title", "}text")))
    assert content(ElementTree.fromstring(generated)) == content(xml), f"Render differs from editable source: {source}"
paths = [ROOT / "README.md", *sorted((ROOT / "docs").rglob("*.md"))]
for path in paths:
    for index, line in enumerate(path.read_text().splitlines(), start=1):
        assert chr(0x2014) not in line, f"Em dash at {path}:{index}"
        for link in re.findall(r"\]\(([^)]+)\)", line):
            if "://" not in link and not link.startswith("#"):
                assert (path.parent / link.split("#")[0]).exists(), f"Broken local link in {path}:{index}: {link}"
print(f"Checked {len(diagrams)} rendered diagrams and {len(paths)} documents.")
