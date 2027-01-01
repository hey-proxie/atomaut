// @ts-check
/**
 * The board's side of a change hint: what it holds open, and the reads it makes for it (HEY-287).
 */
import { attempt } from "../../lib/attempt.ts";
import { hasFeatures } from "../../plugins/has-features.ts";
import { isSamePull, repositorySlugOf } from "../board-view/pull-url.ts";
import { lookAtFollowed } from "../followed-pulls/look.ts";
import { loadFollowed } from "../followed-pulls/store.ts";
import type { FollowedPull } from "../followed-pulls/store.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { runPlace } from "../pool/pool-state.ts";
import { underWay } from "../pool/work-under-way.ts";
import { startGreenReviewersOf } from "../pool-reviewers/pool-reviewers/green-head-pass.ts";
import { watchFeedback } from "../pool-watch/feedback-watch.ts";
import { recordPullStandingNow } from "../pull-merges/sweep.ts";
import { boardPullsOf } from "../pull-reading/kept-pulls.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { PoolReads } from "./pool-reads.types.ts";
import type { HeldPull } from "./read-requests.types.ts";

/**
 * The reads of `ctx` for hints. A read drops what the code host remembers first, so it is a fresh one, and drops all of it before the first look, so the looks share one query.
 * @param context the pool
 */
export function hintedReadsOf(context: PoolContext): PoolReads {
  const standing = (url: string): Promise<void> => underWay(context, `a hinted read of how ${url} stands`, recordStanding(context, url));
  const pulls = (urls: readonly string[]): Promise<void> => underWay(context, `a hinted read of ${urls.join(", ")}`, readPulls(context, urls));
  return { openPulls: () => openPullsOf(context), recordStanding: standing, readPulls: pulls, listening: listeningOf(context) };
}

/**
 * What a listener needs of the pool, or undefined when the code host cannot listen.
 * @param context the pool
 */
function listeningOf(context: PoolContext): PoolReads["listening"] {
  const { codeHost } = context;
  if (!hasFeatures(codeHost, "listenToPull")) return undefined;
  return { listen: (url, listener) => codeHost.listenToPull(url, listener), pulls: () => newestPullsOf(context) };
}

/**
 * When a run last moved: its finish, else its start, else its queueing.
 * @param entry the run
 */
const at = (entry: Entry): number => entry.finishedAt ?? entry.startedAt ?? entry.queuedAt;

/**
 * The open pull requests of the board's runs, the newest run's first.
 * @param context the pool
 */
function newestPullsOf(context: PoolContext): string[] {
  const queue = context.store.get();
  return boardPullsOf({ ...queue, entries: queue.entries.toSorted((a, b) => at(b) - at(a)) }, context.settledPulls).map(({ url }) => url);
}

/**
 * The pull requests the board holds open, its runs' and the ones a person handed it, each with its heads on record.
 * @param context the pool
 */
const openPullsOf = (context: PoolContext): HeldPull[] =>
  [...boardPullsOf(context.store.get(), context.settledPulls), ...followedOf(context)].map(({ url }) => ({ url, heads: headsOf(context, url) }));

/**
 * The followed pull requests, or none when their record cannot be read: a hint about a run's pull request is then still taken, and the sweep's look says the failure.
 * @param context the pool
 */
function followedOf(context: PoolContext): readonly FollowedPull[] {
  const read = attempt(() => loadFollowed(context.settings.stateDir));
  return read.ok ? read.value : [];
}

/**
 * The head commits the board has on record for the pull request at `url`, read from nothing but memory: what the code host last read, and what each run's pull request was at when the run ended.
 * @param context the pool
 * @param url the pull request's address
 */
function headsOf(context: PoolContext, url: string): string[] {
  const ended = context.store.get().entries.flatMap((entry) => entry.outcomeHeads?.[url] ?? []);
  const read = context.codeHost.peekReviewState?.(url)?.head;
  return read === undefined ? ended : [...ended, read];
}

/**
 * Records how the closed or reopened pull request at `url` stands.
 * @param context the pool
 * @param url the pull request's address
 */
async function recordStanding(context: PoolContext, url: string): Promise<void> {
  context.codeHost.refreshPull?.(url, { fromEvent: true });
  watchHoldersAtOnce(context, url);
  await recordPullStandingNow(context, url);
}

/**
 * Has the watch read each running run that opened the pull request at `url` in a pass asked for now, inside its minute (HEY-530): a merge may end the run's wait.
 * @param context the pool
 * @param url the pull request's address
 */
function watchHoldersAtOnce(context: PoolContext, url: string): void {
  const holders = context.store.get().entries.filter((entry) => entry.phase === "running" && (entry.opened ?? []).some((pull) => isSamePull(pull.url, url)));
  for (const entry of holders) context.pullReadAt.delete(runPlace(context, entry).name);
  if (holders.length > 0) context.wake.run();
}

/**
 * Looks at the green heads of the pull requests at `urls`, fresh, and then reads the feedback of their repository.
 * @param context the pool
 * @param urls pull requests' addresses, all of one repository
 */
async function readPulls(context: PoolContext, urls: readonly string[]): Promise<void> {
  try {
    await lookFresh(context, urls);
  } finally {
    await watchFeedback(context, repositorySlugOf(urls[0]) ?? undefined);
  }
}

/**
 * Drops what was read of the pull requests at `urls`, then looks at their green heads, and at the ones among them a person handed the board.
 * @param context the pool
 * @param urls the pull requests' addresses
 */
async function lookFresh(context: PoolContext, urls: readonly string[]): Promise<void> {
  for (const url of urls) context.codeHost.refreshPull?.(url, { fromEvent: true });
  await startGreenReviewersOf(context, urls);
  await lookAtFollowed(context, urls);
}
