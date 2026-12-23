// @ts-check

import { readAgentsAsync } from "../herdr-agents.ts";
import { herdrRefusal } from "./pool-herdr.ts";
import { justLooked, log, messageOf, missedAgain, missedByLook, publishPlace, runMembers, runPlace, sameRun, update, updateEach, writerPlace } from "./pool-state.ts";
import { close, end, headCommitsOf, pullFilesOf, pullHeadsOf, recordWrittenStep, resettleRefusedPlans, settle, isRoundBeingChecked } from "./pool-settle.ts";
import { worktreesIn, type RunPlace } from "./pool-paths.ts";
import { checkRound, conflictRound, feedbackRound, markResumed, keepCheckHeads, observe, observePublish, recordCheckHeads, recordPullFiles, recordRepos, recordStackBase, roundsLeft, unpark, watchWorking } from "./queue/queue-transitions.ts";
import { conflictRoundLeft, type ConflictOn } from "./queue/queue-conflict-rounds.ts";
import { standingFindings } from "./pool-feedback-round-end.ts";
import { answerStartDialog, fill } from "./pool-start.ts";
import { closeWorkspaceLater } from "./pool-close.ts";
import { refreshStartReads } from "./pool-start-reads.ts";
import { logUnreadBlock } from "./pool-blocked-read.ts";
import { declineSafetyPrompt, readPane, retellDeclined, untoldDecline, type PaneRead } from "./pool-decline.ts";
import { trustDefectLine } from "./trust-defect.ts";
import { dialogGone, heldForPass, restartOnDialog } from "./pool-dialog-restart.ts";
import type { PanePrompt } from "./safety-prompt.ts";
import { join } from "node:path";
import { OUTCOME_FILE, STOP_COUNT_FILE, WAITING_FILE } from "./worker-files.ts";
import { existsSync, readFileSync, rmSync, statSync } from "node:fs";
import { mergeBaseInto } from "./pool-base-merge.ts";
import { rerunCancelledGate } from "./pool-cancelled-gate.ts";
import { conflictLines, feedbackSince, markOutcomeStale, outcomeWritten, parseOutcome, publishResult, QUESTION_CHARS } from "./pool-outcome.ts";
import { isParked, isWatched, mergesBase, resumesOnConflict } from "./board-view/pull-status-and-notes.ts";
import { type Background, BACKGROUND_GONE, BACKGROUND_GONE_MS, type Entry, proposedEdit, type PublishRun, type Queue, replace, SETTLED, type WorkingNote, type WriterRun, type WrittenOutcome } from "./queue/queue-entries-and-outcomes.ts";
import { deadlineOf, wakeRefused } from "./wait-on/wait-note.ts";
import { wakePrompt } from "./wait-on/wait-prompt.ts";
import { reseatMoved, resumeAfterRestart, sendToAgentAsync, watchIdle } from "./pool-resume.ts";
import { sessionResultsFrom } from "./session-answers.ts";
import { fleetJobStatusVia, fleetLeasesVia, type WaitSeams } from "./wait-on/wait-read.ts";
import { judgedWait, pollWhenDue } from "./wait-on/wait-watch.ts";
import type { Judged } from "./wait-on/wait-verdict.ts";
import { FLEET_COMMAND_HINT, isSpawnFailure } from "./wait-on/wait-text.ts";
import { askCut, readsFleetClient, subjectOf, WAIT_ITEM_SEPARATOR, waitLabel, type Wait, type Woke } from "./wait-on/wait-types.ts";
import { paneShowsBackground } from "./background-work.ts";
import { transcriptBackground } from "./transcript-background.ts";
import { holdAllowance, holdChanges, readAllowance, releaseAllowance, resumeAfterReset } from "./allowance.ts";
import { endPublish, endWriter, finishWriter } from "./pool-board-runs.ts";
import { finishCheckRun } from "./pool-check-runs.ts";
import { isCheckRun, MIGRATION_LIMIT_MS, VERIFIER_LIMIT_MS } from "./after-merge/verify.ts";
import { afterConflictCleared, stackBaseIn } from "./stack-rebase.ts";
import { moveOutcomeHeads, recordBlockAsked, recordOutcomeHeads, recordPullHeads, recordStaleBlock } from "./queue/queue-pull-heads.ts";
import { blockRoundLine, blocksToAnswer, isStaleBlockNote, type StaleBlock, staleBlockNote, stampedBlocks } from "./board-view/stale-block.ts";
import { isReviewerDialogNote, reviewerDialogNote } from "./board-view/reviewer-dialog-note.ts";
import { recordReviewerDialog } from "./queue/queue-reviewer-dialog.ts";
import { decisionNoteOf, isDecisionVerdictNote } from "./decision-verdict.ts";
import { type Noted, recordDecisionVerdict } from "./queue/queue-decision-verdict.ts";
import { holdStarts, observeWriter, releaseStarts, writerResumed, writerWaiting } from "./queue.ts";
import { openPulls, type PullHead } from "./board-view/view-types-and-filters.ts";
import type { PullFeedback } from "../plugins/contracts/code-host.ts";
import { hintedReviewerLines, reviewerLines } from "./pool-reviewers.ts";
import { prepareStandoff } from "./pool-deciding.ts";
import { startStandoffRound } from "./pool-standoff.ts";
import { type PoolContext } from "./pool-context.ts";
import { readFeedbackOf } from "./read-feedback.ts";
import { forceDrain } from "./pool-drain.ts";
import { releaseTicketWaits } from "./pool-ticket-wait.ts";
import { settleQueuedRounds } from "./pool-round-pulls.ts";
import { settleApprovedDecisionRounds } from "./decision-rounds/settled-by-approval.ts";
import { recordWaits } from "./queue/queue-long-waits.ts";
import { recordReservations } from "./queue/queue-reserve.ts";
import { logEvent, shortReason } from "./queue/run-log.ts";
import { noteWaitDay } from "./wait-days/file.ts";
import { noteSpans } from "./span-record/note.ts";
import { ageHolds } from "./ci-spend/hold.ts";
import { watchCiSpend } from "./ci-spend/watch.ts";
import { readEach } from "./pool-reads.ts";
import { isPullIn, isRunIn, runsComparedWith, unstackedOf } from "./change-hints/watch-scope.ts";
import { takeTurn } from "./change-hints/watch-turns.ts";
import { readoptCrashed } from "./pool-readopt.ts";
import { answerChecks, type CheckAnswer } from "./pool-checks.ts";
import type { RoundOptions } from "./queue/queue-cap.ts";
import { answerQueue, type QueueAnswer } from "./pool-merge-queue.ts";
import { keepQueueHeads, recordQueueHeads } from "./queue/queue-merge-queue.ts";
import { sweepMergeHolds } from "./merge-holds/sweep.ts";
import { isPersonHeld, watchPersonHolds } from "./merge-holds/person.ts";
import { foreignRedsOf, type ForeignReds } from "./pool-foreign-checks.ts";
import { reseatRuns } from "./pool-reseat.ts";
import { reconcileExposure } from "./pool-exposure.ts";
import { refreshHostAlerts } from "./host-alerts.ts";
import { refreshClaudeLogin, watchLogin } from "./claude-login-hold.ts";
import { keepLiaisonSeat } from "./liaison/seat.ts";
import { markedHeads, mergeNote } from "./board-view/not-merging.ts";
import { recordMergeNote } from "./queue/queue-merge-note.ts";
import type { MergeFlow } from "../plugins/contracts/code-host.ts";
import { sweepRunTmp } from "./run-isolation.ts";
import { retryCrashed } from "./pool-crash-retry.ts";
import { recoverCrashed } from "./pool-crash-recovery.ts";
import { recordOpenedPulls, watchWaitedPulls } from "./pool-wait-pulls.ts";
import { noteUnreadPulls, syncUnreadPulls } from "./pool-unread-pulls.ts";
import { freshAgentOnce } from "./pool-fresh-agent.ts";

/** The longest a publish run may take. Posting a few messages takes a minute or two. */
const PUBLISH_LIMIT_MS = 30 * 60_000;

const HOUR_MS = 60 * 60_000;
/** The longest a quick new-ticket run may take, from its start. */
const WRITER_LIMIT_MS = 30 * 60_000;
/**
 * The longest a grill new-ticket run may work, from its start or from the person's last answer: it waits on the person between its questions, so it
 * has longer. The person can stop it.
 */
const WRITER_GRILL_LIMIT_MS = 4 * 60 * 60_000;
/**
 * The longest a grill new-ticket run waits for the person to answer its question, from when its agent ended its turn with it. A run nobody answers
 * is failed, saying so (A11-129).
 */
const WRITER_ANSWER_WAIT_MS = 4 * 60 * 60_000;
/** What a grill run's card says its agent waits on, when no question can be read from the stop hook's file. */
const WAITING_LINE = "Its agent is waiting for you in its terminal.";

/** What the board tells a worker whose run is idle with no background work to wake it, once (A11-85). */
const BACKGROUND_GONE_PROMPT = "your background work is gone; check it and carry on";

/** How long a pass waits for one of herdr's listings, in ms: the cut a synchronous `herdr` call has always had. The wait holds no loop (A11-282). */
const HERDR_READ_MS = 30_000;

/** What herdr answers for a seat or pane that has ended, which every caller reads as gone and which the journal does not need on every pass. */
const GONE_ANSWERS = ["agent_not_found", "pane_not_found"];

/**
 * A call to herdr that holds no loop (A11-282), saying herdr's own refusal on stderr when it fails, as the synchronous `herdrRun` did: a herdr that is down left its error in the journal on every pass, and the watch that
 * stops on it must not do so in silence. The refusal is still thrown, for the caller that reads it.
 * @param ctx the pool whose herdr call is made
 */
const listingRun = (ctx: PoolContext) => (args: string[]): Promise<string> => ctx.herdrAsync(args, HERDR_READ_MS).catch((err: unknown) => {
  const said = String((err as Error)?.message ?? err).split("\n").slice(1).join(" ").trim() || String((err as Error)?.message ?? err).split("\n")[0];
  if (!GONE_ANSWERS.some((answer) => said.includes(answer))) process.stderr.write(`${said}\n`);
  throw err;
});

/**
 * Whether the run of `key` is still running in the queue as it is now: its pane was read, or its worker prompted, without holding the loop (A11-282).
 * @param ctx the pool
 * @param key the ticket key of the run
 */
const stillRunning = (ctx: PoolContext, key: string): boolean => ctx.store.get().entries.find((e) => e.ticket.key === key)?.phase === "running";

/**
 * A finished run that is not parked, whose outcome file the pool could not read (A11-118).
 * @param entry the run as the queue holds it
 */
const isUnreadable = (entry: Entry): boolean => entry.phase === "finished" && !isParked(entry) && entry.outcome?.kind === "needs-human" && entry.outcome.unreadable === true;

/**
 * Each finished run whose outcome file was unreadable is checked again on every pass (A11-118). A file written after the run ended is read: a
 * corrected one ends the run on its real outcome, so the board moves it off Needs you without a Dismiss. A file that is still wrong changes nothing.
 */
/** Whether a fresh outcome of an unreadable finished run ends it: a valid one other than `working`, which takes no note once a run has ended (A11-118). PURE.
 * @param fresh the outcome the run's file holds now, or null
 */
const endsUnreadable = (fresh: WrittenOutcome | null): fresh is WrittenOutcome =>
  fresh !== null && fresh.kind !== "working" && !(fresh.kind === "needs-human" && fresh.unreadable === true);

/** The log line of a worker the board prompted for its wait, once (A11-245). PURE.
 * @param who the run's name in the log
 * @param woke why the worker was woken
 */
const wakeLine = (who: string, woke: Woke): string =>
  `${who} was prompted once ${woke.why === "late" ? "because its wait passed its deadline" : `because what it waited on ${woke.why === "failed" ? "failed" : "finished"}`}`;

/**
 * How a publish run ended, as the publisher plugin reads its outcome (A11-161). A run that was started before the publisher was switched off still ends, and is read by core's own protocol,
 * which every publisher shares: nothing of a chat service is in it.
 * @param ctx the pool's context
 * @param ctx.publisher the publisher plugin, when one is set
 * @param outcomeText the publish run's outcome file as text
 * @param dir the folder the publish run writes in
 */
