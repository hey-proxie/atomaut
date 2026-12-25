// @ts-check
/**
 * Imports node:* modules only, so work-tick.ts can take this file without a cycle and a test can import it without a gate.
 */
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import type { TickRecordState } from "../work-tick-health/tick-record-state.ts";
import { readTickRecordState } from "../work-tick-health/tick-record-state.ts";

import type { CostLine, TickRecord } from "../work-tick-health/tick-reading.ts";
import { MS_PER_SECOND, TICK_KILLED, TICK_OVERRAN, TICK_SLOW_SECONDS, clock, isSlowTick, parseCostLines, seconds, tickRecordOf } from "../work-tick-health/tick-reading.ts";
export { TICK_KILLED, TICK_OVERRAN, TICK_RECORD_WINDOW_MS, TICK_SLOW_SECONDS, isSlowTick, overranWakesOf, parseCostLines, percentile, tickHealthLine, tickHealthOf, tickRecordOf, tickWallIsHigh } from "../work-tick-health/tick-reading.ts";
export type { CostLine, SlowTick, TickRecord, OverranWakes, TickHealth } from "../work-tick-health/tick-reading.ts";
export type { TickRecordState } from "../work-tick-health/tick-record-state.ts";
export { readTickRecordState, tickRecordUnwrittenLine } from "../work-tick-health/tick-record-state.ts";

/** The marker beside the ledger and the cost file, so one directory holds the tick's runtime state. */
export const TICK_MARKER_FILE = "tick-running.json";
/** The record's own state, beside the same ledger: the standing comment's id, and whether the last write was refused. */
export const TICK_RECORD_FILE = "tick-record.json";
/** The first line of the one standing comment, so the tick finds it again after its cached id is lost. A line of its own that nothing else writes. */
export const TICK_RECORD_MARKER = "<!-- tick-record: agent-org#1208 -->";
/** The project declaration's key under `units` (beside `traceWeeklyIssue`): the issue number of the standing row, in the FIRST declared tracker's repository. */
export const TICK_RECORD_ISSUE_KEY = "tickRecordIssue";
/** Slow ticks the table shows, newest first; the count of the rest is said, so a bad day cannot grow the comment past GitHub's body limit. */
export const TICK_RECORD_TABLE_ROWS = 30;

/** @param ledgerPath @returns the text */
export function tickMarkerPath(ledgerPath: string): string {
  return join(dirname(ledgerPath), TICK_MARKER_FILE);
}

/** @param ledgerPath @returns the text */
export function tickRecordPath(ledgerPath: string): string {
  return join(dirname(ledgerPath), TICK_RECORD_FILE);
}

/**
 * The threshold in force: the constant, unless `A11Y_TICK_SLOW_SECONDS` names another positive number. The override is the TEST'S seam -- a test cannot
 * wait three minutes -- and nothing in `host/` sets it.
 * @param [environment] @returns the number
 */
export function slowThresholdSeconds(environment: NodeJS.ProcessEnv = process.env): number {
  const named = Number(environment.A11Y_TICK_SLOW_SECONDS);
  return Number.isFinite(named) && named > 0 ? named : TICK_SLOW_SECONDS;
}

export type TickOrder = { session: string, cause: string, subject: string, discriminator: string, prompt: string, causeKey: string };
export type Marker = { at: number, pid: number | null, unreadable: boolean, phase: string | null, phaseAt: number | null };

/**
 * The tick's phase boundaries, written into its start marker (agent-org#1542): each call replaces the marker with the same start and the phase begun
 * now, so a killed tick's reader can say where it sat. NEVER THROWS: a marker that cannot be written does not fail the tick, and the first refusal is
 * said once, because a tick that recorded no phase is one whose killed wake will say so.
 * @param path the marker file
 * @param start the tick's start: when it began and its process
 * @param start.at when the tick began, in epoch milliseconds
 * @param start.pid the tick's process id
 * @param say where a refusal is written, stderr by default
 * @returns the function that records a phase
 */
