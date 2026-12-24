/**
 * The exit codes `pr-open` returns, each naming what the caller does next, so that every module of the wrapper can name them.
 */
import { QUEUED_EXIT } from "../gh-ledger/retry-queue.ts";

/**
 * Nothing was sent: the head or the body was refused, or `gh pr` itself failed, so the caller retries the same command unchanged. Exit 3 asks for the opposite.
 */
export const EXIT_NOTHING_SENT = 1;
/**
 * A usage error: no `create` or `edit`, or no --body or --body-file. Nothing ran.
 */
export const EXIT_USAGE = 2;
/**
 * `gh pr create` landed and the step after it failed, so the PR exists: do not retry pr-open, run only the step the error names. A retry would send a second create.
 */
export const EXIT_LANDED_THEN_FAILED = 3;
/**
 * GitHub refused the call for a rate limit and the wrapper held it: it is not sent and not failed, and the gate makes it after the reset. Do not retry pr-open, which would be a second copy, and do not ask a human.
 */
export const EXIT_QUEUED = QUEUED_EXIT;
