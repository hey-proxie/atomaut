// @ts-check
import { checkNote, promptNote, queueNote, reasonOf } from "../board-view/run-reason.ts";
import { isParked, overrideNote, rebaseNote, releasedNote, retargetNote, runStatus, stackedOn, stackNote, verdictNote, waitNote, workingNote } from "../board-view/pull-status-and-notes.ts";
import { waitingOnCrashed, waitsOnLine } from "../board-view/card-note.ts";
import { crashedHoldsNote } from "../board-view/crashed-blockers.ts";
import { sharedRunNote } from "../board-view/run-terminal.ts";
import { stackedOnItNote, stackWaitNote } from "../board-view/stack-wait.ts";
import { cycleNote } from "../board-view/wait-cycles.ts";
import { readoptNote } from "../board-view/readopt-note.ts";
import { cutListNote } from "../board-view/overlap-hold.ts";
import { learnsLine } from "../board-view/ticket-change.ts";
import { conflictNote } from "../board-view/pull-conflict.ts";
import { openPulls } from "../board-view/view-types-and-filters.ts";
import type { RunStatus } from "../board-view/view-types-and-filters.types.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { logOf, type RunEvent } from "../queue/run-log.ts";

/** The statuses that say by themselves where a run is: settled, or waiting on a review or a merge. */
export const SELF_EXPLAINED: ReadonlySet<RunStatus> = new Set<RunStatus>(["completed", "checked", "cancelled", "awaiting-review", "not-merging", "ready-to-merge", "published"]);

/** One run as the scenario left it: its key, its status, whether that status says by itself where the run is, the reason its card shows (null for none), and its run log. */
export type RunVerdict = Readonly<{ key: string; status: RunStatus; explained: boolean; reason: string | null; log: readonly RunEvent[] }>;

/**
 * Whether `status` says by itself where the run is: one of {@link SELF_EXPLAINED}, except Awaiting review over pull requests already approved at their heads. PURE.
 * Once every pull request is approved at its head, awaiting review is no reason, since the run can then wait on something the status does not say, such as a cancelled required check.
 * @param entry the run's entry in the queue
 * @param status the run's status, as runStatus gives it
 */
const explainsItself = (entry: Entry, status: RunStatus): boolean => SELF_EXPLAINED.has(status) && !(status === "awaiting-review" && approvedAtHeads(entry));

/**
 * Whether every open pull request of the run was last read approved at its head. False for a run with none. PURE.
 * @param entry the run's entry in the queue
 */
function approvedAtHeads(entry: Entry): boolean {
  const heads = openPulls(entry).map(({ url }) => entry.pullHeads?.[url]);
  return heads.length > 0 && heads.every((head) => head?.approved === true || head?.review === "approved");
}

/** Every run of `queue`, as its card reads at `now`, with its run log. PURE. */
export function verdicts(queue: Queue, now: number): RunVerdict[] {
  return queue.entries.map((entry) => {
    const status = runStatus(entry, queue.entries);
    return { key: entry.ticket.key, status, explained: explainsItself(entry, status), reason: shownReason(entry, queue.entries, now), log: logOf(queue, entry.ticket.key) };
  });
}

/**
 * The first line the card shows that says why the run is where it is, or null when it shows none. PURE.
 * @param entry the run's entry in the queue
 * @param entries every entry of the queue, for the lines that read the other runs
 * @param now the board's clock, in epoch milliseconds
 */
export function shownReason(entry: Entry, entries: readonly Entry[], now: number): string | null {
  return cardLines(entry, entries, now)[0] ?? null;
}

/**
 * Every line the card's note shows that says where the run is, in the page's order. PURE.
 * The card keeps its own list from the same board-view builders, shorter than the card's note: it leaves out the lines that need the running board and that no scenario sets (the publisher, the update banner, the pull requests' reviews, the CI line), and those that say nothing of why a run is where it is.
 * @param entry the run's entry in the queue
 * @param entries every entry of the queue, for the lines that read the other runs
 * @param now the board's clock, in epoch milliseconds
 */
