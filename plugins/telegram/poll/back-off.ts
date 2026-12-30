import type { BackOffOptions } from "./back-off.types.ts";
import { PollConflictError } from "./conflict-error.ts";
import { MS_PER_SECOND } from "./duration-units.ts";
import { isLostPoll } from "./lost-poll.ts";

export const BACKOFF_INITIAL_MS = 1000;

/** The ceiling a run of failures backs off to: a listener whose network is down should come back within a minute of it returning. */
export const BACKOFF_CEILING_MS = 60_000;

/**
 * Waits out the `error` of a failed turn, longer after each: returns the wait it took, after `previousMs`. Says so with `log` and waits with `sleep`. A conflict is thrown on, since no wait gets past it.
 * A 409 is fatal, not retryable: two pollers on one bot each steal the other's updates, and retrying makes this listener one of them forever.
 * @param error the failure of the poll
 * @param previousMs the last wait, or null when the last call succeeded
 * @param given the log and the wait seam
 * @param given.log where log lines go
 * @param given.sleep the wait seam
 * @param given.hearing told of a lost poll, to say when none has succeeded for long; a batch that could not be handled is not one, and stays an error
 */
export async function backOff(error: unknown, previousMs: number | null, { log, sleep, hearing }: BackOffOptions): Promise<number> {
  if (error instanceof PollConflictError) throw error;
  const waited = nextBackoff(previousMs);
  const isLost = isLostPoll(error);
  const reason = reasonOf(isLost ? error.cause : error);
  log(`poll failed (${reason}); retrying in ${waited / MS_PER_SECOND}s${isLost ? " level=info" : ""}`);
  if (isLost) hearing.failed(reason);
  await sleep(waited);
  return waited;
}

/** The words of `error`, on one line. */
const reasonOf = (error: unknown): string => (Error.isError(error) ? error.message : String(error)).replaceAll(/\s*\n\s*/g, " ");

/**
 * The next wait after a failure: 1, 2, 4 ... seconds up to the ceiling. PURE.
 * @param previousMs the last wait, or null when the last call succeeded
 */
export function nextBackoff(previousMs: number | null): number {
  return previousMs === null ? BACKOFF_INITIAL_MS : Math.min(previousMs * 2, BACKOFF_CEILING_MS);
}
