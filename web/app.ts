import { fieldingPhase } from "../src/fielding.js";
import { active } from "../src/match.js";
import { dismissals } from "../src/match-types.js";
import type { Delivery, Event, MatchConfig, MatchState } from "../src/match-types.js";
import { profiles } from "../src/profiles.js";
import type { Category, Format, ProfileId, Side } from "../src/profiles.js";
import { loadBallModel, simulateChase } from "../src/scenario.js";
import type { BallModel } from "../src/scenario.js";
import { Session } from "../src/session.js";
import { importReplay } from "../src/replay.js";
import type { Position, Replay } from "../src/replay.js";
import { forecast, parseModel } from "../src/forecast.js";
import type { Forecast, Model } from "../src/forecast.js";
import { importStandard, resourceLedger } from "../src/standard.js";
import type { ResourceLookup } from "../src/standard.js";
import { officialExampleFour, positionAt } from "../src/walkthrough.js";
import { overs, parseOvers, requireRule } from "../src/units.js";

const el = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;
const text = (id: string, value: string | number): void => { el(id).textContent = String(value); };
const button = (id: string): HTMLButtonElement => el<HTMLButtonElement>(id);
const dialog = el<HTMLDialogElement>("modal");
const form = el<HTMLFormElement>("dialog-form");
const slider = el<HTMLInputElement>("cursor");
const file = el<HTMLInputElement>("file");
const storageKey = "creasecast/session-1";
const formats: Format[] = ["Test", "ODI", "T20I"];
let lookup: ResourceLookup | undefined;
let tableBytes: unknown;
let session: Session;
let replay: Replay | undefined;
let cursor = 0;
let mode: "score" | "replay" | "audit" = "score";
let importMode: "session" | "table";
let latestImport = 0;
const models = new Map<Format, Model>();
const scenarioModels = new Map<Format, BallModel>();
const archives = new Map<Format, Replay>();
let catalog: CatalogRow[] = [];
let archivePage = 0;
let archiveRequest: AbortController | undefined;

interface CatalogRow {
  id: number;
  format: Format;
  category: Category;
  date: string;
  teams: [string, string];
  venue: string | null;
  series: string | null;
}
let audit: Audit | undefined;
let closeModalFocus: HTMLElement | null = null;

interface ReliabilityBin { bin:number; count:number; mean_probability:number; actual_rate:number; }
interface AuditMetrics { matches: number; brier: number; log_loss: number; coverage80: number; mean_interval80_width: number; }
interface Audit {
  campaign: string;
  source: string;
  completed: number;
  formats: Record<Format, { candidate: AuditMetrics; baseline: AuditMetrics; improvement: number; lower: number; upper: number; pass: boolean; reliability?: ReliabilityBin[][] }>;
}

function make<K extends keyof HTMLElementTagNameMap>(tag: K, content?: string, style?: string): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (content !== undefined) element.textContent = content;
  if (style) element.className = style;
  return element;
}

function announce(message: string): void {
  text("notice", message);
  el("notice").hidden = message === "";
}

function describe(error: unknown): string { return error instanceof Error ? error.message : String(error); }

function persist(): void {
  try {
    localStorage.setItem(storageKey, JSON.stringify(session.export()));
  } catch {
    announce("Browser storage is unavailable. Export the session to keep a copy.");
  }
}

function update(event: Event): void {
  session.apply({ kind: "append", event });
  cursor = session.count;
  persist();
  renderScore();
}

function limitText(position: Position): string {
  return position.format === "Test" ? `${overs(position.balls)} overs` : `${overs(position.balls)} / ${overs(position.limit)} overs`;
}

function outcomeText(state: MatchState): string {
  const out = state.outcome;
  if (!out) return "";
  const competition = state.competitionResult;
  const suffix = competition?.kind === "joint winners" ? " · Joint winners"
    : competition?.kind === "advances" ? ` · ${state.teams[competition.side].name} advance` : "";
  if (out.kind === "win") {
    const clause = out.unit === "innings and runs" ? `an innings and ${out.margin} runs` : `${out.margin} ${out.margin === 1 ? out.unit.slice(0, -1) : out.unit}`;
    return `${state.teams[out.winner].name} won by ${clause}${out.via === "regulation" ? "" : ` (${out.via})`}${suffix}`;
  }
  return `${out.kind[0]!.toUpperCase() + out.kind.slice(1)}. ${out.reason}`;
}

function describeEvent(event: Event): string {
  switch (event.type) {
    case "delivery": {
      return [event.bowler && event.batter ? `${event.bowler} to ${event.batter}` : null,
        `${event.bat} bat ${event.bat === 1 ? "run" : "runs"}`,
        ...Object.entries(event.extras ?? {}).filter(([, n]) => n).map(([kind, value]) => `${value} ${kind}`),
        event.wicket?.kind].filter(Boolean).join(" · ");
    }
    case "cut": return event.end ? `Innings stopped · ${event.note}` : `Allocation cut to ${overs(event.limit)} · ${event.note}`;
    case "official": return `Scorer entered ${event.purpose} ${event.value} · ${event.source}`;
    case "start": return "Innings started";
    case "clock": return `Day ${event.day}, session ${event.session} · ${event.minutes} minutes left`;
    case "close": return `Innings ${event.reason}`;
    case "stop": return `Play stopped · ${event.reason}`;
    case "followOn": return "Follow-on enforced";
    case "tiebreakUnavailable": return `Super Over unavailable · ${event.reason}`;
    case "penalty": return `${event.runs} penalty runs · ${event.note}`;
    case "retire": return `${event.player} ${event.kind}`;
    case "reserve": return `Reserve-day resumption · ${event.reason}`;
    case "bowlerChange": return `Bowler changed · ${event.reason}`;
    case "return": return `${event.player} returned`;
    case "lineup": return `Playing XI confirmed · ${event.source}`;
    case "replacement": return `${event.player} replaced ${event.out}`;
  }
}

