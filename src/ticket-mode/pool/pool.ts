// @ts-check
/**
 * Each run's workspace is in ticket mode's own herdr session, never the organisation's.
 * `idle` alone proves nothing: an agent reads `idle` before its first prompt, and a `done` agent turns `idle` once someone looks at its pane.
 * A worker whose own background work still runs writes `working`, not `needs-human`, since nothing is asked of the person.
 * A parked run that writes an outcome has ended again, since a worker can write one between two looks without the pool seeing it `working`.
 * Only the board completes a ticket: a worker writes `done` with its evidence, and the board moves the ticket.
 * Dismiss never touches the ticket, its branch or its pull requests.
 * Apart from a conflict, nothing wakes a parked run.
 * A worker's proposed edit to a ticket is written only when a person applies it, and only while the ticket still holds the text it was proposed against.
 * Two runs that touch one file would conflict, so a queued run that shares a path with a held one waits.
 * Only a publish run may run the publisher plugin's skill and the connectors `tickets.publish.connectors` names.
 */
import { attemptAsync } from "../../lib/attempt.ts";
import { endingWith } from "../../lib/running-work.ts";
import { hintedReadsOf } from "../change-hints/pool-reads.ts";
import { claudeLoginSettled } from "../claude-account/claude-login-hold.ts";
import { tellDecision } from "../decision-telling/tell-decision.ts";
import { followingOf } from "../followed-pulls/following.ts";
import { lookAtFollowed } from "../followed-pulls/look.ts";
import { refreshLine } from "../github-line/live.ts";
import { lookForReviews } from "../held-pulls/review-look.ts";
import { heldForFit, isWaitingOnFleetJob, phaseOfRun, tellRun } from "../host-pressure/pool-fit.ts";
import { noteCommandStopped } from "../host-pressure/pressure-watch/pool-stopped.ts";
import type { CommandStoppedBody } from "../host-pressure/pressure-watch/pool-stopped.types.ts";
import { readPersonHold } from "../merge-holds/person-read.ts";
import { readWatchedHeads } from "../merge-holds/round-reads.ts";
import { typeIntoPane } from "../pane-screen/pool-pane-input.ts";
import type { PaneInput } from "../pane-screen/pool-pane-input.types.ts";
import { readPaneTail } from "../pane-screen/pool-pane-read.ts";
import { watchKeptPulls } from "../pool-base-merge/pool-base-merge.ts";
import { cloneMissing } from "../pool-prepare/pool-org-repos.ts";
import { reviewByHand } from "../pool-reviewers/pool-review-by-hand.ts";
import { claimWarningOf, pullReviewsOf } from "../pool-reviewers/pool-reviewers/board-lines.ts";
import { startGreenReviewers } from "../pool-reviewers/pool-reviewers/green-head-pass.ts";
import { reviewNewHeads } from "../pool-reviewers/pool-reviewers/new-head-sweep.ts";
import { releaseReviewers } from "../pool-reviewers/pool-reviewers/release.ts";
import { close } from "../pool-settle/run-end.ts";
import { rereadBlockers } from "../pool-start/link-reread.ts";
import { noteStopping, poolFigures } from "../pool-start/pool-figures.ts";
import { readoptRuns } from "../pool-start/pool-readopt.ts";
import { keepRunsCapped } from "../pool-start/pool-readopt/run-caps.ts";
import { ensureSession, talkTo } from "../pool-start/pool-start.ts";
import { startReadsSettled } from "../pool-start/pool-start-reads.ts";
import { refreshAfterMergedEnd, serialRefresh } from "../pool-tracker/merged-end-refresh.ts";
import { rebaseStacked, refreshTracker } from "../pool-tracker/pool-tracker.ts";
import { retargetStacked } from "../pool-tracker/pool-tracker/retarget-stacked.ts";
import { watchFeedback } from "../pool-watch/feedback-watch.ts";
import { runPass } from "../pool-watch/pass-loop.ts";
import { quickWatch } from "../pool-watch/quick-look.ts";
import { transcriptActivity } from "../pool-watch/run-activity.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { LinkWrite } from "../queue/waits/queue-start-reads.types.ts";
import { noteDiskSearch } from "../retro-figures/record.ts";
import { recoverStalledReviewers } from "../reviewer-stall/sweep.ts";
import { hostAlertsSettled } from "../run-environment/host-alerts.ts";
import { tellStalledCommand } from "../stalled-commands/pool-tell.ts";
import type { StalledNotice } from "../stalled-commands/watch.types.ts";
import type { DismissHow } from "./index.types.ts";
import type { PassDone, ReviewHow } from "./pool.types.ts";
import { applyEdit, discardEdit, dismiss, holdStart, remove, respond, retryRun, stop, stopWriterRun } from "./pool-actions.ts";
import { answer } from "./pool-answer.ts";
import type { Answer } from "./pool-answer.types.ts";
import { closesSettledWithin } from "./pool-close.ts";
import { newPoolContext } from "./pool-context.ts";
import type { PoolContext, QueueStore } from "./pool-context.types.ts";
import type { PoolDependencies } from "./pool-seams.types.ts";
import { log, messageOf } from "./pool-state.ts";
import { contextWorkNames, contextWorkSettled, underWay } from "./work-under-way.ts";
export { MAX_REPOST_ATTEMPTS } from "../pool-reviewers/unposted-verdicts/verdict-lines.ts";
export { conflictLines, doneComment, feedbackSince, parseOutcome, publishResult } from "../pool-settle/pool-outcome.ts";
export { isStartDialog } from "../pool-start/pool-start.ts";
export { readEdit } from "../ticket-source/outcome/proposed-edit.ts";
export { ticketDirectory, ticketFolder } from "../ticket-source/ticket-paths.ts";
export { AnswerNotDeliveredError } from "./pool-answer.ts";
export type { Answered } from "./pool-answer.types.ts";
export type { QueueStore } from "./pool-context.types.ts";
export { herdrName, herdrServerCommand } from "./pool-herdr.ts";
export type { Herdr, HerdrAsync } from "./pool-herdr.types.ts";
export { batchDirectory, batchFolder, publishDirectory, publishFolder, worktreesIn } from "./pool-paths.ts";
export { findFolderSession, findTranscript } from "./pool-transcripts.ts";


