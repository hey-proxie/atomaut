// @ts-check

import { isNetworkUpSince } from "../outside-calls/call-outcomes.ts";
import { isRecoveryDue as crashRecoveryDue, recentRestarts, RECOVERY_RESTARTS, restartFreeAt } from "../outside-calls/crash-retry.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, update } from "../pool/pool-state.ts";
import { retry } from "../queue/person-actions/queue-retry.ts";
import { retryRefusal } from "../queue/person-actions/queue-retry-refusal.ts";
import { type Entry, replace, SETTLED } from "../queue/queue-entries-and-outcomes.ts";

/**
 * Whether a run ended crashed with a recovery whose earliest start has passed at `now`, the day's bound leaves it a restart, and its ticket is not completed or closed in the tracker. PURE.
 * @param entry the queue entry to judge
 * @param entry.phase the run's phase, which must be finished
 * @param entry.outcome how the run ended
 * @param entry.crashRetry the run's crash retries and recovery, if it has any
 * @param entry.trackerState the ticket's state in the tracker
 * @param now the current time, in milliseconds
 */
const isRecoveryDue = ({ phase, outcome, crashRetry, trackerState = "" }: Entry, now: number): boolean =>
  phase === "finished" && outcome?.kind === "crashed" && !SETTLED.has(trackerState) && crashRetry !== undefined && crashRecoveryDue(crashRetry, now) && restartFreeAt(crashRetry.recovery, now) === undefined;

/**
 * Queue again each crashed run whose recovery is due, as a person's Retry does, once the board's own calls to Linear and GitHub work again after the run's crash (`isNetworkUpSince`), and log it on the run's log. The queued run keeps its
 * count and the restarts of the window, and carries no earliest start, so a further transient crash waits for the next back-off. A run whose ticket was completed or closed meanwhile, or that a person has retried, dismissed or removed
 * since, is left as it is. Called each pass, after `retryCrashed` and before the fill that starts the run.
 * A run that crashed on nothing but network errors has no reason of its own to stay stopped.
 * @param context the pool's context, with its clock, queue store and the record of its calls
 */
export function recoverCrashed(context: PoolContext): void {
  const { now, store, calls } = context;
  const canStart = (entry: Entry): boolean => isRecoveryDue(entry, now()) && retryRefusal(entry) === null && isNetworkUpSince(calls, entry.finishedAt ?? Infinity);
  const due = store.get().entries.flatMap((entry) => (entry.crashRetry !== undefined && canStart(entry) ? { key: entry.ticket.key, retries: entry.crashRetry } : []));
  for (const { key, retries } of due) queueRecoveredRun(context, key, retries);
}

/**
 * Queue one crashed run again, keeping its count and the restarts of the window (see `recoverCrashed`).
 * @param context the pool's context
 * @param key the ticket's key
 * @param retries the run's crash retries and recovery
 */
function queueRecoveredRun(context: PoolContext, key: string, retries: NonNullable<Entry["crashRetry"]>): void {
  const at = context.now();
  const restarts = [...recentRestarts(retries.recovery, at), at];
  update(context, (queue) => replace(retry(queue, key, { now: at, why: "network-recovered" }), key, (entry) => ({ ...entry, crashRetry: { count: retries.count, recovery: { restarts } } })));
  log(`${key} is queued again now its network calls succeed (restart ${restarts.length} of ${RECOVERY_RESTARTS} in 24 h)`);
}
