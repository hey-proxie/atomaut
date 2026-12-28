/** The feedback watch: each finished run's open pull requests are read, what the reads say is recorded, answered, and merged from the base. */
// @ts-check

import { log, messageOf } from "../pool/pool-state.ts";
import { mergeBaseInto } from "../pool-base-merge/pool-base-merge.ts";
import { feedbackSince } from "../pool-settle/pool-outcome.ts";
import { isWatched, doesMergeBase, doesResumeOnConflict } from "../board-view/pull-status-and-notes.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { blockRoundLine } from "../board-view/stale-block.ts";
import { openPulls } from "../board-view/view-types-and-filters.ts";
import { hintedReviewerWord, reviewerWordOn } from "../pool-reviewers/pool-reviewers.ts";
import type { ReviewerWord } from "../pool-reviewers/pool-reviewers.types.ts";
import { prepareStandoff } from "../pool/standoff/pool-deciding.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { readFeedbackOf } from "../pull-reading/read-feedback.ts";
import { settleQueuedRounds } from "../pool-settle/pool-round-pulls.ts";
import { settleApprovedDecisionRounds } from "../decision-rounds/settled-by-approval.ts";
import { settleApprovedVerdictRounds } from "../decision-rounds/approved-verdict-rounds.ts";
import { withoutUnacquired } from "../unacquired-jobs/pull.ts";
import { watchCiSpend } from "../ci-spend/watch.ts";
import { readEach } from "../pool-settle/pool-reads.ts";
import { isPullIn, isRunIn, runsComparedWith, unstackedOf } from "../change-hints/watch-scope.ts";
import { takeTurn } from "../change-hints/watch-turns.ts";
import { answerChecks } from "../pool-checks/pool-checks.ts";
import { answerQueue } from "../pool-merge-queue/pool-merge-queue.ts";
import { watchPersonHolds } from "../merge-holds/person.ts";
import { foreignRedsOf } from "../pool-checks/pool-foreign-checks.ts";
import { noteUnreadPulls, syncUnreadPulls } from "../pool/waiting/pool-unread-pulls.ts";
import { flagRecorded, clearOverStaleBlocks, noteEnded } from "./feedback-flags.ts";
import { tick } from "./pass-loop.ts";
import { answerReadPulls, blocksToAskNow, didResumeUnwatched, doesStartAnotherRound, doesRouteStandoff, didQueueFeedbackRound } from "./feedback-rounds.ts";
import { finishedNow } from "./run-state.ts";
import { recordRead, keepPassRecord, recordWithoutRound, unheld } from "./feedback-records.ts";
import type { EndedPull } from "./feedback-flags.types.ts";
import type { ReadRunPass } from "./feedback-rounds.types.ts";
import type { FeedbackReads, FeedbackRead, CheckedRun, ReviewedRun, BlocksToAsk, ReadsOfRun, MergeBasePullInput, MergeSettling } from "./feedback-watch.types.ts";
import type { UrlRead } from "./index.types.ts";
import { withoutHeldJobs } from "../merge-holds/ask.ts";
import { recordedHolds } from "../merge-holds/store.ts";
import { readAnswered, readMissed } from "../repeated-reads/board-reads.ts";

/**
 * Read the open pull requests of each finished run, and queue a review round for each run whose pull requests got new feedback since its last
 * round ended: a review, a comment or an inline comment by anyone but the workers' account, or a pull request that conflicts with its base; or a check that is
 * red at a head the board has not answered, once for each head, with the failing checks and their log lines (A11-154, {@link answerChecks}). A watched run gets all of
 * that. Any other run {@link resumesOnConflict} names, such as one parked on a question, one that ended needs-human, and one that crashed, gets its conflict and its red
 * checks alone (A11-89): its workspace is closed, then a round is queued, so a question it parked on is not answered by a new comment. A check that failed for an
 * infrastructure reason is rerun first, and named, and no worker gets it. An approved, armed pull request that is BLOCKED behind a cancelled run of its required check has the cancelled run rerun, once for the head ({@link rerunCancelledGate}, A11-342). Every finished run's read records the files its open pull requests change, which is its
 * footprint while it is held (a draft too). A run whose pull request could not be read is asked again next time, and one merged or closed since is left alone.
 *
 * WITH A `repository` (HEY-287) only the finished runs with an open pull request there are read and answered, and a stacked one is left to the full watch; what is kept for the whole board (CI spend, queued rounds, notes of runs with nothing open) is the full watch's too. It runs after a watch under way ({@link takeTurn}).
 * @param context the pool
 * @param repository the repository the pass watches, or none for all
 */
