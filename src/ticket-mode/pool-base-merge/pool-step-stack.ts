// @ts-check
import { attemptAsync, messageOf } from "../../lib/attempt.ts";
import { pullLabel } from "../board-view/pull-label.ts";
import type { MergedStep } from "../board-view/steps/plan-steps.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, update } from "../pool/pool-state.ts";
import { pullHeadsOf } from "../pool-settle/pool-settle.ts";
import { readFeedbackOf } from "../pull-reading/read-feedback.ts";
import { passesDue, queueNextPass } from "../queue/steps/queue-next-pass.ts";
import type { PassDue } from "../queue/steps/queue-next-pass.types.ts";
import { nextPartRuns, nextStepRuns, queueContinuation, queueNextStep } from "../queue/steps/queue-next-step.ts";
import { answerStepReview, recordStepEnded, recordStepReview, stackedStepRuns } from "../queue/steps/queue-stacked-step.ts";
import type { StackedStep } from "../queue/steps/queue-stacked-step.types.ts";
import { recordStepBranches } from "../queue/steps/queue-step-branches.ts";
import { readAnswered, readMissed } from "../repeated-reads/board-reads.ts";
import type { StackedOn } from "./pool-step-stack.types.ts";

/** What a read of a pull request's state ends a stack with: `MERGED` or `CLOSED`, as the code host names them. */
const ENDS: Readonly<Record<string, "merged" | "closed">> = { MERGED: "merged", CLOSED: "closed" };

/**
 * Queue the next plan step of each run, when its partial pull requests merged (A11-168) or, while they are still in review, when they are open with green checks and the step stacks on them (A11-557). First the runs stacked on the open pull request of the step
 * before them are told when it ended, so a step that is not started yet and a stack that is two deep read what is true now. Last, the blockers of each queued run are put on the branch of the step their run is on now, which a step queued above moves
 * (`recordStepBranches`, A11-557). Run on every sweep of the pool `context`.
 */
export async function queueSteps(context: PoolContext): Promise<void> {
  await settleStepBases(context);
  answerStepReviews(context);
  queueNextSteps(context);
  queueNextParts(context);
  queueNextPasses(context);
  queueStackedSteps(context);
  const queue = context.store.get();
  const recorded = recordStepBranches(queue);
  if (recorded !== queue) context.store.set(recorded);
}

/**
 * Queue the next plan step of each run whose partial pull requests merged (A11-168): the finished entry is replaced by a queued one on the same plan, which starts like any
 * queued run, with the slot cap, its blockers and the overlap wait applying. Run on every sweep of the pool `context`, ahead of `completeMerged`, which leaves a partial run's ticket open
 * and so would have left the run on the board as finished. A run with no next step to queue is left finished, and the board says why on its card.
 */
function queueNextSteps(context: PoolContext): void {
  for (const { entry, step } of nextStepRuns(context.store.get())) queueMergedStep(context, entry.ticket.key, step);
}

/** Queue the step after `step`, which merged, for the run `key` in the pool `context`, and say so in the log. */
function queueMergedStep(context: PoolContext, key: string, step: MergedStep): void {
  update(context, (queue) => queueNextStep(queue, key, { step, now: context.now() }));
  const counted = step.counted ? `the Partial line named no step; counted as step ${step.step} of ${step.of}; ` : `step ${step.step} of ${step.of} merged; `;
  log(`${key}: ${counted}step ${step.step + 1} queued`);
}

/** Queue a step again for each run whose merged pull requests were only a part of it (HEY-353), and say so in the log. The record of finished steps stays as it is. Run on every sweep of the pool `context`, beside `nextStepRuns`. */
function queueNextParts(context: PoolContext): void {
  for (const due of nextPartRuns(context.store.get())) queuePart(context, due);
}

/** Queue the step `part` again for the run `entry`, whose next run `continues` it, in the pool `context`, and log it. */
function queuePart(context: PoolContext, { entry, part, continues }: ReturnType<typeof nextPartRuns>[number]): void {
  const { key } = entry.ticket;
  update(context, (queue) => queueContinuation(queue, { key, continues, now: context.now(), why: "next-step" }));
  log(`${key}: part of step ${part.step} of ${part.of} merged; step ${part.step} queued again`);
}

/** Queue what follows each finished pass of a repeating step (HEY-301), or hand the run to a person at the limit, and say so in the log. Run on every sweep of the pool `context`, beside `nextStepRuns`. */
function queueNextPasses(context: PoolContext): void {
  for (const due of passesDue(context.store.get())) queuePass(context, due);
}

/** Do what `due` says of its run in the pool `context`, and log it. */
function queuePass(context: PoolContext, due: PassDue): void {
  update(context, (queue) => queueNextPass(queue, due, context.now()));
  log(`${due.entry.ticket.key}: ${due.said}`);
}

/**
 * STACK INSTEAD OF WAIT (A11-557): queue the next plan step of each finished run whose pull request is open with green checks, without waiting for it to merge. The step is queued on that pull request, as a run stacked on a blocker's branch is, and its own
 * pull request is moved to the default branch when the one below merges (`retargetStacked`). A step stacked on an open step queues none, so a stack is at most two deep. Run on every sweep of `context`, beside `nextStepRuns`.
 */
