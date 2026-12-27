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
