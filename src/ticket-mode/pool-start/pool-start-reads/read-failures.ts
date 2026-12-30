// @ts-check
/**
 * A failed read of blockers recorded on the runs it was for, and said in the log when it is new.
 */

import { attempt } from "../../../lib/attempt.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { log, messageOf, update } from "../../pool/pool-state.ts";
import { recordBlockersFailure } from "../../queue/waits/queue-start-reads.ts";
import { retryTime } from "../../queue/waits/start-reads.ts";
import type { KeysReadFailure, ReadFailure } from "./read-failures.types.ts";

/**
 * The first line of what went wrong, as the board says it.
 * @param text the text whose first line is wanted
 */
const firstLine = (text: string): string => text.split("\n", 1)[0];

export const whyOf = (error: unknown): string => firstLine(messageOf(error));

/**
 * Record each failed read on the runs it was for, and say in the log the failures that are new.
 * @param context the pool
 * @param failed the reason each failed key's read failed for
 * @param retryAt when the board asks again
 */
export function recordReadFailures(context: PoolContext, failed: ReadonlyMap<string, string>, retryAt: number): void {
  const before = context.store.get().entries;
  for (const [reason, failedKeys] of groupedByReason(failed)) recordReadFailure(context, { before, keys: failedKeys, reason, retryAt });
}

/**
 * Record why one group of keys failed to read, and say in the log when that is new for any of them.
 * @param context the pool
 * @param failure the failed keys, the reason they failed for, when the board asks again, and the entries before the failures were recorded
 * @param failure.before the entries before the failures were recorded
 * @param failure.keys the failed keys
 * @param failure.reason the first line of why they failed
 * @param failure.retryAt when the board asks again
 */
function recordReadFailure(context: PoolContext, failure: ReadFailure): void {
  const { before, keys, reason, retryAt } = failure;
  const isNew = keys.some((key) => before.find((entry) => entry.ticket.key === key)?.blockersFailure?.error !== reason);
  if (isNew) log(`${keys.join(", ")}: the tracker could not say which tickets block ${keys.length === 1 ? "it" : "them"} (${reason}); the board asks again at ${retryTime(retryAt)}`);
  recordFailure(context, { keys, error: reason, retryAt });
}

/** The keys of `failed` that failed for the same reason (its first line), by reason. PURE. */
function groupedByReason(failed: ReadonlyMap<string, string>): Map<string, string[]> {
  const grouped = new Map<string, string[]>();
  for (const [key, reason] of failed) grouped.set(firstLine(reason), [...(grouped.get(firstLine(reason)) ?? []), key]);
  return grouped;
}

/**
 * Record why a read failed on the runs it was for. A queue that cannot be written is said, and the failure is not recorded: the read is asked again, as it would be.
 * @param context the pool
 * @param failure the read that failed
 * @param failure.keys the keys of the runs the read was for
 * @param failure.error the first line of why the read failed
 * @param failure.retryAt when the board asks again
 */
function recordFailure(context: PoolContext, failure: KeysReadFailure): void {
  const { keys, error, retryAt } = failure;
  const recorded = attempt(() => update(context, (queue) => recordBlockersFailure(queue, keys, { error, retryAt })));
  if (!recorded.ok) log(`${keys.join(", ")}: why their blockers could not be read was not recorded (${whyOf(recorded.error)})`);
}
