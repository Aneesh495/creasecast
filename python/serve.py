"""Serve the local workbench and optional official Cricsheet member lookup."""

import argparse
import json
import re
import sys
from http.server import HTTPServer, SimpleHTTPRequestHandler
from zipfile import ZipFile

from archive_catalog import CATALOG_PATH, MAX_MATCHES, MAX_MEMBER_BYTES, SCHEMA, validated_archives
from io_contract import BUILD

MATCH_ROUTE = re.compile(r"/api/archive/match/([1-9][0-9]{0,7})")


class ArchiveCatalog:
    def __init__(self):
        self.payload = CATALOG_PATH.read_bytes()
        if len(self.payload) > 5_000_000:
            raise ValueError("Catalog exceeds its JSON size limit")
        document = json.loads(self.payload)
        sources = {fmt: (path, sha) for fmt, path, sha in validated_archives()}
        if document["schema"] != SCHEMA or document["archives"] != {fmt: sha for fmt, (_, sha) in sources.items()}:
            raise ValueError("Catalog and Cricsheet snapshots disagree")
        if len(document["matches"]) > MAX_MATCHES:
            raise ValueError("Catalog exceeds its match limit")
        self.entries = {int(row["id"]): sources[row["format"]][0] for row in document["matches"]}
        if len(self.entries) != len(document["matches"]):
            raise ValueError("Duplicate match IDs in catalog")

    def match(self, match_id):
        path = self.entries.get(match_id)
        if path is None:
            return None
        with ZipFile(path) as source:
            item = source.getinfo(f"{match_id}.json")
            if item.file_size > MAX_MEMBER_BYTES:
                raise ValueError("Match exceeds its ZIP member size limit")
            value = source.read(item)
        return b'{"id":' + str(match_id).encode() + b',"cricsheet":' + value + b'}'


def handler(catalog):
    class CreaseCastHandler(SimpleHTTPRequestHandler):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=str(BUILD / "site"), **kwargs)

        def reply(self, payload):
            if payload is None:
                self.send_error(404, "Archive record unavailable")
                return
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(payload)))
            self.send_header("Cache-Control", "private, max-age=300")
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(payload)

        def route(self):
            if self.path == "/api/archive/catalog":
                self.reply(catalog.payload if catalog else None)
            elif match := MATCH_ROUTE.fullmatch(self.path):
                try:
                    payload = catalog.match(int(match.group(1))) if catalog else None
                except (KeyError, OSError, ValueError):
                    payload = None
                self.reply(payload)
            elif self.path.startswith("/api/"):
                self.send_error(404, "Route unavailable")
            else:
                return False
            return True

        def do_GET(self):
            if not self.route():
                super().do_GET()

        def do_HEAD(self):
            if not self.route():
                super().do_HEAD()

    return CreaseCastHandler


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8072)
    args = parser.parse_args()
    if not 1 <= args.port <= 65535:
        parser.error(f"--port must be an integer from 1 to 65535, got {args.port}")
    catalog = None
    if CATALOG_PATH.is_file():
        try:
            catalog = ArchiveCatalog()
        except (KeyError, OSError, ValueError) as error:
            print(f"Archive catalog unavailable: {error}", file=sys.stderr)
    with HTTPServer((args.host, args.port), handler(catalog)) as server:
        print(f"CreaseCast listening at http://{args.host}:{server.server_port}", flush=True)
        server.serve_forever()


if __name__ == "__main__":
    main()
