/**
 * The total classifier of why a pull request is not merging (`STALL_REASON`), and the cause each non-conflict reason is filed under.
 */
import { armabilityOf } from "../../../pulls/pr-hold-state.ts";
import { labelsOf } from "../../vocabulary.ts";
import { conflictStateOf, CONFLICT_STATE, reviewStateOf, BLOCKING_REVIEW_STATES } from "../../pr-state.ts";
import { awaitingEvidence } from "../../causes/pr-reviews.ts";
import { hungCheckOf, reviewGateOf, settledChecksOf } from "./pr-check-readings.ts";

/** The nine answers of `stallReasonOf`. Only `PROGRESSING` and `HELD_ON_PURPOSE` produce no order. */
export const STALL_REASON = Object.freeze({
  PROGRESSING: "progressing",
  HUNG_CHECK: "hung-check",
  RED: "red",
  CONFLICTED: "conflicted",
  AWAITING_REVIEW: "awaiting-review",
  AWAITING_AUTHOR_DRAFT: "awaiting-author-draft",
  EJECTED: "ejected",
  UNARMED: "unarmed",
  HELD_ON_PURPOSE: "held-on-purpose",
});

/**
 * The `stallReasonOf` answers that have NO dedicated cause already reaching the owner, and so the only ones `decide`
 * sends. `red` has `pr-checks-failing` (to `ownerOfPr`), `awaiting-review` has `pr-review-blocked`, `unarmed` has
 * `pr-green-unarmed` (deliberately to `product-manager`, #1969) and a green draft has `draft-awaiting-verdict`; a second
 * order for each would wake one session twice about one fact. `conflicted` had a cause and no way to reach a draft or a
 * pull request with no checks, which is what #2968 closes. `ejected` (#3019) is a red the PR's own checks never showed --
 * the `merge_group` run failed -- so `pr-checks-failing`'s population (settled red ON THE HEAD) cannot contain it, and
 * the only other order about it was `pr-green-unarmed`'s wrong one, which it now leaves. `hung-check` (#3120) is a check that is
 * neither red nor green, so `pr-checks-failing`'s population (settled red) cannot contain it either.
 */
export const STALL_REASONS_WITHOUT_A_CAUSE = Object.freeze([STALL_REASON.CONFLICTED, STALL_REASON.EJECTED, STALL_REASON.HUNG_CHECK]);

/**
 * The cause a stalled pull request's order is filed under. NO NEW CAUSE, on purpose: a cause is declared in
 * `cause-declaration.ts` and pinned by name in several guards, so a `pr-stalled` cause is a separate change. Each
 * reason is filed under the cause that already owns that state, and wiring one into `decide` means checking that
 * cause's liveness reader (`wake.ts`) still agrees the order is live.
 */
export const CAUSE_OF_STALL = Object.freeze({
  [STALL_REASON.RED]: "pr-checks-failing",
  [STALL_REASON.EJECTED]: "pr-checks-failing",
  [STALL_REASON.HUNG_CHECK]: "pr-checks-failing",
  [STALL_REASON.CONFLICTED]: "pr-merge-conflict",
  [STALL_REASON.AWAITING_REVIEW]: "pr-review-blocked",
  [STALL_REASON.AWAITING_AUTHOR_DRAFT]: "draft-awaiting-verdict",
  [STALL_REASON.UNARMED]: "pr-green-unarmed",
});