const readPublishResult = ({ publisher }: PoolContext, outcomeText: string, dir: string) => (publisher === undefined ? publishResult(outcomeText, dir) : publisher.result(outcomeText, dir));

/**
 * The run `entry` is, as the queue holds it now, or undefined when it is no longer a finished run.
 * @param ctx the pool
 * @param entry the run as it was read
 */
const finishedNow = (ctx: PoolContext, entry: Entry): Entry | undefined => {
  const current = ctx.store.get().entries.find((each) => each.ticket.key === entry.ticket.key);
  return current?.phase === "finished" ? current : undefined;
};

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

/** Ends the queued rounds nothing is left for (A11-298, HEY-325), before the watch reads which runs are finished, so it picks them up in the same pass. `ctx` is the pool. */
async function endSettledRounds(ctx: PoolContext): Promise<void> {
  await settleQueuedRounds(ctx);
  await settleApprovedDecisionRounds(ctx);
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

/** What one finished run's reads are answered with: the pool, the run's read of its pull requests, the foreign reds, and the records the pass keeps for runs that move on (HEY-194). */
type ReadRunPass = Readonly<{ ctx: PoolContext; scope: string | null; read: { entry: Entry; reads: { url: string; read: PullFeedback | null }[] }; foreign: ForeignReds; recorded: string[]; ended: Map<string, EndedPull> }>;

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
  const checks = await answerChecks(pass.ctx, read.entry, open, pass.foreign);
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
  const reviewer = await reviewerWord(pass, checked.entry);
  const afterReviewer = finishedNow(pass.ctx, checked.entry);
  if (afterReviewer === undefined) {
    keepPassRecord(pass.ctx, checked.entry, { checks: checked.checks, removals });
    return undefined;
  }
  return { entry: afterReviewer, readable: checked.readable, open: checked.open, checks: checked.checks, removals, reviewer };
}

/** What the reviewer asks of the run `entry`, when the board of `ctx` watches it: a pass of one repository (a `scope`) reads its word alone. */
async function reviewerWord({ ctx, scope }: ReadRunPass, entry: Entry): Promise<readonly string[]> {
  if (!isWatched(entry)) return [];
  const urls = openPulls(entry).map(({ url }) => url);
  return scope === null ? await reviewerLines(ctx, entry, urls) : await hintedReviewerLines(ctx, urls);
}

/** A finished run's reads as the pass answered its merge queue and its reviewer: the run as the queue holds it, its readable and open pull requests, and the three answers. */
type ReviewedRun = Readonly<{ entry: Entry; readable: readonly { url: string; read: PullFeedback }[]; open: readonly { url: string; read: PullFeedback }[]; checks: CheckAnswer; removals: QueueAnswer; reviewer: readonly string[] }>;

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
    recordWithoutRound(ctx, entry, run.checks, run.removals);
    return routeStandoff(ctx, entry.ticket.key);
  }
  return await queueFeedbackRound(ctx, entry, { lines, blocks: asked.blocks, reviewer: run.reviewer, checks: run.checks, removals: run.removals, readable: run.readable });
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

/** One pass: watch the live runs, then fill free slots. Passes never overlap; a call during a pass runs one more pass after it.
 * @param ctx the pool
 */
export async function tick(ctx: PoolContext): Promise<void> {
  const pass = ctx.tickState;
  if (pass.busy) {
    pass.again = true;
    return;
  }
  pass.busy = true;
  try {
    do {
      pass.again = false;
      await passOnce(ctx);
      await fillPass(ctx);
    } while (pass.again);
  } finally {
    pass.busy = false;
    ctx.looks.passEnded();
  }
}

/**
 * What is wrong with the host is put on the board's banner after the serves, so a serve that came back clears its alert in this pass; the slow reads of the host run beside the pass, not in it.
 * @param ctx the pool
 */
async function passOnce(ctx: PoolContext): Promise<void> {
  await watchAndHold(ctx);
  const reseating = reseatRuns(ctx);
  if (reseating !== null) await reseating;
  const checking = reconcileExposure(ctx);
  if (checking !== null) await checking;
  refreshHostAlerts(ctx);
  refreshClaudeLogin(ctx);
  keepLiaisonSeat(ctx);
  const sweeping = sweepRunTmp(ctx);
  if (sweeping !== undefined) await sweeping;
}

/** {@link watch} the runs of `ctx`, then hold the pull requests of a run with a round due from the merge queue, before the fill starts the round (HEY-305). */
async function watchAndHold(ctx: PoolContext): Promise<void> {
  await watch(ctx);
  await sweepMergeHolds(ctx);
}

/**
 * A drain's stopped runs are queued again before the fill, since a drain starts nothing in it. The start reads run beside the fill, which decides from what was last recorded.
 * @param ctx the pool
 */
async function fillPass(ctx: PoolContext): Promise<void> {
  const draining = forceDrain(ctx);
  if (draining !== null) await draining;
  const releasing = releaseTicketWaits(ctx);
  if (releasing !== null) await releasing;
  ageCiHolds(ctx);
  retryCrashed(ctx);
  recoverCrashed(ctx);
  refreshStartReads(ctx, () => tick(ctx));
  await fill(ctx);
  noteWaits(ctx);
}

/**
 * Record on each queued run which ticket it waits on and since when (`recordWaits`), and which has waited on files long enough to hold a reservation (`recordReservations`, A11-556, after `tickets.overlapReserveMinutes` of `ctx.settings`).
 * The queue of `ctx.store` is written only when a wait began, changed or ended. The waits are then folded into the day record (`noteWaitDay`, HEY-33), which outlasts them, and the tickets with no run that hold runs back into the span records (`noteSpans`, HEY-48), which `doctor` decides A11-347's check from.
 * @param ctx the pool
 */
function noteWaits(ctx: PoolContext): void {
  const queue = ctx.store.get();
  const at = ctx.now();
  const next = recordReservations(recordWaits(queue, at), at, ctx.settings.overlapReserveMinutes * 60_000);
  if (next !== queue) ctx.store.set(next);
  noteWaitDay(ctx, next, at);
  noteSpans(ctx, { queue: next, at });
}

/**
 * The look an event of herdr's asks for (HEY-281): the same listings as a pass, then what a pass does with a run that stopped with an outcome, or that stopped at a dialog. It acts on what is there and never ends a run
 * for what is missing, sends no prompt for a wait, and leaves a run this board started and has not seen up to its start and the pass. When it ends a run of the pool `ctx`, a pass is asked for, which fills the slot.
 */
export async function quickWatch(ctx: PoolContext): Promise<void> {
  const listed = await readListings(ctx);
  if (listed === null) return;
  const before = runsUnderWay(ctx.store.get());
  await watchRunning(ctx, listed.status, { resumed: new Set(), quick: true });
  watchParked(ctx, { status: listed.status, quick: true });
  await watchBoardRuns(ctx, { status: listed.status, quick: true });
  const after = new Set(runsUnderWay(ctx.store.get()));
  if (before.some((run) => !after.has(run))) ctx.wake.run();
}

/** The runs of `queue` that are running, by name: its tickets', its new-ticket runs and its publish run. PURE. */
const runsUnderWay = (queue: Queue): string[] => [
  ...queue.entries.filter((entry) => entry.phase === "running").map((entry) => entry.ticket.key),
  ...(queue.writers ?? []).filter((run) => run.phase === "running").map((run) => run.id),
  ...(queue.publish?.phase === "running" ? ["publish"] : []),
];

/** The listing's status by label, and whether a quick look took it (HEY-281). */
type Listed = Pick<RunPass, "status" | "quick">;

/** The publish run and the new-ticket runs of `ctx`, watched on `listed`. */
async function watchBoardRuns(ctx: PoolContext, listed: Listed): Promise<void> {
  if (ctx.store.get().publish?.phase === "running") await watchPublish(ctx, listed);
  if ((ctx.store.get().writers ?? []).some((run) => run.phase === "running")) await watchWriters(ctx, listed);
}

/**
 * Read each live and parked run's status once: record any live run that has ended, and resume any parked one a person has answered.
 * The listings are asked without holding the loop: a synchronous call held every write and every card for as long as herdr took, on every pass.
 * A run left at a prompt is resumed before the watch could end it for having no outcome, and a card parked on a plan refusal is checked again before the unrouted-human-wait signal counts it.
 * Each step that may ask herdr is awaited only when it has something to ask, so a quiet pass takes no turn of the event loop that no test waits for.
 * @param ctx the pool
 */
async function watch(ctx: PoolContext): Promise<void> {
  const listed = await readListings(ctx);
  if (listed === null) return;
  const { agents, status } = listed;
  readoptCrashed(ctx, agents);
  reseatMoved(ctx, agents);
  const resumed = resumeAfterRestart(ctx, status);
  await watchRunning(ctx, status, { resumed: resumed instanceof Promise ? await resumed : resumed, quick: false });
  watchParked(ctx, { status, quick: false });
  rereadUnreadable(ctx);
  const resettling = resettleRefusedPlans(ctx);
  if (resettling !== null) await resettling;
  await watchBoardRuns(ctx, { status, quick: false });
}

/**
 * herdr's two listings of the board's session: its agents, and each run's status by label. The Claude session ids are kept as read. Null when herdr could not be asked.
 * @param ctx the pool
 */
async function readListings(ctx: PoolContext) {
  const { claudeSessions, session } = ctx;
  const agents = await readAgentsAsync(listingRun(ctx), session);
  if (agents === null) return null;
  const status = new Map(agents.map((agent) => [agent.label, agent.status]));
  for (const [workspace, id] of await readSessionIds(ctx)) claudeSessions.set(workspace, id);
  return { agents, status };
}

/**
 * Claude session ids by workspace id. Keyed by WORKSPACE, not by agent name as `readAgentSessions` is: herdr names an agent only when its
 * `agent start` completes, and a start that a dialog held up past its wait never does (measured 2026-10-13, `name: null` on a running worker).
 * @param ctx the pool
 */
async function readSessionIds(ctx: PoolContext): Promise<Map<string, string>> {
  const { settings } = ctx;
  try {
    const agents = JSON.parse(await listingRun(ctx)(["--session", settings.herdrSession, "agent", "list"]))?.result?.agents;
    if (!Array.isArray(agents)) return new Map();
    return new Map(agents.filter((a) => a?.workspace_id && a?.agent_session?.value).map((a) => [String(a.workspace_id), String(a.agent_session.value)]));
  } catch {
    return new Map();
  }
}

/**
 * Each running run's status, from one listing (label -> status): record its repositories, answer a start dialog, or end it. A batch's run is
 * watched once, through its first ticket: the others have no agent of their own. A run `resumed` this pass is not ended for having no outcome, nor woken for its wait or told of a decline: the status read
 * before its resume prompt is not its answer to it, and the resume already says to re-check its waits. Every run still running is watched for sitting idle at a prompt ({@link watchIdle}, A11-279), by a pass: a quick look (`how.quick`, {@link quickWatch}) leaves that to it.
 * @param ctx the pool
 * @param status each running run's status, by its label, from the listing
 * @param how which runs were resumed this pass, and whether this is a quick look
 */
async function watchRunning(ctx: PoolContext, status: ReadonlyMap<string, string>, how: Pick<RunPass, "resumed" | "quick">): Promise<void> {
  const watched = new Set<string>();
  for (const listed of ctx.store.get().entries.filter((e) => e.phase === "running")) await watchListedRun(ctx, { status, ...how, watched }, listed);
  dropUnwatched(ctx.waitPolls, watched);
  dropUnwatched(ctx.pullReadAt, watched);
}

/** This pass's reads of the running runs, the run labels it has watched, and whether it is a quick look (HEY-281). */
type RunPass = { status: ReadonlyMap<string, string>; resumed: ReadonlySet<string>; watched: Set<string>; quick: boolean };

/** One running run as the queue holds it, with this pass's reads. */
type RunWatch = { entry: Entry; name: string; dir: string; folder: string; resumed: ReadonlySet<string>; status: ReadonlyMap<string, string>; quick: boolean };

/** Whether a running run's watch ends here, and whether it is held out of Claude allowance. */
type RunPause = { done: boolean; outOfAllowance: boolean };

/** What a running run's pane read: the read itself or null, and the dialog in it or null. */
type RunDialogs = { read: PaneRead | null; prompt: PanePrompt | null };