/**
 * The worker pool: starts queued tickets while there is room, watches each worker in herdr, and records how each run ended.
 * The workers run in herdr's own service, so stopping or restarting this instance stops only the instance.
 * The only keys the pool sends a pane answer a start dialog on a run it started itself, a safety prompt, or the one resume prompt; a pane it adopted is never one it is starting.
 * A reviewer is recorded as started before it is started, so a restart in between never starts it twice.
 * A talk session is never declined for a safety prompt, since a person is at its terminal.
 * A run that concluded is closed at once, since nobody will answer its agent.
 * A reviewer's checkout stays until its pull request has merged or closed, since a head that moves re-points it.
 * The `wake.run` hook is deferred one turn: the work that asks has its own bookkeeping to finish first.
 * `readPane` reads the run's terminal only.
 * `transcriptAt` reads only the times of the run's transcript files.
 * @param store the queue the pool reads and writes
 * @param dependencies the host's seams: herdr, the code host, the source and the hook
 */
export function createPool(store: QueueStore, dependencies: PoolDependencies) {
  const context = newBoard(store, dependencies);
  return {
    ...runStopActions(context),
    ...runPaneActions(context),
    ...reviewActions(context),
    ...watchActions(context),
    ...trackerActions(context),
    ...hostSignals(context),
    ...runStatusReads(context),
  };
}

function newBoard(store: QueueStore, dependencies: PoolDependencies): PoolContext {
  const context = newPoolContext(store, dependencies);
  context.wake.run = () => queueMicrotask(() => wakePass(context));
  const refresh = serialRefresh(() => underWay(context, "the tracker refresh", refreshTracker(context)), () => context.now());
  context.trackerRefresh.run = refresh.timed;
  context.mergedEnd.run = (key, urls) => refreshAfterMergedEnd(context, key, { urls, refresh: refresh.owed });
  context.looks.fit({ pass: context.tickState, look: () => quickWatch(context), runPass: () => wakePass(context), log });
  return context;
}

