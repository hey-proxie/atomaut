// @ts-check
// module: watching the runs -- each run's status from herdr, what its outcome settles, and the tick that drives a pass

import { log, messageOf, update } from "./pool-state.ts";
import { pullFilesOf } from "./pool-settle.ts";
import { recordPullFiles } from "./queue/queue-transitions.ts";
import { mergeBaseInto } from "./pool-base-merge.ts";
import { feedbackSince } from "./pool-outcome.ts";
import { isWatched, mergesBase, resumesOnConflict } from "./board-view/pull-status-and-notes.ts";
import { type Entry } from "./queue/queue-entries-and-outcomes.ts";
import { blockRoundLine } from "./board-view/stale-block.ts";
import { openPulls } from "./board-view/view-types-and-filters.ts";
import type { PullFeedback } from "../plugins/contracts/code-host.ts";
import { reviewerLines } from "./pool-reviewers.ts";
import { prepareStandoff } from "./pool-deciding.ts";
import { type PoolContext } from "./pool-context.ts";
import { joinRunning } from "./pool-reads.ts";
import { answerChecks } from "./pool-checks.ts";
import { answerQueue } from "./pool-merge-queue.ts";
import { type ForeignReds } from "./pool-foreign-checks.ts";
import { noteUnreadPulls } from "./pool-unread-pulls.ts";
import {
  blocksToAskNow, finishedNow, flagMerge, keepPassRecord, recordWithoutRound, resumeUnwatched,
} from "./pool-watch-m1.ts";
import {
  answerReadPulls, flagStaleBlock, sayPartialFiles, startsAnotherRound,
} from "./pool-watch-m2.ts";
import { DECISION_NOTE, DIALOG_NOTE, beginFeedbackWatch, queueFeedbackRound, recordHeads, routeStandoff, tick } from "./pool-watch-m3.ts";
import type { BlocksToAsk, CheckedRun, FeedbackRead, ReadNote, ReviewedRun } from "./pool-watch-m3.ts";
export { mergeFlowOf, tick } from "./pool-watch-m3.ts";
export { startStackConflictRound } from "./pool-watch-m1.ts";

/**
 * Read the open pull requests of each finished run, and queue a review round for each run whose pull requests got new feedback since its last
 * round ended: a review, a comment or an inline comment by anyone but the workers' account, or a pull request that conflicts with its base; or a check that is
 * red at a head the board has not answered, once for each head, with the failing checks and their log lines (A11-154, {@link answerChecks}). A watched run gets all of
 * that. Any other run {@link resumesOnConflict} names, such as one parked on a question, one that ended needs-human, and one that crashed, gets its conflict and its red
 * checks alone (A11-89): its workspace is closed, then a round is queued, so a question it parked on is not answered by a new comment. A check that failed for an
 * infrastructure reason is rerun first, and named, and no worker gets it. An approved, armed pull request that is BLOCKED behind a cancelled run of its required check has the cancelled run rerun, once for the head ({@link rerunCancelledGate}, A11-342). Every finished run's read records the files its open pull requests change, which is its
 * footprint while it is held (a draft too). A run whose pull request could not be read is asked again next time, and one merged or closed since is left alone.
 */
export function watchFeedback(ctx: PoolContext): Promise<void> {
  return joinRunning(WATCHING, ctx, () => watchEach(ctx));
}

const WATCHING = new WeakMap<object, Promise<void>>();

/** {@link watchFeedback}, one pass. */
async function watchEach(ctx: PoolContext): Promise<void> {
  const begun = await beginFeedbackWatch(ctx);
  if (begun === null) return;
  const recorded: string[] = [];
  const ended = new Map<string, EndedPull>();
  let queued = false;
  for (const read of begun.reads) {
    if (await watchReadRun({ ctx, read, foreign: begun.foreign, recorded, ended })) queued = true;
  }
  flagRecorded(ctx, recorded, ended);
  if (queued) void tick(ctx);
}

