/** The notes a feedback watch flags on a finished run's card: a stale block, a merge note, a reviewer dialog, and a decision the reviewer asks. */
// @ts-check

import { askBeforeNote } from "../../auto-answers/ask-before-note.ts";
import { mergeNote } from "../../board-view/pull-requests/not-merging.ts";
import { isReviewerDialogNote, reviewerDialogNote } from "../../board-view/pull-reviews/reviewer-dialog-note.ts";
import { isStaleBlockNote, staleBlockNote } from "../../board-view/pull-reviews/stale-block.ts";
import { openPulls } from "../../board-view/view-types-and-filters.ts";
import { decisionNoteOf, isDecisionVerdictNote } from "../../decisions/decision-verdict.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { log, messageOf, update } from "../../pool/pool-state.ts";
import { isAwaitingAnsweredRereview, judgedReads } from "../../pool-reviewers/pool-answered-question.ts";
import { recordMergeNote } from "../../queue/merge/queue-merge-note.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { SETTLED } from "../../queue/queue-entries-and-outcomes.ts";
import { recordDecisionVerdict } from "../../queue/review/queue-decision-verdict.ts";
import { recordStaleBlock } from "../../queue/review/queue-pull-heads.ts";
import { recordReviewerDialog } from "../../queue/review/queue-reviewer-dialog.ts";
import type { UrlRead } from "../index.types.ts";
import type { EndedPull, FlaggedRun, HandedBackRecord, ReadNote } from "./feedback-flags.types.ts";

/** After every run's round was decided: a run that was handed a round has left `finished`, and a note does not change what the watch decided for the run. `ended` is the pull requests this watch read as merged or closed, which the read notes leave out (HEY-118).
 * @param context the pool
 * @param keys the ticket keys of the runs to flag
 */
export async function flagRecorded(context: PoolContext, keys: readonly string[], ended: ReadonlyMap<string, EndedPull>): Promise<void> {
  for (const key of keys) {
    await flagRunNotes(context, key, ended);
  }
}

async function flagRunNotes(context: PoolContext, key: string, ended: ReadonlyMap<string, EndedPull>): Promise<void> {
  await flagReadNote(context, { key, ended }, DECISION_NOTE);
  await flagStaleBlock(context, key);
  flagMerge(context, key);
  await flagReadNote(context, { key, ended }, DIALOG_NOTE);
}

/**
 * Clear the stale-block note (A11-213), the merge note (A11-291), the reviewer-dialog note (A11-221) and the decision note (HEY-82) of a finished run that has no pull request left open, or whose ticket the tracker settled: the watch below reads only runs with an open pull request, so a pull
 * request merged or closed since the note was set would leave it on the card. The status is already Completed or Cancelled; this keeps the card from quoting a block that is gone.
 * @param context the pool
 */
export function clearOverStaleBlocks(context: PoolContext): void {
  for (const entry of context.store.get().entries) {
    clearOverNotes(context, entry);
  }
}

function clearOverNotes(context: PoolContext, entry: Entry): void {
  const over = entry.phase === "finished" && (openPulls(entry).length === 0 || SETTLED.has(entry.trackerState ?? ""));
  if (over && isStaleBlockNote(entry.handedBack)) update(context, (queue) => recordStaleBlock(queue, entry.ticket.key, { note: null, now: context.now() }));
  if (over && entry.mergeNote !== undefined) update(context, (queue) => recordMergeNote(queue, entry.ticket.key, { note: null, now: context.now() }));
  if (over && isReviewerDialogNote(entry.handedBack)) update(context, (queue) => recordReviewerDialog(queue, entry.ticket.key, { note: null, now: context.now() }));
  if (over && isDecisionVerdictNote(entry.handedBack)) update(context, (queue) => recordDecisionVerdict(queue, { key: entry.ticket.key, note: null, now: context.now() }));
}

/**
 * Flag a finished run whose pull request has sat changes requested for more than the stale-block limit minutes with no new push and no run (A11-213): the note becomes its `handedBack`, so the board reads Needs you, and
 * it goes again once a push, an approval or a round ends the block. Written only when it changes, as the heads are. A run's heads are those the watch has just recorded.
 * @param context the pool
 * @param key the ticket key of the run
 */
async function flagStaleBlock(context: PoolContext, key: string): Promise<void> {
  const known = entryOf(context, key);
  if (known === undefined) return;
  const isAwaiting = await isAwaitingAnsweredRereview(context, known);
  flagHandedBack(context, key, (queue, entry, at) => recordStaleBlock(queue, key, { note: isAwaiting ? null : staleBlockNote(entry, at), now: at }));
}

/**
 * Flag a finished run whose open pull request is approved and green and that nothing merges (A11-291, {@link mergeNote}): a pull request that adds the repository's first merge flow reads Needs you the day it is approved, since no bot can merge it, and any
 * other once it has sat for an hour. The note becomes the run's `mergeNote`, which `runStatus` reads as Needs you while the board goes on watching the run, and goes again at the first watch that finds the pull request merging or merged. Written only when it changes.
 * @param context the pool
 * @param key the ticket key of the run
 */