export function watchFeedback(context: PoolContext, repository?: string): Promise<void> {
  const scope = repository?.toLowerCase() ?? null;
  return takeTurn(context, scope, () => watchEach(context, scope));
}

/** {@link watchFeedback}, one pass over the repository `scope`, or over all when it is null.
 * @param context the pool
 * @param scope the repository the pass watches, or null for all
 */
async function watchEach(context: PoolContext, scope: string | null): Promise<void> {
  const begun = await beginFeedbackWatch(context, scope);
  if (begun === null) return;
  const recorded: string[] = [];
  const ended = new Map<string, EndedPull>();
  let isQueued = false;
  for (const read of begun.reads) {
    if (await didWatchReadRun({ context, scope, read, foreign: begun.foreign, recorded, ended })) isQueued = true;
  }
  await flagRecorded(context, recorded, ended);
  if (isQueued) void tick(context);
}


/**
 * The pass before the finished runs: {@link tendBoard} for the full watch. Then every finished run's pull requests are read before any is answered: a red check that another run's pull request fails too is not this run's (A11-179). Null when the pass ends before the answers.
 * @param context the pool's context
 * @param scope the repository the pass watches, or null for all
 */
async function beginFeedbackWatch(context: PoolContext, scope: string | null): Promise<FeedbackReads | null> {
  if (scope === null) await tendBoard(context);
  const finished = context.store.get().entries.filter((entry) => entry.phase === "finished" && openPulls(entry).length > 0);
  const asked = scope === null ? finished : finished.filter((entry) => isRunIn(entry, scope));
  await noteFinishedPulls(context, asked, scope);
  if (asked.length === 0) return null;
  const self = await selfLoginOf(context);
  if (self === null) return null;
  const reads = await readFeedback(context, scope === null ? finished : runsComparedWith(finished, asked), self);
  const foreign = foreignRedsOf(context, reads.map(({ entry, reads: pulls }) => ({ entry, open: pulls.filter((pull): pull is UrlRead => pull.read?.state === "open") })));
  return { reads: scope === null ? reads : await unstackedOf(context, reads.filter(({ entry }) => isRunIn(entry, scope))), foreign };
}

/** What the full watch does for the whole board before it reads: the CI spend watch beside it, which never throws and is not waited for (A11-261), the stale blocks cleared, and the queued rounds settled — a queued round holds the files of the pull requests it names until one is read merged or closed (A11-298) — before the finished runs, which may return early. `context` is the pool. */
async function tendBoard(context: PoolContext): Promise<void> {
  void watchCiSpend(context);
  clearOverStaleBlocks(context);
  await endSettledRounds(context);
}

/** Ends the queued rounds nothing is left for (A11-298, HEY-325, HEY-363), before the watch reads which runs are finished, so it picks them up in the same pass. `context` is the pool. */
async function endSettledRounds(context: PoolContext): Promise<void> {
  await settleQueuedRounds(context);
  await settleApprovedDecisionRounds(context);
  await settleApprovedVerdictRounds(context);
}

/** What `context` notes of the pull requests of the `finished` runs before any is answered: the unread ones, and who holds which. A person's hold is read with no finished run too, as it outlives the run it was made on (HEY-305); a watch of the repository `scope` reads those of that repository alone. */
async function noteFinishedPulls(context: PoolContext, finished: readonly Entry[], scope: string | null): Promise<void> {
  syncUnreadPulls(context);
  await watchPersonHolds(context, finished, (url) => scope === null || isPullIn(url, scope));
}

/**
 * The GitHub account the workers use, or null when it could not be read, saying so on the log once.
 * @param context the pool's context
 */
async function selfLoginOf(context: PoolContext): Promise<string | null> {
  const self = context.ownLogin.value ?? await context.ownLogin.readOnce(context.codeHost);
  const key = "own-login feedback";
  if (self === null) readMissed(context, { key, service: "github", words: "the GitHub account the workers use could not be read, so no pull request's feedback was read", undone: "no pull request's feedback is read" });
  else readAnswered(context, key);
  return self;
}

