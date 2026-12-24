// @ts-check
/**
 * What the merge queue's removals of a followed pull request owe: a requeue, words for a person, or nothing (HEY-361). PURE: it reads no file, network or clock; `queue-requeue.ts` makes the reads and the ask.
 *
 * A head thrown out for failed checks is put back once; a second removal of it is left to the person, and a removal by a person is never undone. A new head after a thrown-out one is put in the queue once, when nothing stops it.
 */
import type { PullFeedback, PullQueue, QueueRemoval } from "../../plugins/contracts/code-host.ts";
import { withoutKeys } from "../../lib/without-keys.ts";
import { approvedAtHead, isByQueue, isFailedChecks } from "../pr-state-machine/merge-queue-removals.ts";
import { ARM_CONFIRM_MS } from "../pr-state-machine/merge-queue-types.ts";
import type { FollowedRead } from "./problem.ts";

/** What an item says of a removal, and what it says to do about it. */
export type Told = Readonly<{ words: string; act: string }>;

/**
 * What the board keeps of the merge queue for a followed pull request, at one `head`:
 * `removedAt` is the removal whose failed jobs `failed` names (null when they could not be read, asked again from `readRetryAt`); `asked` is when the board asked for it to be queued, and after which removal (`after`, null for a new head);
 * `refused` is why the arm bot could not be asked; `stopped` is why the last look did not ask; `thrownOut` says this head or an earlier one was thrown out for failed checks and no other removal followed; `told` is what the item says.
 */
export type QueueWatch = Readonly<{
  head: string;
  thrownOut?: boolean;
  removedAt?: number;
  failed?: string | null;
  readRetryAt?: number;
  asked?: Readonly<{ at: number; after: number | null }>;
  refused?: Readonly<{ words: string; retryAt: number }>;
  stopped?: string;
  told?: Told;
}>;

/** A look's reads with what the board knows besides: whether the code host can ask the arm bot, and the caller's clock. */
export type QueueLook = Readonly<{ read: FollowedRead; canAsk: boolean; now: number }>;

const PUSH_OR_REQUEUE = "push a fix, or queue it again if the failure is not the change's";
const NOTHING_NEEDED = "nothing is needed unless it is thrown out again";

/**
 * The record at `head`, from the one the last look kept: a new head keeps only whether an earlier one was thrown out, and each look finds anew why it does not ask.
 * @param kept the record the last look kept, if any
 * @param head the head the pull request is at
 */
export function watchAt(kept: QueueWatch | undefined, head: string): QueueWatch {
  if (kept?.head !== head) return { head, thrownOut: kept?.thrownOut === true };
  return withoutKeys(kept, "stopped");
}

/**
 * `record` with whether a later head is owed a place: the newest removal at this head was a throw-out. A head with no removal that is already on its way owes none, so that auto-merge a person turns off again stays off.
 * @param record the record at this head
 * @param feedback what the look read, its merge queue included
 */
export function notedRemoval(record: QueueWatch, feedback: PullFeedback): QueueWatch {
  const queue = feedback.queue!;
  if (queue.removals.length > 0) return { ...record, thrownOut: ejectionOf(queue) !== null };
  return isOnItsWay(feedback) ? { ...record, thrownOut: false } : record;
}

/** The newest of the `removals` when it is the queue's own for failed checks, else null: a person's, and one for another reason, are not answered with a requeue. */
export function ejectionOf({ removals }: PullQueue): QueueRemoval | null {
  const newest = removals.at(-1);
  return newest !== undefined && isFailedChecks(newest) && isByQueue(newest) ? newest : null;
}

/** How many of the `removals` since the head last moved were for failed checks. */
export const ejections = ({ removals }: PullQueue): number => removals.filter(isFailedChecks).length;

/** Whether the pull request is in its `queue`, or `armed` to enter it. */
const isOnItsWay = ({ queue, armed }: PullFeedback): boolean => queue?.queued === true || armed === true;

/**
 * The ask the board owes now, naming the removal it answers (`after`, null for a new head), or null when it owes none. A refused ask is owed again from its retry time.
 * @param record the record at this head
 * @param look what was read, with the caller's clock
 */
export function requeueOwed(record: QueueWatch, look: QueueLook): Readonly<{ after: number | null }> | null {
  const { feedback } = look.read;
  const { queue } = feedback;
  if (queue === undefined || isOnItsWay(feedback) || blockedBy(look) !== null) return null;
  if (record.refused !== undefined && look.now < record.refused.retryAt) return null;
  if (queue.removals.length === 0) return record.thrownOut === true && record.asked === undefined ? { after: null } : null;
  const ejection = ejectionOf(queue);
  if (ejection === null || ejections(queue) > 1) return null;
  return record.asked?.after === ejection.at ? null : { after: ejection.at };
}

