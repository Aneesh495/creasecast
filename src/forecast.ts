import type { Format } from "./profiles.js";
import type { Position } from "./replay.js";
import { requireRule } from "./units.js";

export const featureNames = ["inn", "batting_b", "runs", "wickets", "used", "left", "target_known", "needed", "rate",
  "required_rate", "lead", "elapsed", "recent_runs", "recent_wickets", "rating_gap", "batting_prior",
  "bowling_prior", "venue_prior", "observed_roles"] as const;

type Counts = Record<string, [number, number]>;
interface Priors { ratings: Record<string, number>; batting: Counts; bowling: Counts; venues: Counts }

export interface Model {
  schema: "creasecast-model/1";
  format: Format;
  identity: string;
  campaign: string;
  dates: { trainingBefore: string; calibrationBefore: string };
  features: string[];
  source: { source: string; diagnostic: boolean };
  design: { architecture: string; columns: number[]; width: number; seed: number; name: string };
  prior: Priors;
  center: number[];
  scale: number[];
  weights: [number[][], number[], number[][], number[]];
  temperature: number;
  bands: [number, number, number];
}

export type Forecast =
  | { kind: "unavailable"; reason: string }
  | { kind: "observed"; probabilities: number[] }
  | { kind: "model"; probabilities: number[]; bands: number[]; model: string; notes: string[] };

const fallback = (counts: Counts, name: string | null, weight: number, base: number): number => {
  const values = name && Object.hasOwn(counts, name) ? counts[name]! : [0, 0];
  return (values[0]! + weight * base) / (values[1]! + weight) - base;
};

export function encode(position: Position, priors: Priors): number[] {
  const { format, inning, side, runs, wickets, balls, target, lead, elapsed, limit } = position;
  const test = format === "Test";
  const base = { Test: 0.50, ODI: 0.77, T20I: 1.08 }[format];
  const rating = (name: string): number => Object.hasOwn(priors.ratings, name) ? priors.ratings[name]! : 1500;
  const remaining = test ? 2700 - elapsed : limit - balls;
  const needed = Math.max(0, (target ?? runs) - runs);
  return [inning / 4, side, runs / 300, wickets / 10, balls / (test ? 600 : limit),
    Math.max(0, remaining / (test ? 2700 : limit)), Number(Boolean(target)), needed / 300, runs / Math.max(12, balls),
    needed / Math.max(12, remaining), lead / 300, elapsed / (test ? 2700 : 2 * limit),
    position.recent.reduce((sum, item) => sum + item.runs, 0) / 36,
    position.recent.reduce((sum, item) => sum + item.wicket, 0) / 6,
    (rating(position.names[0]) - rating(position.names[1])) / 400,
    (fallback(priors.batting, position.batter, 100, base) + fallback(priors.batting, position.partner, 100, base)) / 2,
    fallback(priors.bowling, position.bowler, 180, base), fallback(priors.venues, position.venue, 1200, base),
    [position.batter, position.partner, position.bowler].filter(Boolean).length / 3];
}

function finiteVector(value: unknown, length: number): value is number[] {
  return Array.isArray(value) && value.length === length && value.every(v => Number.isFinite(v));
}

function matrix(value: unknown, rows: number, columns: number): boolean {
  return Array.isArray(value) && value.length === rows && value.every(row => finiteVector(row, columns));
}

