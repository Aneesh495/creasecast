import { scoreDelivery } from "./delivery.js";
import type { CloseReason, Event, Innings, MatchConfig, MatchState, Outcome, Target, Team } from "./match-types.js";
import { followOnThreshold, profile } from "./profiles.js";
import type { Side } from "./profiles.js";
import { resourceLedger, standardTarget, standardIdentity } from "./standard.js";
import type { ResourceLookup } from "./standard.js";
import { integer, label, other, requireRule } from "./units.js";

function validateTeam(team: Team): Team {
  requireRule(typeof team === "object" && !!team && Array.isArray(team.squad) && Array.isArray(team.eleven),
    "team", "Enter both squad and XI as player lists.");
  const squad = team.squad.map(name => label(name, "player"));
  const eleven = team.eleven.map(name => label(name, "player"));
  requireRule(squad.length <= 40 && (eleven.length === 0 || eleven.length === 11),
    "team", "Enter exactly 11 players for a confirmed XI. Leave it empty when it is unknown.");
  requireRule(new Set(squad).size === squad.length && new Set(eleven).size === eleven.length, "team", "A team cannot list a player twice.");
  requireRule(!squad.length || eleven.every(name => squad.includes(name)), "team", "Every member of the XI must be in the listed squad.");
  return { name: label(team.name, "team name"), squad, eleven };
}

export function newMatch(config: MatchConfig): MatchState {
  requireRule(config?.version === 1 && Array.isArray(config.teams) && config.teams.length === 2,
    "schema", "A version 1 match requires two teams.");
  const rules = profile(config.profile);
  const teams: [Team, Team] = [validateTeam(config.teams[0]), validateTeam(config.teams[1])];
  requireRule(teams[0].name !== teams[1].name, "team", "Team names must be different.");
  requireRule([...teams[0].squad, ...teams[0].eleven].every(name => ![...teams[1].squad, ...teams[1].eleven].includes(name)),
    "team", "A player cannot be listed on both teams.");
  const first = integer(config.first, "First batting team", 0, 1) as Side;
  if (config.groupWinner !== undefined) {
    requireRule(rules.tournament === "t20-semifinal", "competition", "Group placing applies to a World Cup semi-final.");
    integer(config.groupWinner, "Super Eights group winner", 0, 1);
  }
  requireRule(!rules.tournament || config.method === "manual", "method", "Use the World Cup match officials' published figures.");
  if (config.toss) {
    integer(config.toss.winner, "Toss winner", 0, 1);
    requireRule(["bat", "field"].includes(config.toss.decision), "toss", "Record the toss decision as bat or field.");
    requireRule(first === (config.toss.decision === "bat" ? config.toss.winner : other(config.toss.winner)),
      "toss", "The batting order contradicts the toss.");
  }
  if (rules.formatLimit === null) {
    requireRule(config.limit === null && config.method === "manual", "test", "Tests have no overs allocation or DLS.");
  } else {
    const limit = integer(config.limit, "Start allocation", rules.chaseMinimum, rules.formatLimit);
    requireRule(limit % 6 === 0, "overs", "A starting allocation must be a whole number of overs.");
  }
  requireRule(config.method === "standard" || config.method === "manual", "method", "Unknown interruption method.");
  requireRule(config.rating === "full-member" || config.rating === "other-icc", "g50", "Unknown G50 class.");
  requireRule(config.method !== "standard" || rules.category !== "women" || config.rating === "other-icc",
    "g50", "The ICC Standard Edition uses G50 = 200 for women’s internationals.");
  requireRule(config.source && ["manual", "worked-example", "archive"].includes(config.source.kind), "source", "Unknown scoring source.");
  label(config.source.reference, "source reference", 500);
  return {
    config: { ...structuredClone(config), competition: label(config.competition, "competition"), venue: label(config.venue, "venue"), teams: structuredClone(teams) },
    profile: rules, innings: [], followOn: false, matchStartDay: null, clock: null, teams,
    lineupSources: teams.map(team => team.eleven.length ? {event:0,source:"Match setup"} : null) as MatchState["lineupSources"],
    restrictions: Object.create(null), pendingPenalty: [0, 0], chasePenalty: 0,
    target: null, stoppedPar: null, reserveUsed: false, reserveUndo: null, competitionResult: null, waiting: "start", outcome: null, sequence: 0,
  };
}