/** A running run's ending: the run, its status, what its dialogs read, and its allowance hold. */
type RunFinish = { run: RunWatch; seen: string; dialogs: RunDialogs; outOfAllowance: boolean };

/** A running run's outcome settled: the run, its status, the run after its work was observed, and its allowance hold. */
type RunSettle = { run: RunWatch; seen: string; current: Entry; outOfAllowance: boolean };

/**
 * One listed running run, taken as the queue holds it now: the panes are read without holding the loop (A11-282), so the queue moves while a run is
 * watched, and one that ended meanwhile is left. A batch's run is watched once, through its first ticket.
 * @param ctx the pool
 * @param pass this pass's reads and the runs it has watched
 * @param pass.status the listing's status by label
 * @param pass.resumed the runs resumed this pass
 * @param pass.watched the run labels already watched this pass
 * @param listed the run as the listing held it
 */
async function watchListedRun(ctx: PoolContext, pass: RunPass, listed: Entry): Promise<void> {
  const entry = ctx.store.get().entries.find((e) => e.ticket.key === listed.ticket.key);
  if (entry?.phase !== "running") return;
  const place = runPlace(ctx, entry);
  if (pass.watched.has(place.name)) return;
  pass.watched.add(place.name);
  await watchOneRun(ctx, { entry, name: place.name, dir: place.dir, folder: place.folder, resumed: pass.resumed, status: pass.status, quick: pass.quick });
}

/**
 * One running run's watch, past its listing and dialog checks: its repositories and opened pulls, any hold on it, its dialogs, and how it ends. A quick look leaves a run not yet seen up to its start and the pass.
 * @param ctx the pool
 * @param run the run as the queue holds it, with this pass's reads
 */
async function watchOneRun(ctx: PoolContext, run: RunWatch): Promise<void> {
  if (run.quick && ctx.startedHere.has(run.name)) return;
  const seen = run.status.get(run.name);
  if (seen === undefined || seen === "unknown") return endMissingRun(ctx, run, seen);
  await recordRunRepos(ctx, run, seen);
  const pause = await pauseRunForHold(ctx, run, seen);
  if (pause.done) return;
  const dialogs = await answerRunDialogs(ctx, run, seen);
  if (dialogs === null) return;
  await finishRunWatch(ctx, { run, seen, dialogs, outOfAllowance: pause.outOfAllowance });
}

/**
 * A running run whose status the listing lacks: herdr finds no agent in its workspace, and a run missed again is ended as crashed.
 * @param ctx the pool
 * @param run the run as the queue holds it
 * @param seen the listing's status, or undefined when the listing lacks it
 */
function endMissingRun(ctx: PoolContext, run: RunWatch, seen: string | undefined): void {
  if ((run.quick ? missedByLook : missedAgain)(ctx, run.name)) end(ctx, run.entry, { kind: "crashed", reason: seen === undefined ? "its herdr workspace is gone" : "herdr finds no agent in its workspace" });
}

/**
 * A running run's repositories and the pull requests it opened: the repos are recorded when the folder's worktrees moved, and its opened pulls are read
 * without holding the loop, whatever its outcome will list (A11-358).
 * @param ctx the pool
 * @param run the run as the queue holds it
 * @param seen the pane's status as it was read
 */
async function recordRunRepos(ctx: PoolContext, run: RunWatch, seen: string): Promise<void> {
  ctx.misses.delete(run.name);
  if (["working", "idle", "done"].includes(seen)) ctx.startedHere.delete(run.name);
  const repos = worktreesIn(run.folder);
  if (repos.join("\n") !== run.entry.repos.join("\n")) update(ctx, (queue) => recordRepos(queue, run.entry.ticket.key, repos));
  await recordOpenedPulls(ctx, { ...run.entry, repos });
}

/**
 * A running run's hold before its dialogs: out of Claude allowance a worker waits for the reset (A11-434) -- its limit menu is no dialog for a person, and
 * its idle agent has not stopped -- and a login prompt or a run that ended meanwhile holds it here too.
 * @param ctx the pool
 * @param run the run as the queue holds it
 * @param seen the pane's status as it was read
 * @returns whether the run's watch ends here, and whether it is held out of allowance
 */
async function pauseRunForHold(ctx: PoolContext, run: RunWatch, seen: string): Promise<RunPause> {
  const sitting = !["working", "idle", "done"].includes(seen);
  const outOfAllowance = await watchAllowance(ctx, run.entry, seen);
  const waitingForReset = outOfAllowance && sitting;
  if (!stillRunning(ctx, run.entry.ticket.key) || waitingForReset) return { done: true, outOfAllowance };
  const atLogin = await watchLogin(ctx, run.entry, seen);
  if (!stillRunning(ctx, run.entry.ticket.key) || atLogin) return { done: true, outOfAllowance };
  return { done: false, outOfAllowance };
}

/**
 * A running run's dialogs, answered without holding the loop: a start dialog for a sitting agent, then a Claude Code safety prompt is answered No and the agent
 * told why, any other is left for a person, with its first line (A11-174). Null when the run is answered, ended or left.
 * @param ctx the pool
 * @param run the run as the queue holds it
 * @param seen the pane's status as it was read
 * @returns what the pane read, or null when the run's watch ends here
 */
async function answerRunDialogs(ctx: PoolContext, run: RunWatch, seen: string): Promise<RunDialogs | null> {
  const sitting = !["working", "idle", "done"].includes(seen);
  if (sitting && await answerStartDialog(ctx, runPlace(ctx, run.entry))) { dialogGone(ctx, run.entry); return null; }
  const read = sitting ? await readPane(ctx, runPlace(ctx, run.entry)) : null;
  const prompt = read?.read === "shown" ? read.prompt : null;
  if (prompt !== null && await declineOnce(ctx, run, prompt)) { dialogGone(ctx, run.entry); return null; }
  const onDialog = run.quick ? heldForPass : restartOnDialog;
  if (!stillRunning(ctx, run.entry.ticket.key) || onDialog(ctx, run.entry, prompt)) return null;
  return { read, prompt };
}

/**
 * Declines the safety prompt `prompt` of `run` in the pool `ctx` ({@link declineSafetyPrompt}). The same command declined a moment ago, still on screen when a quick look reads it or after a quick look declined it, is left alone: it is not pressed
 * or counted again (HEY-281). True when the watch ends here.
 */
async function declineOnce(ctx: PoolContext, run: RunWatch, prompt: PanePrompt): Promise<boolean> {
  if (prompt.kind === "safety" && justDeclined(ctx, run, prompt.command)) return true;
  const declined = await declineSafetyPrompt(ctx, run.entry, runPlace(ctx, run.entry), prompt);
  if (declined && run.quick) ctx.looks.declined.set(run.name, ctx.now());
  return declined;
}

/** Whether the prompt on `command`, on the pane of `run` in the pool `ctx`, was declined so lately that reading it again is the same dialog: by any watch when a quick look reads it, else by a quick look (HEY-281). */
function justDeclined(ctx: PoolContext, run: RunWatch, command: string): boolean {
  const declined = ctx.store.get().entries.find((e) => e.ticket.key === run.entry.ticket.key)?.declined;
  if (declined?.command !== command) return false;
  return justLooked(run.quick ? declined.at : ctx.looks.declined.get(run.name), ctx.now());
}

/**
 * How a running run's watch ends once its dialogs are answered: its work is observed, and it is settled on its outcome file, or ended and woken as its
 * status says. An idle run out of allowance has not stopped without an outcome, and is not resumed: the allowance is what it waits for (A11-434). A quick look settles an
 * outcome and no more: prompting the run, and ending it for what it has not written, are a pass's to do (HEY-281).
 * @param ctx the pool
 * @param finish the run's watch and what its dialogs read
 * @param finish.run the run as the queue holds it
 * @param finish.seen the pane's status as it was read
 * @param finish.dialogs what the pane's dialogs read
 * @param finish.outOfAllowance whether the run is held out of Claude allowance
 */
async function finishRunWatch(ctx: PoolContext, finish: RunFinish): Promise<void> {
  const { run, seen, dialogs, outOfAllowance } = finish;
  const latest = () => ctx.store.get().entries.find((e) => e.ticket.key === run.entry.ticket.key) ?? run.entry;
  const current = observeRunWork(ctx, { run, seen, dialogs });
  if (stoppedWorking(seen) && outcomeWritten(run.dir)) return settleRunOutcome(ctx, { run, seen, current, outOfAllowance });
  if (outOfAllowance || run.quick) return;
  const justTold = await retellDeclined(ctx, current, runPlace(ctx, run.entry), seen);
  if (!stillRunning(ctx, run.entry.ticket.key)) return;
  if (seen === "working") await watchStall(ctx, latest(), seen);
  else if (!justTold && !run.resumed.has(run.name) && stoppedWithNoOutcome(ctx, latest(), seen)) endWithNoOutcome(ctx, latest());
  await watchIdle(ctx, latest(), seen);
}

/**
 * A run whose outcome file is there and its agent idle or done: its outcome is read and settled. A run still running after its outcome was read wrote
 * `working`: its idle clock runs, and may mark it stalled, and a decline it was not yet told of is told now, not to a run that just ended.
 * @param ctx the pool
 * @param after the settled run and the reads its ending needs
 * @param after.run the run as the queue held it
 * @param after.seen the pane's status as it was read
 * @param after.current the run as the queue holds it after its work was observed
 * @param after.outOfAllowance whether the run is held out of Claude allowance
 */
async function settleRunOutcome(ctx: PoolContext, after: RunSettle): Promise<void> {
  const { run, seen, current, outOfAllowance } = after;
  const latest = () => ctx.store.get().entries.find((e) => e.ticket.key === run.entry.ticket.key) ?? run.entry;
  settle(ctx, current, parseOutcome(readFileSync(join(run.dir, OUTCOME_FILE), "utf8"), { talk: current.talk === true }));
  if (!sameRun(ctx, current) || isRoundBeingChecked(ctx, current)) return;
  if (run.quick || run.resumed.has(run.name) || outOfAllowance) return;
  if (!ctx.attachRetries.has(run.name) && !ctx.writeRetries.has(run.name)) await watchStall(ctx, current, seen);
  watchWaitedPulls(ctx, latest(), seen);
  await retellDeclined(ctx, latest(), runPlace(ctx, run.entry), seen);
  await watchIdle(ctx, latest(), seen);
}

/**
 * A running run's work, observed as its status says: the line a trust defect reads, the unread block it logs, and the step the worker says it is on,
 * read while it works, so the page shows it as the worker moves on (A11-219). Returns the run as the queue holds it once its work is recorded.
 * @param ctx the pool
 * @param reads the run, its status, and what its dialogs read
 * @param reads.run the run as the queue holds it
 * @param reads.seen the pane's status as it was read
 * @param reads.dialogs what the pane's dialogs read
 * @returns the run after its work was recorded
 */
function observeRunWork(ctx: PoolContext, reads: { run: RunWatch; seen: string; dialogs: RunDialogs }): Entry {
  const { run, seen, dialogs } = reads;
  const promptLine = trustDefectLine(ctx, run.entry, dialogs.prompt);
  const latest = () => ctx.store.get().entries.find((e) => e.ticket.key === run.entry.ticket.key) ?? run.entry;
  logUnreadBlock(latest(), seen, dialogs.read);
  updateEach(ctx, runMembers(ctx, run.entry), (queue, member) => observe(queue, member, seen, promptLine, ctx.now()));
  const current = latest();
  recordWrittenStep(ctx, current);
  return current;
}

/**
 * What was read of a wait belongs to a run that is still running: a run that ended or was stopped leaves nothing behind.
 * @param reads the runs' read marks, by label
 * @param watched the labels watched this pass
 */
function dropUnwatched<T>(reads: Map<string, T>, watched: ReadonlySet<string>): void {
  for (const name of reads.keys()) if (!watched.has(name)) reads.delete(name);
}

/**
 * Whether the run's agent has stopped working: its pane reads idle, or it reads done. PURE.
 * @param seen the pane's status as it was read
 * @returns whether the agent has stopped working
 */
function stoppedWorking(seen: string): boolean {
  return seen === "idle" || seen === "done";
}

