// @ts-check
/**
 * The end of a feedback round, read while nothing that watches a run at work acts on it (HEY-83).
 */

import type { PoolContext } from "../../pool/pool-context.types.ts";
import { runPlace } from "../../pool/pool-state.ts";
import { stoppedRound } from "../../pool/standoff/pool-feedback-round-end.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { isAnsweringFeedback } from "../../round-limits/feedback-round-end.ts";
import { end, whileHolding } from "../run-end.ts";

/**
 * A feedback round ended `reviewed` (HEY-83): one that did nothing for a block that stands is a person's, and any other ends on its word.
 * @param context the pool the run is on
 * @param entry the run whose feedback round ended
 */
export const settleFeedbackRound = (context: PoolContext, entry: Entry): Promise<void> => whileHolding(context, entry, async () => {
  const stopped = await stoppedRound(context, entry);
  if (!isUnmoved(context, entry)) return;
  end(context, entry, stopped === null ? { kind: "reviewed", prs: entry.review ?? [] } : { kind: "needs-human", reason: stopped });
});

/**
 * Whether the queue still holds the run as `entry` had it, running, or parked with an outcome file corrected since: not stopped, queued again or ended while its reads ran.
 * @param context the pool the run is on
 * @param entry the run as it was when its reads began
 */
function isUnmoved(context: PoolContext, entry: Entry): boolean {
  const held = context.store.get().entries.find((each) => each.ticket.key === entry.ticket.key);
  return held !== undefined && stateOf(held) === stateOf(entry);
}

/** What of a run says it has not moved: where it is in the queue, its workspace, and when its agent started and it last ended. `entry` is the run. PURE. */
const stateOf = (entry: Entry): string => JSON.stringify([entry.phase, entry.workspace, entry.startedAt, entry.finishedAt]);

/**
 * Whether the end of `entry`'s feedback round is being read now (HEY-83): its worker has said it is done, so nothing that watches a run at work acts on it.
 * @param context the pool
 * @param entry the run whose feedback round is read
 */
export const isRoundBeingChecked = (context: PoolContext, entry: Entry): boolean => isAnsweringFeedback(entry) && context.attaching.has(runPlace(context, entry).name);
