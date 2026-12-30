/**
 * The text of the row report: one line per event, the GitHub and turn details, the totals per actor, and the footer that says what was read and from when.
 */
import type { IngestReport } from "../ingest/store-ingest.types.ts";
import type { DeferralsReport } from "../ingest/store-ingest/deferral-logs.types.ts";
import { countHeldCall, emptyCallTotals, ghCallLines, ghIngestLines } from "../shell-commands/gh-calls.ts";
import { DEFINITIONS, type Tokens, type TraceEvent } from "../store.ts";
import { repriceEvents } from "../store/spend/reprice.ts";
import { eventsForRow } from "../store/subjects/events-for-row.ts";
import { clock, isoSeconds } from "../trace-time.ts";
import { DEFINITIONS as WATERFALL_DEFINITIONS, renderWaterfall, waterfall } from "../waterfall/waterfall.ts";
import type { ActorTotal, DeferralsHeld, FooterInput, GithubDetailOf, HeldTotals, NumberedRows, NumberSubjects, RowReportInput, WaterfallSubjects } from "./trace-row-report.types.ts";

export const COST_DECIMALS = 4;

const SHORT_SHA = 7;

/** What this slice does not hold. Printed under every report. */
export const NOT_HELD = "NOT IN THIS STORE YET: the gate's deferral spans from before the first tick that wrote `wake-deferral-log` (#3510; a wait still OPEN is not in it either), the transcripts of Claude Code subagents (`<session>/subagents/`, one level below the sessions read).";

/**
 * The minute of an instant, as `YYYY-MM-DDTHH:MM` in UTC.
 * @param ms the instant, in milliseconds
 */
const isoMinute = (ms: number) => new Date(ms).toISOString().slice(0, "YYYY-MM-DDTHH:MM".length);

const tokenLine = (tokens: Tokens) => `in ${tokens.input} out ${tokens.output} read ${tokens.cacheRead} write ${tokens.cacheWrite5m + tokens.cacheWrite1h}`;

const GITHUB_DETAIL: Record<string, GithubDetailOf> = {
  filed: (event) => `FILED   row #${event.row} by ${event.actor ?? null}`,
  opened: (event) => `OPENED  pull request #${event.pr} by ${event.actor ?? null}`,
  claimed: (event) => `CLAIMED by ${event.claimant}`,
  released: (event) => `RELEASED by ${event.claimant}`,
  labeled: (event) => `LABEL   + ${event.name} by ${event.actor ?? null}`,
  unlabeled: (event) => `LABEL   - ${event.name} by ${event.actor ?? null}`,
  ready_for_review: (event) => `READY   for review by ${event.actor ?? null}`,
  reviewed: (event) => `REVIEW  ${event.state ?? null} by ${event.actor ?? null} at head ${event.headSha?.slice(0, SHORT_SHA)}`,
  head_moved: (event) => `HEAD    ${event.headSha?.slice(0, SHORT_SHA)}`,
  ci_run: (event) => `CI      ${event.name} ${event.state ?? event.status}${event.completedAt ? ` in ${clock(Math.max(0, event.completedAt - (event.startedAt ?? event.completedAt)))}` : ""} at head ${event.headSha?.slice(0, SHORT_SHA)}`,
  added_to_merge_queue: (event) => `QUEUED  by ${event.actor ?? null}`,
  removed_from_merge_queue: (event) => `DEQUEUED (${event.outcome})`,
  merged: (event) => `MERGED  by ${event.actor ?? null}`,
  closed: (event) => `CLOSED  ${event.row === null ? `pull request #${event.pr}` : `row #${event.row}`} by ${event.actor ?? null}`,
};

const githubDetail = (event: TraceEvent) => (GITHUB_DETAIL[event.kind] ?? (() => event.kind))(event);

/**
 * The session as one line of the totals: `reviewer-3406` run by Codex is not `reviewer-3406` run by Claude Code.
 * @param event the event whose session is named
 */
const actorOf = (event: TraceEvent) => `${event.session}${event.harness === "codex" ? " (codex)" : ""}`;

/**
 * The report for one row's events, as text.
 * `held` is the totals of the whole store, for the footer's "held from"; `now` is the reading's time, which an open phase runs to
 * A row can hold thousands of gh-ledger calls, so they are summarised, never listed one line each.
 * @param report what the report covers
 * @param report.number the number asked about
 * @param report.rows the rows it is about
 * @param report.prs the pull requests it is about
 * @param report.events the events of the row
 * @param report.ingest the transcript ingest report, when one was made
 * @param report.github the GitHub reading, when one was made
 * @param report.held the totals of the whole store, for the footer
 * @param report.now the time of the reading
 */
