// @ts-check
import { type Queue, replace } from "../queue-entries-and-outcomes.ts";

/**
 * The ticket `key` has been planned with the blockers `keys` written to the tracker (`pool-plan-blockers.ts`): its blockers are read again before it starts, because `fill` starts no run with unread blockers and the ones it
 * holds were read without the relation; and it waits for each of them to MERGE (`waitMerged`), not to stack on their open pull requests, because a step that needs another ticket's work needs it on the default branch. No keys changes nothing.
 * (`planDone` rebuilds the entry without a `waitMerged`, so the keys are the whole of it.) PURE.
 * @param queue the queue holding the ticket
 * @param key the ticket that was planned
 * @param keys the tickets the plan names as blockers
 */
export function recordPlanBlockers(queue: Queue, key: string, keys: readonly string[]): Queue {
  if (keys.length === 0) return queue;
  return replace(queue, key, ({ blockers: _stale, ...entry }) => ({ ...entry, waitMerged: keys }));
}
