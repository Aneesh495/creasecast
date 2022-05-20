"""Download and verify the pinned acquisition manifest without extracting archives."""

import argparse
import urllib.request

from io_contract import LOCAL, ROOT, budget, digest, read_json


def obtain(name, meta, extension):
    final = LOCAL / f"{name}.{extension}"
    if final.exists():
        if digest(final) == meta["sha256"]:
            print(f"verified {name} at {final.stat().st_size:,} bytes")
            return
        raise RuntimeError(f"Snapshot mismatch for existing {final}")
    budget(90_000_000)
    pending = final.with_suffix(".download")
    with urllib.request.urlopen(meta["url"], timeout=30) as source, pending.open("wb") as target:
        total = 0
        while chunk := source.read(1_048_576):
            total += len(chunk)
            if total > 90_000_000:
                raise RuntimeError(f"Source exceeded download cap: {name}")
            target.write(chunk)
    if digest(pending) != meta["sha256"]:
        raise RuntimeError(f"The upstream snapshot changed for {name}; the differing bytes remain in {pending}.")
    pending.replace(final)
    print(f"downloaded {name} at {total:,} bytes")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("group", choices=["rules", "archives", "all"], default="all", nargs="?")
    args = parser.parse_args()
    LOCAL.mkdir(exist_ok=True)
    manifest = read_json(ROOT / "references/sources.json")
    for group, extension in [("rules", "pdf"), ("archives", "zip")]:
        if args.group in (group, "all"):
            for name, meta in manifest[group].items():
                obtain(name, meta, extension)


if __name__ == "__main__":
    main()
