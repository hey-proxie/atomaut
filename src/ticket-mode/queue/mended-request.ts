// @ts-check
/**
 * Whether a failed new-ticket request was mended by a retry of it (HEY-691). PURE.
 *
 * A MENDED FAILURE STILL READ AS FAILED. The three requests of 2026-12-23 to -29 on the a11ign board had each been retried, and each retry had filed its ticket, while the first run's card stayed red for days: its status is read from that run alone.
 */
import type { IsKept, MendableRun, MendedResult } from "./mended-request.types.ts";

/**
 * The requests of `runs` that `isKept` keeps, each still reading as it did: a result that only a leaving run held is written on the request it mended, and a retry of a leaving retry remembers what that one retried, so its result still reaches the first request.
 * @param runs every new-ticket request of the board
 * @param isKept whether a request stays on the board
 */
export function keptWriters(runs: readonly MendableRun[], isKept: IsKept): MendableRun[] {
  const leaving = runs.filter((run) => !isKept(run));
  const linked = runs.map((run) => relinked(run, leaving));
  const kept = linked.filter(isKept);
  return kept.map((run) => {
    const result = mendedResult(run, linked);
    return result === undefined || mendedResult(run, kept) !== undefined ? run : { ...run, mended: result };
  });
}

/** `run`, remembering what the retry it retries had retried, when that one is among `leaving`. */
function relinked(run: MendableRun, leaving: readonly MendableRun[]): MendableRun {
  const further = leaving.find((gone) => isRetryOf(run, gone.id))?.retryOf;
  return further === undefined ? run : { ...run, retriedBefore: further.id };
}

/**
 * What mended the failed request `run`, among `runs`: the first retry of it, or retry of a retry, that finished with no failure and either filed a ticket or found nothing to file; else what was recorded on `run` when that retry left the board. `undefined` for a request that did not fail, or is not mended.
 * @param run the request
 * @param runs every new-ticket request of the board
 */
export function mendedResult(run: MendableRun, runs: readonly MendableRun[]): MendedResult | undefined {
  if (run.failure === undefined) return undefined;
  const retries = runs.filter((each) => isRetryOf(each, run.id));
  for (const retry of retries) {
    const result = isSuccess(retry) ? resultOf(retry) : mendedResult(retry, runs);
    if (result !== undefined) return result;
  }
  return run.mended;
}

const isRetryOf = ({ retryOf, retriedBefore }: MendableRun, id: string): boolean => retryOf?.id === id || retriedBefore === id;

const isSuccess = ({ phase, failure, tickets, nothingToFile }: MendableRun): boolean => phase === "finished" && failure === undefined && (tickets.length > 0 || nothingToFile !== undefined);

const resultOf = ({ id, tickets, afterWriting, nothingToFile }: MendableRun): MendedResult => ({ by: id, tickets, ...(afterWriting !== undefined && { afterWriting }), ...(nothingToFile !== undefined && { nothingToFile }) });
