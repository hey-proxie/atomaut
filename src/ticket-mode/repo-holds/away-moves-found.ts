// @ts-check
/**
 * HEY-392: the open pull requests the code host named for each run the board cannot push for, as `away-moves.ts` last read them, so `moved-signals.ts` can say why the run was not moved.
 */
import type { PoolContext } from "../pool/pool-context.types.ts";

/** The pull requests' addresses, by the pool's queue and the ticket's key. */
const found = new WeakMap<PoolContext["store"], Map<string, string>>();

/**
 * Keep what the code host named for `key`, or forget it when it named none.
 *
 * @param store the pool's queue
 * @param key the ticket's key
 * @param urls the open pull requests
 */
export function noteOpenPulls(store: PoolContext["store"], key: string, urls: readonly string[]): void {
  const record = found.get(store) ?? new Map<string, string>();
  found.set(store, record);
  if (urls.length === 0) record.delete(key);
  else record.set(key, urls.join(", "));
}

/**
 * The open pull requests last named for `key`, or undefined when none were.
 *
 * @param store the pool's queue
 * @param key the ticket's key
 */
export const openPullsOf = (store: PoolContext["store"], key: string): string | undefined => found.get(store)?.get(key);
