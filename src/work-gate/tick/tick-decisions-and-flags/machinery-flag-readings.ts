/**
 * The machinery flags the gate reads where its orders are decided, one reader per flag. Each reader returns the reading a caller already
 * holds, else the flag from the canary state, where absent, unreadable or malformed is OFF.
 */
import { machineryFlagOn } from "../../../org-health/fleet-build-readings.ts";
import type { CanaryStateReader, FlagReadingOptions } from "./machinery-flag-readings.types.ts";
import { RECHECK_FLAG } from "../../shared-file-orders.ts";
import { ROW_REVIEW_SKILL_FLAG, PR_OWNER_ROUTING_FLAG, SAME_HEAD_REFAIL_FLAG } from "../../pr-orders/pr-gate-readings.ts";
import { OWNERLESS_ASK_FLAG } from "../../pr-orders.ts";
import { SESSION_PR_OUTSIDE_FLAG } from "../../outside-session-pr.ts";
import { readReenqueueState } from "../../causes/pr-ejected.ts";
import { REVIEWER_STATE_DIR } from "../../vocabulary.ts";

/**
 * agent-org#1648: `OWNERLESS_ASK_FLAG` (`prs.ownerlessAsk`), read where the orders are decided, as `isPrOwnerRoutingFlagOn` is. Absent, unreadable or malformed is OFF: a chairman's red pull request is withheld as it was.
 * @param [asked] the reading a caller already has; a test passes it so the answer does not move with the host's state directory
 * @param [asked.asked] the flag's reading itself, when the caller already has one
 * @param [read] the flag's state, as `isPrOwnerRoutingFlagOn` reads it
 */
export function ownerlessAskFlagOn({ asked }: FlagReadingOptions = {}, read: CanaryStateReader = () => readReenqueueState(REVIEWER_STATE_DIR, () => undefined)): boolean {
  return asked ?? machineryFlagOn(read(), OWNERLESS_ASK_FLAG);
}

/**
 * agent-org#1325: `PR_OWNER_ROUTING_FLAG` (`prs.ownerRouting`), READ WHERE THE ORDERS ARE DECIDED, for `recheckFlagOn`'s reason. Absent, unreadable or malformed is OFF: every order as it was.
 * @param [asked] the reading a caller already has; a test passes it so the answer does not move with the host's state directory
 * @param [asked.asked] the flag's reading itself, when the caller already has one
 * @param [read] the flag's state, as `recheckFlagOn` reads it
 */
export function isPrOwnerRoutingFlagOn({ asked }: FlagReadingOptions = {}, read: CanaryStateReader = () => readReenqueueState(REVIEWER_STATE_DIR, () => undefined)): boolean {
  return asked ?? machineryFlagOn(read(), PR_OWNER_ROUTING_FLAG);
}

/**
 * agent-org#1187: `RECHECK_FLAG` (`holds.recheck`), READ WHERE THE ORDERS ARE DECIDED. It is a machinery flag, so its switch is `machinery:flag`, which writes the canary state and not a
 * declaration, and `perPullRequestOrders` passed nothing to `sharedFileOrders`: the re-check shipped OFF with nothing able to turn it on (#1165). Read HERE, in `decide`, because the
 * primary tick and every other scope's tick (`scopeTick`) both end in `decide`, so one read covers both and neither call site can be the one that forgot.
 * @param [asked] the reading a caller already has; a test or a replay passes it so the answer does not move with the host's state directory
 * @param [asked.asked] the flag's reading itself, when the caller already has one
 * @param [read] the flag's state; absent, unreadable or malformed is OFF (`readReenqueueState`). Its line about an unreadable file names `queue.reenqueueEjected`, which the
 *   gate's own read of the same file already said once this tick, so it is dropped here rather than repeated per scope under another flag's name.
 */
export function recheckFlagOn({ asked }: FlagReadingOptions = {}, read: CanaryStateReader = () => readReenqueueState(REVIEWER_STATE_DIR, () => undefined)): boolean {
  return asked ?? machineryFlagOn(read(), RECHECK_FLAG);
}

/**
 * agent-org#1667: `SESSION_PR_OUTSIDE_FLAG` (`reviews.outsideSessionPr`), read where the orders are decided, as `ownerlessAskFlagOn` is. Absent, unreadable or malformed is OFF: a session's same-repository pull request is withheld as it was.
 * @param [asked] the reading a caller already has; a test passes it so the answer does not move with the host's state directory
 * @param [asked.asked] the flag's reading itself, when the caller already has one
 * @param [read] the flag's state, as `ownerlessAskFlagOn` reads it
 */
export function outsideSessionPrFlagOn({ asked }: FlagReadingOptions = {}, read: CanaryStateReader = () => readReenqueueState(REVIEWER_STATE_DIR, () => undefined)): boolean {
  return asked ?? machineryFlagOn(read(), SESSION_PR_OUTSIDE_FLAG);
}

/**
 * agent-org#1268: `ROW_REVIEW_SKILL_FLAG` (`review.rowReviewSkill`), READ WHERE THE ORDERS ARE DECIDED, for `recheckFlagOn`'s reason: `decide` ends every scope's tick, so one read covers
 * the primary and the other scopes. Absent, unreadable or malformed is OFF, which is the reviewer's order as it was.
 * @param [asked] the reading a caller already has; a test or a replay passes it so the answer does not move with the host's state directory
 * @param [asked.asked] the flag's reading itself, when the caller already has one
 * @param [read] the flag's state, as `recheckFlagOn` reads it
 */
export function rowReviewSkillFlagOn({ asked }: FlagReadingOptions = {}, read: CanaryStateReader = () => readReenqueueState(REVIEWER_STATE_DIR, () => undefined)): boolean {
  return asked ?? machineryFlagOn(read(), ROW_REVIEW_SKILL_FLAG);
}

/**
 * agent-org#1185: `SAME_HEAD_REFAIL_FLAG` (`checks.sameHeadRefail`), READ WHERE THE ORDERS ARE DECIDED, for `recheckFlagOn`'s reason. Absent, unreadable or malformed is OFF, which
 * is the key a red head has always had.
 * @param [asked] the reading a caller already has; a test or a replay passes it so the answer does not move with the host's state directory
 * @param [asked.asked] the flag's reading itself, when the caller already has one
 * @param [read] the flag's state, as `recheckFlagOn` reads it
 */
export function sameHeadRefailFlagOn({ asked }: FlagReadingOptions = {}, read: CanaryStateReader = () => readReenqueueState(REVIEWER_STATE_DIR, () => undefined)): boolean {
  return asked ?? machineryFlagOn(read(), SAME_HEAD_REFAIL_FLAG);
}
