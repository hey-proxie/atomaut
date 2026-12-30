// @ts-check
/**
 * Whether an unsettled head waits only for its review, and may get a reviewer.
 *
 * THE BOARD'S OWN HOLD MAKES THE SAME CIRCLE (HEY-391): `deliberateRefusals` waits while `hold:board` is on and then fails, a review's hold ends only with an approval (HEY-371), and no reviewer started on an unsettled head. So
 * {@link isWaitingOnlyForReview} also answers true for a head the board holds for a review, an ask or `disarm` (HEY-468: a hold keeps a pull request from merging, not from review), with no other hold, where nothing but that job and its `gate` is not green. It answers true too once such a hold has ended and left its failed refusal behind, since `arm` ends a hand hold before the head is approved.
 */
import { BOARD_HOLDER, HOLD_PREFIX } from "../../../holds/hold-label.ts";
import type { ReviewState } from "../../../plugins/contracts/code-host/review.types.ts";
import { recordedHolds } from "../../merge-holds/store.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { heldRefusalOf,REFUSAL_JOB } from "../held-review-checks.ts";
import { holdLabelsOf, refusalCheckOf,SHORT_HEAD } from "./refusal-check.ts";
import { isApprovalOnly, isHoldOrApprovalOnly, reasonsAt } from "./refusal-reasons.ts";

/**
 * Whether the unsettled head of `state`, the pull request at `url` in the pool `ctx`, may be reviewed: its checks that are not green wait for that review, either directly ({@link isOnlyApprovalRed}) or through the board's own hold, or the refusal one left behind ({@link isHeldForReviewOnly}).
 * False for a settled head, which needs no such reading.
  * @param context The pool context.
 */
export async function isWaitingOnlyForReview(context: PoolContext, url: string, state: ReviewState): Promise<boolean> {
  return await isOnlyApprovalRed(context, state) || await isHeldForReviewOnly(context, url, state);
}

/**
 * Whether the head of `state`, the pull request at `url` in the pool `ctx`, is kept from green by the board's own hold alone: nothing but `deliberateRefusals` and its `gate` is not green, and either that hold is on ({@link isBoardOwnHold}) and
 * a `deliberateRefusals` that failed did so for that hold, or for approval coverage, and nothing else (a running or cancelled one has no reason to read), or the hold has ended and left a failed one behind ({@link isLeftByEndedHold}) with those reasons.
  * @param context The pool context.
 */
export async function isHeldForReviewOnly(context: PoolContext, url: string, state: ReviewState): Promise<boolean> {
  if (state.settled) return false;
  const refusal = heldRefusalOf(state);
  if (refusal === null) return false;
  const isOn = isBoardOwnHold(context, url, state);
  if (isOn && !refusal.failed) return true;
  if (!isOn && !(refusal.failed && isLeftByEndedHold(context, url, state))) return false;
  return refusal.detailsUrl !== null && isHoldOrApprovalOnly(await reasonsAt(context, refusal.detailsUrl));
}

/**
 * Whether the only `hold:` label of `state` is the board's and the record of the pool `ctx` says the board holds `url` for a review, a parked run's ask, `disarm` or on purpose, and no person holds it on the code host. A record that cannot be read is a no.
 * @param context The pool context.
 */
function isBoardOwnHold(context: PoolContext, url: string, state: ReviewState): boolean {
  if (holdLabelsOf(state).join(',') !== `${HOLD_PREFIX}${BOARD_HOLDER}`) return false;
  const hold = recordedHolds(context.settings.stateDir)?.[url];
  if (hold === undefined || hold.person !== undefined) return false;
  return hold.review !== undefined || hold.ask !== undefined || hold.byHand !== undefined || hold.onPurpose !== undefined;
}

/**
 * Whether nothing holds the pull request at `url` any more: the host names the labels of `state` and none is a `hold:` label, and the record of the pool `ctx` can be read and has none for it.
 * @param context The pool context.
 */
function isLeftByEndedHold(context: PoolContext, url: string, state: ReviewState): boolean {
  if (!Array.isArray(state.view.labels) || holdLabelsOf(state).length > 0) return false;
  const held = recordedHolds(context.settings.stateDir);
  return held !== null && held[url] === undefined;
}

/**
 * Whether the head of `state`, read by the pool `ctx`, is red ONLY because its approval does not cover it: nothing is pending, nothing but `deliberateRefusals` and its `gate` (and the checks that are not required) is red, and the log of the
 * failing `deliberateRefusals` job holds at least one reason and nothing but `APPROVAL_NOT_COVERING_HEAD` reasons (`reasonKind`). False for a hold, a head that is not the branch tip, a tests-first refusal, a reason `reasonKind` does not know, a
 * log that cannot be read and one with no refusal block.
  * @param context The pool context.
 */
export async function isOnlyApprovalRed(context: PoolContext, state: ReviewState): Promise<boolean> {
  if (state.settled) return false;
  const detailsUrl = refusalCheckOf(state)?.detailsUrl;
  if (detailsUrl === null || detailsUrl === undefined) return false;
  return isApprovalOnly(await reasonsAt(context, detailsUrl));
}

/**
 * The words the board's log says when a reviewer starts for the unsettled head of `state`, the pull request at `url` in the pool `ctx`: which of the two circles it breaks.
 * @param context The pool context.
 */
export async function startedUnsettledWords(context: PoolContext, url: string, state: ReviewState): Promise<string> {
  const why = await isOnlyApprovalRed(context, state) ? `whose only red is ${REFUSAL_JOB} refusing for approval coverage` : `whose checks that are not green wait only for the board's own hold`;
  return `${url}: the reviewer started for ${state.head.slice(0, SHORT_HEAD)}, ${why}`;
}