/**
 * One finished run's reads, answered: the run is looked at as the queue holds it when its turn comes, and again after the reads that take time — a run that was stopped, dismissed or handed a round meanwhile is not acted on from the copy this watch began with (A11-356); what a pass already did on the code host for a run that moved on is still kept (HEY-194). Answers whether this pass queued a round for it.
 * @param pass what the pass reads
 */
async function didWatchReadRun(pass: ReadRunPass): Promise<boolean> {
  const first = await pastUnreadReads(pass);
  if (first === undefined) return false;
  const read = await recordFeedbackHeads(pass, first);
  if (read === undefined) return false;
  const checked = await pastChecks(pass, read);
  if (checked === undefined) return false;
  const reviewed = await pastQueueAndReviewer(pass, checked);
  if (reviewed === undefined) return false;
  return await didPassMergeAndQueue(pass, reviewed);
}

/**
 * The finished run `pass.read` is as the queue holds it when its turn comes, after the pull requests whose feedback could not be read are said on its card and the next watch is to ask again, or undefined when it is no longer a finished run or any feedback is unread.
 * @param pass what the pass reads
 */
async function pastUnreadReads(pass: ReadRunPass): Promise<Entry | undefined> {
  const first = finishedNow(pass.context, pass.read.entry);
  if (first === undefined) return undefined;
  const unread = pass.read.reads.filter(({ read }) => read === null).map(({ url }) => url);
  countUnread(pass, first, unread);
  noteFeedbackRead(pass.context, first.ticket.key, unread);
  return unread.length > 0 ? undefined : first;
}

/** Tells the rule of repeated reads of `context` whether the feedback of the run of `ticket` was read: `unread` names the pull requests it was not. */
function noteFeedbackRead(context: PoolContext, ticket: string, unread: readonly string[]): void {
  const key = `feedback ${ticket}`;
  if (unread.length === 0) return readAnswered(context, key);
  readMissed(context, { key, service: "github", words: `${ticket}: the feedback on ${unread.join(", ")} could not be read, so it was not checked; the next watch asks again`, undone: "pull request feedback is not checked" });
}

/** Counts the pull requests of `entry` the pass could not read, `unread`. `context` is the pool and `scope` the pass's: the count is of the full watch's passes, as hinted ones come far more often, and would signal a pull request after moments, so they only clear it. */
function countUnread({ context, scope }: ReadRunPass, entry: Entry, unread: readonly string[]): void {
  if (scope === null || unread.length === 0) noteUnreadPulls(context, entry, unread);
}

/**
 * The run as the queue holds it after the watch recorded what it read of its pull requests — the files they change and the heads they are at — and answered the gates on the open ones, or undefined when the run stopped meanwhile.
 * @param pass what the pass reads
 * @param first the finished run as the queue held it when its turn came
 */
async function recordFeedbackHeads(pass: ReadRunPass, first: Entry): Promise<FeedbackRead | undefined> {
  const readable = pass.read.reads.filter((pull): pull is UrlRead => pull.read !== null);
  const open = readable.filter(({ read }) => read.state === "open");
  noteEnded(pass.ended, readable);
  const afterHeads = await recordRead(pass.context, first, readable);
  if (afterHeads === undefined) return undefined;
  pass.recorded.push(afterHeads.ticket.key);
  const afterGate = await answerReadPulls(pass, afterHeads, open);
  if (afterGate === undefined) return undefined;
  return { entry: afterGate, readable, open };
}


/**
 * The run as the queue holds it after the red checks on its open pull requests were answered ({@link answerChecks}), with the answer, or undefined when no worker is woken for the run — its base still merged into its pull requests (A11-293) — or the run stopped (its records kept, HEY-194).
 * @param pass what the pass reads
 * @param read the run as the pass recorded its reads
 */
