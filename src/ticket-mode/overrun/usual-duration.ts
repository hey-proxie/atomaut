// @ts-check
/**
 * module: how long a check usually takes, as the board keeps it (HEY-278) -- asked of the code host only for a check that is late, and kept in memory for a day, since one answer takes the host some twenty calls
 */
import type { CodeHost } from "../../plugins/contracts/code-host.ts";
import type { PoolContext } from "../pool-context.ts";
import { usualOf } from "./overrun-step.ts";

/** How long an answer is kept. */
export const KEPT_MS = 24 * 60 * 60_000;

/** An answer, and when it was read (epoch milliseconds). */
type Kept = Readonly<{ usualMs: number | null; at: number }>;

const keptBy = new WeakMap<CodeHost, Map<string, Kept>>();

/** A check in progress that has an address to ask about, and the repository it runs in. */
export type AskedCheck = Readonly<{ repository: string; name: string; detailsUrl: string }>;

/** The median of the past durations of `check`, in milliseconds, or null when there are too few to say or the code host of `ctx` could not be asked. "Could not ask" is not kept: the next watch asks again. */
export async function usualDuration(ctx: PoolContext, check: AskedCheck): Promise<number | null> {
  const kept = keptFor(ctx.codeHost);
  const key = JSON.stringify([check.repository, check.name]);
  const held = kept.get(key);
  if (held !== undefined && ctx.now() - held.at < KEPT_MS) return held.usualMs;
  const durations = await ctx.codeHost.readUsualDurations?.(check.detailsUrl) ?? null;
  if (durations === null) return null;
  const usualMs = usualOf(durations);
  kept.set(key, { usualMs, at: ctx.now() });
  return usualMs;
}

/** The answers kept for `codeHost`. */
function keptFor(codeHost: CodeHost): Map<string, Kept> {
  const kept = keptBy.get(codeHost) ?? new Map<string, Kept>();
  keptBy.set(codeHost, kept);
  return kept;
}