export function parseModel(value: unknown, format: Format): Model {
  const model = value as Model;
  requireRule(model?.schema === "creasecast-model/1" && model.format === format && model.design?.width === 32
    && model.design.name === "temporal" && model.design.seed === 19 && !model.source?.diagnostic,
  "model", "The calibrated artifact does not match this format and deployment model.");
  requireRule(/^\d{4}-\d{2}-\d{2}$/.test(model.dates?.trainingBefore ?? "")
    && /^\d{4}-\d{2}-\d{2}$/.test(model.dates?.calibrationBefore ?? "")
    && model.dates.trainingBefore < model.dates.calibrationBefore, "model", "Invalid model date windows.");
  const n = featureNames.length;
  requireRule(Array.isArray(model.features) && featureNames.every((name, i) => name === model.features[i])
    && Array.isArray(model.design.columns) && model.design.columns.length === n && model.design.columns.every((key, i) => key === i),
  "model", "The model feature contract changed.");
  requireRule(finiteVector(model.center, n) && finiteVector(model.scale, n) && model.scale.every(v => v > 0)
    && finiteVector(model.bands, 3) && model.bands[0] <= model.bands[1] && model.bands[1] <= model.bands[2]
    && model.temperature > 0 && Number.isFinite(model.temperature) && Array.isArray(model.weights)
    && matrix(model.weights[0], n, 32) && finiteVector(model.weights[1], 32)
    && matrix(model.weights[2], 32, 6) && finiteVector(model.weights[3], 6),
  "model", "The model artifact contains invalid weights or calibration.");
  for (const kind of ["ratings", "batting", "bowling", "venues"] as const) {
    const map = model.prior?.[kind];
    requireRule(map && typeof map === "object" && Object.values(map).every(value =>
      (kind === "ratings" ? typeof value === "number" && Number.isFinite(value) : finiteVector(value, 2) && value[1]! >= 0)),
    "model", "The model priors are invalid.");
  }
  return model;
}

function multiply(x: number[], matrix: number[][], bias: number[]): number[] {
  return bias.map((b, target) => x.reduce((sum, operand, i) => sum + operand * matrix[i]![target]!, b));
}

export function forecast(position: Position, model?: Model): Forecast {
  if (position.terminal !== undefined) {
    return { kind: "observed", probabilities: Array.from({ length: 5 }, (_, i) => Number(i === position.terminal)) };
  }
  if (position.unsupported) return { kind: "unavailable", reason: position.unsupported };
  if (!model) return { kind: "unavailable", reason: "No verified local model artifact for this format is loaded." };
  if (position.matchDate && position.matchDate < model.dates.calibrationBefore) {
    return { kind: "unavailable", reason: "This match predates the model’s training and calibration cutoff." };
  }
  if (position.format !== model.format || position.balls < 0 || position.wickets < 0 || position.wickets > 10) {
    return { kind: "unavailable", reason: "The position is outside the fitted model contract." };
  }
  if (position.inning > 1 && position.format !== "Test" && position.target === null) {
    return { kind: "unavailable", reason: "The chase target is unknown at this event." };
  }
  const x = encode(position, model.prior);
  if (x.some(value => !Number.isFinite(value))) return { kind: "unavailable", reason: "The position contains an invalid feature." };
  const z = x.map((value, i) => Math.max(-7, Math.min(7, (value - model.center[i]!) / model.scale[i]!)));
  const activations = multiply(z, model.weights[0], model.weights[1]);
  if (activations.some(value => !Number.isFinite(value))) {
    return { kind: "unavailable", reason: "The model produced a non-finite hidden activation." };
  }
  const hidden = activations.map(v => Math.max(0, v));
  const y = multiply(hidden, model.weights[2], model.weights[3]);
  if (y.some(value => !Number.isFinite(value))) {
    return { kind: "unavailable", reason: "The model produced a non-finite output." };
  }
  const logits = y.slice(0, 5);
  const peak = Math.max(...logits);
  // Center first so scaling cannot overflow the largest logit.
  const mass = logits.map(value => Math.exp((value - peak) / model.temperature));
  const sum = mass.reduce((a, b) => a + b, 0);
  const probabilities = mass.map(p => p / sum);
  const bands = model.bands.map(offset => Math.max(position.runs, Math.round(y[5]! * 100 + position.runs + offset)));
  if (bands.some(value => !Number.isSafeInteger(value))) {
    return { kind: "unavailable", reason: "The forecast run bands are outside the representable score range." };
  }
  const notes = ["Held-out calibration uses archived men's internationals."];
  if (position.format === "Test") notes.push("The Test horizon uses balls played. Session time was unavailable in training.");
  if (!position.batter || !position.bowler) notes.push("Unobserved roles use format priors.");
  return { kind: "model", probabilities, bands, model: model.identity, notes };
}
