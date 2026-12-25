// @ts-check
/**
 * The board's side of a change hint: what it holds open, and the reads it makes for it (HEY-287).
 */
import { attempt } from "../../lib/attempt.ts";
import { repositorySlugOf } from "../board-view/pull-url.ts";
import { lookAtFollowed } from "../followed-pulls/look.ts";
import { type FollowedPull, loadFollowed } from "../followed-pulls/store.ts";
import { boardPullsOf } from "../pull-reading/kept-pulls.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { startGreenReviewersOf } from "../pool-reviewers/pool-reviewers.ts";
import { watchFeedback } from "../pool-watch/pool-watch.ts";
import { recordPullStandingNow } from "../pull-merges/sweep.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { ListenSourceDeps } from "./listen-source.ts";
import type { HeldPull, HintedReads } from "./read-requests.ts";

/** The board's reads for hints, and what a listener needs of it, where the code host can listen. */
export type PoolReads = HintedReads & Readonly<{ listening?: Pick<ListenSourceDeps, "listen" | "pulls"> }>;

/**
 * The reads of `ctx` for hints. A read drops what the code host remembers first, so it is a fresh one, and drops all of it before the first look, so the looks share one query.
 * @param ctx the pool
 */
export function hintedReadsOf(ctx: PoolContext): PoolReads {
  return { openPulls: () => openPullsOf(ctx), recordStanding: (url) => recordStanding(ctx, url), readPulls: (urls) => readPulls(ctx, urls), listening: listeningOf(ctx) };
}

/**
 * What a listener needs of the pool, or undefined when the code host cannot listen.
 * @param ctx the pool
 */
function listeningOf(ctx: PoolContext): PoolReads["listening"] {
  const { codeHost } = ctx;
  if (codeHost.listenToPull === undefined) return undefined;
  return { listen: (url, listener) => codeHost.listenToPull!(url, listener), pulls: () => newestPullsOf(ctx) };
}

/**
 * The open pull requests of the board's runs, the newest run's first.
 * @param ctx the pool
 */
function newestPullsOf(ctx: PoolContext): string[] {
  const queue = ctx.store.get();
  const at = (entry: Entry): number => entry.finishedAt ?? entry.startedAt ?? entry.queuedAt;
  return boardPullsOf({ ...queue, entries: queue.entries.toSorted((a, b) => at(b) - at(a)) }, ctx.settledPulls).map(({ url }) => url);
}

/**
 * The pull requests the board holds open, its runs' and the ones a person handed it, each with its heads on record.
 * @param ctx the pool
 */
const openPullsOf = (ctx: PoolContext): HeldPull[] =>
  [...boardPullsOf(ctx.store.get(), ctx.settledPulls), ...followedOf(ctx)].map(({ url }) => ({ url, heads: headsOf(ctx, url) }));

/**
 * The followed pull requests, or none when their record cannot be read: a hint about a run's pull request is then still taken, and the sweep's look says the failure.
 * @param ctx the pool
 */
function followedOf(ctx: PoolContext): readonly FollowedPull[] {
  const read = attempt(() => loadFollowed(ctx.settings.stateDir));
  return read.ok ? read.value : [];
}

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
 * Looks at the green heads of the pull requests at `urls`, fresh, and then reads the feedback of their repository.
 * @param ctx the pool
 * @param urls pull requests' addresses, all of one repository
 */
async function readPulls(ctx: PoolContext, urls: readonly string[]): Promise<void> {
  try {
    await lookFresh(ctx, urls);
  } finally {
    await watchFeedback(ctx, repositorySlugOf(urls[0]) ?? undefined);
  }
}

/**
 * Drops what was read of the pull requests at `urls`, then looks at their green heads, and at the ones among them a person handed the board.
 * @param ctx the pool
 * @param urls the pull requests' addresses
 */
async function lookFresh(ctx: PoolContext, urls: readonly string[]): Promise<void> {
  for (const url of urls) ctx.codeHost.refreshPull?.(url);
  await startGreenReviewersOf(ctx, urls);
  await lookAtFollowed(ctx, urls);
}
