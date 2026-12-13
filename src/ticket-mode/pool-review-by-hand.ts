// @ts-check
/**
 * A person's start, or restart, of the reviewer for one pull request (HEY-5): `agent-org mcp`'s `review`, through the board's pull request routes (`pull-review-route.ts`).
 *
 * INSIDE THE BOARD, since the pool holds its reviewer memory and writes it whole: an edit of `reviewers.json` from outside is overwritten. A reviewer that started and never reviewed, one stuck on a dialog for example, keeps
 * its `url@head` in that memory, so nothing starts another for the head. A restart retires it (`ReviewerPort.retire`, which refuses one herdr reports as working), forgets the pull request as a merged one is forgotten, and starts again.
 *
 * THE POOL'S OWN START (`startFor`), so the reviewer is told what a sweep's is, and the head is recorded before the start and un-recorded when it is refused. It runs under the sweeps' one-look-at-a-time hold, so a sweep and a
 * person never start a reviewer each. A head that has its review is left alone, restart or not: nothing is retired for it.
 *
 * A HEAD THE SWEEPS WOULD NOT START IS NOT ASKED FOR, one whose required checks have not settled green, unless they are red only for want of an approval: the reviewer refuses it, a refused head drops out of the early sweep until the board
 * restarts, and a restart would retire a reviewer with none to follow it.
 */
import type { PoolContext } from "./pool-context.ts";
import { onlyApprovalRed } from "./pool-approval-coverage.ts";
import { carryEqualPatchApproval } from "./pool-equal-patch.ts";
import { adoptRememberedReviewers, forgetPull, oneLookAtATime, rememberReviewers, showStartRefusals, startFor } from "./pool-reviewers.ts";
import { log } from "./pool-state.ts";
import { reviewPostedAt, reviewWordAt, type ReviewerPort, type ReviewState, startedWords } from "./reviewer-port.ts";

/** What a person is told of their ask, when the board did not refuse it. */
export type HandReview = Readonly<{ said: string }>;

/** Nothing was started: `status` is the route's (409 the pull request or its reviewer does not allow it, 503 the code host did not answer). */
export class HandReviewRefusal extends Error {
  readonly status: 409 | 503;
  constructor(status: 409 | 503, message: string) {
    super(message);
    this.status = status;
  }
}

/** One ask: the pool, its reviewer, and the pull request's address. */
type Ask = Readonly<{ ctx: PoolContext; reviewer: ReviewerPort; url: string }>;

const NOT_GREEN = "its required checks have not settled green";

/** What is done with a head that owes a review: a start, or a restart. */
type WhenOwed = (ask: Ask, state: ReviewState) => Promise<HandReview>;

const shortOf = (head: string): string => head.slice(0, 8);

const alreadyOn = (url: string, head: string): string => `a reviewer is already on ${url} at ${shortOf(head)}`;

/**
 * Start the reviewer for the pull request at its current head, or say why none is started. THROWS {@link HandReviewRefusal} on a board that starts no reviewer, a pull request that cannot be read or is not open, a restart
 * the reviewer does not allow, a head whose checks have not settled green, and a start that is refused.
 *
 * @param ctx the pool
 * @param url the pull request's address
 * @param how `restart` retires the reviewer the pull request has before one is started
 */
export async function reviewByHand(ctx: PoolContext, url: string, how: Readonly<{ restart: boolean }>): Promise<HandReview> {
  const { reviewer } = ctx;
  if (reviewer === undefined) throw new HandReviewRefusal(409, "this board starts no reviewer: none is enabled, drafts are on, or the reviewer cannot start on this host");
  const whenOwed = how.restart ? restartReviewer : startUnlessStanding;
  return oneLookAtATime(ctx, url, () => reviewNow({ ctx, reviewer, url }, whenOwed));
}

/**
 * {@link reviewByHand}, with no other look at the pull request under way. A start `ticket:review` made is taken in from the memory file first, so it is seen here, and a restart forgets it too.
 *
 * @param ask the pool, reviewer and pull request
 * @param whenOwed what is done when the head owes a review
 */
async function reviewNow(ask: Ask, whenOwed: WhenOwed): Promise<HandReview> {
  const state = await openStateOf(ask);
  adoptRememberedReviewers(ask.ctx);
  const reviewed = await reviewedWords(ask, state);
  return reviewed === null ? whenOwed(ask, state) : { said: reviewed };
}

/**
 * The pull request's review state, read afresh, when it is open.
 *
 * @param ask the pool and pull request
 */
async function openStateOf(ask: Ask): Promise<ReviewState> {
  const { ctx, url } = ask;
  const state = await ctx.codeHost.readReviewState(url, { fresh: true });
  const pull = state === null ? null : await ctx.codeHost.readPullState(url);
  if (state === null || pull === null) throw new HandReviewRefusal(503, `${url} could not be read from the code host: nothing was started or retired`);
  if (pull !== "OPEN") throw new HandReviewRefusal(409, `${url} is ${pull.toLowerCase()}, so nothing reviews it`);
  return state;
}

/**
 * Why the head owes no review, as a sweep judges it (a posted review, or an approval carried from an equal patch), or null when it owes one.
 *
 * @param ask the pool and pull request
 * @param state what the code host says of it
 */
