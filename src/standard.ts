import { integer, requireRule } from "./units.js";

export const standardIdentity = Object.freeze({
  edition: "icc-standard-2002",
  sourceSha256: "f0ba6e3077d15a100f37c6cc84969a6ee7c5e8fa5cf4f5e546c6b6bb04bf032e",
  rowsSha256: "38be7e274216d6fdb239735b6d1c498295f7e8cba5b32bdfdc2f919dae7d1830",
});
export type RatingClass = "full-member" | "other-icc";
export type ResourceLookup = (ballsRemaining: number, wickets: number) => number;

export async function importStandard(value: unknown): Promise<ResourceLookup> {
  requireRule(typeof value === "object" && value !== null, "table", "The import must be a table object.");
  const table = value as Record<string, unknown>;
  requireRule(table.edition === standardIdentity.edition && table.sourceSha256 === standardIdentity.sourceSha256
    && table.rowsSha256 === standardIdentity.rowsSha256, "table", "Unsupported ICC table edition or checksum.");
  const rows = table.rows;
  requireRule(Array.isArray(rows) && rows.length === 301, "table", "The ICC table must contain 301 legal-ball rows.");
  const checked = rows.map((row: unknown): number[] => {
    requireRule(Array.isArray(row) && row.length === 10, "table", "An ICC table row must contain ten wicket columns.");
    return row.map(value => integer(value, "Resource in tenths of one percent", 0, 1000));
  });
  const bytes = new TextEncoder().encode(JSON.stringify(checked));
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)))
    .map(byte => byte.toString(16).padStart(2, "0")).join("");
  requireRule(digest === standardIdentity.rowsSha256, "table", "The resource values differ from the pinned ICC import.");
  return (ballsRemaining, wickets) => {
    integer(ballsRemaining, "Remaining legal balls", 0, 300);
    integer(wickets, "Wickets", 0, 10);
    return wickets === 10 ? 0 : checked[ballsRemaining]![wickets]!;
  };
}

export interface Cut {
  balls: number;
  wickets: number;
  newLimit: number;
  ended: boolean;
}

export interface ResourceStep extends Cut {
  oldLimit: number;
  before: number;
  after: number;
  lost: number;
  available: number;
}

export interface ResourceLedger {
  start: number;
  limit: number;
  available: number;
  steps: ResourceStep[];
}

export function resourceLedger(lookup: ResourceLookup, startingLimit: number, cuts: readonly Cut[]): ResourceLedger {
  const start = lookup(integer(startingLimit, "Starting allocation", 1, 300), 0);
  let limit = startingLimit;
  let available = start;
  let previousBalls = 0;
  let previousWickets = 0;
  let terminated = false;
  const steps: ResourceStep[] = [];
  for (const cut of cuts) {
    requireRule(!terminated, "cut", "An innings cannot be cut after it has ended.");
    integer(cut.balls, "Balls at suspension", previousBalls, limit);
    integer(cut.wickets, "Wickets at suspension", previousWickets, 9);
    integer(cut.newLimit, "New allocation", cut.balls, limit);
    requireRule(cut.newLimit < limit || cut.ended, "cut", "The allocation must shrink at a cut.");
    requireRule(cut.ended ? cut.newLimit === cut.balls : cut.newLimit > cut.balls,
      "cut", "A terminated innings has no balls left. A resumption needs balls left.");
    const before = lookup(limit - cut.balls, cut.wickets);
    const after = lookup(cut.newLimit - cut.balls, cut.wickets);
    const lost = before - after;
    available -= lost;
    requireRule(lost >= 0 && available >= 0, "cut", "The interruption history implies invalid resource availability.");
    steps.push({ ...cut, oldLimit: limit, before, after, lost, available });
    limit = cut.newLimit;
    previousBalls = cut.balls;
    previousWickets = cut.wickets;
    terminated = cut.ended;
  }
  return { start, limit, available, steps };
}

export interface StandardTarget {
  branch: "ratio" | "equal" | "g50";
  score: number;
  r1: number;
  r2: number;
  numerator: number;
  denominator: number;
  g50: number;
  penalty: number;
  par: number;
  target: number;
}

export function standardTarget(score: number, r1: number, r2: number, rating: RatingClass, penalty = 0): StandardTarget {
  integer(score, "First innings runs", 0, 99_999);
  integer(r1, "First innings resources", 1, 1000);
  integer(r2, "Second innings resources", 0, 1000);
  integer(penalty, "Target penalty increment", 0, 9999);
  requireRule(rating === "full-member" || rating === "other-icc", "g50", "Select the ICC G50 class.");
  const g50 = rating === "full-member" ? 245 : 200;
  const branch = r2 < r1 ? "ratio" : r2 === r1 ? "equal" : "g50";
  const denominator = branch === "ratio" ? r1 : 1000;
  const numerator = branch === "ratio" ? score * r2 : score * 1000 + (r2 - r1) * g50;
  const par = Math.floor(numerator / denominator) + penalty;
  return { branch, score, r1, r2, numerator, denominator, g50, penalty, par, target: par + 1 };
}
