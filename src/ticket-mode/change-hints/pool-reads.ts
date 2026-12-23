// @ts-check
/**
 * The board's side of a change hint: what it holds open, and the reads it makes for it (HEY-287).
 */
import { boardPullsOf } from "../kept-pulls.ts";
import type { PoolContext } from "../pool-context.ts";
import { startGreenReviewersOf } from "../pool-reviewers.ts";
import { recordPullStandingNow } from "../pull-merges/sweep.ts";
import type { HeldPull, HintedReads } from "./read-requests.ts";

/**
 * The reads of `ctx` for hints. A read drops what the code host remembers first, so it is a fresh one, and drops all of it before the first look, so the looks share one query.
 * @param ctx the pool
 */
export function hintedReadsOf(ctx: PoolContext): HintedReads {
  return { openPulls: () => openPullsOf(ctx), recordStanding: (url) => recordStanding(ctx, url), readPulls: (urls) => readPulls(ctx, urls) };
}

/**
 * The pull requests the board holds open, each with its heads on record.
 * @param ctx the pool
 */
const openPullsOf = (ctx: PoolContext): HeldPull[] => boardPullsOf(ctx.store.get(), ctx.settledPulls).map(({ url }) => ({ url, heads: headsOf(ctx, url) }));

/**
 * The head commits the board has on record for the pull request at `url`, read from nothing but memory: what the code host last read, and what each run's pull request was at when the run ended.
 * @param ctx the pool
 * @param url the pull request's address
 */
function headsOf(ctx: PoolContext, url: string): string[] {
  const ended = ctx.store.get().entries.flatMap((entry) => entry.outcomeHeads?.[url] ?? []);
  const read = ctx.codeHost.peekReviewState?.(url)?.head;
  return read === undefined ? ended : [...ended, read];
}

/**
 * Records how the closed or reopened pull request at `url` stands.
 * @param ctx the pool
 * @param url the pull request's address
 */
async function recordStanding(ctx: PoolContext, url: string): Promise<void> {
  ctx.codeHost.refreshPull?.(url);
  await recordPullStandingNow(ctx, url);
}

/**
 * Looks at the green heads of the pull requests at `urls`, fresh.
 * @param ctx the pool
 * @param urls the pull requests' addresses
 */
async function readPulls(ctx: PoolContext, urls: readonly string[]): Promise<void> {
  for (const url of urls) ctx.codeHost.refreshPull?.(url);
  await startGreenReviewersOf(ctx, urls);
}
