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
import { ensureSession, talkTo } from "../pool-start/pool-start.ts";
import { applyEdit, discardEdit, dismiss, remove, respond, retryRun, stop, stopWriterRun } from "./pool-actions.ts";
import { cloneMissing } from "../pool-prepare/pool-org-repos.ts";
import { closesSettledWithin } from "./pool-close.ts";
import { answer, type Answer } from "./pool-answer.ts";
import { readPaneTail } from "../pane-screen/pool-pane-read.ts";
import { type PaneInput, typeIntoPane } from "../pane-screen/pool-pane-input.ts";
import { close } from "../pool-settle/pool-settle.ts";
import { followingOf } from "../followed-pulls/following.ts";
import { lookAtFollowed } from "../followed-pulls/look.ts";
import { reviewByHand } from "../pool-reviewers/pool-review-by-hand.ts";
import { tick, quickWatch, watchFeedback } from "../pool-watch/pool-watch.ts";
import { watchKeptPulls } from "../pool-base-merge/pool-base-merge.ts";
import { keepRunsCapped, reconcile } from "../pool-start/pool-readopt.ts";
import { rebaseStacked, refreshTracker, retargetStacked } from "../pool-tracker/pool-tracker.ts";
import { hostAlertsSettled } from "../run-environment/host-alerts.ts";
import { claudeLoginSettled } from "../claude-account/claude-login-hold.ts";
import { noteStopping, poolFigures } from "../pool-start/pool-figures.ts";
import { startReadsSettled } from "../pool-start/pool-start-reads.ts";
import { heldForFit, phaseOfRun, tellRun, waitsOnFleetJob } from "../host-pressure/pool-fit.ts";
import { type CommandStoppedBody, noteCommandStopped } from "../host-pressure/pool-stopped.ts";
import { tellStalledCommand } from "../stalled-commands/pool-tell.ts";
import type { StalledNotice } from "../stalled-commands/watch.ts";
import { claimWarningOf, pullReviewsOf, releaseReviewers, reviewNewHeads, startGreenReviewers } from "../pool-reviewers/pool-reviewers.ts";
import { recoverStalledReviewers } from "../reviewer-stall/sweep.ts";
import { hintedReadsOf } from "../change-hints/pool-reads.ts";
import { newPoolContext, type PoolContext, type PoolDeps, type QueueStore } from "./pool-context.ts";
import { log, messageOf } from "./pool-state.ts";
import { attemptAsync } from "../../lib/attempt.ts";

export { MAX_REPOST_ATTEMPTS } from "../pool-reviewers/pool-reviewers.ts";
export { AnswerNotDelivered, type Answered } from "./pool-answer.ts";
export { herdrName, herdrServerCommand, type Herdr, type HerdrAsync } from "./pool-herdr.ts";
export { batchDir, batchFolder, publishDir, publishFolder, worktreesIn } from "./pool-paths.ts";
export { isStartDialog } from "../pool-start/pool-start.ts";
export { findFolderSession, findTranscript } from "./pool-transcripts.ts";
export { conflictLines, doneComment, feedbackSince, parseOutcome, publishResult } from "../pool-settle/pool-outcome.ts";
export { readEdit } from "../ticket-source/outcome.ts";
export { startsReviewers, type PoolDeps, type QueueStore } from "./pool-context.ts";
export { ticketDir, ticketFolder } from "../ticket-source/ticket-paths.ts";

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
 * @param store the queue the pool reads and writes
 * @param deps the host's seams: herdr, the code host, the source and the hook
 */
export function createPool(store: QueueStore, deps: PoolDeps) {
  const ctx = newBoard(store, deps);
  return {
    ...runStopActions(ctx),
    ...runPaneActions(ctx),
    ...reviewActions(ctx),
    ...watchActions(ctx),
    ...trackerActions(ctx),
    ...hostSignals(ctx),
    ...runStatusReads(ctx),
  };
}

function newBoard(store: QueueStore, deps: PoolDeps): PoolContext {
  const ctx = newPoolContext(store, deps);
  ctx.wake.run = () => queueMicrotask(() => wakePass(ctx));
  ctx.looks.fit({ pass: ctx.tickState, look: () => quickWatch(ctx), runPass: () => wakePass(ctx), log });
  return ctx;
}

function runStopActions(ctx: PoolContext) {
  return {
    stop: (key: string) => stop(ctx, key),
    close: (key: string) => close(ctx, key),
    dismiss: (key: string) => dismiss(ctx, key),
    talk: (key: string) => talkTo(ctx, key),
    respond: (key: string) => respond(ctx, key),
    retry: (key: string) => retryRun(ctx, key),
    remove: (key: string) => remove(ctx, key),
    holdStart: (key: string) => holdStart(ctx, key),
  };
}

function runPaneActions(ctx: PoolContext) {
  return {
    answer: (key: string, given: Answer) => answer(ctx, key, given),
    readPane: (key: string, lines: number) => readPaneTail(ctx, key, lines),
    typeIntoPane: (key: string, input: PaneInput) => typeIntoPane(ctx, key, input),
    applyEdit: (key: string) => applyEdit(ctx, key),
    discardEdit: (key: string) => discardEdit(ctx, key),
    stopWriterRun: (id: string) => stopWriterRun(ctx, id),
  };
}

function reviewActions(ctx: PoolContext) {
  return {
    review: (url: string, how: Readonly<{ restart: boolean }>) => reviewByHand(ctx, url, how),
    following: followingOf(ctx),
    releaseReviewers: () => releaseReviewers(ctx),
    reviewNewHeads: () => reviewNewHeads(ctx),
    startGreenReviewers: () => startGreenThenFollowed(ctx),
    pullReviews: () => pullReviewsOf(ctx),
    claimWarning: () => claimWarningOf(ctx),
    reviewerState: () => ctx.reviewerState,
  };
}

