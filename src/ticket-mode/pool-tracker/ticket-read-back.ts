import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";

/** How long the read-back waits before each new try when the tracker cannot be read (A11-361): four reads in all, the last 20 seconds after the first. */
export const READ_BACK_BACKOFF_MS: readonly number[] = [1000, 4000, 15_000];

/**
 * The ticket `key` read from the tracker, tried again after each of {@link READ_BACK_BACKOFF_MS} when the read throws (a fetch that failed says nothing about the ticket). Null when the tracker does not hold it. THROWS the last
 * error when every try failed.
 * @param given the pool's source and its wait
 * @param given.source the tracker the ticket is read from
 * @param given.wait a function that waits the given number of milliseconds
 * @param key the ticket's key
 */
export async function readBack({ source, wait }: PoolContext, key: string): Promise<Ticket | null> {
  for (const delay of READ_BACK_BACKOFF_MS) {
    try {
      return await source.read(key);
    } catch {
      await wait(delay);
    }
  }
  return source.read(key);
}
