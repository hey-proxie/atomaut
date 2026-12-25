// @ts-check
/**
 * module: how long a check usually takes, as the board keeps it (HEY-278) -- asked of the code host only for a check that is late, and kept in memory for a day, since one answer takes the host some twenty calls
 */
import type { CodeHost } from "../../plugins/contracts/code-host.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { usualOf } from "./overrun-step.ts";
import type { Kept, AskedCheck } from "./usual-duration.types.ts";
import type { IsTooShort } from "./usual-duration.types.ts";

/** How long an answer is kept. */
export const KEPT_MS = 24 * 60 * 60_000;

const keptBy = new WeakMap<CodeHost, Map<string, Kept>>();

/**
 * The median of the past durations of `check`, in milliseconds, or null when there are too few to say or the code host of `ctx` could not be asked. An answer is kept by the check's name, and two workflows may each have a job of one name: `isTooShort` says which kept answers
 * would have the check stopped, and those are read again for its own job, unless they were read for it.
  * @param context the pool context whose code host is asked
 */
export async function usualDuration(context: PoolContext, check: AskedCheck, isTooShort: IsTooShort): Promise<number | null> {
  const kept = keptFor(context.codeHost);
  const key = JSON.stringify([check.repository, check.name]);
  const held = kept.get(key);
  if (held !== undefined && context.now() - held.at < KEPT_MS && isBelieved(held, check, isTooShort)) return held.usualMs;
  const durations = await context.codeHost.readUsualDurations?.(check.detailsUrl) ?? null;
  if (durations === null) return null;
  const usualMs = usualOf(durations);
  kept.set(key, { usualMs, at: context.now(), readFor: check.detailsUrl });
  return usualMs;
}

/** Whether the answer `held` is good for `check`: it was read for its very job, or it would not have the check stopped, as `isTooShort` says. PURE. */
const isBelieved = (held: Kept, check: AskedCheck, isTooShort: IsTooShort): boolean =>
  held.readFor === check.detailsUrl || held.usualMs === null || !isTooShort(held.usualMs);

/** The answers kept for `codeHost`. */
function keptFor(codeHost: CodeHost): Map<string, Kept> {
  const kept = keptBy.get(codeHost) ?? new Map<string, Kept>();
  keptBy.set(codeHost, kept);
  return kept;
}
