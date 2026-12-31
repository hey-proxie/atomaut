// @ts-check
/** A person's start and end of the board's following of a pull request no run opened (`follow_pr`), and the list of what is followed. */
import { attempt } from "../../lib/attempt.ts";
import { pullLabel } from "../board-view/pull-label.ts";
import { isSamePull } from "../board-view/pull-url.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { heldBy } from "../pool/standoff/pool-standoff/rereview-record.ts";
import { requireReviewer } from "../pool-reviewers/pool-review-by-hand.ts";
import type { HandReview } from "../pool-reviewers/pool-review-by-hand.types.ts";
import { HandReviewRefusalError } from "../pool-reviewers/pool-review-by-hand/hand-refusal.ts";
import { isHandedOffTo } from "../ticketless-pulls/hand-off-ledger.ts";
import type { Following } from "./following.types.ts";
import { lookAtFollowed, writeFollowedSignals } from "./look.ts";
import { addFollowed, dropFollowed, isFollowedPull, loadFollowed } from "./store.ts";
import { followedWords } from "./words.ts";
import type { FollowedLine } from "./words.types.ts";

const UNREAD = "not read yet: the next sweep looks at it";

/**
 * The following of pull requests on the board `context`.
 * @param context the board
 */
export function followingOf(context: PoolContext): Following {
  return { start: (url) => startFollowing(context, url), stop: (url) => stopFollowing(context, url), list: () => followedLines(context) };
}

/**
 * Follow the pull request at `url`, and look at it at once. THROWS {@link HandReviewRefusalError} on a board with no reviewer, for a pull request the board follows as its own, and for one that cannot be read or is not open.
 * @param context the board
 * @param url the pull request's address
 */
async function startFollowing(context: PoolContext, url: string): Promise<HandReview> {
  requireReviewer(context);
  requireNoRun(context, url);
  await requireOpen(context, url);
  const { stateDir } = context.settings;
  const isNew = addFollowed(stateDir, { url, since: context.now() });
  await lookAtFollowed(context, [url]);
  const line = followedLines(context).find((followed) => isSamePull(followed.url, url));
  return { said: `${isNew ? "following" : "already following"} ${line === undefined ? `${pullLabel(url)}, which ended meanwhile` : followedWords(line)}` };
}

/** THROWS {@link HandReviewRefusalError} when a run of `context`, or a ticket the board filed for it, has the pull request at `url`. */
function requireNoRun(context: PoolContext, url: string): void {
  const holder = heldBy(context, url);
  if (holder !== undefined) throw new HandReviewRefusalError(409, `${pullLabel(url)} belongs to ${holder.ticket.key}'s run, so the board already follows it: nothing was changed`);
  if (isHandedOffTo(context, url)) throw new HandReviewRefusalError(409, `${pullLabel(url)} was handed to a ticket whose run is under way, so the board already follows it: nothing was changed`);
}

/** THROWS {@link HandReviewRefusalError} when the code host of `context` cannot read the pull request at `url`, or says it is not open. */
async function requireOpen(context: PoolContext, url: string): Promise<void> {
  const state = await context.codeHost.readPullState(url);
  if (state === null) throw new HandReviewRefusalError(503, `${pullLabel(url)} could not be read from the code host: it is not followed`);
  if (state !== "OPEN") throw new HandReviewRefusalError(409, `${pullLabel(url)} is ${state.toLowerCase()}, so there is nothing to follow`);
}

/**
 * Follow the pull request at `url` no more, and take its item off `needs_attention`. A reviewer at work on it goes on.
 * @param context the board
 * @param url the pull request's address
 */
function stopFollowing(context: PoolContext, url: string): HandReview {
  if (!dropFollowed(context.settings.stateDir, url)) return { said: `${pullLabel(url)} was not followed: nothing was changed` };
  writeFollowedSignals(context);
  return { said: `${pullLabel(url)} is followed no more` };
}

/** The followed pull requests of `context`, oldest first. */
const followedLines = (context: PoolContext): readonly FollowedLine[] =>
  loadFollowed(context.settings.stateDir).map(({ url, since, look }) => ({ url, since, head: look?.head ?? null, state: look?.state ?? UNREAD }));

/**
 * Whether a person has the pull request at `url` in hand, from the record on disk; `"unknown"` for a record that cannot be read, which never counts as no.
 * @param context the board
 * @param url the pull request's address
 */
export function inPersonsHandsOf(context: PoolContext, url: string): boolean | "unknown" {
  const read = attempt(() => isFollowedPull(context.settings.stateDir, url));
  return read.ok ? read.value : "unknown";
}
