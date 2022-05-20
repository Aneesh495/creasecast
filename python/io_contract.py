import hashlib
import json
import os
import shutil
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
LOCAL = ROOT / ".agent-local"
BUILD = ROOT / "build"
MAX_PROJECT = 5_000_000_000
MAX_MAC_USED = 400_000_000_000


def read_json(path):
    with Path(path).open() as stream:
        return json.load(stream)


def write_json(path, value):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    pending = path.with_suffix(path.suffix + ".pending")
    with pending.open("w") as stream:
        json.dump(value, stream, separators=(",", ":"), allow_nan=False)
        stream.write("\n")
        stream.flush()
        os.fsync(stream.fileno())
    pending.replace(path)


def digest(path):
    with Path(path).open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def budget(reserve=0):
    project = sum(file.stat().st_size for file in ROOT.rglob("*") if file.is_file() and not file.is_symlink())
    volume = Path("/System/Volumes/Data")
    used = shutil.disk_usage(volume if volume.is_dir() else ROOT).used
    if project + reserve > MAX_PROJECT or (volume.is_dir() and used + reserve > MAX_MAC_USED):
        raise RuntimeError(f"Local storage limit would be exceeded: project={project}, volume={used}, reserve={reserve}")
    return {"project_bytes": project, "volume_used_bytes": used, "reserved_bytes": reserve}


def git_head():
    return subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip()
