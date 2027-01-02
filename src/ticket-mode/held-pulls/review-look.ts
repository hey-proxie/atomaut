// @ts-check
/**
 * module: a look every 30 s for requested changes no round answers yet (HEY-679), so a round is queued within a minute of its review with no code host event. It reads only the open pull requests of finished runs.
 */
import { attemptAsync } from "../../lib/attempt.ts";
import type { Review, ReviewState } from "../../plugins/contracts/code-host/review.types.ts";
import { isWatched } from "../board-view/pull-status-and-notes/pull-watch.ts";
import { openPulls } from "../board-view/view-types-and-filters.ts";
import { recordedHolds } from "../merge-holds/store.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log } from "../pool/pool-state.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { AskedAt, NoRound, PullOfRun, QueuedRound, RepositoryWatch, SeenReview } from "./index.types.ts";
import { roundOwed } from "./round-owed.ts";
import { causeWords } from "./waits-for.ts";

/** How often the look is made. */
export const REVIEW_LOOK_MS = 30_000;

/**
 * How many pull requests one look has read anew. A code host may answer from a list read minutes ago, so a review with no event is seen only by asking for its pull request. GitHub takes 1 point for each, so a look spends at most 1,200 points an hour; past this many open pull requests they take turns.
 */
export const MAX_REFRESHES = 10;

/** How many looks have the feedback watch read for one review. */
const MAX_WATCHES = 3;

/** How long after a review a pull request with no round has its reason said on the log. */
export const ROUND_OWED_MS = 60_000;

const SEEN = new WeakMap<object, Map<string, SeenReview>>();

/** When each pull request was last read anew, by the board's context. */
const REFRESHED = new WeakMap<object, Map<string, number>>();

/** The review asking for changes on `url` at `head` that a look of `context` saw, if one did. */
export function reviewSeen(context: object, url: string, head: string | undefined): SeenReview | undefined {
  const seen = SEEN.get(context)?.get(url);
  return seen?.head === head ? seen : undefined;
}

/**
 * Read each open pull request of the finished runs of `context` a review can send back, have `watch` read the repository of each whose requested changes no round answers, and say on the log why one still has none a minute after its review.
 * @param context the board's pool context
 * @param watch the feedback watch of one repository
 */
export async function lookForReviews(context: PoolContext, watch: RepositoryWatch): Promise<void> {
  const owing: PullOfRun[] = [];
  const pulls = awaited(context.store.get().entries);
  refreshStalest(context, pulls);
  for (const pull of pulls) {
    if (await isAsking(context, pull.url) && owed(context, pull) !== null) owing.push(pull);
  }
  const repositories = new Set(owing.filter((pull) => isWorthWatching(context, pull)).map(({ url }) => repositoryOf(url)));
  for (const repository of repositories) await watch(repository);
  for (const pull of owing) sayWhy(context, pull);
}

/** Have the code host of `context` read anew the {@link MAX_REFRESHES} of `pulls` read longest ago, leaving out those already read as changes requested. */
function refreshStalest(context: PoolContext, pulls: readonly PullOfRun[]): void {
  const at = REFRESHED.get(context) ?? new Map<string, number>();
  REFRESHED.set(context, at);
  const unasked = pulls.filter((pull) => !isRecordedAsRequested(context, pull));
  const stalest = unasked.toSorted((first, second) => (at.get(first.url) ?? 0) - (at.get(second.url) ?? 0)).slice(0, MAX_REFRESHES);
  for (const { url } of stalest) {
    context.codeHost.refreshPull?.(url);
    at.set(url, context.now());
  }
}

/** Whether the queue of `context` has the pull request at `url` read as changes requested. */
const isRecordedAsRequested = (context: PoolContext, { url }: PullOfRun): boolean => context.store.get().entries.some((entry) => entry.pullHeads?.[url]?.review === "changes-requested");

/** Whether the feedback watch is to read the repository of `pull` now for its review: one the board has not read, and not after {@link MAX_WATCHES} looks, past which the watch's own sweeps are left to it. Counts the look on `context`. */
function isWorthWatching(context: PoolContext, pull: PullOfRun): boolean {
  const seen = SEEN.get(context)?.get(pull.url);
  if (seen === undefined || owed(context, pull)?.unread !== true || (seen.watches ?? 0) >= MAX_WATCHES) return false;
  seen.watches = (seen.watches ?? 0) + 1;
  return true;
}

/** The open pull requests of the finished runs of `entries` that a review can still send back: every one the board watches, an approved one included, and any read as changes requested. PURE. */
function awaited(entries: readonly Entry[]): PullOfRun[] {
  return entries.filter((entry) => entry.phase === "finished").flatMap((entry) => openPulls(entry)
    .filter(({ url }) => isWatched(entry) || entry.pullHeads?.[url]?.review === "changes-requested")
    .map(({ url }) => ({ key: entry.ticket.key, url })));
}