export function phaseMarker(path: string, start: { at: number; pid: number; }, say: (text: string) => void = (text) => process.stderr.write(text)) {
  const sayOnce = sayFirstOnly(say);
  return (phase: string) => {
    try {
      writeStartMarker(path, { ...start, phase, phaseAt: Date.now() });
    } catch (error) {
      sayOnce(phaseRefusalText(path, error));
    }
  };
}

function sayFirstOnly(say: (text: string) => void): (text: string) => void {
  let isSaid = false;
  return (text) => {
    if (isSaid) return;
    isSaid = true;
    say(text);
  };
}

function phaseRefusalText(path: string, error: unknown): string {
  return `TICK PHASE NOT RECORDED at ${path}: ${String((error as Error)?.message ?? error).split("\n", 1)[0]}. A killed tick will not say which phase it was in.\n`;
}

/**
 * Written whole through a rename, so a reader sees the marker before a phase boundary or after it and never half of one (agent-org#1542).
 * @param path the marker file
 * @param marker the start marker to write
 * @param marker.at when the tick began, in epoch milliseconds
 * @param marker.pid the tick's process id
 * @param marker.phase the phase the tick is in, when it has named one
 * @param marker.phaseAt when that phase began, in epoch milliseconds
 */
export function writeStartMarker(path: string, marker: { at: number; pid: number; phase?: string; phaseAt?: number; }) {
  writeJsonWhole(path, marker);
}

/**
 * Writes a value as JSON whole through a rename, so a reader never sees half of it.
 * @param path the file to write
 * @param value the value to write as JSON
 */
