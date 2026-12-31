// @ts-check

import { errorLine } from "../failure-alerts/error-line.ts";
import { isTransient, MS_PER_SECOND } from "../outside-calls/attach-retry.ts";
import { CRASH_RETRIES, crashRetryAfter, fallbackRetry, isRetryDue } from "../outside-calls/crash-retry.ts";
import type { CrashRetry } from "../outside-calls/crash-retry.types.ts";
import { FAILED_RETRY, isFallbackLeft, withFallback } from "../outside-calls/fallback-once.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { crashed, log, messageOf, update } from "../pool/pool-state.ts";
import { retry } from "../queue/person-actions/queue-retry.ts";
import { type Entry, find, type Queue, replace } from "../queue/queue-entries-and-outcomes.ts";
import { finish } from "../queue/queue-transitions.ts";
import { retryTime } from "../queue/waits/start-reads.ts";
import type { FinishCrashedGiven, RetryClosedGiven } from "./pool-crash-retry.types.ts";

/**
 * End each of `keys` crashed on `error`, and say in the board's log why, and whether the board will try again.
 *
 * @param context the board's state and clock
 * @param keys the tickets of the runs that crashed
 * @param error the error the runs crashed on
 */
export function endCrashed(context: PoolContext, keys: readonly string[], error: unknown): void {
  const at = context.now();
  update(context, (queue) => {
    let next = queue;
    for (const key of keys) next = finishCrashed(next, key, { err: error, now: at });
    return next;
  });
  for (const key of keys) {
    const { crashRetry } = find(context.store.get(), key) ?? {};
    log(errorLine(`${key} crashed: ${messageOf(error).split("\n", 1)[0]} (${againWords(crashRetry, at)})`, { code: "run-crashed", ticket: key }));
  }
}

/**
 * What the board says it does next about a run that crashed at `at`, given where its retries stand. PURE.
 *
 * @param crashRetry the retry the run has scheduled, if any
 * @param at the time the run crashed
 */
function againWords(crashRetry: CrashRetry | undefined, at: number): string {
  if (crashRetry?.retryAt !== undefined) {
    const which = crashRetry.fallback === true ? "once, whatever the cause," : `${crashRetry.count} of ${CRASH_RETRIES}`;
    return `trying again ${which} in ${Math.round((crashRetry.retryAt - at) / MS_PER_SECOND)} s`;
  }
  if (crashRetry?.recovery?.notBefore !== undefined) return `trying again once its network calls succeed, not before ${retryTime(crashRetry.recovery.notBefore)}`;
  return "not trying again";
}

/**
 * Ticket `key` ends `crashed` at `now` on `error`, and, when `error` is a transient network error with a retry left, its entry carries the retry the board will make once the back-off has passed ({@link retryCrashed}).
 * A transient one after the retries are used carries a recovery instead (`recoverCrashed` starts it again once the board's network calls succeed, A11-399). A crash for any other reason carries the ticket's one automatic
 * retry when it has not used it (A11-494). A crash after that, and one of a run no longer starting, carry neither and read Failed with their reason. PURE.
 *
 * Only a run still starting is started again: a run a person stopped, a drain queued again or a pane already opened is not the start that failed, and an opened pane would get a second workspace.
 *
 * @param queue the queue the run is in
 * @param key the ticket of the run
 * @param given the error the run crashed on and the time it crashed
 * @param given.err the error the run crashed on
 * @param given.now the time it crashed
 */
export function finishCrashed(queue: Queue, key: string, given: FinishCrashedGiven): Queue {
  const { err: error, now } = given;
  const entry = find(queue, key);
  const next = entry?.phase === "starting" ? retryAfterCrash(entry, error, now) : undefined;
  const ended = finish(queue, key, { outcome: crashed(error), now });
  return next === undefined ? ended : replace(ended, key, (entry) => ({ ...entry, crashRetry: next }));
}

/**
 * Give each of `keys`, already ended crashed on `error`, the retry a failed start gets, and say so in the board's log. For a running run whose workspace the board itself closed to start it again (`pool-reseat.ts`), whose
 * start then failed: no pane is left, so a retry cannot open a second workspace beside the first, and a transient failure there must not leave the run for a person (A11-436). A failure that is not transient schedules the
 * ticket's one automatic retry when it has not used it (A11-494), and nothing after that.
 *
 * @param context the board's state and clock
 * @param keys the tickets of the runs whose workspace was closed
 * @param error the error the start failed on
 */
