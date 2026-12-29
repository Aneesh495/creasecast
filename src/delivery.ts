import { dismissals, extras } from "./match-types.js";
import type { Delivery, Dismissal, Extra, Innings } from "./match-types.js";
import { integer, label, requireRule } from "./units.js";
import { bowlingQuota } from "./profiles.js";

const restrictedDismissals: ReadonlySet<Dismissal> = new Set(["run out", "obstructing the field", "hit the ball twice"]);
const wideDismissals: ReadonlySet<Dismissal> = new Set(["run out", "obstructing the field", "stumped", "hit wicket"]);
const batterDismissals: ReadonlySet<Dismissal> = new Set(["bowled", "caught", "caught and bowled", "lbw", "stumped", "hit wicket", "hit the ball twice"]);
const offBallDismissals: ReadonlySet<Dismissal> = new Set(["timed out", "retired out", "retired hurt"]);

export interface ValidDelivery {
  total: number;
  bat: number;
  extras: Record<Extra, number>;
  wicket: boolean;
  legal: boolean;
}

export function validateDelivery(event: Delivery, freeHit: boolean): ValidDelivery {
  const bat = integer(event.bat, "Runs off the bat", 0, 36);
  const input = event.extras ?? {};
  requireRule(typeof input === "object" && !Array.isArray(input), "extras", "Invalid delivery extras.");
  requireRule(Object.keys(input).every(key => extras.includes(key as Extra)), "extras", "Unknown extra.");
  const values = {
    wide: integer(input.wide ?? 0, "Wides", 0, 36),
    noBall: integer(input.noBall ?? 0, "No-ball penalty", 0, 1),
    bye: integer(input.bye ?? 0, "Byes", 0, 36),
    legBye: integer(input.legBye ?? 0, "Leg byes", 0, 36),
    penalty: integer(input.penalty ?? 0, "Penalty extras", 0, 25),
  };
  requireRule(!(values.wide && (bat || values.noBall || values.bye || values.legBye)), "wide", "A wide cannot combine with bat runs, a no-ball or byes.");
  requireRule((bat > 0 ? 1 : 0) + (values.bye > 0 ? 1 : 0) + (values.legBye > 0 ? 1 : 0) <= 1,
    "extras", "Credit bat runs, byes or leg byes to only one category.");
  requireRule(!event.boundary || [4, 6].includes(bat), "boundary", "A bat boundary must record four or six bat runs.");
  if (event.wicket) {
    const kind = event.wicket.kind;
    requireRule(dismissals.includes(kind) && !offBallDismissals.has(kind), "dismissal", "Use a separate event for off-ball dismissals and retirements.");
    requireRule(!values.noBall || restrictedDismissals.has(kind), "dismissal", `${kind} is unavailable on a no-ball.`);
    requireRule(!values.wide || wideDismissals.has(kind), "dismissal", `${kind} is unavailable on a wide.`);
    requireRule(!freeHit || restrictedDismissals.has(kind), "free-hit", `${kind} is unavailable on a free hit.`);
    if (event.wicket.player && event.batter && batterDismissals.has(kind)) {
      requireRule(event.wicket.player === event.batter, "dismissal", "This dismissal must dismiss the striker.");
    }
    if (["bowled", "caught", "caught and bowled", "lbw", "stumped", "hit wicket"].includes(kind)) {
      requireRule(bat === 0 && values.bye === 0 && values.legBye === 0 && values.wide <= 1,
        "dismissal", "These runs cannot be credited on this dismissal.");
    }
  }
  return { total: bat + Object.values(values).reduce((sum, value) => sum + value, 0), bat, extras: values,
    wicket: Boolean(event.wicket), legal: values.wide === 0 && values.noBall === 0 };
}

function checkPlayer(player: string | undefined, roster: readonly string[], kind: string): void {
  if (player === undefined) return;
  label(player, kind);
  requireRule(roster.length === 0 || roster.includes(player), "roster", `${player} is unavailable as ${kind}.`);
}

