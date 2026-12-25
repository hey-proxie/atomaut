
// @ts-check
/**
 * The shapes of a pull request's removals from the merge queue, as the queue rules read and answer them, with the limits they count against. PURE: it reads no file, network or clock.
 */

/** How many removals for failed checks, with no push between, the board puts up with before it holds the pull request from the arm bot: the ticket says "more than twice". */
export const HOLD_AFTER = 3;

/** How many times the board asks the arm bot to arm a pull request again at one head, for a removal the change did not cause or a round that pushed nothing: the ticket says "at most two re-arms per head". */
export const MAX_REARMS = 2;

/** How long the arm bot is given to arm a pull request it was asked about, before the board takes it that the ask armed nothing (HEY-361): room for it to wait for a runner. */
export const ARM_CONFIRM_MS = 10 * 60_000;

/** How many times the failed jobs of a merge group are rerun at one head before a worker is asked (A11-371): once, and a second removal goes to the run. */
export const QUEUE_RERUNS_PER_HEAD = 1;

/** The longest the board waits for the rerun of a merge group's jobs before it asks a worker anyway: the pull request must not sit out of the queue for more than half an hour (A11-371). */
export const RETRY_WAIT_MS = 30 * 60_000;