export function retryClosedRun(context: PoolContext, keys: readonly string[], error: unknown): void {
  const at = context.now();
  update(context, (queue) => {
    let next = queue;
    for (const key of keys) next = retryClosedKey(next, key, { error, at });
    return next;
  });
  for (const key of keys) {
    const crashRetryOf = find(context.store.get(), key)?.crashRetry;
    log(`${key}: ${againWords(crashRetryOf, at)}`);
  }
}

/**
 * The queue with the retry of `key` set for `error` at `at`, when `key` ended crashed and has one due.
 * @param queue the queue as it stands
 * @param key the ticket key of the run
 * @param given what the run crashed on, and the time of the retry
 */
function retryClosedKey(queue: Queue, key: string, given: RetryClosedGiven): Queue {
  const entry = find(queue, key);
  const retries = entry?.outcome?.kind === "crashed" ? retryAfterCrash(entry, given.error, given.at) : undefined;
  return retries === undefined ? queue : replace(queue, key, (ended) => ({ ...ended, crashRetry: retries }));
}

/** Where the retries of `entry`, which crashed on `error` at `now`, stand: the transient schedule, or the ticket's one automatic retry for any other crash while it has it left (A11-494). PURE. */
const retryAfterCrash = (entry: Entry, error: unknown, now: number): CrashRetry | undefined =>
  (isTransient(error) || !isFallbackLeft(entry, FAILED_RETRY) ? crashRetryAfter(error, entry.crashRetry, now) : fallbackRetry(entry.crashRetry, now));

/**
 * Whether a run ended crashed and has a retry scheduled whose back-off has passed at `now`. PURE.
 *
 * @param entry the run's entry
 * @param entry.phase the run's phase
 * @param entry.outcome how the run ended
 * @param entry.crashRetry the retry scheduled for the run
 * @param now the current time
 */
const isCrashRetryDue = ({ phase, outcome, crashRetry }: Entry, now: number): boolean =>
  phase === "finished" && outcome?.kind === "crashed" && crashRetry !== undefined && isRetryDue(crashRetry, now);

/**
 * Queue again each crashed run whose back-off has passed, as a person's Retry does, and log the retry on the run's log. The queued run keeps the count of its retries, so this pass makes no third retry: a third transient crash waits for `recoverCrashed` (A11-399). A run a person has
 * dismissed, removed or retried since has no retry left to make. The one automatic retry after a crash that was not transient (A11-494) is logged as a fallback and recorded on the ticket, so it is made once. Called each pass,
 * before the fill that starts it.
 *
 * @param context the board's state and clock
 */
export function retryCrashed(context: PoolContext): void {
  const { now, store } = context;
  const due = store.get().entries.filter((entry) => isCrashRetryDue(entry, now()));
  for (const entry of due) {
    update(context, (queue) => requeueCrashed(queue, entry, now()));
    log(retryLine(entry));
  }
}

/**
 * The crashed run `entry` queued again in `queue` at `now`: on the transient schedule, or as the ticket's one automatic retry, recorded as taken (A11-494). It keeps the count of its retries and loses the time, since a
 * run `retry` leaves as it is would be asked again every pass. PURE.
 */
function requeueCrashed(queue: Queue, entry: Entry, now: number): Queue {
  const { ticket: { key }, crashRetry } = entry;
  const isFallback = crashRetry?.fallback === true;
  const queued = retry(queue, key, { now, why: isFallback ? "fallback" : "crash-retry" });
  return replace(queued, key, (requeued) => ({ ...(isFallback ? withFallback(requeued, FAILED_RETRY) : requeued), crashRetry: { count: crashRetry?.count ?? 0 } }));
}

/** What the board's log says when the crashed run `entry` is queued again: the network retry's number, or, for the one automatic retry, the first line of the crash's reason. PURE. */
function retryLine(entry: Entry): string {
  const { ticket: { key }, crashRetry, outcome } = entry;
  if (crashRetry?.fallback !== true) return `${key} is queued again after its crash on a network error (retry ${crashRetry?.count} of ${CRASH_RETRIES})`;
  return `${key} is queued again once after its crash, whatever the cause: ${outcome?.kind === "crashed" ? outcome.reason.split("\n", 1)[0] : "it crashed"}`;
}
