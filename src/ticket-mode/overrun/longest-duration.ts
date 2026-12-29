// @ts-check
/**
 * module: how long a check has taken at its longest, as the board keeps it (HEY-278, HEY-548) -- asked of the code host only for a check that is late, and kept in memory for a day, since one answer can take the host a call for each of a hundred runs
 */
import type { CodeHost } from "../../plugins/contracts/code-host.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { AskedCheck, IsTooShort, Kept } from "./longest-duration.types.ts";
import { longestOf } from "./overrun-step.ts";

/** How long an answer is kept. */
export const KEPT_MS = 24 * 60 * 60_000;

const keptBy = new WeakMap<CodeHost, Map<string, Kept>>();

/**
 * The longest of the past durations of `check`, in milliseconds, or null when there are too few to say or the code host of `context` could not be asked. An answer is kept by the check's job, and by its name for the next job so called. Two workflows may each have a job of one name: `isTooShort` says which answers kept by name
 * would have the check stopped, and those are read again for its own job. What was read for a job is good for it, so two checks of one name that both run long are each read once.
  * @param context the pool context whose code host is asked
 */
export async function longestDuration(context: PoolContext, check: AskedCheck, isTooShort: IsTooShort): Promise<number | null> {
  const held = heldFor(context, check, isTooShort);
  return held === undefined ? readAndKeep(context, check) : held.longestMs;
}

/**
 * The kept answer that is good for `check` by the clock of `context`: the one read for its job, else the one kept by its name when `isTooShort` would not have it stopped.
 * @param context the pool context whose kept answers are looked in
 */
function heldFor(context: PoolContext, check: AskedCheck, isTooShort: IsTooShort): Kept | undefined {
  const kept = keptFor(context.codeHost);
  const fresh = (held: Kept | undefined): Kept | undefined => (held !== undefined && context.now() - held.at < KEPT_MS ? held : undefined);
  const named = fresh(kept.get(nameKeyOf(check)));
  return fresh(kept.get(check.detailsUrl)) ?? (named !== undefined && isBelieved(named, isTooShort) ? named : undefined);
}

/**
 * What the code host of `context` says is the longest duration of `check`, kept for its job and its name, or null when it could not be asked, which is not kept.
 * @param context the pool context whose code host is asked
 */
async function readAndKeep(context: PoolContext, check: AskedCheck): Promise<number | null> {
  const durations = await context.codeHost.readUsualDurations?.(check.detailsUrl) ?? null;
  if (durations === null) return null;
  const answer = { longestMs: longestOf(durations), at: context.now() };
  const kept = keptFor(context.codeHost);
  for (const key of [check.detailsUrl, nameKeyOf(check)]) kept.set(key, answer);
  return answer.longestMs;
}

/** The key an answer for `check` is kept by for the next job of its name. PURE. */
const nameKeyOf = (check: AskedCheck): string => JSON.stringify([check.repository, check.name]);

/** Whether the answer `held`, read for another job of the name, is good: it would not have the check stopped, as `isTooShort` says. PURE. */
const isBelieved = (held: Kept, isTooShort: IsTooShort): boolean => held.longestMs === null || !isTooShort(held.longestMs);

/** The answers kept for `codeHost`. */
function keptFor(codeHost: CodeHost): Map<string, Kept> {
  const kept = keptBy.get(codeHost) ?? new Map<string, Kept>();
  keptBy.set(codeHost, kept);
  return kept;
}
