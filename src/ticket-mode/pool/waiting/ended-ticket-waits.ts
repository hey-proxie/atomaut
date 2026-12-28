// @ts-check
/** module: the queued ticket waits that the worker's own deadline ends (HEY-557), and the removal of the relation the board made for them */
import { attemptAsync } from "../../../lib/attempt.ts";
import { blockersOf, hasTicketWaitEnded } from "../../board-view/waits-on.ts";
import { isSameKey, releaseWait } from "../../queue/queue-blocker-wait.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import type { PoolContext } from "../pool-context.types.ts";
import { log, messageOf, update } from "../pool-state.ts";
import type { ExpiredWait, WaitRelation } from "./pool-ticket-wait.types.ts";

/**
 * The queued stopped runs whose deadline has passed, a run held back by a cycle round included, each with the tickets it still waits on. A ticket last read as completed, canceled or a duplicate ended its wait by itself, so it is not among them.
 * @param entries the queue's entries
 * @param now the time, in ms
 */
export function expiredWaitsOf(entries: readonly Entry[], now: number): ExpiredWait[] {
  return entries.flatMap((entry) => {
    const target = entry.cycleRound?.before ?? entry;
    const stopped = target.stoppedForBlocker;
    if (target.phase !== "queued" || stopped?.until === undefined || now < stopped.until) return [];
    const keys = stillWaited(target, stopped.keys);
    return keys.length === 0 ? [] : { key: entry.ticket.key, keys, recorded: stopped.recorded ?? [] };
  });
}

/** The keys of `keys` whose ticket, as last read on the run `entry`, has not ended the wait on it. PURE. */
function stillWaited(entry: Entry, keys: readonly string[]): string[] {
  const ended = blockersOf(entry).filter(({ state }) => hasTicketWaitEnded(state));
  return keys.filter((waited) => ended.every(({ key }) => !isSameKey(key, waited)));
}

/**
 * End a wait whose deadline has passed: the relations the board made for it are removed from the tracker, and the run no longer waits on any of its tickets, whatever their state. The tickets' states are not read, so a tracker that cannot be read does not delay the start.
 * @param context the pool's context: its clock, queue store and tracker source
 * @param wait the run's key, the tickets it waits on, and those whose relation the board made
 */
export async function releaseExpiredWait(context: PoolContext, wait: ExpiredWait): Promise<void> {
  const { key, keys, recorded } = wait;
  const unremoved: string[] = [];
  const own = keys.filter((waited) => recorded.some((made) => isSameKey(made, waited)));
  for (const blocker of own) {
    if (!await isRemoved(context, { blocker, waiter: key })) unremoved.push(blocker);
  }
  update(context, (queue) => releaseWait(queue, { key, blockers: keys, by: "deadline", unremoved, now: context.now() }));
  log(`${key}: the deadline its worker gave has passed, so it no longer waits on ${keys.join(", ")}`);
}

/** Whether the tracker of `context` no longer has the relation that `blocker` blocks `waiter`; when it cannot or will not remove it, the log says so. */
async function isRemoved(context: PoolContext, { blocker, waiter }: WaitRelation): Promise<boolean> {
  const { source } = context;
  const left = `so the relation "${blocker} blocks ${waiter}" is still in the tracker`;
  if (source.unlink === undefined) {
    log(`${waiter}: this tracker cannot remove a relation, ${left}`);
    return false;
  }
  const removed = await attemptAsync(() => source.unlink?.(blocker, waiter, "blocks"));
  if (!removed.ok) log(`${waiter}: the tracker refused to remove a relation (${messageOf(removed.error)}), ${left}`);
  return removed.ok;
}
