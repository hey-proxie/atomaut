// @ts-check
/**
 * module: how long a check has taken at its longest, as the board keeps it (HEY-278, HEY-548) -- asked of the code host only for a check that is late, and kept in memory for a day, since one answer takes the host up to some thirty calls
 */
import type { CodeHost } from "../../plugins/contracts/code-host.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { longestOf } from "./overrun-step.ts";
import type { AskedCheck, IsTooShort, Kept } from "./longest-duration.types.ts";

/** How long an answer is kept. */
export const KEPT_MS = 24 * 60 * 60_000;

const keptBy = new WeakMap<CodeHost, Map<string, Kept>>();

/**
 * The longest of the past durations of `check`, in milliseconds, or null when there are too few to say or the code host of `ctx` could not be asked. An answer is kept by the check's job, and by its name for the next job so called. Two workflows may each have a job of one name: `isTooShort` says which answers kept by name
 * would have the check stopped, and those are read again for its own job. What was read for a job is good for it, so two checks of one name that both run long are each read once.
  * @param context the pool context whose code host is asked
 */
export async function longestDuration(context: PoolContext, check: AskedCheck, isTooShort: IsTooShort): Promise<number | null> {
  const kept = keptFor(context.codeHost);
  const key = JSON.stringify([check.repository, check.name]);
  const fresh = (held: Kept | undefined): Kept | undefined => (held !== undefined && context.now() - held.at < KEPT_MS ? held : undefined);
  const own = fresh(kept.get(check.detailsUrl));
  if (own !== undefined) return own.longestMs;
  const named = fresh(kept.get(key));
  if (named !== undefined && isBelieved(named, isTooShort)) return named.longestMs;
  const durations = await context.codeHost.readUsualDurations?.(check.detailsUrl) ?? null;
  if (durations === null) return null;
  const answer = { longestMs: longestOf(durations), at: context.now() };
  kept.set(check.detailsUrl, answer);
  kept.set(key, answer);
  return answer.longestMs;
}

/** Whether the answer `held`, read for another job of the name, is good: it would not have the check stopped, as `isTooShort` says. PURE. */
const isBelieved = (held: Kept, isTooShort: IsTooShort): boolean => held.longestMs === null || !isTooShort(held.longestMs);

/** The answers kept for `codeHost`. */
function keptFor(codeHost: CodeHost): Map<string, Kept> {
  const kept = keptBy.get(codeHost) ?? new Map<string, Kept>();
  keptBy.set(codeHost, kept);
  return kept;
}
