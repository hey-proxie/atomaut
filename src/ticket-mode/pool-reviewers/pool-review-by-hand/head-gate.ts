// @ts-check
/**
 * Whether the head of an asked-for pull request can be read, owes a review, and is one a sweep would start.
 *
 * A HEAD THE SWEEPS WOULD NOT START IS NOT ASKED FOR, one whose required checks have not settled green, unless they wait only for that review (`isWaitingOnlyForReview`): the reviewer refuses it, a refused head drops out of the early sweep until the board
 * restarts, and a restart would retire a reviewer with none to follow it.
 */
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { checkVerdict } from "../../pull-reading/check-verdict.ts";
import type { ReviewState } from "../../reviewer-port/reviewer-port.ts";
import { isReviewPostedAt, reviewWordAt } from "../../reviewer-port/reviewer-port.ts";
import { isWaitingOnlyForReview } from "../pool-approval-coverage/waiting-for-review.ts";
import { carryEqualPatchApproval } from "../pool-equal-patch.ts";
import type { Ask } from "../pool-review-by-hand.types.ts";
import { paperworkHoldOf } from "../reviewer-start-attempts/head-holds.ts";
import { rememberReviewers } from "../reviewer-start-attempts/memory-file.ts";
import { HandReviewRefusalError, shortOf } from "./hand-refusal.ts";

/**
 * The pull request's review state, read afresh, when it is open.
 *
 * @param ask the pool and pull request
 */
export async function openStateOf(ask: Ask): Promise<ReviewState> {
  const { ctx: context, url } = ask;
  const state = await context.codeHost.readReviewState(url, { fresh: true });
  const pull = state === null ? null : await context.codeHost.readPullState(url);
  if (state === null || pull === null) throw new HandReviewRefusalError(503, `${url} could not be read from the code host: nothing was started or retired`);
  if (pull !== "OPEN") throw new HandReviewRefusalError(409, `${url} is ${pull.toLowerCase()}, so nothing reviews it`);
  return state;
}

/**
 * Why the head owes no review, as a sweep judges it (a posted review, or an approval carried from an equal patch), or null when it owes one.
 *
 * @param ask the pool and pull request
 * @param state what the code host says of it
 */
export async function reviewedWords(ask: Ask, state: ReviewState): Promise<string | null> {
  const { ctx: context, url } = ask;
  const carried = await carryEqualPatchApproval(context, url, { state, remember: () => rememberReviewers(context) });
  if (!carried && !isReviewPostedAt(state.reviews, state.head)) return null;
  return `already reviewed at ${shortOf(state.head)}: ${reviewWordAt(state.reviews, state.head) ?? "approved at an equal patch"}, so nothing is started for ${url}`;
}

/**
 * THROWS {@link HandReviewRefusalError}, before anything is started or retired, for a head no sweep would start.
 *
 * @param ask the pool and pull request
 * @param state what the code host says of it
 */
export async function requireStartable(ask: Ask, state: ReviewState): Promise<void> {
  const missing = await isStartable(ask.ctx, ask.url, state) ? await paperworkHoldOf(ask.ctx, ask.url, state) : undefined;
  if (missing === null) return;
  if (missing !== undefined) throw new HandReviewRefusalError(409, missing);
  throw new HandReviewRefusalError(409, `${ask.url} at ${shortOf(state.head)}: ${notGreenWords(state)}, so nothing is started or retired`);
}

/**
 * Why a head no sweep would start is refused, in the words `pr` shows too (HEY-329).
 *
 * @param state what the code host says of the pull request
 */
export function notGreenWords(state: ReviewState): string {
  const verdict = checkVerdict(state);
  return `its required checks have not settled green${verdict.green ? "" : ` (${verdict.reason})`}`;
}

/**
 * Whether a sweep would start a reviewer on the head, as far as its checks say.
 *
 * @param context the pool
 * @param url the pull request's address
 * @param state what the code host says of the pull request
 */
export async function isStartable(context: PoolContext, url: string, state: ReviewState): Promise<boolean> {
  return state.settled || isWaitingOnlyForReview(context, url, state);
}
