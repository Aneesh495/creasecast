import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const python = process.env.PYTHON ?? "python3";

test("preview refuses reserved metadata name collisions and preserves prior archive", (context) => {
  const dir = mkdtempSync(join(tmpdir(), "creasecast-package-"));
  context.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const folder of ["scripts", "python", "build/site/web", "build/site/local"]) {
    mkdirSync(join(dir, folder), { recursive: true });
  }
  for (const file of ["scripts/package_release.py", "python/io_contract.py"]) {
    copyFileSync(join(root, file), join(dir, file));
  }
  function run(command, args) {
    return spawnSync(command, args, { cwd: dir, encoding: "utf8", timeout: 10000 });
  }
  for (const args of [["init", "-q"], ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
      "commit", "--allow-empty", "-qm", "fixture"]]) {
    const result = run("git", args);
    assert.equal(result.status, 0, result.stderr);
  }
  for (const file of ["index.html", "web/style.css", "web/app.js", "local/standard.json",
      ...Array.from({ length: 7 }, (_, index) => "web/" + index + ".js")]) {
    writeFileSync(join(dir, "build/site", file), "fixture");
  }
  const build = () => run(python, ["scripts/package_release.py"]);
  const first = build();
  assert.equal(first.status, 0, first.stdout + first.stderr);
  const archive = join(dir, "build/release/creasecast-web-preview.zip");
  const previous = readFileSync(archive);
  const inspect = run(python, ["-c", "import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); n=z.namelist(); assert len(n)==len(set(n)); assert 'local/standard.json' not in n; assert z.testzip() is None", archive]);
  assert.equal(inspect.status, 0, inspect.stderr);
  for (const name of ["README.txt", "BUILD.json"]) {
    const collision = join(dir, "build/site", name);
    writeFileSync(collision, "stale artifact");
    const result = build();
    assert.notEqual(result.status, 0, `unexpectedly accepted ${name}`);
    assert.match(result.stderr, /reserved metadata filename/);
    assert.deepEqual(readFileSync(archive), previous);
    rmSync(collision);
  }
});