/** Why the board would not ask for the pull request to be queued, or null when it may: by the reviews and checks (`state`, `feedback`) and whether the arm bot can be asked (`canAsk`). */
function blockedBy({ read: { state, feedback }, canAsk }: QueueLook): string | null {
  if (!canAsk) return "the code host cannot ask the arm bot";
  if (!approvedAtHead(feedback)) return "it is not approved at this head";
  if (!state.settled || feedback.failing.length > 0) return "its own checks are not green";
  return feedback.conflicting ? "it conflicts with its base" : null;
}

const timeOf = (at: number): string => new Date(at).toISOString().replace(/\.\d+Z$/, "Z");

/** Whether the ask of `asked` went unanswered for long enough, by the clock (`now`) and what was `read`, to tell a person. */
const isStillOut = (asked: QueueWatch["asked"], { read, now }: QueueLook): boolean => asked !== undefined && !isOnItsWay(read.feedback) && now - asked.at >= ARM_CONFIRM_MS;

const stillOutWords = (at: number): string => `the board asked for it to be queued at ${timeOf(at)} and it is still out: queue it by hand`;

/**
 * What the item says of the merge queue after this look, or null when nothing of it waits on a person.
 * @param record the record at this head, with what this look did
 * @param look what was read, with the caller's clock
 */
export function toldOf(record: QueueWatch, look: QueueLook): Told | null {
  const queue = look.read.feedback.queue!;
  const newest = queue.removals.at(-1);
  if (newest === undefined) return newHeadTold(record, look);
  if (!isByQueue(newest)) return null;
  if (!isFailedChecks(newest)) return queue.queued ? null : { words: `was removed from the merge queue: ${newest.reason}`, act: PUSH_OR_REQUEUE };
  return ejectedTold(record, look, newest);
}

/** What is said of a head nothing was removed from, by the `look`: only an ask the board made for it (`asked`), or could not make (`refused`). */
function newHeadTold({ asked, refused }: QueueWatch, look: QueueLook): Told | null {
  if (asked !== undefined) return isStillOut(asked, look) ? { words: stillOutWords(asked.at), act: PUSH_OR_REQUEUE } : null;
  if (refused === undefined || isOnItsWay(look.read.feedback)) return null;
  return { words: `was thrown out of the merge queue at an earlier head, and this one is not queued: ${refused.words}`, act: PUSH_OR_REQUEUE };
}

/** What is said, by the `look` and the `record`, of the throw-out `removal`: its cause, and what the board did about it. */
function ejectedTold(record: QueueWatch, look: QueueLook, removal: QueueRemoval): Told | null {
  const count = ejections(look.read.feedback.queue!);
  const failed = record.failed ?? "the failed job could not be read";
  if (count > 1) return leftToPerson(count, failed, look);
  const cause = `was thrown out of the merge queue: ${failed}`;
  return record.asked?.after === removal.at ? askedTold(cause, record.asked, look) : notAskedTold(cause, record, look);
}

/** What is said of a head thrown out `count` times for `failed`: nothing while what was `read` shows it on its way again, which a person did. */
function leftToPerson(count: number, failed: string, { read }: QueueLook): Told | null {
  if (isOnItsWay(read.feedback)) return null;
  const times = count === 2 ? "twice" : `${count} times`;
  return { words: `was thrown out of the merge queue ${times} at this head: ${failed}; it is left to you`, act: PUSH_OR_REQUEUE };
}

/** What is said, after the `cause`, of a removal the board asked about (`asked`), by the `look`. */
function askedTold(cause: string, asked: NonNullable<QueueWatch["asked"]>, look: QueueLook): Told {
  return isStillOut(asked, look) ? { words: `${cause}; ${stillOutWords(asked.at)}`, act: PUSH_OR_REQUEUE } : { words: `${cause}; the board queued it once more`, act: NOTHING_NEEDED };
}

/** What is said, after the `cause`, of a removal the board did not ask about: why, by the `look` and the `record`, unless the pull request is on its way again. */
function notAskedTold(cause: string, record: QueueWatch, look: QueueLook): Told | null {
  const why = blockedBy(look) ?? record.stopped ?? record.refused?.words;
  return isOnItsWay(look.read.feedback) || why === undefined ? null : { words: `${cause}; not queued again: ${why}`, act: PUSH_OR_REQUEUE };
}