function watchActions(ctx: PoolContext) {
  return {
    tick: () => tick(ctx),
    watchFeedback: () => restackThenWatch(ctx),
    keptWatchDone: () => ctx.keptSweep.settled(),
    reconcile: () => reconcile(ctx),
    keepRunsCapped: () => keepRunsCapped(ctx),
    recoverStalledReviewers: () => recoverStalledReviewers(ctx),
  };
}

function trackerActions(ctx: PoolContext) {
  return {
    refreshTracker: () => refreshTracker(ctx),
    retargetStacked: () => retargetStacked(ctx),
    rebaseStacked: () => rebaseStacked(ctx),
    cloneMissing: () => cloneMissing(ctx),
    hintedReads: () => hintedReadsOf(ctx),
  };
}

function hostSignals(ctx: PoolContext) {
  return {
    ensureSession: () => ensureSessionAndListen(ctx),
    hostAlerts: () => ctx.hostAlerts.alerts,
    hostAlertsSettled: () => hostAlertsSettled(ctx),
    claudeLoginSettled: () => claudeLoginSettled(ctx),
    startReadsSettled: () => startReadsSettled(ctx),
    held: () => ctx.gate.held(),
    holdsForPressure: () => ctx.deps.hostView?.().state?.state === "pressure",
    heldForFit: () => heldForFit(ctx),
  };
}

function runStatusReads(ctx: PoolContext) {
  return {
    reviewerRunKeys: () => ctx.fit.reviewerKeys,
    phaseOfRun: (unit: string) => phaseOfRun(ctx, unit),
    waitsOnFleetJob: (unit: string) => waitsOnFleetJob(ctx, unit),
    ...runTells(ctx),
    figures: () => poolFigures(ctx),
    endStarts: () => stopStartWatch(ctx),
    settleCloses: (limitMs: number) => closesSettledWithin(ctx, limitMs),
  };
}

function runTells(ctx: PoolContext) {
  return {
    tellRun: (unit: string, text: string) => tellRun(ctx, unit, text),
    tellStalledCommand: (unit: string, notice: StalledNotice) => tellStalledCommand(ctx, unit, notice),
    noteCommandStopped: (unit: string, body: CommandStoppedBody) => noteCommandStopped(ctx, unit, body),
  };
}

/**
 * The board's look for green heads, and then its look at the pull requests a person handed it, which reads what the first has just read. The second is made when the first throws too.
 * @param ctx the board
 */
async function startGreenThenFollowed(ctx: PoolContext): Promise<void> {
  try {
    await startGreenReviewers(ctx);
  } finally {
    await lookAtFollowed(ctx);
  }
}

function stopStartWatch(ctx: PoolContext): void {
  ctx.looks.stop();
  noteStopping(ctx);
}

/** The session's server answers ({@link ensureSession}), and from then its events are heard (HEY-281). `ctx` is the pool. */
async function ensureSessionAndListen(ctx: PoolContext): Promise<void> {
  await ensureSession(ctx);
  ctx.looks.listen(() => ctx.wake.run());
}

/**
 * Keeps `key`'s queued run from starting (`openChosen` passes over what `removing` names) until the answer is called, which wakes the pool.
 *
 * @param ctx the board
 * @param key the ticket's key
 */
function holdStart(ctx: PoolContext, key: string): () => void {
  ctx.removing.add(key);
  return () => {
    ctx.removing.delete(key);
    ctx.wake.run();
  };
}

/**
 * A pass asked for now, beside the caller: the run that just became queued is decided on at once. It is held with the reads, so {@link startReadsSettled} waits for it too. A pass that is under way is asked to run once
 * more after it, as any tick asked for during one is. Never rejects.
 * @param ctx the board
 */
function wakePass(ctx: PoolContext): void {
  const { pending } = ctx.startReads;
  const pass: Promise<void> = tick(ctx).catch((err) => log(`the pass after a run was queued failed: ${messageOf(err).split("\n")[0]}`)).finally(() => { pending.delete(pass); });
  pending.add(pass);
}

/**
 * The watch of a finished run's pull requests, after the restack of the stacked ones, and then of the pull requests of every other run ({@link watchKeptPulls}): the first is done when this returns, and the second runs on
 * (`keptSweep.settled()` settles once the pull requests it found conflicting have had their files listed and the conflict round that is due is queued and started). The member above one that merged conflicts with `main` the moment GitHub recomputes it, and the watch
 * would start a plain conflict round that names neither the stack nor the merged member, a round the restack then leaves alone. So the restack goes first: a restack that conflicts starts its own round,
 * which takes the run out of `finished`, and the watch leaves it alone. The restack is idempotent per merged member (its pull requests are read again, and nothing is restacked or asked twice), so it still runs on its own timer too. A restack that throws is said, and the watch runs.
 * A conflict is a state, not an event, so a pull request that conflicts is feedback on every watch until a round clears it.
 * A run is not ready because its round ended: it is ready once its pull requests are approved at their head and green there.
 * @param ctx the board
 */
async function restackThenWatch(ctx: PoolContext): Promise<void> {
  const restacked = await attemptAsync(() => retargetStacked(ctx));
  if (!restacked.ok) log(`the stacked pull requests could not be restacked before the feedback watch: ${(restacked.error instanceof Error ? restacked.error.message : String(restacked.error)).split("\n")[0]}`);
  await watchFeedback(ctx);
  ctx.keptSweep.track(watchKeptPulls(ctx).then((queued) => { if (queued) void tick(ctx); }));
}

export type Pool = ReturnType<typeof createPool>;
