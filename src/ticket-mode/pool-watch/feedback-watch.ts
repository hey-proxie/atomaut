/** The feedback watch: each finished run's open pull requests are read, what the reads say is recorded, answered, and merged from the base. */
// @ts-check

import { log, messageOf } from "../pool-state.ts";
import { mergeBaseInto } from "../pool-base-merge.ts";
import { feedbackSince } from "../pool-outcome.ts";
import { isWatched, mergesBase, resumesOnConflict } from "../board-view/pull-status-and-notes.ts";
import { type Entry } from "../queue/queue-entries-and-outcomes.ts";
import { blockRoundLine, type StaleBlock } from "../board-view/stale-block.ts";
import { openPulls } from "../board-view/view-types-and-filters.ts";
import { type PullFeedback } from "../../plugins/contracts/code-host.ts";
import { hintedReviewerLines, reviewerLines } from "../pool-reviewers.ts";
import { prepareStandoff } from "../pool-deciding.ts";
import { type PoolContext } from "../pool-context.ts";
import { readFeedbackOf } from "../read-feedback.ts";
import { settleQueuedRounds } from "../pool-round-pulls.ts";
import { settleApprovedDecisionRounds } from "../decision-rounds/settled-by-approval.ts";
import { settleApprovedVerdictRounds } from "../decision-rounds/approved-verdict-rounds.ts";
import { splitHeadKey } from "../reviewer-port.ts";
import type { ApprovedPull } from "../queue/run-log.ts";
import { watchCiSpend } from "../ci-spend/watch.ts";
import { readEach } from "../pool-reads.ts";
import { isPullIn, isRunIn, runsComparedWith, unstackedOf } from "../change-hints/watch-scope.ts";
import { takeTurn } from "../change-hints/watch-turns.ts";
import { answerChecks, type CheckAnswer } from "../pool-checks.ts";
import { answerQueue, type QueueAnswer } from "../pool-merge-queue.ts";
import { watchPersonHolds } from "../merge-holds/person.ts";
import { foreignRedsOf, type ForeignReds } from "../pool-foreign-checks.ts";
import { noteUnreadPulls, syncUnreadPulls } from "../pool-unread-pulls.ts";
import { type EndedPull, flagRecorded, clearOverStaleBlocks, noteEnded } from "./feedback-flags.ts";
import { tick } from "./pass-loop.ts";
import { type ReadRunPass, answerReadPulls, resumeUnwatched, blocksToAskNow, startsAnotherRound, routeStandoff, queueFeedbackRound } from "./feedback-rounds.ts";
import { finishedNow } from "./run-state.ts";
import { recordRead, keepPassRecord, recordWithoutRound, unheld } from "./feedback-records.ts";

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
 * @param ctx the pool
 * @param repository the repository the pass watches, or none for all
 */
export function watchFeedback(ctx: PoolContext, repository?: string): Promise<void> {
  const scope = repository?.toLowerCase() ?? null;
  return takeTurn(ctx, scope, () => watchEach(ctx, scope));
}

/** {@link watchFeedback}, one pass over the repository `scope`, or over all when it is null.
 * @param ctx the pool
 * @param scope the repository the pass watches, or null for all
 */
async function watchEach(ctx: PoolContext, scope: string | null): Promise<void> {
  const begun = await beginFeedbackWatch(ctx, scope);
  if (begun === null) return;
  const recorded: string[] = [];
  const ended = new Map<string, EndedPull>();
  let queued = false;
  for (const read of begun.reads) {
    if (await watchReadRun({ ctx, scope, read, foreign: begun.foreign, recorded, ended })) queued = true;
  }
  flagRecorded(ctx, recorded, ended);
  if (queued) void tick(ctx);
}

/** What a feedback pass reads of the finished runs before it answers them: every finished run's pull request reads, and the red checks that fail on another run's pull request too (A11-179). */
type FeedbackReads = Readonly<{ reads: { entry: Entry; reads: { url: string; read: PullFeedback | null }[] }[]; foreign: ForeignReds }>;

