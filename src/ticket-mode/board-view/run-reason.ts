// @ts-check
import { notMergingLine } from "./pull-requests/not-merging.ts";
import { pullAnswer } from "./pull-requests/pull-answer.ts";
import type { PullAnswer } from "./pull-requests/pull-answer.types.ts";
import { mergeWaitLine } from "./pull-requests/pull-readiness.ts";
import { isCompletedEarly, settledByPulls } from "./pull-requests/pull-settled.ts";
import { rereviewingLine } from "./pull-reviews/rereviewing.ts";
import { retargetNote, verdictNote } from "./pull-status-and-notes/run-notes.ts";
import { rebaseNote } from "./pull-status-and-notes/stack-notes.ts";
import { runStatus } from "./pull-status-and-notes/status-and-holds.ts";
import type { NeedsYouLine, ReasonFrame, ReasonResult } from "./run-reason.types.ts";
import { completedLine, declarationLine, stepNote } from "./run-reason/merged-work.ts";
import { namingItsStop } from "./run-reason/stop-naming.ts";
import { askedReason } from "./run-reason/worker-words.ts";
import { ticketChangeLine } from "./run-view/ticket-change.ts";
import { isAwaitingNextPass } from "./steps/plan-steps/after-merge.ts";
import { openPulls, type ViewEntry } from "./view-types-and-filters.ts";
import { blockerClearedLine, liftedBlockLine } from "./waits/blocker-cleared.ts";

/** The words a card's reason line says for an answered run, in place of its question. */
const ANSWER_LINE: Readonly<Record<Exclude<PullAnswer, "cleared">, string>> = { approved: "Approved", answered: "Answered: awaiting review" };

/**
 * The line for an answered run: the fixed words of {@link ANSWER_LINE}, or, for a lifted review, the pull requests it was lifted on. PURE.
 * @param entry the run's card entry
 * @param answer how the run's pull requests answered it: approved, answered, or cleared
 */
const answerLine = (entry: ViewEntry, answer: PullAnswer): string | null => (answer === "cleared" ? liftedBlockLine(entry) : ANSWER_LINE[answer]);

/**
 * What a card says of a run's agent sitting on a dialog: the safety prompt the board declined for it (naming the subagent that raised it), or the dialog a person must answer, with its first line when one could be read. PURE.
 * @param entry the run's card entry
 */
export function promptNote(entry: ViewEntry): string | null {
  if (entry.waiting === true) return namingItsStop(entry, entry.prompt === undefined ? "Waiting on a person" : `Waiting on a person: ${entry.prompt}`);
  if (entry.phase !== "running" || entry.declined === undefined) return null;
  const { agent, command } = entry.declined;
  return `A safety prompt${agent === undefined ? "" : ` from the ${agent} subagent`} was declined automatically: ${command === "" ? "its command was too long to show" : command}`;
}

/**
 * The reason line a run's card shows, and the question it keeps one click away. A needs-human run whose pull requests answered it says "Answered: awaiting
 * review" or "Approved" from them, or "the blocker cleared: the requested changes on … were lifted", and keeps what it asked as `question`; one whose pull requests merged says "the blocker cleared: … merged". A run whose block the reviewer is looking at again says that, and keeps what was asked as `question`. A text the card already shows as the rebase, retarget or verdict note is not said a
 * second time, as the line or as the question. `now`, when given, lets a run waiting on background work say for how long. PURE.
 * @param entry the run's card entry
 * @param now the time the card is drawn at, in milliseconds, when given
 */
export function reasonOf(entry: ViewEntry, now?: number): ReasonResult {
  const shown = new Set([rebaseNote(entry), retargetNote(entry), verdictNote(entry), checkNote(entry), queueNote(entry)]);
  const once = (text: string | null): string | null => (text === null || shown.has(text) ? null : text);
  const waiting = declarationLine(entry) ?? waitingLine(entry);
  if (waiting !== null) return { line: waiting, question: null };
  const asked = namedWhenStop(entry, once(askedReason(entry, now)));
  return reasonOfAsked({ entry, asked, once });
}