function setView(view: typeof mode): void {
  if (view !== "replay") archiveRequest?.abort();
  mode = view;
  for (const nav of document.querySelectorAll<HTMLButtonElement>("[data-view]")) {
    if (nav.dataset.view === view) nav.setAttribute("aria-current", "page");
    else nav.removeAttribute("aria-current");
  }
  el("score-view").hidden = view !== "score";
  el("archive-view").hidden = view !== "replay";
  el("audit-view").hidden = view !== "audit";
  el("export-button").hidden = view !== "score";
  text("page-kicker", view === "score" ? "CRICKET WORKBENCH" : view === "replay" ? "CRICSHEET ARCHIVE" : "MODEL EVIDENCE");
  text("page-title", view === "score" ? (replay ? "Match replay" : "Match scorebook") : view === "replay" ? "Match archive" : "Calibration");
  if (view === "score") renderScore();
  else if (view === "replay") renderArchive();
  else renderAudit();
}

function makeTable(head: string[], rows: (string | number)[][]): HTMLElement {
  const wrapper = make("div", undefined, "table-wrap");
  const table = make("table");
  const headings = make("tr");
  for (const name of head) {
    const th = make("th", name);
    th.scope = "col";
    headings.append(th);
  }
  const thead = make("thead");
  thead.append(headings);
  const body = make("tbody");
  for (const row of rows) {
    const tr = make("tr");
    for (const value of row) tr.append(make("td", String(value)));
    body.append(tr);
  }
  table.append(thead, body);
  wrapper.append(table);
  return wrapper;
}

const pc = (value: number): string => `${value.toFixed(1)}%`;
const resource = (value: number): string => pc(value / 10);

function drawForecast(p: Position): Forecast {
  const result = forecast(p, models.get(p.format));
  const output = el("distribution");
  output.replaceChildren();
  text("forecast-badge", result.kind === "model" ? "Calibrated archive" : result.kind === "observed" ? "Observed result" : "Unavailable");
  text("score-band", result.kind === "model" ? `Innings total · ${result.bands[0]}–${result.bands[2]} runs (80% band), median ${result.bands[1]}` : "");
  if (result.kind === "unavailable") {
    text("forecast-detail", result.reason);
    return result;
  }
  const names = [p.names[0], p.names[1], "Draw", "Tie", "No result"];
  for (const [i, probability] of result.probabilities.entries()) {
    if (i === 2 && p.format !== "Test") continue;
    if (i === 4 && p.format === "Test") continue;
    const label = names[i]!;
    const meter = make("meter");
    meter.min = 0; meter.max = 1; meter.value = probability;
    meter.setAttribute("aria-label", label);
    const line = make("div", undefined, "prob-line");
    line.append(make("span", label), meter, make("output", pc(probability * 100)));
    output.append(line);
  }
  text("forecast-detail", result.kind === "model" ? result.notes.join(" ") : "Recorded outcome, excluded from forecast accuracy.");
  return result;
}

function drawRain(state: MatchState | undefined, p: Position): void {
  const innings = state && active(state);
  el("rain-ledger").replaceChildren();
  const show = p.format !== "Test";
  text("rain-title", show ? "Rain & targets" : "Test conditions");
  el("target-grid").hidden = !show;
  el("import-table").hidden = !show;
  el("demo").hidden = !show;
  button("rain-action").hidden = !show || !state || active(state)?.superOver === true;
  button("rain-action").disabled = !state || cursor !== session.count || !!state.outcome
    || !["target", "stopped-par", "play"].includes(state.waiting);
  text("rain-description", !show ? `Tests use scheduled time and aggregate scores. ${p.names[p.side]} ${p.lead >= 0 ? "lead by" : "trail by"} ${Math.abs(p.lead)} runs.` :
    replay ? "Archived target revisions appear only when their timing is available." :
      lookup && state?.config.method === "standard" ? "ICC Standard Edition · 2002 resource table" : "Enter the match officials’ revised target or stopped-game par.");
  button("compare").hidden = !show || !state || !innings || innings.superOver || state.innings.length !== 2;
  button("compare").disabled = !state || !!state.outcome || state.waiting !== "play";
  text("target", show ? (state?.target?.win ?? p.target ?? "–") : "–");
  text("stopped-par", state?.stoppedPar?.par ?? "–");
  const calculation = state?.stoppedPar?.calculation ?? state?.target?.calculation;
  text("target-source", state?.stoppedPar?.source ?? state?.target?.source ?? "");
  el("arithmetic").hidden = !calculation;
  if (calculation) {
    text("formula", `R1 ${resource(calculation.r1)}, R2 ${resource(calculation.r2)}. Floor(${calculation.numerator} ÷ ${calculation.denominator}) + ${calculation.penalty} = ${calculation.par} par. Add one run to win.`);
  }
  if (lookup && innings?.startLimit && innings.cuts.length) {
    const ledger = resourceLedger(lookup, innings.startLimit, innings.cuts);
    el("rain-ledger").append(makeTable(["Cut at", "Allocation", "Resource lost", "Available"], ledger.steps.map(step =>
      [`${overs(step.balls)} · ${step.wickets} wk`, step.ended ? "Stopped" : overs(step.newLimit), resource(step.lost), resource(step.available)])));
  }
}