export function scoreDelivery(innings: Innings, event: Delivery, batting: readonly string[], bowling: readonly string[]): void {
  const score = validateDelivery(event, innings.freeHit);
  checkPlayer(event.batter, batting, "striker");
  checkPlayer(event.nonStriker, batting, "non-striker");
  checkPlayer(event.bowler, bowling, "bowler");
  requireRule(!event.batter || event.batter !== event.nonStriker, "batters", "Striker and non-striker must be different players.");
  const unavailable = [...innings.outs, ...innings.retired];
  for (const player of [event.batter, event.nonStriker]) {
    requireRule(!player || !unavailable.includes(player), "batters", "A dismissed or retired player cannot bat without a recorded return.");
  }
  const dismissed = score.wicket ? event.wicket?.player ?? event.batter : undefined;
  if (dismissed) {
    checkPlayer(dismissed, batting, "dismissed batter");
    requireRule(!unavailable.includes(dismissed), "dismissal", "This batter is already out or retired.");
    requireRule(!(event.batter && event.nonStriker) || dismissed === event.batter || dismissed === event.nonStriker,
      "dismissal", "The dismissed player must be one of the batters at the crease.");
  }

  if (event.bowler) {
    requireRule(!innings.previousOverBowlers.includes(event.bowler), "bowler", "The same bowler cannot bowl in consecutive overs.");
    requireRule(!innings.overBowler || innings.overBowler === event.bowler, "bowler", "A mid-over change needs a scorer's administrative record.");
    const count = Object.hasOwn(innings.bowling, event.bowler) ? innings.bowling[event.bowler]! : 0;
    if (!innings.overBowlers.includes(event.bowler)) {
      const oversUsed = Object.hasOwn(innings.oversCharged, event.bowler) ? innings.oversCharged[event.bowler]! : 0;
      if (innings.limit !== null && !innings.superOver) {
        const charged = (oversUsed + 1) * 6;
        requireRule(charged <= bowlingQuota(innings.limit, charged), "quota", "This over would exceed the bowler's allocation.");
        const allocatedOvers = Math.ceil(innings.limit / 6);
        const basic = Math.floor(allocatedOvers / 5);
        const othersAbove = Object.entries(innings.oversCharged).filter(([name, used]) => name !== event.bowler && used > basic);
        requireRule(oversUsed + 1 <= basic || othersAbove.length < allocatedOvers % 5, "quota", "All additional bowling allocations have been used.");
      }
      Object.defineProperty(innings.oversCharged, event.bowler, { value: oversUsed + 1, enumerable: true, configurable: true, writable: true });
      innings.overBowlers.push(event.bowler);
    }
    Object.defineProperty(innings.bowling, event.bowler, { value: count + Number(score.legal), enumerable: true, configurable: true, writable: true });
    innings.overBowler = event.bowler;
    innings.bowler = event.bowler;
  }
  // Validation is complete, so a rejected delivery cannot record a wicket
  // before its bowler and allocation are checked.
  if (dismissed) innings.outs.push(dismissed);
  innings.attempts += 1;
  innings.balls += Number(score.legal);
  innings.runs += score.total;
  innings.batRuns += score.bat;
  innings.wickets += Number(score.wicket);
  for (const key of extras) innings.extras[key] += score.extras[key];
  if (innings.limit !== null) innings.freeHit = score.extras.noBall > 0 || (innings.freeHit && !score.legal);
  for (const player of [event.batter, event.nonStriker]) {
    if (player && !innings.battersSeen.includes(player)) innings.battersSeen.push(player);
  }
  innings.batter = event.batter ?? null;
  innings.nonStriker = event.nonStriker ?? null;
  if (score.legal && innings.balls % 6 === 0) {
    innings.previousOverBowlers = innings.overBowlers;
    innings.overBowlers = [];
    innings.overBowler = null;
  }
}