/**
 * The pass before the finished runs: {@link tendBoard} for the full watch. Then every finished run's pull requests are read before any is answered: a red check that another run's pull request fails too is not this run's (A11-179). Null when the pass ends before the answers.
 * @param ctx the pool's context
 * @param scope the repository the pass watches, or null for all
 */
async function beginFeedbackWatch(ctx: PoolContext, scope: string | null): Promise<FeedbackReads | null> {
  if (scope === null) await tendBoard(ctx);
  const finished = ctx.store.get().entries.filter((entry) => entry.phase === "finished" && openPulls(entry).length > 0);
  const asked = scope === null ? finished : finished.filter((entry) => isRunIn(entry, scope));
  await noteFinishedPulls(ctx, asked, scope);
  if (asked.length === 0) return null;
  const self = await selfLoginOf(ctx);
  if (self === null) return null;
  const reads = await readFeedback(ctx, scope === null ? finished : runsComparedWith(finished, asked), self);
  const foreign = foreignRedsOf(ctx, reads.map(({ entry, reads: pulls }) => ({ entry, open: pulls.filter((pull): pull is { url: string; read: PullFeedback } => pull.read?.state === "open") })));
  return { reads: scope === null ? reads : await unstackedOf(ctx, reads.filter(({ entry }) => isRunIn(entry, scope))), foreign };
}

/** What the full watch does for the whole board before it reads: the CI spend watch beside it, which never throws and is not waited for (A11-261), the stale blocks cleared, and the queued rounds settled — a queued round holds the files of the pull requests it names until one is read merged or closed (A11-298) — before the finished runs, which may return early. `ctx` is the pool. */
async function tendBoard(ctx: PoolContext): Promise<void> {
  void watchCiSpend(ctx);
  clearOverStaleBlocks(ctx);
  await endSettledRounds(ctx);
}

/** Ends the queued rounds nothing is left for (A11-298, HEY-325, HEY-363), before the watch reads which runs are finished, so it picks them up in the same pass. `ctx` is the pool. */
async function endSettledRounds(ctx: PoolContext): Promise<void> {
  await settleQueuedRounds(ctx);
  await settleApprovedDecisionRounds(ctx);
  await settleApprovedVerdictRounds(ctx);
}

/** What `ctx` notes of the pull requests of the `finished` runs before any is answered: the unread ones, and who holds which. A person's hold is read with no finished run too, as it outlives the run it was made on (HEY-305); a watch of the repository `scope` reads those of that repository alone. */
async function noteFinishedPulls(ctx: PoolContext, finished: readonly Entry[], scope: string | null): Promise<void> {
  syncUnreadPulls(ctx);
  await watchPersonHolds(ctx, finished, (url) => scope === null || isPullIn(url, scope));
}

/**
 * The GitHub account the workers use, or null when it could not be read, saying so on the log once.
 * @param ctx the pool's context
 */
async function selfLoginOf(ctx: PoolContext): Promise<string | null> {
  const self = ctx.ownLogin.value ?? await ctx.ownLogin.readOnce(ctx.codeHost);
  if (self === null) log("the GitHub account the workers use could not be read, so no pull request's feedback was read");
  return self;
}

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
  countUnread(pass, first, unread);
  if (unread.length > 0) {
    log(`${first.ticket.key}: the feedback on ${unread.join(", ")} could not be read, so it was not checked; the next watch asks again`);
    return undefined;
  }
  return first;
}

/** Counts the pull requests of `entry` the pass could not read, `unread`. `ctx` is the pool and `scope` the pass's: the count is of the full watch's passes, as hinted ones come far more often, and would signal a pull request after moments, so they only clear it. */
function countUnread({ ctx, scope }: ReadRunPass, entry: Entry, unread: readonly string[]): void {
  if (scope === null || unread.length === 0) noteUnreadPulls(ctx, entry, unread);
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
  const afterGate = await answerReadPulls(pass, afterHeads, open);
  if (afterGate === undefined) return undefined;
  return { entry: afterGate, readable, open };
}

/** A finished run's reads as the pass recorded them: the run as the queue holds it, its readable pull requests and the open ones. */
type FeedbackRead = Readonly<{ entry: Entry; readable: readonly { url: string; read: PullFeedback }[]; open: readonly { url: string; read: PullFeedback }[] }>;