function renderScore(): void {
  const state = replay ? undefined : session.frame(cursor);
  const recorded = replay?.frames[cursor];
  const position = recorded?.position ?? positionAt(session, cursor, state!);
  const innings = state ? active(state) : undefined;
  const latest = replay ? replay.frames.length - 1 : session.count;
  const latestManual = !replay && cursor === latest;
  const scoring = !!state && latestManual && state.waiting === "play";
  text("format-label", position.format);
  text("source-label", replay ? "Archived match" : state?.config.source.kind === "worked-example" ? "Worked example" : "Manual scoring");
  text("match-title", position.names.join(" v "));
  text("score", `${position.runs}/${position.wickets}`);
  text("score-overs", limitText(position));
  text("score-status", state?.outcome ? outcomeText(state) : recorded?.kind === "result" ? recorded.text : `${position.names[position.side]} batting · innings ${position.inning}`);
  text("match-context", state?.clock ? `Day ${state.clock.day}, session ${state.clock.session} · ${state.clock.minutes} min left` :
    replay ? replay.date : state?.config.competition ?? "");
  text("match-venue", replay ? replay.venue : state?.config.venue ?? "");
  const phase = !replay && !innings?.superOver && fieldingPhase(position.format, position.limit, position.balls, position.category);
  text("match-players", [position.batter, position.bowler, phase ? `${phase.name} · ${phase.maxOutside} outside` : null].filter(Boolean).join(" · "));
  el("controls").hidden = !!replay;
  for (const key of document.querySelectorAll<HTMLButtonElement>("[data-bat]")) key.disabled = !scoring;
  button("ball-editor").disabled = !scoring;
  button("innings-button").disabled = !latestManual || !!state?.outcome;
  button("undo").disabled = !latestManual || cursor === 0;
  button("jump-latest").disabled = cursor === latest;
  button("prev").disabled = cursor === 0;
  button("next").disabled = cursor === latest;
  button("correct").hidden = !!replay;
  const currentEvent = !replay && cursor > 0 ? session.event(cursor - 1) : undefined;
  const editable = currentEvent?.type === "delivery" || currentEvent?.type === "cut";
  button("correct").disabled = !editable;
  text("correct", currentEvent?.type === "cut" ? "Correct interruption" : "Correct delivery");
  el("revisions").hidden = !!replay;
  text("revisions", !replay ? `${session.revision} saved entries · ${session.corrections} corrections` : "");
  slider.value = String(cursor);
  slider.max = String(latest);
  slider.value = String(cursor);
  slider.setAttribute("aria-valuetext", `Event ${cursor} of ${latest}`);
  text("cursor-label", `Event ${cursor} of ${latest}${innings?.freeHit ? " · Next delivery is a free hit" : ""}`);
  const history = el("timeline-items");
  history.replaceChildren();
  for (let index = cursor; index > Math.max(0, cursor - 5); index--) {
    const item = make("li");
    const ev = replay?.frames[index];
    const itemState = !replay ? active(session.frame(index)) : undefined;
    item.append(make("span", overs(ev?.position.balls ?? itemState?.balls ?? 0)),
      make("span", ev?.text ?? describeEvent(session.event(index - 1))));
    history.append(item);
  }
  drawRain(state, position);
  drawForecast(position);
}

function renderArchive(): void {
  renderCatalog();
  const container = el("archive-grid");
  container.replaceChildren();
  if (!archives.size) container.append(make("p", "No built-in archive is installed. Use Import to load a Cricsheet envelope.", "secondary"));
  for (const format of formats) {
    const item = archives.get(format);
    if (!item) continue;
    const card = make("article", undefined, "archive-match");
    card.append(make("span", format, "status"), make("h3", item.title), make("p", `${item.date} · ${item.venue}`, "secondary"));
    const open = make("button", "Open replay", "button action");
    open.addEventListener("click", () => openReplay(item));
    card.append(open);
    container.append(card);
  }
}

function parseCatalog(value: unknown): CatalogRow[] {
  const document = value as {schema?: string; matches?: unknown};
  requireRule(document?.schema === "creasecast-archive/1" && Array.isArray(document.matches)
    && document.matches.length <= 16_000, "archive", "Unsupported local archive catalog.");
  const matches = document.matches as CatalogRow[];
  requireRule(matches.every(row => row && Number.isInteger(row.id) && row.id >= 1 && row.id <= 99_999_999
    && formats.includes(row.format) && ["men","women"].includes(row.category) && /^\d{4}-\d{2}-\d{2}$/.test(row.date)
    && Array.isArray(row.teams) && row.teams.length === 2 && row.teams.every(member => typeof member === "string")
    && (row.venue === null || typeof row.venue === "string") && (row.series === null || typeof row.series === "string")),
  "archive", "Invalid entry in the local archive catalog.");
  return matches;
}

async function loadCatalogMatch(row: CatalogRow, control: HTMLButtonElement): Promise<void> {
  archiveRequest?.abort();
  const request = new AbortController();
  archiveRequest = request;
  control.disabled = true;
  try {
    const match = importReplay(await fetchJson(`./api/archive/match/${row.id}`, request.signal));
    requireRule(match.id === String(row.id) && match.format === row.format && match.date === row.date,
      "archive", "Match identity differs from the local archive catalog.");
    if (!request.signal.aborted && mode === "replay") openReplay(match);
  } catch (error) {
    if (!request.signal.aborted) announce(describe(error));
  } finally {
    if (archiveRequest === request) archiveRequest = undefined;
    control.disabled = false;
  }
}