function writeJsonWhole(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(value)}\n`);
  renameSync(temporary, path);
}

/**
 * Clears the marker only if THIS process wrote it: a tick run by hand beside the timer's must not clear the timer's, and a marker replaced by a later
 * tick is that tick's. Idempotent, and a marker that is gone or unreadable is left to the reader of it.
 * @param path the marker file
 * @param pid the process that must have written it
 */
export function clearOwnMarker(path: string, pid: number) {
  if (readMarker(path)?.pid === pid) rmSync(path, { force: true });
}

/**
 * The marker, or `null` when there is none. A file that is THERE and cannot be parsed is a marker too, with `unreadable` set and the file's own
 * modification time as its `at`: absence of a reading is not absence of a killed tick, and a tick killed mid-write is exactly the one that leaves one.
 * Any other failure to read (a permission, a directory in its place) throws, and the caller says so. A phase is kept only as a name with its time, as a pair or not at all.
 * @param path the marker file
 * @returns the marker, or null when there is none
 */
export function readMarker(path: string): Marker | null {
  const text = markerTextOf(path);
  if (text === null) return null;
  return markerOfText(text) ?? { at: statSync(path).mtimeMs, pid: null, unreadable: true, phase: null, phaseAt: null };
}

function markerTextOf(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

function markerOfText(text: string): Marker | null {
  try {
    const { at, pid, phase, phaseAt } = JSON.parse(text);
    return Number.isFinite(at) && Number.isInteger(pid) ? namedMarkerOf({ at, pid, phase, phaseAt }) : null;
  } catch {
    // eslint-disable-next-line clean-code/ai-no-inline-comments -- an empty catch gives its reason (no-empty)
    // Falls through to the same answer a parseable file with the wrong fields gets: a marker whose author is unknown.
    return null;
  }
}

function namedMarkerOf({ at, pid, phase, phaseAt }: { at: number; pid: number; phase: unknown; phaseAt: unknown }): Marker {
  const isNamed = typeof phase === "string" && typeof phaseAt === "number" && Number.isFinite(phaseAt);
  return { at, pid, unreadable: false, phase: isNamed ? phase : null, phaseAt: isNamed ? phaseAt : null };
}

/**
 * The marker a DEAD tick left, or `null`. A marker whose process is still alive is a tick running beside this one (one started by hand), not a killed
 * one, and is not reported. The cost of the liveness test, stated: a pid reused by an unrelated process within the interval hides one killed tick.
 * The marker is used rather than `OnFailure=`, which would need a second unit on every host that reaches `ceo` with no ledger. A kill during `ExecStartPre`
 * happens before this process exists, so no marker is written; the unit's own failure is read by `incident:gate-crash`.
 * @param path the marker file
 * @param sources the liveness check, by default the process table
 * @param sources.alive whether a pid is still running
 * @returns the marker, or null when there is none
 */
export function readKilledTick(path: string, { alive = isProcessAlive }: { alive?: (pid: number) => boolean; } = {}): Marker | null {
  const marker = readMarker(path);
  if (marker === null) return null;
  return marker.pid !== null && alive(marker.pid) ? null : marker;
}

/**
 * Whether a process is running.
 * @param pid the process id
 * @returns whether it holds
 */
function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * A span as the wake reads it: `8 m 31 s`, or `40 s` under a minute, in whole seconds.
 * @param ms the span in milliseconds
 */
const elapsed = (ms: number) => {
  const total = Math.round(ms / MS_PER_SECOND);
  return total >= 60 ? `${Math.floor(total / 60)} m ${total % 60} s` : `${total} s`;
};

/** The cost file beside the wake ledger: one line per tick. `work-tick.ts` writes it and re-exports this name; the readers below take it from here, a leaf. */
export const TICK_COST_FILE = "tick-cost.jsonl";

/** The title and the body the standing row is created with: the marker is not in it (the marker is the COMMENT's), and the body says how to name it in the declaration. */
export const TICK_RECORD_ROW_TITLE = "Tick record: slow ticks and the tick wall p50/p95 (standing row, written by the tick)";
export function tickRecordRowBody(): string {
  return "The work tick records a tick that ran past its limit HERE, as ONE comment it edits in place (a marker line, then the rolling 24 h table and the p50/p95 tick wall), "
    + "and wakes no session for it (agent-org#1208, chairman a11ign#928). A tick that was KILLED still wakes `ceo`: it left no cost line, so there is nothing to record.\n\n"
    + `This row was created once by the tick and its number is kept in the tick's state. To name it in the project declaration, set \`units.${TICK_RECORD_ISSUE_KEY}\` in `
    + "`.agent-org/project.json` to this number; a declared row wins over the kept one. It is created for the ceo lane and not marked ready, so it is not offered as work.";
}

/**
 * THE STANDING ROW, NAMED OR CREATED ONCE (done-when 2). The declaration's row wins; else the one this tool created before; else `create` runs ONCE and the new number is
 * written to the state file BEFORE anything else is done with it, so a later failure cannot make the next tick create a second row. Never a title search. A create that
 * fails is a refusal like any refused write (unwritten, retried by the next tick, never a wake).
 * @param given the declaration, the record's state, where the state is kept, and how to create a row
 * @param given.declarationText the project declaration's text
 * @param given.state the record's state
 * @param given.statePath the file the state is kept in
 * @param given.create creates the standing row in a repository and returns its number
 */
export function standingRowFor({ declarationText, state, statePath, create }:
  { declarationText: string; state: TickRecordState; statePath: string; create: (repository: string) => number }): { repo: string; issue: number } | { refusal: string } {
  const target = tickRecordTargetFrom(declarationText, state.row);
  if ("refusal" in target) return target;
  if (target.issue !== null) return { repo: target.repo, issue: target.issue };
  const issue = createdStandingRow({ repo: target.repo, create });
  if (typeof issue !== "number") return issue;
  keepStandingRow({ statePath, state, issue, repo: target.repo });
  return { repo: target.repo, issue };
}

