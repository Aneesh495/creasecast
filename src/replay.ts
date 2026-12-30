import type { Delivery, Dismissal, Extras } from "./match-types.js";
import type { Category, Format, Side } from "./profiles.js";
import { integer, label, requireRule } from "./units.js";

interface SourceDelivery {
  batter: string;
  non_striker: string;
  bowler: string;
  extras?: { wides?: number; noballs?: number; byes?: number; legbyes?: number; penalty?: number };
  runs: { total: number; batter: number; extras: number };
  wickets?: { player_out: string; kind: string }[];
}

interface SourceInnings {
  team: string;
  overs?: { over: number; deliveries: SourceDelivery[] }[];
  penalty_runs?: { pre?: number; post?: number };
  super_over?: boolean;
  declared?: boolean;
  forfeited?: boolean;
  target?: { runs: number; overs: number };
  miscounted_overs?: Record<string, { balls: number }>;
}

interface Archive {
  id: number;
  cricsheet: {
    meta: { data_version: string; revision: number };
    info: {
      dates: string[];
      teams: [string, string];
      venue?: string;
      team_type: string;
      match_type: "Test" | "ODI" | "T20";
      balls_per_over: number;
      gender: string;
      overs?: number;
      outcome: { winner?: string; eliminator?: string; bowl_out?: string; result?: string; method?: string; by?: Record<string, number> };
      event?: { name: string };
    };
    innings: SourceInnings[];
  };
}

export interface Position {
  format: Format;
  category?: Category;
  matchDate?: string;
  names: [string, string];
  venue: string;
  inning: number;
  side: Side;
  runs: number;
  wickets: number;
  balls: number;
  limit: number;
  target: number | null;
  lead: number;
  elapsed: number;
  recent: { runs: number; wicket: number }[];
  batter: string | null;
  partner: string | null;
  bowler: string | null;
  unsupported?: string;
  terminal?: number;
}

export interface ReplayEvent {
  kind: "start" | "delivery" | "penalty" | "result";
  text: string;
  delivery?: Delivery;
  position: Position;
}

export interface Replay {
  id: string;
  source: string;
  format: Format;
  title: string;
  venue: string;
  series: string;
  date: string;
  teams: [string, string];
  frames: ReplayEvent[];
}

const formats = { Test: "Test", ODI: "ODI", T20: "T20I" } as const;