export function cardLines(entry: Entry, entries: readonly Entry[], now: number): string[] {
  const stacked = stackedOn(entry, entries);
  const stalled = workingNote(entry, now);
  const lines: (string | null | undefined)[] = [
    promptNote(entry), sharedRunNote(entry, entries), waitsOnLine(entry, entries), stacked.length > 0 ? stackNote(stacked, entry.overlapStack) : null, stackWaitNote(entry, entries), stackedOnItNote(entry, entries),
    rebaseNote(entry), waitNote(entry, entries), releasedNote(entry), crashedHoldsNote(entry, waitingOnCrashed(entry.ticket.key, entries), now), cycleNote(entry, entries), entry.sessionNote, readoptNote(entry), overrideNote(entry), cutListNote(entry, entries),
    reasonOf(entry, now).line, learnsLine(entry), verdictNote(entry), retargetNote(entry), checkNote(entry), queueNote(entry), conflictNote(entry),
    stalled?.stalled === true ? stalled.text : null, isParked(entry) ? "Still open: answer the agent in its terminal" : null,
  ];
  return lines.filter((line): line is string => typeof line === "string" && line !== "");
}

/**
 * Whether a run is stuck with no reason shown: a status that does not say why by itself, and no line that does. PURE.
 * Every other status with no line is a run a person would find stuck and not know why. A run still In progress with nothing said has lost track: the scenarios end with every worker done.
 * @param verdict the run's verdict
 */
export const isStuck = (verdict: RunVerdict): boolean => !verdict.explained && verdict.reason === null;

/** One scenario's result: its name, what it injected, every run as it left it, and the lines the board wrote to its journal (stderr) while it ran. */
export type ScenarioResult = Readonly<{ name: string; faults: string; runs: readonly RunVerdict[]; journal: readonly string[] }>;

/**
 * The runs a scenario left stuck with no reason shown. PURE.
 * @param result the scenario's result
 */
export const stuckOf = (result: ScenarioResult): RunVerdict[] => result.runs.filter(isStuck);

/**
 * A run's line in the report: its key, its status and the reason its card shows. PURE.
 * @param verdict the run's verdict, as the report reads it
 * @param verdict.key the run's key
 * @param verdict.status the run's status
 * @param verdict.reason the reason its card shows, or null for none
 */
const runLine = ({ key, status, reason }: RunVerdict): string => `${key}: ${status}${reason === null ? ", no reason shown" : `: ${reason}`}`;

/**
 * The report of every scenario: each run's status and reason, and the run log of each stuck one. Ends with the count of stuck runs. PURE.
 * @param results each scenario's result
 */
export function report(results: readonly ScenarioResult[]): string {
  const lines: string[] = [];
  for (const result of results) lines.push(...scenarioLines(result));
  const total = results.reduce((sum, result) => sum + stuckOf(result).length, 0);
  lines.push(total === 0 ? "No run was left stuck with no reason shown." : `${total} run${total === 1 ? "" : "s"} left stuck with no reason shown.`);
  return `${lines.join("\n")}\n`;
}

function scenarioLines(result: ScenarioResult): string[] {
  const stuck = stuckOf(result);
  const lines = [`${result.name} (${result.faults}): ${stuck.length === 0 ? "no stuck runs" : `${stuck.length} stuck with no reason shown`}`];
  for (const run of result.runs) lines.push(`  ${runLine(run)}`);
  for (const run of stuck) lines.push(...stuckRunLines(run, result.journal));
  return lines;
}

/**
 * What the report says of a stuck run beyond its line: its run log, and the lines of the board's journal that name it. PURE.
 * @param run the stuck run's verdict
 * @param journal the lines the board wrote to its journal (stderr) while the scenario ran
 */
function stuckRunLines(run: RunVerdict, journal: readonly string[]): string[] {
  const named = journal.filter((line) => line.includes(run.key));
  return [
    `  run log of ${run.key}:`, ...(run.log.length === 0 ? ["    (empty)"] : run.log.map((event) => `    ${eventLine(event)}`)),
    ...(named.length === 0 ? [] : [`  the board's journal on ${run.key}:`, ...named.map((line) => `    ${line}`)]),
  ];
}

/**
 * A log event as one line: its time (UTC) and kind, then its other fields as JSON. PURE.
 * @param event the log event
 * @param event.at when it happened, in epoch milliseconds
 * @param event.kind its kind
 * @param event.rest its other fields
 */
export function eventLine({ at, kind, ...rest }: RunEvent): string {
  const fields = Object.keys(rest).length === 0 ? "" : ` ${JSON.stringify(rest)}`;
  return `${new Date(at).toISOString()} ${kind}${fields}`;
}