export function active(state: MatchState): Innings | undefined {
  return state.innings.at(-1);
}

export function aggregate(state: MatchState, side: Side): number {
  return state.innings.filter(innings => !innings.superOver && innings.side === side).reduce((runs, innings) => runs + innings.runs, 0);
}

function nextSide(state: MatchState): Side {
  const { first } = state.config;
  const count = state.innings.length;
  if (count < 2) return count === 0 ? first : other(first);
  if (state.profile.format === "Test") return count === (state.followOn ? 3 : 2) ? first : other(first);
  if (count === 2) return other(first);
  return count % 2 === 0 ? active(state)!.side : other(active(state)!.side);
}

function lineup(state: MatchState, side: Side, role: "batting" | "bowling"): string[] {
  const names = state.teams[side].eleven;
  return names.filter(name => !Object.hasOwn(state.restrictions, name) || state.restrictions[name]![role]);
}

function commitOutcome(state: MatchState, outcome: Outcome): void {
  state.outcome = outcome;
  if (state.profile.tournament === "t20-semifinal") {
    const advances = outcome.kind === "win" ? outcome.winner : state.config.groupWinner;
    state.competitionResult = advances === undefined ? null : {kind:"advances",side:advances};
  } else if (state.profile.tournament === "t20-final" && outcome.kind !== "win") {
    state.competitionResult = {kind:"joint winners"};
  }
  state.waiting = "result";
}

function win(state: MatchState, winner: Side, margin: number, unit: "runs" | "wickets" | "innings and runs", via: "regulation" | "rain" | "super over"): void {
  commitOutcome(state, { kind: "win", winner, margin, unit, via });
}

function concludeTest(state: MatchState, innings: Innings): void {
  const side = innings.side;
  const opposing = other(side);
  const runs = aggregate(state, side);
  const against = aggregate(state, opposing);
  const sideCount = state.innings.filter(item => item.side === side).length;
  const opposingCount = state.innings.length - sideCount;
  if (innings.closing === "target") {
    win(state, side, 10 - innings.wickets, "wickets", "regulation");
  } else if (sideCount === 2 && runs < against) {
    win(state, opposing, against - runs, opposingCount === 1 ? "innings and runs" : "runs", "regulation");
  } else if (sideCount === 2 && opposingCount === 2 && runs === against) {
    commitOutcome(state, { kind: "tie", reason: "Both sides completed their innings with equal aggregate scores." });
  }
}

function decideLimited(state: MatchState, innings: Innings, par: number, rain: boolean): void {
  const via = rain ? "rain" : innings.superOver ? "super over" : "regulation";
  if (innings.runs > par) {
    win(state, innings.side, rain ? innings.runs - par : (innings.superOver ? 2 : 10) - innings.wickets,
      rain ? "runs" : "wickets", via);
  } else if (innings.runs < par) {
    win(state, other(innings.side), par - innings.runs, "runs", via);
  } else if (!rain && state.profile.superOvers) {
    state.waiting = "super-over";
  } else {
    commitOutcome(state, { kind: "tie", reason: rain ? "The chase finished level with the stopped-game par." : "Regulation scores are level." });
  }
}

function chaseTarget(state: MatchState, innings: Innings, lookup: ResourceLookup | undefined, stopped = false): Target | null {
  const first = state.innings[0]!;
  if (!stopped && first.cuts.length === 0 && innings.cuts.length === 0 && first.startLimit === innings.startLimit) {
    const par = first.runs + state.chasePenalty;
    return { revision: "ordinary", win: par + 1, par, source: "Regulation score" };
  }
  if (!lookup || state.config.method !== "standard") return null;
  const resourceOne = resourceLedger(lookup, first.startLimit!, first.cuts).available;
  const resourceTwo = resourceLedger(lookup, innings.startLimit!, innings.cuts).available;
  if (resourceOne === 0) return null;
  const calculation = standardTarget(first.runs, resourceOne, resourceTwo, state.config.rating, state.chasePenalty);
  return { revision: "standard", win: calculation.target, par: calculation.par, source: standardIdentity.edition, calculation };
}