/**
 * The run as the queue holds it after the red checks on its open pull requests were answered ({@link answerChecks}), with the answer, or undefined when no worker is woken for the run — its base still merged into its pull requests (A11-293) — or the run stopped (its records kept, HEY-194).
 * @param pass what the pass reads
 * @param read the run as the pass recorded its reads
 */
async function pastChecks(pass: ReadRunPass, read: FeedbackRead): Promise<CheckedRun | undefined> {
  if (!resumesOnConflict(read.entry)) return await mergeBaseForUnwatched(pass, read);
  const open = pass.scope === null ? read.open : read.open.map((pull) => ({ ...pull, hinted: true }));
  const checks = await answerChecks(pass.ctx, read.entry, { open, foreign: pass.foreign });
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
  if (mergesBase(read.entry)) await mergeBaseOf(pass, read.entry, read.open);
  return undefined;
}

/** A finished run's reads as the pass answered its red checks: the run as the queue holds it, its readable and open pull requests, and the check answer. */
type CheckedRun = Readonly<{ entry: Entry; readable: readonly { url: string; read: PullFeedback }[]; open: readonly { url: string; read: PullFeedback }[]; checks: CheckAnswer }>;

/**
 * The run as the queue holds it after the merge queue's removals were answered and the reviewer's lines read, with both, or undefined when the run stopped (its records kept, HEY-194). A reviewer's verdict is read by `reviewerLines`, which asks for a round only on requested changes; its reviews are not feedback here.
 * @param pass what the pass reads
 * @param checked the run as the pass answered its red checks
 */
async function pastQueueAndReviewer(pass: ReadRunPass, checked: CheckedRun): Promise<ReviewedRun | undefined> {
  const removals = await answerQueue(pass.ctx, checked.entry, checked.open);
  const { reviewer, verdicts } = await reviewerWord(pass, checked.entry);
  const afterReviewer = finishedNow(pass.ctx, checked.entry);
  if (afterReviewer === undefined) {
    keepPassRecord(pass.ctx, checked.entry, { checks: checked.checks, removals });
    return undefined;
  }
  return { entry: afterReviewer, readable: checked.readable, open: checked.open, checks: checked.checks, removals, reviewer, verdicts };
}

/** What the reviewer asks of the run `entry`, when the board of `ctx` watches it, with the heads it requested changes on: a pass of one repository (a `scope`) reads its word alone. */
async function reviewerWord({ ctx, scope }: ReadRunPass, entry: Entry): Promise<Pick<ReviewedRun, "reviewer" | "verdicts">> {
  if (!isWatched(entry)) return { reviewer: [], verdicts: [] };
  const urls = openPulls(entry).map(({ url }) => url);
  const toldBefore = new Set(ctx.reviewerResumed);
  const reviewer = scope === null ? await reviewerLines(ctx, entry, urls) : await hintedReviewerLines(ctx, urls);
  return { reviewer, verdicts: toldSince(ctx, toldBefore, urls) };
}

/** The heads of `urls` whose requested changes the board `ctx` has asked a worker to answer since `before` held every head it had asked about: each is one line of the reviewer's word. */
function toldSince(ctx: PoolContext, before: ReadonlySet<string>, urls: readonly string[]): ApprovedPull[] {
  return [...ctx.reviewerResumed].filter((key) => !before.has(key)).map((key) => splitHeadKey(key))
    .filter(({ url }) => urls.includes(url));
}

/** A finished run's reads as the pass answered its merge queue and its reviewer: the run as the queue holds it, its readable and open pull requests, and the three answers. */
type ReviewedRun = Readonly<{ entry: Entry; readable: readonly { url: string; read: PullFeedback }[]; open: readonly { url: string; read: PullFeedback }[]; checks: CheckAnswer; removals: QueueAnswer; reviewer: readonly string[]; verdicts: readonly ApprovedPull[] }>;

/**
 * The run and the stale blocks after the pass has its round in sight: the base merged into the pull requests that conflict or are behind when no other round starts in this pass (A11-286), or undefined when the run stopped after the merge (its records kept). Then the round is queued for a watched run and the run is resumed when it is not.
 * @param pass what the pass reads
 * @param reviewed the run as the pass answered its merge queue and its reviewer
 */