function runStopActions(context: PoolContext) {
  return {
    stop: (key: string) => stop(context, key),
    close: (key: string) => close(context, key),
    dismiss: (key: string, how?: DismissHow) => dismiss(context, key, how),
    talk: (key: string) => talkTo(context, key),
    respond: (key: string) => respond(context, key),
    retry: (key: string) => retryRun(context, key),
    remove: (key: string) => remove(context, key),
    holdStart: (key: string) => holdStart(context, key),
  };
}

function runPaneActions(context: PoolContext) {
  return {
    answer: (key: string, given: Answer) => answer(context, key, given),
    readPane: (key: string, lines: number) => readPaneTail(context, key, lines),
    transcriptAt: (entry: Entry) => transcriptActivity(context, entry),
    typeIntoPane: (key: string, input: PaneInput) => typeIntoPane(context, key, input),
    tellDecision: (key: string) => tellDecision(context, key),
    applyEdit: (key: string) => applyEdit(context, key),
    discardEdit: (key: string) => discardEdit(context, key),
    stopWriterRun: (id: string) => stopWriterRun(context, id),
  };
}

function reviewActions(context: PoolContext) {
  return {
    review: (url: string, how: ReviewHow) => reviewByHand(context, url, how),
    following: followingOf(context),
    personHold: (url: string) => readPersonHold(context, url),
    releaseReviewers: () => releaseReviewers(context),
    reviewNewHeads: () => reviewNewHeads(context),
    startGreenReviewers: () => startGreenThenFollowed(context),
    pullReviews: () => pullReviewsOf(context),
    claimWarning: () => claimWarningOf(context), reviewerState: () => context.reviewerState,
  };
}

function watchActions(context: PoolContext) {
  return {
    tick: () => runPass(context),
    watchFeedback: () => restackThenWatch(context),
    lookForReviews: () => lookForReviews(context, (repository) => watchFeedback(context, repository)),
    keptWatchDone: () => context.keptSweep.settled(),
    reconcile: async () => { await refreshLine(context); return readoptRuns(context); },
    keepRunsCapped: () => keepRunsCapped(context),
    recoverStalledReviewers: () => recoverStalledReviewers(context),
  };
}

function trackerActions(context: PoolContext) {
  return {
    refreshTracker: () => context.trackerRefresh.run(),
    retargetStacked: () => retargetStacked(context),
    rebaseStacked: () => rebaseStacked(context),
    cloneMissing: () => cloneMissing(context),
    hintedReads: () => hintedReadsOf(context),
    rereadBlockers: (write: LinkWrite) => rereadBlockers(context, write),
  };
}

function hostSignals(context: PoolContext) {
  return {
    ensureSession: () => ensureSessionAndListen(context),
    hostAlerts: () => context.hostAlerts.alerts,
    hostAlertsSettled: () => hostAlertsSettled(context),
    claudeLoginSettled: () => claudeLoginSettled(context),
    ...workReads(context),
    held: () => context.gate.held(),
    holdsForPressure: () => context.deps.hostView?.().state?.state === "pressure",
    heldForFit: () => heldForFit(context),
  };
}

function workReads(context: PoolContext) {
  return {
    startReadsSettled: () => startReadsSettled(context),
    workSettled: () => contextWorkSettled(context),
    workNames: () => contextWorkNames(context),
  };
}

function runStatusReads(context: PoolContext) {
  return {
    reviewerRunKeys: () => context.fit.reviewerKeys,
    phaseOfRun: (unit: string) => phaseOfRun(context, unit),
    waitsOnFleetJob: (unit: string) => isWaitingOnFleetJob(context, unit),
    ...runTells(context),
    figures: () => poolFigures(context),
    endStarts: () => stopStartWatch(context),
    settleCloses: (limitMs: number) => closesSettledWithin(context, limitMs),
  };
}

