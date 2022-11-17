import type { Event, MatchConfig, MatchState } from "./match-types.js";
import type { Position } from "./replay.js";
import { Session } from "./session.js";
import { active, aggregate } from "./match.js";
import type { ResourceLookup } from "./standard.js";
import { other } from "./units.js";

export function apply(session: Session, event: Event): void {
  session.apply({ kind: "append", event });
}

function reconstructedSpan(session: Session, balls: number, runs: number, wickets: number): void {
  for (let i = 0; i < balls; i++) {
    const wicketIndex = i >= balls - wickets;
    const scoringBalls = balls - wickets;
    const bat = wicketIndex ? 0 : Math.floor((i + 1) * runs / scoringBalls) - Math.floor(i * runs / scoringBalls);
    apply(session, { type: "delivery", bat, ...(wicketIndex ? { wicket: { kind: "bowled" } } : {}) });
  }
}

export function officialExampleFour(lookup?: ResourceLookup): { session: Session; steps: number[] } {
  const config: MatchConfig = {
    version: 1, profile: "icc-men-odi-2026-10", competition: "ICC Standard Edition example 4",
    venue: "Worked example", teams: [{ name: "Team 1", squad: [], eleven: [] }, { name: "Team 2", squad: [], eleven: [] }],
    first: 0, limit: 300, method: "standard", rating: "full-member",
    source: { kind: "worked-example", reference: "ICC Duckworth/Lewis methodology, examples 3 and 4. Delivery sequence reconstructed from published checkpoints." },
  };
  const session = new Session(config, lookup);
  apply(session, { type: "start" });
  reconstructedSpan(session, 300, 250, 0);
  apply(session, { type: "start" });
  reconstructedSpan(session, 72, 40, 1);
  const steps = [session.count];
  if (!lookup) return { session, steps };
  apply(session, { type: "cut", limit: 240, end: false, note: "Example 3: ten overs removed." });
  steps.push(session.count);
  reconstructedSpan(session, 60, 58, 2);
  apply(session, { type: "cut", limit: 228, end: false, note: "Example 4: two more overs removed." });
  steps.push(session.count);
  reconstructedSpan(session, 50, 56, 3);
  apply(session, { type: "stop", reason: "Rain ended the match." });
  steps.push(session.count);
  return { session, steps };
}

export function positionAt(session: Session, cursor: number, state: MatchState): Position {
  const innings = active(state);
  const side = innings?.side ?? state.config.first;
  const terminal = state.outcome?.kind === "win" ? state.outcome.winner
    : state.outcome?.kind === "draw" ? 2 : state.outcome?.kind === "tie" ? 3
    : state.outcome?.kind === "no result" ? 4 : undefined;
  const recent = [];
  for (let i = cursor - 1; i >= 0 && recent.length < 12; i--) {
    const event = session.event(i);
    if (event.type === "start") break;
    if (event.type !== "delivery") continue;
    recent.unshift({ runs: event.bat + Object.values(event.extras ?? {}).reduce((sum, n) => sum + n, 0), wicket: Number(!!event.wicket) });
  }
  const knownLimit = innings?.limit ?? state.config.limit;
  const unsupported = state.profile.category === "women" ? "The fitted cohort is men’s internationals."
    : innings?.superOver ? "Calibration excludes Super Overs."
    : state.profile.format !== "Test" && (knownLimit !== state.profile.formatLimit || state.target?.revision === "official")
      ? "The reduced allocation or manually revised target lacks calibrated historical timing."
      : undefined;
  return {
    format: state.profile.format, category: state.profile.category, names: [state.teams[0].name, state.teams[1].name], venue: state.config.venue,
    inning: Math.max(1, state.innings.length), side, runs: innings?.runs ?? 0, wickets: innings?.wickets ?? 0,
    balls: innings?.balls ?? 0, limit: knownLimit ?? 2700, target: state.target?.win ?? null,
    lead: aggregate(state, side) - aggregate(state, other(side)),
    elapsed: state.innings.reduce((sum, item) => sum + item.balls, 0), recent,
    batter: innings?.batter ?? null, partner: innings?.nonStriker ?? null, bowler: innings?.bowler ?? null,
    ...(unsupported ? { unsupported } : {}), ...(terminal === undefined ? {} : { terminal }),
  };
}