/**
 * Read whether a running run's worker is out of Claude allowance, on the status this pass read, and hold or release it as Waiting: allowance on every member of the run (A11-434). Each change is logged once.
 * A run held holds every start until its reset, and is resumed once the reset has passed (`resumeAfterReset`). True while it is held: the caller neither ends it nor treats its limit menu as a dialog.
 * What cannot be read now keeps the hold the run has, and only a read that says the allowance is not spent drops it.
 * The allowance is the account's, not the run's: a run that answered again says it is back for every run, so the hold on starts goes with it, and no other run starts until the reset.
 * @param ctx the pool
 * @param entry the run as the queue holds it
 * @param seen the pane's status as it was read
 */
async function watchAllowance(ctx: PoolContext, entry: Entry, seen: string): Promise<boolean> {
  const read = await readAllowance(ctx, entry, runPlace(ctx, entry), seen);
  const current = ctx.store.get().entries.find((e) => e.ticket.key === entry.ticket.key);
  if (current?.phase !== "running") return false;
  const who = entry.batch ?? entry.ticket.key;
  if (read.state === "unknown") {
    if (current.allowance !== undefined) await resumeAfterReset(ctx, current, runPlace(ctx, current), seen);
    return current.allowance !== undefined;
  }
  if (read.state === "clear") {
    if (current.allowance === undefined) return false;
    updateEach(ctx, runMembers(ctx, current), releaseAllowance);
    update(ctx, releaseStarts);
    log(`${who} is no longer out of Claude allowance: its hold and the hold on starts are dropped`);
    return false;
  }
  const { spent } = read;
  if (current.allowance === undefined) log(`${who} is out of Claude allowance until ${new Date(spent.until).toISOString()}: held as Waiting: allowance, not ended ("${spent.text}")`);
  const at = ctx.now();
  if (holdChanges(current, spent)) updateEach(ctx, runMembers(ctx, current), (queue, member) => holdAllowance(queue, member, spent, at));
  const queue = ctx.store.get();
  if (holdStarts(queue, spent) !== queue) update(ctx, (latest) => holdStarts(latest, spent));
  const held = ctx.store.get().entries.find((e) => e.ticket.key === entry.ticket.key);
  if (held?.allowance !== undefined) await resumeAfterReset(ctx, held, runPlace(ctx, held), seen);
  return true;
}

/** The run `entry`, whose agent stopped with no outcome file, gets one fresh agent on its own branch (A11-490); the second time, it ends `no-outcome`, as it did. `ctx` is the pool's. */
function endWithNoOutcome(ctx: PoolContext, entry: Entry): void {
  if (!freshAgentOnce(ctx, entry, { site: "no-outcome", why: "it stopped without writing an outcome" })) end(ctx, entry, { kind: "no-outcome" });
}

/**
 * Whether a running agent with no outcome file has stopped: it is done, or it went idle after it was seen working. An idle agent whose decline of a safety prompt it has not
 * been told of is not over: the message is what it waits for (A11-174). PURE.
 * @param ctx the pool
 * @param entry the run as the queue holds it
 * @param seen the pane's status as it was read
 */
function stoppedWithNoOutcome(ctx: PoolContext, entry: Entry, seen: string): boolean {
  if (seen === "done") return true;
  if (seen !== "idle" || entry.seenWorking !== true) return false;
  return !untoldDecline(ctx, entry);
}

/**
 * Move a working run's idle clock on `seen`, and log once when the run is first marked stalled. A run that declared the events it waits on has them read, off the tick, while it is idle (A11-245); when the board first
 * judges the wait over, or past its deadline, the note's `woke` says so, and the worker is prompted once. Nothing is ended and no key is sent.
 * The time is read once for every ticket of a batch, so a wake they share carries the same `at` on each.
 * @param ctx the pool
 * @param entry the run as the queue holds it
 * @param seen the pane's status as it was read
 */
async function watchStall(ctx: PoolContext, entry: Entry, seen: string): Promise<void> {
  const { now, stallMs, store, waitPolls } = ctx;
  const { name } = runPlace(ctx, entry);
  const find = () => store.get().entries.find((e) => e.ticket.key === entry.ticket.key)?.working;
  const before = find();
  const wasResumed = before?.resumed === true;
  const background = seen === "working" || before?.waits !== undefined ? null : await runBackground(ctx, entry);
  if (before !== undefined && stoppedWorking(seen)) pollWhenDue(waitPolls, name, before, now, waitSeamsOf(ctx, entry, before), (wait, why) => log(unreadableLine({ who: entry.batch ?? entry.ticket.key, wait, why, until: deadlineOf(before) })));
  const judged = before === undefined ? null : judgedWait(waitPolls, name, before);
  const at = now();
  updateEach(ctx, runMembers(ctx, entry), (queue, member) => watchWorking(queue, member, seen, at, stallMs, background, judged));
  await sayStallNotes(ctx, { entry, before, note: find(), wasResumed, judged });
}

/** A run's working note before and after its stall watch, with the reads the changes need. */
type StallNotes = { entry: Entry; before: WorkingNote | undefined; note: WorkingNote | undefined; wasResumed: boolean; judged: Judged | null };

/**
 * What a run's working note's changes say once: first marked stalled, resumed after background work was gone, and woken on its judged wait.
 * @param ctx the pool
 * @param notes the note before and after the watch, and the reads the changes need
 * @param notes.entry the run as the queue holds it
 * @param notes.before the working note before the watch
 * @param notes.note the working note after the watch
 * @param notes.wasResumed whether the note was already resumed before the watch
 * @param notes.judged the wait's latest completed reading, or null
 */
async function sayStallNotes(ctx: PoolContext, notes: StallNotes): Promise<void> {
  const { entry, before, note, wasResumed, judged } = notes;
  if (before?.stalled !== true && note?.stalled === true) log(stallLine(entry.batch ?? entry.ticket.key, note, ctx.settings.stallMinutes));
  if (!wasResumed && note?.resumed === true) await promptBackgroundGone(ctx, entry);
  if (note !== undefined && isNewWake(before, note)) await wakeWorker(ctx, entry, note, note.woke, judged);
}

/** Whether this pass wrote a wake the worker has not been prompted for: the `note` read after the pass has a `woke` its `before` note lacked. A repeat note carries the earlier wake's `woke` (HEY-233), so the wakes are told apart by their `at`, not by `woke` being unset. PURE. */
function isNewWake(before: WorkingNote | undefined, note: WorkingNote): note is WorkingNote & { woke: Woke } {
  return note.woke !== undefined && note.woke.at !== before?.woke?.at;
}

/**
 * The log line of a declared wait the board has failed to read three times in a row (HEY-187): what is wrong, what happens next, and, when the program could not start, which setting to change. The wait still runs to its deadline. PURE.
 * @param said the run (`who`), the item (`wait`) and why it could not be read (`why`), and the deadline (`until`, in milliseconds) the wait still runs to
 */
function unreadableLine(said: Readonly<{ who: string; wait: Wait; why: string; until: number }>): string {
  const { who, wait, why, until } = said;
  const hint = readsFleetClient(wait) && isSpawnFailure(why) ? `: ${FLEET_COMMAND_HINT}` : "";
  return `${who} cannot read its wait on ${subjectOf(wait)}: ${why}; it will wait to ${new Date(until).toISOString()}${hint}`;
}

/** The log line of a run first marked stalled on its `working` note: which of the reasons stalled it (A11-85, A11-236, A11-245). PURE.
 * @param who the run's name in the log
 * @param note the run's working note
 * @param stallMinutes the minutes idle before a run is marked stalled
 */
function stallLine(who: string, note: WorkingNote, stallMinutes: number): string {
  if (note.stallReason === BACKGROUND_GONE) return `${who} wrote working with no background work running for ${BACKGROUND_GONE_MS / 60_000} minutes, so nothing will wake it: marked stalled, and told once to check its background work: ${note.reason}`;
  if (note.waits !== undefined && note.stallReason !== undefined) return `${who} is stalled on its declared wait (${note.stallReason}): ${note.reason}`;
  if (note.stallReason !== undefined) return `${who} was waiting on background work and has been idle past the end of its wait, with no newer outcome (${note.stallReason}): ${note.reason}`;
  return `${who} has been idle for ${stallMinutes} minutes or more since it wrote working, with no newer outcome: ${note.reason}`;
}

/**
 * What the board reads a run's declared wait with: the code host, the tracker, the `fleet` program and the session's answers, or the seams a test gave. The answers are those given for THIS declaration (the note's `at`) to any
 * ticket of the run, so an answer given for an earlier declaration never finishes a later one (A11-275).
 * @param ctx the pool
 * @param entry the run as the queue holds it
 * @param note the run's working note
 */
function waitSeamsOf(ctx: PoolContext, entry: Entry, note: WorkingNote): WaitSeams {
  const { codeHost, source, deps, settings } = ctx;
  const keys = runMembers(ctx, entry).map((member) => member.ticket.key);
  return {
    codeHost, source, now: ctx.now, stuckTold: (key) => note.stuckTold?.includes(key) === true, fleetJobStatus: deps.waitSeams?.fleetJobStatus ?? fleetJobStatusVia({ command: settings.fleetCommand }),
    fleetLeases: deps.waitSeams?.fleetLeases ?? fleetLeasesVia({ command: settings.fleetCommand }), sessionResult: sessionResultsFrom(settings.stateDir, keys, note.at),
    ...(deps.waitSeams?.readTimeoutMs === undefined ? {} : { readTimeoutMs: deps.waitSeams.readTimeoutMs }),
  };
}

/**
 * Prompt a run's worker, once, for the wait the note's `woke` says ended or passed its deadline (A11-245). `woke` was written to the note before this is called, so a restart or a repeated tick never sends it twice. A prompt herdr
 * refuses is counted and the wake is offered again on the next pass, up to {@link MAX_WAKE_TRIES}, after which the run is marked stalled with the refusal. Each prompt, taken or refused, is a `wake` event in the log of every ticket of the run (HEY-43):
 * the note that says `woke` goes with the run, and the log is kept when its card is dismissed. A run a person stopped while herdr answered has ended, and logs none: its end stays the newest event, which its Timeline words.
 * @param ctx the pool
 * @param entry the run as the queue holds it
 * @param note the run's working note
 * @param woke the wake the note holds
 * @param judged the wait's latest reading, or null
 */
async function wakeWorker(ctx: PoolContext, entry: Entry, note: WorkingNote, woke: Woke, judged: Judged | null): Promise<void> {
  const who = entry.batch ?? entry.ticket.key;
  const text = wakePrompt(woke, note.waits === undefined ? null : judged?.verdict ?? null, deadlineOf(note));
  const refusal = await sendToAgentAsync(ctx, runPlace(ctx, entry), text);
  recordWake(ctx, entry, { note, woke, refusal });
  log(refusal === null ? wakeLine(who, woke) : `${who} could not be prompted for its wait: ${refusal}`);
}

/** One wake prompt as sent: the note it was sent for, why, and herdr's refusal of it, or null when herdr took it. */
type SentWake = Readonly<{ note: WorkingNote; woke: Woke; refusal: string | null }>;

/** Records the prompt `sent` on each ticket of the run of `entry` that `ctx` still holds as that run: its `wake` event, and, for a refusal, the try counted on the ticket's note. */
function recordWake(ctx: PoolContext, entry: Entry, sent: SentWake): void {
  const { woke, refusal } = sent;
  const members = runMembers(ctx, entry).filter((member) => sameRun(ctx, member));
  const at = ctx.now();
  const event = wakeEvent(sent);
  const marked = (queue: Queue, member: string): Queue =>
    (refusal === null ? queue : replace(queue, member, (held) => (held.working === undefined ? held : { ...held, working: wakeRefused(held.working, refusal, woke) })));
  updateEach(ctx, members, (queue, member) => logEvent(marked(queue, member), member, at, event));
}

/** The `wake` event of a sent prompt: its `woke`, what its `note` waited on, and herdr's `refusal` of it. PURE. */
function wakeEvent({ note, woke, refusal }: SentWake) {
  return {
    kind: "wake" as const, why: woke.why, wait: wakeWaitOf(note), ...(woke.on === undefined ? {} : { pending: woke.on }),
    ...(refusal === null ? { accepted: true } : { accepted: false, refusal: shortReason(refusal) ?? refusal }),
  };
}