function reasonOfAsked({ entry, asked, once }: ReasonFrame): ReasonResult {
  const rereviewing = rereviewingLine(entry);
  if (rereviewing !== null) return { line: rereviewing, question: asked };
  const first = needsYouFirstLine(entry, asked);
  if (first !== null) return first;
  const answer = pullAnswer(entry);
  if (answer !== null) return { line: answerLine(entry, answer), question: asked };
  return reasonOfRest({ entry, asked, once });
}

function reasonOfRest({ entry, asked, once }: ReasonFrame): ReasonResult {
  const asking = entry.handedBack !== undefined && entry.outcome?.kind === "needs-human" ? namedWhenStop(entry, once(entry.outcome.reason ?? null)) : null;
  const completed = completedLine(entry);
  if (completed !== null) return { line: ticketChangeLine(entry) ?? completed, question: asking ?? asked };
  const cleared = blockerClearedLine(entry);
  if (cleared !== null) return { line: ticketChangeLine(entry) ?? namedWhenStuckOnItsPlan(entry, [cleared, stepNote(entry)].filter((part) => part !== null).join("; ")), question: asking ?? asked };
  return { line: lastReasonLine(entry, asked), question: asking };
}

/**
 * What a Needs-you card says first, and the worker's question, if it asked one, one click away, or `null` for any other run: a reviewer herdr would not start twice is what the card says first (A11-241);
 * a pull request approved and green that nothing merges, for an hour, or that installs a merge flow, is what the card says first (A11-291).
 * @param entry the run's card entry
 * @param asked the worker's question, named as a stop when the run says it
 */
function needsYouFirstLine(entry: ViewEntry, asked: string | null): NeedsYouLine | null {
  if (entry.reviewerRefused !== undefined && runStatus(entry) === "needs-you") return { line: namingItsStop(entry, entry.reviewerRefused), question: asked };
  if (entry.mergeNote !== undefined && runStatus(entry) === "needs-you") return { line: entry.mergeNote, question: asked };
  return null;
}

/**
 * The card's last words for a run no earlier note claimed. That a ticket's text changed under the run comes first: it is what the run is doing about it (A11-167). Then what the run asked,
 * the board's stop of a cancelled rerun's runs (A11-403), a pull request approved and green that nothing merges (A11-291), what a Needs-you card waits on because of its plan (A11-179)
 * and what a run awaiting review waits on (A11-179, HEY-105). PURE.
 * @param entry the run's card entry
 * @param asked the worker's question, named as a stop when the run says it
 */
function lastReasonLine(entry: ViewEntry, asked: string | null): string | null {
  return ticketChangeLine(entry) ?? asked ?? cancelledStopNote(entry) ?? notMergingLine(entry) ?? namedWhenStuckOnItsPlan(entry, stepNote(entry)) ?? mergeWait(entry);
}

/**
 * `text` named as {@link namingItsStop} names a stop when the Needs-you card of the run `entry` says it: the run's hand-back, or what it asked as `needs-human`. What else a card says, and what an answered run once asked, is left as it is. PURE.
 * @param entry the run's card entry
 * @param text the card's line, or null when it has none
 */
function namedWhenStop(entry: ViewEntry, text: string | null): string | null {
  if (text === null || runStatus(entry) !== "needs-you") return text;
  const isStop = text === entry.handedBack || (entry.outcome?.kind === "needs-human" && text === entry.outcome.reason);
  return isStop ? namingItsStop(entry, text) : text;
}

/**
 * `line` named as {@link namingItsStop} names a stop when the run `entry` is a Needs-you card because of its plan: the tracker completed it early, or its merged partial pull requests have queued no next step, a read of their declaration that failed included. PURE.
 * @param entry the run's card entry
 * @param line the card's line, or null when it has none
 */
