import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import { officialExampleFour } from "../build/site/src/walkthrough.js";
import { Session } from "../build/site/src/session.js";

function longMatch() {
  const reference = officialExampleFour().session.export().config;
  const config = { ...reference, profile:"icc-men-test-2026-10", competition:"Synthetic Test load",
    venue:"Synthetic", limit:null, method:"manual", source:{kind:"manual",reference:"Deterministic workload"} };
  const changes = [];
  const snapshots = new Map();
  const add = (event, runs, balls) => {
    changes.push({kind:"append",event});
    snapshots.set(changes.length,{runs,balls});
  };
  for (let innings = 0; innings < 4; innings++) {
    let runs = 0;
    add({type:"start"},0,0);
    for (let ball = 1; ball <= 600; ball++) {
      if ((ball - 1) % 24 === 0) add({type:"delivery",bat:0,extras:{wide:1}},++runs,ball - 1);
      const bat = Number(innings < 3);
      runs += bat;
      add({type:"delivery",bat},runs,ball);
    }
    if (innings < 3) add({type:"close",reason:"declared"},625,600);
  }
  add({type:"clock",day:5,session:3,minutes:0,note:"Scheduled closing"},25,600);
  add({type:"stop",reason:"Close of Test"},25,600);
  return { base:{schema:"creasecast-session/1",config,changes}, snapshots, current:{runs:25,balls:600}, expectedOutcome:"draw" };
}

function shortMatch() {
  const base = officialExampleFour().session.export();
  return { base, snapshots: new Map([[base.changes.length, {runs:40,balls:72}]]), current:{runs:40,balls:72}, expectedOutcome:undefined };
}

const profile = process.argv[2];
assert.ok(["bench","stress"].includes(profile));
const { base, snapshots, current, expectedOutcome } = profile === "stress" ? longMatch() : shortMatch();
const samples = [];
const repeats = profile === "stress" ? 60 : 30;
const memoryBefore = process.memoryUsage().rss;
let peak = memoryBefore;
for (let i = 0; i < repeats; i++) {
  const start = performance.now();
  const restored = Session.open(base);
  assert.equal(restored.current.outcome?.kind,expectedOutcome);
  assert.deepEqual([restored.current.innings.at(-1).runs,restored.current.innings.at(-1).balls],[current.runs,current.balls]);
  for (let j = 0; j < 20; j++) {
    const frame = profile === "stress" ? 1 + (i * 47 + j * 131) % base.changes.length : restored.count;
    const expected = snapshots.get(frame);
    const actual = restored.frame(frame).innings.at(-1);
    assert.deepEqual([actual.runs,actual.balls],[expected.runs,expected.balls]);
  }
  samples.push(performance.now() - start);
  peak = Math.max(peak,process.memoryUsage().rss);
}
samples.sort((a,b) => a-b);
const limits = {p95_ms:profile === "stress" ? 1500 : 500,rss_bytes:512*1024*1024};
const measurements = { profile, repeats, events:base.changes.length, probes:repeats*20, samples_ms:samples,
  p50_ms:samples[Math.floor(samples.length*.5)],p95_ms:samples[Math.floor(samples.length*.95)],
  before_bytes:memoryBefore, peak_bytes:peak, node:process.version, platform:process.platform, arch:process.arch,
  workload:profile === "stress" ? "synthetic four-innings Test" : "reconstructed ICC example prefix", limits };
mkdirSync("build/load",{recursive:true});
const path = `build/load/${profile}-${new Date().toISOString().replaceAll(":","-")}.json`;
assert.ok(!existsSync(path));
writeFileSync(path,JSON.stringify(measurements,null,2));
console.log(JSON.stringify({...measurements,samples_ms:undefined,path}));
assert.ok(measurements.p95_ms <= limits.p95_ms && peak <= limits.rss_bytes,"Local replay load budget exceeded");