function renderCatalog(): void {
  el("archive-library").hidden = catalog.length === 0;
  if (!catalog.length) return;
  const words = el<HTMLInputElement>("archive-query").value.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const format = el<HTMLSelectElement>("archive-format").value;
  const category = el<HTMLSelectElement>("archive-category").value;
  const matches = catalog.filter(row => {
    if ((format && row.format !== format) || (category && row.category !== category)) return false;
    const text = [row.id,row.date,...row.teams,row.venue,row.series].join(" ").toLowerCase();
    return words.every(word => text.includes(word));
  });
  const size = 18;
  const pages = Math.max(1, Math.ceil(matches.length / size));
  archivePage = Math.max(0, Math.min(pages - 1, archivePage));
  button("archive-prev").disabled = archivePage === 0;
  button("archive-next").disabled = archivePage >= pages - 1;
  text("archive-summary", matches.length
    ? `${matches.length.toLocaleString()} ${matches.length === 1 ? "match" : "matches"} · page ${archivePage+1} of ${pages}` : "No matches found.");
  const results = el("archive-results");
  results.replaceChildren();
  for (const row of matches.slice(archivePage * size, (archivePage + 1) * size)) {
    const card = make("article", undefined, "archive-result");
    const open = make("button", "Open match", "button quiet");
    open.setAttribute("aria-label", `Open match ${row.id}`);
    open.addEventListener("click", () => void loadCatalogMatch(row, open));
    card.append(make("p", `${row.format} · ${row.category === "women" ? "Women" : "Men"} · ${row.date}`, "secondary"),
      make("h4", row.teams.join(" v ")), make("p", row.venue ?? row.series ?? "Venue unavailable", "secondary"), open);
    results.append(card);
  }
}

function renderAudit(): void {
  const target = el("audit-content");
  target.replaceChildren();
  if (!audit) {
    target.append(make("p", "No held-out calibration report is installed.", "secondary"));
    return;
  }
  const report = audit;
  target.append(make("p", `${report.completed} evaluated fits · campaign ${report.campaign} · source ${report.source.slice(0, 12)}`, "secondary"));
  target.append(makeTable(["Format", "Groups", "Model Brier", "State Brier", "80% coverage", "Improvement gate"], formats.map(format => {
    const row = report.formats[format];
    return [format, row.candidate.matches, row.candidate.brier.toFixed(4), row.baseline.brier.toFixed(4),
      pc(row.candidate.coverage80 * 100), row.pass ? "Passed" : "Failed"];
  })));
  const details = make("div");
  for (const format of formats) {
    const row = report.formats[format];
    details.append(make("p", `${format} paired Brier difference ${row.improvement.toFixed(4)} (95% match bootstrap ${row.lower.toFixed(4)} to ${row.upper.toFixed(4)}).`, "secondary"));
  }
  target.append(details, make("p", "The model uses archived delivery phases and role priors. Revised chase timing and actual Test session durations are missing from training.", "secondary"));
  for (const format of formats) {
    const rows = report.formats[format].reliability;
    if (!rows) continue;
    const entry = make("details");
    entry.append(make("summary",`${format} reliability by outcome and forecast band`));
    const outcomes = ["Team A win", "Team B win", "Draw", "Tie", "No result"];
    entry.append(makeTable(["Outcome", "Band", "Observed prefixes", "Mean forecast", "Observed rate"],
      rows.flatMap((bins,i) => bins.map(b => [outcomes[i]!,`${b.bin*10}–${(b.bin+1)*10}%`,b.count,
        pc(b.mean_probability*100),pc(b.actual_rate*100)]))));
    target.append(entry);
  }
}

function openReplay(item: Replay): void {
  replay = item;
  cursor = item.format === "Test" ? Math.min(60, item.frames.length - 1) : 0;
  announce(item.source);
  setView("score");
}

function openWalkthrough(): void {
  const example = officialExampleFour(lookup);
  session = example.session;
  replay = undefined;
  cursor = example.steps[1] ?? example.steps[0]!;
  persist();
  announce(lookup ? "Example 4 loaded at the first cut. Use the timeline to inspect the second cut and stopped par." :
    "Example 4 is ready up to its first cut. Import the official Standard Edition table to continue.");
  setView("score");
}

