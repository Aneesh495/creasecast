import platform
import shutil
import subprocess
import sys

from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "python"))

from io_contract import LOCAL, ROOT, budget, digest, read_json


def tool(name, flag="--version"):
    path = shutil.which(name)
    if not path:
        print(f"{name}: unavailable")
        return
    run = subprocess.run([path, flag], capture_output=True, text=True)
    version = (run.stdout or run.stderr).strip().splitlines()
    print(f"{name}: {version[0] if version else path}")


print(f"System: {platform.system()} {platform.release()} {platform.machine()}")
print(f"Python: {sys.version.split()[0]}")
tool("node")
tool("npm")
tool("pdftotext", "-v")
tool("dot", "-V")
print("Training: CPU float64 optimizer; GPU unused")
try:
    import numpy
    print(f"NumPy: {numpy.__version__}; float64 epsilon {numpy.finfo(numpy.float64).eps}")
except ImportError:
    print("NumPy: unavailable, install requirements.txt to train")
print("Storage:", budget())
manifest = read_json(ROOT / "references/sources.json")
for group, extension in (("rules", "pdf"), ("archives", "zip")):
    for name, item in manifest[group].items():
        path = LOCAL / f"{name}.{extension}"
        status = "verified" if path.is_file() and digest(path) == item["sha256"] else "missing or changed"
        print(f"{name}: {status}")
print(f"Project local permissions: {'writable' if ROOT.stat().st_mode & 0o200 else 'read-only'}")