/** What a run waited on, as the `wake` event of `note` names it (HEY-43): each item of its `waits`, or the background work its own shell holds, by the name it gave in `waitingOn` when it gave one. PURE. */
function wakeWaitOf({ waits, waitingOn }: WorkingNote): string {
  if (waits !== undefined) return waits.map((wait) => oneItem(waitLabel(wait))).join(WAIT_ITEM_SEPARATOR);
  return waitingOn === undefined ? "background" : `background ${oneItem(askCut(waitingOn))}`;
}

/** The item `label` of a `wake` event's `wait`, free of the `;` that separates the items: an ask or a job's name is a person's text. PURE. */
const oneItem = (label: string): string => label.replaceAll(";", ",");

/**
 * The background work the run `entry` has, as the board's {@link Background}: what its transcript shows when it has one (`live`, or `over`), else what its pane shows,
 * read through `ctx`. A transcript is read first because the pane cannot say: a background agent alone leaves no count on the status line. Null when neither can be
 * read, so the thirty-minute rule decides alone. A declared wait ignores it, so `watchStall` does not ask.
 */
async function runBackground(ctx: PoolContext, entry: Entry): Promise<Background> {
  return (await transcriptBackground(ctx, entry)) ?? paneBackground(ctx, entry);
}

/**
 * The background work a run's pane shows: `live` when its status line counts a shell, a Monitor or background tasks, `none` when it counts none (a lone
 * agent included, which the pane cannot show), and null when herdr cannot read the pane.
 * @param ctx the pool
 * @param entry the run as the queue holds it
 */
async function paneBackground(ctx: PoolContext, entry: Entry): Promise<Background> {
  const { herdrCall, settings } = ctx;
  if (entry.pane === undefined) return null;
  try {
    const pane = await herdrCall(["--session", settings.herdrSession, "pane", "read", entry.pane, "--source", "visible", "--lines", "6"], HERDR_READ_MS);
    return paneShowsBackground(pane) ? "live" : "none";
  } catch {
    return null;
  }
}

/** Tell a run's worker, once, that its background work is gone: it checks it and carries on. A refusal is said, and nothing else is sent.
 * @param ctx the pool
 * @param entry the run whose worker is told
 */
async function promptBackgroundGone(ctx: PoolContext, entry: Entry): Promise<void> {
  const refusal = await sendToAgentAsync(ctx, runPlace(ctx, entry), BACKGROUND_GONE_PROMPT);
  if (refusal !== null) log(`${entry.batch ?? entry.ticket.key} could not be told its background work is gone: ${refusal}`);
}

/**
 * Each parked run's status, from the same listing: one whose agent works again resumes, one that wrote a new outcome has ended again, and one
 * whose workspace is gone is unparked.
 * @param ctx the pool
 * @param listing the status listing of this pass or look
 */
function watchParked(ctx: PoolContext, listing: Listed): void {
  const { status, quick } = listing;
  const watched = new Set<string>();
  for (const entry of ctx.store.get().entries.filter(isParked)) {
    watchOneParked({ ctx, entry, status, watched, quick });
  }
}

type WatchOneParkedPr = Readonly<{ ctx: PoolContext; entry: Entry; status: ReadonlyMap<string, string>; watched: Set<string>; quick: boolean; }>;

function watchOneParked({ ctx, entry, status, watched, quick }: WatchOneParkedPr): void {
  const { misses } = ctx;
  const { name } = runPlace(ctx, entry);
  if (watched.has(name)) return;
  watched.add(name);
  const seen = status.get(name);
  if (seen === undefined) {
    if ((quick ? missedByLook : missedAgain)(ctx, name)) {
      misses.delete(name);
      closeLeftWorkspace(ctx, entry);
      updateEach(ctx, runMembers(ctx, entry), unpark);
    }
    return;
  }
  misses.delete(name);
  const fresh = newOutcome(ctx, entry);
  if (seen === "working") {
    if (fresh === null) resume(ctx, entry);
    else markLive(ctx, entry);
  }
  else if (fresh !== null && stoppedWorking(seen)) {
    markLive(ctx, entry);
    settle(ctx, ctx.store.get().entries.find((e) => e.ticket.key === entry.ticket.key) ?? entry, fresh);
  }
}

/**
 * Close the workspace of a parked run herdr no longer lists an agent for, by its id, as it is unparked (A11-154): left open, it would keep the run's herdr name and Claude session,
 * and the round that starts next would open beside it. A workspace that is gone already is no refusal worth saying; any other is logged, and the run is unparked as it was.
 * @param ctx the pool
 * @param entry the parked run
 */
function closeLeftWorkspace(ctx: PoolContext, entry: Entry): void {
  const { workspace } = entry;
  if (workspace === undefined) return;
  closeWorkspaceLater(ctx, workspace, (err) => {
    if (!herdrRefusal(err).includes("workspace_not_found")) log(`${entry.ticket.key}: its workspace ${workspace} could not be closed as the run was unparked (${herdrRefusal(err)})`);
  });
}

/** Mark a parked run live again with a fresh stop count. An outcome file written since it parked stays: it is the run's new outcome.
 * @param ctx the pool
 * @param entry the parked run
 */
function markLive(ctx: PoolContext, entry: Entry): void {
  rmSync(join(runPlace(ctx, entry).dir, STOP_COUNT_FILE), { force: true });
  updateEach(ctx, runMembers(ctx, entry), markResumed);
}

/**
 * A person answered a parked run: its outcome is marked stale, so the stop hook asks for a new one, and the run is live again. The mark is when the run
 * parked. A file the worker wrote after that is its new outcome, and the hook judges it as written; the file it parked on stays where it is (A11-152).
 * @param ctx the pool
 * @param entry the parked run
 */
function resume(ctx: PoolContext, entry: Entry): void {
  const { dir } = runPlace(ctx, entry);
  markOutcomeStale(dir, entry.finishedAt ?? ctx.now());
  markLive(ctx, entry);
}

/**
 * The outcome a parked run's worker wrote after the run parked, or null. A file written before then, or one that says what the run parked on,
 * is the old outcome: the run parked on it. The board's `refused` mark on a kind it refused is never stored, so it is set aside for the comparison too (A11-489).
 * A proposed edit is stored with the ticket's text the board read, which the file never holds, so that text is set aside for the comparison.
 * @param ctx the pool
 * @param entry the run as the queue holds it
 */
function newOutcome(ctx: PoolContext, entry: Entry): WrittenOutcome | null {
  const path = join(runPlace(ctx, entry).dir, OUTCOME_FILE);
  if (!existsSync(path) || statSync(path).mtimeMs <= (entry.finishedAt ?? 0)) return null;
  const outcome = parseOutcome(readFileSync(path, "utf8"), { talk: entry.talk === true });
  const edit = proposedEdit(entry);
  const stored = edit === undefined ? entry.outcome : { ...entry.outcome, edit: { ...edit, base: undefined } };
  return JSON.stringify({ ...outcome, refused: undefined }) === JSON.stringify(stored) ? null : outcome;
}

function rereadUnreadable(ctx: PoolContext): void {
  const { store } = ctx;
  const watched = new Set<string>();
  for (const entry of store.get().entries.filter(isUnreadable)) {
    const { name } = runPlace(ctx, entry);
    if (watched.has(name)) continue;
    watched.add(name);
    const fresh = newOutcome(ctx, entry);
    if (!endsUnreadable(fresh)) continue;
    settle(ctx, store.get().entries.find((e) => e.ticket.key === entry.ticket.key) ?? entry, fresh);
  }
}

/**
 * Each new-ticket run's status, from the same listing as the ticket runs'. A running one ends once its outcome file is there and its agent is idle or
 * done, when its outcome is read and the tickets it filed are checked (`finishWriter`). A quick run ends failed when its agent stops without one. A grill run is
 * different: when its agent ends its turn with no outcome, the run is Waiting for the person, who answers in its terminal. It keeps its workspace, its
 * pane and its slot, and resumes when its agent works again. It fails only when its agent exits, or when nobody answers for too long (A11-129).
 * @param ctx the pool
 * @param listing the status listing of this pass or look
 */
async function watchWriters(ctx: PoolContext, listing: Listed): Promise<void> {
  for (const listed of ctx.store.get().writers ?? []) await watchOneWriter(ctx, listed, listing);
}

/**
 * One new-ticket run's watch, taken as the queue holds it now: a start dialog is answered without holding the loop (A11-282), an overdue or missed run
 * ends, and a working run is observed as resumed while the others end on their outcome, wait for the person, or end with no outcome. A run whose outcome is being acted on is left alone: the board is filing its tickets (HEY-285).
 * @param ctx the pool
 * @param listed the run as the listing held it
 * @param read the pass's or the quick look's reading
 * @param read.status the listing's status by label
 * @param read.quick whether this is a quick look, which leaves a run not seen up alone and ends none for something missing (HEY-281)
 */
async function watchOneWriter(ctx: PoolContext, listed: WriterRun, { status, quick }: Listed): Promise<void> {
  const run = ctx.store.get().writers?.find((w) => w.id === listed.id);
  if (run?.phase !== "running" || ctx.finishing.has(run.id)) return;
  const place = writerPlace(ctx, run);
  if (quick && ctx.startedHere.has(place.name)) return;
  const overdue = quick ? null : writerOverdue(run, ctx.now());
  if (overdue !== null) return endWriter(ctx, run, overdue);
  const seen = status.get(place.name);
  if (seen === undefined || seen === "unknown") return endIfWriterMissed(ctx, run, { seen, quick });
  if (await dialogAnswered(ctx, place, seen)) return;
  await settleWriterEnd(ctx, run, { seen, quick });
}

/**
 * A new-ticket run whose status the listing lacks: its agent exited, and a run missed again is ended.
 * @param ctx the pool
 * @param run the run as the queue holds it
 * @param read the listing's reading of the run
 * @param read.seen its status, or undefined when the listing lacks it
 * @param read.quick whether a quick look read it
 */
function endIfWriterMissed(ctx: PoolContext, run: WriterRun, { seen, quick }: Readonly<{ seen: string | undefined; quick: boolean }>): void {
  const { name } = writerPlace(ctx, run);
  if ((quick ? missedByLook : missedAgain)(ctx, name)) endWriter(ctx, run, `its agent exited: ${seen === undefined ? "its herdr workspace is gone" : "herdr finds no agent in its workspace"}`);
}

/**
 * A run's start dialog, answered without holding the loop (A11-282): the misses and starts the status reads, and the dialog of a sitting run answered.
 * @param ctx the pool
 * @param place where the run's files live
 * @param seen the pane's status as it was read
 * @returns whether the run's watch ends here, its dialog answered
 */
async function dialogAnswered(ctx: PoolContext, place: RunPlace, seen: string): Promise<boolean> {
  ctx.misses.delete(place.name);
  if (["working", "idle", "done"].includes(seen)) ctx.startedHere.delete(place.name);
  return !["working", "idle", "done"].includes(seen) && await answerStartDialog(ctx, place);
}

/**
 * How a new-ticket run's watch ends once its start dialog is answered: a working run is observed as resumed, an idle or done run ends on its outcome file,
 * a grill run waits for the person, and a run that stopped with no outcome ends.
 * @param ctx the pool
 * @param run the run as the queue holds it
 * @param read the reading of the run's pane
 * @param read.seen its status
 * @param read.quick whether a quick look read it, which ends no run for a missing outcome
 */
async function settleWriterEnd(ctx: PoolContext, run: WriterRun, { seen, quick }: Readonly<{ seen: string; quick: boolean }>): Promise<void> {
  const place = writerPlace(ctx, run);
  if (seen === "working") {
    update(ctx, (queue) => writerResumed(observeWriter(queue, run.id), run.id, ctx.now()));
    return;
  }
  if (stoppedWorking(seen) && existsSync(join(place.dir, OUTCOME_FILE))) return finishWriterOutcome(ctx, run, place);
  if (run.mode === "grill" && stoppedWorking(seen)) update(ctx, (queue) => writerWaiting(queue, run.id, questionOnFile(place.dir), ctx.now()));
  if (!quick && stoppedWithoutOutcome(run, seen)) endWriter(ctx, run, "it stopped without writing an outcome");
}

/**
 * A new-ticket run's outcome file, read once: a check run is finished as a check run, and any other as a writer. Only while the run is not already finishing.
 * @param ctx the pool
 * @param run the run as the queue holds it
 * @param place where the run's files live
 */