export function importReplay(value: unknown): Replay {
  requireRule(value && typeof value === "object", "archive", "Enter a CreaseCast archive envelope.");
  const bundle = value as Archive;
  const doc = bundle.cricsheet;
  requireRule(doc?.meta && /^1\.[0-3]\.\d+$/.test(doc.meta.data_version) && doc.info && Array.isArray(doc.innings) && doc.innings.length > 0,
    "archive", "Unsupported Cricsheet JSON version or missing innings.");
  const id = String(integer(bundle.id, "Cricsheet match ID", 1, 99_999_999));
  const info = doc.info;
  requireRule(Object.hasOwn(formats, info.match_type) && info.balls_per_over === 6 && info.team_type === "international",
    "archive", "This archive must contain six-ball international cricket.");
  requireRule(Array.isArray(info.teams) && info.teams.length === 2,
    "archive", "The archive is missing match identity fields.");
  const matchDate = Array.isArray(info.dates) ? info.dates[0] : undefined;
  const date = typeof matchDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(matchDate)
    ? new Date(`${matchDate}T00:00:00Z`) : null;
  requireRule(date && Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === matchDate,
    "archive", "The archive must provide a valid match date.");
  const format = formats[info.match_type];
  const teams: [string, string] = [label(info.teams[0], "Team A"), label(info.teams[1], "Team B")];
  requireRule(teams[0] !== teams[1], "archive", "The archive must name two different teams.");
  const teamIndex = (name: unknown) => typeof name === "string" ? teams.indexOf(name.trim()) : -1;
  const category = info.gender === "female" ? "women" : "men";
  const venue = info.venue ?? "Unknown venue";
  const limit = format === "Test" ? 2700 : integer(info.overs ?? (format === "ODI" ? 50 : 20), "Start overs", 1, 50) * 6;
  const adjusted = Boolean(info.outcome?.method) || doc.innings.some(inn => !inn.super_over && inn.target && inn.target.overs !== limit / 6);
  const frames: ReplayEvent[] = [];
  const totals = [0, 0];
  const complete = [0, 0];
  let elapsed = 0;
  for (const [ordinal, innings] of doc.innings.entries()) {
    const side = teamIndex(innings.team);
    requireRule(side === 0 || side === 1, "archive", "An innings names a team outside the match.");
    const opposing: Side = side === 0 ? 1 : 0;
    // A supplied final chase target can also disagree with the ordinary
    // score when no method label or allocation change was archived. We
    // cannot recover the revision timeline from that final value alone.
    const recordedTarget = format !== "Test" && !innings.super_over && ordinal >= 1 && innings.target
      ? integer(innings.target.runs, "Archived target runs", 1, 100_000)
      : undefined;
    const revisedChase = format !== "Test" && ordinal >= 1 &&
      (adjusted || (recordedTarget !== undefined && recordedTarget !== totals[opposing]! + 1));
    let unsupported = innings.super_over ? "Calibration excludes Super Overs."
      : innings.miscounted_overs ? "An umpire over count differs from the legal-ball count."
      : revisedChase ? "The final adjusted target is archived without its revision timeline."
      : info.gender !== "male" ? "The fitted cohort is men's internationals."
      : undefined;
    const inningsLimit = innings.super_over ? info.balls_per_over : limit;
    let target: number | null = null;
    if (!innings.super_over) {
      if (format === "Test" && complete[opposing] === 2) target = totals[opposing]! - totals[side]! + 1;
      else if (format !== "Test" && ordinal === 1 && !revisedChase) target = totals[opposing]! + 1;
    }
    let runs = integer(innings.penalty_runs?.pre ?? 0, "Pre-innings penalties", 0, 999);
    let wickets = 0;
    let balls = 0;
    let recent: Position["recent"] = [];
    let batter: string | null = null;
    let partner: string | null = null;
    let bowler: string | null = null;
    const snapshot = (): Position => ({
      format, category, matchDate: info.dates[0]!, names: teams, venue, inning: ordinal + 1, side, runs, wickets, balls, limit: inningsLimit,
      target, lead: totals[side]! + runs - totals[opposing]!, elapsed,
      recent: recent.slice(), batter, partner, bowler, ...(unsupported ? { unsupported } : {}),
    });
    frames.push({ kind: "start", text: `${teams[side]} begin innings ${ordinal + 1}`, position: snapshot() });
    for (const over of innings.overs ?? []) {
      for (const raw of over.deliveries) {
        requireRule(frames.length < 16_000, "archive", "This match exceeds the local replay limit.");
        const bat = integer(raw.runs?.batter, "Archived batter runs", 0, 36);
        const ext: Extras = {};
        for (const [key, input] of [["wide", "wides"], ["noBall", "noballs"], ["bye", "byes"], ["legBye", "legbyes"], ["penalty", "penalty"]] as const) {
          if (raw.extras?.[input] !== undefined) ext[key] = integer(raw.extras[input], "Archived extras", 0, 36);
        }
        const total = integer(raw.runs.total, "Archived delivery runs", 0, 50);
        const extraRuns = integer(raw.runs.extras, "Archived extra runs", 0, 50);
        requireRule(total === bat + extraRuns && extraRuns === Object.values(ext).reduce((sum, n) => sum + n, 0),
          "archive", "Archived extras and the delivery total disagree.");
        const lost = (raw.wickets ?? []).filter(wicket => wicket.kind !== "retired hurt");
        const counted = !ext.wide && !ext.noBall;
        runs += total;
        balls += Number(counted);
        elapsed += Number(counted);
        wickets += lost.length;
        recent = [...recent.slice(-11), { runs: total, wicket: lost.length }];
        batter = label(raw.batter, "archived striker");
        partner = label(raw.non_striker, "archived non-striker");
        bowler = label(raw.bowler, "archived bowler");
        if (!innings.super_over && format !== "Test" && balls > inningsLimit) unsupported = "Recorded balls exceed the documented starting allocation.";
        const firstWicket = raw.wickets?.[0];
        const delivery: Delivery = { type: "delivery", bat, extras: ext, batter, nonStriker: partner, bowler,
          ...(firstWicket ? { wicket: { kind: firstWicket.kind as Dismissal, player: firstWicket.player_out } } : {}) };
        const text = [`${bowler} to ${batter}`, `${total} ${total === 1 ? "run" : "runs"}`,
          ...(raw.wickets ?? []).map(wicket => `${wicket.player_out} ${wicket.kind}`)].join(" · ");
        frames.push({ kind: "delivery", text, delivery, position: snapshot() });
      }
    }
    if (innings.penalty_runs?.post) {
      runs += integer(innings.penalty_runs.post, "Post-innings penalties", 0, 999);
      frames.push({ kind: "penalty", text: "Archived post-innings penalty", position: snapshot() });
    }
    if (!innings.super_over) {
      totals[side]! += runs;
      complete[side]! += 1;
    }
  }
  const record = info.outcome ?? {};
  for (const awardedTeam of [record.winner, record.eliminator, record.bowl_out]) {
    requireRule(awardedTeam === undefined || teamIndex(awardedTeam) >= 0,
      "archive", "The archived result names a team outside the match.");
  }
  const winner = teamIndex(record.winner ?? record.eliminator ?? record.bowl_out);
  const terminal = winner >= 0 ? winner
    : record.result === "draw" ? 2 : record.result === "tie" ? 3 : record.result === "no result" ? 4 : undefined;
  const position = frames.at(-1)!.position;
  if (terminal !== undefined) {
    const resolution = record.eliminator ? " in the Super Over" : record.bowl_out ? " in the bowl-out" : "";
    const text = winner >= 0 ? `${teams[winner]} won${resolution}` : (record.result ?? "Finished");
    frames.push({ kind: "result", text, position: { ...position, terminal } });
  }
  return { id, source: `Cricsheet match ${id}, revision ${doc.meta.revision}`, format, title: teams.join(" v "), venue,
    date: info.dates[0]!, series: info.event?.name ?? "International", teams, frames };
}