function finish(state: MatchState, innings: Innings, closing: CloseReason): void {
  innings.closing = closing;
  state.waiting = "start";
  if (state.profile.format === "Test") {
    concludeTest(state, innings);
  } else if (state.target && state.innings.length % 2 === 0) {
    decideLimited(state, innings, state.target.par, false);
  }
}

function recalculateEnd(state: MatchState, innings: Innings): void {
  const maxWickets = innings.superOver ? 2 : 10;
  const currentRoster = lineup(state, innings.side, "batting");
  const allOut = innings.wickets >= maxWickets || (!innings.superOver && currentRoster.length > 0
    && currentRoster.filter(name => !innings.outs.includes(name) && !innings.retired.includes(name)).length < 2);
  if (state.target && innings.runs >= state.target.win) {
    finish(state, innings, "target");
  } else if (allOut) {
    finish(state, innings, "all out");
  } else if (innings.limit !== null && innings.balls >= innings.limit) {
    finish(state, innings, "allocation");
  }
}

function start(state: MatchState, event: Extract<Event, { type: "start" }>, lookup: ResourceLookup | undefined): void {
  requireRule(state.waiting === "start" || state.waiting === "super-over", "start", "Finish the current innings or record the missing target first.");
  const side = nextSide(state);
  const count = state.innings.length;
  const superOver = state.profile.format !== "Test" && count >= 2;
  const previous = active(state);
  state.reserveUndo = null;
  const initial = state.config.limit;
  let limit: number | null = null;
  state.target = null;
  if (state.profile.format === "Test") {
    requireRule(event.limit === undefined && count < 4, "start", "Tests have up to four innings and no delivery allocation.");
    const oppositionInnings = state.innings.filter(item => item.side === other(side)).length;
    if (oppositionInnings === 2) {
      const par = aggregate(state, other(side)) - aggregate(state, side);
      state.target = { revision: "ordinary", win: par + 1, par, source: "Test aggregate" };
    }
  } else if (superOver) {
    requireRule(event.limit === undefined, "start", "A Super Over has six legal balls.");
    limit = 6;
    if (count % 2 === 1) {
      state.target = { revision: "ordinary", win: previous!.runs + 1, par: previous!.runs, source: "Super Over" };
    }
  } else {
    const max = previous && previous.closing !== "all out" ? Math.floor(previous.limit! / 6) * 6 : initial!;
    limit = integer(event.limit ?? max, "Innings allocation", state.profile.chaseMinimum, max);
    requireRule(limit % 6 === 0, "overs", "At innings start use complete overs.");
    requireRule(count !== 0 || limit === initial, "start", "Set the initial allocation in match setup.");
  }
  const pending = state.pendingPenalty[side];
  const innings: Innings = { side, superOver, startLimit: limit, limit, runs: pending, wickets: 0, balls: 0,
    attempts: 0, batRuns: 0, extras: { wide: 0, noBall: 0, bye: 0, legBye: 0, penalty: pending },
    closing: null, cuts: [], bowling: Object.create(null), bowler: null, overBowler: null,
    previousOverBowlers: [], overBowlers: [], oversCharged: Object.create(null), battersSeen: [], batter: null, nonStriker: null, outs: [], retired: [], freeHit: false };
  state.pendingPenalty[side] = 0;
  state.innings.push(innings);
  state.waiting = "play";
  if (count === 1 && !superOver && state.profile.format !== "Test") {
    state.target = chaseTarget(state, innings, lookup);
    if (!state.target) state.waiting = "target";
  }
  if (state.waiting === "play") recalculateEnd(state, innings);
}

