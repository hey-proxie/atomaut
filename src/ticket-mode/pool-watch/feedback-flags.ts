/** The notes a feedback watch flags on a finished run's card: a stale block, a merge note, a reviewer dialog, and a decision the reviewer asks. */
// @ts-check

import { update } from "../pool/pool-state.ts";
import { type Entry, type Queue, SETTLED } from "../queue/queue-entries-and-outcomes.ts";
import { recordStaleBlock } from "../queue/queue-pull-heads.ts";
import { isStaleBlockNote, staleBlockNote } from "../board-view/stale-block.ts";
import { isReviewerDialogNote, reviewerDialogNote } from "../board-view/reviewer-dialog-note.ts";
import { recordReviewerDialog } from "../queue/queue-reviewer-dialog.ts";
import { decisionNoteOf, isDecisionVerdictNote } from "../decisions/decision-verdict.ts";
import { type Noted, recordDecisionVerdict } from "../queue/queue-decision-verdict.ts";
import { openPulls } from "../board-view/view-types-and-filters.ts";
import { type PullFeedback } from "../../plugins/contracts/code-host.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { mergeNote } from "../board-view/not-merging.ts";
import { recordMergeNote } from "../queue/queue-merge-note.ts";

/** After every run's round was decided: a run that was handed a round has left `finished`, and a note does not change what the watch decided for the run. `ended` is the pull requests this watch read as merged or closed, which the read notes leave out (HEY-118).
 * @param ctx the pool
 * @param keys the ticket keys of the runs to flag
 */
export function flagRecorded(ctx: PoolContext, keys: readonly string[], ended: ReadonlyMap<string, EndedPull>): void {
  for (const key of keys) {
    flagRunNotes(ctx, key, ended);
  }
}

function flagRunNotes(ctx: PoolContext, key: string, ended: ReadonlyMap<string, EndedPull>): void {
  flagReadNote(ctx, { key, ended }, DECISION_NOTE);
  flagStaleBlock(ctx, key);
  flagMerge(ctx, key);
  flagReadNote(ctx, { key, ended }, DIALOG_NOTE);
}

/**
 * Clear the stale-block note (A11-213), the merge note (A11-291), the reviewer-dialog note (A11-221) and the decision note (HEY-82) of a finished run that has no pull request left open, or whose ticket the tracker settled: the watch below reads only runs with an open pull request, so a pull
 * request merged or closed since the note was set would leave it on the card. The status is already Completed or Cancelled; this keeps the card from quoting a block that is gone.
 * @param ctx the pool
 */
export function clearOverStaleBlocks(ctx: PoolContext): void {
  for (const entry of ctx.store.get().entries) {
    clearOverNotes(ctx, entry);
  }
}

function clearOverNotes(ctx: PoolContext, entry: Entry): void {
  const over = entry.phase === "finished" && (openPulls(entry).length === 0 || SETTLED.has(entry.trackerState ?? ""));
  if (over && isStaleBlockNote(entry.handedBack)) update(ctx, (queue) => recordStaleBlock(queue, entry.ticket.key, { note: null, now: ctx.now() }));
  if (over && entry.mergeNote !== undefined) update(ctx, (queue) => recordMergeNote(queue, entry.ticket.key, { note: null, now: ctx.now() }));
  if (over && isReviewerDialogNote(entry.handedBack)) update(ctx, (queue) => recordReviewerDialog(queue, entry.ticket.key, { note: null, now: ctx.now() }));
  if (over && isDecisionVerdictNote(entry.handedBack)) update(ctx, (queue) => recordDecisionVerdict(queue, { key: entry.ticket.key, note: null, now: ctx.now() }));
}

/**
 * Flag a finished run whose pull request has sat changes requested for more than the stale-block limit minutes with no new push and no run (A11-213): the note becomes its `handedBack`, so the board reads Needs you, and
 * it goes again once a push, an approval or a round ends the block. Written only when it changes, as the heads are. A run's heads are those the watch has just recorded.
 * @param ctx the pool
 * @param key the ticket key of the run
 */
function flagStaleBlock(ctx: PoolContext, key: string): void {
  flagHandedBack(ctx, key, (queue, entry, at) => recordStaleBlock(queue, key, { note: staleBlockNote(entry, at), now: at }));
}

/**
 * Flag a finished run whose open pull request is approved and green and that nothing merges (A11-291, {@link mergeNote}): a pull request that adds the repository's first merge flow reads Needs you the day it is approved, since no bot can merge it, and any
 * other once it has sat for an hour. The note becomes the run's `mergeNote`, which `runStatus` reads as Needs you while the board goes on watching the run, and goes again at the first watch that finds the pull request merging or merged. Written only when it changes.
 * @param ctx the pool
 * @param key the ticket key of the run
 */
