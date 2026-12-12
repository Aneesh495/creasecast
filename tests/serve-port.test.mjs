import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const python = process.env.PYTHON ?? "python3";

for (const value of ["0", "-1", "65536", "70000"]) {
  test("serve.py rejects --port " + value, () => {
    const result = spawnSync(python, ["python/serve.py", "--port", value], { cwd: root, encoding: "utf8", timeout: 5000 });
    assert.equal(result.status, 2, result.stdout + result.stderr);
    assert.match(result.stderr, /--port must be an integer from 1 to 65535/);
    assert.doesNotMatch(result.stderr, /Traceback|OverflowError/);
    assert.doesNotMatch(result.stdout, /listening/);
  });
}