function rainCut(state: MatchState, event: Extract<Event, { type: "cut" }>, lookup: ResourceLookup | undefined): void {
  const innings = active(state);
  requireRule(state.waiting === "play" && innings && innings.limit !== null && !innings.superOver, "cut", "A cut requires a limited-overs innings in progress.");
  label(event.note, "interruption reason", 500);
  requireRule(typeof event.end === "boolean", "cut", "Specify whether play resumes.");
  const floor = event.end ? innings.balls : Math.max(state.profile.chaseMinimum, innings.balls + 1);
  const limit = integer(event.limit, "Revised allocation", floor, event.end ? innings.balls : innings.limit - 1);
  if (!event.end) requireRule((innings.limit - limit) % 6 === 0, "cut", "Change the current allocation by whole overs.");
  if (!event.end && !state.reserveUndo && ["t20-semifinal", "t20-final"].includes(state.profile.tournament ?? "")) {
    state.reserveUndo = {limit:innings.limit,cutCount:innings.cuts.length,target:state.target ? structuredClone(state.target) : null};
  }
  innings.cuts.push({ balls: innings.balls, wickets: innings.wickets, newLimit: limit, ended: event.end });
  innings.limit = limit;
  if (state.innings.length === 1) {
    if (event.end) finish(state, innings, "interrupted");
    return;
  }
  if (event.end) {
    innings.closing = "interrupted";
    if (innings.balls < state.profile.chaseMinimum) {
      commitOutcome(state, { kind: "no result", reason: "The chase ended below the minimum legal-ball threshold." });
      return;
    }
    state.stoppedPar = chaseTarget(state, innings, lookup, true);
    if (state.stoppedPar) decideLimited(state, innings, state.stoppedPar.par, true);
    else state.waiting = "stopped-par";
  } else {
    state.target = chaseTarget(state, innings, lookup);
    if (state.target) recalculateEnd(state, innings);
    else state.waiting = "target";
  }
}

function enterOfficial(state: MatchState, event: Extract<Event, { type: "official" }>): void {
  const innings = active(state);
  requireRule(state.profile.format !== "Test" && innings && !innings.superOver && state.innings.length === 2,
    "official", "External DLS values require a limited-overs chase.");
  const source = label(event.source, "official source or scorer reference", 500);
  if (event.purpose === "target") {
    requireRule(state.waiting === "target" || state.waiting === "play", "official", "The target can only be entered for a chase in progress.");
    const value = integer(event.value, "Target to win", 1);
    state.target = { revision: "official", win: value, par: value - 1, source };
    state.waiting = "play";
    recalculateEnd(state, innings);
  } else {
    requireRule(event.purpose === "stopped-par" && state.waiting === "stopped-par", "official", "A stopped-game par requires a qualifying abandoned chase.");
    const value = integer(event.value, "Stopped-game par", 0, 99_999);
    state.stoppedPar = { revision: "official", win: value + 1, par: value, source };
    decideLimited(state, innings, value, true);
  }
}

function enterClock(state: MatchState, event: Extract<Event, { type: "clock" }>): void {
  requireRule(state.profile.format === "Test", "clock", "Session clocks are for Tests.");
  integer(event.day, "Test day", 1, state.profile.scheduledDays);
  integer(event.session, "Session", 1, 3);
  integer(event.minutes, "Estimated minutes remaining", 0, 2400);
  requireRule(!state.clock || event.day > state.clock.day || (event.day === state.clock.day && event.session >= state.clock.session),
    "clock", "The Test clock cannot move to an earlier session.");
  state.clock = { day: event.day, session: event.session, minutes: event.minutes, note: label(event.note, "clock reference", 500) };
}

function recordLineup(state: MatchState, event: Extract<Event, { type: "lineup" }>): void {
  const side = integer(event.side, "Team", 0, 1) as Side;
  requireRule(!state.lineupSources[side], "lineup", "This XI is already confirmed. Use a documented replacement.");
  const source = label(event.source, "lineup reference", 500);
  const team = validateTeam({ ...state.teams[side], eleven:event.eleven });
  requireRule(team.eleven.length === 11, "lineup", "Confirm all eleven players.");
  const opposition = state.teams[other(side)];
  requireRule(team.eleven.every(player => ![...opposition.eleven, ...opposition.squad].includes(player)),
    "lineup", "A player cannot be listed on both teams.");
  const observed = new Set(state.innings.flatMap(innings =>
    innings.side === side ? [...innings.battersSeen, ...innings.outs, ...innings.retired] : Object.keys(innings.bowling)));
  requireRule([...observed].every(player => team.eleven.includes(player)),
    "lineup", "The XI conflicts with a player already recorded in this match.");
  state.teams[side] = team;
  state.lineupSources[side] = {event:state.sequence + 1,source};
}