/**
 * #2968: THE REASON A PULL REQUEST IS NOT MERGING, as a TOTAL classifier -- every open pull request gets exactly one
 * of eight answers, and there is no "other".
 *
 * WHY IT EXISTS. #2950 sat a DRAFT, `DIRTY`, with an EMPTY `statusCheckRollup` for 7.5 hours and no order of any kind
 * reached its owner: the conflict order was fed by `greenUnheldPrs` ("not a draft, settled GREEN"), and a branch that
 * conflicts gets no `pull_request` run, so the one state a conflict produces was the one state that population could
 * not see. The red order needs red, the review order needs green, `pr-green-unarmed` needs green. THE CLASS is a
 * pull request that cannot merge for any reason but red having no owner signal, so the question is asked of EVERY
 * pull request and a new state falls into a named answer rather than between four populations.
 *
 * THE ORDER OF THE QUESTIONS IS THE DESIGN:
 *   1. `held-on-purpose`   a `hold:*` label (`armabilityOf`, the predicate arming itself reads) or `awaiting-evidence`:
 *                          somebody said not yet, so nobody is told it is stalled.
 *   2. `red`               blocking checks SETTLED red (not a superseded run: `failingChecksOrder`'s own test). BEFORE
 *                          `conflicted`, because a red pull request already reaches its owner under `pr-checks-failing`
 *                          and `work-gate.test.ts` pins that a conflicted red one is that cause's subject alone (#2209).
 *   3. `conflicted`        BEFORE the green/pending/none question, which is the point: a conflict is code work whether
 *                          or not CI ran, and a conflicted head has stale or absent checks, so requiring green first is
 *                          how #2950 was missed.
 *   4. `hung-check`        a blocking check STARTED more than `CHECK_RUNNING_TOO_LONG_MINUTES` ago and is still running,
 *                          on a pull request that is not a draft (#3120). BEFORE `progressing`, because a running check
 *                          is `progressing` for as long as it runs and a hung one never stops: a11ign/agent-org#83 sat
 *                          4 h in `gate`, held for review that could not start, and nobody was told.
 *   5. `progressing`       no settled-green check yet -- none, or still running -- so the next tick asks again.
 *                          A pull request whose CI never STARTS also reads here: there is no `startedAt` to age, and
 *                          the health signal that wakes `ceo` (#2936's sibling) is the reader of that.
 *   6. `awaiting-author-draft`  green, but still a draft: the author owes "ready", or the rework a verdict named.
 *   7. `awaiting-review`   green, ready, and GitHub's own `reviewDecision` blocks (`reviewStateOf`; an ABSENT field
 *                          is not accused, which is that function's rule).
 *   8. `ejected`           green, ready, review not blocking, and the merge queue REMOVED it for `failed_checks` with its
 *                          head unmoved since (#3019): `pr.ejection` is stamped by the caller from the timeline
 *                          (`queueEjectionOf`). BEFORE `unarmed`, because an ejected PR reads `armed === false` too and
 *                          "arm it by hand" re-enters the queue and fails the same red run again.
 *   9. `unarmed`           green, ready, review not blocking, and `pr.armed === false`. `armed` is stamped by the
 *                          caller from a queue read; ABSENT IS NOT `false`, so an unread arming is never an accusation.
 *
 * A reason is not an order: `STALL_REASONS_WITHOUT_A_CAUSE` says which ones `decide` sends, and why only that one.
 *
 * `nowMs` is an argument so the classifier stays pure under test; the default is the one clock read, the way
 * `awaitingEvidenceStaleOrders` takes its own, so a caller that has no tick time to hand over needs no change.
 *
 * A red whose every failing check names a review, or a human, as its remedy is a wait on that act, not a failure of the code.
 *
 * @param pr the pull request whose stall reason this is
 * @param required the required check names, or null when unread
 * @param nowMs the clock a running check's age is measured against
 * @returns a `STALL_REASON` value
 */
export function stallReasonOf(pr: any, required: string[] | null = null, nowMs: number = Date.now()): string {
  if (!armabilityOf({ labels: labelsOf(pr) }).arm || awaitingEvidence(pr)) return STALL_REASON.HELD_ON_PURPOSE;
  const settled = settledChecksOf(pr, required);
  if (settled === false && reviewGateOf(pr, required) !== null) return pr?.isDraft === true ? STALL_REASON.AWAITING_AUTHOR_DRAFT : STALL_REASON.AWAITING_REVIEW;
  if (settled === false) return STALL_REASON.RED;
  if (conflictStateOf(pr) === CONFLICT_STATE.CONFLICTING) return STALL_REASON.CONFLICTED;
  if (settled !== true) return hungCheckOf(pr, required, nowMs) ? STALL_REASON.HUNG_CHECK : STALL_REASON.PROGRESSING;
  return greenStallReason(pr);
}

/**
 * The stall reason of a pull request whose blocking checks settled GREEN -- no longer held on purpose, not red, not conflicting, not hung. What
 * remains is the pull request's own state: a DRAFT its author is still writing, a review the gate waits on, an EJECTED head, or an UNARMED one;
 * with none of those it is PROGRESSING.
 * @param pr the pull request whose blocking checks settled green
 */
function greenStallReason(pr: any): string {
  if (pr?.isDraft === true) return STALL_REASON.AWAITING_AUTHOR_DRAFT;
  if (BLOCKING_REVIEW_STATES.includes(reviewStateOf(pr).code)) return STALL_REASON.AWAITING_REVIEW;
  if (pr?.ejection) return STALL_REASON.EJECTED;
  return pr?.armed === false ? STALL_REASON.UNARMED : STALL_REASON.PROGRESSING;
}
