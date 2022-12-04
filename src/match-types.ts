import type { ProfileId, Side, Profile } from "./profiles.js";
import type { Cut, RatingClass, StandardTarget } from "./standard.js";

export interface Team {
  name: string;
  squad: string[];
  eleven: string[];
}

export interface MatchConfig {
  version: 1;
  profile: ProfileId;
  competition: string;
  venue: string;
  teams: [Team, Team];
  first: Side;
  groupWinner?: Side;
  toss?: { winner: Side; decision: "bat" | "field" };
  limit: number | null;
  method: "standard" | "manual";
  rating: RatingClass;
  source: { kind: "manual" | "worked-example" | "archive"; reference: string };
}

export const dismissals = ["bowled", "caught", "caught and bowled", "lbw", "stumped", "run out",
  "hit wicket", "hit the ball twice", "obstructing the field", "timed out", "retired out", "retired hurt"] as const;
export type Dismissal = typeof dismissals[number];
export const extras = ["wide", "noBall", "bye", "legBye", "penalty"] as const;
export type Extra = typeof extras[number];
export type Extras = Partial<Record<Extra, number>>;

export interface Delivery {
  type: "delivery";
  bat: number;
  extras?: Extras;
  batter?: string;
  nonStriker?: string;
  bowler?: string;
  wicket?: { kind: Dismissal; player?: string };
  boundary?: boolean;
}

export type Event = Delivery
  | { type: "start"; limit?: number }
  | { type: "followOn" }
  | { type: "close"; reason: "declared" | "forfeited" }
  | { type: "cut"; limit: number; end: boolean; note: string }
  | { type: "official"; value: number; purpose: "target" | "stopped-par"; source: string }
  | { type: "stop"; reason: string }
  | { type: "tiebreakUnavailable"; reason: string }
  | { type: "clock"; day: number; session: 1 | 2 | 3; minutes: number; note: string }
  | { type: "penalty"; side: Side; runs: number; note: string }
  | { type: "retire"; kind: "retired out" | "retired hurt" | "timed out"; player: string }
  | { type: "return"; player: string }
  | { type: "bowlerChange"; reason: string }
  | { type: "reserve"; reason: string }
  | { type: "lineup"; side: Side; eleven: string[]; source: string }
  | { type: "replacement"; side: Side; out: string; player: string; batting: boolean; bowling: boolean; note: string };

export type CloseReason = "all out" | "allocation" | "declared" | "forfeited" | "target" | "interrupted";

export interface Innings {
  side: Side;
  superOver: boolean;
  startLimit: number | null;
  limit: number | null;
  runs: number;
  wickets: number;
  balls: number;
  attempts: number;
  batRuns: number;
  extras: Record<Extra, number>;
  closing: CloseReason | null;
  cuts: Cut[];
  bowling: Record<string, number>;
  bowler: string | null;
  overBowler: string | null;
  previousOverBowlers: string[];
  overBowlers: string[];
  oversCharged: Record<string, number>;
  battersSeen: string[];
  batter: string | null;
  nonStriker: string | null;
  outs: string[];
  retired: string[];
  freeHit: boolean;
}

export interface Target {
  revision: "ordinary" | "standard" | "official";
  win: number;
  par: number;
  source: string;
  calculation?: StandardTarget;
}

export type Outcome = { kind: "win"; winner: Side; margin: number; unit: "runs" | "wickets" | "innings and runs"; via: "regulation" | "rain" | "super over" }
  | { kind: "draw" | "tie" | "no result"; reason: string };

export interface MatchState {
  config: MatchConfig;
  profile: Profile;
  innings: Innings[];
  followOn: boolean;
  matchStartDay: number | null;
  clock: { day: number; session: 1 | 2 | 3; minutes: number; note: string } | null;
  teams: [Team, Team];
  lineupSources: [{ event: number; source: string } | null, { event: number; source: string } | null];
  restrictions: Record<string, { batting: boolean; bowling: boolean }>;
  pendingPenalty: [number, number];
  chasePenalty: number;
  target: Target | null;
  stoppedPar: Target | null;
  reserveUsed: boolean;
  reserveUndo: { limit: number; cutCount: number; target: Target | null } | null;
  competitionResult: { kind: "advances"; side: Side } | { kind: "joint winners" } | null;
  waiting: "start" | "play" | "target" | "stopped-par" | "super-over" | "result";
  outcome: Outcome | null;
  sequence: number;
}