/** What one finished run's reads are answered with: the pool, the run's read of its pull requests, the foreign reds, and the records the pass keeps for runs that move on (HEY-194). */
type ReadRunPass = Readonly<{ ctx: PoolContext; read: { entry: Entry; reads: { url: string; read: PullFeedback | null }[] }; foreign: ForeignReds; recorded: string[]; ended: Map<string, EndedPull> }>;

/**
 * One finished run's reads, answered: the run is looked at as the queue holds it when its turn comes, and again after the reads that take time — a run that was stopped, dismissed or handed a round meanwhile is not acted on from the copy this watch began with (A11-356); what a pass already did on the code host for a run that moved on is still kept (HEY-194). Answers whether this pass queued a round for it.
 * @param pass what the pass reads
 */
async function watchReadRun(pass: ReadRunPass): Promise<boolean> {
  const first = await pastUnreadReads(pass);
  if (first === undefined) return false;
  const read = await recordFeedbackHeads(pass, first);
  if (read === undefined) return false;
  const checked = await pastChecks(pass, read);
  if (checked === undefined) return false;
  const reviewed = await pastQueueAndReviewer(pass, checked);
  if (reviewed === undefined) return false;
  return await pastMergeAndQueue(pass, reviewed);
}

/**
 * The finished run `pass.read` is as the queue holds it when its turn comes, after the pull requests whose feedback could not be read are said on its card and the next watch is to ask again, or undefined when it is no longer a finished run or any feedback is unread.
 * @param pass what the pass reads
 */
async function pastUnreadReads(pass: ReadRunPass): Promise<Entry | undefined> {
  const first = finishedNow(pass.ctx, pass.read.entry);
  if (first === undefined) return undefined;
  const unread = pass.read.reads.filter(({ read }) => read === null).map(({ url }) => url);
  noteUnreadPulls(pass.ctx, first, unread);
  if (unread.length > 0) {
    log(`${first.ticket.key}: the feedback on ${unread.join(", ")} could not be read, so it was not checked; the next watch asks again`);
    return undefined;
  }
  return first;
}

/**
 * The run as the queue holds it after the watch recorded what it read of its pull requests — the files they change and the heads they are at — and answered the gates on the open ones, or undefined when the run stopped meanwhile.
 * @param pass what the pass reads
 * @param first the finished run as the queue held it when its turn came
 */
async function recordFeedbackHeads(pass: ReadRunPass, first: Entry): Promise<FeedbackRead | undefined> {
  const readable = pass.read.reads.filter((pull): pull is { url: string; read: PullFeedback } => pull.read !== null);
  const open = readable.filter(({ read }) => read.state === "open");
  noteEnded(pass.ended, readable);
  const afterHeads = await recordRead(pass.ctx, first, readable);
  if (afterHeads === undefined) return undefined;
  pass.recorded.push(afterHeads.ticket.key);
  const afterGate = await answerReadPulls(pass.ctx, afterHeads, open);
  if (afterGate === undefined) return undefined;
  return { entry: afterGate, readable, open };
}

/**
 * The run as the queue holds it after the red checks on its open pull requests were answered ({@link answerChecks}), with the answer, or undefined when no worker is woken for the run — its base still merged into its pull requests (A11-293) — or the run stopped (its records kept, HEY-194).
 * @param pass what the pass reads
 * @param read the run as the pass recorded its reads
 */
async function pastChecks(pass: ReadRunPass, read: FeedbackRead): Promise<CheckedRun | undefined> {
  if (!resumesOnConflict(read.entry)) return await mergeBaseForUnwatched(pass, read);
  const checks = await answerChecks(pass.ctx, read.entry, read.open, pass.foreign);
  const afterChecks = finishedNow(pass.ctx, read.entry);
  if (afterChecks === undefined) {
    keepPassRecord(pass.ctx, read.entry, { checks });
    return undefined;
  }
  return { entry: afterChecks, readable: read.readable, open: read.open, checks };
}

/**
 * The base merged into the pull requests of a finished run no worker is woken for, such as one handed to a person (A11-293): the free update, and the record of a real conflict for its card and its Respond. No round is answered, so the run stops here.
 * @param pass what the pass reads
 * @param read the run as the pass recorded its reads
 */