function replacePlayer(state: MatchState, event: Extract<Event, { type: "replacement" }>): void {
  const side = integer(event.side, "Team", 0, 1) as Side;
  label(event.note, "replacement authority", 500);
  const team = state.teams[side];
  const leaving = label(event.out, "outgoing player");
  const joining = label(event.player, "incoming player");
  requireRule(team.eleven.includes(leaving) && !state.teams.some(item => item.eleven.includes(joining)),
    "replacement", "The outgoing player must be in the XI and the replacement must be unused.");
  requireRule(!state.teams[other(side)].squad.includes(joining), "replacement", "The replacement cannot be listed for the other side.");
  requireRule(typeof event.batting === "boolean" && typeof event.bowling === "boolean", "replacement", "Record batting and bowling eligibility.");
  team.eleven[team.eleven.indexOf(leaving)] = joining;
  if (!team.squad.includes(joining)) team.squad.push(joining);
  Object.defineProperty(state.restrictions, joining, { value: { batting: event.batting, bowling: event.bowling }, enumerable: true, configurable: true });
  for (const innings of state.innings.filter(item => item.side === side)) {
    if (innings.outs.includes(leaving)) innings.outs.push(joining);
    if (innings.retired.includes(leaving)) innings.retired.push(joining);
  }
}

function penalty(state: MatchState, event: Extract<Event, { type: "penalty" }>): void {
  requireRule(state.waiting === "play", "penalty", "A penalty requires an active innings.");
  const innings = active(state)!;
  const side = integer(event.side, "Awarded side", 0, 1) as Side;
  integer(event.runs, "Penalty runs", 5, 25);
  requireRule(event.runs % 5 === 0, "penalty", "Use five-run awards.");
  label(event.note, "penalty reason", 500);
  if (side === innings.side) {
    innings.runs += event.runs;
    innings.extras.penalty += event.runs;
    recalculateEnd(state, innings);
  } else if (state.profile.format !== "Test" && state.innings.length === 2) {
    state.chasePenalty += event.runs;
    if (state.target) {
      const target = state.target;
      target.par += event.runs;
      target.win += event.runs;
      if (target.calculation) {
        target.calculation.par += event.runs;
        target.calculation.target += event.runs;
        target.calculation.penalty += event.runs;
      }
    }
  } else {
    state.pendingPenalty[side] += event.runs;
  }
}

