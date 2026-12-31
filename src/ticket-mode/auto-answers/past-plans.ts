// @ts-check
/** module: the plans of the tickets reviewers asked about, for the set the replay scores (HEY-622): each ticket's current plan, read as the live gate reads it */
import type { PoolContext } from "../pool/pool-context.types.ts";
import { readCurrentPlanText } from "../pool-ticket-text/pool-ticket-text.ts";

/**
 * Each of `keys`' current plan, or null when this host holds none it can read: one unreadable plan leaves its own ask out, never the whole set.
 * @param context the pool's context, whose settings say where the plans are
 * @param keys the tickets' keys
 */
export async function currentPlansOf(context: PoolContext, keys: readonly string[]): Promise<ReadonlyMap<string, string | null>> {
  const plans = new Map<string, string | null>();
  const once = new Set(keys);
  for (const key of once) plans.set(key, await currentPlanOrNull(context, key));
  return plans;
}

async function currentPlanOrNull(context: PoolContext, key: string): Promise<string | null> {
  try {
    return await readCurrentPlanText(context, key);
  } catch {
    return null;
  }
}
