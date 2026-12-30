/**
 * The lines of one run on the board, as `ticket` and `ticket`'s concise text read it: its phase and outcome, plan step, card, blockers and pull requests.
 */

import { pullLabel } from "../../ticket-mode/board-view/pull-label.ts";
import { runStatus } from "../../ticket-mode/board-view/pull-status-and-notes/status-and-holds.ts";
import { reasonOf } from "../../ticket-mode/board-view/run-reason.ts";
import { currentStepOf } from "../../ticket-mode/board-view/steps/plan-steps.ts";
import type { PullHead, ViewEntry } from "../../ticket-mode/board-view/view-types-and-filters.ts";
import { pullsOf } from "../../ticket-mode/board-view/view-types-and-filters.ts";
import type { RunEvent } from "../../ticket-mode/queue/run-log.types.ts";
import type { EntryRead } from "../board/board-reads.types.ts";
import { oneLine } from "../cap.ts";

/**
 * The lines of a run's `entry` without its run log, its card read at `now`: title, phase and outcome, plan step, card, question, blockers and pull requests. PURE.
 * @param read the run as the board holds it: its `entry`, and the `runLog` the outcome and the merges are read from
 * @param read.entry the run
 * @param read.runLog the run's whole log
 * @param now the time (ms) the card is read at
 */
export function runLines({ entry, runLog }: EntryRead, now: number): string[] {
  const { line, question } = reasonOf(entry, now);
  return [
    `${entry.ticket.key}: ${oneLine(String(entry.ticket.title ?? ""), 120)}`,
    phaseLine(entry, runLog),
    ...planStepLines(entry),
    ...cardLines(line, question),
    ...blockerLines(entry),
    ...pullLinesOf(entry, runLog),
  ];
}

function phaseLine(entry: ViewEntry, runLog: readonly RunEvent[]): string {
  return `Phase: ${entry.phase}; status: ${runStatus(entry, [entry])}; outcome: ${outcomeWords(entry, runLog)}`;
}

function outcomeWords(entry: ViewEntry, runLog: readonly RunEvent[]): string {
  return endedOutcome(entry, runLog) ?? (entry.outcome === undefined ? "none yet" : `${entry.outcome.kind}${entry.outcome.reason ? `: ${oneLine(entry.outcome.reason, 200)}` : ""}`);
}

function planStepLines(entry: ViewEntry): string[] {
  const step = currentStepOf(entry);
  if (step === null) return [];
  return [`Plan step: ${step}${entry.planSteps ? ` of ${entry.planSteps}` : ""}${(entry.steps ?? []).length > 0 ? ` (merged: ${(entry.steps ?? []).map(({ step: done }) => done).join(", ")})` : ""}`];
}

function cardLines(line: string | null, question: string | null): string[] {
  return [...(line === null ? [] : [`Card: ${oneLine(line, 240)}`]), ...(question === null ? [] : [`Question: ${oneLine(question, 240)}`])];
}

function blockerLines(entry: ViewEntry): string[] {
  const blockers = (entry.blockers ?? []).map(({ key, status: state }) => `${key} (${state})`);
  return blockers.length === 0 ? [] : [`Blockers: ${blockers.join(", ")}`];
}

function pullLinesOf(entry: ViewEntry, runLog: readonly RunEvent[]): string[] {
  return pullsOf(entry).length === 0 ? [] : ["Pull requests:", ...pullsOf(entry).map(({ url }) => pullLine(entry, url, runLog))];
}

/**
 * What the run's outcome reads once its pull requests have ended (HEY-171), or null while any is open or the run holds none: the kind the worker wrote, then each pull request that merged (`merged #121 at 11:42Z (abc1234)`, from the `merged`
 * event of the run log, which holds the commit and the time) and each that closed unmerged. A reader of the `Phase` line no longer takes `ready-pr` for "pull request open". PURE.
 * @param entry the run
 * @param runLog the run's whole log
 */
function endedOutcome(entry: ViewEntry, runLog: readonly RunEvent[]): string | null {
  const urls = pullsOf(entry).map(({ url }) => url);
  if (entry.outcome === undefined || urls.length === 0 || urls.some((url) => !(entry.pullStates?.[url] === "merged" || entry.pullStates?.[url] === "closed"))) return null;
  const words = urls.map((url) => (entry.pullStates?.[url] === "closed" ? `closed ${numberOf(url)}` : mergedWords(url, runLog)));
  return `${wroteOf(entry.outcome)}, then ${words.join("; ")}`;
}