function flagMerge(context: PoolContext, key: string): void {
  const { now, store } = context;
  const entry = store.get().entries.find((each) => each.ticket.key === key);
  if (entry === undefined) return;
  const next = recordMergeNote(store.get(), key, { note: mergeNote(entry, now()), now: now() });
  if (next !== store.get()) update(context, () => next);
}

/** Write what `record` makes of the queue for the run `key` when it changes the run's `handedBack`, and nothing otherwise.
 * @param context the pool
 * @param key the ticket key of the run
 * @param record the change to make of the queue for the run
 */
function flagHandedBack(context: PoolContext, key: string, record: HandedBackRecord): void {
  const { now, store } = context;
  const entry = store.get().entries.find((each) => each.ticket.key === key);
  if (entry === undefined) return;
  const next = record(store.get(), entry, now());
  if (next.entries.find((each) => each.ticket.key === key)?.handedBack !== entry.handedBack) update(context, () => next);
}


/** A decision the reviewer asks for (HEY-82). It is flagged ahead of the stale block: a block with a decision asked over it reads as the decision, not as nobody answering it. */
const DECISION_NOTE: ReadNote = { noteOf: decisionNoteOf, record: recordDecisionVerdict, readsFor: async (context, current, again) => {
  const reads = await judgedReads(context, current());
  return askBeforeNote(context, current(), { again, reads });
} };

/** The run `key` as the store of `context` has it now. */
const entryOf = (context: PoolContext, key: string): Entry | undefined => context.store.get().entries.find((each) => each.ticket.key === key);

/** A reviewer stopped on a dialog it cannot answer (A11-221): the card quotes the dialog's first line. */
const DIALOG_NOTE: ReadNote = { noteOf: reviewerDialogNote, record: (queue, { key, note, now }) => recordReviewerDialog(queue, key, { note, now }) };



/** Add to `ended` each pull request of `readable` that the watch read as merged or closed. */
export function noteEnded(ended: Map<string, EndedPull>, readable: readonly UrlRead[]): void {
  for (const { url, read } of readable) {
    if (read.state !== "open") ended.set(url, read.state);
  }
}

/**
 * Flag the finished run `run` (its `key`, and the pull requests this watch read as merged or closed) with what the pool `context` read of its open pull requests (A11-221, HEY-82): the note becomes its `handedBack`, so the board reads Needs you, and it goes again at the first look that reads nothing to say on any of them,
 * or when the pool has no reviewer, since no look is then to come. A pull request the pool has not read yet (a restart) leaves the note as it is, unless this watch read it merged or closed (`run.ended`, HEY-118): such a pull request owes no verdict and no
 * dialog, and is left out of the note. Written only when it changes, on the run as it is once the reads are made. `read` says which note: its `noteOf`, `record` and `readsFor`.
 */
async function flagReadNote(context: PoolContext, run: FlaggedRun, read: ReadNote): Promise<void> {
  const { noteOf, record } = read;
  const { pullReads, store } = context;
  const reads = await noteReadsOf(context, run, read);
  const entry = entryOf(context, run.key);
  if (entry === undefined) return;
  const live = withEnded(entry, run.ended);
  const note = noteOf(live, reads);
  if (note === null && context.reviewer !== undefined && openPulls(live).some(({ url }) => !pullReads.has(url))) return;
  const next = record(store.get(), { key: run.key, note, now: context.now() });
  if (next.entries.find((each) => each.ticket.key === run.key)?.handedBack !== entry.handedBack) update(context, () => next);
}

/** What the note `read` of the run `run` is written from, as `context` reads it now. */
async function noteReadsOf(context: PoolContext, run: FlaggedRun, read: ReadNote): Promise<PoolContext["pullReads"]> {
  const known = entryOf(context, run.key);
  if (known === undefined || read.readsFor === undefined) return context.pullReads;
  const current = (): Entry => withEnded(entryOf(context, run.key) ?? known, run.ended);
  return read.readsFor(context, current, () => void didFlagAgain(context, run, read));
}

/** {@link flagReadNote} of `run`'s note `read` in `context` once more, for an answerer that has let go. Nobody awaits it, so a failure is logged, answers false and rejects nothing. */
async function didFlagAgain(context: PoolContext, run: FlaggedRun, read: ReadNote): Promise<boolean> {
  try {
    await flagReadNote(context, run, read);
    return true;
  } catch (error) {
    log(`${run.key}: its note could not be flagged again: ${messageOf(error)}`);
    return false;
  }
}

/**
 * The run `entry` with the pull requests in `ended` marked merged or closed in its `pullStates`, for a note's computation only and never stored. A pull request the tracker already says merged or closed keeps what it says; one it lists `open` is marked from this watch's read.
 */
function withEnded(entry: Entry, ended: ReadonlyMap<string, EndedPull>): Entry {
  const unsettled = [...ended].filter(([url]) => entry.pullStates?.[url] !== "merged" && entry.pullStates?.[url] !== "closed");
  return unsettled.length === 0 ? entry : { ...entry, pullStates: { ...entry.pullStates, ...Object.fromEntries(unsettled) } };
}