function runTells(context: PoolContext) {
  return {
    tellRun: (unit: string, text: string) => tellRun(context, unit, text),
    tellStalledCommand: (unit: string, notice: StalledNotice) => tellStalledCommand(context, unit, notice),
    noteCommandStopped: (unit: string, body: CommandStoppedBody) => noteCommandStopped(context, unit, body),
    noteDiskSearch: (unit: string) => noteDiskSearch(context, unit),
  };
}

/**
 * The board's look for green heads, then its read of the pull requests an ask holds or a round watches, and its look at the pull requests a person handed it, which reads what the first has just read. The second is made when the first throws too.
 * @param context the board
 */
async function startGreenThenFollowed(context: PoolContext): Promise<void> {
  try {
    await startGreenReviewers(context);
    await readWatchedHeads(context);
  } finally {
    await lookAtFollowed(context);
  }
}

function stopStartWatch(context: PoolContext): void {
  context.looks.stop();
  noteStopping(context);
}

/** The session's server answers ({@link ensureSession}), and from then its events are heard (HEY-281). `context` is the pool. */
async function ensureSessionAndListen(context: PoolContext): Promise<void> {
  await ensureSession(context);
  context.looks.listen(() => context.wake.run());
}

/**
 * A pass asked for now, beside the caller: the run that just became queued is decided on at once. It is held with the reads, so {@link startReadsSettled} waits for it too. A pass that is under way is asked to run once
 * more after it, as any tick asked for during one is. Never rejects.
 * @param context the board
 */
function wakePass(context: PoolContext): void {
  const { pending } = context.startReads;
  const pass: Promise<void> = endedPass(context, () => pending.delete(pass));
  pending.add(pass);
}

/**
 * One pass asked for after a run was queued: a failure is logged, and `done` runs when it ends.
 * @param context the board
 * @param done what runs once the pass has ended
 */
async function endedPass(context: PoolContext, done: PassDone): Promise<void> {
  const attempt = await attemptAsync(() => runPass(context));
  if (!attempt.ok) log(`the pass after a run was queued failed: ${messageOf(attempt.error).split("\n", 1)[0]}`);
  done();
}

/**
 * The watch of a finished run's pull requests, after the restack of the stacked ones, and then of the pull requests of every other run ({@link watchKeptPulls}): the first is done when this returns, and the second runs on
 * (`keptSweep.settled()` settles once the pull requests it found conflicting have had their files listed and the conflict round that is due is queued and started). The member above one that merged conflicts with `main` the moment GitHub recomputes it, and the watch
 * would start a plain conflict round that names neither the stack nor the merged member, a round the restack then leaves alone. So the restack goes first: a restack that conflicts starts its own round,
 * which takes the run out of `finished`, and the watch leaves it alone. The restack is idempotent per merged member (its pull requests are read again, and nothing is restacked or asked twice), so it still runs on its own timer too. A restack that throws is said, and the watch runs.
 * A conflict is a state, not an event, so a pull request that conflicts is feedback on every watch until a round clears it.
 * A run is not ready because its round ended: it is ready once its pull requests are approved at their head and green there.
 * The watch left running is tracked through `endingWith`: {@link underWay} hears its end, and a failure nobody awaits must still be reported as unhandled.
 * @param context the board
 */
async function restackThenWatch(context: PoolContext): Promise<void> {
  const restacked = await attemptAsync(() => retargetStacked(context));
  if (!restacked.ok) log(`the stacked pull requests could not be restacked before the feedback watch: ${(Error.isError(restacked.error) ? restacked.error.message : String(restacked.error)).split("\n", 1)[0]}`);
  await watchFeedback(context);
  const watching = underWay(context, "the watch of the kept pull requests", tickIfKeptQueued(context));
  context.keptSweep.track(endingWith(watching, () => {}));
}

/**
 * Asks for a pass when the kept pull requests' watch queued a round.
 * @param context the board
 */
async function tickIfKeptQueued(context: PoolContext): Promise<void> {
  if (await watchKeptPulls(context)) void runPass(context);
}

export type Pool = ReturnType<typeof createPool>;
