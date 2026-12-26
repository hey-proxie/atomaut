/**
 * The machinery flags behind which the orders change shape, and the cause sets and session a dependency bot's pull request routes to.
 */

/** agent-org#1268: the machinery flag behind which `draft-awaiting-verdict` names the `row-review` skill. Its switch is `machinery:flag`; `decide` reads it (`rowReviewSkillFlagOn`, in
 * `tick.ts`) and passes the reading in, so this file stays pure of the state directory. OFF is today's order with the "leave one comment" contradiction removed.
 */
export const ROW_REVIEW_SKILL_FLAG = "review.rowReviewSkill";

/**
 * agent-org#1325: the machinery flag behind which a pull request the org does not own is ordered for its REVIEW and nothing else. Its switch is
 * `machinery:flag`; `decide` reads it (`isPrOwnerRoutingFlagOn`, in `tick.ts`) and passes the reading in. OFF is every order as it was.
 */
export const PR_OWNER_ROUTING_FLAG = "prs.ownerRouting";

/** The causes that ask a reviewer for a verdict. With the flag on, these are the only orders an outside or chairman-authored pull request keeps. */
export const REVIEW_CAUSES: readonly string[] = Object.freeze(["draft-awaiting-verdict", "verdict-comment-unreviewed"]);

/**
 * agent-org#1368: the pool a dependency bot's pull request's follow-up goes to, with the flag on. `ownerOfPr` names no session for such a pull request
 * (rung 6), so its orders were `ceo`'s. A worker is addressed by the pool, which `wake.ts` resolves to the first free engineer for any cause.
 */
export const DEPENDENCY_BOT_WORKER_SESSION = "engineers";

/** agent-org#1368: the follow-ups a dependency bot's pull request keeps with the flag on: its red checks, conflict and not-convinced verdict. */
export const DEPENDENCY_BOT_WORKER_CAUSES: readonly string[] = Object.freeze(["pr-checks-failing", "pr-merge-conflict", "verdict-not-convinced"]);