export function advance(previous: MatchState, event: Event, lookup?: ResourceLookup): MatchState {
  requireRule(previous.outcome === null, "terminal", "The match has ended. Correct the earlier event to reopen it.");
  requireRule(event && typeof event === "object", "event", "Enter a valid scoring event.");
  const state = structuredClone(previous);
  const innings = active(state);
  switch (event.type) {
    case "start":
      start(state, event, lookup);
      break;
    case "delivery": {
      requireRule(state.waiting === "play" && innings, "delivery", "Start an innings and supply any required target before scoring.");
      if (innings.superOver) {
        const earlier = state.innings.slice(2, -1);
        const sameSide = earlier.filter(item => item.side === innings.side);
        const dismissed = sameSide.flatMap(item => item.outs);
        requireRule(![event.batter, event.nonStriker].some(name => name && dismissed.includes(name)),
          "super-over", "A batter dismissed in an earlier Super Over cannot bat again.");
        const previousBowlers = sameSide.at(-1)?.overBowlers ?? [];
        const former = sameSide.at(-1)?.bowler;
        requireRule(!event.bowler || (event.bowler !== former && !previousBowlers.includes(event.bowler)),
          "super-over", "The bowler used in the previous Super Over must change.");
      }
      scoreDelivery(innings, event, lineup(state, innings.side, "batting"), lineup(state, other(innings.side), "bowling"));
      state.reserveUndo = null;
      state.matchStartDay ??= state.clock?.day ?? 1;
      recalculateEnd(state, innings);
      break;
    }
    case "cut":
      rainCut(state, event, lookup);
      break;
    case "official":
      enterOfficial(state, event);
      break;
    case "clock":
      enterClock(state, event);
      break;
    case "followOn": {
      requireRule(state.profile.format === "Test" && state.innings.length === 2 && state.waiting === "start" && !state.followOn,
        "follow-on", "The follow-on can only be enforced after both first innings.");
      const lead = aggregate(state, state.config.first) - aggregate(state, other(state.config.first));
      const threshold = followOnThreshold(state.profile.scheduledDays, state.matchStartDay ?? 1);
      requireRule(lead >= threshold, "follow-on", `The required first-innings lead is ${threshold} runs.`);
      state.followOn = true;
      break;
    }
    case "close":
      requireRule(state.profile.format === "Test" && state.waiting === "play" && innings, "close", "Only an active Test innings can be declared or forfeited.");
      requireRule(state.innings.length < 4, "close", "The final Test innings cannot be declared or forfeited.");
      requireRule(event.reason === "declared" || (event.reason === "forfeited" && innings.attempts === 0 && innings.wickets === 0),
        "close", "Forfeit before any play or declare a Test innings.");
      finish(state, innings, event.reason);
      break;
    case "retire": {
      requireRule(state.waiting === "play" && innings, "retire", "A retirement requires an active innings.");
      const player = label(event.player, "batter");
      const roster = lineup(state, innings.side, "batting");
      requireRule(!roster.length || roster.includes(player), "retire", "This batter is outside the XI.");
      requireRule(![...innings.outs, ...innings.retired].includes(player), "retire", "This batter is already out or retired.");
      if (event.kind === "retired hurt") innings.retired.push(player);
      else {
        requireRule(event.kind === "retired out" || event.kind === "timed out", "dismissal", "Unknown off-ball dismissal.");
        innings.wickets += 1;
        innings.outs.push(player);
      }
      recalculateEnd(state, innings);
      break;
    }
    case "return":
      requireRule(state.waiting === "play" && innings && innings.retired.includes(event.player), "return", "Record a retirement before recording a return.");
      innings.retired = innings.retired.filter(name => name !== event.player);
      break;
    case "reserve": {
      requireRule(["t20-semifinal", "t20-final"].includes(state.profile.tournament ?? "") && !state.reserveUsed,
        "reserve", "This profile has no unused reserve day.");
      requireRule(["start", "play", "target", "super-over"].includes(state.waiting), "reserve", "Resolve the outstanding decision before resumption.");
      label(event.reason, "reserve-day resumption source", 500);
      state.reserveUsed = true;
      if (state.reserveUndo && innings) {
        innings.limit = state.reserveUndo.limit;
        innings.cuts.length = state.reserveUndo.cutCount;
        state.target = state.reserveUndo.target;
        state.waiting = state.innings.length === 2 && !state.target ? "target" : "play";
      }
      state.reserveUndo = null;
      break;
    }
    case "bowlerChange":
      requireRule(state.waiting === "play" && innings && innings.overBowler, "bowler", "No current bowler can be changed.");
      label(event.reason, "reason for bowler replacement", 500);
      innings.overBowler = null;
      break;
    case "penalty":
      penalty(state, event);
      break;
    case "lineup":
      recordLineup(state, event);
      break;
    case "replacement":
      replacePlayer(state, event);
      break;
    case "stop": {
      const reason = label(event.reason, "stoppage reason", 500);
      if (state.profile.format === "Test") {
        requireRule(state.clock?.day === state.profile.scheduledDays && state.clock.minutes === 0,
          "clock", "Record the end of scheduled Test time before declaring a draw.");
        commitOutcome(state, { kind: "draw", reason });
      } else {
        requireRule(state.waiting !== "super-over" && state.waiting !== "stopped-par" && !innings?.superOver, "stop", "Use the pending par or Super Over decision.");
        if (innings && state.innings.length === 2 && innings.balls >= state.profile.chaseMinimum) {
          requireRule(state.waiting === "play", "stop", "Enter the current target before ending the chase.");
          rainCut(state, { type: "cut", limit: innings.balls, end: true, note: reason }, lookup);
        } else {
          commitOutcome(state, { kind: "no result", reason });
        }
      }
      break;
    }
    case "tiebreakUnavailable":
      requireRule(state.waiting === "super-over" || (innings?.superOver && state.waiting === "play"), "tie", "No Super Over is pending.");
      commitOutcome(state, { kind: "tie", reason: label(event.reason, "reason that the Super Over could not be completed", 500) });
      break;
    default:
      requireRule(false, "event", "Unknown scoring event kind.");
  }
  state.sequence += 1;
  return state;
}
