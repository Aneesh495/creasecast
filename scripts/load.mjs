import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import { officialExampleFour } from "../build/site/src/walkthrough.js";
import { Session } from "../build/site/src/session.js";

const profile = process.argv[2];
assert.ok(["bench","stress"].includes(profile));
const base = officialExampleFour().session.export();
const samples = [];
const repeats = profile === "stress" ? 150 : 30;
const memoryBefore = process.memoryUsage().rss;
for (let i = 0; i < repeats; i++) {
  const start = performance.now();
  const restored = Session.open(base);
  assert.equal(restored.current.innings.at(-1).runs,40);
  for (let j = 0; j < 20; j++) {
    assert.equal(restored.frame(restored.count).innings.at(-1).balls,72);
  }
  samples.push(performance.now() - start);
}
samples.sort((a,b) => a-b);
const measurements = { profile, repeats, events:base.changes.length, samples_ms:samples,
  p50_ms:samples[Math.floor(samples.length*.5)],p95_ms:samples[Math.floor(samples.length*.95)],
  before_bytes:memoryBefore, after_bytes:process.memoryUsage().rss, node:process.version };
mkdirSync("build/load",{recursive:true});
const path = `build/load/${profile}-${new Date().toISOString().replaceAll(":","-")}.json`;
assert.ok(!existsSync(path));
writeFileSync(path,JSON.stringify(measurements,null,2));
console.log(JSON.stringify({...measurements,samples_ms:undefined,path}));