export function render({ number, rows, prs, events: found, ingest: ingested, github, held, now = Date.now() }: RowReportInput) {
  const events = repriceEvents(found).filter((event) => event.source !== "gh-ledger");
  const turns = events.filter((event) => event.kind === "turn");
  const out = [headerOf({ number, rows, prs }), ...waterfallLinesOf({ rows, prs, number, events: found, now }), ...eventsSection(events), ...summaryLines(events, turns)];
  if (turns.length > 0) out.push("per actor on this row:", ...actorTotals(turns));
  out.push(...footerLines({ ingested, held, found, github }));
  return out.join("\n");
}

/**
 * The first line of the report: the number asked about, and the rows and pull requests it names.
 * @param named the number, its rows and its pull requests
 * @param named.number the number asked about
 * @param named.rows the rows it is about
 * @param named.prs the pull requests it is about
 */
function headerOf({ number, rows, prs }: NumberedRows): string {
  const named = [rows.length > 0 ? `rows: ${rows.map((row) => `#${row}`).join(", ")}` : "", prs.length > 0 ? `pull requests: ${prs.map((pr) => `#${pr}`).join(", ")}` : ""].filter(Boolean);
  return `TRACE #${number}${named.length > 0 ? `  (${named.join("; ")})` : ""}`;
}

/**
 * The waterfall of each subject, as lines: a blank line and the drawn waterfall for each.
 * @param reading the rows, pull requests, number, events and time of the report
 * @param reading.rows the rows the number is about
 * @param reading.prs the pull requests that close those rows
 * @param reading.number the number asked about
 * @param reading.events the stored events
 * @param reading.now the time the waterfall runs to
 */
function waterfallLinesOf({ rows, prs, number, events, now }: WaterfallSubjects): string[] {
  return waterfallsOf({ rows, prs, number, events, now }).flatMap(({ title, waterfall: drawn }) => ["", ...renderWaterfall(drawn, { title, now })]);
}

/**
 * The events of the row, one line each, under the heading.
 * @param events the events of the row
 */
function eventsSection(events: TraceEvent[]): string[] {
  return ["", "EVENTS", ...(events.length === 0 ? ["no events: nothing in the store names this row or its pull requests within the ingested window (widen it with --since)."] : []), ...events.map((event) => line(event))];
}

/**
 * The count of events and turns, and the cost of the priced turns.
 * @param events the events of the row
 * @param turns the turns among them
 */
function summaryLines(events: TraceEvent[], turns: TraceEvent[]): string[] {
  const priced = turns.filter((event) => typeof event.costUsd === "number");
  const total = priced.reduce((sum, event) => sum + (event.costUsd ?? 0), 0);
  const sessions = [...new Set(events.filter((event) => event.source !== "github" && event.source !== "deferral-log").map((event) => event.session))];
  const fromGithub = events.filter((event) => event.source === "github").length;
  return ["", `${events.length} events (${fromGithub} from GitHub), ${turns.length} turns across ${sessions.length} sessions (${sessions.join(", ")})`,
    `cost $${total.toFixed(COST_DECIMALS)} over ${priced.length} priced turns; ${turns.length - priced.length} turns have a model with no price and are NOT in that total`];
}

/**
 * The footer of the report: what the ingest read, what is held, the GitHub calls, and what is not held.
 * @param footer what the report was made from
 * @param footer.ingested the transcript ingest report, when one was made
 * @param footer.held the totals of the whole store, for the footer
 * @param footer.found the events of the row
 * @param footer.github the GitHub reading, when one was made
 */
function footerLines({ ingested, held, found, github }: FooterInput): string[] {
  return [
    ...(ingested ? ingestLines(ingested) : []),
    ...(held ? ["TRANSCRIPTS HELD, per actor (the earliest turn or wake in the store; Claude Code sessions and Codex reviewer sessions):", ...heldFrom(held.actorsSince)] : []),
    ...ghCallLines({ events: found, held: held?.calls }),
    ...(held ? [deferralHeldLine(held.deferrals)] : []),
    ...(github ? [`GitHub: ${github.calls} REST calls (gh api); ${github.read} events read, ${github.added} new to the store`] : []),
    NOT_HELD, "", ...WATERFALL_DEFINITIONS, ...DEFINITIONS,
  ];
}

/**
 * The waterfall of each row the number names, or of the pull request alone when it closes none. A row's waterfall reads that row's events and the pull requests' that close it.
 * @param subjects the rows and pull requests of the number, and their events
 * @param subjects.rows the rows the number is about
 * @param subjects.prs the pull requests that close those rows
 * @param subjects.number the number asked about
 * @param subjects.events the stored events
 * @param subjects.now the time the waterfall runs to
 */
export function waterfallsOf({ rows, prs, number, events: stored, now }: WaterfallSubjects) {
  return subjectsOf({ rows, prs, number, events: stored }).map(({ title, found }) => ({ title, waterfall: waterfall({ events: found, now }) }));
}

/**
 * The events of each subject of a number: one per row it names (that row's events and its pull requests'), or the pull request alone when it closes none.
 * @param subjects the rows and pull requests of the number, and their events
 * @param subjects.rows the rows the number is about
 * @param subjects.prs the pull requests that close those rows
 * @param subjects.number the number asked about
 * @param subjects.events the stored events
 */
export function subjectsOf({ rows, prs, number, events: stored }: NumberSubjects) {
  const events = repriceEvents(stored);
  return rows.length > 0 ? rows.map((row) => ({ title: `row #${row}`, found: eventsForRow(events, { rows: [row], prs }) })) : [{ title: `pull request #${number}`, found: events }];
}

/** The totals of an empty store. */
export const emptyHeldTotals = (): HeldTotals => ({ actorsSince: new Map(), deferrals: { spans: 0, earliest: Infinity }, calls: emptyCallTotals() });

/**
 * The totals of events already in hand.
 * @param events the events, each id once
 * @returns the totals
 */
export function heldTotalsOf(events: TraceEvent[]): HeldTotals {
  let totals = emptyHeldTotals();
  for (const event of events) totals = countHeld(totals, event);
  return totals;
}

/**
 * What the footer says of the whole store, with one more of its events counted.
 * @param totals the totals so far, whose maps are added to
 * @param event an event of the store
 * @returns the totals with it
 */
export function countHeld(totals: HeldTotals, event: TraceEvent): HeldTotals {
  if (isOfASession(event)) keepEarliest(totals.actorsSince, event);
  const deferrals = event.kind === "deferral" ? countDeferral(totals.deferrals, event) : totals.deferrals;
  return { actorsSince: totals.actorsSince, deferrals, calls: countHeldCall(totals.calls, event) };
}

const countDeferral = (held: DeferralsHeld, event: TraceEvent): DeferralsHeld => ({ spans: held.spans + 1, earliest: Math.min(held.earliest, event.startedAt ?? event.at) });

/**
 * From when the store holds deferral spans: the log is kept from the first tick that wrote it, so a wait before that is in no record.
 * @param deferrals the spans the store holds
 */
function deferralHeldLine(deferrals: DeferralsHeld) {
  const { spans, earliest } = deferrals;
  if (spans === 0) return "DEFERRAL SPANS HELD: none in the store yet; a wait of this row's is NOT shown as absent, it is unrecorded (name it from the review event, the ledger's delivery and the seat's turns, and mark it inferred)";
  return `DEFERRAL SPANS HELD: ${spans} ended waits, the earliest started ${isoSeconds(earliest).slice(0, "YYYY-MM-DD HH:MM".length)}Z; a wait before the first tick that wrote the log is unrecorded, and one still open is not in it`;
}

/**
 * The earliest turn or wake the store holds, per kind of actor, over the whole store: an absence before it is "not read", never "nothing happened".
 * @param actorsSince the time of each kind's earliest event
 */
function heldFrom(actorsSince: HeldTotals["actorsSince"]) {
  return [...actorsSince].toSorted(([, a], [, b]) => a - b).map(([kind, at]) => `  ${kind.padEnd(28)} held from ${isoMinute(at)}Z`);
}

function isOfASession({ source }: TraceEvent) {
  return !["github", "gh-ledger", "deferral-log"].includes(source);
}

function keepEarliest(first: Map<string, number>, event: TraceEvent) {
  const kind = kindOfActor(event);
  first.set(kind, Math.min(first.get(kind) ?? Infinity, event.at));
}

/**
 * The KIND of actor, for "since when do we hold its transcripts": a worker or reviewer per row is one kind.
 * @param event an event of a session
 */
function kindOfActor(event: TraceEvent) {
  const kind = /^(worker|reviewer)-/.test(event.session) ? event.session.split("-", 1)[0] : event.session.replace(/^unnamed:.*/, "unnamed (no order named it)").replace(/^codex:.*/, "other directory");
  return `${kind}${event.harness === "codex" ? " (codex)" : ""}`;
}

/**
 * One line per actor of the row: its turns, its priced cost, and its output tokens.
 * @param turns the turns of the row
 */
function actorTotals(turns: TraceEvent[]) {
  const byActor: Map<string, ActorTotal> = new Map();
  for (const turn of turns) {
    const actor = actorOf(turn);
    byActor.set(actor, addTurn(byActor.get(actor) ?? { turns: 0, priced: 0, cost: 0, output: 0 }, turn));
  }
  return [...byActor].map(([actor, t]) => `  ${actor.padEnd(26)} ${String(t.turns).padStart(4)} turns  $${t.cost.toFixed(COST_DECIMALS)} over ${t.priced} priced  out ${t.output}`);
}

function addTurn(total: ActorTotal, { tokens, costUsd }: TraceEvent): ActorTotal {
  const counted = { ...total, turns: total.turns + 1, output: total.output + (tokens?.output ?? 0) };
  if (typeof costUsd !== "number") return counted;
  return { ...counted, priced: total.priced + 1, cost: total.cost + costUsd };
}

function line(event: TraceEvent): string {
  const when = isoSeconds(event.at);
  const who = event.session.padEnd(18);
  if (event.source === "github") return `${when}  ${who} ${githubDetail(event)}`;
  if (event.kind === "deferral") return `${when}  ${who} DEFERRED ${event.causeKey}  waited ${clock((event.completedAt ?? event.at) - (event.startedAt ?? event.at))} (from ${isoSeconds(event.startedAt ?? event.at)}Z), ${event.how}`;
  if (event.kind === "turn" && event.tokens) return `${when}  ${who} ${turnDetail(event, event.tokens)}`;
  if (event.kind === "wake") {
    const lag = event.deliveryLagMs === undefined ? "" : `  lag ${clock(event.deliveryLagMs)}`;
    return `${when}  ${who} WAKE   ${event.causeKey ?? "(no ledger line)"}${lag}`;
  }
  return `${when}  ${who} COMPACTION`;
}

function turnDetail(event: TraceEvent, tokens: NonNullable<TraceEvent["tokens"]>) {
  const cost = event.costUsd === undefined ? "$?" : `$${event.costUsd.toFixed(COST_DECIMALS)}`;
  const wall = event.wallClockMs === undefined ? "?" : clock(event.wallClockMs);
  return `turn   ${wall.padStart(7)}  ${cost.padStart(8)}  ${tokenLine(tokens)}  ${event.model}${event.sidechain ? " (subagent)" : ""}`;
}

/**
 * The transcript half of the footer: what this run read, and from when the state holds the transcripts, so an absence before that is not read as "nothing happened".
 * @param ingested the transcript ingest report
 */
export function ingestLines(ingested: IngestReport) {
  const lines = [`ingested ${ingested.read} transcripts (${ingested.bytesRead} bytes read; ${ingested.unchanged} unchanged since the last run); ${ingested.unreadableLines} unreadable lines; `
    + `${ingested.failed.length} files failed${ingested.failed.map((f) => `\n  ${f}`).join("")}`, `${ingested.codexRead} of those were Codex reviewer sessions (read from ~/.codex/sessions, never written)`];
  if (ingested.coldStart) lines.push(`COLD START (every transcript in the window read from its first byte): ${ingested.coldStart}`);
  for (const reason of ingested.reread) lines.push(`read again from byte 0: ${reason}`);
  if (ingested.heldBack > 0) lines.push(`${ingested.heldBack} messages written in the last 5 minutes are held back to the next run (a message may still be gaining blocks, and its turn is built from the last)`);
  if (ingested.ghCalls) lines.push(...ghIngestLines(ingested.ghCalls));
  if (ingested.deferrals) lines.push(...deferralIngestLines(ingested.deferrals));
  lines.push(transcriptStateLine(ingested));
  return lines;
}

/**
 * The footer line that says from when the state holds the transcripts, so an absence before that is not read as "nothing happened".
 * @param ingested the transcript ingest report
 */
function transcriptStateLine(ingested: IngestReport): string {
  return `TRANSCRIPT STATE: holds each transcript from the run that first read it, the first run being ${isoMinute(ingested.firstRunAt)}Z over transcripts modified after ${isoMinute(ingested.firstRunSince)}Z. `
    + "A transcript is read from its first byte then, but one last modified before that window is not in the store: absence before it is not \"nothing happened\".";
}

/**
 * The deferral half of the ingest footer.
 * @param report the deferral ingest report
 */
function deferralIngestLines(report: DeferralsReport) {
  const lines = [`deferral logs: ${report.read} read, ${report.unchanged} unchanged since the last run, ${report.spans} spans, ${report.added} new to the store`];
  for (const file of report.absent) lines.push(`  no log at ${file}: the gate has not ticked since it began writing one, so NO deferral span is held`);
  for (const file of report.failed) lines.push(`  failed: ${file}`);
  for (const reason of report.reread) lines.push(`  read again from byte 0: ${reason}`);
  return lines;
}