function finishWriterOutcome(ctx: PoolContext, run: WriterRun, place: RunPlace): void {
  if (ctx.finishing.has(run.id)) return;
  const outcomePath = join(place.dir, OUTCOME_FILE);
  void (isCheckRun(run.mode) ? finishCheckRun(ctx, run, readFileSync(outcomePath, "utf8")) : finishWriter(ctx, run, place, readFileSync(outcomePath, "utf8")));
}

/**
 * Why a new-ticket run is over its time, or null while it may run on. A quick run has {@link WRITER_LIMIT_MS} from its start. A grill run waiting for
 * the person has {@link WRITER_ANSWER_WAIT_MS} from when it began to wait; a grill run working has {@link WRITER_GRILL_LIMIT_MS} from its start or its
 * last answer. PURE.
 * @param run the new-ticket run as the queue holds it
 * @param now the time now, in milliseconds
 */
function writerOverdue(run: WriterRun, now: number): string | null {
  if (isCheckRun(run.mode)) {
    const limit = run.mode === "verify" ? VERIFIER_LIMIT_MS : MIGRATION_LIMIT_MS;
    return now - (run.startedAt ?? now) > limit ? `it did not finish within ${limit / 60_000} minutes` : null;
  }
  if (run.mode === "quick") {
    return now - (run.startedAt ?? now) > WRITER_LIMIT_MS ? `it did not finish within ${WRITER_LIMIT_MS / 60_000} minutes` : null;
  }
  if (run.waiting !== undefined) {
    return now - run.waiting.since > WRITER_ANSWER_WAIT_MS ? `nobody answered its question for ${WRITER_ANSWER_WAIT_MS / HOUR_MS} hours` : null;
  }
  return now - (run.startedAt ?? now) > WRITER_GRILL_LIMIT_MS ? `it did not finish within ${WRITER_GRILL_LIMIT_MS / 60_000} minutes` : null;
}

/**
 * The question a grill run's agent asked, from the file the stop hook writes beside its outcome, or the fixed line when the file says none it can read
 * (A11-129). Cut to the length a needs-human reason is, so the card shows what the agent wrote and no more.
 * @param dir the run's folder, where the stop hook writes its question
 */
function questionOnFile(dir: string): string {
  try {
    const { question } = JSON.parse(readFileSync(join(dir, WAITING_FILE), "utf8")) as { question?: unknown };
    return typeof question === "string" && question.trim() !== "" ? question.trim().slice(0, QUESTION_CHARS) : WAITING_LINE;
  } catch {
    return WAITING_LINE;
  }
}

/**
 * Whether a quick run's agent has stopped with no outcome: it is done, or it went idle after it was seen working. A grill run never stops this way:
 * its agent ending its turn with no outcome is a question it waits on (A11-129).
 * @param run the new-ticket run as the queue holds it
 * @param seen the pane's status as it was read
 */
function stoppedWithoutOutcome(run: WriterRun, seen: string): boolean {
  if (run.mode === "grill") return false;
  return seen === "done" || (seen === "idle" && run.seenWorking === true);
}

/** The publish run's status, from the same listing as the ticket runs': it ends once its outcome file is there and its agent is idle or done. A `quick` look enforces no time limit. A publish run holds a slot, and no other can start while it is under way, so one that never ends must not hold them for ever.
 * @param ctx the pool
 * @param status the pass's or the quick look's reading
 * @param status.status each running run's status, by its label, from the listing
 * @param status.quick whether a quick look took the listing, which leaves a run not seen up alone and ends none for something missing
 */
async function watchPublish(ctx: PoolContext, { status, quick }: Listed): Promise<void> {
  const { now, store } = ctx;
  const publish = store.get().publish;
  if (publish?.phase !== "running") return;
  const place = publishPlace(ctx, publish);
  if (quick && ctx.startedHere.has(place.name)) return;
  if (!quick && now() - (publish.startedAt ?? now()) > PUBLISH_LIMIT_MS) return endPublish(ctx, publish, { failure: `it did not finish within ${PUBLISH_LIMIT_MS / 60_000} minutes` });
  const seen = status.get(place.name);
  if (seen === undefined || seen === "unknown") return endIfPublishMissed(ctx, publish, { seen, quick });
  if (await dialogAnswered(ctx, place, seen)) return;
  await settlePublishEnd(ctx, { publish, place, seen, quick });
}

/** The publish run's ending: the run as the queue holds it, where its files live, and its status. */
type PublishEnd = { publish: PublishRun; place: RunPlace; seen: string; quick: boolean };

/**
 * The publish run whose status the listing lacks: herdr finds no agent in its workspace, and a run missed again is ended.
 * @param ctx the pool
 * @param publish the publish run as the queue holds it
 * @param read the listing's reading of the run
 * @param read.seen its status, or undefined when the listing lacks it
 * @param read.quick whether a quick look read it
 */
function endIfPublishMissed(ctx: PoolContext, publish: PublishRun, { seen, quick }: Readonly<{ seen: string | undefined; quick: boolean }>): void {
  const { name } = publishPlace(ctx, publish);
  if ((quick ? missedByLook : missedAgain)(ctx, name)) endPublish(ctx, publish, { failure: seen === undefined ? "its herdr workspace is gone" : "herdr finds no agent in its workspace" });
}

/**
 * The publish run's ending once its dialogs are answered: its work is observed, and it ends on its outcome file, or as stopped with none. The dialog was
 * answered without holding the loop (A11-282): the publish run may have ended meanwhile.
 * @param ctx the pool
 * @param end the publish run, where its files live, and its status
 * @param end.publish the publish run as the queue holds it
 * @param end.place where the publish run's files live
 * @param end.seen the pane's status as it was read
 */
async function settlePublishEnd(ctx: PoolContext, end: PublishEnd): Promise<void> {
  const { publish, place, seen, quick } = end;
  if (ctx.store.get().publish?.phase !== "running") return;
  update(ctx, (queue) => observePublish(queue, seen));
  const outcomePath = join(place.dir, OUTCOME_FILE);
  const sawWorking = ctx.store.get().publish?.seenWorking === true;
  if (stoppedWorking(seen) && existsSync(outcomePath)) endPublish(ctx, publish, readPublishResult(ctx, readFileSync(outcomePath, "utf8"), place.dir));
  else if (!quick && publishStopped({ seen, sawWorking })) endPublish(ctx, publish, { failure: "it stopped without writing an outcome" });
}

/**
 * Whether the publish run has stopped with no outcome to read: it reads done, or it went idle after it was seen working. PURE.
 * @param seams the pane's status as it was read (`seen`), and whether the run was seen working (`sawWorking`)
 * @param seams.seen the pane's status as it was read
 * @param seams.sawWorking whether the publish run was seen working since it started
 * @returns whether the publish run stopped with no outcome
 */
function publishStopped(seams: { seen: string, sawWorking: boolean }): boolean {
  return seams.seen === "done" || (seams.seen === "idle" && seams.sawWorking);
}

/** One pass of the board has gone by for the runs held for their CI spend (A11-261). Written only when a hold changed.
 * @param ctx the pool
 */
function ageCiHolds(ctx: PoolContext): void {
  const before = ctx.store.get();
  const after = ageHolds(before);
  if (after !== before) ctx.store.set(after);
}

/** After every run's round was decided: a run that was handed a round has left `finished`, and a note does not change what the watch decided for the run. `ended` is the pull requests this watch read as merged or closed, which the read notes leave out (HEY-118).
 * @param ctx the pool
 * @param keys the ticket keys of the runs to flag
 */
function flagRecorded(ctx: PoolContext, keys: readonly string[], ended: ReadonlyMap<string, EndedPull>): void {
  for (const key of keys) {
    flagReadNote(ctx, { key, ended }, DECISION_NOTE);
    flagStaleBlock(ctx, key);
    flagMerge(ctx, key);
    flagReadNote(ctx, { key, ended }, DIALOG_NOTE);
  }
}

/**
 * What the watch does about a finished run's open pull requests once it has recorded what it read: a conflict that was resolved is forgotten, and the rerun of a cancelled gate is asked for, by the full watch alone, whose `scope` is null: a refused rerun is counted by watch. `ctx` is the pool, `entry` the run and `open` its open pull requests.
 * A run a person stopped, one the tracker settled and one that ended with nothing more to do are left alone, as the base merge leaves them (`mergesBase`).
 */
async function answerReadPulls({ ctx, scope }: ReadRunPass, entry: Entry, open: readonly { url: string; read: PullFeedback }[]): Promise<Entry | undefined> {
  clearResolvedConflict(ctx, entry, open);
  if (scope === null && mergesBase(entry) && !(await rerunCancelledGates(ctx, entry, open))) return undefined;
  return finishedNow(ctx, entry);
}

async function rerunCancelledGates(ctx: PoolContext, entry: Entry, open: readonly { url: string; read: PullFeedback }[]): Promise<boolean> {
  for (const pull of open) {
    if (finishedNow(ctx, entry) === undefined) return false;
    await rerunCancelledGate(ctx, entry, pull);
  }
  return true;
}

/**
 * Record what a watch read of a finished run's pull requests: the files they change, said where the list is cut short, and the heads (`recordHeads`). Returns the run as the queue holds it once the merge flows are read from the code host, or
 * undefined when it is no longer finished (a person's Respond, Retry or Remove landed meanwhile), as after the other reads of the watch.
 * The files are written only when one changed, so a watch that finds the same files does not rewrite the queue.
 * @param ctx the pool
 * @param entry the finished run
 * @param readable the pull requests read, with what each said
 */
async function recordRead(ctx: PoolContext, entry: Entry, readable: readonly { url: string; read: PullFeedback }[]): Promise<Entry | undefined> {
  const open = readable.filter(({ read }) => read.state === "open");
  sayPartialFiles(entry, open);
  const files = pullFilesOf(open);
  if (JSON.stringify(files) !== JSON.stringify(entry.pullFiles ?? {})) update(ctx, (queue) => recordPullFiles(queue, entry.ticket.key, files));
  await recordHeads(ctx, entry, readable);
  return finishedNow(ctx, entry);
}

/** Says which of the open pull requests change more files than were read.
 * @param entry the finished run
 * @param open the open pull requests, as read
 */
function sayPartialFiles(entry: Entry, open: readonly { url: string; read: PullFeedback }[]): void {
  const partial = open.filter(({ read }) => !read.filesComplete).map(({ url }) => url);
  if (partial.length > 0) log(`${entry.ticket.key}: ${partial.join(", ")} changes more than the 100 files read, so the files past those read are unknown and hold nothing`);
}

/**
 * The stale blocks of run `key` that the board starts a round for in this watch (A11-352, {@link blocksToAnswer}), read from the heads this watch has just recorded. A pull request the reviewer's own line in `asked` already names is answered
 * by that round, and one whose head a re-review is under way for is left to the reviewer, whose verdict may lift the block or open a stand-off. One the reviewer asks a decision over is left to the person. PURE apart from the read of the queue.
 * @param ctx the pool
 * @param key the ticket key of the run
 * @param asked the lines the reviewer asks with
 */
function blocksToAskNow(ctx: PoolContext, key: string, asked: readonly string[]): readonly StaleBlock[] {
  const current = ctx.store.get().entries.find((each) => each.ticket.key === key);
  if (current === undefined) return [];
  const rereviewing = ({ url, head }: StaleBlock): boolean => {
    const read = ctx.pullReads.get(url);
    return read?.head === head && (read.rereview === true || read.decision !== undefined);
  };
  return blocksToAnswer(current, ctx.now()).filter((block) => !asked.some((line) => line.includes(block.url)) && !rereviewing(block));
}

/** What one pass of the watch read that a feedback round is queued from. */
type RoundToQueue = Readonly<{
  lines: readonly string[]; blocks: readonly StaleBlock[]; reviewer: readonly string[]; checks: CheckAnswer; removals: QueueAnswer; readable: readonly { url: string; read: PullFeedback }[];
}>;

/**
 * Queue the round that answers `lines` for the finished run of `entry`, over the pool `ctx`, and record what it answers; false when the run moved on while the findings were read, so that no block is marked as asked with no round queued.
 * `blocks` are the stale ones the board asks about itself and `reviewer` the lines its reviewer asks with; `checks`, `removals` and `readable` are what the pass read.
 */
