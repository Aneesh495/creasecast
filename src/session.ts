import type { Event, MatchConfig, MatchState } from "./match-types.js";
import { advance, newMatch } from "./match.js";
import type { ResourceLookup } from "./standard.js";
import { integer, label, requireRule } from "./units.js";

export type Change = { kind: "append"; event: Event }
  | { kind: "replace"; at: number; event: Event; reason: string }
  | { kind: "remove"; at: number; reason: string };

export interface SessionFile {
  schema: "creasecast-session/1";
  config: MatchConfig;
  changes: Change[];
}

const maxEvents = 16_000;
const maxRevisions = 24_000;

export class Session {
  private readonly config: MatchConfig;
  private readonly changes: Change[] = [];
  private events: Event[] = [];
  private frames: MatchState[];

  constructor(config: MatchConfig, private readonly lookup?: ResourceLookup) {
    this.config = structuredClone(config);
    this.frames = [newMatch(config)];
  }

  get count(): number { return this.events.length; }
  get revision(): number { return this.changes.length; }
  get current(): MatchState { return this.frame(this.count); }

  frame(index: number): MatchState {
    return structuredClone(this.frames[integer(index, "Replay position", 0, this.events.length)]!);
  }

  event(index: number): Event {
    return structuredClone(this.events[integer(index, "Event index", 0, this.events.length - 1)]!);
  }

  preview(event: Event): MatchState {
    return advance(this.frames.at(-1)!, event, this.lookup);
  }

  apply(input: Change): void {
    requireRule(this.changes.length < maxRevisions, "session", "The edit history exceeded the local session limit.");
    requireRule(input && typeof input === "object", "session", "Invalid scoring revision.");
    const change = structuredClone(input);
    if (change.kind === "append") {
      requireRule(this.events.length < maxEvents, "session", "The match exceeded the event limit.");
      const updated = this.preview(change.event);
      this.events.push(change.event);
      this.frames.push(updated);
    } else {
      requireRule(change.kind === "remove" || change.kind === "replace", "session", "Unknown scoring revision.");
      label(change.reason, "reason for the correction", 500);
      const at = integer(change.at, "Edited event index", 0, this.events.length - 1);
      const replacement = this.events.slice();
      if (change.kind === "remove") replacement.splice(at, 1);
      else replacement[at] = change.event;
      const frames = this.frames.slice(0, at + 1);
      for (const event of replacement.slice(at)) frames.push(advance(frames.at(-1)!, event, this.lookup));
      this.frames = frames;
      this.events = replacement;
    }
    this.changes.push(change);
  }

  export(): SessionFile {
    return { schema: "creasecast-session/1", config: structuredClone(this.config), changes: structuredClone(this.changes) };
  }

  static open(file: unknown, lookup?: ResourceLookup): Session {
    requireRule(file && typeof file === "object", "schema", "Enter a saved CreaseCast session.");
    const saved = file as SessionFile;
    requireRule(saved.schema === "creasecast-session/1" && Array.isArray(saved.changes) && saved.changes.length <= maxRevisions,
      "schema", "Unsupported or oversized session.");
    const session = new Session(saved.config, lookup);
    for (const change of saved.changes) session.apply(change);
    return session;
  }
}