function createdStandingRow({ repo, create }: { repo: string; create: (repository: string) => number }): number | { refusal: string } {
  try {
    return create(repo);
  } catch (error) {
    return { refusal: `the standing row could not be created in ${repo} (${refusalLine(error)})` };
  }
}

function keepStandingRow({ statePath, state, issue, repo }: { statePath: string; state: TickRecordState; issue: number; repo: string }): void {
  try {
    writeTickRecordState(statePath, { ...state, row: issue });
  } catch (error) {
    process.stderr.write(`TICK RECORD ROW #${issue} CREATED IN ${repo} BUT NOT KEPT at ${statePath}: ${String((error as Error).message).split("\n", 1)[0]}. Declare units.${TICK_RECORD_ISSUE_KEY}: ${issue} in the project declaration, or the next tick creates another.\n`);
  }
}

/**
 * The standing row, from the project declaration's text: `units.tickRecordIssue` in the FIRST declared tracker's repository (the heartbeat's own rule: one object,
 * one repository). Never searched for by title. A declared row wins; otherwise the row this tick tool created before (`created`, from the state file); otherwise
 * `issue` is `null`, which is "none yet, create it once". A reason, and never a default, when the declaration cannot be read or names no tracker.
 * @param text the project declaration's text
 * @param created the row this tool created before, or null
 * @returns the target, or a refusal
 */
export function tickRecordTargetFrom(text: string, created: number | null = null): { repo: string; issue: number | null } | { refusal: string } {
  const parsed = declarationOf(text);
  if (parsed === undefined) return { refusal: "the project declaration is not valid JSON" };
  const repository = Array.isArray(parsed?.tracker) ? parsed.tracker[0]?.repo : undefined;
  if (typeof repository !== "string" || repository === "") return { refusal: "the project declaration names no tracker repository" };
  const issue = parsed?.units?.[TICK_RECORD_ISSUE_KEY];
  if (issue !== undefined && !(Number.isInteger(issue) && issue > 0)) return { refusal: `the project declaration's units.${TICK_RECORD_ISSUE_KEY} is not a positive integer` };
  return { repo: repository, issue: issue ?? created };
}

/**
 * The parsed declaration, or `undefined` when the text is not JSON (JSON.parse never gives `undefined`).
 * @param text the project declaration's text
 */
function declarationOf(text: string) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** The standing comment, as the tick reaches it: injected, because this file names no `gh` (`gh-call-ratchet.test.ts`). `find` and `post` answer the comment's id, or `null` when unread. */
export type RecordIo = { find: () => number | null; post: (body: string) => number | null; edit: (id: number, body: string) => void };

export type RecordOutcome = "not-due" | "written" | "unwritten";

/**
 * THE SLOW TICK'S RECORD, AND THE RETRY OF ONE THAT FAILED. Due when this tick is slow, or when an earlier write is still unwritten (so a refused write is retried by
 * the very next tick, slow or not). A fast tick with nothing owed writes nothing, so the row is touched only when there is something to say.
 *
 * A REFUSED WRITE IS A STATE AND NEVER A WAKE: it sets `unwritten` in the state file, `org-health` reads it (`tickRecordUnwrittenLine`), and the next tick tries again. The
 * fallback this replaced, an order to `ceo` per overrun, is what the row removed. A slow tick wakes nobody, because `ceo` cannot act on one overrun turn by turn and reads the trend daily.
 * NEVER THROWS: a tick that did its work must not become a failure because its record could not be written. `io` is `{ refusal }` when the standing row can be neither named
 * nor created, which is a refused write like any other. `io` may be a function, so an ordinary tick that owes nothing does not read the declaration or create a row.
 * A cached id that no longer takes an edit (the comment was deleted) is forgotten, so the retry finds or posts the comment again.
 *
 * @param given the tick's cost line, the cost file, the state, the standing comment and what to say
 * @param given.line this tick's cost line, or null
 * @param given.costText the cost file's text
 * @param given.now the current time, in epoch milliseconds
 * @param given.thresholdSeconds the limit a slow tick is over
 * @param given.costPath the cost file's path, named in the body
 * @param given.statePath the file the record's state is kept in
 * @param given.io the standing comment's reads and writes, or the refusal that stands in for them
 * @param given.say where a line is written, stderr by default
 */
