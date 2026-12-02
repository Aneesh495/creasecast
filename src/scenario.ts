import type { Position } from "./replay.js";
import { integer, requireRule } from "./units.js";

export interface BallModel {
  schema: "creasecast-ball-scenarios/1";
  format: "ODI" | "T20I";
  source: string;
  archive: string;
  fits: number;
  attempts: number;
  table: number[][][];
}

export interface ChasePreview {
  win: number;
  loss: number;
  tie: number;
  canceled: number;
  q: [number, number, number];
  trials: number;
  mcStandardError: number;
}

export function loadBallModel(value: unknown, format: "ODI" | "T20I"): BallModel {
  const artifact = value as BallModel;
  requireRule(artifact?.schema === "creasecast-ball-scenarios/1" && artifact.format === format
    && /^[a-f0-9]{40}$/.test(artifact.source) && /^[a-f0-9]{64}$/.test(artifact.archive)
    && artifact.fits >= 100 && artifact.attempts >= 50_000, "simulation", "Unknown dry scenario artifact.");
  requireRule(Array.isArray(artifact.table) && artifact.table.length === 3, "simulation", "Invalid ball model phase count.");
  for (const phase of artifact.table) {
    requireRule(Array.isArray(phase) && phase.length === 3, "simulation", "Invalid ball model wickets count.");
    for (const mass of phase) {
      requireRule(Array.isArray(mass) && mass.length === 32 && mass.every(p => Number.isFinite(p) && p >= 0)
        && Math.abs(mass.reduce((sum, p) => sum + p, 0) - 1) < 1e-10 && mass.slice(16).some(p => p > 0),
      "simulation", "Each phase needs a complete probability mass with legal-ball support.");
    }
  }
  return artifact;
}

function random(seed: number): () => number {
  let bits = seed >>> 0;
  if (!bits) bits = 0x6d2b79f5;
  return () => {
    bits ^= bits << 13;
    bits ^= bits >>> 17;
    bits ^= bits << 5;
    return (bits >>> 0) / 0x1_0000_0000;
  };
}

export function simulateChase(position: Position, artifact: BallModel, trials = 512, seed = 226): ChasePreview {
  requireRule(position.format === artifact.format && position.inning === 2 && position.target !== null,
    "simulation", "A dry scenario needs a limited-overs chase with a declared target.");
  integer(trials, "Trials", 1, 2048);
  integer(position.balls, "Legal balls", 0, 300);
  const allocation = integer(position.limit, "Scenario allocation", position.balls, 300);
  const need = integer(position.target, "Target to win", 1, 100_000);
  integer(position.wickets, "Wickets", 0, 10);
  integer(position.runs, "Runs", 0, 100_000);
  const cdf = artifact.table.map(phase => phase.map(bucket => {
    let acc = 0;
    return bucket.map(value => acc += value);
  }));
  const draw = random(seed);
  const totals: number[] = [];
  let wins = 0;
  let ties = 0;
  let losses = 0;
  let canceled = 0;
  const maxAttempts = 4 * Math.max(1, allocation - position.balls) + 24;
  for (let trial = 0; trial < trials; trial++) {
    let runs = position.runs;
    let wickets = position.wickets;
    let balls = position.balls;
    let attempts = 0;
    while (balls < allocation && wickets < 10 && runs < need && attempts < maxAttempts) {
      const phase = Math.min(2, Math.floor(3 * balls / allocation));
      const depth = Math.min(2, Math.floor(wickets / 4));
      const choice = draw();
      const values = cdf[phase]![depth]!;
      let code = values.findIndex(value => value > choice);
      if (code < 0) code = values.length - 1;
      runs += code % 8;
      wickets += (code >> 3) & 1;
      balls += code >> 4;
      attempts += 1;
    }
    if (balls < allocation && wickets < 10 && runs < need) {
      canceled += 1;
      continue;
    }
    totals.push(runs);
    if (runs >= need) wins += 1;
    else if (runs === need - 1) ties += 1;
    else losses += 1;
  }
  requireRule(totals.length > 0, "simulation", "The chosen distribution exhausted the simulation attempt limit.");
  totals.sort((a,b) => a-b);
  const q = (point: number): number => totals[Math.floor(point * (totals.length - 1))]!;
  const win = wins / totals.length;
  return {win, tie:ties/totals.length, loss:losses/totals.length, canceled, q:[q(.1),q(.5),q(.9)], trials,
    mcStandardError:Math.sqrt(win*(1-win)/totals.length)};
}
