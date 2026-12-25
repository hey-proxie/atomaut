// @ts-check
/** A person's start and end of the board's following of a pull request no run opened (`follow_pr`), and the list of what is followed. */
import { attempt } from "../../lib/attempt.ts";
import { pullLabel } from "../board-view/pull-label.ts";
import { samePull } from "../board-view/pull-url.ts";
import { PoolContext } from "../pool/pool-context.types.ts";
import { HandReviewRefusal, requireReviewer } from "../pool-reviewers/pool-review-by-hand.ts";
import { HandReview } from "../pool-reviewers/pool-review-by-hand.types.ts";
import { heldBy } from "../pool/standoff/pool-standoff.ts";
import { handedOffTo } from "../ticketless-pulls/hand-off-ledger.ts";
import { lookAtFollowed, writeFollowedSignals } from "./look.ts";
import { addFollowed, dropFollowed, isFollowedPull, loadFollowed } from "./store.ts";
import { type FollowedLine, followedWords } from "./words.ts";

/** What the pool offers the route: the start, the end and the list. */
export type Following = Readonly<{ start: (url: string) => Promise<HandReview>; stop: (url: string) => HandReview; list: () => readonly FollowedLine[] }>;

const UNREAD = "not read yet: the next sweep looks at it";

/**
 * The following of pull requests on the board `ctx`.
 * @param ctx the board
 */
export function followingOf(ctx: PoolContext): Following {
  return { start: (url) => startFollowing(ctx, url), stop: (url) => stopFollowing(ctx, url), list: () => followedLines(ctx) };
}

/**
 * Follow the pull request at `url`, and look at it at once. THROWS {@link HandReviewRefusal} on a board with no reviewer, for a pull request the board follows as its own, and for one that cannot be read or is not open.
 * @param ctx the board
 * @param url the pull request's address
 */
async function startFollowing(ctx: PoolContext, url: string): Promise<HandReview> {
  requireReviewer(ctx);
  requireNoRun(ctx, url);
  await requireOpen(ctx, url);
  const { stateDir } = ctx.settings;
  const isNew = addFollowed(stateDir, { url, since: ctx.now() });
  await lookAtFollowed(ctx, [url]);
  const line = followedLines(ctx).find((followed) => samePull(followed.url, url));
  return { said: `${isNew ? "following" : "already following"} ${line === undefined ? `${pullLabel(url)}, which ended meanwhile` : followedWords(line)}` };
}

/** THROWS {@link HandReviewRefusal} when a run of `ctx`, or a ticket the board filed for it, has the pull request at `url`. */
function requireNoRun(ctx: PoolContext, url: string): void {
  const holder = heldBy(ctx, url);
  if (holder !== undefined) throw new HandReviewRefusal(409, `${pullLabel(url)} belongs to ${holder.ticket.key}'s run, so the board already follows it: nothing was changed`);
  if (handedOffTo(ctx, url)) throw new HandReviewRefusal(409, `${pullLabel(url)} was handed to a ticket whose run is under way, so the board already follows it: nothing was changed`);
}

/** THROWS {@link HandReviewRefusal} when the code host of `ctx` cannot read the pull request at `url`, or says it is not open. */
async function requireOpen(ctx: PoolContext, url: string): Promise<void> {
  const state = await ctx.codeHost.readPullState(url);
  if (state === null) throw new HandReviewRefusal(503, `${pullLabel(url)} could not be read from the code host: it is not followed`);
  if (state !== "OPEN") throw new HandReviewRefusal(409, `${pullLabel(url)} is ${state.toLowerCase()}, so there is nothing to follow`);
}

/**
 * Follow the pull request at `url` no more, and take its item off `needs_attention`. A reviewer at work on it goes on.
 * @param ctx the board
 * @param url the pull request's address
 */
function stopFollowing(ctx: PoolContext, url: string): HandReview {
  if (!dropFollowed(ctx.settings.stateDir, url)) return { said: `${pullLabel(url)} was not followed: nothing was changed` };
  writeFollowedSignals(ctx);
  return { said: `${pullLabel(url)} is followed no more` };
}

/** The followed pull requests of `ctx`, oldest first. */
const followedLines = (ctx: PoolContext): readonly FollowedLine[] =>
  loadFollowed(ctx.settings.stateDir).map(({ url, since, look }) => ({ url, since, head: look?.head ?? null, state: look?.state ?? UNREAD }));

/**
 * Whether a person has the pull request at `url` in hand, from the record on disk; `"unknown"` for a record that cannot be read, which never counts as no.
 * @param ctx the board
 * @param url the pull request's address
 */
export function isInPersonsHands(ctx: PoolContext, url: string): boolean | "unknown" {
  const read = attempt(() => isFollowedPull(ctx.settings.stateDir, url));
  return read.ok ? read.value : "unknown";
}
