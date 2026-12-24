// @ts-check
/**
 * The look at the pull requests a person handed the board (`follow_pr`): the start of the reviewer on each green head, and what waits on a person.
 *
 * NO POLLER OF ITS OWN. It runs after the board's own look for green heads, on that sweep's minute and on a delivery's hint (`pool.ts`, `change-hints/pool-reads.ts`), and reads through the code host's same snapshot.
 *
 * THE START IS `review`'s (`reviewByHand`), with its refusals and under its one-look-at-a-time hold, so a sweep and this look never start two. A head is asked for once: what was started, or found on it already, is kept in the record. A start that
 * was refused started nothing, and is tried again after {@link RETRY_MS} or at the next head.
 *
 * It ends by itself when the pull request is merged or closed, and when a run of the board takes it. A read that failed changes nothing: the last look stands.
 */
import { attemptAsync, messageOf } from "../../lib/attempt.ts";
import { setSignals, loadSignals, type BoardSignal } from "../board-signals/store.ts";
import { pullLabel } from "../board-view/pull-label.ts";
import { samePull } from "../board-view/pull-url.ts";
import type { PoolContext } from "../pool-context.ts";
import { onlyApprovalRed } from "../pool-approval-coverage.ts";
import { HandReviewRefusal, reviewByHand } from "../pool-review-by-hand.ts";
import { heldBy } from "../pool-standoff.ts";
import { log } from "../pool-state.ts";
import { reviewPostedAt } from "../reviewer-port.ts";
import { type FollowedRead, problemWords, stateLine } from "./problem.ts";
import { dropFollowed, type FollowedLook, type FollowedPull, keepLook, loadFollowed } from "./store.ts";

/** How long after a refused start the same head is asked for again: 15 minutes. */
export const RETRY_MS = 15 * 60_000;

/** The feedback is read with no account of the board's own left out: only its checks, its base and its state are used. */
const NO_ACCOUNT = "";

/** The looks under way, per board: each waits for the one before, since the sweep, a delivery and a person's call may ask at once. */
const LOOKING = new WeakMap<PoolContext, Promise<void>>();

/** What was asked of the reviewer at a head: kept in the look. */
type Asked = Pick<FollowedLook, "asked" | "refused">;

/**
 * Look at the followed pull requests, all of them or those at `urls`, and bring `needs_attention`'s items up to date. A look that fails is logged, and never stops the next pull request's.
 * @param ctx the board
 * @param urls the pull requests to look at, all when left out
 */
export function lookAtFollowed(ctx: PoolContext, urls?: readonly string[]): Promise<void> {
  const mine = (LOOKING.get(ctx) ?? Promise.resolve()).then(() => lookAtEach(ctx, urls));
  LOOKING.set(ctx, mine.catch(() => undefined));
  return mine;
}

/** The looks of one {@link lookAtFollowed} on `ctx`, of the pull requests at `urls` or of all. */
async function lookAtEach(ctx: PoolContext, urls: readonly string[] | undefined): Promise<void> {
  const followed = loadFollowed(ctx.settings.stateDir).filter(({ url }) => urls === undefined || urls.some((asked) => samePull(asked, url)));
  for (const pull of followed) {
    const looked = await attemptAsync(() => lookAt(ctx, pull));
    if (!looked.ok) log(`followed: ${pullLabel(pull.url)} could not be looked at, and the next sweep asks again: ${messageOf(looked.error)}`);
  }
  writeFollowedSignals(ctx);
}

/** One look at the followed `pull` on `ctx`: its end, or the start its head owes and what is recorded of it. */
async function lookAt(ctx: PoolContext, pull: FollowedPull): Promise<void> {
  const holder = heldBy(ctx, pull.url);
  if (holder !== undefined) return endFollowing(ctx, pull.url, `${holder.ticket.key}'s run holds it now`);
  const feedback = await ctx.codeHost.readPullFeedback(pull.url, NO_ACCOUNT);
  if (feedback === null) return;
  if (feedback.state !== "open") return endFollowing(ctx, pull.url, `it is ${feedback.state}`);
  const state = await ctx.codeHost.readReviewState(pull.url);
  if (state === null || ctx.reviewer === undefined) return;
  if (feedback.head !== null && feedback.head !== state.head) return;
  await lookAtHead(ctx, pull, { state, feedback, isApprovalRed: await onlyApprovalRed(ctx, state) });
}