async function pastChecks(pass: ReadRunPass, read: FeedbackRead): Promise<CheckedRun | undefined> {
  if (!doesResumeOnConflict(read.entry)) return await mergeBaseForUnwatched(pass, read);
  const open = pass.scope === null ? read.open : read.open.map((pull) => ({ ...pull, hinted: true }));
  const checks = await answerChecks(pass.context, read.entry, { open, foreign: pass.foreign });
  const afterChecks = finishedNow(pass.context, read.entry);
  if (afterChecks === undefined) {
    keepPassRecord(pass.context, read.entry, { checks });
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
  if (doesMergeBase(read.entry)) await mergeBaseOf(pass, read.entry, read.open);
  return undefined;
}


/**
 * The run as the queue holds it after the merge queue's removals were answered and the reviewer's lines read, with both, or undefined when the run stopped (its records kept, HEY-194). A reviewer's verdict is read by `reviewerWordOn`, which asks for a round only on requested changes; its reviews are not feedback here.
 * @param pass what the pass reads
 * @param checked the run as the pass answered its red checks
 */
async function pastQueueAndReviewer(pass: ReadRunPass, checked: CheckedRun): Promise<ReviewedRun | undefined> {
  const removals = await answerQueue(pass.context, checked.entry, checked.open);
  const { lines: reviewer, requested, mends } = await reviewerWord(pass, checked.entry);
  const afterReviewer = finishedNow(pass.context, checked.entry);
  if (afterReviewer === undefined) {
    keepPassRecord(pass.context, checked.entry, { checks: checked.checks, removals });
    return undefined;
  }
  return { entry: afterReviewer, readable: checked.readable, open: checked.open, checks: checked.checks, removals, reviewer, requested, mends };
}

/** What the reviewer asks of the run `entry`, when the board of `context` watches it: a pass of one repository (a `scope`) reads its word alone. */
async function reviewerWord({ context, scope }: ReadRunPass, entry: Entry): Promise<ReviewerWord> {
  if (!isWatched(entry)) return { lines: [], requested: [], mends: [] };
  const urls = openPulls(entry).map(({ url }) => url);
  return scope === null ? await reviewerWordOn(context, entry, urls) : await hintedReviewerWord(context, urls);
}


/**
 * The run and the stale blocks after the pass has its round in sight: the base merged into the pull requests that conflict or are behind when no other round starts in this pass (A11-286), or undefined when the run stopped after the merge (its records kept). Then the round is queued for a watched run and the run is resumed when it is not.
 * @param pass what the pass reads
 * @param reviewed the run as the pass answered its merge queue and its reviewer
 */
async function didPassMergeAndQueue(pass: ReadRunPass, reviewed: ReviewedRun): Promise<boolean> {
  const asked = await pastBaseMerge(pass, reviewed);
  if (asked === undefined) return false;
  if (isWatched(asked.run.entry)) return await didQueueWatchedRound(pass, asked);
  return await didResumeUnwatched(pass.context, asked.run.entry, { readable: asked.run.readable, checks: asked.run.checks, removals: asked.run.removals });
}


/**
 * The run and the stale blocks after the base is merged into the pull requests that conflict or are behind (A11-286), unless a round starts in this pass for something else: its worker then finds the branch where it left it, and is told of the conflict. Undefined when the run stopped after the merge (its records kept).
 * @param pass what the pass reads
 * @param reviewed the run as the pass answered its merge queue and its reviewer
 */
async function pastBaseMerge(pass: ReadRunPass, reviewed: ReviewedRun): Promise<BlocksToAsk | undefined> {
  const blocks = blocksToAskNow(pass.context, reviewed.entry.ticket.key, reviewed.reviewer);
  const unanswered = blocks.map(blockRoundLine);
  const feedback = [reviewed.checks.feedback, reviewed.removals.feedback, reviewed.removals.conflict, ...reviewed.reviewer, ...unanswered];
  if (doesStartAnotherRound(reviewed.entry, reviewed.readable, feedback)) return { run: reviewed, blocks };
  const afterMerge = await mergeBaseOf(pass, reviewed.entry, reviewed.open);
  if (afterMerge === undefined) {
    keepPassRecord(pass.context, reviewed.entry, { checks: reviewed.checks, removals: reviewed.removals });
    return undefined;
  }
  return { run: { ...reviewed, entry: afterMerge }, blocks };
}

/**
 * The round that answers a watched run's feedback: the stand-off prepared first (A11-290), then the board's own round for the lines, or none when there are none and the stand-off is routed instead — a re-review that stayed not convinced at an unchanged head is routed to the planner or the worker, once for each head (A11-290), when no other round is due. Answers whether a round was queued.
 * @param pass what the pass reads
 * @param asked the run and the stale blocks after the base merge
 */
async function didQueueWatchedRound(pass: ReadRunPass, asked: BlocksToAsk): Promise<boolean> {
  const { context } = pass;
  const { run } = asked;
  const { entry } = run;
  await prepareStandoff(context, entry);
  const lines = [feedbackSince(run.readable, entry.finishedAt ?? 0, context.baseMerges), run.checks.feedback, run.removals.feedback, run.removals.conflict, ...run.reviewer, ...asked.blocks.map(blockRoundLine)].filter((line): line is string => line !== null);
  if (lines.length === 0) {
    recordWithoutRound(context, entry, { checks: run.checks, removals: run.removals });
    return doesRouteStandoff(context, entry.ticket.key);
  }
  return await didQueueFeedbackRound(context, entry, { lines, blocks: asked.blocks, reviewer: run.reviewer, requested: run.requested, mends: run.mends, checks: run.checks, removals: run.removals, readable: run.readable });
}

/**
 * The feedback on every open pull request of the `finished` runs, read a few at a time (A11-356). The reads take time, and a run that stopped, was dismissed or was handed a round meanwhile is not acted on with what was read before it: it is left
 * out, and the others are returned as the queue holds them now.
 * @param context the pool
 * @param finished the finished runs to read
 * @param self the GitHub account the workers use
 */
async function readFeedback(context: PoolContext, finished: readonly Entry[], self: string): Promise<ReadsOfRun[]> {
  const pulls = finished.flatMap((entry) => openPulls(entry).map(({ url }) => ({ entry, url })));
  const answers = await readEach(pulls, async ({ url }) => {
    const read = await readFeedbackOf(context, url, self);
    return read === null ? null : await withoutUnacquired(context, url, withoutHeldJobs(recordedHolds(context.settings.stateDir)?.[url], read));
  });
  return finished.flatMap((entry) => {
    const current = finishedNow(context, entry);
    return current === undefined ? [] : { entry: current, reads: pulls.flatMap(({ entry: owner, url }, at) => (owner === entry ? { url, read: answers[at] } : [])) };
  });
}

/**
 * Merge the base into the open pull requests of a finished run that conflict or are behind (A11-286, {@link mergeBaseInto}), whatever the run's status ({@link mergesBase}, A11-293). A conflict the host reports as real is decided again, by a second watch, once its files are listed; a second watch that
 * throws is said, as the sweep's own failure is, and not left to be an unhandled rejection of the process. Answers the run as the queue holds it afterwards, or undefined when it is no longer finished. `context` is the pool, and the second watch keeps the pass's `scope`.
 * The update is asked and recorded before the pass goes on, which reads the record; only the listing of a real conflict's files runs on.
 * The run is looked at as the queue holds it for each pull request: a Stop or a Remove that landed while the last update was asked is not brought up to date.
 * @param given the pass
 * @param given.context the pool
 * @param given.scope the repository the pass watches, or null for all
 * @param entry the finished run
 * @param open the run's open pull requests
 */
async function mergeBaseOf({ context, scope }: Pick<ReadRunPass, "context" | "scope">, entry: Entry, open: readonly UrlRead[]): Promise<Entry | undefined> {
  for (const pull of unheld(context, open)) {
    if (!(await didMergeBasePull(context, { scope, entry, pull }))) return undefined;
  }
  return finishedNow(context, entry);
}

/**
 * Answers the run once its merge of the base has settled, and says a failure of that answer; the watch does not wait for it.
 * @param context the pool
 * @param settling the run's ticket key, the pull request whose conflict was listed, the repository a pass is limited to (or null), and the merge's settling
 */
async function answerOnceSettled(context: PoolContext, settling: MergeSettling): Promise<void> {
  try {
    await settling.settled;
    await watchFeedback(context, settling.scope ?? undefined);
    // eslint-disable-next-line clean-code/ai-no-ceremonial-catch -- a failed answer is said here and must not stop the watch, which does not wait for it
  } catch (error: unknown) {
    log(`${settling.key}: ${settling.url} could not be answered once its conflict was listed: ${messageOf(error).split("\n", 1)[0]}`);
  }
}

async function didMergeBasePull(context: PoolContext, { scope, entry, pull }: MergeBasePullInput): Promise<boolean> {
  const current = finishedNow(context, entry);
  if (current === undefined) return false;
  const merged = await mergeBaseInto(context, current, pull);
  if (merged) void answerOnceSettled(context, { scope, key: entry.ticket.key, url: pull.url, settled: merged.settled });
  return true;
}
