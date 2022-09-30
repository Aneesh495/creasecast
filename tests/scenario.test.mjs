import test from "node:test";
import assert from "node:assert/strict";
import {loadBallModel,simulateChase} from "../build/site/src/scenario.js";

const known = code => {
  const mass = Array(32).fill(0);
  mass[code] = 1;
  return loadBallModel({schema:"creasecast-ball-scenarios/1",format:"T20I",source:"0".repeat(40),
    archive:"0".repeat(64),attempts:50001,fits:101,table:Array.from({length:3},()=>Array(3).fill(mass))},"T20I");
};
const point = {format:"T20I",inning:2,runs:120,wickets:6,balls:117,limit:120,target:127};

test("joint dry forecast terminates on legal balls, wickets and the target", () => {
  assert.deepEqual(simulateChase(point,known(19),4),{win:1,loss:0,tie:0,canceled:0,q:[129,129,129],trials:4,mcStandardError:0});
  assert.equal(simulateChase(point,known(18),4).tie,1);
  assert.equal(simulateChase({...point,wickets:9},known(26),4).loss,1);
  assert.throws(() => simulateChase({...point,target:null},known(16),4),/declared target/);
});