async function mergeBaseForUnwatched(pass: ReadRunPass, read: FeedbackRead): Promise<undefined> {
  if (mergesBase(read.entry)) await mergeBaseOf(pass.ctx, read.entry, read.open);
  return undefined;
}

/**
 * The run as the queue holds it after the merge queue's removals were answered and the reviewer's lines read, with both, or undefined when the run stopped (its records kept, HEY-194). A reviewer's verdict is read by `reviewerLines`, which asks for a round only on requested changes; its reviews are not feedback here.
 * @param pass what the pass reads
 * @param checked the run as the pass answered its red checks
 */
async function pastQueueAndReviewer(pass: ReadRunPass, checked: CheckedRun): Promise<ReviewedRun | undefined> {
  const removals = await answerQueue(pass.ctx, checked.entry, checked.open);
  const reviewer = isWatched(checked.entry) ? await reviewerLines(pass.ctx, checked.entry, openPulls(checked.entry).map((pr) => pr.url)) : [];
  const afterReviewer = finishedNow(pass.ctx, checked.entry);
  if (afterReviewer === undefined) {
    keepPassRecord(pass.ctx, checked.entry, { checks: checked.checks, removals });
    return undefined;
  }
  return { entry: afterReviewer, readable: checked.readable, open: checked.open, checks: checked.checks, removals, reviewer };
}

/**
 * The run and the stale blocks after the pass has its round in sight: the base merged into the pull requests that conflict or are behind when no other round starts in this pass (A11-286), or undefined when the run stopped after the merge (its records kept). Then the round is queued for a watched run and the run is resumed when it is not.
 * @param pass what the pass reads
 * @param reviewed the run as the pass answered its merge queue and its reviewer
 */
async function pastMergeAndQueue(pass: ReadRunPass, reviewed: ReviewedRun): Promise<boolean> {
  const asked = await pastBaseMerge(pass, reviewed);
  if (asked === undefined) return false;
  if (isWatched(asked.run.entry)) return await queueWatchedRound(pass, asked);
  return await resumeUnwatched(pass.ctx, asked.run.entry, asked.run.readable, asked.run.checks, asked.run.removals);
}

/**
 * The run and the stale blocks after the base is merged into the pull requests that conflict or are behind (A11-286), unless a round starts in this pass for something else: its worker then finds the branch where it left it, and is told of the conflict. Undefined when the run stopped after the merge (its records kept).
 * @param pass what the pass reads
 * @param reviewed the run as the pass answered its merge queue and its reviewer
 */
async function pastBaseMerge(pass: ReadRunPass, reviewed: ReviewedRun): Promise<BlocksToAsk | undefined> {
  const blocks = blocksToAskNow(pass.ctx, reviewed.entry.ticket.key, reviewed.reviewer);
  const unanswered = blocks.map(blockRoundLine);
  const feedback = [reviewed.checks.feedback, reviewed.removals.feedback, reviewed.removals.conflict, ...reviewed.reviewer, ...unanswered];
  if (startsAnotherRound(reviewed.entry, reviewed.readable, feedback)) return { run: reviewed, blocks };
  const afterMerge = await mergeBaseOf(pass.ctx, reviewed.entry, reviewed.open);
  if (afterMerge === undefined) {
    keepPassRecord(pass.ctx, reviewed.entry, { checks: reviewed.checks, removals: reviewed.removals });
    return undefined;
  }
  return { run: { ...reviewed, entry: afterMerge }, blocks };
}

/**
 * The round that answers a watched run's feedback: the stand-off prepared first (A11-290), then the board's own round for the lines, or none when there are none and the stand-off is routed instead — a re-review that stayed not convinced at an unchanged head is routed to the planner or the worker, once for each head (A11-290), when no other round is due. Answers whether a round was queued.
 * @param pass what the pass reads
 * @param asked the run and the stale blocks after the base merge
 */