async function reviewedWords(ask: Ask, state: ReviewState): Promise<string | null> {
  const { ctx, url } = ask;
  const carried = await carryEqualPatchApproval(ctx, url, state, () => rememberReviewers(ctx));
  if (!carried && !reviewPostedAt(state.reviews, state.head)) return null;
  return `already reviewed at ${shortOf(state.head)}: ${reviewWordAt(state.reviews, state.head) ?? "approved at an equal patch"}, so nothing is started for ${url}`;
}

/**
 * Start the reviewer, unless one is live for the head or one was started for it.
 *
 * @param ask the pool, reviewer and pull request
 * @param state what the code host says of it
 */
async function startUnlessStanding(ask: Ask, state: ReviewState): Promise<HandReview> {
  const standing = await standingWords(ask, state);
  if (standing !== null) return { said: standing };
  await requireStartable(ask, state);
  return startNow(ask, state, "start");
}

/**
 * THROWS {@link HandReviewRefusal}, before anything is started or retired, for a head no sweep would start.
 *
 * @param ask the pool and pull request
 * @param state what the code host says of it
 */
async function requireStartable(ask: Ask, state: ReviewState): Promise<void> {
  if (await isStartable(ask.ctx, state)) return;
  throw new HandReviewRefusal(409, `${ask.url} at ${shortOf(state.head)}: ${NOT_GREEN}, so nothing is started or retired`);
}

/**
 * Whether a sweep would start a reviewer on the head, as far as its checks say.
 *
 * @param ctx the pool
 * @param state what the code host says of the pull request
 */
async function isStartable(ctx: PoolContext, state: ReviewState): Promise<boolean> {
  return state.settled || onlyApprovalRed(ctx, state);
}

/**
 * Why a start without a restart starts nothing: a reviewer is live for the head, or one was started for it. Null when neither.
 *
 * @param ask the pool, reviewer and pull request
 * @param state what the code host says of it
 */
async function standingWords(ask: Ask, state: ReviewState): Promise<string | null> {
  const { ctx, reviewer, url } = ask;
  const { head } = state;
  const stuckAdvice = "if it is stuck, restart: true retires it and starts another";
  if (await reviewer.live({ pr: url, head })) return `${alreadyOn(url, head)}; ${stuckAdvice}`;
  return ctx.reviewerStarted.has(`${url}@${head}`) ? `a reviewer was already started for ${url} at ${shortOf(head)}, so none is started again; ${stuckAdvice}` : null;
}

/**
 * Retire the pull request's reviewer, forget it, and start another. A retire that is refused forgets nothing.
 *
 * @param ask the pool, reviewer and pull request
 * @param state what the code host says of it
 */
async function restartReviewer(ask: Ask, state: ReviewState): Promise<HandReview> {
  const { ctx, reviewer, url } = ask;
  await requireStartable(ask, state);
  const retired = await reviewer.retire(url);
  if ("refusal" in retired) throw new HandReviewRefusal(409, `not restarted, and nothing was forgotten: ${retired.refusal}`);
  if (retired.report !== null) log(retired.report);
  forgetPull(ctx, url);
  return startNow(ask, await stateAfterRetire(ask, state), "restart");
}

/**
 * The review state once a reviewer is retired, read afresh: a retire can outlast what the read before it is good for, and the head can have moved. THROWS {@link HandReviewRefusal} when the head is now one no sweep would start.
 *
 * @param ask the pool and pull request
 * @param before what was read before the retire, used when the code host does not answer
 */
async function stateAfterRetire(ask: Ask, before: ReviewState): Promise<ReviewState> {
  const { ctx, url } = ask;
  const state = await ctx.codeHost.readReviewState(url, { fresh: true }) ?? before;
  if (await isStartable(ctx, state)) return state;
  throw refusedStart(`review ${url} at ${shortOf(state.head)}`, "restart", NOT_GREEN);
}

/** What was asked: a start, or a restart, which has retired a reviewer by the time one is started. */
type Asked = "start" | "restart";

/**
 * Start the reviewer for the head as a sweep does, record it in the board's log, and say what started. A start with no label is one that found a reviewer herdr already lists for the head, and took it as its own.
 *
 * @param ask the pool, reviewer and pull request
 * @param state what the code host says of it
 * @param asked whether a reviewer was retired for this start
 */
async function startNow(ask: Ask, state: ReviewState, asked: Asked): Promise<HandReview> {
  const { ctx, reviewer, url } = ask;
  const named = `review ${url} at ${shortOf(state.head)}`;
  const started = await startFor(ctx, reviewer, url, state);
  showStartRefusals(ctx, url);
  if (started.refusal !== null) throw refusedStart(named, asked, started.refusal);
  if (started.label === undefined) return { said: alreadyOn(url, state.head) };
  log(`operator: ${named}: ${asked === "restart" ? `restarted: retired the reviewer and started ${started.label}` : `started ${started.label}`}`);
  const words = startedWords({ ...started, label: started.label }, url, state.head);
  return { said: asked === "restart" ? `restarted: ${words}` : words };
}

/**
 * The refusal of a start the reviewer did not make, recorded in the board's log.
 *
 * @param named the pull request and head, as the log and the refusal name them
 * @param asked whether a reviewer was retired for this start
 * @param refusal why the reviewer did not start
 */
function refusedStart(named: string, asked: Asked, refusal: string): HandReviewRefusal {
  const why = `${asked === "restart" ? "the old reviewer was retired, and " : ""}no reviewer was started: ${refusal}`;
  log(`operator: ${named}: ${why}`);
  return new HandReviewRefusal(409, `${named}: ${why}`);
}
