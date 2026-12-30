import test from "node:test";
import assert from "node:assert/strict";
import {importReplay} from "../build/site/src/replay.js";

const teams = ["India", "New Zealand"];
const score = (team, superOver = false) => ({
  team, ...(superOver ? {super_over:true} : {}),
  overs:[{over:0,deliveries:[{
    batter:"Batter",non_striker:"Partner",bowler:"Bowler",
    runs:{total:1,batter:1,extras:0},
  }]}],
});

test("archive replay shows one over for each Super Over without changing regulation", () => {
  const replay = importReplay({id:1234567, cricsheet:{
    meta:{data_version:"1.1.0",revision:1},
    info:{dates:["2026-01-01"],teams,team_type:"international",match_type:"T20",
      balls_per_over:6,gender:"male",overs:20,outcome:{eliminator:"India"}},
    innings:[score(teams[0]),score(teams[1]),score(teams[0],true),score(teams[1],true)],
  }});
  const starts = replay.frames.filter(frame => frame.kind === "start").map(frame => frame.position);
  assert.deepEqual(starts.map(position => position.limit),[120,120,6,6]);
  assert.equal(replay.frames.at(-1).position.limit,6);
  assert.equal(replay.frames.at(-1).position.terminal,0);
  assert.match(starts.at(-1).unsupported,/Calibration excludes Super Overs/);
});

test("archive replay rejects an innings that is missing its team", () => {
  const bundle = {id:1234567, cricsheet:{
    meta:{data_version:"1.1.0",revision:1},
    info:{dates:["2026-01-01"],teams,team_type:"international",match_type:"T20",
      balls_per_over:6,gender:"male",overs:20,outcome:{winner:"India"}},
    innings:[score(teams[0]),score(teams[1])],
  }};
  const valid = importReplay(bundle);
  assert.deepEqual(valid.frames.filter(frame => frame.kind === "start").map(frame => frame.position.side), [0,1]);

  delete bundle.cricsheet.innings[0].team;
  assert.throws(() => importReplay(bundle), {name:"RuleError",code:"archive",message:/team outside the match/});
});

test("archive replay rejects results naming teams outside the match", () => {
  const bundle = {id:1234567, cricsheet:{
    meta:{data_version:"1.1.0",revision:1},
    info:{dates:["2026-01-01"],teams,team_type:"international",match_type:"T20",
      balls_per_over:6,gender:"male",overs:20,outcome:{winner:"India"}},
    innings:[score(teams[0]), score(teams[1])],
  }};
  assert.equal(importReplay(bundle).frames.at(-1).position.terminal, 0);
  for (const field of ["winner", "eliminator", "bowl_out"]) {
    bundle.cricsheet.info.outcome = {[field]:"Australia"};
    assert.throws(() => importReplay(bundle), {name:"RuleError",code:"archive",message:/result names a team outside the match/});
  }
  bundle.cricsheet.info.outcome = {result:"no result"};
  assert.equal(importReplay(bundle).frames.at(-1).position.terminal, 4);
});

test("archive replay trims team references consistently with match identity", () => {
  const replay = importReplay({id:1234567, cricsheet:{
    meta:{data_version:"1.1.0",revision:1},
    info:{dates:["2026-01-01"],teams:[" India ", "New Zealand "],team_type:"international",match_type:"T20",
      balls_per_over:6,gender:"male",overs:20,outcome:{winner:" India "}},
    innings:[score("India "),score(" New Zealand")],
  }});
  const starts = replay.frames.filter(frame => frame.kind === "start");
  assert.deepEqual(replay.teams, teams);
  assert.deepEqual(starts.map(frame => [frame.position.side, frame.text]), [
    [0,"India begin innings 1"], [1,"New Zealand begin innings 2"],
  ]);
  assert.equal(replay.frames.at(-1).position.terminal, 0);
  assert.equal(replay.frames.at(-1).text, "India won");
});

test("archive replay rejects dates that are not calendar days", () => {
  const bundle = {id:1234567, cricsheet:{
    meta:{data_version:"1.1.0",revision:1},
    info:{dates:["2024-02-29"],teams,team_type:"international",match_type:"T20",
      balls_per_over:6,gender:"male",overs:20,outcome:{winner:"India"}},
    innings:[score(teams[0]),score(teams[1])],
  }};
  assert.equal(importReplay(bundle).date, "2024-02-29");
  for (const bad of ["2026-02-29", "2026-04-31", "2026-13-01", ["2026-01-01"]]) {
    bundle.cricsheet.info.dates = [bad];
    assert.throws(() => importReplay(bundle), {name:"RuleError",code:"archive",message:/valid match date/});
  }
});

test("an archived revised target with unchanged overs is not invented as ordinary play", () => {
  const create = target => ({id:1234567,cricsheet:{
    meta:{data_version:"1.1.0",revision:1},
    info:{dates:["2026-01-01"],teams,team_type:"international",match_type:"T20",
      balls_per_over:6,gender:"male",overs:20,outcome:{winner:"India"}},
    innings:[score(teams[0]),{...score(teams[1]),...(target === undefined ? {} : {target})}],
  }});
  for (const target of [undefined,{runs:2,overs:20}]) {
    const starts=importReplay(create(target)).frames.filter(f=>f.kind==="start");
    assert.equal(starts[1].position.target,2);
    assert.equal(starts[1].position.unsupported,undefined);
  }
  for (const target of [{runs:3,overs:20},{runs:1,overs:20},{runs:2,overs:18}]) {
    const result=importReplay(create(target));
    const chase=result.frames.filter(f=>f.position.inning===2 && f.kind!=="result");
    assert.ok(chase.length>=2);
    for (const frame of chase) {
      assert.equal(frame.position.target,null);
      assert.match(frame.position.unsupported,/adjusted target.*revision timeline/);
    }
  }
  for(const runs of [0,1.5,"3",NaN]) {
    assert.throws(()=>importReplay(create({runs,overs:20})), {name:"RuleError",code:"integer"});
  }
});