async function queueWatchedRound(pass: ReadRunPass, asked: BlocksToAsk): Promise<boolean> {
  const { ctx } = pass;
  const { run } = asked;
  const { entry } = run;
  await prepareStandoff(ctx, entry);
  const lines = [feedbackSince(run.readable, entry.finishedAt ?? 0, ctx.baseMerges), run.checks.feedback, run.removals.feedback, run.removals.conflict, ...run.reviewer, ...asked.blocks.map(blockRoundLine)].filter((line): line is string => line !== null);
  if (lines.length === 0) {
    recordWithoutRound(ctx, entry, run.checks, run.removals);
    return routeStandoff(ctx, entry.ticket.key);
  }
  return await queueFeedbackRound(ctx, entry, { lines, blocks: asked.blocks, reviewer: run.reviewer, checks: run.checks, removals: run.removals, readable: run.readable });
}

/** After every run's round was decided: a run that was handed a round has left `finished`, and a note does not change what the watch decided for the run. `ended` is the pull requests this watch read as merged or closed, which the read notes leave out (HEY-118). */
function flagRecorded(ctx: PoolContext, keys: readonly string[], ended: ReadonlyMap<string, EndedPull>): void {
  for (const key of keys) {
    flagReadNote(ctx, { key, ended }, DECISION_NOTE);
    flagStaleBlock(ctx, key);
    flagMerge(ctx, key);
    flagReadNote(ctx, { key, ended }, DIALOG_NOTE);
  }
}

/**
 * Record what a watch read of a finished run's pull requests: the files they change, said where the list is cut short, and the heads (`recordHeads`). Returns the run as the queue holds it once the merge flows are read from the code host, or
 * undefined when it is no longer finished (a person's Respond, Retry or Remove landed meanwhile), as after the other reads of the watch.
 */
async function recordRead(ctx: PoolContext, entry: Entry, readable: readonly { url: string; read: PullFeedback }[]): Promise<Entry | undefined> {
  const open = readable.filter(({ read }) => read.state === "open");
  sayPartialFiles(entry, open);
  const files = pullFilesOf(open);
  // Written only when a file changed, so a watch that finds the same files does not rewrite the queue.
  if (JSON.stringify(files) !== JSON.stringify(entry.pullFiles ?? {})) update(ctx, (queue) => recordPullFiles(queue, entry.ticket.key, files));
  await recordHeads(ctx, entry, readable);
  return finishedNow(ctx, entry);
}

/**
 * Merge the base into the open pull requests of a finished run that conflict or are behind (A11-286, {@link mergeBaseInto}), whatever the run's status ({@link mergesBase}, A11-293). A conflict the host reports as real is decided again, by a second watch, once its files are listed; a second watch that
 * throws is said, as the sweep's own failure is, and not left to be an unhandled rejection of the process. Answers the run as the queue holds it afterwards, or undefined when it is no longer finished.
 */
async function mergeBaseOf(ctx: PoolContext, entry: Entry, open: readonly { url: string; read: PullFeedback }[]): Promise<Entry | undefined> {
  for (const pull of open) {
    // The run is looked at as the queue holds it for each pull request: a Stop or a Remove that landed while the last update was asked is not brought up to date.
    const current = finishedNow(ctx, entry);
    if (current === undefined) return undefined;
    // The update is asked, and its outcome recorded, before the pass goes on: the pass reads the record. Only the listing of a real conflict's files is left running.
    (await mergeBaseInto(ctx, current, pull))?.settled.then(() => watchFeedback(ctx)).catch((err: unknown) => log(`${entry.ticket.key}: ${pull.url} could not be answered once its conflict was listed: ${messageOf(err).split("\n")[0]}`));
  }
  return finishedNow(ctx, entry);
}

/** How a pull request the watch read as no longer open ended. */
type EndedPull = "merged" | "closed";

/** A run the watch flags, and the pull requests this watch read as merged or closed (HEY-118): the board's own read of a pull request is authoritative for whether it is still open, where the tracker's link can lag or be missing. */
type FlaggedRun = Readonly<{ key: string; ended: ReadonlyMap<string, EndedPull> }>;

/** Add to `ended` each pull request of `readable` that the watch read as merged or closed. */
function noteEnded(ended: Map<string, EndedPull>, readable: readonly { url: string; read: PullFeedback }[]): void {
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

