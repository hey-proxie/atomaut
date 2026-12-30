// @ts-check
/** module: the "blocks" relations of a worker's wait on a ticket in the tracker: writing them, telling which of them the board made (HEY-557), and removing them */
import { attemptAsync } from "../../../lib/attempt.ts";
import type { Blocker } from "../../../plugins/contracts/tracker-records.types.ts";
import { isSameKey } from "../../queue/waits/queue-blocker-wait.ts";
import type { BlockerWait } from "../../queue/waits/queue-blocker-wait.types.ts";
import type { PoolContext } from "../pool-context.types.ts";
import { log, messageOf } from "../pool-state.ts";
import type { BlockedTicket, ExpiredWait, WaitRelation } from "./pool-ticket-wait.types.ts";

/** The tickets of `keys` that the blockers `listed` did not name before the board recorded them (HEY-248): the relation is the board's own. PURE. */
const relationsMadeBy = (keys: readonly string[], listed: readonly Blocker[] | undefined): string[] => keys.filter((waited) => (listed ?? []).every((blocker) => !isSameKey(blocker.key, waited)));

/**
 * Record in the tracker that each of `keys` blocks ticket `key`, and answer those whose relation the board made itself (HEY-557). A tracker that has `link` says so for each. One without it takes them all at once, and the ones `listed` did not name are the board's.
 * @param context the pool's context
 * @param blocked the ticket that is blocked
 * @param blocked.key its key
 * @param blocked.keys the tickets that block it
 * @param blocked.listed its blockers as last read before the stop
 */
export async function blockInTracker(context: PoolContext, { key, keys, listed }: BlockedTicket): Promise<string[]> {
  if (context.source.link === undefined) return blockAtOnce(context, { key, keys, listed });
  const before = await blockersNow(context, key);
  const made: string[] = [];
  for (const blocker of keys) if (await didLinkNew(context, { blocker, waiter: key }, before)) made.push(blocker);
  return made;
}

/**
 * {@link blockInTracker} for a tracker with no `link`: it takes them all at once, and after a refusal only those it lists all the same are claimed.
 * @param context the pool's context
 * @param blocked the ticket that is blocked
 * @param blocked.key its key
 * @param blocked.keys the tickets that block it
 * @param blocked.listed its blockers as last read before the stop
 */
async function blockAtOnce(context: PoolContext, { key, keys, listed }: BlockedTicket): Promise<string[]> {
  const unlisted = relationsMadeBy(keys, listed);
  if (await addBlockers(context, key, keys)) return unlisted;
  const written = await blockersNow(context, key);
  return written === null ? [] : unlisted.filter((blocker) => relationsMadeBy([blocker], written).length === 0);
}

/** The blockers the tracker of `context` lists for `key` now, or null when it cannot say. */
async function blockersNow(context: PoolContext, key: string): Promise<readonly Blocker[] | null> {
  const { source } = context;
  const read = await attemptAsync(async () => (await source.blockers?.([key])) ?? null);
  return read.ok && read.value !== null ? (read.value.get(key) ?? []) : null;
}

/**
 * Relate the two in the tracker, and whether that made a relation that was not there. A `link` that throws may still have written it: it is the board's when `before`, read just ahead of it, did not list it, and nothing is claimed when that read failed too, so a person's relation is never removed for the board's.
 * @param context the pool's context
 * @param relation the two tickets
 * @param relation.blocker the ticket that blocks
 * @param relation.waiter the ticket it blocks
 * @param before the waiter's blockers as read before the call, or null when they could not be read
 */
async function didLinkNew(context: PoolContext, { blocker, waiter }: WaitRelation, before: readonly Blocker[] | null): Promise<boolean> {
  const { source } = context;
  const linked = await attemptAsync(() => source.link?.(blocker, waiter, "blocks"));
  if (linked.ok) return linked.value?.added === true;
  logRefusal(waiter, blocker, linked.error);
  return before !== null && relationsMadeBy([blocker], before).length > 0;
}

/** Say that the tracker refused, with `error`, to record that `named` blocks `key`: the stop's own record holds the run all the same. */
function logRefusal(key: string, named: string, error: unknown): void {
  log(`${key}: the tracker refused to record that ${named} blocks it (${messageOf(error)}), so the board alone holds it behind ${named}`);
}

/**
 * Record in the tracker that each of `keys` blocks ticket `key`. A tracker that cannot, or refuses, is said in the log: the stop's own record holds the run behind them all the same.
 * @param context the pool's context
 * @param key the ticket that is blocked
 * @param keys the tickets that block it
 * @returns false when the tracker refused, so some of them may not be written
 */
async function addBlockers(context: PoolContext, key: string, keys: readonly string[]): Promise<boolean> {
  const { source } = context;
  const named = keys.join(", ");
  if (source.addBlockers === undefined) {
    log(`${key}: this tracker cannot record that ${named} blocks it, so the board alone holds it behind ${named}`);
    return false;
  }
  const recorded = await attemptAsync(() => source.addBlockers?.(key, keys));
  if (!recorded.ok) logRefusal(key, named, recorded.error);
  return recorded.ok;
}

/**
 * Remove from the tracker the relations of `keys` that the board made itself (`recorded`), and answer those that are still there. A relation a person made is not among them.
 * @param context the pool's context
 * @param wait the run's key, the tickets it stops waiting on, and those whose relation the board made
 */
export async function removeOwnRelations(context: PoolContext, wait: ExpiredWait): Promise<string[]> {
  const { key, keys, recorded } = wait;
  const own = keys.filter((waited) => recorded.some((made) => isSameKey(made, waited)));
  const unremoved: string[] = [];
  for (const blocker of own) {
    if (!await wasRemoved(context, { blocker, waiter: key })) unremoved.push(blocker);
  }
  return unremoved;
}

/** Remove from the tracker of `context` the relation that `blocker` blocks `waiter`, and answer whether it is gone; when the tracker cannot or will not remove it, the log says so. */
async function wasRemoved(context: PoolContext, { blocker, waiter }: WaitRelation): Promise<boolean> {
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

/** What a queued run waits for of each ticket of `keys`, as the log and the cycle comment say it: done, or the pull request `pullWaits` names. PURE. */
export const awaitedWords = ({ keys, pullWaits }: Pick<BlockerWait, "keys" | "pullWaits">): string =>
  keys.map((waited) => (pullWaits?.[waited] === undefined ? `${waited} is done` : `${waited} has ${pullWaits[waited].until} a pull request`)).join(" and ");
