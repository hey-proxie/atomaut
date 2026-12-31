// @ts-check
/**
 * A person's start, or restart, of the reviewer for one pull request (HEY-5): `atomaut mcp`'s `review`, through the board's pull request routes (`pull-review-route.ts`).
 *
 * INSIDE THE BOARD, since the pool holds its reviewer memory and writes it whole: an edit of `reviewers.json` from outside is overwritten. A reviewer that started and never reviewed, one stuck on a dialog for example, keeps
 * its `url@head` in that memory, so nothing starts another for the head. A restart retires it (`ReviewerPort.retire`, which refuses one herdr reports as working), forgets the pull request as a merged one is forgotten, and starts again.
 *
 * A REVIEWER A RESTART TOOK IS STARTED AGAIN BY THE BOARD (HEY-141): {@link restartLostReviewer}, and for a re-review, of a block as of a request for a decision, {@link restartLostRereview}. A person's ask is as above: it leaves a blocked head alone.
 * One whose restored pane still reads as working is retired all the same when the restart ended its turn (`turnLost`, HEY-550).
 */
import type { ReviewBrief } from "../../plugins/contracts/reviewer.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { ReviewerPort,ReviewState } from "../reviewer-port/reviewer-port.ts";
import { answerableReview, reviewVerdict } from "../reviewer-port/reviewer-port.ts";
import type { Ask, HandReview, LostTurnOption, RestartOption } from "./pool-review-by-hand.types.ts";
import { alreadyOn, HandReviewRefusalError, shortOf,STUCK_ADVICE } from "./pool-review-by-hand/hand-refusal.ts";
import { openStateOf, requireStartable, reviewedWords } from "./pool-review-by-hand/head-gate.ts";
import { doesAnswerEarlier, doesAskDecision, restartRereview, restartReviewer } from "./pool-review-by-hand/restarts.ts";
import { startNow } from "./pool-review-by-hand/retire-and-start.ts";
import { answerAsked, answerBlocked } from "./pool-review-by-hand/reviewed-head-answers.ts";
import { oneLookAtATime } from "./rereview-starts/look-guard.ts";
import { adoptRememberedReviewers } from "./reviewer-start-attempts/memory-file.ts";

/**
 * Start the reviewer for the pull request at its current head, or say why none is started. THROWS {@link HandReviewRefusalError} on a board that starts no reviewer, a pull request that cannot be read or is not open, a restart
 * the reviewer does not allow, a head whose checks have not settled green, and a start that is refused.
 *
 * @param context the pool
 * @param url the pull request's address
 * @param how `restart` retires the reviewer the pull request has before one is started
 */
export async function reviewByHand(context: PoolContext, url: string, how: Readonly<RestartOption>): Promise<HandReview> {
  const reviewer = requireReviewer(context);
  return oneLookAtATime(context, url, () => reviewNow({ ctx: context, reviewer, url }, how));
}

/**
 * The board's restart of a reviewer a restart left without a pane (HEY-141): a person's `restart`, counted as a restart in the reviewer figures. THE CALLER HOLDS THE PULL REQUEST'S LOOK (`oneLookAtATime`), so what it judged
 * lost is still lost when it is retired. THROWS {@link HandReviewRefusalError} as {@link reviewByHand} does.
 *
 * @param context the pool
 * @param url the pull request's address
 * @param how `turnLost` retires a reviewer that reads as working, whose turn the restart ended
 */
export async function restartLostReviewer(context: PoolContext, url: string, how: LostTurnOption = {}): Promise<HandReview> {
  return reviewNow({ ctx: context, reviewer: requireReviewer(context), url, byBoard: true, ...how }, { restart: true });
}

/**
 * The board's restart of a re-review a restart left without a pane (HEY-141): the old reviewer is retired and the head is re-reviewed again, told what the lost one was told, whether the review it answers is a block or a request for
 * a decision. A head with neither is left as it is. THE CALLER HOLDS THE PULL REQUEST'S LOOK. THROWS {@link HandReviewRefusalError} as {@link reviewByHand} does.
 *
 * @param context the pool
 * @param url the pull request's address
 * @param how `turnLost` retires a reviewer that reads as working, whose turn the restart ended
 */
export async function restartLostRereview(context: PoolContext, url: string, how: LostTurnOption = {}): Promise<HandReview> {
  const ask = { ctx: context, reviewer: requireReviewer(context), url, ...how };
  const state = await openStateOf(ask);
  const summoned = context.reviewerMemory.looks.get(`${url}@${state.head}`)?.rereview;
  if (!doesOweRereview(summoned, state)) return { said: `${url} at ${shortOf(state.head)} has no review to answer, so nothing is started` };
  return restartRereview({ ...ask, summoned }, state);
}

/** Whether a lost re-review, told `summoned`, still has a review of `reviews` to answer at `head`: its block or request for a decision there, or an earlier commit's block. PURE. */
const doesOweRereview = (summoned: ReviewBrief["rereview"], { reviews, head }: ReviewState): boolean => answerableReview(reviews, head) !== null || doesAnswerEarlier(summoned, { reviews, head });

/**
 * The reviewer of the board `ctx`. THROWS {@link HandReviewRefusalError} when it starts none.
 *
 * @param context the pool
 */
export function requireReviewer(context: PoolContext): ReviewerPort {
  if (context.reviewer === undefined) throw new HandReviewRefusalError(409, "this board starts no reviewer: none is enabled, drafts are on, or the reviewer cannot start on this host");
  return context.reviewer;
}

/**
 * {@link reviewByHand}, with no other look at the pull request under way. A start `ticket:review` made is taken in from the memory file first, so it is seen here, and a restart forgets it too.
 *
 * @param ask the pool, reviewer and pull request
 * @param how whether a restart was asked for
 * @param how.restart true to retire the reviewer the pull request has
 */
async function reviewNow(ask: Ask, { restart }: Readonly<RestartOption>): Promise<HandReview> {
  const state = await openStateOf(ask);
  adoptRememberedReviewers(ask.ctx);
  const reviewed = await reviewedWords(ask, state);
  if (reviewed === null) return restart ? restartReviewer(ask, state) : startUnlessStanding(ask, state);
  if (doesAskDecision(state)) return restart ? restartRereview(ask, state) : answerAsked(ask, state, reviewed);
  return reviewVerdict(state.reviews, state.head) === "not-convinced" ? answerBlocked(ask, state, { restart }) : { said: reviewed };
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
 * Why a start without a restart starts nothing: a reviewer is live for the head, or one was started for it. Null when neither.
 *
 * @param ask the pool, reviewer and pull request
 * @param state what the code host says of it
 */
async function standingWords(ask: Ask, state: ReviewState): Promise<string | null> {
  const { ctx: context, reviewer, url } = ask;
  const { head } = state;
  if (await reviewer.live({ pr: url, head })) return `${alreadyOn(url, head)}; ${STUCK_ADVICE}`;
  return context.reviewerStarted.has(`${url}@${head}`) ? `a reviewer was already started for ${url} at ${shortOf(head)}, so none is started again; ${STUCK_ADVICE}` : null;
}
