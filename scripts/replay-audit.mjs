import assert from "node:assert/strict";
import { createInterface } from "node:readline";
import { importReplay } from "../build/site/src/replay.js";

const reader = createInterface({input:process.stdin,crlfDelay:Infinity});
const totals = { matches:0, innings:0, attempts:0, legal_balls:0, wickets:0, runs:0, by_format:{} };
for await (const line of reader) {
  const { envelope, innings, terminal } = JSON.parse(line);
  try {
    const replay = importReplay(envelope);
    const reconstructions = [];
    let attempts = 0;
    let position;
    for (const event of replay.frames) {
      if (event.kind === "start") {
        if (position) reconstructions.push([position.side, position.runs, position.wickets, position.balls, attempts]);
        attempts = 0;
      }
      if (event.kind === "delivery") attempts++;
      position = event.position;
    }
    if (position) reconstructions.push([position.side, position.runs, position.wickets, position.balls, attempts]);
    assert.deepEqual(reconstructions,innings);
    assert.equal(replay.frames.at(-1).position.terminal ?? null,terminal);
    totals.matches++;
    totals.by_format[replay.format] = (totals.by_format[replay.format] ?? 0) + 1;
    for (const [, runs, wickets, balls, count] of reconstructions) {
      totals.innings++;
      totals.runs += runs;
      totals.wickets += wickets;
      totals.legal_balls += balls;
      totals.attempts += count;
    }
  } catch (error) {
    throw new Error(`Cricsheet match ${envelope.id}: ${error.message}`, { cause:error });
  }
}
console.log(JSON.stringify(totals));
