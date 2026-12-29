import assert from "node:assert/strict";
import test from "node:test";
import { featureNames, forecast, parseModel } from "../build/site/src/forecast.js";

const position = {
  format: "T20I", inning: 1, side: 0, runs: 63, wickets: 1, balls: 42, limit: 120,
  names: ["Home", "Away"], venue: "Ground", target: null, lead: 0, elapsed: 42,
  batter: null, partner: null, bowler: null, recent: [],
};
const count = featureNames.length;
function model(temperature, bias) {
  return parseModel({
    schema: "creasecast-model/1", format: "T20I", identity: "numeric fixture",
    dates: { trainingBefore: "2024-01-01", calibrationBefore: "2025-01-01" },
    features: [...featureNames],
    design: { width: 32, seed: 19, name: "temporal", columns: featureNames.map((_, i) => i) },
    prior: { ratings: {}, batting: {}, bowling: {}, venues: {} },
    center: Array(count).fill(0), scale: Array(count).fill(1), bands: [1, 2, 3],
    weights: [Array.from({ length: count }, () => Array(32).fill(0)), Array(32).fill(0),
      Array.from({ length: 32 }, () => Array(6).fill(0)), bias],
    temperature,
  }, "T20I");
}

test("small positive temperatures retain finite normalized probabilities", () => {
  const forecasted = forecast(position, model(1e-320, [2, 1, 0, 0, 2, 0]));
  assert.equal(forecasted.kind, "model");
  assert.deepEqual(forecasted.probabilities, [0.5, 0, 0, 0, 0.5]);
});

test("ordinary calibration and finite bands are preserved", () => {
  const forecasted = forecast(position, model(2, [2, 1, 0, 0, 2, 0]));
  assert.equal(forecasted.kind, "model");
  assert.ok(Math.abs(forecasted.probabilities.reduce((a, b) => a + b, 0) - 1) < 1e-12);
  assert.ok(forecasted.probabilities[0] > forecasted.probabilities[1]);
  assert.deepEqual(forecasted.bands, [64, 65, 66]);
});

test("finite artifact weights cannot produce nonfinite forecast output", () => {
  const saturatedHidden = model(1, [0, 0, 0, 0, 0, 0]);
  saturatedHidden.weights[1].fill(Number.MAX_VALUE);
  saturatedHidden.weights[2][0][0] = 2;
  assert.equal(forecast(position, saturatedHidden).kind, "unavailable");

  const saturatedOutput = model(1, [2, 1, 0, 0, 2, Number.MAX_VALUE]);
  assert.equal(forecast(position, saturatedOutput).kind, "unavailable");

  const overflowHidden = model(1, [0, 0, 0, 0, 0, 0]);
  overflowHidden.weights[1][0] = Number.MAX_VALUE;
  overflowHidden.weights[0][0][0] = Number.MAX_VALUE;
  assert.equal(forecast(position, overflowHidden).kind, "unavailable");
});
