import { readFile } from "node:fs/promises";
import { importStandard, resourceLedger, standardTarget } from "../build/site/src/standard.js";
import { officialExampleFour } from "../build/site/src/walkthrough.js";

const lookup = await importStandard(JSON.parse(await readFile(process.argv[2] ?? "build/local/standard.json", "utf8")));
const r = (limit, cuts = []) => resourceLedger(lookup, limit, cuts).available;
const t = (score, r1, r2, cls = "full-member", penalty = 0) => standardTarget(score, r1, r2, cls, penalty);
const op = (balls, wickets, newLimit, ended = false) => ({ balls, wickets, newLimit, ended });
const ex1 = t(180, r(300, [op(120, 3, 240)]), r(240));
const ex2 = t(212, r(270), r(210));
const ex3 = t(250, r(300), r(300, [op(72, 1, 240)]));
const ex4 = t(250, r(300), r(300, [op(72, 1, 240), op(132, 3, 228), op(182, 6, 182, true)]));
const ex5 = t(226, r(300, [op(283, 8, 283, true)]), r(198));
const ex6 = t(226, ex5.r1, r(198, [op(150, 2, 168)]));
const { session, steps } = officialExampleFour(lookup);
const walkthrough = steps.map(index => {
  const state = session.frame(index);
  const innings = state.innings.at(-1);
  return { index, runs: innings.runs, wickets: innings.wickets, balls: innings.balls, target: state.target,
    stoppedPar: state.stoppedPar, outcome: state.outcome, resources: resourceLedger(lookup, innings.startLimit, innings.cuts) };
});
console.log(JSON.stringify({
  rows: { "17/8": lookup(17,8), "46/6": lookup(46,6), "300/0": lookup(300,0), "13/10": lookup(13,10) },
  examples: [ex1, ex2, ex3, ex4, ex5, ex6],
  equal: t(160, 700, 700),
  lowerClass: t(180, 875, 893, "other-icc", 5),
  walkthrough
}, null, 2));