export function recordSlowTick({ line, costText, now, thresholdSeconds = TICK_SLOW_SECONDS, costPath, statePath, io, say = (text) => process.stderr.write(text) }:
  { line: CostLine | null; costText: string; now: number; thresholdSeconds?: number; costPath: string; statePath: string; io: RecordIo | { refusal: string } | (() => RecordIo | { refusal: string }); say?: (text: string) => void }): RecordOutcome {
  const state = readTickRecordState(statePath, now);
  const owed = (line !== null && isSlowTick(line, thresholdSeconds)) || state.unwritten !== null;
  return owed ? recordOwed({ state, line, costText, now, thresholdSeconds, costPath, statePath, io, say }) : "not-due";
}

function recordOwed({ state, line, costText, now, thresholdSeconds, costPath, statePath, io, say }: { state: TickRecordState; line: CostLine | null; costText: string; now: number; thresholdSeconds: number; costPath: string; statePath: string; io: RecordIo | { refusal: string } | (() => RecordIo | { refusal: string }); say: (text: string) => void }): RecordOutcome {
  const target = typeof io === "function" ? io() : io;
  if ("refusal" in target) return refuseRecord({ statePath, now, state, why: target.refusal, forgetId: false, say });
  return writeOrRefuse({ target, state, line, costText, now, thresholdSeconds, costPath, statePath, say });
}

function writeOrRefuse({ target, state, line, costText, now, thresholdSeconds, costPath, statePath, say }: { target: RecordIo; state: TickRecordState; line: CostLine | null; costText: string; now: number; thresholdSeconds: number; costPath: string; statePath: string; say: (text: string) => void }): RecordOutcome {
  try {
    const body = renderTickRecord(tickRecordOf(parseCostLines(costText), { now, thresholdSeconds, current: line }), { now, thresholdSeconds, costPath });
    return writeRecord({ target, body, cachedId: state.commentId, statePath, now, say });
  } catch (error) {
    return refuseRecord({ statePath, now, state, why: refusalLine(error), forgetId: true, say });
  }
}

function refuseRecord({ statePath, now, state, why, forgetId, say }: { statePath: string; now: number; state: TickRecordState; why: string; forgetId: boolean; say: (text: string) => void }): RecordOutcome {
  const next: TickRecordState = { commentId: forgetId ? null : state.commentId, row: readTickRecordState(statePath, now).row, unwritten: { since: state.unwritten?.since ?? now, why } };
  writeStateOrSay({ statePath, state: next, say, after: "." });
  say(`TICK RECORD NOT WRITTEN (${why}); the next tick retries it and org-health says so. No session is woken for a slow tick.\n`);
  return "unwritten";
}

function writeRecord({ target, body, cachedId, statePath, now, say }: { target: RecordIo; body: string; cachedId: number | null; statePath: string; now: number; say: (text: string) => void }): RecordOutcome {
  const id = saveRecordComment({ target, body, cachedId });
  writeStateOrSay({ statePath, state: { commentId: id, row: readTickRecordState(statePath, now).row, unwritten: null }, say, after: ". The record itself is written." });
  return "written";
}

/**
 * Writes the record's state, and says the refusal on stderr when it cannot be written: the record itself is not undone.
 * @param given the state file, the state to write, the line writer, and what the line says after the reason
 * @param given.statePath the state file
 * @param given.state the state to write
 * @param given.say where a line is written
 * @param given.after the words that follow the reason on the line
 */