async function queueFeedbackRound(ctx: PoolContext, entry: Entry, { lines, blocks, reviewer, checks, removals, readable }: RoundToQueue): Promise<boolean> {
  const findings = await standingFindings(ctx, blockedByRound(entry, reviewer, blocks));
  if (finishedNow(ctx, entry) === undefined) {
    keepPassRecord(ctx, entry, { checks, removals });
    return false;
  }
  recordQueueAnswer(ctx, entry, removals.heads);
  if (blocks.length > 0) update(ctx, (queue) => recordBlockAsked(queue, entry.ticket.key, Object.fromEntries(blocks.map(({ url, head }) => [url, head]))));
  update(ctx, (queue) => feedbackRound(queue, entry.ticket.key, lines.join("\n"), ctx.now(), checks.heads, { ...conflictAware(ctx, checksRoundOptions(checks, lines), { readable, lines }), findings, stateOnly: isNobodysWord(entry, { reviewer, blocks, readable }) }));
  return true;
}

/**
 * Whether the round for `entry` answers only states a merge settles (HEY-305): no line of the `reviewer`, no stale block of `blocks`, and no open pull request of `readable` with review feedback newer than the run's end. PURE.
 */
const isNobodysWord = (entry: Entry, { reviewer, blocks, readable }: Pick<RoundToQueue, "reviewer" | "blocks" | "readable">): boolean => reviewer.length === 0 && blocks.length === 0
  && !readable.some(({ read }) => read.state === "open" && read.feedbackAt !== null && read.feedbackAt > (entry.finishedAt ?? 0));

/** The pull requests of `entry` whose block a round asks the worker to answer: those a line of the `reviewer` names, and those of the stale `blocks`. PURE. */
const blockedByRound = (entry: Entry, reviewer: readonly string[], blocks: readonly StaleBlock[]): string[] =>
  openPulls(entry).map(({ url }) => url).filter((url) => blocks.some((block) => block.url === url) || reviewer.some((line) => line.includes(`${url} at `)));

/** Whether the round's only feedback is the red checks that count toward no cap (A11-343): nothing else (a review, a conflict, a removal) asks for it. PURE.
 * @param checks the answer on the red checks of a pass
 * @param lines the lines of feedback the round answers
 */
const answersOnlyUncounted = (checks: CheckAnswer, lines: readonly string[]): boolean => checks.uncounted && lines.length === 1 && lines[0] === checks.feedback;

/** How a round for a pass whose only feedback is `checks`' red checks that count toward no cap is answered (A11-343): the round is the worker's and counts toward nothing. A round that answers only checks which count toward no cap is not one of the board's own rounds, so a run that has used them goes to the planner and not to a person.
 * @param checks the answer on the red checks of a pass
 * @param lines the lines of feedback the round answers
 */
const checksRoundOptions = (checks: CheckAnswer, lines: readonly string[]): RoundOptions => ({ uncounted: answersOnlyUncounted(checks, lines) });

/** `options` with the conflicts the round answers when they are all it answers, so it is not one of the board's own rounds (A11-374): the run has one line of feedback, the conflict lines of its pull requests. PURE apart from the read of the base merges.
 * @param ctx the pool
 * @param options the round's options, which this extends
 * @param given the pull requests read and the round's feedback lines
 * @param given.readable the pull requests read, with what each said
 * @param given.lines the lines of feedback the round answers
 */
function conflictAware(ctx: PoolContext, options: RoundOptions, { readable, lines }: { readable: readonly { url: string; read: PullFeedback }[]; lines: readonly string[] }): RoundOptions {
  const conflictOnly = lines.length === 1 ? conflictOnlyOf(ctx, readable, lines[0]) : undefined;
  return conflictOnly === undefined ? options : { ...options, conflictOnly };
}

/**
 * The conflicts a round answers when they are all it answers (A11-374), by pull request, with the commit each one's base was at when the board listed its files: `feedback` is the run's whole feedback in one line, and it names conflicts alone when it
 * is the conflict lines of `readable` and no review feedback beside them. Undefined when it is anything else, or no pull request conflicts. PURE apart from the read of the base merges.
 * @param ctx the pool
 * @param readable the pull requests read, with what each said
 * @param feedback the run's whole feedback, in one line
 */
function conflictOnlyOf(ctx: PoolContext, readable: readonly { url: string; read: PullFeedback }[], feedback: string): ConflictOn | undefined {
  if (feedback !== conflictLines(readable, ctx.baseMerges)) return undefined;
  const conflicting = readable.filter(({ read }) => read.state === "open" && read.conflicting);
  if (conflicting.length === 0) return undefined;
  return Object.fromEntries(conflicting.map(({ url }) => [url, { base: ctx.baseMerges.get(url)?.baseSha ?? null, files: ctx.baseMerges.get(url)?.files }]));
}

/** Route the stand-off the run holds now (A11-290), read afresh: the reviewer lines above may have just recorded it. Returns whether a round was queued.
 * @param ctx the pool
 * @param key the ticket key of the run
 */
function routeStandoff(ctx: PoolContext, key: string): boolean {
  const current = ctx.store.get().entries.find((each) => each.ticket.key === key);
  return current !== undefined && current.phase === "finished" && startStandoffRound(ctx, current);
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
    const current = finishedNow(ctx, entry);
    if (current === undefined) return undefined;
    (await mergeBaseInto(ctx, current, pull))?.settled.then(() => watchFeedback(ctx, scope ?? undefined)).catch((err: unknown) => log(`${entry.ticket.key}: ${pull.url} could not be answered once its conflict was listed: ${messageOf(err).split("\n")[0]}`));
  }
  return finishedNow(ctx, entry);
}

/** Whether this pass starts a round of the run's worker for something other than a conflict: new review feedback on a watched run, or any of `lines` (red checks, the merge queue's removals, a reviewer's request). PURE.
 * @param entry the finished run
 * @param readable the pull requests read, with what each said
 * @param lines the lines of feedback, null where there is none
 */
function startsAnotherRound(entry: Entry, readable: readonly { url: string; read: PullFeedback }[], lines: readonly (string | null)[]): boolean {
  const since = entry.finishedAt ?? 0;
  const newFeedback = isWatched(entry) && readable.some(({ read }) => read.state === "open" && read.feedbackAt !== null && read.feedbackAt > since);
  return newFeedback || lines.some((line) => line !== null);
}

/**
 * Record what the board did about a run's merge queue removals (`heads`, {@link QueueAnswer.heads}) before the round that answers them is queued. Written only when it changed, and only while the run is finished: a pass that finds the run
 * handed a round keeps what it made through {@link keepPassRecord} instead (HEY-194).
 * @param ctx the pool
 * @param entry the finished run
 * @param heads the heads the removals were answered at
 */
function recordQueueAnswer(ctx: PoolContext, entry: Entry, heads: QueueAnswer["heads"]): void {
  if (JSON.stringify(heads) !== JSON.stringify(entry.queueHeads ?? {})) update(ctx, (queue) => recordQueueHeads(queue, entry.ticket.key, heads));
}

/** The records of `after` that differ from the `before` the pass compared with, and that `held` (the record the queue holds now) has not moved on from since: a record the run's round set for the same URL stays. PURE. */
const madeThisPass = <T>(before: Readonly<Record<string, T>> | undefined, after: Readonly<Record<string, T>>, held: Readonly<Record<string, T>> | undefined): Record<string, T> => {
  const same = (one: T | undefined, other: T | undefined): boolean => JSON.stringify(one) === JSON.stringify(other);
  return Object.fromEntries(Object.entries(after).filter(([url, record]) => !same(record, before?.[url]) && same(held?.[url], before?.[url])));
};

/**
 * Keep what a pass already did on the code host for a run that is no longer finished (HEY-194): the reruns and the names of `checks`, and, when `removals` is given, the arm bot asks, holds and named removals of the merge queue, written into
 * the run as it is now, so the round it was handed carries them and the next watch does not make them again at the same head. Only what the pass made without a round ({@link CheckAnswer.withoutRound}, {@link QueueAnswer.withoutRound}) is
 * kept: a head the pass would have answered with a round stays unanswered, and a URL the run's round has recorded since keeps that record. `ctx` is the pool, `entry` the run as the pass read it, whose records are what the pass compared with, and `answers` what the pass answered.
 */
function keepPassRecord(ctx: PoolContext, entry: Entry, { checks, removals }: { checks: CheckAnswer; removals?: QueueAnswer }): void {
  const key = entry.ticket.key;
  const now = ctx.store.get().entries.find((each) => each.ticket.key === key);
  const madeChecks = madeThisPass(entry.checkHeads, checks.withoutRound, now?.checkHeads);
  if (Object.keys(madeChecks).length > 0) update(ctx, (queue) => keepCheckHeads(queue, key, madeChecks));
  if (removals === undefined) return;
  const madeQueue = madeThisPass(entry.queueHeads, removals.withoutRound, now?.queueHeads);
  if (Object.keys(madeQueue).length > 0) update(ctx, (queue) => keepQueueHeads(queue, key, madeQueue));
}

/**
 * Record the reruns and the names the pass over a run's red checks made when it queued no round ({@link CheckAnswer.withoutRound}), and the removals from the merge queue it named or held ({@link QueueAnswer.withoutRound}). A finished run is
 * written only when they changed: a pass that routes a stand-off records first, since that round queues the run (HEY-132). A run that moved on while the pass was waiting keeps them through {@link keepPassRecord} (HEY-194, HEY-252).
 * @param ctx the pool
 * @param entry the finished run
 * @param checks the answer on the red checks of the pass
 * @param removals the answer on the merge queue of the pass
 */
function recordWithoutRound(ctx: PoolContext, entry: Entry, checks: CheckAnswer, removals: QueueAnswer): void {
  if (finishedNow(ctx, entry) === undefined) {
    keepPassRecord(ctx, entry, { checks, removals });
    return;
  }
  if (JSON.stringify(checks.withoutRound) !== JSON.stringify(entry.checkHeads ?? {})) update(ctx, (queue) => recordCheckHeads(queue, entry.ticket.key, checks.withoutRound));
  recordQueueAnswer(ctx, entry, removals.withoutRound);
}

/** The `pulls` no person holds by the record of `ctx`. A held one is not merging on purpose, so it is given no mark of being stuck, and no base is merged into it: that would be a new commit, whose review would lift the hold (HEY-305). */
const unheld = <Pull extends { url: string }>(ctx: PoolContext, pulls: readonly Pull[]): readonly Pull[] => pulls.filter(({ url }) => !isPersonHeld(ctx.settings.stateDir, url));

/**
 * Record the head each pull request the watch read is at, and whether it is approved there (`pullHeads`, A11-153) with what the read said of its readiness to merge (A11-179): written only when it
 * changes, as the files are. A pull request that merged or closed since the board last asked the tracker keeps its record, so the run does not read "not read yet" for the minutes before the tracker says so.
 * A pull request the run has no outcome head for takes this head as its outcome head: the end of the run could not read it, or the run was stored before heads were recorded, and the first watch is the nearest
 * read to the end.
 * @param ctx the pool
 * @param entry the finished run
 * @param readable the pull requests read, with what each said
 */
async function recordHeads(ctx: PoolContext, entry: Entry, readable: readonly { url: string; read: PullFeedback }[]): Promise<void> {
  const key = entry.ticket.key;
  followUpdatesFromMain(ctx, entry, readable);
  const reads = Object.fromEntries(unheld(ctx, readable).map(({ url, read }) => [url, read]));
  const marked = await markedHeads(rememberedHeadsOf(ctx, readable), reads, entry.pullHeads, ctx.now(), (repository) => mergeFlowOf(ctx, repository));
  const heads = stampedBlocks(withMergeableForBlocked(marked, entry), entry.pullHeads, ctx.now());
  if (JSON.stringify(heads) !== JSON.stringify(entry.pullHeads ?? {})) update(ctx, (queue) => recordPullHeads(queue, key, heads, ctx.now()));
  const open = readable.filter(({ read }) => read.state === "open");
  const unrecorded = Object.fromEntries(Object.entries(headCommitsOf(open)).filter(([url]) => entry.outcomeHeads?.[url] === undefined));
  if (Object.keys(unrecorded).length > 0) update(ctx, (queue) => recordOutcomeHeads(queue, key, unrecorded));
}

