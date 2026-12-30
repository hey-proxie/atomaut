// @ts-check
/** The bounds of the attempts at a head's verdict, and the line a run says of one not posted. */

/**
 * The attempts the pool makes to post a reviewer's verdict that is not on its pull request, per head (A11-83): a re-post of the verdict file, or a
 * fresh reviewer for one that ended without a file (HEY-550). Past them the failure is said on the run, and nothing is posted again: a review cannot be taken back.
 */
export const MAX_REPOST_ATTEMPTS = 3;

/** What a run says when its reviewer ended without writing a verdict file for its head (A11-83). */
export const NO_VERDICT_FILE = "the reviewer ended without writing a verdict file";

/** What a run says of a head the pool gave up on with no reason recorded. */
export const NOT_ON_PULL = "the verdict is not on the pull request";

/**
 * How long after the pool gives up on a head's verdict it starts the cycle again with a fresh reviewer (A11-485): the arm bot's re-ask interval, and well inside the thirty minutes after which an unmoved wait
 * fires `unrouted-human-wait`. A missing review is no item of the escalation list, so no person is waited on for it: the pool retries for as long as the head is the pull request's and the pull request is open.
 */
export const VERDICT_RETRY_MS = 15 * 60_000;

/**
 * The line a run says for a head whose verdict is not posted, with the time the pool next starts a fresh reviewer for it (UTC), when one is scheduled. PURE.
 * @param reason why the verdict is not posted
 * @param retryAt when the pool next starts a fresh reviewer, in milliseconds, when one is scheduled
 */
export const unpostedLine = (reason: string, retryAt?: number): string =>
  `verdict not posted: ${reason}${retryAt === undefined ? "" : `; the pool starts a fresh reviewer for it at ${new Date(retryAt).toISOString().slice(11, 16)} UTC`}`;