function writeStateOrSay({ statePath, state, say, after }: { statePath: string; state: TickRecordState; say: (text: string) => void; after: string }): void {
  try {
    writeTickRecordState(statePath, state);
  } catch (error) {
    say(`TICK RECORD STATE NOT WRITTEN at ${statePath}: ${String((error as Error).message).split("\n", 1)[0]}${after}\n`);
  }
}

/**
 * Written whole through a rename, so a tick killed mid-write leaves the old state and never half of one.
 * @param path the state file
 * @param state the record's state to write
 */
export function writeTickRecordState(path: string, state: TickRecordState) {
  writeJsonWhole(path, state);
}

function saveRecordComment({ target, body, cachedId }: { target: RecordIo; body: string; cachedId: number | null }): number | null {
  let id = cachedId ?? target.find();
  if (id === null) id = target.post(body);
  else target.edit(id, body);
  return id;
}

/**
 * The first line of a refused write: its stderr when it has one, else its message. What the retry says happened.
 * @param error what the write threw
 * @returns the first line
 */
function refusalLine(error: unknown): string {
  return String((error as any)?.stderr ?? "").trim().split("\n", 1)[0] || String((error as Error)?.message ?? error).split("\n", 1)[0];
}

/**
 * The standing comment's whole body. It is replaced, never appended to, so the row holds one comment however many ticks overran; the p50/p95 are over every tick
 * of the window and say so, and a `null` is "no tick", not a zero.
 * @param record the window's record
 * @param where where the cost file is, and the window's end and limit
 * @param where.now the instant the window ends, in epoch milliseconds
 * @param where.thresholdSeconds the limit a slow tick is over
 * @param where.costPath the cost file's path
 * @returns the text
 */
export function renderTickRecord(record: TickRecord, { now, thresholdSeconds = TICK_SLOW_SECONDS, costPath }: { now: number; thresholdSeconds?: number; costPath: string; }): string {
  return [
    TICK_RECORD_MARKER,
    `**Tick record** (agent-org#1208), updated ${clock(now)}. One comment, edited in place by the tick; a slow tick wakes no session, and a KILLED tick still does (\`tick-overran\`).`,
    "",
    `Last 24 h, read from \`${costPath}\`: **${record.ticks}** ticks, wall **p50 ${secs(record.p50Ms)} s, p95 ${secs(record.p95Ms)} s** (every tick, nearest rank, \`ExecStartPre\` included); `
      + `**${record.slow.length}** over the ${thresholdSeconds} s limit.`,
    "",
    ...slowTicksSection(record),
    "",
  ].join("\n");
}

function slowTicksSection(record: TickRecord): string[] {
  const shown = record.slow.slice(0, TICK_RECORD_TABLE_ROWS);
  if (shown.length === 0) return ["No tick in the window was over the limit."];
  return [
    "| started (UTC) | wall s | CPU s | longest phase | phase wall s | phase CPU s |",
    "| --- | ---: | ---: | --- | ---: | ---: |",
    ...shown.map((tick) => `| ${clock(tick.startedAt)} | ${seconds(tick.wallMs)} | ${seconds(tick.cpuMs)} | \`${tick.phase}\` | ${seconds(tick.phaseWallMs)} | ${secs(tick.phaseCpuMs)} |`),
    ...(record.slow.length > shown.length ? ["", `…and ${record.slow.length - shown.length} older slow ticks in the window.`] : []),
  ];
}

const secs = (ms: number | null) => (ms === null ? "n/a" : seconds(ms));

