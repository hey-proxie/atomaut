// @ts-check
import { isParked } from "../../board-view/waits/crashed-blockers.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { type Entry, find, type Queue, replace, SETTLED } from "../queue-entries-and-outcomes.ts";
import { logEvent } from "../run-log.ts";
import { isRoundBelow } from "../steps/queue-stacked-step.ts";

/**
 * Queues again the step a conflict round held back, once that round has pushed: the stashed step replaces the round's entry, keeping the rounds the board started since.
 */

/** The outcomes of a finished run that are a pull request the round pushed to: the next step is queued again after them. */
const PUSHED: ReadonlySet<string> = new Set(["ready-pr", "reviewed"]);

/**
 * Whether a round ended on a pull request, with its workspace closed, and its ticket is not settled by the tracker: it pushed, and the step it held back is still wanted. PURE.
 * @param entry the run's board entry
 */
const hasPushed = (entry: Entry): boolean => entry.phase === "finished" && !isParked(entry) && !SETTLED.has(entry.trackerState ?? "") && PUSHED.has(entry.outcome?.kind ?? "");

/**
 * Queue the step a finished round held back again, when the round has pushed. Written only when it changes the queue.
 * @param context the pool's context
 * @param key the ticket's key
 */
export function restoreStep(context: PoolContext, key: string): void {
  const held = context.store.get();
  const restored = restoreAfterRound(held, key, context.now());
  if (restored !== held) context.store.set(restored);
}

/**
 * Queue the step a conflict round held back again, once the round has pushed: the entry that holds `afterRound`, is finished with no workspace, and ended on a pull request (`ready-pr` or `reviewed`) is replaced by the stashed
 * entry, queued at `now`, which keeps the rounds the board has started since a person approved so the cap still bounds them. A round that ended asking a person keeps the step waiting.
 * What the conflict round counted of the pull requests' conflicts is kept with it: the step it held back was queued before them. PURE.
 * @param queue the queue to change
 * @param key the ticket's key
 * @param now the time the step is queued again
 */
export function restoreAfterRound(queue: Queue, key: string, now: number): Queue {
  const entry = find(queue, key);
  if (entry?.afterRound === undefined || !hasPushed(entry)) return queue;
  const stashed = entry.afterRound;
  const rounds = entry.rounds ?? stashed.rounds;
  const conflicts = { ...(entry.conflictRounds !== undefined && { conflictRounds: entry.conflictRounds }), ...(entry.conflictBase !== undefined && { conflictBase: entry.conflictBase }) };
  const restored = replace(queue, key, () => ({ ...stashed, ...(rounds !== undefined && { rounds }), ...conflicts, queuedAt: now }));
  return logEvent(restored, key, { at: now, body: { kind: "requeued", why: isRoundBelow(entry, stashed) ? "step-round" : "conflict-round" } });
}
