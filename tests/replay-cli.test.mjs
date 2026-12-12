import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));

test("replay reports a missing archive directory with one line", () => {
  const result = spawnSync(process.execPath, ["scripts/replay.mjs", "/nonexistent-replays"], { cwd: root, encoding: "utf8", timeout: 10000 });
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.equal(result.stderr.trim(), "replay archive not found: /nonexistent-replays/Test.json");
  assert.doesNotMatch(result.stderr, /\n\s+at /);
});

test("replay reports an archive that is not valid JSON with one line", () => {
  const dir = mkdtempSync(join(tmpdir(), "creasecast-replay-"));
  writeFileSync(join(dir, "Test.json"), "{bad");
  const result = spawnSync(process.execPath, ["scripts/replay.mjs", dir], { cwd: root, encoding: "utf8", timeout: 10000 });
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.equal(result.stderr.trim(), `replay archive is not valid JSON: ${dir}/Test.json`);
  assert.doesNotMatch(result.stderr, /SyntaxError/);
});