/**
 * The order for a tick that never finished, or none. `foundAt` is when the tick that read the marker began, so the time the dead tick ran is an UPPER
 * bound (it ended no later than this); the unit's `TimeoutStartSec` is the usual ender, and a killed tick writes no cost line, which is why the order
 * points at the lines before it. A killed tick writes no cost line, so it has no trend, which is why it is the half that still wakes `ceo`.
 * The order is keyed on the tick's start time, which `wake`'s ledger never delivers twice, and the marker is replaced by the tick that reads it.
 * The phase is read first, when the marker names one, and the cost lines before it come second, because a killed tick writes none of its own.
 * The time in the phase is an upper bound, as the time in the tick is.
 *
 * @param marker the marker the dead tick left, or null
 * @param where where the tick ran and where its cost lines are
 * @param where.foundAt when the tick that read the marker began, in epoch milliseconds
 * @param where.costPath the cost file's path
 * @returns the orders for wake
 */
export function killedTickOrders(marker: Marker | null, { foundAt, costPath }: { foundAt: number; costPath: string; }): TickOrder[] {
  if (marker === null) return [];
  const startedAt = Math.round(marker.at);
  return [{
    session: "ceo", cause: "tick-overran", subject: TICK_KILLED, discriminator: String(startedAt),
    prompt: `A TICK WAS KILLED. The one that started at ${clock(startedAt)} never finished: its start marker was still there when the tick that started at `
      + `${clock(foundAt)} began, and a tick that ends by itself clears it. It ran at most ${seconds(foundAt - startedAt)} s (it ended before this one began); `
      + `\`TimeoutStartSec\` is the usual ender, then a restart${marker.unreadable ? ". THE MARKER WAS UNREADABLE, so that start time is the file's modification time" : ""}.\n`
      + killedPhaseText(marker, { foundAt, costPath }),
    causeKey: `ceo/${TICK_OVERRAN}/${TICK_KILLED}-${startedAt}`,
  }];
}

function killedPhaseText(marker: Marker, { foundAt, costPath }: { foundAt: number; costPath: string; }): string {
  return marker.phase === null || marker.phaseAt === null
    ? "No phase was recorded, so the marker cannot say where it was killed. A killed tick writes no cost line, so look at the ones before it: "
      + `\`tail -n 5 ${costPath}\` (phases, then the slowest and hottest command lines), and at the unit's own journal for what it said last.`
    : `It was in phase "${marker.phase}" for at most ${elapsed(foundAt - marker.phaseAt)} when it was killed (the last phase it began at ${clock(marker.phaseAt)}). `
      + "Read the unit's own journal from that time first: it says what the phase was waiting on. Then the cost lines before it, "
      + `\`tail -n 5 ${costPath}\` (phases, then the slowest and hottest command lines).`;
}

/**
 * Hands the orders to `wake` on its stdin, the way the gate does, so the delivery, the ledger and the once-only rule are `wake`'s and not a second copy.
 * NEVER THROWS and never changes the tick's exit: a report that cannot be delivered is said on stderr, and a tick that did its work must not become a
 * failure because the report on it could not go. Returns whether `wake` took the orders.
 *
 * @param orders the orders to deliver
 * @param given the node binary, its arguments, and the spawn and the output, both injectable
 * @param given.node the node binary to run
 * @param given.args the arguments of the wake command
 * @param given.spawn runs the command, `spawnSync` by default
 * @param given.say where a line is written, stderr by default
 */
export function isTickOrderDelivered(orders: TickOrder[], { node, args, spawn = spawnSync, say = (text) => process.stderr.write(text) }: { node: string; args: string[]; spawn?: typeof spawnSync; say?: (text: string) => void; }): boolean {
  if (orders.length === 0) return false;
  const kinds = orders.map((order) => order.subject).join(", ");
  const ran = spawn(node, args, { encoding: "utf8", input: orders.map((order) => `${JSON.stringify(order)}\n`).join("") });
  if (ran.stdout) process.stdout.write(ran.stdout);
  if (ran.stderr) say(ran.stderr);
  const failed = ran.error?.message ?? (ran.status === 0 ? null : `it exited ${ran.status}: the order had nowhere to go`);
  if (failed !== null) say(`TICK HEALTH NOT DELIVERED (${kinds}): wake could not take it (${failed}).\n`);
  return failed === null;
}