/** {@link pullHeadsOf} of `readable`, with what the reviewers of the pool `ctx` remember of each head: a carried approval, and a verdict refused over an earlier commit's block (HEY-250). */
function rememberedHeadsOf(ctx: PoolContext, readable: readonly { url: string; read: PullFeedback }[]): ReturnType<typeof pullHeadsOf> {
  const { carried, looks } = ctx.reviewerMemory;
  return pullHeadsOf(readable, (url, head) => carried.has(`${url}@${head}`), (url, head) => looks.get(`${url}@${head}`)?.refusedOver !== undefined);
}

/** How long what the board read of a repository's merge flow is believed (A11-291): the flow changes by a pull request and a setting, both slow, and the card needs the reason once a pull request has sat for a quarter of an hour. */
const MERGE_FLOW_TTL_MS = 10 * 60_000;

/** Whether `repository` can merge a pull request by itself, as the code host last said within {@link MERGE_FLOW_TTL_MS}, read now when it did not (A11-291). Undefined for a host that cannot be asked, and null for a repository it could not read: neither is "no flow".
 * A read that fails keeps what was last known, so a reason that depends on it does not flip and rewrite the queue with the host's weather. A host that throws is no reading either (the contract says it does not).
 * @param ctx the pool
 * @param repository the repository whose merge flow is read
 */
export async function mergeFlowOf(ctx: PoolContext, repository: string): Promise<MergeFlow | null | undefined> {
  const { codeHost, mergeFlows, now } = ctx;
  if (codeHost.readMergeFlow === undefined) return undefined;
  const known = mergeFlows.get(repository);
  if (known !== undefined && now() - known.at < MERGE_FLOW_TTL_MS) return known.flow;
  const flow = (await readFlowOrNull(codeHost, repository)) ?? known?.flow ?? null;
  mergeFlows.set(repository, { at: now(), flow });
  return flow;
}

/** What the code host says of a repository's merge flow, or null when it could not say or threw.
 * @param codeHost the code host to ask
 * @param repository the repository whose merge flow is read
 */
async function readFlowOrNull(codeHost: PoolContext["codeHost"], repository: string): Promise<MergeFlow | null> {
  try {
    return (await codeHost.readMergeFlow?.(repository)) ?? null;
  } catch {
    return null;
  }
}

/**
 * The heads as the watch records them (A11-258): `mergeable` is kept only for a run that ended `needs-human` on a requested change (`outcomeBlocks`), the one run that reads it. GitHub recomputes it for every open pull request
 * whenever its base moves, so recording it for the rest would rewrite the queue for a field nothing reads. PURE.
 * @param heads the heads as the watch records them
 * @param entry the finished run
 */
function withMergeableForBlocked(heads: Readonly<Record<string, PullHead>>, entry: Entry): Readonly<Record<string, PullHead>> {
  if (entry.outcomeBlocks !== undefined) return heads;
  return Object.fromEntries(Object.entries(heads).map(([url, { mergeable: _unread, ...rest }]) => [url, rest]));
}

/** Whether an open pull request is read at a head other than `head`. PURE.
 * @param head the head it is compared with
 * @param read what the watch read of the pull request
 */
const movedFrom = (head: string, read: PullFeedback): boolean => read.state === "open" && read.head !== null && read.head !== head;

/**
 * The board brought a pull request up to date with main (A11-215, the `updated` check record; A11-286, its merge of the base into a conflicting or behind one), and the watch now reads it at the head that push made: the run's outcome head moves with it, as it does for atomaut's own merge of a blocker's
 * branch (A11-153), because that push is no person's answer to a run that ended `needs-human`. An outcome head at another commit was moved by someone else, and stays.
 * @param ctx the pool
 * @param entry the finished run
 * @param readable the pull requests read, with what each said
 */
function followUpdatesFromMain(ctx: PoolContext, entry: Entry, readable: readonly { url: string; read: PullFeedback }[]): void {
  for (const { url, read } of readable) {
    const from = headUpdatedFromMain(ctx, entry, url);
    if (from === undefined || !movedFrom(from, read) || entry.outcomeHeads?.[url] !== from) continue;
    const to = read.head!;
    update(ctx, (queue) => moveOutcomeHeads(queue, entry.ticket.key, from, to));
  }
}

/** The head the board merged the base into a pull request from: the one the `updated` check record names (A11-215), or the one the board's merge of the base recorded (`merging` or `behind`, A11-286, kept in memory). Undefined when it did neither. Either record may be the earlier one, so the head the run's outcome still holds is the one the next push moves it from.
 * @param ctx the pool
 * @param entry the finished run
 * @param url the pull request's URL
 */
function headUpdatedFromMain(ctx: PoolContext, entry: Entry, url: string): string | undefined {
  const updated = entry.checkHeads?.[url];
  const merged = ctx.baseMerges.get(url);
  const heads = [updated?.step === "updated" ? updated.head : undefined, merged?.step === "merging" || merged?.step === "behind" ? merged.head : undefined];
  return heads.find((head) => head !== undefined && head === entry.outcomeHeads?.[url]) ?? heads.find((head) => head !== undefined);
}

/**
 * Clear the stale-block note (A11-213), the merge note (A11-291), the reviewer-dialog note (A11-221) and the decision note (HEY-82) of a finished run that has no pull request left open, or whose ticket the tracker settled: the watch below reads only runs with an open pull request, so a pull
 * request merged or closed since the note was set would leave it on the card. The status is already Completed or Cancelled; this keeps the card from quoting a block that is gone.
 * @param ctx the pool
 */
function clearOverStaleBlocks(ctx: PoolContext): void {
  for (const entry of ctx.store.get().entries) {
    const over = entry.phase === "finished" && (openPulls(entry).length === 0 || SETTLED.has(entry.trackerState ?? ""));
    if (over && isStaleBlockNote(entry.handedBack)) update(ctx, (queue) => recordStaleBlock(queue, entry.ticket.key, null, ctx.now()));
    if (over && entry.mergeNote !== undefined) update(ctx, (queue) => recordMergeNote(queue, entry.ticket.key, null, ctx.now()));
    if (over && isReviewerDialogNote(entry.handedBack)) update(ctx, (queue) => recordReviewerDialog(queue, entry.ticket.key, null, ctx.now()));
    if (over && isDecisionVerdictNote(entry.handedBack)) update(ctx, (queue) => recordDecisionVerdict(queue, { key: entry.ticket.key, note: null, now: ctx.now() }));
  }
}

/**
 * Flag a finished run whose pull request has sat changes requested for more than the stale-block limit minutes with no new push and no run (A11-213): the note becomes its `handedBack`, so the board reads Needs you, and
 * it goes again once a push, an approval or a round ends the block. Written only when it changes, as the heads are. A run's heads are those the watch has just recorded.
 * @param ctx the pool
 * @param key the ticket key of the run
 */
function flagStaleBlock(ctx: PoolContext, key: string): void {
  flagHandedBack(ctx, key, (queue, entry, at) => recordStaleBlock(queue, key, staleBlockNote(entry, at), at));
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
  const next = recordMergeNote(store.get(), key, mergeNote(entry, now()), now());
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
const DIALOG_NOTE: ReadNote = { noteOf: reviewerDialogNote, record: (queue, { key, note, now }) => recordReviewerDialog(queue, key, note, now) };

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

/**
 * Clear the conflict a stacked run records with its blocker's branch (A11-116, A11-150) once the branch no longer conflicts with its base: every open pull
 * request of the run in the stacked repository reads mergeable. A person's own merge, or a worker's round that has since ended, resolves it without atomaut's
 * merge ever being made, and the board would say "Resolving a conflict" for ever. A pull request GitHub is still computing (`UNKNOWN`) is not mergeable yet. The
 * record keeps the run branched from the head that conflicted, as a merge by a worker does (`afterConflictCleared`), so that head is not merged again.
 * @param ctx the pool
 * @param entry the finished run
 * @param open the run's open pull requests
 */
function clearResolvedConflict(ctx: PoolContext, entry: Entry, open: readonly { url: string; read: PullFeedback }[]): void {
  const record = entry.stackBase;
  if (record?.conflict === undefined) return;
  const stacked = openPulls(entry).filter((pr) => pr.repo === record.repo);
  const mergeable = stacked.length > 0 && stacked.every(({ url }) => open.find((pull) => pull.url === url)?.read.mergeable === true);
  if (mergeable) update(ctx, (queue) => recordStackBase(queue, entry.ticket.key, afterConflictCleared(stackBaseIn(queue, entry.ticket.key, record))));
}

/**
 * Resume a run the board does not watch, one `watchFeedback` found a conflict or red checks on (A11-89, A11-154): only those wake it. A conflict needs a round left, and queues
 * nothing at the cap; red checks at the cap hand the run to a person, whatever it ended on, and close nothing. Its workspace is closed first, because a second workspace would take
 * the same herdr name (`queue.ts` `retry`). Refused, the run stays parked and the next watch asks again. Returns whether a round was queued. A round that answers only a conflict answers no review, so it is not one of the board's own rounds. The run is read again once its workspace is closed, since it may have been dismissed or retried meanwhile, and then no round starts.
 * @param ctx the pool
 * @param entry the finished run
 * @param readable the pull requests read, with what each said
 * @param checks the answer on the red checks of the pass
 * @param removals the answer on the merge queue of the pass
 */
async function resumeUnwatched(ctx: PoolContext, entry: Entry, readable: readonly { url: string; read: PullFeedback }[], checks: CheckAnswer, removals: QueueAnswer): Promise<boolean> {
  const { now } = ctx;
  const key = entry.ticket.key;
  const red = [checks.feedback, removals.feedback].filter((line): line is string => line !== null);
  const lines = [conflictLines(readable, ctx.baseMerges), removals.conflict, ...red].filter((line): line is string => line !== null);
  const feedback = lines.join("\n");
  if (lines.length === 0) {
    recordWithoutRound(ctx, entry, checks, removals);
    return false;
  }
  const conflictOnly = red.length === 0 && removals.conflict === null ? conflictOnlyOf(ctx, readable, feedback) : undefined;
  if (!(conflictOnly === undefined ? roundsLeft(entry) : conflictRoundLeft(entry, conflictOnly))) {
    if (red.length > 0) {
      recordQueueAnswer(ctx, entry, removals.heads);
      update(ctx, (queue) => checkRound(queue, key, feedback, now(), checks.heads));
    } else recordWithoutRound(ctx, entry, checks, removals);
    return false;
  }
  try {
    await close(ctx, key);
    if (finishedNow(ctx, entry) === undefined) {
      keepPassRecord(ctx, entry, { checks, removals });
      return false;
    }
  } catch (err) {
    log(`${key}: its workspace could not be closed, so the ${red.length === 0 ? "conflict" : "red checks"} round was not started (${err instanceof Error ? err.message : String(err)})`);
    recordWithoutRound(ctx, entry, checks, removals);
    return false;
  }
  recordQueueAnswer(ctx, entry, removals.heads);
  update(ctx, (queue) => checkRound(queue, key, feedback, now(), checks.heads, { ...checksRoundOptions(checks, lines), ...(conflictOnly === undefined ? {} : { conflictOnly }) }));
  return true;
}

/**
 * Start the round that merges a stacked branch's conflicting base in, for a finished run the sweep found conflicting with its blocker's moved branch (A11-150).
 * A run the board watches takes it as {@link feedbackRound} does, so at the round cap (reached only by a conflict at a base that did not move, A11-374) the run goes to the cap round's deciding agent with the conflict named (A11-495). Any other run the board
 * resumes on a conflict takes it as {@link conflictRound} does, which queues nothing at the cap. `on` is what each pull request conflicts with.
 * @param ctx the pool
 * @param key the ticket key of the run
 * @param feedback the conflict lines the round answers
 * @param on what each pull request conflicts with, by its URL
 */
export function startStackConflictRound(ctx: PoolContext, key: string, feedback: string, on: ConflictOn): void {
  const { now } = ctx;
  const entry = ctx.store.get().entries.find((e) => e.ticket.key === key);
  if (entry === undefined) return;
  update(ctx, (queue) => (isWatched(entry) ? feedbackRound(queue, key, feedback, now(), undefined, { conflictOnly: on, stateOnly: true }) : conflictRound(queue, key, feedback, now(), on)));
}
