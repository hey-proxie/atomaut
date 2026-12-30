// @ts-check
import type { ReviewBrief } from "../../src/plugins/contracts/reviewer.types.ts";
import { CI_COST_RULE } from "./ci-rule.ts";
import { DECLARED_GAP_RULE } from "./declared-gap-rule.ts";
import type { GateSparesOptions, RereviewWordsOptions } from "./prompt.types.ts";
import { IMPOSSIBLE_BEFORE_MERGE_RULE, POST_MERGE_RULE } from "./prompt/after-merge-rules.ts";
import { answeredSince, changedWords } from "./prompt/changes-since-review.ts";
import { BLOCKED_RULE, checkoutNoteWords, INSTALL_LINE_RULE } from "./prompt/checkout-rules.ts";
import { closedWorkWords } from "./prompt/closed-work.ts";
import { contractWords } from "./prompt/contract.ts";
import { decisionWords, planDecisionWords, unsupportedWords } from "./prompt/decisions.ts";
import { diffWordsOf } from "./prompt/own-diff.ts";
import { answeredAskWords, answeredBlockWords } from "./prompt/re-review-posting.ts";
import { unrequiredRedWords } from "./prompt/red-checks.ts";
import { closingWords } from "./prompt/ticket-naming.ts";
import { EQUAL_PATCH_RULE, SEND_BACK_RULE } from "./prompt/verdict-rules.ts";
import { SEARCH_RULE } from "./search-rule.ts";
import { TESTS_KEPT_RULE } from "./tests-kept-rule.ts";
import { WHOLE_CHECK_RULE } from "./whole-check-rule.ts";

/**
 * The two prompts the reviewer is sent: {@link reviewWords} for a first review and a reprompt, {@link rereviewWords} for a head already reviewed. Each part of their words is in `prompt/`, one module for each thing the reviewer is told.
 */

/** What the reviewer is told of the memory its commands have (HEY-610): the board caps a review's scope, and a command that outgrows the cap is stopped while the review carries on. */
export const MEMORY_RULE = "**Memory**: where the board caps a review's memory (on Linux), your commands are held to 6 GB plus the memory their `budget run` lease holds, with no swap. There, `Killed` or exit code 137 means that a command outgrew it, and you carry on: "
  + "run it again alone, under `atomaut budget run` with a `--memory` that fits it, and do not read the stop as a fault of the pull request unless the change is what made it grow.";

/**
 * The words that follow the gate's prompt in a first review and in a reprompt, or a re-review: what was left red, the ticket's decisions and the rule that they come first, then the contract, the word that names the ticket (A11-274) and the CI cost rule (A11-261).
 * @param brief the contract, decisions, closing word and step the brief gives
 * @param unrequiredRed the checks left red that are not required
 */
const afterGateWords = (brief: Pick<ReviewBrief, "doneWhen" | "decisions" | "planDecisions" | "escalation" | "step" | "closing">, unrequiredRed: readonly string[] | undefined): string =>
  [unrequiredRedWords(unrequiredRed), decisionWords(brief.decisions), planDecisionWords(brief.planDecisions, brief.escalation), contractWords(brief), closingWords(brief.closing), CI_COST_RULE].filter((words) => words !== "").join("\n\n");

/**
 * What a first review and a reprompt are sent after the gate's own prompt: the checks left red, the contract (or the step), the CI cost rule (A11-261), then the closed work of the ticket's earlier pull requests and the rule that the body accounts for it (A11-249), the verdict door's refusal at an equal patch and where the verdict file goes (A11-482), the rule for an install line and the one for a review that cannot be done (HEY-275), the rule for a declared gap (HEY-302), the rule for a Before-merge line no branch can meet (A11-275) and the post-merge rule.
 * The gate's own prompt is not changed, so the org's own reviewers are unaffected.
 * @param gateWords the gate's own prompt, as it was built
 * @param brief the review brief, when one was given
 * @param unrequiredRed the checks left red that are not required
 */
export function reviewWords(gateWords: string, brief: ReviewBrief | undefined, unrequiredRed?: readonly string[]): string {
  const closed = closedWorkWords(brief?.closedWork);
  return `${gateWords}\n\n${afterGateWords({ doneWhen: brief?.doneWhen ?? null, ...(brief?.decisions !== undefined && { decisions: brief.decisions }), ...(brief?.planDecisions !== undefined && { planDecisions: brief.planDecisions }), ...(brief?.escalation !== undefined && { escalation: brief.escalation }), ...(brief?.step !== undefined && { step: brief.step }), ...(brief?.closing !== undefined && { closing: brief.closing }) }, unrequiredRed)}\n\n${closed === "" ? "" : `${closed}\n\n`}${EQUAL_PATCH_RULE}\n\n${SEARCH_RULE}\n\n${WHOLE_CHECK_RULE}\n\n${MEMORY_RULE}\n\n${INSTALL_LINE_RULE}\n\n${BLOCKED_RULE}\n\n${DECLARED_GAP_RULE}\n\n${TESTS_KEPT_RULE}\n\n${IMPOSSIBLE_BEFORE_MERGE_RULE}\n\n${SEND_BACK_RULE}\n\n${POST_MERGE_RULE}`;
}