/**
 * What the worker wrote, as the outcome line says it: the kind alone for a pull request outcome, whose reason says only that it opened one, and the kind with its reason for any other, which says why the run stopped. PURE.
 * @param outcome the run's outcome
 */
const wroteOf = (outcome: NonNullable<ViewEntry["outcome"]>): string =>
  outcome.kind === "ready-pr" || outcome.kind === "draft-pr" || !outcome.reason ? outcome.kind : `${outcome.kind}: ${oneLine(outcome.reason, 200)}`;

/**
 * A merged pull request as the outcome says it: `merged #121 at 11:42Z (abc1234)`, with the time and the commit the run log's `merged` event holds, and without what the host did not say. PURE.
 * @param url the pull request's address
 * @param runLog the run's whole log
 */
function mergedWords(url: string, runLog: readonly RunEvent[]): string {
  const merged = runLog.find((event) => event.kind === "merged" && event.url === url);
  const at = merged?.kind === "merged" ? clockOf(merged.mergedAt) : "";
  const sha = merged?.kind === "merged" ? shortSha(merged.commit) : "";
  return `merged ${numberOf(url)}${at === "" ? "" : ` at ${at}`}${sha === "" ? "" : ` (${sha})`}`;
}

/**
 * The pull request's number as `#121`, or its whole address for one that is none. PURE.
 * @param url the pull request's address
 */
function numberOf(url: string): string {
  const number = /\/pull\/(\d+)/.exec(url)?.[1];
  return number === undefined ? url : `#${number}`;
}

/**
 * The first seven characters of a commit, or none for a merge that has no commit. PURE.
 * @param commit the commit's full SHA when the log holds one, anything else for none
 */
const shortSha = (commit: unknown): string => (typeof commit === "string" ? commit.slice(0, 7) : "");

/**
 * The time of an ISO time as `HH:MMZ`, or none when the host did not say (HEY-171). PURE.
 * @param iso the ISO time when the log holds one, anything else for none
 */
const clockOf = (iso: unknown): string => {
  const clock = typeof iso === "string" ? /T(\d\d:\d\d)/.exec(iso)?.[1] : undefined;
  return clock === undefined ? "" : `${clock}Z`;
};

/**
 * A pull request of a run as one line: its state, review and checks, and a conflict. PURE.
 * @param entry the run
 * @param url the pull request's address
 * @param runLog the run's whole log
 */
function pullLine(entry: ViewEntry, url: string, runLog: readonly RunEvent[]): string {
  const head = entry.pullHeads?.[url];
  const conflict = head?.conflict === undefined ? "" : `, conflicts with ${head.conflict.base ?? "its base"}`;
  return `  ${pullLabel(url)}: ${stateWords(entry, url, runLog)}, review ${head?.review ?? (head?.approved ? "approved" : "none")}, checks ${checksWords(head)}${conflict}`;
}

/**
 * A pull request's state as one line says it: `merged at <ISO> as <sha7>` for a merge the run log holds the time and commit of (HEY-171), else the state the tracker reads, or `state unread`. PURE.
 * @param entry the run
 * @param url the pull request's address
 * @param runLog the run's whole log
 */
function stateWords(entry: ViewEntry, url: string, runLog: readonly RunEvent[]): string {
  const state = entry.pullStates?.[url] ?? "state unread";
  const merged = state === "merged" ? runLog.find((event) => event.kind === "merged" && event.url === url) : undefined;
  if (merged?.kind !== "merged") return state;
  const sha = shortSha(merged.commit);
  return `merged${typeof merged.mergedAt === "string" ? ` at ${merged.mergedAt}` : ""}${sha === "" ? "" : ` as ${sha}`}`;
}

/**
 * A pull request's required checks at its head as the last watch read them: unread, red, running or green. PURE.
 * @param head the pull request's head as the last watch read it, or undefined when it was not read
 */
function checksWords(head: PullHead | undefined): string {
  if (head === undefined) return "unread";
  if ((head.red?.length ?? 0) > 0) return `red: ${head.red?.join(", ")}`;
  if ((head.pending?.length ?? 0) > 0) return `running: ${head.pending?.join(", ")}`;
  return "green";
}