/** Ask for the review the head of `read` owes, and record how the followed `pull` stands on `ctx`. */
async function lookAtHead(ctx: PoolContext, pull: FollowedPull, read: FollowedRead): Promise<void> {
  const { head } = read.state;
  const asked = owesReview(ctx, pull, read) ? await askReview(ctx, pull.url, head) : askedBefore(pull);
  const words = problemWords(read);
  const problem = words === null ? null : { words, since: sinceOf(pull, { head, words }) ?? ctx.now() };
  keepLook(ctx.settings.stateDir, pull.url, { head, state: stateLine(read, { words, ...asked }), problem, ...asked });
}

/** Whether the head of `pull`, read as `state`, is one to ask a review for on `ctx`: its checks are green, or red only for want of an approval (`isApprovalRed`), no review is on it, and it was not asked for before, nor refused less than {@link RETRY_MS} ago. */
function owesReview(ctx: PoolContext, pull: FollowedPull, { state, isApprovalRed }: FollowedRead): boolean {
  if (!(state.settled || isApprovalRed) || reviewPostedAt(state.reviews, state.head)) return false;
  const { asked, refused } = askedBefore(pull);
  return asked !== state.head && !(refused?.head === state.head && ctx.now() < refused.retryAt);
}

const askedBefore = ({ look }: FollowedPull): Asked => ({ asked: look?.asked ?? null, refused: look?.refused ?? null });

/** Ask for the review of `head` of the pull request at `url` on `ctx`, and answer what to record of it: that it was asked for, or the refusal. */
async function askReview(ctx: PoolContext, url: string, head: string): Promise<Asked> {
  try {
    await askSaying(ctx, url, head);
    return { asked: head, refused: null };
  } catch (err) {
    if (!(err instanceof HandReviewRefusal)) throw err;
    return { asked: null, refused: { head, words: err.message, retryAt: ctx.now() + RETRY_MS } };
  }
}

/** Ask for the review as `review` does on `ctx`, and say what came of it for `head` of the pull request at `url` in the board's log. THROWS {@link HandReviewRefusal} as it does. */
async function askSaying(ctx: PoolContext, url: string, head: string): Promise<void> {
  const { said } = await reviewByHand(ctx, url, { restart: false });
  log(`followed: ${pullLabel(url)} at ${head.slice(0, 8)}: ${said}`);
}

/** Since when the problem of `now` has stood: the time the last `look` recorded when it had the same words at the same head, else undefined. PURE. */
const sinceOf = ({ look }: FollowedPull, now: Readonly<{ head: string; words: string }>): number | undefined =>
  (look?.head === now.head && look.problem?.words === now.words ? look.problem.since : undefined);

/** Follow the pull request at `url` no more on `ctx`, and say `why` in the board's log. */
function endFollowing(ctx: PoolContext, url: string, why: string): void {
  if (dropFollowed(ctx.settings.stateDir, url)) log(`followed: ${pullLabel(url)} is followed no more: ${why}`);
}

/**
 * Write `needs_attention`'s items for the followed pull requests from the record: one for each with a problem. The file is written only when they changed.
 * @param ctx the board
 */
export function writeFollowedSignals(ctx: PoolContext): void {
  const { stateDir } = ctx.settings;
  const signals = loadFollowed(stateDir).flatMap(signalOf);
  const last = loadSignals(stateDir).filter(({ kind }) => kind === "followed-pull");
  if (JSON.stringify(signals) !== JSON.stringify(last)) setSignals(stateDir, "followed-pulls", signals);
}

/** The item of the followed pull request at `url`, as a list of one, or none when its last `look` found nothing that waits on a person. PURE. */
function signalOf({ url, look }: FollowedPull): BoardSignal[] {
  if (look === null || look.problem === null) return [];
  const { words, since } = look.problem;
  const act = `push a fix, or the answer to a decision, and the board reviews the new head once its checks are green; or follow_pr(pull: "${url}", stop: true, confirm: true) ends the following`;
  return [{ kind: "followed-pull", key: null, target: url, since, reason: `${pullLabel(url)} at ${look.head.slice(0, 7)} ${words}`, act }];
}