function queueStackedSteps(context: PoolContext): void {
  for (const stacked of stackedStepRuns(context.store.get())) queueStackedStep(context, stacked);
}

/** Queue the step after the one the finished run `entry` finished, `step`, on its open pull request `base`, in the pool `context`, and say so in the log. */
function queueStackedStep(context: PoolContext, { entry, step, base }: StackedStep): void {
  update(context, (queue) => queueNextStep(queue, entry.ticket.key, { step, now: context.now(), base }));
  log(`${entry.ticket.key}: step ${step.step} of ${step.of} is open at ${pullLabel(base.url)} with green checks; step ${step.step + 1} queued on its branch ${base.branch}`);
}

/**
 * Tell each run stacked on the open pull request of the step before it when that pull request merged or closed, which the run's own entry cannot read: the earlier step's finished run was replaced by this one. While it is open, read its review, which pauses the run
 * when it asks for changes (A11-557). A pull request the code host does not answer for stays as it is, and the next sweep of `context` asks again. Read one at a time, since a run has one base and a ticket's stack is two deep.
 */
async function settleStepBases(context: PoolContext): Promise<void> {
  for (const { ticket, stepBase } of context.store.get().entries) {
    if (stepBase !== undefined && stepBase.ended === undefined) await settleStepBase(context, { key: ticket.key, base: stepBase });
  }
}

/** Read the state of the pull request `stacked` is built on, in the pool `context`, and record that it ended when it did. */
async function settleStepBase(context: PoolContext, stacked: StackedOn): Promise<void> {
  const read = await attemptAsync(() => context.codeHost.readPullState(stacked.base.url));
  if (!read.ok) return sayUnread(context, stacked, read.error);
  readAnswered(context, `step-base ${stacked.key}`);
  const ended = ENDS[read.value ?? ""];
  if (ended !== undefined) endStep(context, stacked, ended);
  else if (read.value !== null) await settleStepReview(context, stacked);
}

/**
 * Read the review of the open pull request `stacked` is built on, and record the head it has changes requested at, or that it has none (A11-557). A feedback the code host does not answer for, or an account of the workers' that cannot be read, leaves the record as it is, and the next sweep of `context` asks again:
 * a step is paused only by a review the board read. A host that says nothing of the review (no verdict, no decision) leaves the record as it is: it neither lifts the pause nor forgets which head was answered.
 */
async function settleStepReview(context: PoolContext, stacked: StackedOn): Promise<void> {
  const self = context.ownLogin.value ?? await context.ownLogin.readOnce(context.codeHost);
  if (self === null) return;
  const read = await attemptAsync(() => readFeedbackOf(context, stacked.base.url, self));
  if (!read.ok || read.value === null) return;
  const { review, head } = pullHeadsOf([{ url: stacked.base.url, read: read.value }])[stacked.base.url] ?? {};
  if (review === undefined || head === undefined) return;
  const queue = context.store.get();
  const recorded = recordStepReview(queue, stacked.key, review === "changes-requested" ? head : null);
  if (recorded !== queue) context.store.set(recorded);
}

/**
 * Start the round that answers the review of the step below each queued step that is paused by it (A11-557), ahead of the step: a lower pull request that asks for changes is answered by a round on its own branch, which is not the step above's to answer. Run on every sweep of `context`.
 * A pass of the pool that is filling slots holds the queue's entries from before, so nothing is replaced under it: the next sweep decides again.
 */
function answerStepReviews(context: PoolContext): void {
  if (context.tickState.busy) return;
  for (const { ticket, stepBase } of context.store.get().entries) {
    if (stepBase?.changesRequested !== undefined) answerReviewBelow(context, { key: ticket.key, base: stepBase });
  }
}

/** Start the round that answers the review of the pull request `stacked` is built on, in the pool `context`, when the run may take one, and say so in the log. */
function answerReviewBelow(context: PoolContext, stacked: StackedOn): void {
  const queue = context.store.get();
  const answered = answerStepReview(queue, stacked.key, context.now());
  if (answered === queue) return;
  context.store.set(answered);
  log(`${stacked.key}: ${pullLabel(stacked.base.url)}, which step ${stacked.base.step + 1} is stacked on, has changes requested; a round answers them on ${stacked.base.branch} before step ${stacked.base.step + 1} starts`);
}

/** Tell the rule of repeated reads on `context` that the pull request `stacked` is built on could not be read, with `error`. */
function sayUnread(context: PoolContext, stacked: StackedOn, error: unknown): void {
  const words = `${stacked.key}: the state of ${pullLabel(stacked.base.url)}, which step ${stacked.base.step + 1} is stacked on, could not be read: ${messageOf(error)}; the next sweep asks again`;
  readMissed(context, { key: `step-base ${stacked.key}`, service: "github", words, undone: "stacked steps do not learn what became of the step below" });
}

/** Record in the pool `context` that the pull request `stacked` is built on `ended`, and say so in the log. */
function endStep(context: PoolContext, stacked: StackedOn, ended: "merged" | "closed"): void {
  update(context, (queue) => recordStepEnded(queue, stacked.key, ended));
  log(`${stacked.key}: ${pullLabel(stacked.base.url)}, which step ${stacked.base.step + 1} is stacked on, ${ended === "merged" ? "merged" : "was closed without merging"}`);
}
