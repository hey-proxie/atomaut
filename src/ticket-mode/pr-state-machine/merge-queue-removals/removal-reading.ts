// @ts-check
/** What a pull request's removals from the merge queue say: whether checks failed, who removed it, and the card's words for one the board does not answer. */
import { present } from "../../../lib/present.ts";
import type { PullQueue, QueueRemoval } from "../../../plugins/contracts/code-host.ts";
import type { QueuePull } from "../merge-queue-types.types.ts";

/** The reason the queue gives for a removal after a failed `merge_group` run. */
const FAILED_CHECKS = /^failed_checks$/i;
/** The reason the queue gives for a removal because its time for the checks ran out. */
const TIMED_OUT = /^checks_timed_out$/i;
/** The account the queue itself removes as: a removal by anyone else is a person's decision. */
const QUEUE_ACTOR = /^github-merge-queue(?:\[bot\])?$/i;

/** Whether the queue's `reason` says it removed the pull request after a failed `merge_group` run. PURE. */
export const isFailedChecks = ({ reason }: QueueRemoval): boolean => FAILED_CHECKS.test(reason);

/** Whether the queue's `reason` says it removed the pull request because its time for the checks ran out. PURE. */
export const isTimedOut = ({ reason }: QueueRemoval): boolean => TIMED_OUT.test(reason);

/** Whether `actor` is the queue itself: a removal by anybody else, or by nobody the host names, may be a person's. PURE. */
export const isByQueue = ({ actor }: QueueRemoval): boolean => actor !== null && QUEUE_ACTOR.test(actor);

/**
 * The removals for failed checks since the head last moved. PURE.
 * @param queue the pull request's queue, as the code host reads it
 */
export const failedCount = (queue: PullQueue): number => queue.removals.filter(isFailedChecks).length;

/**
 * The head of a pull request, which the watch answers nothing for without one.
 * @param pull the pull request, as the watch read it
 */
export const headOf = (pull: QueuePull): string => present(pull.read.head, "the head of the pull request");

/** The queue of `pull`, which the watch answers nothing for without one. */
export const queueOf = (pull: QueuePull): PullQueue => present(pull.read.queue, "the queue of the pull request");

/** The newest removal of `pull`, which was removed at least once since its head last moved. */
export const newestRemovalOf = (pull: QueuePull): QueueRemoval => present(queueOf(pull).removals.at(-1), "the newest removal of the pull request");

/**
 * The card's words for a pull request removed `count` times, naming the jobs that failed, and what is wrong with the hold when something is. PURE.
 * @param count how many removals for failed checks there were
 * @param jobs the names of the failed jobs
 * @param trouble what is wrong with the hold, if anything
 */
export const removedNote = (count: number, jobs: readonly string[], trouble?: string): string =>
  `removed from the merge queue ${count} times${jobs.length === 0 ? "" : `: ${jobs.join(", ")}`}${trouble === undefined ? "" : `, and ${trouble}`}`;

/**
 * The card's words for a removal the board does not answer: its reason, and who removed it when that was not the queue. PURE.
 * @param removal the removal the board does not answer
 * @param removal.reason the reason the queue gives for the removal
 * @param removal.actor who removed the pull request, or null
 */
export function namedNote({ reason, actor }: QueueRemoval): string {
  const by = actor === null || QUEUE_ACTOR.test(actor) ? "" : ` by ${actor}`;
  return `removed from the merge queue${by}: ${reason}`;
}