async function pastMergeAndQueue(pass: ReadRunPass, reviewed: ReviewedRun): Promise<boolean> {
  const asked = await pastBaseMerge(pass, reviewed);
  if (asked === undefined) return false;
  if (isWatched(asked.run.entry)) return await queueWatchedRound(pass, asked);
  return await resumeUnwatched(pass.ctx, asked.run.entry, { readable: asked.run.readable, checks: asked.run.checks, removals: asked.run.removals });
}

/** A finished run and the stale blocks the board starts a round for in this watch (A11-352). */
type BlocksToAsk = Readonly<{ run: ReviewedRun; blocks: readonly StaleBlock[] }>;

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
  const afterMerge = await mergeBaseOf(pass, reviewed.entry, reviewed.open);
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
    recordWithoutRound(ctx, entry, { checks: run.checks, removals: run.removals });
    return routeStandoff(ctx, entry.ticket.key);
  }
  return await queueFeedbackRound(ctx, entry, { lines, blocks: asked.blocks, reviewer: run.reviewer, verdicts: run.verdicts, checks: run.checks, removals: run.removals, readable: run.readable });
}

/**
 * The feedback on every open pull request of the `finished` runs, read a few at a time (A11-356). The reads take time, and a run that stopped, was dismissed or was handed a round meanwhile is not acted on with what was read before it: it is left
 * out, and the others are returned as the queue holds them now.
 * @param ctx the pool
 * @param finished the finished runs to read
 * @param self the GitHub account the workers use
 */
async function readFeedback(ctx: PoolContext, finished: readonly Entry[], self: string): Promise<{ entry: Entry; reads: { url: string; read: PullFeedback | null }[] }[]> {
  const pulls = finished.flatMap((entry) => openPulls(entry).map(({ url }) => ({ entry, url })));
  const answers = await readEach(pulls, ({ url }) => readFeedbackOf(ctx, url, self));
  return finished.flatMap((entry) => {
    const current = finishedNow(ctx, entry);
    return current === undefined ? [] : [{ entry: current, reads: pulls.flatMap(({ entry: owner, url }, at) => (owner === entry ? [{ url, read: answers[at] }] : [])) }];
  });
}

/**
 * Merge the base into the open pull requests of a finished run that conflict or are behind (A11-286, {@link mergeBaseInto}), whatever the run's status ({@link mergesBase}, A11-293). A conflict the host reports as real is decided again, by a second watch, once its files are listed; a second watch that
 * throws is said, as the sweep's own failure is, and not left to be an unhandled rejection of the process. Answers the run as the queue holds it afterwards, or undefined when it is no longer finished. `ctx` is the pool, and the second watch keeps the pass's `scope`.
 * The update is asked and recorded before the pass goes on, which reads the record; only the listing of a real conflict's files runs on.
 * The run is looked at as the queue holds it for each pull request: a Stop or a Remove that landed while the last update was asked is not brought up to date.
 * @param given the pass
 * @param given.ctx the pool
 * @param given.scope the repository the pass watches, or null for all
 * @param entry the finished run
 * @param open the run's open pull requests
 */
async function mergeBaseOf({ ctx, scope }: Pick<ReadRunPass, "ctx" | "scope">, entry: Entry, open: readonly { url: string; read: PullFeedback }[]): Promise<Entry | undefined> {
  for (const pull of unheld(ctx, open)) {
    if (!(await mergeBasePull(ctx, { scope, entry, pull }))) return undefined;
  }
  return finishedNow(ctx, entry);
}

async function mergeBasePull(ctx: PoolContext, { scope, entry, pull }: { scope: string | null; entry: Entry; pull: { url: string; read: PullFeedback } }): Promise<boolean> {
  const current = finishedNow(ctx, entry);
  if (current === undefined) return false;
  (await mergeBaseInto(ctx, current, pull))?.settled.then(() => watchFeedback(ctx, scope ?? undefined)).catch((err: unknown) => log(`${entry.ticket.key}: ${pull.url} could not be answered once its conflict was listed: ${messageOf(err).split("\n")[0]}`));
  return true;
}