const attr = (value: unknown): string => String(value ?? "").replace(/[&<>"']/g, ch =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]!));
const input = (id: string, caption: string, value: unknown = "", type = "text", wide = false): string =>
  `<label class="field ${wide ? "wide" : ""}">${caption}<input name="${id}" type="${type}" value="${attr(value)}" autocomplete="off"></label>`;
const select = (name: string, caption: string, options: [string, string][], selected?: string): string =>
  `<label class="field">${caption}<select name="${name}" aria-label="${attr(caption)}">${options.map(([id, label]) =>
    `<option value="${attr(id)}"${id === selected ? " selected" : ""}>${attr(label)}</option>`).join("")}</select></label>`;
const get = (data: FormData, key: string): string => String(data.get(key) ?? "").trim();
const num = (data: FormData, key: string): number => Number(get(data, key));
const list = (data: FormData, key: string): string[] => get(data, key).split(/[,\n]/).map(s => s.trim()).filter(Boolean);

function openForm(title: string, fields: string, submit: (data: FormData) => void, preview?: (data: FormData) => string): void {
  closeModalFocus = document.activeElement as HTMLElement;
  text("modal-title", title);
  el("dialog-fields").innerHTML = `<div class="field-grid">${fields}</div>`;
  text("dialog-status", "");
  el("dialog-status").dataset.error = "false";
  button("preview").hidden = !preview;
  button("confirm").hidden = false;
  form.onsubmit = event => {
    event.preventDefault();
    try {
      submit(new FormData(form));
      dialog.close();
    } catch (error) {
      el("dialog-status").dataset.error = "true";
      text("dialog-status", describe(error));
    }
  };
  button("preview").onclick = () => {
    try {
      text("dialog-status", preview?.(new FormData(form)) ?? "");
      el("dialog-status").dataset.error = "false";
    } catch (error) {
      el("dialog-status").dataset.error = "true";
      text("dialog-status", describe(error));
    }
  };
  dialog.showModal();
}

function setup(): void {
  const profileOptions: [string, string][] = Object.values(profiles).map(p => [p.id, p.title]);
  openForm("New match", select("profile", "Conditions", profileOptions, "icc-men-odi-2026-10") +
    select("first", "Batting first", [["0", "Team A"], ["1", "Team B"]]) +
    input("teamA", "Team A") + input("teamB", "Team B") + input("venue", "Venue", "Unknown venue") +
    input("competition", "Competition", "International") + input("limit", "Start overs (blank for default)") +
    select("method", "Interruption method", [["manual","Match officials’ figures"],["standard","ICC Standard Edition (2002)"]]) +
    select("rating", "G50 class", [["full-member","Full members (245)"],["other-icc","Other ICC class (200)"]]) +
    select("toss", "Toss winner", [["","Unknown"],["0","Team A"],["1","Team B"]]) +
    select("groupWinner", "World Cup semi-final group winner", [["","Unknown or does not apply"],["0","Team A"],["1","Team B"]]) +
    input("xiA", "Team A XI (comma-separated)", "", "text", true) + input("xiB", "Team B XI (comma-separated)", "", "text", true) +
    input("squadA", "Team A squad (optional)", "", "text", true) + input("squadB", "Team B squad (optional)", "", "text", true), data => {
    const id = get(data, "profile") as ProfileId;
    const rules = profiles[id];
    const first = num(data, "first") as Side;
    const toss = get(data, "toss");
    const groupWinner = get(data, "groupWinner");
    const config: MatchConfig = {
      version: 1, profile: id, competition: get(data, "competition"), venue: get(data, "venue"),
      teams: [{ name: get(data,"teamA"), eleven: list(data,"xiA"), squad: list(data,"squadA") },
        { name: get(data,"teamB"), eleven: list(data,"xiB"), squad: list(data,"squadB") }],
      first, limit: get(data, "limit") ? parseOvers(get(data, "limit")) : rules.formatLimit,
      method: get(data,"method") === "standard" ? "standard" : "manual",
      rating: rules.category === "women" || get(data,"rating") === "other-icc" ? "other-icc" : "full-member", source: { kind:"manual", reference:"Local scorer" },
      ...(groupWinner === "" ? {} : { groupWinner:Number(groupWinner) as Side }),
      ...(toss !== "" ? { toss: { winner: Number(toss) as Side, decision: Number(toss) === first ? "bat" : "field" } } : {}),
    };
    const pending = new Session(config, lookup);
    pending.apply({ kind:"append", event:{type:"start"} });
    session = pending; cursor = pending.count; replay = undefined;
    persist(); announce(""); setView("score");
  });
}

function deliveryEditor(existing?: Delivery): void {
  const correctingAt = existing ? cursor - 1 : undefined;
  const state = session.frame(correctingAt ?? session.count);
  const innings = active(state);
  const activeWickets = dismissals.filter(kind => !["retired hurt", "retired out", "timed out"].includes(kind));
  const fields = input("bat","Bat runs",existing?.bat ?? 0,"number") + input("wide","Wides",existing?.extras?.wide ?? 0,"number") +
    input("noBall","No-ball penalty (0 or 1)",existing?.extras?.noBall ?? 0,"number") + input("bye","Byes",existing?.extras?.bye ?? 0,"number") +
    input("legBye","Leg byes",existing?.extras?.legBye ?? 0,"number") + input("penalty","Penalty extras",existing?.extras?.penalty ?? 0,"number") +
    select("wicket","Dismissal",[["","None"], ...activeWickets.map(kind => [kind, kind] as [string,string])],existing?.wicket?.kind) +
    input("dismissed","Dismissed player",existing?.wicket?.player) +
    input("batter","Striker",existing?.batter ?? innings?.batter) + input("partner","Non-striker",existing?.nonStriker ?? innings?.nonStriker) +
    input("bowler","Bowler",existing?.bowler ?? innings?.overBowler) + (existing ? input("reason","Correction reason","","text",true) : "");
  const event = (data: FormData): Delivery => {
    const wicket = get(data,"wicket") as NonNullable<Delivery["wicket"]>["kind"];
    const player = get(data,"dismissed");
    const batter = get(data,"batter"), nonStriker = get(data,"partner"), bowler = get(data,"bowler");
    return { type:"delivery", bat:num(data,"bat"), extras:{wide:num(data,"wide"), noBall:num(data,"noBall"), bye:num(data,"bye"), legBye:num(data,"legBye"), penalty:num(data,"penalty")},
      ...(batter ? { batter } : {}), ...(nonStriker ? { nonStriker } : {}), ...(bowler ? { bowler } : {}),
      ...(wicket ? { wicket:{kind:wicket, ...(player ? { player } : {})} } : {}) };
  };
  function perform(data: FormData, target: Session): MatchState {
    if (correctingAt === undefined) return target.preview(event(data));
    target.apply({ kind:"replace", at:correctingAt, event:event(data), reason:get(data,"reason") });
    return target.frame(correctingAt+1);
  }
  openForm(existing ? "Correct delivery" : "Extras or wicket", fields, data => {
    if (correctingAt === undefined) update(event(data));
    else { perform(data,session); persist(); renderScore(); }
  }, data => {
    const next = active(perform(data, correctingAt === undefined ? session : Session.open(session.export(), lookup)))!;
    return `${next.runs}/${next.wickets} after ${overs(next.balls)} overs${next.freeHit ? " · Free hit next" : ""}.`;
  });
}

function rainDialog(existing?: Extract<Event, {type:"cut"}>): void {
  const correctionIndex = existing ? cursor - 1 : undefined;
  const state = session.frame(correctionIndex ?? session.count);
  const innings = active(state)!;
  const awaiting = state.waiting === "target" || state.waiting === "stopped-par";
  const stopped = state.waiting === "stopped-par";
  const options: [string,string][] = awaiting ? [["official",stopped ? "Enter stopped-game par" : "Enter target to win"]] :
    [["cut","Reduce allocated overs"],["stop","Stop innings"], ...(!existing ? [["official","Enter official target"]] as [string,string][] : [])];
  const parse = (data: FormData): Event => {
    const reason = get(data,"reason");
    if (get(data,"action") === "official") {
      requireRule(get(data,"value") !== "", "official", "Enter the official figure in runs.");
      return {type:"official",value:num(data,"value"),purpose:stopped ? "stopped-par" : "target",source:reason};
    }
    if (get(data,"action") === "stop") return {type:"cut",limit:innings.balls,end:true,note:reason};
    return {type:"cut",limit:parseOvers(get(data,"overs")),end:false,note:reason};
  };
  const change = (data: FormData, opened: Session): MatchState => {
    if (correctionIndex === undefined) return opened.preview(parse(data));
    opened.apply({kind:"replace",at:correctionIndex,event:parse(data),reason:get(data,"revision")});
    return opened.frame(correctionIndex + 1);
  };
  openForm(existing ? "Correct interruption" : "Record interruption",
    select("action","Decision",options,existing?.end ? "stop" : undefined) +
    input("overs","New total overs",overs(existing?.limit ?? innings.limit ?? 0)) +
    input("value","Official runs") + input("reason","Reason or official source",existing?.note ?? "","text",true) +
    (existing ? input("revision","Correction reason","","text",true) : ""), data => {
      if (correctionIndex === undefined) update(parse(data));
      else { change(data,session); persist(); renderScore(); }
    }, data => {
      const opened = existing ? Session.open(session.export(),lookup) : session;
      const next = change(data,opened);
      if (next.outcome) return outcomeText(next);
      const start = active(next);
      const current = next.stoppedPar ?? next.target;
      return [start?.limit !== null && start?.limit !== undefined ? `${overs(start.limit)} allocated overs` : "",
        current ? `Target ${current.win}, par ${current.par}` : next.waiting === "stopped-par" ? "Awaiting stopped-game par"
          : next.waiting === "target" ? "Awaiting official target" : ""].join(" · ");
    });
  showFields({cut:["overs","reason","revision"],stop:["reason","revision"],official:["value","reason"]});
}

function showFields(fieldsByAction: Record<string, string[]>): void {
  const action = form.elements.namedItem("action") as HTMLSelectElement;
  const refresh = (): void => {
    const needed = new Set(["action", ...(fieldsByAction[action.value] ?? [])]);
    for (const control of document.querySelectorAll<HTMLInputElement|HTMLSelectElement>("#dialog-fields input, #dialog-fields select")) {
      const label = control.closest("label");
      if (label) label.hidden = !needed.has(control.name);
    }
  };
  action.addEventListener("change",refresh);
  refresh();
}

function compareCuts(): void {
  const before = session.frame(cursor);
  const innings = active(before)!;
  const compute = (data: FormData): string => {
    const variants = [get(data,"first"),get(data,"second")];
    return variants.map(input => {
      const balls = parseOvers(input);
      const next = session.previewAt(cursor,{type:"cut",limit:balls,end:false,note:"Hypothetical cut"});
      const target = next.target;
      const artifact = scenarioModels.get(next.profile.format);
      const origin = `${overs(balls)} overs · ${target ? `target ${target.win}` : "official target needed"}`;
      if (!artifact || !target || next.profile.category === "women") return origin;
      const result = simulateChase(positionAt(session, cursor, next), artifact);
      return `${origin} · simulated chase win ${pc(result.win*100)} · tie ${pc(result.tie*100)} · score ${result.q[0]}–${result.q[2]}`;
    }).join("  |  ");
  };
  const totalOvers = Math.floor((innings.limit ?? 0) / 6);
  openForm("Compare possible cuts",
    input("first","First total overs",Math.max(before.profile.chaseMinimum/6,totalOvers-1)) +
    input("second","Second total overs",Math.max(before.profile.chaseMinimum/6,totalOvers-2)),
    () => undefined,compute);
  button("confirm").hidden = true;
  text("dialog-status","The dry simulation assumes play continues to the selected allocation. It uses historical ball outcomes and lacks rain or lineup calibration.");
}

function inningsDialog(): void {
  const state = session.current;
  const test = state.profile.format === "Test";
  const options: [string,string][] = [];
  if (state.waiting === "start" || state.waiting === "super-over") options.push(["start","Start next innings"]);
  if (test && state.waiting === "start" && state.innings.length === 2) options.push(["followOn","Enforce follow-on"]);
  if (state.waiting === "play" && test && state.innings.length < 4) options.push(["declared","Declare innings"],["forfeited","Forfeit innings"]);
  if (test) options.push(["clock","Set Test clock"]);
  if (state.waiting === "super-over" || active(state)?.superOver) options.push(["tiebreakUnavailable","Super Over unavailable"]);
  else options.push(["stop",test ? "End scheduled play" : "End match"]);
  if (state.waiting === "play") options.push(["penalty","Award penalty runs"],["bowlerChange","Change unavailable bowler"],["retire","Record retirement"],["return","Record batter return"]);
  options.push(["replacement","Record replacement"]);
  if (state.lineupSources.some(entry => !entry)) options.push(["lineup","Confirm playing XI"]);
  if (["t20-semifinal","t20-final"].includes(state.profile.tournament ?? "") && !state.reserveUsed) options.push(["reserve","Resume on reserve day"]);
  const parse = (data: FormData): Event => {
    const action = get(data,"action");
    const note = get(data,"note");
    const player = get(data,"player");
    const side = num(data,"side") as Side;
    switch (action) {
      case "start": return {type:"start",...(get(data,"overs") ? {limit:parseOvers(get(data,"overs"))} : {})};
      case "declared": case "forfeited": return {type:"close",reason:action};
      case "clock":
        requireRule(get(data,"minutes") !== "", "clock", "Enter the estimated minutes remaining.");
        return {type:"clock",day:num(data,"day"),session:num(data,"session") as 1|2|3,minutes:num(data,"minutes"),note};
      case "followOn": return {type:"followOn"};
      case "reserve": case "bowlerChange": case "tiebreakUnavailable": case "stop": return {type:action,reason:note};
      case "penalty": return {type:"penalty",side,runs:num(data,"runs"),note};
      case "retire": return {type:"retire",kind:get(data,"retirement") === "hurt" ? "retired hurt" : get(data,"retirement") === "out" ? "retired out" : "timed out",player};
      case "return": return {type:"return",player};
      case "lineup": return {type:"lineup",side,eleven:list(data,"eleven"),source:note};
      default: return {type:"replacement",side,out:get(data,"out"),player,batting:data.has("batting"),bowling:data.has("bowling"),note};
    }
  };
  openForm("Innings and clock", select("action","Decision",options) + input("overs","New innings overs (optional)") +
    input("day","Test day",state.clock?.day ?? 1,"number") + input("session","Session",state.clock?.session ?? 1,"number") +
    input("minutes","Minutes remaining",state.clock?.minutes ?? "","number") + input("runs","Penalty runs",5,"number") +
    select("side","Team", state.teams.map((team,i) => [String(i),team.name])) +
    select("retirement","Retirement", [["hurt","Retired hurt"],["out","Retired out"],["timed","Timed out"]]) +
    input("player","Player") + input("out","Outgoing player") + input("eleven","Confirmed XI (comma-separated)","","text",true) +
    '<label><input name="batting" type="checkbox" checked> May bat</label><label><input name="bowling" type="checkbox" checked> May bowl</label>' +
    input("note","Decision note or source","","text",true),
    data => update(parse(data)), data => {
      const next = session.preview(parse(data));
      return next.outcome ? outcomeText(next) : `Innings ${next.innings.length} · ${next.waiting.replace("-", " ")}`;
    });
  showFields({start:["overs"],clock:["day","session","minutes","note"],stop:["note"],
    tiebreakUnavailable:["note"],reserve:["note"],penalty:["side","runs","note"],bowlerChange:["note"],
    retire:["retirement","player"],return:["player"],lineup:["side","eleven","note"],replacement:["side","out","player","batting","bowling","note"]});
}

function inspectSources(): void {
  const state = replay ? undefined : session.frame(cursor);
  const current = replay?.frames[cursor]?.position ?? positionAt(session,cursor,state!);
  const trained = models.get(current.format);
  const lineupFacts = state?.teams.map((team,index) => {
    const known = state?.lineupSources[index];
    return [`${team.name} XI`, known ? `${team.eleven.join(", ")} · ${known.source} · first recorded at event ${known.event}`
      : `Missing XI · ${team.squad.length} squad members recorded`];
  }) ?? [];
  const facts = [
    ["Match source", replay?.source ?? state?.config.source.reference],
    ["Playing conditions", state ? `${state.profile.title} · ${state.profile.edition}` : "Archived observations"],
    ["Target source", state?.stoppedPar?.source ?? state?.target?.source ?? "Unspecified"],
    ["Observed participants", [current.batter,current.partner,current.bowler].filter(Boolean).join(" · ") || "None recorded"],
    ...lineupFacts,
    ["Archived training artifact", trained ? `${trained.identity} · ${trained.source.source.slice(0,12)}` : "Not loaded"],
    ["Cutoff", trained ? `Training before ${trained.dates.trainingBefore}. Calibration before ${trained.dates.calibrationBefore}.` : ""],
  ];
  openForm("Match and forecast sources","",() => undefined);
  button("confirm").hidden = true;
  const slot = el("dialog-fields");
  slot.append(makeTable(["Field","Value"],facts.map(([key,value]) => [key ?? "",value ?? ""])));
  if (state) {
    const source = make("a","Open ICC playing conditions");
    source.href = state.profile.source;
    source.target = "_blank";
    source.rel = "noreferrer";
    slot.append(source);
  }
}

function chooseFile(kind: typeof importMode): void {
  importMode = kind;
  file.value = "";
  file.click();
}

async function readRequested(): Promise<void> {
  const incoming = file.files?.item(0);
  if (!incoming) return;
  const request = ++latestImport;
  const kind = importMode;
  try {
    requireRule(incoming.size <= 12_000_000, "import", "The JSON file exceeds the import limit.");
    const contents = await incoming.text();
    if (request !== latestImport) return;
    const data: unknown = JSON.parse(contents);
    if (kind === "table") {
      const resource = await importStandard(data);
      if (request !== latestImport) return;
      const current = Session.open(session.export(), resource);
      session = current;
      lookup = resource; tableBytes = data;
      try { localStorage.setItem("creasecast/standard-2002", JSON.stringify(data)); } catch { /* The table stays available for this tab. */ }
      announce("ICC Standard Edition table verified and loaded.");
      if (mode === "score") renderScore();
    } else if (data && typeof data === "object" && "cricsheet" in data) {
      openReplay(importReplay(data));
    } else {
      session = Session.open(data, lookup);
      replay = undefined; cursor = session.count;
      persist(); announce("Session imported and replayed."); setView("score");
    }
  } catch (error) {
    if (request === latestImport) announce(describe(error));
  }
}

function exportFile(): void {
  const state = replay ? replay.frames[cursor]!.position : positionAt(session,cursor,session.frame(cursor));
  const value = replay ? { schema:"creasecast-replay-position/1", source:replay.source, cursor, position:state, forecast:forecast(state,models.get(state.format)) } : session.export();
  const url = URL.createObjectURL(new Blob([JSON.stringify(value,null,2)],{type:"application/json"}));
  const download = make("a");
  download.href = url; download.download = replay ? `creasecast-${replay.id}-position.json` : "creasecast-session.json";
  download.click();
  setTimeout(() => URL.revokeObjectURL(url),2000);
}

async function fetchJson(path: string, signal?: AbortSignal): Promise<unknown> {
  const response = await fetch(path, signal ? {signal} : undefined);
  if (!response.ok || response.headers.get("content-type")?.includes("text/html")) throw new Error(`Unavailable local artifact: ${path}`);
  return response.json();
}

async function boot(): Promise<void> {
  await Promise.allSettled([
    (async () => {
      let value: unknown;
      try {
        const saved = localStorage.getItem("creasecast/standard-2002");
        if (saved) value = JSON.parse(saved);
      } catch { /* Retry the local prepared file. */ }
      value ??= await fetchJson("./local/standard.json");
      lookup = await importStandard(value);
      tableBytes = value;
    })(),
    ...formats.flatMap(format => [
      fetchJson(`./local/model-${format}.json`).then(value => models.set(format,parseModel(value,format))),
      fetchJson(`./local/replay-${format}.json`).then(value => archives.set(format,importReplay(value))),
    ]),
    ...(["ODI","T20I"] as const).map(format => fetchJson(`./local/balls-${format}.json`).then(value => scenarioModels.set(format,loadBallModel(value,format)))),
    fetchJson("./api/archive/catalog").then(value => { catalog = parseCatalog(value); }),
    fetchJson("./local/audit.json").then(value => { audit = value as Audit; }),
  ]);
  try {
    const saved = localStorage.getItem(storageKey);
    if (saved) { session = Session.open(JSON.parse(saved),lookup); cursor = session.count; }
  } catch (error) { announce(`Saved session needs attention. ${describe(error)}`); }
  if (!session) {
    const initial = officialExampleFour(lookup);
    session = initial.session;
    cursor = initial.steps[1] ?? initial.steps[0]!;
  }
  setView("score");
  document.body.dataset.ready = "true";
}

button("cancel").onclick = () => dialog.close();
dialog.addEventListener("close", () => closeModalFocus?.focus());
button("new-match").onclick = setup;
button("demo").onclick = openWalkthrough;
button("ball-editor").onclick = () => deliveryEditor();
button("innings-button").onclick = inningsDialog;
button("rain-action").onclick = () => rainDialog();
button("compare").onclick = compareCuts;
button("correct").onclick = () => {
  const event = session.event(cursor-1);
  if (event.type === "delivery") deliveryEditor(event);
  else if (event.type === "cut") rainDialog(event);
};
button("undo").onclick = () => {
  try {
    session.apply({kind:"remove",at:session.count-1,reason:"Undo latest score entry"});
    cursor = session.count; persist(); renderScore();
  } catch (error) { announce(describe(error)); }
};
button("prev").onclick = () => { cursor--; renderScore(); };
button("next").onclick = () => { cursor++; renderScore(); };
button("jump-latest").onclick = () => { cursor = replay ? replay.frames.length-1 : session.count; renderScore(); };
button("export-button").onclick = exportFile;
button("source-inspector").onclick = inspectSources;
button("import-button").onclick = () => chooseFile("session");
button("import-table").onclick = () => {
  if (tableBytes) announce("The pinned Standard Edition table is loaded. Choose another file to check its identity.");
  chooseFile("table");
};
file.onchange = () => void readRequested();
slider.oninput = () => { cursor = Number(slider.value); renderScore(); };
for (const nav of document.querySelectorAll<HTMLButtonElement>("[data-view]")) nav.onclick = () => {
  const view = nav.dataset.view as typeof mode;
  if (view === "score" && replay) {
    replay = undefined;
    cursor = session.count;
    announce("");
  }
  setView(view);
};
for (const id of ["archive-query","archive-format","archive-category"]) {
  el(id).addEventListener("input", () => { archivePage = 0; renderCatalog(); });
}
button("archive-prev").onclick = () => { archivePage--; renderCatalog(); };
button("archive-next").onclick = () => { archivePage++; renderCatalog(); };
for (const fast of document.querySelectorAll<HTMLButtonElement>("[data-bat]")) fast.onclick = () => {
  try { const bat = Number(fast.dataset.bat); update({type:"delivery",bat,...(bat === 4 || bat === 6 ? {boundary:true} : {})}); }
  catch (error) { announce(describe(error)); }
};
void boot();