function namedWhenStuckOnItsPlan(entry: ViewEntry, line: string | null): string | null {
  const stuck = runStatus(entry) === "needs-you" && (isCompletedEarly(entry) || (entry.partial !== undefined && settledByPulls(entry) === "completed"));
  return line !== null && stuck ? namingItsStop(entry, line) : line;
}

/**
 * What a finished run the planner marked as waiting on another ticket reads: `Waiting on A11-341: <why>`, and that a round starts when that ticket's pull request merges. Null for any other run. PURE.
 * @param entry the run's card entry
 */
export function waitingLine(entry: ViewEntry): string | null {
  const wait = entry.waitingOnTicket;
  return wait === undefined || entry.phase !== "finished" || isAwaitingNextPass(entry) ? null : `Waiting on ${wait.key}: ${wait.reason.trim()}; the board starts a round when its pull request merges`;
}

/**
 * What a run that is Awaiting review waits on: its review, its red checks, its running checks, from the heads the watch read, and `not read yet` for a pull request it has not read. Said whatever kind the outcome is
 * (`reviewed` or `ready-pr`), since the status means the same for both. A draft is left out: its Approve, not a review, is what it waits for. Null for any other run, and for one that waits on nothing. PURE.
 * @param entry the run's card entry
 */
function mergeWait(entry: ViewEntry): string | null {
  const isWaitsOnReview = entry.phase === "finished" && entry.outcome?.kind !== "draft-pr" && runStatus(entry) === "awaiting-review";
  return isWaitsOnReview ? mergeWaitLine(entry) : null;
}

/**
 * The line the board shows for a finished run whose open pull request it has stopped rerunning the cancelled runs of, one per pull request, or null when none: "a11ign/agent-org #2017 is blocked behind a cancelled run of gate at 2f3f57e1: cancelled 3 times, the
 * board has stopped rerunning it; a new push or a rerun clears it". A pull request that is no longer open says nothing, and the run's status does not change for it. PURE.
 * @param entry the run's card entry
 */
export function cancelledStopNote(entry: ViewEntry): string | null {
  const open = new Set(openPulls(entry).map(({ url }) => url));
  const notes = entry.phase === "finished" ? Object.entries(entry.cancelledRerunStopped ?? {}).flatMap(([url, { note }]) => (open.has(url) ? [note] : [])) : [];
  return notes.length > 0 ? notes.join("; ") : null;
}

/**
 * The line the board shows for a finished run whose pull request the merge queue removed and no round answers, one per pull request, or null when none: the removal named with its reason ("removed from the merge queue: merge_conflict"
 * for a reason the board does not answer), or the pull request removed three times for failed checks with no push between ("removed from the merge queue 3 times: middleware"), which the arm bot is held off. The run's status does not change for it. PURE.
 * @param entry the run's card entry
 */
export function queueNote(entry: ViewEntry): string | null {
  const notes = entry.phase === "finished" && openPulls(entry).length > 0 ? Object.values(entry.queueHeads ?? {}).flatMap(({ note }) => (note === undefined ? [] : [note])) : [];
  return notes.length > 0 ? notes.join("; ") : null;
}

/**
 * The line the board shows for a finished run whose red checks it reran or could not hand to a worker, one per pull request, or null when none: that a
 * check that failed for an infrastructure reason was rerun, such as "Reran test on 1a2b3c4: a runner was lost", or that it failed again after its rerun and a person
 * decides. The run's status does not change for it. PURE.
 * @param entry the run's card entry
 */
export function checkNote(entry: ViewEntry): string | null {
  const notes = entry.phase === "finished" && openPulls(entry).length > 0 ? Object.values(entry.checkHeads ?? {}).flatMap(({ note }) => (note === undefined ? [] : [note])) : [];
  return notes.length > 0 ? notes.join("; ") : null;
}