function flagMerge(ctx: PoolContext, key: string): void {
  const { now, store } = ctx;
  const entry = store.get().entries.find((e) => e.ticket.key === key);
  if (entry === undefined) return;
  const next = recordMergeNote(store.get(), key, { note: mergeNote(entry, now()), now: now() });
  if (next !== store.get()) update(ctx, () => next);
}

/** Write what `record` makes of the queue for the run `key` when it changes the run's `handedBack`, and nothing otherwise.
 * @param ctx the pool
 * @param key the ticket key of the run
 * @param record the change to make of the queue for the run
 */
function flagHandedBack(ctx: PoolContext, key: string, record: (queue: Queue, entry: Entry, at: number) => Queue): void {
  const { now, store } = ctx;
  const entry = store.get().entries.find((e) => e.ticket.key === key);
  if (entry === undefined) return;
  const next = record(store.get(), entry, now());
  if (next.entries.find((e) => e.ticket.key === key)?.handedBack !== entry.handedBack) update(ctx, () => next);
}

/** A note the pool's looks at a run's pull requests put on it: how it is written from what was read of them, and how the queue records it. */
type ReadNote = Readonly<{ noteOf: (entry: Entry, reads: PoolContext["pullReads"]) => string | null; record: (queue: Queue, noted: Noted) => Queue }>;

/** A decision the reviewer asks for (HEY-82). It is flagged ahead of the stale block: a block with a decision asked over it reads as the decision, not as nobody answering it. */
const DECISION_NOTE: ReadNote = { noteOf: decisionNoteOf, record: recordDecisionVerdict };

/** A reviewer stopped on a dialog it cannot answer (A11-221): the card quotes the dialog's first line. */
const DIALOG_NOTE: ReadNote = { noteOf: reviewerDialogNote, record: (queue, { key, note, now }) => recordReviewerDialog(queue, key, { note, now }) };

/** How a pull request the watch read as no longer open ended. */
export type EndedPull = "merged" | "closed";

/** A run the watch flags, and the pull requests this watch read as merged or closed (HEY-118): the board's own read of a pull request is authoritative for whether it is still open, where the tracker's link can lag or be missing. */
type FlaggedRun = Readonly<{ key: string; ended: ReadonlyMap<string, EndedPull> }>;

/** Add to `ended` each pull request of `readable` that the watch read as merged or closed. */
export function noteEnded(ended: Map<string, EndedPull>, readable: readonly { url: string; read: PullFeedback }[]): void {
  for (const { url, read } of readable) {
    if (read.state !== "open") ended.set(url, read.state);
  }
}

/**
 * Flag the finished run `run` (its `key`, and the pull requests this watch read as merged or closed) with what the pool `ctx` read of its open pull requests (A11-221, HEY-82): the note becomes its `handedBack`, so the board reads Needs you, and it goes again at the first look that reads nothing to say on any of them,
 * or when the pool has no reviewer, since no look is then to come. A pull request the pool has not read yet (a restart) leaves the note as it is, unless this watch read it merged or closed (`run.ended`, HEY-118): such a pull request owes no verdict and no
 * dialog, and is left out of the note. Written only when it changes. `noteOf` and `record` say which note.
 */
function flagReadNote(ctx: PoolContext, run: FlaggedRun, { noteOf, record }: ReadNote): void {
  const { pullReads, store } = ctx;
  const entry = store.get().entries.find((e) => e.ticket.key === run.key);
  if (entry === undefined) return;
  const live = withEnded(entry, run.ended);
  const note = noteOf(live, pullReads);
  if (note === null && ctx.reviewer !== undefined && openPulls(live).some(({ url }) => !pullReads.has(url))) return;
  const next = record(store.get(), { key: run.key, note, now: ctx.now() });
  if (next.entries.find((e) => e.ticket.key === run.key)?.handedBack !== entry.handedBack) update(ctx, () => next);
}

/**
 * The run `entry` with the pull requests in `ended` marked merged or closed in its `pullStates`, for a note's computation only and never stored. A pull request the tracker already says merged or closed keeps what it says; one it lists `open` is marked from this watch's read.
 */
function withEnded(entry: Entry, ended: ReadonlyMap<string, EndedPull>): Entry {
  const unsettled = [...ended].filter(([url]) => entry.pullStates?.[url] !== "merged" && entry.pullStates?.[url] !== "closed");
  return unsettled.length === 0 ? entry : { ...entry, pullStates: { ...entry.pullStates, ...Object.fromEntries(unsettled) } };
}
