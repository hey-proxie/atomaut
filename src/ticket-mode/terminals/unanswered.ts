/** An operation whose answer never came: the board does not know whether it was done (HEY-697). */
import { isTransient, withCause } from "../outside-calls/outside-client/failure-kind.ts";

/** For an implementation that knows it does not know. herdr's own errors pass through as they are. */
export class TerminalUnansweredError extends Error {
  override name = "TerminalUnansweredError";
}

/**
 * Whether `error` leaves it unknown what was done: a {@link TerminalUnansweredError}, or a failure the board's one rule calls transient, on the error or its cause. PURE.
 * @param error what an operation rejected with
 */
export const isUnanswered = (error: unknown): boolean => withCause(error).some((one) => one instanceof TerminalUnansweredError) || isTransient(error);