/** Whether a review asks for changes on `url` now, remembering on `context` the one that does. A pull request that cannot be read keeps what was seen. */
async function isAsking(context: PoolContext, url: string): Promise<boolean> {
  const read = await attemptAsync(() => context.codeHost.readReviewState(url));
  if (!read.ok || read.value === null) return false;
  const at = requestedAt(read.value);
  remember(context, url, at === null ? null : { head: read.value.head, at });
  return at !== null;
}

/** Keep on `context` the `review` now asking for changes on `url`, null when none does. The same review keeps what was said of it. */
function remember(context: PoolContext, url: string, review: SeenReview | null): void {
  const seen = SEEN.get(context) ?? new Map<string, SeenReview>();
  SEEN.set(context, seen);
  if (review === null) {
    seen.delete(url);
    return;
  }
  const known = seen.get(url);
  seen.set(url, known?.head === review.head && known.at === review.at ? known : review);
}

/**
 * The time (ms) of the newest review that asks for changes at the head of `state` and that its author has not since replaced, or null when none does. PURE.
 * @param state the pull request as its reviewer reads it
 */
export function requestedAt(state: ReviewState): number | null {
  const newest = new Map<string, Review>();
  const inOrder = state.reviews.toSorted((first, second) => first.at - second.at);
  for (const review of inOrder) {
    if (review.commit === state.head && review.state !== "COMMENTED") newest.set(review.author, review);
  }
  const asking = newest.values().filter((review) => review.state === "CHANGES_REQUESTED").map(({ at }) => at).toArray();
  return asking.length === 0 ? null : Math.max(...asking);
}

/** Why the pull request at `url` of the run `key` has no round, as the queue of `context` holds it now, or null when it has one, had one or is gone. */
function owed(context: PoolContext, { key, url }: PullOfRun): NoRound | null {
  const entry = context.store.get().entries.find((each) => each.ticket.key === key);
  const seen = SEEN.get(context)?.get(url);
  if (entry === undefined || seen === undefined) return null;
  const isAnswered = context.reviewerResumed.has(`${url}@${seen.head}`) || seen.at <= (entry.finishedAt ?? 0);
  const round = roundOwed({ entry, url, hold: recordedHolds(context.settings.stateDir)?.[url], isAnswered });
  return round.state === "none" ? round : null;
}

const repositoryOf = (url: string): string => url.split("/").slice(-4, -2).join("/");

function sayWhy(context: PoolContext, pull: PullOfRun): void {
  const seen = SEEN.get(context)?.get(pull.url);
  const why = owed(context, pull)?.why;
  if (seen === undefined || why === undefined || !isDueToBeSaid(seen, context.now())) return;
  seen.isSaid = true;
  log(`${pull.key}: no round is queued for ${pull.url}, ${Math.round((context.now() - seen.at) / 1000)} s after the review: ${why}`);
}

/** Whether the reason a review has no round is to be said at `now`: once (`isSaid`), a minute after it was posted (`at`). PURE. */
const isDueToBeSaid = ({ isSaid, at }: SeenReview, now: number): boolean => isSaid !== true && now - at >= ROUND_OWED_MS;

/**
 * Say on the log, once the round of the run is queued, each pull request it is for and how long after the review that asked for it, where one did: the one a look saw, else the newest feedback the pass read.
 * @param context the board's pool context
 * @param round the run as it was before the round, what queued it, its lines of feedback, and what the pass read
 */
export function sayQueued(context: PoolContext, round: QueuedRound): void {
  const { entry, cause, lines, readable } = round;
  const { key } = entry.ticket;
  if (context.store.get().entries.find((each) => each.ticket.key === key)?.phase !== "queued") return;
  const named = openPulls(entry).filter(({ url }) => lines.some((line) => line.includes(url)));
  const pulls = named.length > 0 ? named : openPulls(entry);
  for (const { url } of pulls) log(`${key}: queued a round for ${causeWords(cause, entry.pullHeads?.[url])} on ${url}${afterWords(context, { entry, url, readable })}`);
}

/** How long after its review a round is queued, in words, by what `context` knows of the pull request `asked`; nothing when no review asked for it. */
function afterWords(context: PoolContext, asked: AskedAt): string {
  const at = askedAt(context, asked);
  return at === undefined ? "" : `, ${Math.max(0, Math.round((context.now() - at) / 1000))} s after the review`;
}

/** When the review a round answers on a pull request (`asked`) was posted, by what `context` saw or the pass read: only one newer than the run's end counts. */
function askedAt(context: PoolContext, asked: AskedAt): number | undefined {
  const { entry, url, readable } = asked;
  const read = readable.find((each) => each.url === url)?.read;
  const times = [SEEN.get(context)?.get(url)?.at, read?.state === "open" ? read.feedbackAt : null];
  return times.find((at): at is number => typeof at === "number" && at > (entry.finishedAt ?? 0));
}
