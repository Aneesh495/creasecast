import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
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

test("replay never labels a T20I archive as a Test match", (context) => {
  const dir = mkdtempSync(join(tmpdir(), "creasecast-format-"));
  context.after(() => rmSync(dir, { recursive: true, force: true }));
  const teams = ["India", "New Zealand"];
  const cricsheet = {
    meta: { data_version: "1.1.0", revision: 1 },
    info: { dates: ["2026-01-01"], teams, team_type: "international",
      match_type: "T20", balls_per_over: 6, gender: "male", overs: 20,
      outcome: { winner: teams[0] } },
    innings: teams.map(team => ({ team, overs: [{ over: 0, deliveries: [{
      batter: "Batter", non_striker: "Partner", bowler: "Bowler",
      runs: { total: 1, batter: 1, extras: 0 },
    }] }] })),
  };
  writeFileSync(join(dir, "Test.json"), JSON.stringify({ id: 1234567, cricsheet }));
  const result = spawnSync(process.execPath, ["scripts/replay.mjs", dir], { cwd: root, encoding: "utf8", timeout: 10000 });
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.equal(result.stdout, "", "A wrong-format archive must not emit a mislabeled report");
  assert.equal(result.stderr.trim(), `replay archive format mismatch: ${dir}/Test.json (expected Test, found T20I)`);
});