/**
 * The prompt of a re-review of a head that has this reviewer's `not convinced` review, or its `needs a decision` comment (`askedDecision`), and no new commit (A11-156, A11-235), in this order: what this is and what changed since the review (the description, the ticket's Decisions, a reply, any of them, or nothing when a person asked by hand) with the
 * instruction to review the whole diff again, `diff`, the pull request's own diff (A11-375), what the board says of the checkout's packages (`checkoutNote`, HEY-275), the description's changed lines, the lines of the ticket's Decisions that changed (A11-250), the replies since the review, the claims of a person's decision the ticket does not record, the ticket's decisions and the rule that they come first (A11-213), the plan's decisions and the order of authority (A11-257), the ticket's Done-when (or the plan step), the word that names the ticket (A11-274), the CI cost rule (A11-261), where to search (HEY-292), the rule for an install line and the one for a review that cannot be done (HEY-275), the rule for a declared gap (HEY-302), the rule for a Before-merge line no branch can meet (A11-275),
 * the post-merge rule, and how the verdict posts. The verdict door refuses a second review at an equal patch except an approval that names the standing block on a line after the verdict line (agent-org#514), by the commit the block is at (`standingAt`, which is not the head's after a rebase that keeps the patch, HEY-146), so a `not convinced` verdict is the expected end and not a failure; the door keeps the refused verdict file, and the board records it (A11-290).
 * @param given the facts of the re-review, as the board gives them
 * @param given.number the pull request's number
 * @param given.head the head commit reviewed
 * @param given.standingAt the commit the standing block is at, when it is not the head
 * @param given.pr the pull request as the prompt names it
 * @param given.roleFile the reviewer's role file
 * @param given.replies the replies posted since the review
 * @param given.body the description's changed lines, when it was edited
 * @param given.decided the ticket's Decisions lines that changed since the review
 * @param given.planChanged the plan's decision lines the planner amended since the review
 * @param given.unsupported the claims of a person's decision the ticket does not record
 * @param given.askedDecision true when the review answered is a `needs a decision` comment
 * @param given.doneWhen the ticket's Done-when, or null when the pool has none
 * @param given.decisions the ticket's decisions text
 * @param given.planDecisions the plan's decisions text
 * @param given.escalation the escalation list the decisions cannot override
 * @param given.step the plan step under review
 * @param given.closing the closing word the board worked out
 * @param given.unrequiredRed the checks left red that are not required
 * @param given.diff the pull request's own diff
 * @param given.checkoutNote the board's note on the checkout's packages
 */
export function rereviewWords({ number, head, standingAt, pr, roleFile, replies, body, decided, planChanged, unsupported, askedDecision, doneWhen, decisions, planDecisions, escalation, step, closing, unrequiredRed, diff, checkoutNote }: RereviewWordsOptions): string {
  const { since, check, standing } = answeredSince({ number, head, standingAt, body, decided, planChanged, replies });
  return [
    `This is a re-review of #${number} (${pr}) at \`${head.slice(0, 8)}\`. The head has no new commit since your \`${askedDecision ? "needs a decision" : "not convinced"}\` review, "${standing}"; ${since}. Review the whole diff again${check}, and that the rest of the diff still meets the contract below.`,
    ...diffWordsOf(diff), ...checkoutNoteWords(checkoutNote), ...changedWords({ body, decided, planChanged, replies }),
    ...(unsupportedWords(unsupported) === "" ? [] : [unsupportedWords(unsupported)]),
    afterGateWords({ doneWhen, ...gateSpares({ decisions, planDecisions, escalation, step, closing }) }, unrequiredRed),
    SEARCH_RULE, WHOLE_CHECK_RULE, MEMORY_RULE, INSTALL_LINE_RULE, BLOCKED_RULE, DECLARED_GAP_RULE, TESTS_KEPT_RULE, IMPOSSIBLE_BEFORE_MERGE_RULE, SEND_BACK_RULE, POST_MERGE_RULE,
    askedDecision ? answeredAskWords(roleFile) : answeredBlockWords(roleFile, standing),
  ].join("\n\n");
}

function gateSpares({ decisions, planDecisions, escalation, step, closing }: GateSparesOptions): Partial<Pick<ReviewBrief, "decisions" | "planDecisions" | "escalation" | "step" | "closing">> {
  return { ...(decisions !== undefined && { decisions }), ...(planDecisions !== undefined && { planDecisions }), ...(escalation !== undefined && { escalation }), ...(step !== undefined && { step }), ...(closing !== undefined && { closing }) };
}
